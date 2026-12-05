import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileAudio,
  FileText,
  GitBranch,
  ListChecks,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  ActionPriority,
  ActionStatus,
  GapConflictKind,
  MeetingBundle,
  MeetingMinutes,
  MeetingModality,
  MeetingStatus,
  MinutesDecisionItem,
  MinutesFollowUpItem,
  MinutesGapConflictItem,
  MinutesPendingItem,
  MinutesProposalItem,
  MinutesTaskDraftItem,
  MinutesTopicDiscussion,
  TranscriptSegment,
  TranscriptSource,
} from '../../models';
import {
  addParticipantToMeeting,
  addTranscriptSegment,
  approveMeetingMinutes,
  confirmSuggestedTasksBatch,
  createActionItem,
  deleteActionItem,
  deleteMeetingMinutes,
  deleteMeetingTranscriptAndDerived,
  deleteTranscriptSegment,
  generateMinutesFromMeetingData,
  promoteMinutesTaskToActionItem,
  removeParticipantFromMeeting,
  saveMeetingMinutes,
  updateActionItem,
  updateMeeting,
  updateTranscriptSegment,
} from '../../services';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  formatBytes,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDuration,
  formatDurationHuman,
  formatMsTimestamp,
  formatTimePtBr,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
  toLocalDateTimeInputValue,
} from '../../utils/formatters';
import {
  buildMinutesDocxBlob,
  buildMinutesJson,
  buildMinutesMarkdown,
  buildTranscriptSrt,
  buildTranscriptTxt,
  buildTranscriptVtt,
  hasReliableSubtitlesTimestamps,
  sanitizeExportFileName,
  triggerBlobDownload,
  triggerTextDownload,
} from '../../utils/transcriptExport';
import { ConfirmModal } from '../ui/ConfirmModal';
import { ErrorBanner } from '../ui/ErrorBanner';
import { MinutesExportModal } from './MinutesExportModal';

export type MeetingDetailTab = 'transcricao' | 'resumo' | 'ata' | 'plano_acao';

interface MeetingDetailWorkspaceProps {
  bundle: MeetingBundle;
  initialTab?: MeetingDetailTab;
  initialSegmentId?: string | null;
  initialEditMode?: boolean;
  onBackToList: () => void;
  onRefreshBundle: (meetingId: string) => Promise<void>;
  onRequestDeleteMeeting: (meetingId: string) => void;
}

interface EditableMinutesDraft {
  summary: string;
  discussionsByTopic: MinutesTopicDiscussion[];
  proposals: MinutesProposalItem[];
  structuredDecisions: MinutesDecisionItem[];
  followUps: MinutesFollowUpItem[];
  tasks: MinutesTaskDraftItem[];
  pendingItems: MinutesPendingItem[];
  gapsAndConflicts: MinutesGapConflictItem[];
}

function buildDraftFromMinutes(
  minutes: MeetingMinutes | null
): EditableMinutesDraft {
  if (!minutes) {
    return {
      summary: '',
      discussionsByTopic: [],
      proposals: [],
      structuredDecisions: [],
      followUps: [],
      tasks: [],
      pendingItems: [],
      gapsAndConflicts: [],
    };
  }

  const discussionsByTopic: MinutesTopicDiscussion[] =
    minutes.discussionsByTopic && minutes.discussionsByTopic.length > 0
      ? minutes.discussionsByTopic
      : (minutes.topicsDiscussed ?? []).map((t, idx) => ({
          id: `top_legacy_${idx}`,
          topic: t,
          summary: t,
          sourceSegmentIds: [],
        }));

  const structuredDecisions: MinutesDecisionItem[] =
    minutes.structuredDecisions && minutes.structuredDecisions.length > 0
      ? minutes.structuredDecisions
      : (minutes.decisions ?? []).map((d, idx) => ({
          id: `dec_legacy_${idx}`,
          description: d,
          owner: null,
          sourceSegmentIds: [],
        }));

  return {
    summary: minutes.summary ?? '',
    discussionsByTopic,
    proposals: minutes.proposals ?? [],
    structuredDecisions,
    followUps: minutes.followUps ?? [],
    tasks: minutes.tasks ?? [],
    pendingItems: minutes.pendingItems ?? [],
    gapsAndConflicts: minutes.gapsAndConflicts ?? [],
  };
}

function makeTempId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

const GAP_KIND_LABELS: Record<GapConflictKind, string> = {
  lacuna: 'Lacuna',
  conflito: 'Conflito',
  informacao_ausente: 'Info a definir',
};

