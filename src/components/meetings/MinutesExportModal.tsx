import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  FileText,
  Printer,
  ShieldAlert,
  X,
} from 'lucide-react';
import { MeetingBundle } from '../../models';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDurationHuman,
  MODALITY_LABELS,
} from '../../utils/formatters';
import {
  buildMinutesDocxBlob,
  buildMinutesMarkdown,
  getMinutesExportStatusLabel,
  sanitizeExportFileName,
  triggerBlobDownload,
  triggerTextDownload,
} from '../../utils/transcriptExport';
import { ErrorBanner } from '../ui/ErrorBanner';

interface MinutesExportModalProps {
  open: boolean;
  bundle: MeetingBundle;
  onClose: () => void;
}

function safeFormatDate(dateOrIso?: string | null): string {
  if (!dateOrIso) return 'A definir';
  const normalized = dateOrIso.includes('T')
    ? dateOrIso
    : `${dateOrIso}T12:00:00`;
  return formatDatePtBr(normalized);
}

function formatDeadline(
  dueText?: string | null,
  dueDateIso?: string | null
): string {
  if (dueText && dueDateIso) {
    return `${dueText} (${safeFormatDate(dueDateIso)})`;
  }
  if (dueText) return dueText;
  if (dueDateIso) return safeFormatDate(dueDateIso);
  return 'A definir';
}

