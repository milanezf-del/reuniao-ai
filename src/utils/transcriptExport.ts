import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { MeetingBundle, TranscriptSegment } from '../models';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  formatDurationHuman,
  formatMsTimestamp,
  MODALITY_LABELS,
} from './formatters';

function formatSrtTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function formatVttTime(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function sanitizeExportFileName(rawTitle: string): string {
  const normalized = rawTitle
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (normalized || 'reuniao').slice(0, 72);
}

/**
 * Só habilita SRT/VTT quando há timestamps confiáveis (startMs e endMs > startMs)
 * em pelo menos um segmento de fala.
 */
export function hasReliableSubtitlesTimestamps(
  segments: TranscriptSegment[]
): boolean {
  return segments.some(
    (s) =>
      typeof s.startMs === 'number' &&
      typeof s.endMs === 'number' &&
      s.endMs > s.startMs
  );
}

export function buildTranscriptTxt(bundle: MeetingBundle): string {
  const fileById = new Map(bundle.recordingFiles.map((f) => [f.id, f.fileName]));
  const lines: string[] = [
    `Meeting AI — Transcrição`,
    `Reunião: ${bundle.meeting.title}`,
    `Data: ${formatDateTimePtBr(bundle.meeting.scheduledAt)}`,
    `Modalidade: ${MODALITY_LABELS[bundle.meeting.modality]}`,
  ];

  if (bundle.meeting.importStatus === 'parcial') {
    lines.push(
      'Aviso: Importação parcial — alguns trechos ou arquivos falharam ou foram cancelados.'
    );
  }

  lines.push('', '---', '');

  for (const seg of bundle.transcriptSegments) {
    const timeLabel =
      typeof seg.startMs === 'number'
        ? formatMsTimestamp(seg.startMs)
        : formatDuration(seg.timestampSeconds);
    const sourceLabel = seg.sourceFileId
      ? ` [${fileById.get(seg.sourceFileId) ?? seg.sourceFileId}]`
      : '';
    const fileOffset =
      typeof seg.fileStartMs === 'number'
        ? ` (arquivo ${formatMsTimestamp(seg.fileStartMs)})`
        : '';
    lines.push(
      `[${timeLabel}]${sourceLabel}${fileOffset} ${seg.speakerName}: ${seg.text}`
    );
  }

  return lines.join('\n');
}

export function buildTranscriptSrt(segments: TranscriptSegment[]): string {
  const timed = segments.filter(
    (s) =>
      typeof s.startMs === 'number' &&
      typeof s.endMs === 'number' &&
      s.endMs > s.startMs
  );

  return timed
    .map((seg, idx) => {
      const start = formatSrtTime(seg.startMs!);
      const end = formatSrtTime(seg.endMs!);
      const prefix =
        seg.speakerName && seg.speakerName !== 'Locutor não identificado'
          ? `${seg.speakerName}: `
          : '';
      return `${idx + 1}\n${start} --> ${end}\n${prefix}${seg.text}\n`;
    })
    .join('\n');
}

export function buildTranscriptVtt(segments: TranscriptSegment[]): string {
  const timed = segments.filter(
    (s) =>
      typeof s.startMs === 'number' &&
      typeof s.endMs === 'number' &&
      s.endMs > s.startMs
  );

  const body = timed
    .map((seg) => {
      const start = formatVttTime(seg.startMs!);
      const end = formatVttTime(seg.endMs!);
      const prefix =
        seg.speakerName && seg.speakerName !== 'Locutor não identificado'
          ? `${seg.speakerName}: `
          : '';
      return `${start} --> ${end}\n${prefix}${seg.text}\n`;
    })
    .join('\n');

  return `WEBVTT\n\n${body}`;
}

export function getMinutesExportStatusLabel(bundle: MeetingBundle): {
  isApproved: boolean;
  bannerText: string;
  statusDetail: string;
} {
  const m = bundle.minutes;
  if (m && m.approvalStatus === 'aprovada') {
    return {
      isApproved: true,
      bannerText: 'ATA FINAL APROVADA',
      statusDetail: `Aprovada por ${m.approvedBy || 'Responsável'} em ${
        m.approvedAt ? formatDateTimePtBr(m.approvedAt) : 'data não registrada'
      }`,
    };
  }
  return {
    isApproved: false,
    bannerText: 'MINUTA — NÃO APROVADA',
    statusDetail:
      'Documento preliminar sujeito a revisão; exige aprovação explícita para validade como ata final.',
  };
}

function getEffectiveParticipants(bundle: MeetingBundle): Array<{
  name: string;
  role: string | null;
}> {
  const m = bundle.minutes;
  if (m?.confirmedParticipants && m.confirmedParticipants.length > 0) {
    return m.confirmedParticipants.map((p) => ({
      name: p.name,
      role: p.role ?? null,
    }));
  }
  return bundle.participants.map((p) => ({
    name: p.name,
    role: p.role ?? null,
  }));
}

function formatDeadline(dueText?: string | null, dueDateIso?: string | null): string {
  if (dueText && dueDateIso) {
    return `${dueText} (${formatDatePtBr(`${dueDateIso}T12:00:00`)})`;
  }
  if (dueText) return dueText;
  if (dueDateIso) return formatDatePtBr(`${dueDateIso}T12:00:00`);
  return 'A definir';
}

export function buildMinutesMarkdown(bundle: MeetingBundle): string {
  const m = bundle.minutes;
  const statusInfo = getMinutesExportStatusLabel(bundle);
  const participants = getEffectiveParticipants(bundle);
  const agenda = m?.agenda ?? bundle.meeting.agenda;
  const effectiveTitle = m?.title || bundle.meeting.title;
  const dateLabel = m?.date
    ? formatDatePtBr(`${m.date}T12:00:00`)
    : formatDatePtBr(bundle.meeting.scheduledAt);
  const durationLabel =
    bundle.meeting.durationSeconds > 0
      ? formatDurationHuman(bundle.meeting.durationSeconds)
      : 'Não registrada';

  const lines: string[] = [
    `> **${statusInfo.bannerText}** — ${statusInfo.statusDetail}`,
    '',
    `# Ata da Reunião: ${effectiveTitle}`,
    '',
    '## Metadados da Reunião',
    '',
    `- **Situação do documento:** ${statusInfo.bannerText}`,
    `- **ID da reunião:** \`${bundle.meeting.id}\``,
    `- **Data:** ${dateLabel}`,
    `- **Horários:** Início ${m?.startTime || 'a definir'} · Término ${m?.endTime || 'a definir'} · Duração: ${durationLabel}`,
    `- **Modalidade:** ${m?.modality || MODALITY_LABELS[bundle.meeting.modality]}`,
    ...(bundle.meeting.locationOrLink
      ? [`- **Local / Link:** ${bundle.meeting.locationOrLink}`]
      : []),
    `- **Objetivo:** ${m?.objective ?? (bundle.meeting.objective || 'Não informado')}`,
    `- **Participantes confirmados:** ${
      participants.length > 0
        ? participants
            .map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`)
            .join(', ')
        : 'Nenhum participante informado'
    }`,
    '',
    '## Pauta',
    '',
  ];

  if (agenda.length > 0) {
    agenda.forEach((a, idx) => lines.push(`${idx + 1}. ${a}`));
  } else {
    lines.push('- Nenhuma pauta registrada.');
  }
  lines.push('');

  if (m) {
    lines.push('## Resumo Executivo', '', m.summary || 'Não registrado.', '');

    lines.push('## Discussão por Assunto', '');
    if (m.discussionsByTopic && m.discussionsByTopic.length > 0) {
      m.discussionsByTopic.forEach((t) => {
        const refs =
          t.sourceSegmentIds.length > 0
            ? ` (Ref.: ${t.sourceSegmentIds.join(', ')})`
            : '';
        lines.push(`- **${t.topic}:** ${t.summary}${refs}`);
      });
    } else if (m.topicsDiscussed.length > 0) {
      m.topicsDiscussed.forEach((t) => lines.push(`- ${t}`));
    } else {
      lines.push('- Nenhum tópico registrado.');
    }

    lines.push('', '## Propostas Levantadas', '');
    if (m.proposals && m.proposals.length > 0) {
      m.proposals.forEach((p) => {
        const meta = [
          p.proposedBy ? `Proposto por: ${p.proposedBy}` : null,
          p.statusNote ? `Situação: ${p.statusNote}` : null,
          p.sourceSegmentIds.length > 0
            ? `Ref.: ${p.sourceSegmentIds.join(', ')}`
            : null,
        ]
          .filter(Boolean)
          .join(' · ');
        lines.push(`- ${p.description}${meta ? ` (${meta})` : ''}`);
      });
    } else {
      lines.push('- Nenhuma proposta registrada.');
    }

    lines.push('', '## Decisões Tomadas', '');
    if (m.structuredDecisions && m.structuredDecisions.length > 0) {
      m.structuredDecisions.forEach((d) => {
        const meta = [
          `Responsável: ${d.owner || 'A definir'}`,
          d.sourceSegmentIds.length > 0
            ? `Ref.: ${d.sourceSegmentIds.join(', ')}`
            : null,
        ]
          .filter(Boolean)
          .join(' · ');
        lines.push(`- ${d.description} (${meta})`);
      });
    } else if (m.decisions.length > 0) {
      m.decisions.forEach((d) => lines.push(`- ${d}`));
    } else {
      lines.push('- Nenhuma decisão registrada.');
    }

    lines.push('', '## Encaminhamentos', '');
    if (m.followUps && m.followUps.length > 0) {
      m.followUps.forEach((f) => {
        const prazo = formatDeadline(f.dueText, f.dueDateIso);
        const refs =
          f.sourceSegmentIds.length > 0
            ? ` · Ref.: ${f.sourceSegmentIds.join(', ')}`
            : '';
        lines.push(
          `- ${f.description} (Responsável: ${f.owner || 'A definir'} · Prazo: ${prazo}${refs})`
        );
      });
    } else {
      lines.push('- Nenhum encaminhamento registrado.');
    }
  } else {
    lines.push('## Ata', '', 'Nenhuma ata gerada ou redigida para esta reunião.', '');
  }

  lines.push('', '## Plano de Ação', '');
  lines.push('### Ações Efetivadas no Plano de Ação', '');
  if (bundle.actionItems.length > 0) {
    lines.push(
      '| Tarefa | Responsável | Prioridade | Status | Prazo |',
      '| --- | --- | --- | --- | --- |'
    );
    bundle.actionItems.forEach((a) => {
      const due = a.dueDate
        ? formatDatePtBr(`${a.dueDate}T12:00:00`)
        : a.dueText || 'A definir';
      lines.push(
        `| ${a.title.replace(/\|/g, '\\|')} | ${a.assigneeName.replace(/\|/g, '\\|')} | ${ACTION_PRIORITY_LABELS[a.priority]} | ${ACTION_STATUS_LABELS[a.status]} | ${due} |`
      );
    });
  } else {
    lines.push('- Nenhuma tarefa efetivada no Plano de Ação desta reunião.');
  }

  const unlinkedSuggested = (m?.tasks ?? []).filter((t) => !t.linkedActionItemId);
  if (unlinkedSuggested.length > 0) {
    lines.push('', '### Tarefas Sugeridas na Ata (Aguardando Confirmação)', '');
    unlinkedSuggested.forEach((t) => {
      const prazo = formatDeadline(t.dueText, t.dueDateIso);
      const refs =
        t.sourceSegmentIds.length > 0
          ? ` · Ref.: ${t.sourceSegmentIds.join(', ')}`
          : '';
      lines.push(
        `- [ ] **${t.title}** — Responsável: ${t.assignee || 'A definir'} · Prazo: ${prazo}${refs}`
      );
    });
  }

  lines.push('', '## Pendências', '');
  if (m?.pendingItems && m.pendingItems.length > 0) {
    m.pendingItems.forEach((p) => {
      const prazo = formatDeadline(p.dueText, p.dueDateIso);
      const refs =
        p.sourceSegmentIds.length > 0
          ? ` · Ref.: ${p.sourceSegmentIds.join(', ')}`
          : '';
      lines.push(
        `- ${p.description} (Responsável: ${p.owner || 'A definir'} · Prazo: ${prazo}${refs})`
      );
    });
  } else {
    lines.push('- Nenhuma pendência registrada.');
  }

  lines.push('', '## Lacunas e Conflitos Sinalizados', '');
  if (m?.gapsAndConflicts && m.gapsAndConflicts.length > 0) {
    m.gapsAndConflicts.forEach((g) => {
      const refs =
        g.sourceSegmentIds.length > 0
          ? ` (Ref.: ${g.sourceSegmentIds.join(', ')})`
          : '';
      lines.push(`- [${g.kind}] ${g.description}${refs}`);
    });
  } else {
    lines.push('- Nenhuma lacuna ou conflito sinalizado.');
  }

  lines.push('', '## Campos de Aprovação', '');
  lines.push(`- **Situação:** ${statusInfo.bannerText}`);
  lines.push(
    `- **Responsável pela aprovação:** ${
      statusInfo.isApproved && m?.approvedBy
        ? m.approvedBy
        : '______________________________'
    }`
  );
  lines.push(
    `- **Data/Hora da aprovação:** ${
      statusInfo.isApproved && m?.approvedAt
        ? formatDateTimePtBr(m.approvedAt)
        : '____/____/______ ____:____'
    }`
  );
  lines.push(
    `- **Observações de aprovação:** ${
      m?.approvalNote?.trim() || 'Nenhuma observação registrada'
    }`
  );
  lines.push('- **Assinatura / Conferência:** ______________________________');

  return lines.join('\n');
}

/**
 * Gera um arquivo DOCX real (OOXML via biblioteca `docx`) apenas para a reunião selecionada.
 * Nunca utiliza HTML renomeado.
 */
export async function buildMinutesDocxBlob(bundle: MeetingBundle): Promise<Blob> {
  const m = bundle.minutes;
  const statusInfo = getMinutesExportStatusLabel(bundle);
  const participants = getEffectiveParticipants(bundle);
  const agenda = m?.agenda ?? bundle.meeting.agenda;
  const effectiveTitle = m?.title || bundle.meeting.title;
  const dateLabel = m?.date
    ? formatDatePtBr(`${m.date}T12:00:00`)
    : formatDatePtBr(bundle.meeting.scheduledAt);
  const durationLabel =
    bundle.meeting.durationSeconds > 0
      ? formatDurationHuman(bundle.meeting.durationSeconds)
      : 'Não registrada';

  const cellBorders = {
    top: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
    left: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
    right: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
  };

  const makeHeading = (text: string) =>
    new Paragraph({
      text,
      heading: HeadingLevel.HEADING_2,
      spacing: { before: 240, after: 100 },
    });

  const makeBullet = (runs: TextRun[]) =>
    new Paragraph({
      bullet: { level: 0 },
      spacing: { after: 70 },
      children: runs,
    });

  const makeKeyValueRow = (label: string, value: string) =>
    new TableRow({
      children: [
        new TableCell({
          width: { size: 30, type: WidthType.PERCENTAGE },
          borders: cellBorders,
          shading: { fill: 'F3F4F6', type: ShadingType.CLEAR },
          children: [
            new Paragraph({
              spacing: { before: 60, after: 60 },
              children: [new TextRun({ text: label, bold: true, size: 20 })],
            }),
          ],
        }),
        new TableCell({
          width: { size: 70, type: WidthType.PERCENTAGE },
          borders: cellBorders,
          children: [
            new Paragraph({
              spacing: { before: 60, after: 60 },
              children: [new TextRun({ text: value, size: 20 })],
            }),
          ],
        }),
      ],
    });

  const children: Array<Paragraph | Table> = [];

  // Banner de Status (MINUTA — NÃO APROVADA ou ATA FINAL APROVADA)
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              borders: {
                top: {
                  style: BorderStyle.SINGLE,
                  size: 12,
                  color: statusInfo.isApproved ? '059669' : 'D97706',
                },
                bottom: {
                  style: BorderStyle.SINGLE,
                  size: 12,
                  color: statusInfo.isApproved ? '059669' : 'D97706',
                },
                left: {
                  style: BorderStyle.SINGLE,
                  size: 18,
                  color: statusInfo.isApproved ? '059669' : 'D97706',
                },
                right: {
                  style: BorderStyle.SINGLE,
                  size: 12,
                  color: statusInfo.isApproved ? '059669' : 'D97706',
                },
              },
              shading: {
                fill: statusInfo.isApproved ? 'ECFDF5' : 'FEF3C7',
                type: ShadingType.CLEAR,
              },
              children: [
                new Paragraph({
                  spacing: { before: 80, after: 40 },
                  children: [
                    new TextRun({
                      text: statusInfo.bannerText,
                      bold: true,
                      size: 24,
                      color: statusInfo.isApproved ? '065F46' : '92400E',
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { after: 80 },
                  children: [
                    new TextRun({
                      text: statusInfo.statusDetail,
                      size: 19,
                      color: statusInfo.isApproved ? '047857' : '78350F',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // Título Principal
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 220, after: 120 },
      children: [
        new TextRun({
          text: `Ata da Reunião: ${effectiveTitle}`,
          bold: true,
          size: 32,
          color: '111827',
        }),
      ],
    })
  );

  // Metadados
  children.push(makeHeading('1. Metadados da Reunião'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        makeKeyValueRow('Situação', statusInfo.bannerText),
        makeKeyValueRow('Identificador', bundle.meeting.id),
        makeKeyValueRow('Data', dateLabel),
        makeKeyValueRow(
          'Horários e Duração',
          `Início: ${m?.startTime || 'a definir'} · Término: ${m?.endTime || 'a definir'} · Duração: ${durationLabel}`
        ),
        makeKeyValueRow(
          'Modalidade',
          m?.modality || MODALITY_LABELS[bundle.meeting.modality]
        ),
        ...(bundle.meeting.locationOrLink
          ? [makeKeyValueRow('Local / Link', bundle.meeting.locationOrLink)]
          : []),
        makeKeyValueRow(
          'Objetivo',
          m?.objective ?? (bundle.meeting.objective || 'Não informado')
        ),
        makeKeyValueRow(
          'Participantes confirmados',
          participants.length > 0
            ? participants
                .map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`)
                .join(', ')
            : 'Nenhum participante informado'
        ),
      ],
    })
  );

  // Pauta
  children.push(makeHeading('2. Pauta'));
  if (agenda.length > 0) {
    agenda.forEach((item, idx) => {
      children.push(
        new Paragraph({
          spacing: { after: 60 },
          children: [new TextRun({ text: `${idx + 1}. ${item}`, size: 21 })],
        })
      );
    });
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhuma pauta registrada.', italics: true, size: 20 })],
      })
    );
  }

  // Conteúdo da Ata
  children.push(makeHeading('3. Resumo Executivo'));
  children.push(
    new Paragraph({
      spacing: { after: 100 },
      children: [
        new TextRun({
          text: m?.summary || 'Nenhuma ata registrada para esta reunião.',
          size: 21,
        }),
      ],
    })
  );

  children.push(makeHeading('4. Discussão por Assunto'));
  if (m?.discussionsByTopic && m.discussionsByTopic.length > 0) {
    m.discussionsByTopic.forEach((t) => {
      const refs =
        t.sourceSegmentIds.length > 0
          ? ` [Ref.: ${t.sourceSegmentIds.join(', ')}]`
          : '';
      children.push(
        makeBullet([
          new TextRun({ text: `${t.topic}: `, bold: true, size: 20 }),
          new TextRun({ text: `${t.summary}${refs}`, size: 20 }),
        ])
      );
    });
  } else if (m?.topicsDiscussed && m.topicsDiscussed.length > 0) {
    m.topicsDiscussed.forEach((t) =>
      children.push(makeBullet([new TextRun({ text: t, size: 20 })]))
    );
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhum tópico registrado.', italics: true, size: 20 })],
      })
    );
  }

  children.push(makeHeading('5. Propostas Levantadas'));
  if (m?.proposals && m.proposals.length > 0) {
    m.proposals.forEach((p) => {
      const meta = [
        p.proposedBy ? `Proposto por: ${p.proposedBy}` : null,
        p.statusNote ? `Situação: ${p.statusNote}` : null,
        p.sourceSegmentIds.length > 0
          ? `Ref.: ${p.sourceSegmentIds.join(', ')}`
          : null,
      ]
        .filter(Boolean)
        .join(' · ');
      children.push(
        makeBullet([
          new TextRun({ text: p.description, size: 20 }),
          ...(meta ? [new TextRun({ text: ` (${meta})`, size: 18, color: '4B5563' })] : []),
        ])
      );
    });
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhuma proposta registrada.', italics: true, size: 20 })],
      })
    );
  }

  children.push(makeHeading('6. Decisões Tomadas'));
  if (m?.structuredDecisions && m.structuredDecisions.length > 0) {
    m.structuredDecisions.forEach((d) => {
      const refs =
        d.sourceSegmentIds.length > 0
          ? ` · Ref.: ${d.sourceSegmentIds.join(', ')}`
          : '';
      children.push(
        makeBullet([
          new TextRun({ text: d.description, bold: true, size: 20 }),
          new TextRun({
            text: ` (Responsável: ${d.owner || 'A definir'}${refs})`,
            size: 19,
            color: '374151',
          }),
        ])
      );
    });
  } else if (m?.decisions && m.decisions.length > 0) {
    m.decisions.forEach((d) =>
      children.push(makeBullet([new TextRun({ text: d, bold: true, size: 20 })]))
    );
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhuma decisão registrada.', italics: true, size: 20 })],
      })
    );
  }

  children.push(makeHeading('7. Encaminhamentos'));
  if (m?.followUps && m.followUps.length > 0) {
    m.followUps.forEach((f) => {
      const prazo = formatDeadline(f.dueText, f.dueDateIso);
      const refs =
        f.sourceSegmentIds.length > 0
          ? ` · Ref.: ${f.sourceSegmentIds.join(', ')}`
          : '';
      children.push(
        makeBullet([
          new TextRun({ text: f.description, size: 20 }),
          new TextRun({
            text: ` (Responsável: ${f.owner || 'A definir'} · Prazo: ${prazo}${refs})`,
            size: 19,
            color: '374151',
          }),
        ])
      );
    });
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhum encaminhamento registrado.', italics: true, size: 20 })],
      })
    );
  }

  // Plano de Ação
  children.push(makeHeading('8. Plano de Ação'));
  if (bundle.actionItems.length > 0) {
    const headerRow = new TableRow({
      tableHeader: true,
      children: ['Tarefa', 'Responsável', 'Prioridade', 'Status', 'Prazo'].map(
        (col) =>
          new TableCell({
            borders: cellBorders,
            shading: { fill: 'E5E7EB', type: ShadingType.CLEAR },
            children: [
              new Paragraph({
                spacing: { before: 60, after: 60 },
                children: [new TextRun({ text: col, bold: true, size: 19 })],
              }),
            ],
          })
      ),
    });

    const dataRows = bundle.actionItems.map((act) => {
      const due = act.dueDate
        ? formatDatePtBr(`${act.dueDate}T12:00:00`)
        : act.dueText || 'A definir';
      const cells = [
        act.title,
        act.assigneeName,
        ACTION_PRIORITY_LABELS[act.priority],
        ACTION_STATUS_LABELS[act.status],
        due,
      ];
      return new TableRow({
        children: cells.map(
          (val) =>
            new TableCell({
              borders: cellBorders,
              children: [
                new Paragraph({
                  spacing: { before: 50, after: 50 },
                  children: [new TextRun({ text: val, size: 19 })],
                }),
              ],
            })
        ),
      });
    });

    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [headerRow, ...dataRows],
      })
    );
  } else {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: 'Nenhuma ação efetivada no Plano de Ação desta reunião.',
            italics: true,
            size: 20,
          }),
        ],
      })
    );
  }

  const unlinkedSuggested = (m?.tasks ?? []).filter((t) => !t.linkedActionItemId);
  if (unlinkedSuggested.length > 0) {
    children.push(
      new Paragraph({
        spacing: { before: 140, after: 60 },
        children: [
          new TextRun({
            text: 'Tarefas sugeridas na ata (aguardando confirmação manual):',
            bold: true,
            size: 20,
          }),
        ],
      })
    );
    unlinkedSuggested.forEach((t) => {
      const prazo = formatDeadline(t.dueText, t.dueDateIso);
      children.push(
        makeBullet([
          new TextRun({ text: t.title, bold: true, size: 19 }),
          new TextRun({
            text: ` — Responsável: ${t.assignee || 'A definir'} · Prazo: ${prazo}`,
            size: 19,
            color: '4B5563',
          }),
        ])
      );
    });
  }

  // Pendências & Lacunas
  children.push(makeHeading('9. Pendências'));
  if (m?.pendingItems && m.pendingItems.length > 0) {
    m.pendingItems.forEach((p) => {
      const prazo = formatDeadline(p.dueText, p.dueDateIso);
      const refs =
        p.sourceSegmentIds.length > 0
          ? ` · Ref.: ${p.sourceSegmentIds.join(', ')}`
          : '';
      children.push(
        makeBullet([
          new TextRun({ text: p.description, size: 20 }),
          new TextRun({
            text: ` (Responsável: ${p.owner || 'A definir'} · Prazo: ${prazo}${refs})`,
            size: 19,
            color: '374151',
          }),
        ])
      );
    });
  } else {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: 'Nenhuma pendência registrada.', italics: true, size: 20 })],
      })
    );
  }

  children.push(makeHeading('10. Lacunas e Conflitos Sinalizados'));
  if (m?.gapsAndConflicts && m.gapsAndConflicts.length > 0) {
    m.gapsAndConflicts.forEach((g) => {
      const refs =
        g.sourceSegmentIds.length > 0
          ? ` (Ref.: ${g.sourceSegmentIds.join(', ')})`
          : '';
      children.push(
        makeBullet([
          new TextRun({ text: `[${g.kind}] `, bold: true, size: 20 }),
          new TextRun({ text: `${g.description}${refs}`, size: 20 }),
        ])
      );
    });
  } else {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: 'Nenhuma lacuna ou conflito sinalizado.',
            italics: true,
            size: 20,
          }),
        ],
      })
    );
  }

  // Campos de Aprovação
  children.push(makeHeading('11. Campos de Aprovação'));
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        makeKeyValueRow('Situação da Ata', statusInfo.bannerText),
        makeKeyValueRow(
          'Responsável pela aprovação',
          statusInfo.isApproved && m?.approvedBy
            ? m.approvedBy
            : '________________________________________'
        ),
        makeKeyValueRow(
          'Data e hora da aprovação',
          statusInfo.isApproved && m?.approvedAt
            ? formatDateTimePtBr(m.approvedAt)
            : '____/____/______  ____:____'
        ),
        makeKeyValueRow(
          'Observações de aprovação',
          m?.approvalNote?.trim() || 'Nenhuma observação registrada'
        ),
        makeKeyValueRow(
          'Assinatura / Conferência',
          '________________________________________'
        ),
      ],
    })
  );

  const doc = new Document({
    creator: 'Meeting AI',
    title: `Ata — ${effectiveTitle}`,
    description: statusInfo.bannerText,
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${effectiveTitle} · ${statusInfo.bannerText}`,
                    size: 16,
                    color: statusInfo.isApproved ? '065F46' : 'B45309',
                    bold: !statusInfo.isApproved,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: 'Meeting AI · Documento exportado para a reunião selecionada · Página ',
                    size: 16,
                    color: '6B7280',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 16,
                    color: '6B7280',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

export function buildMinutesJson(bundle: MeetingBundle): string {
  return JSON.stringify(
    {
      meeting: {
        id: bundle.meeting.id,
        title: bundle.meeting.title,
        objective: bundle.meeting.objective,
        modality: bundle.meeting.modality,
        scheduledAt: bundle.meeting.scheduledAt,
        startedAt: bundle.meeting.startedAt ?? null,
        endedAt: bundle.meeting.endedAt ?? null,
        importStatus: bundle.meeting.importStatus ?? null,
      },
      participants: bundle.participants.map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role ?? null,
      })),
      minutes: bundle.minutes,
      actionItems: bundle.actionItems,
      recordingFiles: bundle.recordingFiles.map((f) => ({
        id: f.id,
        fileName: f.fileName,
        durationSeconds: f.durationSeconds,
        status: f.status,
      })),
    },
    null,
    2
  );
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerTextDownload(
  content: string,
  fileName: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, fileName);
}
