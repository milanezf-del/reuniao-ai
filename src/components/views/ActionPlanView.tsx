import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Circle,
  Edit3,
  ExternalLink,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ActionItem,
  ActionPriority,
  ActionStatus,
  Meeting,
} from '../../models';
import {
  confirmSuggestedTasksBatch,
  createActionItem,
  deleteActionItem,
  listActionItems,
  listMeetings,
  listSuggestedTasksFromMinutes,
  SuggestedActionTask,
  updateActionItem,
} from '../../services';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  formatDatePtBr,
  formatDuration,
  formatMsTimestamp,
  isActionOverdue,
} from '../../utils/formatters';
import { MeetingDetailTab } from '../meetings/MeetingDetailWorkspace';
import { ConfirmModal } from '../ui/ConfirmModal';
import { EmptyState } from '../ui/EmptyState';
import { ErrorBanner } from '../ui/ErrorBanner';

interface ActionPlanViewProps {
  onCreateNewMeeting: () => void;
  onOpenMeeting?: (meetingId: string, tab?: MeetingDetailTab) => void;
}

interface EditableSuggestionDraft {
  selected: boolean;
  title: string;
  assigneeName: string;
  dueDate: string;
  priority: ActionPriority;
  status: ActionStatus;
}

export const ActionPlanView: React.FC<ActionPlanViewProps> = ({
  onCreateNewMeeting,
  onOpenMeeting,
}) => {
  const [items, setItems] = useState<ActionItem[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [suggestedTasks, setSuggestedTasks] = useState<SuggestedActionTask[]>(
    []
  );
  const [suggestionDrafts, setSuggestionDrafts] = useState<
    Record<string, EditableSuggestionDraft>
  >({});
  const [confirmingSuggestions, setConfirmingSuggestions] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [priorityFilter, setPriorityFilter] = useState<string>('todas');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('todos');
  const [meetingFilter, setMeetingFilter] = useState<string>('todas');
  const [deadlineFilter, setDeadlineFilter] = useState<string>('todos');

  // Form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [meetingId, setMeetingId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueText, setDueText] = useState('');
  const [priority, setPriority] = useState<ActionPriority>(
    ActionPriority.MEDIA
  );
  const [status, setStatus] = useState<ActionStatus>(ActionStatus.PENDENTE);
  const [saving, setSaving] = useState(false);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [loadedItems, loadedMeetings, loadedSuggestions] = await Promise.all([
        listActionItems(),
        listMeetings(),
        listSuggestedTasksFromMinutes(),
      ]);
      setItems(loadedItems);
      setMeetings(loadedMeetings);
      setSuggestedTasks(loadedSuggestions);
      setSuggestionDrafts((prev) => {
        const next: Record<string, EditableSuggestionDraft> = {};
        for (const s of loadedSuggestions) {
          const key = `${s.meetingId}::${s.taskId}`;
          const existing = prev[key];
          next[key] = existing ?? {
            selected: false,
            title: s.title,
            assigneeName: s.assignee ?? '',
            dueDate: s.dueDateIso ?? '',
            priority: s.priority,
            status: ActionStatus.PENDENTE,
          };
        }
        return next;
      });

      if (loadedMeetings.length > 0 && !meetingId) {
        setMeetingId(loadedMeetings[0].id);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao carregar plano de ação.'
      );
    } finally {
      setLoading(false);
    }
  }, [meetingId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const meetingTitleMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of meetings) {
      map[m.id] = m.title;
    }
    return map;
  }, [meetings]);

  const uniqueAssignees = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.assigneeName.trim()) {
        set.add(item.assigneeName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [items]);

  const stats = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let done = 0;
    let overdue = 0;
    for (const item of items) {
      if (item.status === ActionStatus.PENDENTE) pending += 1;
      else if (item.status === ActionStatus.EM_ANDAMENTO) inProgress += 1;
      else if (item.status === ActionStatus.CONCLUIDA) done += 1;
      if (isActionOverdue(item.dueDate, item.status)) overdue += 1;
    }
    return {
      pending,
      inProgress,
      done,
      overdue,
      suggestions: suggestedTasks.length,
    };
  }, [items, suggestedTasks.length]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const overdue = isActionOverdue(item.dueDate, item.status);
      if (statusFilter === 'atrasada') {
        if (!overdue) return false;
      } else if (statusFilter !== 'todos' && item.status !== statusFilter) {
        return false;
      }

      if (priorityFilter !== 'todas' && item.priority !== priorityFilter) {
        return false;
      }
      if (
        assigneeFilter !== 'todos' &&
        item.assigneeName !== assigneeFilter
      ) {
        return false;
      }
      if (meetingFilter !== 'todas' && item.meetingId !== meetingFilter) {
        return false;
      }
      if (deadlineFilter === 'com_prazo' && !item.dueDate) return false;
      if (deadlineFilter === 'sem_prazo' && Boolean(item.dueDate)) return false;
      if (deadlineFilter === 'atrasados' && !overdue) return false;

      if (q) {
        const meetingTitle = (meetingTitleMap[item.meetingId] ?? '').toLowerCase();
        const hay = `${item.title} ${item.description ?? ''} ${item.assigneeName} ${item.dueText ?? ''} ${meetingTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    items,
    statusFilter,
    priorityFilter,
    assigneeFilter,
    meetingFilter,
    deadlineFilter,
    searchQuery,
    meetingTitleMap,
  ]);

  const selectedSuggestionKeys = useMemo(
    () =>
      Object.entries(suggestionDrafts)
        .filter(([, draft]) => draft.selected)
        .map(([key]) => key),
    [suggestionDrafts]
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setAssigneeName('');
    setDueDate('');
    setDueText('');
    setPriority(ActionPriority.MEDIA);
    setStatus(ActionStatus.PENDENTE);
    if (meetings.length > 0) {
      setMeetingId(meetings[0].id);
    }
  };

  const handleOpenCreate = () => {
    resetForm();
    setFormOpen(true);
  };

  const handleEdit = (item: ActionItem) => {
    setEditingId(item.id);
    setMeetingId(item.meetingId);
    setTitle(item.title);
    setDescription(item.description ?? '');
    setAssigneeName(item.assigneeName === 'A definir' ? '' : item.assigneeName);
    setDueDate(item.dueDate ?? '');
    setDueText(item.dueText ?? '');
    setPriority(item.priority);
    setStatus(item.status);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Informe o título da tarefa.');
      return;
    }
    if (!meetingId) {
      setError('Selecione uma reunião vinculada para o item de ação.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editingId) {
        await updateActionItem({
          id: editingId,
          meetingId,
          title,
          description,
          assigneeName,
          dueDate,
          dueText,
          priority,
          status,
        });
        setNotice('Item de ação atualizado.');
      } else {
        await createActionItem({
          meetingId,
          title,
          description,
          assigneeName,
          dueDate,
          dueText,
          priority,
          status,
          createdBy: 'manual',
        });
        setNotice('Novo item de ação adicionado ao plano.');
      }
      setFormOpen(false);
      resetForm();
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao salvar item de ação.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (item: ActionItem, nextStatus: ActionStatus) => {
    setError(null);
    try {
      await updateActionItem({ id: item.id, status: nextStatus });
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao atualizar status.'
      );
    }
  };

  const handleToggleDone = async (item: ActionItem) => {
    const nextStatus =
      item.status === ActionStatus.CONCLUIDA
        ? ActionStatus.PENDENTE
        : ActionStatus.CONCLUIDA;
    await handleStatusChange(item, nextStatus);
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deleteActionItem(deleteId);
      setDeleteId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir item.');
    } finally {
      setDeleting(false);
    }
  };

  const updateSuggestionDraft = (
    key: string,
    patch: Partial<EditableSuggestionDraft>
  ) => {
    setSuggestionDrafts((prev) => {
      const current = prev[key];
      if (!current) return prev;
      return {
        ...prev,
        [key]: { ...current, ...patch },
      };
    });
  };

  const handleToggleSelectAllSuggestions = (checked: boolean) => {
    setSuggestionDrafts((prev) => {
      const next: Record<string, EditableSuggestionDraft> = {};
      for (const [k, v] of Object.entries(prev)) {
        next[k] = { ...v, selected: checked };
      }
      return next;
    });
  };

  const handleConfirmSuggestions = async (targetKeys: string[]) => {
    if (targetKeys.length === 0) return;
    setConfirmingSuggestions(true);
    setError(null);
    setNotice(null);
    try {
      const selections = targetKeys
        .map((key) => {
          const [mId, tId] = key.split('::');
          const suggestion = suggestedTasks.find(
            (s) => s.meetingId === mId && s.taskId === tId
          );
          const draft = suggestionDrafts[key];
          if (!suggestion || !draft) return null;
          const cleanTitle = draft.title.trim();
          if (!cleanTitle) {
            throw new Error('Todas as tarefas selecionadas precisam de título.');
          }
          const matchedParticipant = suggestion.participants.find(
            (p) =>
              p.name.toLowerCase() === draft.assigneeName.trim().toLowerCase()
          );

          const descParts: string[] = [];
          if (suggestion.dueText) {
            descParts.push(`Prazo original citado: ${suggestion.dueText}`);
          }
          if (suggestion.sourceSegmentIds.length > 0) {
            descParts.push(
              `Evidências: ${suggestion.sourceSegmentIds.join(', ')}`
            );
          }

          return {
            meetingId: suggestion.meetingId,
            minutesId: suggestion.minutesId,
            taskId: suggestion.taskId,
            title: cleanTitle,
            assigneeName: draft.assigneeName.trim() || undefined,
            assigneeParticipantId: matchedParticipant?.id,
            dueDate: draft.dueDate.trim() || undefined,
            dueText: suggestion.dueText ?? undefined,
            priority: draft.priority,
            status: draft.status,
            description:
              descParts.length > 0 ? descParts.join(' · ') : undefined,
            sourceSegmentIds: suggestion.sourceSegmentIds,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const res = await confirmSuggestedTasksBatch(selections);
      if (res.deduplicatedCount > 0 && res.createdCount === 0) {
        setNotice(
          `${res.deduplicatedCount} tarefa(s) já estavam registradas com a mesma chave de idempotência (nenhuma duplicata criada).`
        );
      } else if (res.deduplicatedCount > 0) {
        setNotice(
          `${res.createdCount} tarefa(s) confirmada(s) e ${res.deduplicatedCount} já existente(s) preservada(s) sem duplicação.`
        );
      } else {
        setNotice(
          `${res.createdCount} tarefa(s) confirmada(s) manualmente no Plano de Ação.`
        );
      }
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao confirmar tarefas sugeridas.'
      );
    } finally {
      setConfirmingSuggestions(false);
    }
  };

  const priorityColorClass = (p: ActionPriority): string => {
    if (p === ActionPriority.ALTA) return 'text-red-400';
    if (p === ActionPriority.MEDIA) return 'text-amber-400';
    return 'text-[#9CA3B4]';
  };

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {notice && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#16271F] border border-[#244B37] text-xs text-emerald-300">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-200 hover:text-white"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#ECEEF2]">
            Plano de ação
          </h2>
          <p className="text-xs text-[#9CA3B4]">
            Gestão de tarefas vinculadas às reuniões, sugestões de atas com evidências e controle idempotente
          </p>
        </div>

        {meetings.length > 0 && (
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Nova tarefa</span>
          </button>
        )}
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl bg-[#181A20] border border-[#242833] px-4 py-3">
          <div className="text-[11px] text-[#7D8597]">Pendentes</div>
          <div className="text-lg font-bold text-[#ECEEF2] tabular-nums mt-0.5">
            {stats.pending}
          </div>
        </div>
        <div className="rounded-xl bg-[#181A20] border border-[#242833] px-4 py-3">
          <div className="text-[11px] text-[#7D8597]">Em andamento</div>
          <div className="text-lg font-bold text-[#8E92FF] tabular-nums mt-0.5">
            {stats.inProgress}
          </div>
        </div>
        <div className="rounded-xl bg-[#181A20] border border-[#242833] px-4 py-3">
          <div className="text-[11px] text-[#7D8597]">Concluídas</div>
          <div className="text-lg font-bold text-emerald-400 tabular-nums mt-0.5">
            {stats.done}
          </div>
        </div>
        <div className="rounded-xl bg-[#181A20] border border-[#242833] px-4 py-3">
          <div className="text-[11px] text-[#7D8597]">Em atraso</div>
          <div
            className={`text-lg font-bold tabular-nums mt-0.5 ${
              stats.overdue > 0 ? 'text-red-400' : 'text-[#ECEEF2]'
            }`}
          >
            {stats.overdue}
          </div>
        </div>
        <div className="rounded-xl bg-[#181A20] border border-[#242833] px-4 py-3 col-span-2 sm:col-span-1">
          <div className="text-[11px] text-[#7D8597]">Sugestões de atas</div>
          <div className="text-lg font-bold text-amber-300 tabular-nums mt-0.5">
            {stats.suggestions}
          </div>
        </div>
      </div>

      {/* Suggested Tasks with Evidence (Editable + Selectable before confirmation) */}
      {suggestedTasks.length > 0 && (
        <section className="rounded-xl bg-[#181A20] border border-[#2C3148] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#ECEEF2]">
                <Sparkles className="w-4 h-4 text-[#8E92FF]" />
                <span>
                  Tarefas sugeridas aguardando revisão e confirmação (
                  {suggestedTasks.length})
                </span>
              </div>
              <p className="text-xs text-[#9CA3B4]">
                Edite título, responsável e prazo opcional antes de confirmar. Responsáveis ou prazos não explícitos nunca são preenchidos automaticamente.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleToggleSelectAllSuggestions(
                    selectedSuggestionKeys.length < suggestedTasks.length
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#D6DAE4] whitespace-nowrap"
              >
                {selectedSuggestionKeys.length < suggestedTasks.length
                  ? 'Selecionar todas'
                  : 'Limpar seleção'}
              </button>
              <button
                type="button"
                disabled={
                  selectedSuggestionKeys.length === 0 || confirmingSuggestions
                }
                onClick={() => handleConfirmSuggestions(selectedSuggestionKeys)}
                className="px-3.5 py-1.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-white text-xs font-medium transition-colors whitespace-nowrap"
              >
                {confirmingSuggestions
                  ? 'Confirmando...'
                  : `Confirmar selecionadas (${selectedSuggestionKeys.length})`}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {suggestedTasks.map((s) => {
              const key = `${s.meetingId}::${s.taskId}`;
              const draft = suggestionDrafts[key];
              if (!draft) return null;
              const datalistId = `participants-${s.meetingId}-${s.taskId}`;

              return (
                <div
                  key={key}
                  className={`rounded-lg border p-4 space-y-3 transition-colors ${
                    draft.selected
                      ? 'bg-[#171B2A] border-[#6366F1]'
                      : 'bg-[#13151B] border-[#242833]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#ECEEF2] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.selected}
                        onChange={(e) =>
                          updateSuggestionDraft(key, {
                            selected: e.target.checked,
                          })
                        }
                        className="rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                      />
                      <span>Selecionar para efetivar</span>
                    </label>

                    <div className="flex items-center gap-3 text-xs text-[#8D95A8]">
                      <span>
                        Reunião:{' '}
                        <strong className="text-[#C5CBD8] font-medium">
                          {s.meetingTitle}
                        </strong>
                      </span>
                      {onOpenMeeting && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenMeeting(s.meetingId, 'transcricao')
                          }
                          className="inline-flex items-center gap-1 text-[#8E92FF] hover:text-white whitespace-nowrap"
                        >
                          <span>Abrir reunião</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-5">
                      <label className="block text-[11px] text-[#7D8597] mb-1">
                        Título da tarefa *
                      </label>
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) =>
                          updateSuggestionDraft(key, { title: e.target.value })
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-[11px] text-[#7D8597] mb-1">
                        Responsável (vazio = A definir)
                      </label>
                      <input
                        type="text"
                        list={datalistId}
                        value={draft.assigneeName}
                        onChange={(e) =>
                          updateSuggestionDraft(key, {
                            assigneeName: e.target.value,
                          })
                        }
                        placeholder="A definir"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                      />
                      <datalist id={datalistId}>
                        {s.participants.map((p) => (
                          <option key={p.id} value={p.name} />
                        ))}
                      </datalist>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#7D8597] mb-1">
                        Prazo (opcional)
                      </label>
                      <input
                        type="date"
                        value={draft.dueDate}
                        onChange={(e) =>
                          updateSuggestionDraft(key, {
                            dueDate: e.target.value,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#7D8597] mb-1">
                        Prioridade
                      </label>
                      <select
                        value={draft.priority}
                        onChange={(e) =>
                          updateSuggestionDraft(key, {
                            priority: e.target.value as ActionPriority,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                      >
                        {Object.values(ActionPriority).map((p) => (
                          <option key={p} value={p}>
                            {ACTION_PRIORITY_LABELS[p]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Evidências literais */}
                  <div className="rounded-lg bg-[#101217] border border-[#202430] p-3 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8D95A8]">
                      <span className="font-medium text-[#A5A8FF]">
                        Evidências na transcrição
                      </span>
                      {s.dueText && (
                        <span>
                          Expressão original de prazo:{' '}
                          <strong className="text-[#ECEEF2]">
                            {s.dueText}
                          </strong>
                          {!draft.dueDate && ' (mantido sem data fixa)'}
                        </span>
                      )}
                    </div>
                    {s.evidences.length === 0 ? (
                      <p className="text-[#7D8597]">
                        Referência registrada na ata sem trecho literal vinculado.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {s.evidences.map((ev) => (
                          <div
                            key={ev.segmentId}
                            className="text-[#C5CBD8] leading-relaxed"
                          >
                            <span className="font-mono text-[11px] text-[#7D8597] mr-2 tabular-nums">
                              [
                              {typeof ev.startMs === 'number'
                                ? formatMsTimestamp(ev.startMs)
                                : formatDuration(ev.timestampSeconds)}
                              ]
                            </span>
                            <span className="font-medium text-[#A5A8FF] mr-1.5">
                              {ev.speakerName}:
                            </span>
                            <span>"{ev.text}"</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={confirmingSuggestions}
                      onClick={() => handleConfirmSuggestions([key])}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#6366F1] text-xs font-medium text-[#ECEEF2] hover:text-white transition-colors whitespace-nowrap disabled:opacity-40"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirmar esta tarefa</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Create / Edit Form */}
      {formOpen && meetings.length > 0 && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-[#181A20] border border-[#2C3145] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#ECEEF2]">
              {editingId ? 'Editar item de ação' : 'Criar item de ação'}
            </h3>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                resetForm();
              }}
              className="text-xs text-[#9CA3B4] hover:text-white"
            >
              Cancelar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Reunião vinculada *
              </label>
              <select
                value={meetingId}
                onChange={(e) => setMeetingId(e.target.value)}
                required
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              >
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Título da tarefa *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Enviar proposta revisada para diretoria"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Responsável (opcional — vazio define "A definir")
              </label>
              <input
                type="text"
                value={assigneeName}
                onChange={(e) => setAssigneeName(e.target.value)}
                placeholder="Ex.: Ana ou deixe vazio para A definir"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Prazo (opcional)
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Expressão original de prazo (opcional)
              </label>
              <input
                type="text"
                value={dueText}
                onChange={(e) => setDueText(e.target.value)}
                placeholder="Ex.: próxima sexta-feira, fim da sprint"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Prioridade
                </label>
                <select
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as ActionPriority)
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {Object.values(ActionPriority).map((p) => (
                    <option key={p} value={p}>
                      {ACTION_PRIORITY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                  Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as ActionStatus)}
                  className="w-full px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {Object.values(ActionStatus).map((s) => (
                    <option key={s} value={s}>
                      {ACTION_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Observações / evidência (opcional)
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors disabled:opacity-50"
            >
              {saving
                ? 'Salvando...'
                : editingId
                  ? 'Atualizar tarefa'
                  : 'Salvar tarefa'}
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-[#6B7285] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar tarefa, responsável ou reunião..."
            className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filtrar por status"
          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
        >
          <option value="todos">Todos os status</option>
          {Object.values(ActionStatus).map((s) => (
            <option key={s} value={s}>
              {ACTION_STATUS_LABELS[s]}
            </option>
          ))}
          <option value="atrasada">Em atraso</option>
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          aria-label="Filtrar por prioridade"
          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
        >
          <option value="todas">Todas prioridades</option>
          {Object.values(ActionPriority).map((p) => (
            <option key={p} value={p}>
              Prioridade {ACTION_PRIORITY_LABELS[p]}
            </option>
          ))}
        </select>

        <select
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          aria-label="Filtrar por responsável"
          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
        >
          <option value="todos">Todos responsáveis</option>
          {uniqueAssignees.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={meetingFilter}
            onChange={(e) => setMeetingFilter(e.target.value)}
            aria-label="Filtrar por reunião"
            className="px-2.5 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todas">Todas reuniões</option>
            {meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>

          <select
            value={deadlineFilter}
            onChange={(e) => setDeadlineFilter(e.target.value)}
            aria-label="Filtrar por prazo"
            className="px-2.5 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todos">Qualquer prazo</option>
            <option value="com_prazo">Com prazo</option>
            <option value="sem_prazo">Sem prazo</option>
            <option value="atrasados">Atrasados</option>
          </select>
        </div>
      </div>

      {/* Confirmed Action Items List */}
      {loading ? (
        <div className="h-48 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse" />
      ) : meetings.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="Crie uma reunião para vincular ações"
          description="Os itens do plano de ação são associados a uma reunião existente pelo ID. Cadastre sua primeira reunião para começar a acompanhar tarefas."
          actionLabel="Nova reunião"
          onAction={onCreateNewMeeting}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={CheckSquare}
          title="Nenhum item de ação efetivado"
          description="Adicione tarefas manualmente ou confirme as tarefas sugeridas pelas atas com revisão de evidências."
          actionLabel="Adicionar primeiro item"
          onAction={handleOpenCreate}
        />
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl bg-[#181A20] border border-[#242833] p-8 text-center text-sm text-[#9CA3B4]">
          Nenhum item encontrado com os filtros aplicados.
        </div>
      ) : (
        <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833] overflow-hidden">
          {filteredItems.map((item) => {
            const done = item.status === ActionStatus.CONCLUIDA;
            const overdue = isActionOverdue(item.dueDate, item.status);
            return (
              <div
                key={item.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-[#1D2028] transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => handleToggleDone(item)}
                    aria-label={
                      done ? 'Marcar como pendente' : 'Marcar como concluída'
                    }
                    className="mt-0.5 text-[#8E92FF] hover:text-white shrink-0"
                  >
                    {done ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    ) : (
                      <Circle className="w-5 h-5 text-[#6B7285]" />
                    )}
                  </button>
                  <div className="min-w-0 space-y-1">
                    <div
                      className={`text-sm font-medium ${
                        done
                          ? 'line-through text-[#7D8597]'
                          : 'text-[#ECEEF2]'
                      }`}
                    >
                      {item.title}
                    </div>
                    {item.description && (
                      <p className="text-xs text-[#9CA3B4]">
                        {item.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#7D8597] tabular-nums">
                      <span className="text-[#B8BFCE]">
                        {item.assigneeName}
                      </span>
                      <span aria-hidden="true">·</span>
                      {onOpenMeeting ? (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenMeeting(item.meetingId, 'plano_acao')
                          }
                          className="text-[#8E92FF] hover:text-white underline"
                        >
                          {meetingTitleMap[item.meetingId] ??
                            'Reunião vinculada'}
                        </button>
                      ) : (
                        <span>
                          Reunião:{' '}
                          {meetingTitleMap[item.meetingId] ?? 'Vinculada'}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className={priorityColorClass(item.priority)}>
                        Prioridade {ACTION_PRIORITY_LABELS[item.priority]}
                      </span>
                      {item.dueDate ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              overdue ? 'text-red-400 font-medium' : ''
                            }
                          >
                            Prazo {formatDatePtBr(`${item.dueDate}T12:00:00`)}
                            {overdue ? ' (Atrasada)' : ''}
                          </span>
                        </>
                      ) : item.dueText ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Prazo citado: {item.dueText}</span>
                        </>
                      ) : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Sem prazo</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={item.status}
                    onChange={(e) =>
                      handleStatusChange(item, e.target.value as ActionStatus)
                    }
                    aria-label={`Status de ${item.title}`}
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
                    onClick={() => handleEdit(item)}
                    aria-label={`Editar ${item.title}`}
                    className="p-2 rounded-lg text-[#9CA3B4] hover:text-white hover:bg-[#252935] transition-colors"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteId(item.id)}
                    aria-label={`Excluir ${item.title}`}
                    className="p-2 rounded-lg text-[#7D8597] hover:text-red-400 hover:bg-[#2A181B] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={deleteId !== null}
        title="Excluir item de ação"
        description="Deseja remover permanentemente esta tarefa do plano de ação?"
        confirmLabel="Excluir"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
};
