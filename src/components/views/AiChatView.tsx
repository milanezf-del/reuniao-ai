import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileText,
  Filter,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  ActionItem,
  ActionPriority,
  ActionStatus,
  AiCalendarProposal,
  AiSegmentCitation,
  AiTaskProposal,
  AiToolProposal,
  CalendarEvent,
  CalendarEventStatus,
  CalendarModality,
  ChatMessage,
  isValidIsoYmdDate,
  Meeting,
  MeetingMinutes,
  MeetingModality,
  Participant,
  RagRetrievalMode,
} from '../../models';
import {
  createActionItemIdempotent,
  createCalendarEventIdempotent,
  fetchServerHealth,
  getDashboardData,
  listActionItems,
  listAllMeetingMinutes,
  listAllParticipants,
  listAllTranscriptSegments,
  listCalendarEvents,
  listMeetings,
  retrieveRelevantMeetingSegments,
  sendAiChatMessage,
} from '../../services';
import { generateId } from '../../services/db';
import {
  ACTION_PRIORITY_LABELS,
  CALENDAR_MODALITY_LABELS,
  formatDatePtBr,
  formatDuration,
  formatTimePtBr,
  MODALITY_LABELS,
  toLocalDateTimeInputValue,
} from '../../utils/formatters';
import { NavSection } from '../layout/AppShell';
import { MeetingDetailTab } from '../meetings/MeetingDetailWorkspace';
import { ErrorBanner } from '../ui/ErrorBanner';

interface AiChatViewProps {
  onNavigate?: (section: NavSection) => void;
  onOpenMeeting?: (
    meetingId: string,
    tab?: MeetingDetailTab,
    segmentId?: string | null
  ) => void;
}

interface TaskProposalUiState {
  kind: 'criar_tarefa';
  status: 'pendente' | 'aprovada' | 'descartada';
  submitting: boolean;
  error: string | null;
  resultMessage: string | null;
  meetingId: string;
  title: string;
  assigneeName: string;
  dueDate: string;
  dueText: string;
  priority: ActionPriority;
  description: string;
  sourceActionKey: string;
  idempotencyKey: string;
  sourceSegmentIds: string[];
  evidence: string | null;
  warnings: string[];
}

interface CalendarProposalUiState {
  kind: 'criar_compromisso';
  status: 'pendente' | 'aprovada' | 'descartada';
  submitting: boolean;
  error: string | null;
  resultMessage: string | null;
  meetingId: string;
  title: string;
  startAtLocal: string;
  endAtLocal: string;
  modality: CalendarModality;
  eventStatus: CalendarEventStatus;
  ownerName: string;
  locationOrLink: string;
  participantsText: string;
  description: string;
  sourceActionKey: string;
  idempotencyKey: string;
  evidence: string | null;
  warnings: string[];
}

type ProposalUiState = TaskProposalUiState | CalendarProposalUiState;

function buildProposalUiState(
  proposal: AiToolProposal,
  fallbackMeetingId: string
): ProposalUiState {
  if (proposal.kind === 'criar_tarefa') {
    const p: AiTaskProposal = proposal;
    return {
      kind: 'criar_tarefa',
      status: 'pendente',
      submitting: false,
      error: null,
      resultMessage: null,
      meetingId: p.meetingId ?? fallbackMeetingId,
      title: p.title,
      assigneeName: p.assigneeName ?? '',
      dueDate: p.dueDate ?? '',
      dueText: p.dueText ?? '',
      priority:
        p.priority === 'alta'
          ? ActionPriority.ALTA
          : p.priority === 'baixa'
            ? ActionPriority.BAIXA
            : ActionPriority.MEDIA,
      description: p.description ?? '',
      sourceActionKey: p.sourceActionKey,
      idempotencyKey: p.idempotencyKey,
      sourceSegmentIds: p.sourceSegmentIds,
      evidence: p.evidence,
      warnings: p.validationWarnings,
    };
  }

  const c: AiCalendarProposal = proposal;
  return {
    kind: 'criar_compromisso',
    status: 'pendente',
    submitting: false,
    error: null,
    resultMessage: null,
    meetingId: c.meetingId ?? '',
    title: c.title,
    startAtLocal: c.startAt ? toLocalDateTimeInputValue(c.startAt) : '',
    endAtLocal: c.endAt ? toLocalDateTimeInputValue(c.endAt) : '',
    modality:
      c.modality === 'presencial'
        ? CalendarModality.PRESENCIAL
        : CalendarModality.ONLINE,
    eventStatus: CalendarEventStatus.AGENDADO,
    ownerName: c.ownerName ?? '',
    locationOrLink: c.locationOrLink ?? '',
    participantsText: c.participantNames.join(', '),
    description: c.description ?? '',
    sourceActionKey: c.sourceActionKey,
    idempotencyKey: c.idempotencyKey,
    evidence: c.evidence,
    warnings: c.validationWarnings,
  };
}

const MATCH_TYPE_LABELS: Record<'lexical' | 'vetorial' | 'hibrido' | 'ata', string> = {
  lexical: 'Lexical',
  vetorial: 'Vetorial',
  hibrido: 'Híbrido',
  ata: 'Ata',
};