const PrintableMinutesDocument: React.FC<{ bundle: MeetingBundle }> = ({
  bundle,
}) => {
  const m = bundle.minutes;
  const statusInfo = getMinutesExportStatusLabel(bundle);
  const effectiveTitle = m?.title || bundle.meeting.title;
  const dateLabel = m?.date
    ? safeFormatDate(m.date)
    : formatDatePtBr(bundle.meeting.scheduledAt);
  const durationLabel =
    bundle.meeting.durationSeconds > 0
      ? formatDurationHuman(bundle.meeting.durationSeconds)
      : 'Não registrada';

  const participants =
    m?.confirmedParticipants && m.confirmedParticipants.length > 0
      ? m.confirmedParticipants.map((p) => ({
          name: p.name,
          role: p.role ?? null,
        }))
      : bundle.participants.map((p) => ({
          name: p.name,
          role: p.role ?? null,
        }));

  const agenda = m?.agenda ?? bundle.meeting.agenda;
  const unlinkedSuggestedTasks = (m?.tasks ?? []).filter(
    (t) => !t.linkedActionItemId
  );

  return (
    <article className="bg-white text-gray-900 font-sans text-[13px] leading-relaxed">
      {/* Cabeçalho / Faixa de situação (MINUTA ou APROVADA) */}
      <div
        className={`print-avoid-break rounded-md border-2 p-3.5 mb-5 ${
          statusInfo.isApproved
            ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
            : 'border-amber-600 bg-amber-50 text-amber-950'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-sm tracking-wide uppercase">
            {statusInfo.isApproved ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            )}
            <span>{statusInfo.bannerText}</span>
          </div>
          <span className="text-[11px] font-mono text-gray-700">
            Reunião ID: {bundle.meeting.id}
          </span>
        </div>
        <p className="text-xs mt-1">{statusInfo.statusDetail}</p>
      </div>

      {/* Título principal */}
      <header className="border-b-2 border-gray-800 pb-3 mb-5">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">
          Meeting AI · Documento Formal de Reunião
        </p>
        <h1 className="text-2xl font-bold text-gray-950 mt-0.5">
          Ata da Reunião: {effectiveTitle}
        </h1>
      </header>

      {/* 1. Metadados */}
      <section className="print-avoid-break mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2.5">
          1. Metadados da Reunião
        </h2>
        <table className="w-full border-collapse text-xs">
          <tbody>
            <tr className="border border-gray-300">
              <th className="w-48 text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Situação do documento
              </th>
              <td
                className={`px-3 py-1.5 font-bold ${
                  statusInfo.isApproved ? 'text-emerald-800' : 'text-amber-800'
                }`}
              >
                {statusInfo.bannerText}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Data
              </th>
              <td className="px-3 py-1.5 tabular-nums">{dateLabel}</td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Horários e Duração
              </th>
              <td className="px-3 py-1.5 tabular-nums">
                Início: {m?.startTime || 'a definir'} · Término:{' '}
                {m?.endTime || 'a definir'} · Duração: {durationLabel}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Modalidade
              </th>
              <td className="px-3 py-1.5">
                {m?.modality || MODALITY_LABELS[bundle.meeting.modality]}
              </td>
            </tr>
            {bundle.meeting.locationOrLink && (
              <tr className="border border-gray-300">
                <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                  Local / Link
                </th>
                <td className="px-3 py-1.5 break-all">
                  {bundle.meeting.locationOrLink}
                </td>
              </tr>
            )}
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Objetivo
              </th>
              <td className="px-3 py-1.5">
                {m?.objective ?? (bundle.meeting.objective || 'Não informado')}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-1.5 border-r border-gray-300">
                Participantes confirmados
              </th>
              <td className="px-3 py-1.5">
                {participants.length > 0
                  ? participants
                      .map((p) => `${p.name}${p.role ? ` (${p.role})` : ''}`)
                      .join(', ')
                  : 'Nenhum participante informado'}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* 2. Pauta */}
      <section className="print-avoid-break mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          2. Pauta
        </h2>
        {agenda.length > 0 ? (
          <ol className="list-decimal list-inside space-y-1 text-gray-800">
            {agenda.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ol>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhuma pauta registrada.
          </p>
        )}
      </section>

      {/* 3. Resumo Executivo */}
      <section className="print-avoid-break mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          3. Resumo Executivo
        </h2>
        <p className="text-gray-800 whitespace-pre-wrap">
          {m?.summary ||
            'Nenhuma ata foi gerada ou redigida ainda para esta reunião. Documento emitido preliminarmente com metadados e plano de ação existentes.'}
        </p>
      </section>

      {/* 4. Discussão por Assunto */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          4. Discussão por Assunto
        </h2>
        {m?.discussionsByTopic && m.discussionsByTopic.length > 0 ? (
          <ul className="list-disc list-inside space-y-2 text-gray-800">
            {m.discussionsByTopic.map((t) => (
              <li key={t.id}>
                <strong>{t.topic}:</strong> {t.summary}
                {t.sourceSegmentIds.length > 0 && (
                  <span className="text-[11px] font-mono text-gray-500 ml-1">
                    [Ref.: {t.sourceSegmentIds.join(', ')}]
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : m?.topicsDiscussed && m.topicsDiscussed.length > 0 ? (
          <ul className="list-disc list-inside space-y-1 text-gray-800">
            {m.topicsDiscussed.map((t, idx) => (
              <li key={idx}>{t}</li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhum assunto registrado.
          </p>
        )}
      </section>

      {/* 5. Propostas Levantadas */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          5. Propostas Levantadas (sem decisão definitiva)
        </h2>
        {m?.proposals && m.proposals.length > 0 ? (
          <ul className="list-disc list-inside space-y-1.5 text-gray-800">
            {m.proposals.map((p) => (
              <li key={p.id}>
                <span>{p.description}</span>
                <span className="text-xs text-gray-600 ml-1">
                  (Proposto por: {p.proposedBy || 'A definir'}
                  {p.statusNote ? ` · ${p.statusNote}` : ''}
                  {p.sourceSegmentIds.length > 0
                    ? ` · Ref.: ${p.sourceSegmentIds.join(', ')}`
                    : ''}
                  )
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhuma proposta registrada separadamente.
          </p>
        )}
      </section>

      {/* 6. Decisões Tomadas */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          6. Decisões Tomadas
        </h2>
        {m?.structuredDecisions && m.structuredDecisions.length > 0 ? (
          <ul className="list-disc list-inside space-y-1.5 text-gray-900">
            {m.structuredDecisions.map((d) => (
              <li key={d.id}>
                <strong>{d.description}</strong>{' '}
                <span className="text-xs text-gray-600">
                  (Responsável: {d.owner || 'A definir'}
                  {d.sourceSegmentIds.length > 0
                    ? ` · Ref.: ${d.sourceSegmentIds.join(', ')}`
                    : ''}
                  )
                </span>
              </li>
            ))}
          </ul>
        ) : m?.decisions && m.decisions.length > 0 ? (
          <ul className="list-disc list-inside space-y-1 text-gray-900">
            {m.decisions.map((d, idx) => (
              <li key={idx}>
                <strong>{d}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhuma decisão registrada.
          </p>
        )}
      </section>

      {/* 7. Encaminhamentos */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          7. Encaminhamentos
        </h2>
        {m?.followUps && m.followUps.length > 0 ? (
          <ul className="list-disc list-inside space-y-1.5 text-gray-800">
            {m.followUps.map((f) => (
              <li key={f.id}>
                <span>{f.description}</span>{' '}
                <span className="text-xs text-gray-600">
                  (Responsável: {f.owner || 'A definir'} · Prazo:{' '}
                  {formatDeadline(f.dueText, f.dueDateIso)}
                  {f.sourceSegmentIds.length > 0
                    ? ` · Ref.: ${f.sourceSegmentIds.join(', ')}`
                    : ''}
                  )
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhum encaminhamento registrado.
          </p>
        )}
      </section>

      {/* 8. Plano de Ação */}
      <section className="print-avoid-break mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2.5">
          8. Plano de Ação
        </h2>
        {bundle.actionItems.length > 0 ? (
          <table className="w-full border-collapse text-xs mb-3">
            <thead>
              <tr className="bg-gray-100 border border-gray-300 text-gray-800">
                <th className="text-left px-2.5 py-1.5 border-r border-gray-300">
                  Tarefa
                </th>
                <th className="text-left px-2.5 py-1.5 border-r border-gray-300">
                  Responsável
                </th>
                <th className="text-left px-2.5 py-1.5 border-r border-gray-300">
                  Prioridade
                </th>
                <th className="text-left px-2.5 py-1.5 border-r border-gray-300">
                  Status
                </th>
                <th className="text-left px-2.5 py-1.5">Prazo</th>
              </tr>
            </thead>
            <tbody>
              {bundle.actionItems.map((act) => (
                <tr key={act.id} className="border border-gray-300">
                  <td className="px-2.5 py-1.5 border-r border-gray-300 font-medium text-gray-900">
                    {act.title}
                  </td>
                  <td className="px-2.5 py-1.5 border-r border-gray-300">
                    {act.assigneeName}
                  </td>
                  <td className="px-2.5 py-1.5 border-r border-gray-300">
                    {ACTION_PRIORITY_LABELS[act.priority]}
                  </td>
                  <td className="px-2.5 py-1.5 border-r border-gray-300">
                    {ACTION_STATUS_LABELS[act.status]}
                  </td>
                  <td className="px-2.5 py-1.5 tabular-nums">
                    {act.dueDate
                      ? safeFormatDate(act.dueDate)
                      : act.dueText || 'A definir'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-gray-500 italic text-xs mb-2">
            Nenhuma tarefa efetivada no Plano de Ação desta reunião.
          </p>
        )}

        {unlinkedSuggestedTasks.length > 0 && (
          <div className="rounded border border-gray-300 bg-gray-50 p-3 mt-2">
            <p className="text-xs font-semibold text-gray-800 mb-1.5">
              Tarefas sugeridas na ata (aguardando confirmação manual):
            </p>
            <ul className="list-disc list-inside space-y-1 text-xs text-gray-700">
              {unlinkedSuggestedTasks.map((t) => (
                <li key={t.id}>
                  <strong>{t.title}</strong> — Responsável:{' '}
                  {t.assignee || 'A definir'} · Prazo:{' '}
                  {formatDeadline(t.dueText, t.dueDateIso)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 9. Pendências */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          9. Pendências
        </h2>
        {m?.pendingItems && m.pendingItems.length > 0 ? (
          <ul className="list-disc list-inside space-y-1 text-gray-800">
            {m.pendingItems.map((p) => (
              <li key={p.id}>
                <span>{p.description}</span>{' '}
                <span className="text-xs text-gray-600">
                  (Responsável: {p.owner || 'A definir'} · Prazo:{' '}
                  {formatDeadline(p.dueText, p.dueDateIso)}
                  {p.sourceSegmentIds.length > 0
                    ? ` · Ref.: ${p.sourceSegmentIds.join(', ')}`
                    : ''}
                  )
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhuma pendência registrada.
          </p>
        )}
      </section>

      {/* 10. Lacunas e Conflitos */}
      <section className="mb-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2">
          10. Lacunas e Conflitos Sinalizados
        </h2>
        {m?.gapsAndConflicts && m.gapsAndConflicts.length > 0 ? (
          <ul className="list-disc list-inside space-y-1 text-gray-800">
            {m.gapsAndConflicts.map((g) => (
              <li key={g.id}>
                <strong className="uppercase text-xs">[{g.kind}]</strong>{' '}
                {g.description}
                {g.sourceSegmentIds.length > 0 && (
                  <span className="text-[11px] font-mono text-gray-500 ml-1">
                    (Ref.: {g.sourceSegmentIds.join(', ')})
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-gray-500 italic text-xs">
            Nenhuma lacuna ou conflito sinalizado.
          </p>
        )}
      </section>

      {/* 11. Campos de Aprovação */}
      <section className="print-avoid-break mb-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-indigo-900 border-b border-gray-300 pb-1 mb-2.5">
          11. Campos de Aprovação
        </h2>
        <table className="w-full border-collapse text-xs">
          <tbody>
            <tr className="border border-gray-300">
              <th className="w-52 text-left bg-gray-100 font-semibold text-gray-800 px-3 py-2 border-r border-gray-300">
                Situação da Ata
              </th>
              <td
                className={`px-3 py-2 font-bold ${
                  statusInfo.isApproved ? 'text-emerald-800' : 'text-amber-800'
                }`}
              >
                {statusInfo.bannerText}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-2 border-r border-gray-300">
                Responsável pela aprovação
              </th>
              <td className="px-3 py-2">
                {statusInfo.isApproved && m?.approvedBy
                  ? m.approvedBy
                  : '____________________________________________'}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-2 border-r border-gray-300">
                Data e hora da aprovação
              </th>
              <td className="px-3 py-2 tabular-nums">
                {statusInfo.isApproved && m?.approvedAt
                  ? formatDateTimePtBr(m.approvedAt)
                  : '____/____/______  ____:____'}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-2 border-r border-gray-300">
                Observações de aprovação
              </th>
              <td className="px-3 py-2">
                {m?.approvalNote?.trim() || 'Nenhuma observação registrada'}
              </td>
            </tr>
            <tr className="border border-gray-300">
              <th className="text-left bg-gray-100 font-semibold text-gray-800 px-3 py-2 border-r border-gray-300">
                Assinatura / Conferência
              </th>
              <td className="px-3 py-3 text-gray-600">
                ____________________________________________
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <footer className="border-t border-gray-300 pt-2.5 text-[11px] text-gray-500 flex flex-wrap justify-between gap-2">
        <span>Meeting AI · Exportação restrita à reunião selecionada</span>
        <span className="tabular-nums">
          Emitido em {formatDateTimePtBr(new Date().toISOString())}
        </span>
      </footer>
    </article>
  );
};

export const MinutesExportModal: React.FC<MinutesExportModalProps> = ({
  open,
  bundle,
  onClose,
}) => {
  const [previewMode, setPreviewMode] = useState<'documento' | 'markdown'>(
    'documento'
  );
  const [exportingDocx, setExportingDocx] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-minutes');
    return () => {
      document.body.classList.remove('printing-minutes');
    };
  }, [open]);

  const statusInfo = useMemo(
    () => getMinutesExportStatusLabel(bundle),
    [bundle]
  );

  const markdownPreview = useMemo(
    () => buildMinutesMarkdown(bundle),
    [bundle]
  );

  const fileBaseName = useMemo(
    () => sanitizeExportFileName(bundle.meeting.title),
    [bundle.meeting.title]
  );

  if (!open) return null;

  const handleDownloadMarkdown = () => {
    setExportError(null);
    triggerTextDownload(
      markdownPreview,
      `${fileBaseName}_ata.md`,
      'text/markdown;charset=utf-8'
    );
  };

  const handleDownloadDocx = async () => {
    setExportingDocx(true);
    setExportError(null);
    try {
      const blob = await buildMinutesDocxBlob(bundle);
      triggerBlobDownload(blob, `${fileBaseName}_ata.docx`);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Não foi possível gerar o arquivo DOCX.'
      );
    } finally {
      setExportingDocx(false);
    }
  };

  const handlePrintPdf = () => {
    setExportError(null);
    window.print();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-[2px] print:hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="minutes-export-modal-title"
      >
        <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-xl bg-[#16181E] border border-[#2A2F3D] shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#252A36] bg-[#181B22]">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span
                  className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide ${
                    statusInfo.isApproved
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }`}
                >
                  {!statusInfo.isApproved && (
                    <AlertTriangle className="w-3.5 h-3.5" />
                  )}
                  <span>{statusInfo.bannerText}</span>
                </span>
                <span className="text-xs text-[#7D8597]">·</span>
                <span className="text-xs text-[#9CA3B4] truncate">
                  Escopo: somente esta reunião ({bundle.meeting.title})
                </span>
              </div>
              <h2
                id="minutes-export-modal-title"
                className="text-base font-semibold text-[#ECEEF2]"
              >
                Prévia e Exportação da Ata
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar prévia de exportação"
              className="p-2 rounded-lg text-[#9CA3B4] hover:text-white hover:bg-[#252934] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Controls Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[#252A36] bg-[#14161C]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewMode('documento')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  previewMode === 'documento'
                    ? 'bg-[#262A38] text-white border border-[#3B4258]'
                    : 'text-[#9CA3B4] hover:text-white hover:bg-[#1E212B]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Prévia PDF / DOCX</span>
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('markdown')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  previewMode === 'markdown'
                    ? 'bg-[#262A38] text-white border border-[#3B4258]'
                    : 'text-[#9CA3B4] hover:text-white hover:bg-[#1E212B]'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>Prévia Markdown (.md)</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar .md</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadDocx}
                disabled={exportingDocx}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] disabled:opacity-50 text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5 text-[#8E92FF]" />
                <span>{exportingDocx ? 'Gerando DOCX...' : 'Baixar .docx'}</span>
              </button>
              <button
                type="button"
                onClick={handlePrintPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimir / Salvar PDF</span>
              </button>
            </div>
          </div>

          {exportError && (
            <div className="px-5 pt-3">
              <ErrorBanner
                message={exportError}
                onDismiss={() => setExportError(null)}
              />
            </div>
          )}

          {/* Preview Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-[#0F1116]">
            {previewMode === 'documento' ? (
              <div className="max-w-[820px] mx-auto space-y-3">
                <p className="text-[11px] text-[#8D95A8] text-center">
                  Layout dedicado para impressão em papel A4 / Salvar como PDF e
                  referência estrutural para o arquivo DOCX real.
                </p>
                <div className="rounded-lg bg-white p-6 sm:p-10 shadow-2xl border border-[#2B303D]">
                  <PrintableMinutesDocument bundle={bundle} />
                </div>
              </div>
            ) : (
              <div className="max-w-4xl mx-auto rounded-lg bg-[#121419] border border-[#262B37] p-4 sm:p-5">
                <pre className="text-xs font-mono text-[#D6DAE4] whitespace-pre-wrap leading-relaxed">
                  {markdownPreview}
                </pre>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Portal exclusivo de impressão multi-página (@media print) */}
      {createPortal(
        <div id="printable-minutes-portal" className="hidden print:block">
          <PrintableMinutesDocument bundle={bundle} />
        </div>,
        document.body
      )}
    </>
  );
};