export const MeetingDetailWorkspace: React.FC<MeetingDetailWorkspaceProps> = ({
  bundle,
  initialTab = 'transcricao',
  initialSegmentId = null,
  initialEditMode = false,
  onBackToList,
  onRefreshBundle,
  onRequestDeleteMeeting,
}) => {
  const [activeTab, setActiveTab] = useState<MeetingDetailTab>(initialTab);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Highlight & scroll-to-segment navigation state
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<string | null>(
    initialSegmentId
  );
  const [returnTabAfterJump, setReturnTabAfterJump] =
    useState<MeetingDetailTab | null>(null);
  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Meeting metadata edit
  const [editingMetadata, setEditingMetadata] = useState(initialEditMode);
  const [editTitle, setEditTitle] = useState(bundle.meeting.title);
  const [editObjective, setEditObjective] = useState(bundle.meeting.objective);
  const [editModality, setEditModality] = useState<MeetingModality>(
    bundle.meeting.modality
  );
  const [editStatus, setEditStatus] = useState<MeetingStatus>(
    bundle.meeting.status
  );
  const [editScheduledAt, setEditScheduledAt] = useState(
    toLocalDateTimeInputValue(bundle.meeting.scheduledAt)
  );
  const [editLocation, setEditLocation] = useState(
    bundle.meeting.locationOrLink ?? ''
  );
  const [editAgendaText, setEditAgendaText] = useState(
    bundle.meeting.agenda.join('\n')
  );

  // Participants quick add
  const [newPartName, setNewPartName] = useState('');
  const [newPartRole, setNewPartRole] = useState('');

  // Transcript controls
  const [newSpeaker, setNewSpeaker] = useState(
    bundle.participants[0]?.name ?? ''
  );
  const [newSegmentText, setNewSegmentText] = useState('');
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSegSpeaker, setEditingSegSpeaker] = useState('');
  const [editingSegText, setEditingSegText] = useState('');

  // Minutes generation, editing & approval
  const [generatingMinutes, setGeneratingMinutes] = useState(false);
  const [editingMinutes, setEditingMinutes] = useState(false);
  const [minutesDraft, setMinutesDraft] = useState<EditableMinutesDraft>(() =>
    buildDraftFromMinutes(bundle.minutes)
  );
  const [savingMinutes, setSavingMinutes] = useState(false);
  const [approverName, setApproverName] = useState('');
  const [approvalNote, setApprovalNote] = useState('');
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [approving, setApproving] = useState(false);
  const [promotingTaskId, setPromotingTaskId] = useState<string | null>(null);

  // Action plan quick add & editable suggested tasks
  const [quickActionTitle, setQuickActionTitle] = useState('');
  const [quickActionAssignee, setQuickActionAssignee] = useState(
    bundle.participants[0]?.name ?? ''
  );
  const [quickActionDue, setQuickActionDue] = useState('');
  const [quickActionPriority, setQuickActionPriority] = useState<ActionPriority>(
    ActionPriority.MEDIA
  );
  const [tabTaskDrafts, setTabTaskDrafts] = useState<
    Record<
      string,
      {
        selected: boolean;
        title: string;
        assigneeName: string;
        dueDate: string;
        priority: ActionPriority;
      }
    >
  >({});
  const [confirmingTabBatch, setConfirmingTabBatch] = useState(false);

  // Export preview & confirmed deletion states
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportingDocxQuick, setExportingDocxQuick] = useState(false);
  const [confirmDeleteSegmentId, setConfirmDeleteSegmentId] = useState<
    string | null
  >(null);
  const [confirmDeleteTranscriptOpen, setConfirmDeleteTranscriptOpen] =
    useState(false);
  const [deleteTranscriptAlsoMinutes, setDeleteTranscriptAlsoMinutes] =
    useState(false);
  const [confirmDeleteMinutesOpen, setConfirmDeleteMinutesOpen] =
    useState(false);
  const [deleteMinutesAlsoAtaTasks, setDeleteMinutesAlsoAtaTasks] =
    useState(false);
  const [confirmDeleteActionId, setConfirmDeleteActionId] = useState<
    string | null
  >(null);
  const [deletingRecord, setDeletingRecord] = useState(false);

  useEffect(() => {
    setEditTitle(bundle.meeting.title);
    setEditObjective(bundle.meeting.objective);
    setEditModality(bundle.meeting.modality);
    setEditStatus(bundle.meeting.status);
    setEditScheduledAt(toLocalDateTimeInputValue(bundle.meeting.scheduledAt));
    setEditLocation(bundle.meeting.locationOrLink ?? '');
    setEditAgendaText(bundle.meeting.agenda.join('\n'));
    if (!editingMinutes) {
      setMinutesDraft(buildDraftFromMinutes(bundle.minutes));
    }
    if (bundle.participants.length > 0) {
      setNewSpeaker((prev) => prev || bundle.participants[0].name);
      setQuickActionAssignee((prev) => prev || bundle.participants[0].name);
    }
    const nextDrafts: Record<
      string,
      {
        selected: boolean;
        title: string;
        assigneeName: string;
        dueDate: string;
        priority: ActionPriority;
      }
    > = {};
    for (const t of bundle.minutes?.tasks ?? []) {
      if (!t.linkedActionItemId) {
        nextDrafts[t.id] = {
          selected: false,
          title: t.title,
          assigneeName: t.assignee ?? '',
          dueDate: t.dueDateIso ?? '',
          priority:
            t.priority === 'alta'
              ? ActionPriority.ALTA
              : t.priority === 'baixa'
                ? ActionPriority.BAIXA
                : ActionPriority.MEDIA,
        };
      }
    }
    setTabTaskDrafts(nextDrafts);
  }, [bundle, editingMinutes]);

  useEffect(() => {
    setActiveTab(initialSegmentId ? 'transcricao' : initialTab);
    setHighlightedSegmentId(initialSegmentId ?? null);
    setEditingMetadata(Boolean(initialEditMode));
  }, [initialTab, initialSegmentId, initialEditMode, bundle.meeting.id]);

  // Scroll to highlighted segment when jumping from Ata / Resumo -> Transcrição
  useEffect(() => {
    if (activeTab !== 'transcricao' || !highlightedSegmentId) return;
    const timer = window.setTimeout(() => {
      const el = segmentRefs.current[highlightedSegmentId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [activeTab, highlightedSegmentId]);

  const finalSegments = useMemo(
    () => bundle.transcriptSegments.filter((s) => s.status !== 'parcial'),
    [bundle.transcriptSegments]
  );

  const segmentById = useMemo(() => {
    const map = new Map<string, TranscriptSegment>();
    bundle.transcriptSegments.forEach((s) => map.set(s.id, s));
    return map;
  }, [bundle.transcriptSegments]);

  const subtitlesSupported = useMemo(
    () => hasReliableSubtitlesTimestamps(bundle.transcriptSegments),
    [bundle.transcriptSegments]
  );

  const jumpToSegment = (segmentId: string, fromTab: MeetingDetailTab) => {
    setReturnTabAfterJump(fromTab);
    setHighlightedSegmentId(segmentId);
    setActiveTab('transcricao');
  };

  const renderSourceSegmentLinks = (
    ids: string[],
    fromTab: MeetingDetailTab
  ) => {
    if (!ids || ids.length === 0) {
      return (
        <span className="text-[11px] text-[#7D8597]">
          Sem ID de segmento associado
        </span>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[#7D8597]">Origem:</span>
        {ids.map((id) => {
          const seg = segmentById.get(id);
          const timeHint = seg
            ? typeof seg.startMs === 'number'
              ? formatMsTimestamp(seg.startMs)
              : formatDuration(seg.timestampSeconds)
            : null;
          return (
            <button
              key={id}
              type="button"
              onClick={() => jumpToSegment(id, fromTab)}
              title={
                seg
                  ? `Ir para trecho (${seg.speakerName}): "${seg.text.slice(0, 80)}"`
                  : `Localizar segmento ${id}`
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1B1E2A] border border-[#2D3246] hover:border-[#6366F1] text-[11px] font-mono text-[#A5A8FF] hover:text-white transition-colors tabular-nums"
            >
              <span>{timeHint ?? id.slice(0, 10)}</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
          );
        })}
      </div>
    );
  };

  const formatDeadlineLabel = (
    dueText: string | null,
    dueDateIso: string | null
  ): string => {
    if (dueText && dueDateIso) {
      return `${dueText} (${formatDatePtBr(dueDateIso)})`;
    }
    if (dueText) return dueText;
    if (dueDateIso) return formatDatePtBr(dueDateIso);
    return 'A definir';
  };

  // Handlers
  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) {
      setError('O título da reunião não pode ficar vazio.');
      return;
    }
    setError(null);
    try {
      await updateMeeting({
        id: bundle.meeting.id,
        title: editTitle,
        objective: editObjective,
        modality: editModality,
        status: editStatus,
        scheduledAt: new Date(editScheduledAt).toISOString(),
        locationOrLink: editLocation,
        agenda: editAgendaText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      });
      setEditingMetadata(false);
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar metadados da reunião.'
      );
    }
  };

  const handleAddParticipant = async () => {
    if (!newPartName.trim()) return;
    setError(null);
    try {
      await addParticipantToMeeting(bundle.meeting.id, {
        name: newPartName,
        role: newPartRole,
      });
      setNewPartName('');
      setNewPartRole('');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao adicionar participante.'
      );
    }
  };

  const handleRemoveParticipant = async (participantId: string) => {
    try {
      await removeParticipantFromMeeting(bundle.meeting.id, participantId);
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao remover participante.'
      );
    }
  };

  const handleAddSegment = async () => {
    if (!newSegmentText.trim()) return;
    setError(null);
    try {
      const matched = bundle.participants.find(
        (p) => p.name.toLowerCase() === newSpeaker.trim().toLowerCase()
      );
      await addTranscriptSegment({
        meetingId: bundle.meeting.id,
        participantId: matched?.id,
        speakerName: newSpeaker.trim() || 'Participante',
        text: newSegmentText,
        timestampSeconds: bundle.meeting.durationSeconds || 0,
        source: TranscriptSource.MANUAL,
        status: 'final',
      });
      setNewSegmentText('');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao registrar segmento.'
      );
    }
  };

  const handleSaveEditSegment = async () => {
    if (!editingSegId || !editingSegText.trim()) return;
    setError(null);
    try {
      await updateTranscriptSegment({
        id: editingSegId,
        speakerName: editingSegSpeaker,
        text: editingSegText,
      });
      setEditingSegId(null);
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao editar segmento.');
    }
  };

  const handleConfirmDeleteSegment = async () => {
    if (!confirmDeleteSegmentId) return;
    setDeletingRecord(true);
    setError(null);
    try {
      await deleteTranscriptSegment(confirmDeleteSegmentId);
      setConfirmDeleteSegmentId(null);
      setStatusNotice(
        'Trecho da transcrição e seu índice vetorial foram excluídos. Tarefas cadastradas foram preservadas.'
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir segmento.');
    } finally {
      setDeletingRecord(false);
    }
  };

  const handleConfirmDeleteTranscriptAndDerived = async () => {
    setDeletingRecord(true);
    setError(null);
    setStatusNotice(null);
    try {
      await deleteMeetingTranscriptAndDerived(bundle.meeting.id, {
        alsoDeleteMinutes: deleteTranscriptAlsoMinutes,
      });
      if (deleteTranscriptAlsoMinutes) {
        setEditingMinutes(false);
        setMinutesDraft(buildDraftFromMinutes(null));
      }
      setConfirmDeleteTranscriptOpen(false);
      setStatusNotice(
        deleteTranscriptAlsoMinutes
          ? 'Transcrição, embeddings e ata derivada excluídos com segurança. Tarefas já cadastradas no Plano de Ação foram preservadas.'
          : 'Transcrição e índices derivados excluídos com segurança. Ata existente e tarefas cadastradas foram preservadas.'
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao limpar transcrição e dados derivados.'
      );
    } finally {
      setDeletingRecord(false);
    }
  };

  const handleGenerateMinutesWithAi = async () => {
    setGeneratingMinutes(true);
    setError(null);
    setStatusNotice(null);
    try {
      const result = await generateMinutesFromMeetingData(bundle);
      const gm = result.minutes;
      await saveMeetingMinutes({
        meetingId: bundle.meeting.id,
        existingId: bundle.minutes?.id,
        title: gm.title,
        date: gm.date,
        startTime: gm.startTime,
        endTime: gm.endTime,
        modality: gm.modality,
        confirmedParticipants: gm.confirmedParticipants,
        objective: gm.objective,
        agenda: gm.agenda,
        summary: gm.summary,
        discussionsByTopic: gm.discussionsByTopic,
        proposals: gm.proposals,
        structuredDecisions: gm.decisions,
        decisions: gm.decisions.map((d) => d.description),
        topicsDiscussed: gm.discussionsByTopic.map((t) => t.topic),
        followUps: gm.followUps,
        tasks: gm.tasks,
        pendingItems: gm.pendingItems,
        gapsAndConflicts: gm.gapsAndConflicts,
        chunkedProcessing: result.chunkedProcessing,
        generatedBy: 'ia',
      });
      setEditingMinutes(false);
      setApprovalConfirmed(false);
      setStatusNotice(
        result.chunkedProcessing.used
          ? `Ata gerada em ${result.chunkedProcessing.partsCount} partes e consolidada no estado Minuta (aguardando aprovação explícita). Nenhuma tarefa foi criada automaticamente.`
          : 'Ata estruturada gerada com sucesso no estado Minuta (aguardando aprovação explícita). Nenhuma tarefa foi criada automaticamente.'
      );
      setActiveTab('ata');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      // Transcrição e registros anteriores são preservados integralmente
      setError(
        `${
          err instanceof Error
            ? err.message
            : 'Não foi possível gerar a ata com IA.'
        } A transcrição original foi preservada integralmente.`
      );
    } finally {
      setGeneratingMinutes(false);
    }
  };

  const handleStartEditingMinutes = () => {
    setMinutesDraft(buildDraftFromMinutes(bundle.minutes));
    setEditingMinutes(true);
    setStatusNotice(null);
  };

  const handleSaveMinutesEdits = async () => {
    if (!minutesDraft.summary.trim()) {
      setError('O resumo executivo da ata não pode ficar vazio.');
      return;
    }
    setSavingMinutes(true);
    setError(null);
    setStatusNotice(null);

    const wasApproved = bundle.minutes?.approvalStatus === 'aprovada';
    try {
      await saveMeetingMinutes({
        meetingId: bundle.meeting.id,
        existingId: bundle.minutes?.id,
        title: bundle.minutes?.title ?? bundle.meeting.title,
        date: bundle.minutes?.date ?? bundle.meeting.scheduledAt.slice(0, 10),
        startTime: bundle.minutes?.startTime ?? null,
        endTime: bundle.minutes?.endTime ?? null,
        modality:
          bundle.minutes?.modality ?? MODALITY_LABELS[bundle.meeting.modality],
        confirmedParticipants:
          bundle.minutes?.confirmedParticipants ??
          bundle.participants.map((p) => ({
            name: p.name,
            role: p.role ?? null,
            confirmed: true,
          })),
        objective: bundle.minutes?.objective ?? (bundle.meeting.objective || null),
        agenda: bundle.minutes?.agenda ?? bundle.meeting.agenda,
        summary: minutesDraft.summary,
        discussionsByTopic: minutesDraft.discussionsByTopic.filter(
          (t) => t.topic.trim() && t.summary.trim()
        ),
        proposals: minutesDraft.proposals.filter((p) => p.description.trim()),
        structuredDecisions: minutesDraft.structuredDecisions.filter((d) =>
          d.description.trim()
        ),
        followUps: minutesDraft.followUps.filter((f) => f.description.trim()),
        tasks: minutesDraft.tasks.filter((t) => t.title.trim()),
        pendingItems: minutesDraft.pendingItems.filter((p) =>
          p.description.trim()
        ),
        gapsAndConflicts: minutesDraft.gapsAndConflicts.filter((g) =>
          g.description.trim()
        ),
        generatedBy: bundle.minutes?.generatedBy ?? 'manual',
      });
      setEditingMinutes(false);
      setApprovalConfirmed(false);
      setStatusNotice(
        wasApproved
          ? 'Ata atualizada. Como houve alteração após aprovação, o status retornou para Minuta e exige nova aprovação explícita.'
          : 'Alterações salvas no estado Minuta.'
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar ata.');
    } finally {
      setSavingMinutes(false);
    }
  };

  const handleApproveMinutes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle.minutes) return;
    if (!approvalConfirmed) {
      setError('Marque a confirmação explícita antes de aprovar a ata final.');
      return;
    }
    if (!approverName.trim()) {
      setError('Informe o nome do responsável pela aprovação.');
      return;
    }
    setApproving(true);
    setError(null);
    setStatusNotice(null);
    try {
      await approveMeetingMinutes({
        meetingId: bundle.meeting.id,
        minutesId: bundle.minutes.id,
        approvedBy: approverName,
        approvalNote,
      });
      setApprovalConfirmed(false);
      setStatusNotice('Ata final aprovada e registrada com sucesso.');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao aprovar ata.');
    } finally {
      setApproving(false);
    }
  };

  const handleConfirmDeleteMinutes = async () => {
    if (!bundle.minutes) return;
    setDeletingRecord(true);
    setError(null);
    setStatusNotice(null);
    try {
      const { removedAtaTasksCount } = await deleteMeetingMinutes(
        bundle.meeting.id,
        bundle.minutes.id,
        { deleteAtaCreatedTasks: deleteMinutesAlsoAtaTasks }
      );
      setEditingMinutes(false);
      setMinutesDraft(buildDraftFromMinutes(null));
      setConfirmDeleteMinutesOpen(false);
      setStatusNotice(
        deleteMinutesAlsoAtaTasks
          ? `Ata e dados derivados excluídos (${removedAtaTasksCount} tarefa(s) originada(s) da ata também removida(s); tarefas manuais/chat preservadas).`
          : 'Ata e dados derivados excluídos. Todas as tarefas já cadastradas no Plano de Ação foram preservadas.'
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir ata.');
    } finally {
      setDeletingRecord(false);
    }
  };

  const handleQuickDownloadDocx = async () => {
    setExportingDocxQuick(true);
    setError(null);
    try {
      const blob = await buildMinutesDocxBlob(bundle);
      triggerBlobDownload(
        blob,
        `${sanitizeExportFileName(bundle.meeting.title)}_ata.docx`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao gerar arquivo DOCX.'
      );
    } finally {
      setExportingDocxQuick(false);
    }
  };

  const handlePromoteTask = async (taskId: string) => {
    if (!bundle.minutes) return;
    setPromotingTaskId(taskId);
    setError(null);
    setStatusNotice(null);
    try {
      await promoteMinutesTaskToActionItem({
        meetingId: bundle.meeting.id,
        minutesId: bundle.minutes.id,
        taskId,
        participants: bundle.participants,
      });
      setStatusNotice(
        'Tarefa adicionada manualmente ao Plano de Ação desta reunião.'
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao adicionar tarefa ao plano de ação.'
      );
    } finally {
      setPromotingTaskId(null);
    }
  };

  const handleCreateQuickAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickActionTitle.trim()) return;
    setError(null);
    try {
      const matched = bundle.participants.find(
        (p) => p.name.toLowerCase() === quickActionAssignee.trim().toLowerCase()
      );
      await createActionItem({
        meetingId: bundle.meeting.id,
        assigneeParticipantId: matched?.id,
        assigneeName: quickActionAssignee.trim() || 'A definir',
        title: quickActionTitle,
        dueDate: quickActionDue || undefined,
        priority: quickActionPriority,
        status: ActionStatus.PENDENTE,
      });
      setQuickActionTitle('');
      setQuickActionDue('');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao criar item de ação.'
      );
    }
  };

  const handleConfirmSelectedTabTasks = async (taskIds: string[]) => {
    if (!bundle.minutes || taskIds.length === 0) return;
    setConfirmingTabBatch(true);
    setError(null);
    setStatusNotice(null);
    try {
      const selections = taskIds
        .map((taskId) => {
          const orig = (bundle.minutes?.tasks ?? []).find(
            (t) => t.id === taskId
          );
          const draft = tabTaskDrafts[taskId];
          if (!orig || !draft) return null;
          const cleanTitle = draft.title.trim();
          if (!cleanTitle) {
            throw new Error('Preencha o título antes de confirmar a tarefa.');
          }
          const matchedParticipant = bundle.participants.find(
            (p) =>
              p.name.toLowerCase() === draft.assigneeName.trim().toLowerCase()
          );
          const descParts: string[] = [];
          if (orig.dueText) {
            descParts.push(`Prazo original citado: ${orig.dueText}`);
          }
          if (orig.sourceSegmentIds.length > 0) {
            descParts.push(
              `Evidências: ${orig.sourceSegmentIds.join(', ')}`
            );
          }
          return {
            meetingId: bundle.meeting.id,
            minutesId: bundle.minutes!.id,
            taskId,
            title: cleanTitle,
            assigneeName: draft.assigneeName.trim() || undefined,
            assigneeParticipantId: matchedParticipant?.id,
            dueDate: draft.dueDate.trim() || undefined,
            dueText: orig.dueText ?? undefined,
            priority: draft.priority,
            status: ActionStatus.PENDENTE,
            description:
              descParts.length > 0 ? descParts.join(' · ') : undefined,
            sourceSegmentIds: orig.sourceSegmentIds,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const res = await confirmSuggestedTasksBatch(selections);
      setStatusNotice(
        res.deduplicatedCount > 0 && res.createdCount === 0
          ? 'Tarefa(s) já estavam efetivadas (idempotência preservada).'
          : `${res.createdCount} tarefa(s) confirmada(s) no Plano de Ação.`
      );
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao confirmar tarefas selecionadas.'
      );
    } finally {
      setConfirmingTabBatch(false);
    }
  };

  const handleUpdateMeetingActionStatus = async (
    actionId: string,
    status: ActionStatus
  ) => {
    setError(null);
    try {
      await updateActionItem({ id: actionId, status });
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar status da tarefa.'
      );
    }
  };

  const handleConfirmDeleteMeetingAction = async () => {
    if (!confirmDeleteActionId) return;
    setDeletingRecord(true);
    setError(null);
    try {
      await deleteActionItem(confirmDeleteActionId);
      setConfirmDeleteActionId(null);
      setStatusNotice('Tarefa removida do Plano de Ação.');
      await onRefreshBundle(bundle.meeting.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao excluir item de ação.'
      );
    } finally {
      setDeletingRecord(false);
    }
  };

  const minutes = bundle.minutes;
  const isApproved = minutes?.approvalStatus === 'aprovada';
  const unlinkedMinutesTasks = (minutes?.tasks ?? []).filter(
    (t) => !t.linkedActionItemId
  );
  const ataCreatedTasksCount = bundle.actionItems.filter(
    (a) => a.createdBy === 'ata'
  ).length;

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToList}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] hover:bg-[#1E222A] text-xs font-medium text-[#D6DAE4] transition-colors whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Voltar ao histórico</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleGenerateMinutesWithAi}
            disabled={generatingMinutes}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {generatingMinutes
                ? 'Gerando ata estruturada...'
                : minutes
                  ? 'Regerar ata com IA'
                  : 'Gerar ata'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setEditingMetadata((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] hover:bg-[#1E222A] text-xs font-medium text-[#D6DAE4] transition-colors whitespace-nowrap"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>{editingMetadata ? 'Cancelar edição' : 'Editar reunião'}</span>
          </button>

          <button
            type="button"
            onClick={() => onRequestDeleteMeeting(bundle.meeting.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs font-medium text-[#F8B4B4] transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Excluir</span>
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {statusNotice && (
        <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-lg bg-[#16271F] border border-[#244B37] text-xs text-emerald-300">
          <div className="flex items-start gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-emerald-300/70 hover:text-white"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Meeting Overview Header */}
      <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6">
        {editingMetadata ? (
          <form onSubmit={handleSaveMetadata} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Título *
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Objetivo
                </label>
                <textarea
                  rows={2}
                  value={editObjective}
                  onChange={(e) => setEditObjective(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Modalidade
                </label>
                <select
                  value={editModality}
                  onChange={(e) =>
                    setEditModality(e.target.value as MeetingModality)
                  }
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {Object.values(MeetingModality).map((m) => (
                    <option key={m} value={m}>
                      {MODALITY_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as MeetingStatus)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {Object.values(MeetingStatus).map((s) => (
                    <option key={s} value={s}>
                      {MEETING_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Data e hora
                </label>
                <input
                  type="datetime-local"
                  value={editScheduledAt}
                  onChange={(e) => setEditScheduledAt(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Local ou link
                </label>
                <input
                  type="text"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Pauta (um tópico por linha)
                </label>
                <textarea
                  rows={3}
                  value={editAgendaText}
                  onChange={(e) => setEditAgendaText(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Salvar alterações</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#9CA3B4] tabular-nums">
              <span>{MODALITY_LABELS[bundle.meeting.modality]}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDateTimePtBr(bundle.meeting.scheduledAt)}</span>
              <span aria-hidden="true">·</span>
              <span>{MEETING_STATUS_LABELS[bundle.meeting.status]}</span>
              {bundle.meeting.durationSeconds > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Duração: {formatDurationHuman(bundle.meeting.durationSeconds)}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span
                className={
                  isApproved
                    ? 'text-emerald-400 font-medium'
                    : minutes
                      ? 'text-amber-300 font-medium'
                      : 'text-[#7D8597]'
                }
              >
                {minutes
                  ? isApproved
                    ? 'Ata aprovada'
                    : 'Ata em minuta'
                  : 'Sem ata gerada'}
              </span>
            </div>

            <h2 className="text-xl font-bold text-[#ECEEF2]">
              {bundle.meeting.title}
            </h2>

            {bundle.meeting.objective && (
              <p className="text-sm text-[#B8BFCE] leading-relaxed">
                {bundle.meeting.objective}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#8D95A8]">
              <span>
                Participantes confirmados: {bundle.participants.length}
              </span>
              {bundle.meeting.locationOrLink && (
                <span>Local / Origem: {bundle.meeting.locationOrLink}</span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Segmented Navigation Tabs: Transcrição | Resumo | Ata | Plano de ação */}
      <div
        role="tablist"
        aria-label="Seções da reunião"
        className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#15171D] border border-[#242833]"
      >
        {(
          [
            {
              id: 'transcricao' as MeetingDetailTab,
              label: `Transcrição (${finalSegments.length})`,
              icon: FileAudio,
            },
            {
              id: 'resumo' as MeetingDetailTab,
              label: 'Resumo',
              icon: GitBranch,
            },
            {
              id: 'ata' as MeetingDetailTab,
              label: minutes
                ? isApproved
                  ? 'Ata (Aprovada)'
                  : 'Ata (Minuta)'
                : 'Ata',
              icon: FileText,
            },
            {
              id: 'plano_acao' as MeetingDetailTab,
              label: `Plano de ação (${bundle.actionItems.length})`,
              icon: ListChecks,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-[130px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#6366F1] text-white'
                  : 'text-[#9CA3B4] hover:text-[#ECEEF2] hover:bg-[#1C1F27]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TRANSCRIÇÃO */}
      {activeTab === 'transcricao' && (
        <div className="space-y-6">
          {highlightedSegmentId && returnTabAfterJump && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#1B1D2B] border border-[#434873] text-xs text-[#D7D9FF]">
              <span>
                Trecho de origem destacado ({highlightedSegmentId}).
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab(returnTabAfterJump);
                    setReturnTabAfterJump(null);
                  }}
                  className="underline font-medium hover:text-white whitespace-nowrap"
                >
                  Voltar para {returnTabAfterJump === 'ata' ? 'Ata' : 'Resumo'}
                </button>
                <button
                  type="button"
                  onClick={() => setHighlightedSegmentId(null)}
                  className="text-[#9CA3B4] hover:text-white"
                  aria-label="Limpar destaque"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Participantes & Arquivos vinculados */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[#ECEEF2] flex items-center gap-2">
                <Users className="w-4 h-4 text-[#8E92FF]" />
                <span>Participantes ({bundle.participants.length})</span>
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newPartName}
                  onChange={(e) => setNewPartName(e.target.value)}
                  placeholder="Nome"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <input
                  type="text"
                  value={newPartRole}
                  onChange={(e) => setNewPartRole(e.target.value)}
                  placeholder="Cargo (opcional)"
                  className="w-32 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <button
                  type="button"
                  onClick={handleAddParticipant}
                  aria-label="Adicionar participante"
                  className="px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-[#ECEEF2] transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                </button>
              </div>

              {bundle.participants.length === 0 ? (
                <p className="text-xs text-[#7D8597]">
                  Nenhum participante informado manualmente.
                </p>
              ) : (
                <div className="divide-y divide-[#242833]">
                  {bundle.participants.map((p) => (
                    <div
                      key={p.id}
                      className="py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="text-[#ECEEF2] font-medium">
                          {p.name}
                        </span>
                        {(p.role || p.email) && (
                          <span className="text-[#8D95A8] ml-2">
                            {[p.role, p.email].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveParticipant(p.id)}
                        aria-label={`Remover ${p.name}`}
                        className="text-[#7D8597] hover:text-red-400 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#ECEEF2] flex items-center gap-2">
                  <FileAudio className="w-4 h-4 text-[#8E92FF]" />
                  <span>Arquivos e Exportação</span>
                </h3>
              </div>

              {bundle.recordingFiles.length === 0 ? (
                <p className="text-xs text-[#7D8597]">
                  Nenhum arquivo de gravação vinculado.
                </p>
              ) : (
                <div className="divide-y divide-[#242833]">
                  {bundle.recordingFiles.map((file) => (
                    <div key={file.id} className="py-2 text-xs space-y-0.5">
                      <p className="font-medium text-[#ECEEF2] truncate">
                        {file.fileName}
                      </p>
                      <p className="text-[#8D95A8] tabular-nums">
                        {file.mimeType} · {formatBytes(file.sizeBytes)} ·{' '}
                        {formatDateTimePtBr(file.uploadedAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {finalSegments.length > 0 && (
                <div className="pt-2 border-t border-[#242833] flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        buildTranscriptTxt(bundle),
                        `${sanitizeExportFileName(bundle.meeting.title)}_transcricao.txt`,
                        'text/plain;charset=utf-8'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exportar TXT</span>
                  </button>
                  {subtitlesSupported && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          triggerTextDownload(
                            buildTranscriptSrt(bundle.transcriptSegments),
                            `${sanitizeExportFileName(bundle.meeting.title)}.srt`,
                            'application/x-subrip;charset=utf-8'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>SRT</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerTextDownload(
                            buildTranscriptVtt(bundle.transcriptSegments),
                            `${sanitizeExportFileName(bundle.meeting.title)}.vtt`,
                            'text/vtt;charset=utf-8'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>VTT</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Lista de Segmentos Finais */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#ECEEF2]">
                Segmentos finais de transcrição ({finalSegments.length})
              </h3>
              {bundle.transcriptSegments.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTranscriptAlsoMinutes(Boolean(bundle.minutes));
                    setConfirmDeleteTranscriptOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs font-medium text-[#F8B4B4] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar transcrição e derivados</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={newSpeaker}
                onChange={(e) => setNewSpeaker(e.target.value)}
                placeholder="Orador"
                className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
              <input
                type="text"
                value={newSegmentText}
                onChange={(e) => setNewSegmentText(e.target.value)}
                placeholder="Adicionar fala ou anotação manualmente..."
                className="sm:col-span-7 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
              <button
                type="button"
                onClick={handleAddSegment}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Registrar</span>
              </button>
            </div>

            {finalSegments.length === 0 ? (
              <p className="text-xs text-[#7D8597]">
                Nenhum segmento final registrado para esta reunião.
              </p>
            ) : (
              <div className="divide-y divide-[#242833]">
                {finalSegments.map((seg) => {
                  const isEditing = editingSegId === seg.id;
                  const isHighlighted = highlightedSegmentId === seg.id;
                  const isGap =
                    seg.segmentType === 'lacuna' ||
                    seg.segmentType === 'falha_parcial';
                  return (
                    <div
                      key={seg.id}
                      id={`transcript-seg-${seg.id}`}
                      ref={(el) => {
                        segmentRefs.current[seg.id] = el;
                      }}
                      className={`py-3.5 px-3 -mx-3 rounded-lg text-xs transition-colors ${
                        isHighlighted
                          ? 'bg-[#1D2034] ring-1 ring-[#6366F1]'
                          : isGap
                            ? 'bg-[#241E15]/50'
                            : ''
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editingSegSpeaker}
                            onChange={(e) => setEditingSegSpeaker(e.target.value)}
                            placeholder="Orador"
                            className="w-full px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                          />
                          <textarea
                            rows={2}
                            value={editingSegText}
                            onChange={(e) => setEditingSegText(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSegId(null)}
                              className="px-3 py-1 rounded text-xs text-[#9CA3B4] hover:text-white"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveEditSegment}
                              className="px-3 py-1 rounded bg-[#6366F1] hover:bg-[#5558E3] text-xs text-white font-medium"
                            >
                              Salvar edição
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-4">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[#7D8597] tabular-nums">
                                {typeof seg.startMs === 'number'
                                  ? formatMsTimestamp(seg.startMs)
                                  : formatDuration(seg.timestampSeconds)}{' '}
                                · {formatTimePtBr(seg.createdAt)}
                              </span>
                              <span
                                className={
                                  isGap
                                    ? 'font-medium text-amber-300'
                                    : 'font-medium text-[#A5A8FF]'
                                }
                              >
                                {seg.speakerName}
                              </span>
                              <span className="font-mono text-[10px] text-[#60677A]">
                                {seg.id}
                              </span>
                            </div>
                            <p className="text-sm text-[#D6DAE4] leading-relaxed">
                              {seg.text}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSegId(seg.id);
                                setEditingSegSpeaker(seg.speakerName);
                                setEditingSegText(seg.text);
                              }}
                              aria-label="Editar segmento"
                              className="text-[#7D8597] hover:text-white p-1"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSegmentId(seg.id)}
                              aria-label="Excluir segmento"
                              className="text-[#7D8597] hover:text-red-400 p-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: RESUMO */}
      {activeTab === 'resumo' && (
        <div className="space-y-6">
          {!minutes ? (
            <section className="rounded-xl bg-[#181A20] border border-[#242833] p-8 text-center space-y-4">
              <FileText className="w-8 h-8 text-[#8E92FF] mx-auto" />
              <div className="max-w-md mx-auto space-y-1.5">
                <h3 className="text-base font-semibold text-[#ECEEF2]">
                  Nenhum resumo estruturado ainda
                </h3>
                <p className="text-xs text-[#9CA3B4] leading-relaxed">
                  Gere a ata com IA utilizando os segmentos finais da transcrição e os metadados da reunião para consolidar resumo, assuntos, propostas, decisões e lacunas.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateMinutesWithAi}
                disabled={generatingMinutes}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-50 text-white text-xs font-medium"
              >
                <Sparkles className="w-4 h-4" />
                <span>
                  {generatingMinutes ? 'Gerando...' : 'Gerar ata e resumo'}
                </span>
              </button>
            </section>
          ) : (
            <>
              <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#ECEEF2]">
                      Resumo executivo
                    </h3>
                    <p className="text-xs text-[#8D95A8]">
                      Estado atual:{' '}
                      <strong
                        className={
                          isApproved ? 'text-emerald-400' : 'text-amber-300'
                        }
                      >
                        {isApproved ? 'Aprovada' : 'Minuta'}
                      </strong>
                      {minutes.chunkedProcessing?.used &&
                        ` · Consolidada em ${minutes.chunkedProcessing.partsCount} partes`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('ata')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Abrir ata completa</span>
                  </button>
                </div>

                <p className="text-sm text-[#D6DAE4] leading-relaxed whitespace-pre-wrap">
                  {minutes.summary || 'Resumo não registrado.'}
                </p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-4 border-t border-[#242833] text-xs tabular-nums">
                  <div>
                    <div className="text-[#7D8597]">Assuntos tratados</div>
                    <div className="text-lg font-bold text-[#ECEEF2]">
                      {(minutes.discussionsByTopic ?? []).length ||
                        minutes.topicsDiscussed.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Propostas</div>
                    <div className="text-lg font-bold text-[#ECEEF2]">
                      {(minutes.proposals ?? []).length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Decisões confirmadas</div>
                    <div className="text-lg font-bold text-[#A5A8FF]">
                      {(minutes.structuredDecisions ?? []).length ||
                        minutes.decisions.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Lacunas e conflitos</div>
                    <div className="text-lg font-bold text-amber-300">
                      {(minutes.gapsAndConflicts ?? []).length}
                    </div>
                  </div>
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Decisões com navegação para transcrição */}
                <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#ECEEF2]">
                    Decisões confirmadas
                  </h3>
                  {(minutes.structuredDecisions ?? []).length === 0 ? (
                    <p className="text-xs text-[#7D8597]">
                      Nenhuma decisão confirmada registrada.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#242833]">
                      {(minutes.structuredDecisions ?? []).map((dec) => (
                        <div key={dec.id} className="py-3 space-y-1.5 text-xs">
                          <p className="text-sm text-[#ECEEF2]">
                            {dec.description}
                          </p>
                          <div className="text-[#8D95A8]">
                            Responsável: {dec.owner || 'A definir'}
                          </div>
                          {renderSourceSegmentLinks(
                            dec.sourceSegmentIds,
                            'resumo'
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Propostas vs Lacunas */}
                <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-[#ECEEF2]">
                      Propostas em aberto (sem aprovação definitiva)
                    </h3>
                    {(minutes.proposals ?? []).length === 0 ? (
                      <p className="text-xs text-[#7D8597]">
                        Nenhuma proposta registrada separadamente.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#242833]">
                        {(minutes.proposals ?? []).map((prop) => (
                          <div
                            key={prop.id}
                            className="py-2.5 space-y-1 text-xs"
                          >
                            <p className="text-sm text-[#D6DAE4]">
                              {prop.description}
                            </p>
                            <div className="text-[#8D95A8]">
                              Proposta por: {prop.proposedBy || 'A definir'}
                              {prop.statusNote ? ` · ${prop.statusNote}` : ''}
                            </div>
                            {renderSourceSegmentLinks(
                              prop.sourceSegmentIds,
                              'resumo'
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {(minutes.gapsAndConflicts ?? []).length > 0 && (
                    <div className="pt-3 border-t border-[#242833] space-y-2">
                      <h4 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Lacunas e conflitos sinalizados</span>
                      </h4>
                      <div className="space-y-2">
                        {(minutes.gapsAndConflicts ?? []).map((gap) => (
                          <div
                            key={gap.id}
                            className="p-2.5 rounded-lg bg-[#241E15] border border-[#523F20] text-xs space-y-1"
                          >
                            <div className="font-medium text-amber-200">
                              {GAP_KIND_LABELS[gap.kind]}: {gap.description}
                            </div>
                            {renderSourceSegmentLinks(
                              gap.sourceSegmentIds,
                              'resumo'
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: ATA ESTRUTURADA COMPLETA + EDIÇÃO + APROVAÇÃO EXPLÍCITA */}
      {activeTab === 'ata' && (
        <div className="space-y-6">
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#242833]">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3B4] mb-1">
                  <span
                    className={
                      isApproved
                        ? 'text-emerald-400 font-semibold'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {minutes
                      ? isApproved
                        ? 'Status: Ata final aprovada'
                        : 'Status: Minuta (aguardando aprovação explícita)'
                      : 'Status: Não gerada'}
                  </span>
                  {minutes?.chunkedProcessing?.used && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>
                        Consolidada em {minutes.chunkedProcessing.partsCount}{' '}
                        partes
                      </span>
                    </>
                  )}
                </div>
                <h3 className="text-base font-semibold text-[#ECEEF2]">
                  Ata formal da reunião
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {minutes && !editingMinutes && (
                  <>
                    <button
                      type="button"
                      onClick={() => setExportModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-xs font-medium text-white transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Prévia e Exportar (PDF / DOCX / MD)</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleQuickDownloadDocx}
                      disabled={exportingDocxQuick}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] disabled:opacity-50 text-xs font-medium text-[#ECEEF2]"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#8E92FF]" />
                      <span>{exportingDocxQuick ? 'Gerando...' : 'DOCX'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerTextDownload(
                          buildMinutesMarkdown(bundle),
                          `${sanitizeExportFileName(bundle.meeting.title)}_ata.md`,
                          'text/markdown;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Markdown</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerTextDownload(
                          buildMinutesJson(bundle),
                          `${sanitizeExportFileName(bundle.meeting.title)}_ata.json`,
                          'application/json;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleStartEditingMinutes}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Editar ata</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteMinutesAlsoAtaTasks(false);
                        setConfirmDeleteMinutesOpen(true);
                      }}
                      aria-label="Excluir ata e dados derivados"
                      className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs font-medium text-[#F8B4B4]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Excluir ata</span>
                    </button>
                  </>
                )}
                {!minutes && !editingMinutes && (
                  <>
                    <button
                      type="button"
                      onClick={() => setExportModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Prévia / Exportar minuta</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleStartEditingMinutes}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Redigir manualmente</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {!minutes && !editingMinutes ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-sm text-[#9CA3B4] max-w-lg mx-auto">
                  Clique em <strong>Gerar ata</strong> acima para processar os segmentos finais e metadados no servidor via Gemini com validação estrita de JSON Schema, ou redija manualmente.
                </p>
              </div>
            ) : editingMinutes || !minutes ? (
              /* MODO DE EDIÇÃO DA ATA */
              <div className="space-y-6">
                {isApproved && (
                  <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-[#241E15] border border-[#523F20] text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      Atenção: esta ata encontra-se aprovada. Ao salvar qualquer modificação, ela voltará automaticamente para o estado <strong>Minuta</strong> e exigirá nova aprovação explícita.
                    </span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#C5CBD8] mb-1.5">
                    Resumo executivo *
                  </label>
                  <textarea
                    rows={3}
                    value={minutesDraft.summary}
                    onChange={(e) =>
                      setMinutesDraft((prev) => ({
                        ...prev,
                        summary: e.target.value,
                      }))
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                  />
                </div>

                {/* Editar Discussão por Assunto */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Discussão por assunto
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setMinutesDraft((prev) => ({
                          ...prev,
                          discussionsByTopic: [
                            ...prev.discussionsByTopic,
                            {
                              id: makeTempId('top'),
                              topic: '',
                              summary: '',
                              sourceSegmentIds: [],
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-[#A5A8FF] hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar assunto</span>
                    </button>
                  </div>
                  {minutesDraft.discussionsByTopic.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#121419] border border-[#2A2E38] space-y-2"
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={item.topic}
                          placeholder="Assunto"
                          onChange={(e) => {
                            const val = e.target.value;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              discussionsByTopic: prev.discussionsByTopic.map(
                                (x, i) => (i === idx ? { ...x, topic: val } : x)
                              ),
                            }));
                          }}
                          className="flex-1 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMinutesDraft((prev) => ({
                              ...prev,
                              discussionsByTopic:
                                prev.discussionsByTopic.filter(
                                  (_, i) => i !== idx
                                ),
                            }))
                          }
                          className="text-[#7D8597] hover:text-red-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={item.summary}
                        placeholder="Síntese do que foi discutido..."
                        onChange={(e) => {
                          const val = e.target.value;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            discussionsByTopic: prev.discussionsByTopic.map(
                              (x, i) => (i === idx ? { ...x, summary: val } : x)
                            ),
                          }));
                        }}
                        className="w-full px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                    </div>
                  ))}
                </div>

                {/* Editar Propostas */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Propostas (não aprovadas como decisão)
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setMinutesDraft((prev) => ({
                          ...prev,
                          proposals: [
                            ...prev.proposals,
                            {
                              id: makeTempId('prop'),
                              description: '',
                              proposedBy: null,
                              statusNote: null,
                              sourceSegmentIds: [],
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-[#A5A8FF] hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar proposta</span>
                    </button>
                  </div>
                  {minutesDraft.proposals.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#121419] border border-[#2A2E38] space-y-2"
                    >
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={item.description}
                          placeholder="Descrição da proposta"
                          onChange={(e) => {
                            const val = e.target.value;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              proposals: prev.proposals.map((x, i) =>
                                i === idx ? { ...x, description: val } : x
                              ),
                            }));
                          }}
                          className="flex-1 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMinutesDraft((prev) => ({
                              ...prev,
                              proposals: prev.proposals.filter(
                                (_, i) => i !== idx
                              ),
                            }))
                          }
                          className="text-[#7D8597] hover:text-red-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={item.proposedBy ?? ''}
                          placeholder="Proposto por (ou vazio para A definir)"
                          onChange={(e) => {
                            const val = e.target.value.trim() || null;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              proposals: prev.proposals.map((x, i) =>
                                i === idx ? { ...x, proposedBy: val } : x
                              ),
                            }));
                          }}
                          className="px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                        <input
                          type="text"
                          value={item.statusNote ?? ''}
                          placeholder="Observação de status"
                          onChange={(e) => {
                            const val = e.target.value.trim() || null;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              proposals: prev.proposals.map((x, i) =>
                                i === idx ? { ...x, statusNote: val } : x
                              ),
                            }));
                          }}
                          className="px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Editar Decisões */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Decisões confirmadas
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setMinutesDraft((prev) => ({
                          ...prev,
                          structuredDecisions: [
                            ...prev.structuredDecisions,
                            {
                              id: makeTempId('dec'),
                              description: '',
                              owner: null,
                              sourceSegmentIds: [],
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-[#A5A8FF] hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar decisão</span>
                    </button>
                  </div>
                  {minutesDraft.structuredDecisions.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#121419] border border-[#2A2E38] grid grid-cols-1 sm:grid-cols-12 gap-2"
                    >
                      <input
                        type="text"
                        value={item.description}
                        placeholder="Deliberação confirmada"
                        onChange={(e) => {
                          const val = e.target.value;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            structuredDecisions: prev.structuredDecisions.map(
                              (x, i) =>
                                i === idx ? { ...x, description: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-8 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <input
                        type="text"
                        value={item.owner ?? ''}
                        placeholder="Responsável (opcional)"
                        onChange={(e) => {
                          const val = e.target.value.trim() || null;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            structuredDecisions: prev.structuredDecisions.map(
                              (x, i) => (i === idx ? { ...x, owner: val } : x)
                            ),
                          }));
                        }}
                        className="sm:col-span-3 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setMinutesDraft((prev) => ({
                            ...prev,
                            structuredDecisions:
                              prev.structuredDecisions.filter(
                                (_, i) => i !== idx
                              ),
                          }))
                        }
                        className="sm:col-span-1 flex items-center justify-center text-[#7D8597] hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Editar Encaminhamentos */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Encaminhamentos
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setMinutesDraft((prev) => ({
                          ...prev,
                          followUps: [
                            ...prev.followUps,
                            {
                              id: makeTempId('fup'),
                              description: '',
                              owner: null,
                              dueText: null,
                              dueDateIso: null,
                              sourceSegmentIds: [],
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-[#A5A8FF] hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar encaminhamento</span>
                    </button>
                  </div>
                  {minutesDraft.followUps.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#121419] border border-[#2A2E38] grid grid-cols-1 sm:grid-cols-12 gap-2"
                    >
                      <input
                        type="text"
                        value={item.description}
                        placeholder="Encaminhamento"
                        onChange={(e) => {
                          const val = e.target.value;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            followUps: prev.followUps.map((x, i) =>
                              i === idx ? { ...x, description: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-5 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <input
                        type="text"
                        value={item.owner ?? ''}
                        placeholder="Responsável"
                        onChange={(e) => {
                          const val = e.target.value.trim() || null;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            followUps: prev.followUps.map((x, i) =>
                              i === idx ? { ...x, owner: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-3 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <input
                        type="text"
                        value={item.dueText ?? ''}
                        placeholder="Prazo citado"
                        onChange={(e) => {
                          const val = e.target.value.trim() || null;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            followUps: prev.followUps.map((x, i) =>
                              i === idx ? { ...x, dueText: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-3 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setMinutesDraft((prev) => ({
                            ...prev,
                            followUps: prev.followUps.filter(
                              (_, i) => i !== idx
                            ),
                          }))
                        }
                        className="sm:col-span-1 flex items-center justify-center text-[#7D8597] hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Editar Tarefas na Ata */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Tarefas sugeridas na ata (envio manual ao Plano de Ação)
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        setMinutesDraft((prev) => ({
                          ...prev,
                          tasks: [
                            ...prev.tasks,
                            {
                              id: makeTempId('tsk'),
                              title: '',
                              assignee: null,
                              dueText: null,
                              dueDateIso: null,
                              priority: 'media',
                              sourceSegmentIds: [],
                              linkedActionItemId: null,
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs text-[#A5A8FF] hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar tarefa</span>
                    </button>
                  </div>
                  {minutesDraft.tasks.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-[#121419] border border-[#2A2E38] grid grid-cols-1 sm:grid-cols-12 gap-2"
                    >
                      <input
                        type="text"
                        value={item.title}
                        placeholder="Título da tarefa"
                        onChange={(e) => {
                          const val = e.target.value;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            tasks: prev.tasks.map((x, i) =>
                              i === idx ? { ...x, title: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-5 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <input
                        type="text"
                        value={item.assignee ?? ''}
                        placeholder="Responsável"
                        onChange={(e) => {
                          const val = e.target.value.trim() || null;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            tasks: prev.tasks.map((x, i) =>
                              i === idx ? { ...x, assignee: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-3 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <input
                        type="text"
                        value={item.dueText ?? ''}
                        placeholder="Prazo (texto)"
                        onChange={(e) => {
                          const val = e.target.value.trim() || null;
                          setMinutesDraft((prev) => ({
                            ...prev,
                            tasks: prev.tasks.map((x, i) =>
                              i === idx ? { ...x, dueText: val } : x
                            ),
                          }));
                        }}
                        className="sm:col-span-3 px-3 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setMinutesDraft((prev) => ({
                            ...prev,
                            tasks: prev.tasks.filter((_, i) => i !== idx),
                          }))
                        }
                        className="sm:col-span-1 flex items-center justify-center text-[#7D8597] hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Editar Pendências e Lacunas */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-[#C5CBD8]">
                        Pendências
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          setMinutesDraft((prev) => ({
                            ...prev,
                            pendingItems: [
                              ...prev.pendingItems,
                              {
                                id: makeTempId('pnd'),
                                description: '',
                                owner: null,
                                dueText: null,
                                dueDateIso: null,
                                sourceSegmentIds: [],
                              },
                            ],
                          }))
                        }
                        className="text-xs text-[#A5A8FF] hover:text-white"
                      >
                        + Adicionar
                      </button>
                    </div>
                    {minutesDraft.pendingItems.map((item, idx) => (
                      <div key={item.id} className="flex gap-2">
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              pendingItems: prev.pendingItems.map((x, i) =>
                                i === idx ? { ...x, description: val } : x
                              ),
                            }));
                          }}
                          placeholder="Pendência em aberto"
                          className="flex-1 px-3 py-1.5 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMinutesDraft((prev) => ({
                              ...prev,
                              pendingItems: prev.pendingItems.filter(
                                (_, i) => i !== idx
                              ),
                            }))
                          }
                          className="text-[#7D8597] hover:text-red-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-[#C5CBD8]">
                        Lacunas e conflitos
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          setMinutesDraft((prev) => ({
                            ...prev,
                            gapsAndConflicts: [
                              ...prev.gapsAndConflicts,
                              {
                                id: makeTempId('gap'),
                                kind: 'lacuna',
                                description: '',
                                sourceSegmentIds: [],
                              },
                            ],
                          }))
                        }
                        className="text-xs text-[#A5A8FF] hover:text-white"
                      >
                        + Adicionar
                      </button>
                    </div>
                    {minutesDraft.gapsAndConflicts.map((item, idx) => (
                      <div key={item.id} className="flex gap-2">
                        <select
                          value={item.kind}
                          onChange={(e) => {
                            const val = e.target.value as GapConflictKind;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              gapsAndConflicts: prev.gapsAndConflicts.map(
                                (x, i) => (i === idx ? { ...x, kind: val } : x)
                              ),
                            }));
                          }}
                          className="px-2 py-1.5 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        >
                          <option value="lacuna">Lacuna</option>
                          <option value="conflito">Conflito</option>
                          <option value="informacao_ausente">
                            Info a definir
                          </option>
                        </select>
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMinutesDraft((prev) => ({
                              ...prev,
                              gapsAndConflicts: prev.gapsAndConflicts.map(
                                (x, i) =>
                                  i === idx ? { ...x, description: val } : x
                              ),
                            }));
                          }}
                          placeholder="Descrição da lacuna ou conflito"
                          className="flex-1 px-3 py-1.5 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMinutesDraft((prev) => ({
                              ...prev,
                              gapsAndConflicts: prev.gapsAndConflicts.filter(
                                (_, i) => i !== idx
                              ),
                            }))
                          }
                          className="text-[#7D8597] hover:text-red-400 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-[#242833]">
                  <button
                    type="button"
                    onClick={() => setEditingMinutes(false)}
                    className="px-4 py-2 rounded-lg text-xs font-medium text-[#9CA3B4] hover:text-white"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveMinutesEdits}
                    disabled={savingMinutes}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-50 text-white text-xs font-medium"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {savingMinutes ? 'Salvando...' : 'Salvar como minuta'}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              /* MODO DE VISUALIZAÇÃO ESTRUTURADA DA ATA */
              <div className="space-y-6">
                {/* Ficha Técnica / Metadados */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 rounded-lg bg-[#13151B] border border-[#242833] text-xs">
                  <div>
                    <div className="text-[#7D8597]">Título</div>
                    <div className="font-medium text-[#ECEEF2] mt-0.5">
                      {minutes.title || bundle.meeting.title}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Data</div>
                    <div className="font-medium text-[#ECEEF2] tabular-nums mt-0.5">
                      {minutes.date
                        ? formatDatePtBr(`${minutes.date}T12:00:00`)
                        : formatDatePtBr(bundle.meeting.scheduledAt)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Horários</div>
                    <div className="font-medium text-[#ECEEF2] tabular-nums mt-0.5">
                      Início: {minutes.startTime ?? 'A definir'} · Término:{' '}
                      {minutes.endTime ?? 'A definir'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#7D8597]">Modalidade</div>
                    <div className="font-medium text-[#ECEEF2] mt-0.5">
                      {minutes.modality ||
                        MODALITY_LABELS[bundle.meeting.modality]}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <div className="text-[#7D8597]">
                      Participantes confirmados
                    </div>
                    <div className="font-medium text-[#ECEEF2] mt-0.5">
                      {(minutes.confirmedParticipants ?? []).length > 0
                        ? (minutes.confirmedParticipants ?? [])
                            .map(
                              (p) => `${p.name}${p.role ? ` (${p.role})` : ''}`
                            )
                            .join(', ')
                        : bundle.participants.length > 0
                          ? bundle.participants.map((p) => p.name).join(', ')
                          : 'A definir'}
                    </div>
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <div className="text-[#7D8597]">Objetivo</div>
                    <div className="text-[#D6DAE4] mt-0.5">
                      {minutes.objective ??
                        (bundle.meeting.objective || 'A definir')}
                    </div>
                  </div>
                  <div className="sm:col-span-2 lg:col-span-3">
                    <div className="text-[#7D8597]">Pauta</div>
                    {(minutes.agenda ?? bundle.meeting.agenda).length > 0 ? (
                      <ol className="mt-1 space-y-0.5 text-[#D6DAE4]">
                        {(minutes.agenda ?? bundle.meeting.agenda).map(
                          (item, idx) => (
                            <li key={idx}>
                              <span className="font-mono text-[#7D8597] mr-2 tabular-nums">
                                {String(idx + 1).padStart(2, '0')}.
                              </span>
                              {item}
                            </li>
                          )
                        )}
                      </ol>
                    ) : (
                      <div className="text-[#7D8597] mt-0.5">
                        Nenhuma pauta informada
                      </div>
                    )}
                  </div>
                </div>

                {/* Discussão por Assunto */}
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-[#C5CBD8]">
                    Discussão por assunto
                  </h4>
                  {(minutes.discussionsByTopic ?? []).length === 0 ? (
                    <p className="text-xs text-[#7D8597]">
                      Nenhum tópico estruturado.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                      {(minutes.discussionsByTopic ?? []).map((t) => (
                        <div key={t.id} className="p-3.5 space-y-1.5 text-xs">
                          <div className="text-sm font-semibold text-[#ECEEF2]">
                            {t.topic}
                          </div>
                          <p className="text-[#D6DAE4] leading-relaxed">
                            {t.summary}
                          </p>
                          {renderSourceSegmentLinks(t.sourceSegmentIds, 'ata')}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Propostas vs Decisões */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Propostas (não aprovadas como decisão)
                    </h4>
                    {(minutes.proposals ?? []).length === 0 ? (
                      <p className="text-xs text-[#7D8597]">
                        Nenhuma proposta registrada.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                        {(minutes.proposals ?? []).map((p) => (
                          <div key={p.id} className="p-3.5 space-y-1.5 text-xs">
                            <p className="text-sm text-[#ECEEF2]">
                              {p.description}
                            </p>
                            <div className="text-[#8D95A8]">
                              Proposto por: {p.proposedBy || 'A definir'}
                              {p.statusNote ? ` · ${p.statusNote}` : ''}
                            </div>
                            {renderSourceSegmentLinks(
                              p.sourceSegmentIds,
                              'ata'
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-[#A5A8FF]">
                      Decisões confirmadas
                    </h4>
                    {(minutes.structuredDecisions ?? []).length === 0 ? (
                      <p className="text-xs text-[#7D8597]">
                        Nenhuma decisão confirmada registrada.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                        {(minutes.structuredDecisions ?? []).map((d) => (
                          <div key={d.id} className="p-3.5 space-y-1.5 text-xs">
                            <p className="text-sm font-medium text-[#ECEEF2]">
                              {d.description}
                            </p>
                            <div className="text-[#8D95A8]">
                              Responsável: {d.owner || 'A definir'}
                            </div>
                            {renderSourceSegmentLinks(
                              d.sourceSegmentIds,
                              'ata'
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Encaminhamentos e Pendências */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Encaminhamentos
                    </h4>
                    {(minutes.followUps ?? []).length === 0 ? (
                      <p className="text-xs text-[#7D8597]">
                        Nenhum encaminhamento registrado.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                        {(minutes.followUps ?? []).map((f) => (
                          <div key={f.id} className="p-3.5 space-y-1.5 text-xs">
                            <p className="text-sm text-[#ECEEF2]">
                              {f.description}
                            </p>
                            <div className="text-[#8D95A8] tabular-nums">
                              Responsável: {f.owner || 'A definir'} · Prazo:{' '}
                              {formatDeadlineLabel(f.dueText, f.dueDateIso)}
                            </div>
                            {renderSourceSegmentLinks(
                              f.sourceSegmentIds,
                              'ata'
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Pendências
                    </h4>
                    {(minutes.pendingItems ?? []).length === 0 ? (
                      <p className="text-xs text-[#7D8597]">
                        Nenhuma pendência em aberto registrada.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                        {(minutes.pendingItems ?? []).map((p) => (
                          <div key={p.id} className="p-3.5 space-y-1.5 text-xs">
                            <p className="text-sm text-[#ECEEF2]">
                              {p.description}
                            </p>
                            <div className="text-[#8D95A8] tabular-nums">
                              Responsável: {p.owner || 'A definir'} · Prazo:{' '}
                              {formatDeadlineLabel(p.dueText, p.dueDateIso)}
                            </div>
                            {renderSourceSegmentLinks(
                              p.sourceSegmentIds,
                              'ata'
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Tarefas citadas na Ata (sem criação automática) */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-[#C5CBD8]">
                      Tarefas identificadas na ata
                    </h4>
                    <span className="text-[11px] text-[#7D8597]">
                      Criação no Plano de Ação exige ação explícita do usuário
                    </span>
                  </div>
                  {(minutes.tasks ?? []).length === 0 ? (
                    <p className="text-xs text-[#7D8597]">
                      Nenhuma tarefa citada na reunião.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#242833] border border-[#242833] rounded-lg bg-[#13151B]">
                      {(minutes.tasks ?? []).map((t) => (
                        <div
                          key={t.id}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <p className="text-sm font-medium text-[#ECEEF2]">
                              {t.title}
                            </p>
                            <div className="text-[#8D95A8] tabular-nums">
                              Responsável: {t.assignee || 'A definir'} · Prazo:{' '}
                              {formatDeadlineLabel(t.dueText, t.dueDateIso)} ·
                              Prioridade: {t.priority ?? 'A definir'}
                            </div>
                            {renderSourceSegmentLinks(
                              t.sourceSegmentIds,
                              'ata'
                            )}
                          </div>
                          <div className="shrink-0">
                            {t.linkedActionItemId ? (
                              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium whitespace-nowrap">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Adicionada ao Plano de Ação</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handlePromoteTask(t.id)}
                                disabled={promotingTaskId === t.id}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#6366F1] text-xs font-medium text-[#ECEEF2] hover:text-white transition-colors whitespace-nowrap disabled:opacity-50"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>
                                  {promotingTaskId === t.id
                                    ? 'Adicionando...'
                                    : 'Criar no Plano de Ação'}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Lacunas e Conflitos */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-amber-300">
                    Lacunas e conflitos sinalizados
                  </h4>
                  {(minutes.gapsAndConflicts ?? []).length === 0 ? (
                    <p className="text-xs text-[#7D8597]">
                      Nenhuma lacuna ou conflito sinalizado.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {(minutes.gapsAndConflicts ?? []).map((g) => (
                        <div
                          key={g.id}
                          className="p-3 rounded-lg bg-[#241E15] border border-[#523F20] text-xs space-y-1.5"
                        >
                          <div className="font-medium text-amber-200">
                            {GAP_KIND_LABELS[g.kind]}: {g.description}
                          </div>
                          {renderSourceSegmentLinks(
                            g.sourceSegmentIds,
                            'ata'
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Aprovação Explícita */}
                <div className="pt-4 border-t border-[#242833]">
                  {isApproved ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg bg-[#16271F] border border-[#244B37] text-xs">
                      <div className="flex items-start gap-2.5">
                        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                        <div className="space-y-0.5">
                          <div className="font-semibold text-emerald-300">
                            Ata final aprovada explicitamente
                          </div>
                          <div className="text-emerald-200/90 tabular-nums">
                            Aprovada por {minutes.approvedBy} em{' '}
                            {formatDateTimePtBr(
                              minutes.approvedAt ?? undefined
                            )}
                            {minutes.approvalNote
                              ? ` · Observação: ${minutes.approvalNote}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleStartEditingMinutes}
                        className="px-3 py-1.5 rounded-lg bg-[#1E352A] hover:bg-[#274537] text-emerald-100 text-xs font-medium whitespace-nowrap"
                      >
                        Editar (reverte para Minuta)
                      </button>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleApproveMinutes}
                      className="p-4 rounded-lg bg-[#13151B] border border-[#2D3244] space-y-3"
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#ECEEF2]">
                        <ShieldCheck className="w-4 h-4 text-[#8E92FF]" />
                        <span>Aprovação explícita da ata final</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          required
                          value={approverName}
                          onChange={(e) => setApproverName(e.target.value)}
                          placeholder="Nome do responsável pela aprovação *"
                          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                        />
                        <input
                          type="text"
                          value={approvalNote}
                          onChange={(e) => setApprovalNote(e.target.value)}
                          placeholder="Observação de aprovação (opcional)"
                          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                        />
                      </div>
                      <label className="flex items-start gap-2.5 text-xs text-[#B8BFCE] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={approvalConfirmed}
                          onChange={(e) =>
                            setApprovalConfirmed(e.target.checked)
                          }
                          className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1]"
                        />
                        <span>
                          Confirmo que revisei os fatos, decisões, prazos e lacunas desta minuta e aprovo esta versão como ata final.
                        </span>
                      </label>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={approving}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>
                            {approving ? 'Aprovando...' : 'Aprovar ata final'}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 4: PLANO DE AÇÃO */}
      {activeTab === 'plano_acao' && (
        <div className="space-y-6">
          {unlinkedMinutesTasks.length > 0 && (
            <section className="rounded-xl bg-[#181A20] border border-[#2D3248] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#ECEEF2]">
                    Tarefas sugeridas aguardando edição e confirmação (
                    {unlinkedMinutesTasks.length})
                  </h3>
                  <p className="text-xs text-[#9CA3B4]">
                    As tarefas identificadas na ata não são criadas automaticamente. Edite e selecione as desejadas antes de confirmar.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={
                    confirmingTabBatch ||
                    Object.values(tabTaskDrafts).filter((d) => d.selected)
                      .length === 0
                  }
                  onClick={() =>
                    handleConfirmSelectedTabTasks(
                      Object.entries(tabTaskDrafts)
                        .filter(([, d]) => d.selected)
                        .map(([id]) => id)
                    )
                  }
                  className="px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-white text-xs font-medium whitespace-nowrap"
                >
                  {confirmingTabBatch
                    ? 'Confirmando...'
                    : `Confirmar selecionadas (${
                        Object.values(tabTaskDrafts).filter((d) => d.selected)
                          .length
                      })`}
                </button>
              </div>

              <div className="space-y-3">
                {unlinkedMinutesTasks.map((t) => {
                  const draft = tabTaskDrafts[t.id] ?? {
                    selected: false,
                    title: t.title,
                    assigneeName: t.assignee ?? '',
                    dueDate: t.dueDateIso ?? '',
                    priority: ActionPriority.MEDIA,
                  };
                  return (
                    <div
                      key={t.id}
                      className={`p-4 rounded-lg border space-y-3 text-xs ${
                        draft.selected
                          ? 'bg-[#171B2A] border-[#6366F1]'
                          : 'bg-[#13151B] border-[#242833]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 font-medium text-[#ECEEF2] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={draft.selected}
                            onChange={(e) =>
                              setTabTaskDrafts((prev) => ({
                                ...prev,
                                [t.id]: {
                                  ...draft,
                                  selected: e.target.checked,
                                },
                              }))
                            }
                            className="rounded border-[#323848] bg-[#121419] text-[#6366F1]"
                          />
                          <span>Selecionar tarefa sugerida</span>
                        </label>
                        {t.dueText && (
                          <span className="text-[#8D95A8]">
                            Prazo original: <strong>{t.dueText}</strong>
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <input
                          type="text"
                          value={draft.title}
                          onChange={(e) =>
                            setTabTaskDrafts((prev) => ({
                              ...prev,
                              [t.id]: { ...draft, title: e.target.value },
                            }))
                          }
                          placeholder="Título da tarefa *"
                          className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                        />
                        <input
                          type="text"
                          value={draft.assigneeName}
                          onChange={(e) =>
                            setTabTaskDrafts((prev) => ({
                              ...prev,
                              [t.id]: {
                                ...draft,
                                assigneeName: e.target.value,
                              },
                            }))
                          }
                          placeholder="Responsável (vazio = A definir)"
                          className="sm:col-span-3 px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                        />
                        <input
                          type="date"
                          value={draft.dueDate}
                          onChange={(e) =>
                            setTabTaskDrafts((prev) => ({
                              ...prev,
                              [t.id]: { ...draft, dueDate: e.target.value },
                            }))
                          }
                          className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
                        />
                        <select
                          value={draft.priority}
                          onChange={(e) =>
                            setTabTaskDrafts((prev) => ({
                              ...prev,
                              [t.id]: {
                                ...draft,
                                priority: e.target.value as ActionPriority,
                              },
                            }))
                          }
                          className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                        >
                          {Object.values(ActionPriority).map((p) => (
                            <option key={p} value={p}>
                              {ACTION_PRIORITY_LABELS[p]}
                            </option>
                          ))}
                        </select>
                      </div>

                      {t.sourceSegmentIds.length > 0 && (
                        <div className="rounded bg-[#101217] border border-[#202430] p-2.5 space-y-1">
                          {t.sourceSegmentIds.map((segId) => {
                            const seg = segmentById.get(segId);
                            if (!seg) return null;
                            return (
                              <div key={segId} className="text-[#C5CBD8]">
                                <span className="font-mono text-[11px] text-[#7D8597] mr-1.5">
                                  [{formatDuration(seg.timestampSeconds)}]
                                </span>
                                <span className="text-[#A5A8FF] font-medium mr-1">
                                  {seg.speakerName}:
                                </span>
                                <span>"{seg.text}"</span>
                              </div>
                            );
                          })}
                          {renderSourceSegmentLinks(
                            t.sourceSegmentIds,
                            'plano_acao'
                          )}
                        </div>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleConfirmSelectedTabTasks([t.id])}
                          disabled={confirmingTabBatch}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#6366F1] text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Confirmar esta tarefa</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-4">
            <h3 className="text-sm font-semibold text-[#ECEEF2]">
              Itens de ação efetivados ({bundle.actionItems.length})
            </h3>

            <form
              onSubmit={handleCreateQuickAction}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                value={quickActionTitle}
                onChange={(e) => setQuickActionTitle(e.target.value)}
                placeholder="Nova tarefa vinculada..."
                className="sm:col-span-5 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
              <input
                type="text"
                value={quickActionAssignee}
                onChange={(e) => setQuickActionAssignee(e.target.value)}
                placeholder="Responsável (vazio = A definir)"
                className="sm:col-span-3 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
              <input
                type="date"
                value={quickActionDue}
                onChange={(e) => setQuickActionDue(e.target.value)}
                className="sm:col-span-2 px-2.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
              <select
                value={quickActionPriority}
                onChange={(e) =>
                  setQuickActionPriority(e.target.value as ActionPriority)
                }
                aria-label="Prioridade"
                className="sm:col-span-1 px-2 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              >
                {Object.values(ActionPriority).map((p) => (
                  <option key={p} value={p}>
                    {ACTION_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="sm:col-span-1 inline-flex items-center justify-center px-3 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors"
                aria-label="Adicionar item de ação"
              >
                <Plus className="w-4 h-4" />
              </button>
            </form>

            {bundle.actionItems.length === 0 ? (
              <p className="text-xs text-[#7D8597]">
                Nenhuma ação efetivada para esta reunião.
              </p>
            ) : (
              <div className="divide-y divide-[#242833]">
                {bundle.actionItems.map((act) => (
                  <div
                    key={act.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p
                        className={`text-sm font-medium ${
                          act.status === ActionStatus.CONCLUIDA
                            ? 'line-through text-[#7D8597]'
                            : 'text-[#ECEEF2]'
                        }`}
                      >
                        {act.title}
                      </p>
                      {act.description && (
                        <p className="text-[#9CA3B4]">{act.description}</p>
                      )}
                      <p className="text-[#8D95A8] tabular-nums">
                        {act.assigneeName} · Prioridade{' '}
                        {ACTION_PRIORITY_LABELS[act.priority]}
                        {act.dueDate
                          ? ` · Prazo ${formatDatePtBr(`${act.dueDate}T12:00:00`)}`
                          : act.dueText
                            ? ` · Prazo citado: ${act.dueText}`
                            : ' · Sem prazo'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={act.status}
                        onChange={(e) =>
                          handleUpdateMeetingActionStatus(
                            act.id,
                            e.target.value as ActionStatus
                          )
                        }
                        aria-label={`Status de ${act.title}`}
                        className="px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                      >
                        {Object.values(ActionStatus).map((s) => (
                          <option key={s} value={s}>
                            {ACTION_STATUS_LABELS[s]}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteActionId(act.id)}
                        aria-label={`Excluir ${act.title}`}
                        className="p-1.5 rounded-lg text-[#7D8597] hover:text-red-400 hover:bg-[#2A181B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Modal de Prévia e Exportação da Ata (somente esta reunião) */}
      <MinutesExportModal
        open={exportModalOpen}
        bundle={bundle}
        onClose={() => setExportModalOpen(false)}
      />

      {/* Confirmação: excluir segmento individual */}
      <ConfirmModal
        open={confirmDeleteSegmentId !== null}
        title="Excluir trecho da transcrição?"
        description="Este trecho e seu índice de busca vetorial serão removidos permanentemente desta reunião."
        confirmLabel="Excluir trecho"
        destructive
        busy={deletingRecord}
        onCancel={() => setConfirmDeleteSegmentId(null)}
        onConfirm={handleConfirmDeleteSegment}
      >
        <div className="rounded-lg bg-[#13161D] border border-[#282D3A] p-3 text-xs text-[#B8BFCE]">
          <strong>Regra para tarefas já cadastradas:</strong> todas as tarefas
          já efetivadas no Plano de Ação permanecem preservadas.
        </div>
      </ConfirmModal>

      {/* Confirmação: limpar transcrição e dados derivados */}
      <ConfirmModal
        open={confirmDeleteTranscriptOpen}
        title="Excluir transcrição e dados derivados?"
        description={`Todos os ${bundle.transcriptSegments.length} trecho(s) da transcrição, o cache local de embeddings vetoriais e eventuais áudios retidos desta reunião serão removidos.`}
        confirmLabel="Excluir transcrição"
        destructive
        busy={deletingRecord}
        onCancel={() => setConfirmDeleteTranscriptOpen(false)}
        onConfirm={handleConfirmDeleteTranscriptAndDerived}
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg bg-[#13161D] border border-[#282D3A] p-3 text-[#C5CBD8] leading-relaxed">
            <strong>Regra para tarefas já cadastradas:</strong> as{' '}
            <strong className="text-[#ECEEF2]">
              {bundle.actionItems.length} tarefa(s)
            </strong>{' '}
            já cadastrada(s) no Plano de Ação desta reunião serão{' '}
            <strong className="text-emerald-300">preservadas integralmente</strong>{' '}
            (elas não são excluídas junto com a transcrição).
          </div>
          {bundle.minutes && (
            <label className="flex items-start gap-2.5 cursor-pointer text-[#D6DAE4]">
              <input
                type="checkbox"
                checked={deleteTranscriptAlsoMinutes}
                onChange={(e) =>
                  setDeleteTranscriptAlsoMinutes(e.target.checked)
                }
                className="mt-0.5 rounded border-[#3A4052] bg-[#121419] text-[#6366F1]"
              />
              <span>
                Remover também a ata gerada ({isApproved ? 'aprovada' : 'minuta'})
                derivada desta transcrição.
              </span>
            </label>
          )}
        </div>
      </ConfirmModal>

      {/* Confirmação: excluir ata e dados derivados da ata */}
      <ConfirmModal
        open={confirmDeleteMinutesOpen}
        title="Excluir ata e dados derivados?"
        description="Serão removidos o resumo executivo, discussões por assunto, propostas, decisões, encaminhamentos, pendências, lacunas e tarefas sugeridas ainda não confirmadas da ata."
        confirmLabel="Excluir ata"
        destructive
        busy={deletingRecord}
        onCancel={() => setConfirmDeleteMinutesOpen(false)}
        onConfirm={handleConfirmDeleteMinutes}
      >
        <div className="space-y-3 text-xs">
          <div className="rounded-lg bg-[#13161D] border border-[#282D3A] p-3 text-[#C5CBD8] leading-relaxed">
            <strong>Regra para tarefas já cadastradas:</strong> por padrão, as{' '}
            <strong className="text-[#ECEEF2]">
              {bundle.actionItems.length} tarefa(s)
            </strong>{' '}
            já efetivada(s) no Plano de Ação permanecem{' '}
            <strong className="text-emerald-300">
              preservadas e independentes
            </strong>
            .
          </div>
          {ataCreatedTasksCount > 0 && (
            <label className="flex items-start gap-2.5 cursor-pointer text-[#D6DAE4]">
              <input
                type="checkbox"
                checked={deleteMinutesAlsoAtaTasks}
                onChange={(e) =>
                  setDeleteMinutesAlsoAtaTasks(e.target.checked)
                }
                className="mt-0.5 rounded border-[#3A4052] bg-[#121419] text-[#6366F1]"
              />
              <span>
                Opcional: também excluir as{' '}
                <strong>{ataCreatedTasksCount} tarefa(s)</strong> promovida(s)
                diretamente desta ata (tarefas manuais ou aprovadas via chat
                continuam preservadas).
              </span>
            </label>
          )}
        </div>
      </ConfirmModal>

      {/* Confirmação: excluir tarefa do Plano de Ação */}
      <ConfirmModal
        open={confirmDeleteActionId !== null}
        title="Excluir tarefa do Plano de Ação?"
        description="Esta tarefa será removida definitivamente do Plano de Ação e desvinculada da lista de sugestões da ata, se aplicável."
        confirmLabel="Excluir tarefa"
        destructive
        busy={deletingRecord}
        onCancel={() => setConfirmDeleteActionId(null)}
        onConfirm={handleConfirmDeleteMeetingAction}
      />
    </div>
  );
};