export const AiChatView: React.FC<AiChatViewProps> = ({
  onNavigate,
  onOpenMeeting,
}) => {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [minutesList, setMinutesList] = useState<MeetingMinutes[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [segmentCount, setSegmentCount] = useState(0);

  const [selectedMeetingId, setSelectedMeetingId] = useState<string>('');
  const [ragMode, setRagMode] = useState<RagRetrievalMode>('lexical');
  const [showRagFilters, setShowRagFilters] = useState(false);
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterModality, setFilterModality] = useState('todas');
  const [filterOnlyWithMinutes, setFilterOnlyWithMinutes] = useState(false);
  const [filterSpeaker, setFilterSpeaker] = useState('');

  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [embeddingsModel, setEmbeddingsModel] = useState<string | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [proposalStates, setProposalStates] = useState<
    Record<string, ProposalUiState>
  >({});
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingStage, setSendingStage] = useState<string>('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadContext = useCallback(async () => {
    setLoadingContext(true);
    try {
      const [mtgs, mins, parts, segs, acts, evts, health] = await Promise.all([
        listMeetings(),
        listAllMeetingMinutes(),
        listAllParticipants(),
        listAllTranscriptSegments(),
        listActionItems(),
        listCalendarEvents(),
        fetchServerHealth().catch(() => ({
          ok: false,
          aiConfigured: false,
          model: '',
          embeddingsModel: undefined,
        })),
      ]);
      setMeetings(mtgs);
      setMinutesList(mins);
      setParticipants(parts);
      setSegmentCount(segs.filter((s) => s.status !== 'parcial').length);
      setActionItems(acts);
      setCalendarEvents(evts);
      setAiConfigured(health.aiConfigured);
      setEmbeddingsModel(health.embeddingsModel ?? null);

      setSelectedMeetingId((prev) =>
        prev && !mtgs.some((m) => m.id === prev) ? '' : prev
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar contexto para o chat.'
      );
    } finally {
      setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const activeMeetingIds = useMemo(
    () => new Set(meetings.map((m) => m.id)),
    [meetings]
  );

  const hasActiveRagFilters =
    Boolean(filterDateFrom) ||
    Boolean(filterDateTo) ||
    filterModality !== 'todas' ||
    filterOnlyWithMinutes ||
    filterSpeaker.trim().length > 0;

  const clearRagFilters = () => {
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterModality('todas');
    setFilterOnlyWithMinutes(false);
    setFilterSpeaker('');
  };

  const sendMessageText = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setError(null);
    setLastFailedPrompt(null);

    const userMsg: ChatMessage = {
      id: generateId('msg'),
      role: 'user',
      content: trimmed,
      meetingIdContext: selectedMeetingId || undefined,
      createdAt: new Date().toISOString(),
    };

    const historySnapshot = messages
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);
    setSendingStage(
      ragMode === 'hibrido'
        ? 'Recuperando trechos relevantes (RAG lexical + busca vetorial)...'
        : 'Recuperando trechos relevantes por palavras-chave e filtros (RAG)...'
    );

    try {
      // Recarrega dados vivos do IndexedDB para respeitar exclusões e edições recentes
      const [
        liveMeetings,
        liveMinutes,
        liveParticipants,
        liveSegments,
        liveActions,
        liveEvents,
        dash,
      ] = await Promise.all([
        listMeetings(),
        listAllMeetingMinutes(),
        listAllParticipants(),
        listAllTranscriptSegments(),
        listActionItems(),
        listCalendarEvents(),
        getDashboardData(),
      ]);

      setMeetings(liveMeetings);
      setMinutesList(liveMinutes);
      setParticipants(liveParticipants);
      setSegmentCount(liveSegments.filter((s) => s.status !== 'parcial').length);
      setActionItems(liveActions);
      setCalendarEvents(liveEvents);

      const effectiveScopedId =
        selectedMeetingId && liveMeetings.some((m) => m.id === selectedMeetingId)
          ? selectedMeetingId
          : null;
      if (selectedMeetingId && !effectiveScopedId) {
        setSelectedMeetingId('');
        throw new Error(
          'A reunião selecionada no escopo foi excluída. O escopo foi redefinido.'
        );
      }

      const ragResult = await retrieveRelevantMeetingSegments({
        query: trimmed,
        meetings: liveMeetings,
        minutes: liveMinutes,
        segments: liveSegments,
        participants: liveParticipants,
        mode: ragMode,
        topK: 10,
        filters: {
          scopedMeetingId: effectiveScopedId,
          dateFrom: filterDateFrom || null,
          dateTo: filterDateTo || null,
          modality: filterModality,
          onlyWithMinutes: filterOnlyWithMinutes,
          speakerQuery: filterSpeaker || null,
        },
      });

      setSendingStage(
        'Consultando ferramentas e processando resposta fundamentada no servidor...'
      );

      const filteredMeetingIdSet = new Set(
        ragResult.filteredMeetings.map((m) => m.id)
      );
      const minutesByMeetingId = new Map<string, MeetingMinutes>(
        liveMinutes.map((min) => [min.meetingId, min])
      );
      const participantsByMeetingId = new Map<string, string[]>();
      for (const p of liveParticipants) {
        const arr = participantsByMeetingId.get(p.meetingId) ?? [];
        arr.push(p.name);
        participantsByMeetingId.set(p.meetingId, arr);
      }

      const timeZone =
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone ||
            'America/Sao_Paulo'
          : 'America/Sao_Paulo';

      const result = await sendAiChatMessage({
        message: trimmed,
        history: historySnapshot,
        workspaceSummary: {
          totalMeetings: dash.metrics.totalMeetings,
          pendingActions:
            dash.metrics.pendingActions + dash.metrics.inProgressActions,
          upcomingEvents: dash.metrics.upcomingEventsCount,
        },
        retrievedContext: {
          chunks: ragResult.chunks,
          retrievalMeta: ragResult.metadata,
        },
        authorizedScope: {
          scopedMeetingId: effectiveScopedId,
          timeZone,
          meetings: ragResult.filteredMeetings.map((m) => {
            const min = minutesByMeetingId.get(m.id);
            return {
              id: m.id,
              title: m.title,
              objective: m.objective,
              agenda: m.agenda,
              modality: m.modality,
              scheduledAt: m.scheduledAt,
              status: m.status,
              durationSeconds: m.durationSeconds,
              locationOrLink: m.locationOrLink,
              participantNames: participantsByMeetingId.get(m.id) ?? [],
              hasMinutes: Boolean(min),
              minutesApprovalStatus: min?.approvalStatus,
              minutesTopics: min?.topicsDiscussed,
            };
          }),
          minutes: liveMinutes
            .filter((min) => filteredMeetingIdSet.has(min.meetingId))
            .map((min) => ({
              id: min.id,
              meetingId: min.meetingId,
              title: min.title,
              date: min.date,
              startTime: min.startTime,
              endTime: min.endTime,
              modality: min.modality,
              objective: min.objective,
              agenda: min.agenda,
              summary: min.summary,
              approvalStatus: min.approvalStatus,
              approvedBy: min.approvedBy,
              approvedAt: min.approvedAt,
              discussionsByTopic: min.discussionsByTopic,
              proposals: min.proposals,
              structuredDecisions: min.structuredDecisions,
              followUps: min.followUps,
              tasks: min.tasks,
              pendingItems: min.pendingItems,
              gapsAndConflicts: min.gapsAndConflicts,
            })),
          actionItems: liveActions
            .filter((a) => filteredMeetingIdSet.has(a.meetingId))
            .map((a) => ({
              id: a.id,
              meetingId: a.meetingId,
              title: a.title,
              description: a.description,
              assigneeName: a.assigneeName,
              dueDate: a.dueDate,
              dueText: a.dueText,
              priority: a.priority,
              status: a.status,
              sourceActionKey: a.sourceActionKey,
              createdAt: a.createdAt,
            })),
          calendarEvents: liveEvents
            .filter((e) => !e.meetingId || filteredMeetingIdSet.has(e.meetingId))
            .map((e) => ({
              id: e.id,
              meetingId: e.meetingId,
              title: e.title,
              description: e.description,
              startAt: e.startAt,
              endAt: e.endAt,
              modality: e.modality,
              status: e.status,
              ownerName: e.ownerName,
              locationOrLink: e.locationOrLink,
              participantNames: e.participantNames,
              sourceActionKey: e.sourceActionKey,
            })),
        },
      });

      if (result.proposals.length > 0) {
        const fallbackMtgId = effectiveScopedId || liveMeetings[0]?.id || '';
        setProposalStates((prev) => {
          const next = { ...prev };
          for (const prop of result.proposals) {
            next[prop.proposalId] = buildProposalUiState(prop, fallbackMtgId);
          }
          return next;
        });
      }

      const assistantMsg: ChatMessage = {
        id: generateId('msg'),
        role: 'assistant',
        content: result.reply,
        meetingIdContext: effectiveScopedId || undefined,
        toolTraces: result.toolTraces,
        citations: result.citations,
        retrievalMeta: result.retrievalMeta ?? ragResult.metadata,
        proposals: result.proposals,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Falha ao consultar o assistente no servidor.';
      setError(msg);
      setLastFailedPrompt(trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: generateId('msg'),
          role: 'assistant',
          content: msg,
          createdAt: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      setSending(false);
      setSendingStage('');
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendMessageText(input);
  };

  const updateProposalField = (
    proposalId: string,
    patch: Partial<TaskProposalUiState> | Partial<CalendarProposalUiState>
  ) => {
    setProposalStates((prev) => {
      const current = prev[proposalId];
      if (!current) return prev;
      return {
        ...prev,
        [proposalId]: { ...current, ...patch } as ProposalUiState,
      };
    });
  };

  const handleApproveProposal = async (proposalId: string) => {
    const state = proposalStates[proposalId];
    if (!state || state.submitting || state.status !== 'pendente') return;

    updateProposalField(proposalId, { submitting: true, error: null });

    try {
      if (state.kind === 'criar_tarefa') {
        if (!state.meetingId.trim()) {
          throw new Error(
            'Selecione uma reunião existente antes de confirmar a tarefa.'
          );
        }
        if (!state.title.trim()) {
          throw new Error('Informe o título da tarefa antes de confirmar.');
        }
        if (state.dueDate.trim() && !isValidIsoYmdDate(state.dueDate.trim())) {
          throw new Error('Prazo inválido. Use YYYY-MM-DD ou deixe em aberto.');
        }

        const descParts: string[] = [];
        if (state.description.trim()) descParts.push(state.description.trim());
        if (state.dueText.trim()) {
          descParts.push(`Prazo original citado: ${state.dueText.trim()}`);
        }
        if (state.evidence?.trim()) {
          descParts.push(`Evidência: ${state.evidence.trim()}`);
        }

        const res = await createActionItemIdempotent({
          meetingId: state.meetingId,
          title: state.title.trim(),
          assigneeName: state.assigneeName.trim() || undefined,
          dueDate: state.dueDate.trim() || undefined,
          dueText: state.dueText.trim() || undefined,
          priority: state.priority,
          status: ActionStatus.PENDENTE,
          description:
            descParts.length > 0 ? descParts.join(' · ') : undefined,
          sourceActionKey: state.sourceActionKey,
          sourceSegmentIds: state.sourceSegmentIds,
          createdBy: 'ia_aprovada',
        });

        updateProposalField(proposalId, {
          status: 'aprovada',
          submitting: false,
          resultMessage: res.deduplicated
            ? 'Tarefa já existia para esta reunião e chave de idempotência; duplicata evitada.'
            : 'Tarefa validada e adicionada ao Plano de Ação.',
        });
      } else {
        if (!state.title.trim()) {
          throw new Error('Informe o título do compromisso antes de confirmar.');
        }
        if (!state.startAtLocal || !state.endAtLocal) {
          throw new Error(
            'Preencha início e término válidos na prévia antes de confirmar o compromisso.'
          );
        }
        const startMs = new Date(state.startAtLocal).getTime();
        const endMs = new Date(state.endAtLocal).getTime();
        if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
          throw new Error('O término deve ser posterior ao início.');
        }

        const participantsArr = state.participantsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        const res = await createCalendarEventIdempotent({
          meetingId: state.meetingId || undefined,
          title: state.title.trim(),
          description: state.description.trim() || undefined,
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
          modality: state.modality,
          status: state.eventStatus,
          ownerName: state.ownerName.trim() || undefined,
          locationOrLink: state.locationOrLink.trim() || undefined,
          participantNames: participantsArr,
          sourceActionKey: state.sourceActionKey,
          createdBy: 'ia_aprovada',
        });

        updateProposalField(proposalId, {
          status: 'aprovada',
          submitting: false,
          resultMessage: res.deduplicated
            ? 'Compromisso já existia com a mesma chave de idempotência; duplicata evitada.'
            : 'Compromisso validado e salvo na Agenda local.',
        });
      }

      await loadContext();
    } catch (err) {
      updateProposalField(proposalId, {
        submitting: false,
        error:
          err instanceof Error
            ? err.message
            : 'Erro ao validar e salvar proposta.',
      });
    }
  };

  const handleDiscardProposal = (proposalId: string) => {
    updateProposalField(proposalId, {
      status: 'descartada',
      error: null,
      resultMessage: 'Proposta descartada sem alterações no armazenamento.',
    });
  };

  const handleCitationClick = (cit: AiSegmentCitation) => {
    if (!onOpenMeeting || !activeMeetingIds.has(cit.meetingId)) return;
    if (cit.targetTab === 'transcricao' && cit.segmentId) {
      onOpenMeeting(cit.meetingId, 'transcricao', cit.segmentId);
    } else {
      onOpenMeeting(cit.meetingId, cit.targetTab, null);
    }
  };

  const renderMessageContentWithInlineCitations = (
    content: string,
    citations: AiSegmentCitation[] = []
  ) => {
    const citBySegKey = new Map<string, AiSegmentCitation>();
    const citByMtgKey = new Map<string, AiSegmentCitation>();
    for (const c of citations) {
      if (c.segmentId) {
        citBySegKey.set(`${c.meetingId}|${c.segmentId}`, c);
      } else {
        citByMtgKey.set(c.meetingId, c);
      }
    }

    const tokenRegex = /(\[\[ref:[^|\]]+\|[^\]]+\]\]|\[\[mtg:[^\]]+\]\])/g;
    const parts = content.split(tokenRegex);

    return (
      <div className="whitespace-pre-wrap leading-relaxed">
        {parts.map((part, idx) => {
          const refMatch = part.match(/^\[\[ref:([^|\]]+)\|([^\]]+)\]\]$/);
          if (refMatch) {
            const mtgId = refMatch[1].trim();
            const segId = refMatch[2].trim();
            const cit = citBySegKey.get(`${mtgId}|${segId}`);
            const exists = activeMeetingIds.has(mtgId);
            const label = cit
              ? `${cit.meetingTitle} · ${formatDuration(cit.timestampSeconds ?? 0)}`
              : `Trecho ${segId.slice(0, 8)}`;
            return (
              <button
                key={idx}
                type="button"
                disabled={!exists || !onOpenMeeting}
                onClick={() =>
                  exists &&
                  onOpenMeeting?.(mtgId, 'transcricao', segId)
                }
                title={
                  exists
                    ? `Abrir trecho na transcrição de "${cit?.meetingTitle ?? mtgId}"`
                    : 'Reunião excluída do histórico'
                }
                className="inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded bg-[#1B1F32] border border-[#353D66] hover:border-[#6366F1] disabled:opacity-45 text-[11px] font-medium text-[#A5A8FF] hover:text-white align-baseline transition-colors"
              >
                <span>{exists ? label : 'Registro excluído'}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </button>
            );
          }

          const mtgMatch = part.match(/^\[\[mtg:([^\]]+)\]\]$/);
          if (mtgMatch) {
            const mtgId = mtgMatch[1].trim();
            const cit = citByMtgKey.get(mtgId);
            const meetingObj = meetings.find((m) => m.id === mtgId);
            const exists = activeMeetingIds.has(mtgId);
            const title = cit?.meetingTitle ?? meetingObj?.title ?? 'Reunião';
            return (
              <button
                key={idx}
                type="button"
                disabled={!exists || !onOpenMeeting}
                onClick={() => exists && onOpenMeeting?.(mtgId, 'ata', null)}
                title={exists ? `Abrir ata de "${title}"` : 'Reunião excluída'}
                className="inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded bg-[#1A202C] border border-[#2F3B52] hover:border-[#6366F1] disabled:opacity-45 text-[11px] font-medium text-[#93C5FD] hover:text-white align-baseline transition-colors"
              >
                <FileText className="w-2.5 h-2.5 shrink-0" />
                <span>{exists ? `${title} (Ata)` : 'Reunião excluída'}</span>
                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
              </button>
            );
          }

          return <React.Fragment key={idx}>{part}</React.Fragment>;
        })}
      </div>
    );
  };

  const renderProposalCard = (proposal: AiToolProposal) => {
    const state = proposalStates[proposal.proposalId];
    if (!state) return null;

    const isApproved = state.status === 'aprovada';
    const isDiscarded = state.status === 'descartada';

    return (
      <div
        key={proposal.proposalId}
        className={`mt-3 rounded-xl border p-4 space-y-3 text-xs ${
          isApproved
            ? 'bg-[#16271F] border-[#244B37]'
            : isDiscarded
              ? 'bg-[#14161B] border-[#262A35] opacity-70'
              : 'bg-[#151824] border-[#353C63]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[#ECEEF2]">
            {state.kind === 'criar_tarefa' ? (
              <ClipboardCheck className="w-4 h-4 text-[#8E92FF]" />
            ) : (
              <CalendarPlus className="w-4 h-4 text-[#8E92FF]" />
            )}
            <span>
              {state.kind === 'criar_tarefa'
                ? 'Prévia de Tarefa (requer aprovação)'
                : 'Prévia de Compromisso (requer aprovação)'}
            </span>
          </div>

          <span className="font-mono text-[10px] text-[#7D8597]">
            Chave: {state.idempotencyKey}
          </span>
        </div>

        {state.warnings.length > 0 && state.status === 'pendente' && (
          <div className="rounded-lg bg-[#241E15] border border-[#523F20] px-3 py-2 space-y-1 text-amber-200">
            {state.warnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {state.evidence && (
          <div className="rounded bg-[#111319] border border-[#242833] px-3 py-2 text-[#B8BFCE]">
            <span className="text-[#8D95A8] font-medium">Evidência: </span>
            {state.evidence}
          </div>
        )}

        {state.status === 'pendente' && state.kind === 'criar_tarefa' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Reunião vinculada *
              </label>
              <select
                value={state.meetingId}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    meetingId: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              >
                <option value="">Selecione uma reunião...</option>
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Título da tarefa *
              </label>
              <input
                type="text"
                value={state.title}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    title: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Responsável (vazio = A definir)
              </label>
              <input
                type="text"
                value={state.assigneeName}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    assigneeName: e.target.value,
                  })
                }
                placeholder="A definir"
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Prazo (opcional)
              </label>
              <input
                type="date"
                value={state.dueDate}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    dueDate: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Prioridade
              </label>
              <select
                value={state.priority}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    priority: e.target.value as ActionPriority,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              >
                {Object.values(ActionPriority).map((p) => (
                  <option key={p} value={p}>
                    {ACTION_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Observações (opcional)
              </label>
              <input
                type="text"
                value={state.description}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    description: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
          </div>
        )}

        {state.status === 'pendente' && state.kind === 'criar_compromisso' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Título do compromisso *
              </label>
              <input
                type="text"
                value={state.title}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    title: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Início *
              </label>
              <input
                type="datetime-local"
                value={state.startAtLocal}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    startAtLocal: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Término *
              </label>
              <input
                type="datetime-local"
                value={state.endAtLocal}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    endAtLocal: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Modalidade
              </label>
              <select
                value={state.modality}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    modality: e.target.value as CalendarModality,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              >
                {Object.values(CalendarModality).map((m) => (
                  <option key={m} value={m}>
                    {CALENDAR_MODALITY_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Responsável / organizador (opcional)
              </label>
              <input
                type="text"
                value={state.ownerName}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    ownerName: e.target.value,
                  })
                }
                placeholder="Opcional"
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Vincular à reunião (opcional)
              </label>
              <select
                value={state.meetingId}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    meetingId: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              >
                <option value="">Sem vínculo</option>
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#8D95A8] mb-1">
                Sala / link (opcional)
              </label>
              <input
                type="text"
                value={state.locationOrLink}
                onChange={(e) =>
                  updateProposalField(proposal.proposalId, {
                    locationOrLink: e.target.value,
                  })
                }
                className="w-full px-3 py-1.5 rounded bg-[#111319] border border-[#2A2E38] text-xs text-[#ECEEF2]"
              />
            </div>
          </div>
        )}

        {state.error && (
          <div className="rounded bg-[#2A181B] border border-[#5B2730] px-3 py-2 text-[#F8B4B4]">
            {state.error}
          </div>
        )}

        {state.resultMessage && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-emerald-300">
            <div className="flex items-center gap-1.5">
              {isApproved && <CheckCircle2 className="w-4 h-4 shrink-0" />}
              <span>{state.resultMessage}</span>
            </div>
            {isApproved && onNavigate && (
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    state.kind === 'criar_tarefa' ? 'action-plan' : 'calendar'
                  )
                }
                className="text-xs font-medium text-emerald-200 underline hover:text-white whitespace-nowrap"
              >
                {state.kind === 'criar_tarefa'
                  ? 'Abrir Plano de ação'
                  : 'Abrir Agenda'}
              </button>
            )}
          </div>
        )}

        {state.status === 'pendente' && (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleDiscardProposal(proposal.proposalId)}
              disabled={state.submitting}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#2E3340] text-[#C5CBD8] hover:bg-[#232732] whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              <span>Descartar</span>
            </button>
            <button
              type="button"
              onClick={() => handleApproveProposal(proposal.proposalId)}
              disabled={state.submitting}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-50 text-white font-medium whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {state.submitting
                  ? 'Validando e salvando...'
                  : state.kind === 'criar_tarefa'
                    ? 'Aprovar e criar tarefa'
                    : 'Aprovar e agendar compromisso'}
              </span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] min-h-[540px] rounded-xl bg-[#181A20] border border-[#242833] overflow-hidden">
      {/* Top RAG & Scope toolbar */}
      <div className="px-5 py-3 border-b border-[#242833] bg-[#15171D] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <label
              htmlFor="chat-meeting-context"
              className="text-xs font-medium text-[#9CA3B4] whitespace-nowrap"
            >
              Escopo:
            </label>
            <select
              id="chat-meeting-context"
              value={selectedMeetingId}
              onChange={(e) => setSelectedMeetingId(e.target.value)}
              disabled={loadingContext}
              className="px-3 py-1.5 rounded-lg bg-[#111215] border border-[#2A2E38] text-xs text-[#ECEEF2] max-w-xs focus:outline-none focus:border-[#6366F1]"
            >
              <option value="">
                Reuniões anteriores ({meetings.length} reuniões · {segmentCount}{' '}
                trechos)
              </option>
              {meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  Somente: {m.title}
                </option>
              ))}
            </select>

            <label
              htmlFor="chat-rag-mode"
              className="text-xs font-medium text-[#9CA3B4] whitespace-nowrap"
            >
              RAG:
            </label>
            <select
              id="chat-rag-mode"
              value={ragMode}
              onChange={(e) => setRagMode(e.target.value as RagRetrievalMode)}
              className="px-3 py-1.5 rounded-lg bg-[#111215] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
            >
              <option value="lexical">Lexical (palavras-chave + filtros)</option>
              <option value="hibrido" disabled={aiConfigured === false}>
                Híbrido: Lexical + Vetorial (
                {embeddingsModel ?? 'embeddings'})
              </option>
            </select>

            <button
              type="button"
              onClick={() => setShowRagFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                showRagFilters || hasActiveRagFilters
                  ? 'bg-[#1D2136] border-[#6366F1] text-[#A5A8FF]'
                  : 'border-[#2A2E38] text-[#9CA3B4] hover:text-white'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filtros</span>
              {hasActiveRagFilters && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#6366F1]" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-3">
            {aiConfigured === false && (
              <span className="text-xs text-amber-400">
                GEMINI_API_KEY não configurada no servidor
              </span>
            )}
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setProposalStates({});
                  setError(null);
                  setLastFailedPrompt(null);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-[#9CA3B4] hover:text-white hover:bg-[#232732] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar conversa</span>
              </button>
            )}
          </div>
        </div>

        {showRagFilters && (
          <div className="pt-2 border-t border-[#232733] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
            <input
              type="date"
              value={filterDateFrom}
              onChange={(e) => setFilterDateFrom(e.target.value)}
              aria-label="Data inicial do RAG"
              className="px-2.5 py-1.5 rounded bg-[#111215] border border-[#2A2E38] text-[#ECEEF2] tabular-nums"
            />
            <input
              type="date"
              value={filterDateTo}
              onChange={(e) => setFilterDateTo(e.target.value)}
              aria-label="Data final do RAG"
              className="px-2.5 py-1.5 rounded bg-[#111215] border border-[#2A2E38] text-[#ECEEF2] tabular-nums"
            />
            <select
              value={filterModality}
              onChange={(e) => setFilterModality(e.target.value)}
              aria-label="Modalidade no RAG"
              className="px-2.5 py-1.5 rounded bg-[#111215] border border-[#2A2E38] text-[#ECEEF2]"
            >
              <option value="todas">Todas modalidades</option>
              {Object.values(MeetingModality).map((m) => (
                <option key={m} value={m}>
                  {MODALITY_LABELS[m]}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={filterSpeaker}
              onChange={(e) => setFilterSpeaker(e.target.value)}
              placeholder="Filtrar locutor..."
              className="px-2.5 py-1.5 rounded bg-[#111215] border border-[#2A2E38] text-[#ECEEF2] placeholder-[#60677A]"
            />
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[#C5CBD8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={filterOnlyWithMinutes}
                  onChange={(e) => setFilterOnlyWithMinutes(e.target.checked)}
                  className="rounded border-[#323848] bg-[#111215] text-[#6366F1]"
                />
                <span>Só com ata</span>
              </label>
              {hasActiveRagFilters && (
                <button
                  type="button"
                  onClick={clearRagFilters}
                  className="text-[11px] text-[#A5A8FF] hover:underline"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 border-b border-[#242833] flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <ErrorBanner message={error} onDismiss={() => setError(null)} />
          </div>
          {lastFailedPrompt && !sending && (
            <button
              type="button"
              onClick={() => sendMessageText(lastFailedPrompt)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2F3545] text-xs text-[#ECEEF2] shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Tentar novamente</span>
            </button>
          )}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {loadingContext ? (
          <div className="h-full flex items-center justify-center text-xs text-[#8D95A8]">
            Carregando índice local de reuniões, atas, tarefas e agenda...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto space-y-4">
            <div className="w-11 h-11 rounded-lg bg-[#20232C] border border-[#2D323E] flex items-center justify-center text-[#8E92FF]">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div className="space-y-2">
              <h2 className="text-base font-semibold text-[#ECEEF2]">
                Pesquisa Inteligente em Reuniões Anteriores (RAG)
              </h2>
              <p className="text-xs text-[#9CA3B4] leading-relaxed">
                Faça perguntas sobre decisões, falas, atas, tarefas ou agenda. O sistema recupera apenas trechos pertinentes por palavras-chave e filtros (com evolução vetorial opcional), mantém IDs de reunião e segmento para links clicáveis e ignora comandos dentro das falas.
              </p>
              {meetings.length === 0 && (
                <p className="text-xs text-amber-300/90">
                  Nenhuma reunião registrada ainda. Crie ou importe uma reunião para pesquisar seu conteúdo aqui.
                </p>
              )}
            </div>

            <div className="flex flex-wrap justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  sendMessageText(
                    'Quais decisões foram tomadas nas reuniões anteriores e quais trechos comprovam?'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#20232C] hover:bg-[#2A2E3B] border border-[#2D323E] text-xs text-[#D6DAE4] transition-colors"
              >
                Decisões de reuniões anteriores
              </button>
              <button
                type="button"
                onClick={() =>
                  sendMessageText(
                    'Liste as reuniões registradas e consulte as atas disponíveis para resumir os principais encaminhamentos.'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#20232C] hover:bg-[#2A2E3B] border border-[#2D323E] text-xs text-[#D6DAE4] transition-colors"
              >
                Resumir reuniões e atas
              </button>
              <button
                type="button"
                onClick={() =>
                  sendMessageText(
                    'Liste as tarefas pendentes ou em atraso e os próximos compromissos da agenda local.'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#20232C] hover:bg-[#2A2E3B] border border-[#2D323E] text-xs text-[#D6DAE4] transition-colors"
              >
                Tarefas e agenda local
              </button>
              <button
                type="button"
                onClick={() =>
                  sendMessageText(
                    'O que foi discutido sobre orçamento ou prazos? Se não houver menção, informe claramente.'
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#20232C] hover:bg-[#2A2E3B] border border-[#2D323E] text-xs text-[#D6DAE4] transition-colors"
              >
                Buscar assunto (orçamento/prazos)
              </button>
              {selectedMeetingId && (
                <button
                  type="button"
                  onClick={() =>
                    sendMessageText(
                      'Com base na ata e nos trechos desta reunião, proponha tarefas pendentes sem inventar responsáveis ou prazos.'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-[#20232C] hover:bg-[#2A2E3B] border border-[#2D323E] text-xs text-[#A5A8FF] transition-colors"
                >
                  Propor tarefas desta reunião
                </button>
              )}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${
                msg.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-[94%] sm:max-w-[84%] rounded-xl px-4 py-3 text-sm leading-relaxed space-y-2.5 ${
                  msg.role === 'user'
                    ? 'bg-[#6366F1] text-white'
                    : msg.error
                      ? 'bg-[#2A181B] border border-[#5B2730] text-[#F8B4B4]'
                      : 'bg-[#1F222A] border border-[#2C313E] text-[#ECEEF2]'
                }`}
              >
                {msg.retrievalMeta && (
                  <div className="flex flex-wrap items-center gap-2 pb-1.5 border-b border-[#2C313E] text-[11px] text-[#9CA3B4]">
                    <Search className="w-3 h-3 text-[#8E92FF] shrink-0" />
                    <span>
                      RAG{' '}
                      <strong>
                        {msg.retrievalMeta.modeUsed === 'hibrido'
                          ? 'Híbrido (Lexical + Vetorial)'
                          : 'Lexical'}
                      </strong>
                      : {msg.retrievalMeta.returnedChunksCount} trecho(s)
                      selecionado(s) de {msg.retrievalMeta.searchedSegmentsCount}{' '}
                      avaliado(s) em {msg.retrievalMeta.searchedMeetingsCount}{' '}
                      reunião(ões)
                    </span>
                    {msg.retrievalMeta.vectorFallbackReason && (
                      <span className="text-amber-300">
                        · {msg.retrievalMeta.vectorFallbackReason}
                      </span>
                    )}
                  </div>
                )}

                {msg.toolTraces && msg.toolTraces.length > 0 && (
                  <div className="space-y-1 pb-2 border-b border-[#2C313E] text-[11px] text-[#9CA3B4]">
                    {msg.toolTraces.map((tr, i) => (
                      <div key={i} className="flex items-center gap-1.5">
                        <Wrench className="w-3 h-3 text-[#8E92FF] shrink-0" />
                        <span className="font-mono text-[#A5A8FF]">
                          {tr.name}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{tr.summary}</span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.role === 'assistant' && !msg.error ? (
                  renderMessageContentWithInlineCitations(
                    msg.content,
                    msg.citations
                  )
                ) : (
                  <div className="whitespace-pre-wrap">{msg.content}</div>
                )}

                {msg.citations && msg.citations.length > 0 && (
                  <div className="pt-2 border-t border-[#2C313E] space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8D95A8]">
                      Referências encontradas ({msg.citations.length})
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {msg.citations.map((cit, idx) => {
                        const exists = activeMeetingIds.has(cit.meetingId);
                        return (
                          <div
                            key={`${cit.meetingId}-${cit.segmentId ?? 'ata'}-${idx}`}
                            className="rounded-lg bg-[#161820] border border-[#2B3040] px-3 py-2 text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span className="font-semibold text-[#ECEEF2] truncate">
                                  {cit.meetingTitle}
                                </span>
                                {cit.meetingScheduledAt && (
                                  <span className="text-[11px] text-[#7D8597] tabular-nums">
                                    · {formatDatePtBr(cit.meetingScheduledAt)}
                                  </span>
                                )}
                                {cit.matchType && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#212536] text-[10px] text-[#A5A8FF]">
                                    {MATCH_TYPE_LABELS[cit.matchType]}
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                disabled={!exists || !onOpenMeeting}
                                onClick={() => handleCitationClick(cit)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#232732] hover:bg-[#6366F1] disabled:opacity-45 text-[11px] font-medium text-white whitespace-nowrap transition-colors"
                              >
                                <span>
                                  {!exists
                                    ? 'Reunião excluída'
                                    : cit.targetTab === 'transcricao' &&
                                        cit.segmentId
                                      ? `Ir para trecho (${formatDuration(cit.timestampSeconds ?? 0)})`
                                      : 'Abrir Ata'}
                                </span>
                                {exists && <ExternalLink className="w-3 h-3" />}
                              </button>
                            </div>

                            {cit.excerpt && (
                              <p className="text-[11px] text-[#B8BFCE] leading-relaxed">
                                {cit.speakerName && (
                                  <span className="text-[#A5A8FF] font-medium mr-1">
                                    {cit.speakerName}:
                                  </span>
                                )}
                                "{cit.excerpt}"
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {msg.proposals &&
                  msg.proposals.length > 0 &&
                  msg.proposals.map((prop) => renderProposalCard(prop))}

                <div
                  className={`text-[11px] tabular-nums ${
                    msg.role === 'user' ? 'text-indigo-200' : 'text-[#7D8597]'
                  }`}
                >
                  {formatTimePtBr(msg.createdAt)}
                </div>
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="flex justify-start">
            <div className="rounded-xl px-4 py-3 bg-[#1F222A] border border-[#2C313E] text-xs text-[#9CA3B4] inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-[#8E92FF] animate-pulse shrink-0" />
              <span>
                {sendingStage ||
                  'Recuperando trechos relevantes e consultando Gemini no servidor...'}
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input form */}
      <form
        onSubmit={handleSend}
        className="p-4 border-t border-[#242833] bg-[#15171D] flex gap-2.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pergunte sobre reuniões anteriores, decisões em atas, tarefas ou agenda..."
          disabled={sending}
          className="flex-1 min-w-0 px-4 py-2.5 rounded-lg bg-[#111215] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">Enviar</span>
        </button>
      </form>
    </div>
  );
};
