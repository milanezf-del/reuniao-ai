import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  Download,
  Edit3,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  CalendarEvent,
  CalendarEventStatus,
  CalendarModality,
  Meeting,
} from '../../models';
import {
  buildCalendarIcsExport,
  createCalendarEvent,
  deleteCalendarEvent,
  listCalendarEvents,
  listMeetings,
  updateCalendarEvent,
} from '../../services';
import {
  CALENDAR_MODALITY_LABELS,
  CALENDAR_STATUS_LABELS,
  formatDateTimePtBr,
  formatTimePtBr,
  toLocalDateTimeInputValue,
} from '../../utils/formatters';
import { triggerTextDownload } from '../../utils/transcriptExport';
import { ConfirmModal } from '../ui/ConfirmModal';
import { EmptyState } from '../ui/EmptyState';
import { ErrorBanner } from '../ui/ErrorBanner';

interface CalendarViewProps {
  onOpenMeeting: (meetingId: string) => void;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  onOpenMeeting,
}) => {
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [modalityFilter, setModalityFilter] = useState<string>('todas');
  const [ownerFilter, setOwnerFilter] = useState<string>('todos');
  const [meetingFilter, setMeetingFilter] = useState<string>('todas');
  const [periodFilter, setPeriodFilter] = useState<string>('todos');

  // Form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startAt, setStartAt] = useState(() => toLocalDateTimeInputValue());
  const [endAt, setEndAt] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return toLocalDateTimeInputValue(d.toISOString());
  });
  const [modality, setModality] = useState<CalendarModality>(
    CalendarModality.ONLINE
  );
  const [status, setStatus] = useState<CalendarEventStatus>(
    CalendarEventStatus.AGENDADO
  );
  const [ownerName, setOwnerName] = useState('');
  const [locationOrLink, setLocationOrLink] = useState('');
  const [linkedMeetingId, setLinkedMeetingId] = useState('');
  const [participantsText, setParticipantsText] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evts, mtgs] = await Promise.all([
        listCalendarEvents(),
        listMeetings(),
      ]);
      setEvents(evts);
      setMeetings(mtgs);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao carregar agenda local.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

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

  const uniqueOwners = useMemo(() => {
    const set = new Set<string>();
    for (const evt of events) {
      if (evt.ownerName?.trim()) {
        set.add(evt.ownerName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const todayKey = new Date().toLocaleDateString('en-CA');

    return events.filter((evt) => {
      const evtStatus = evt.status ?? CalendarEventStatus.AGENDADO;
      if (statusFilter !== 'todos' && evtStatus !== statusFilter) return false;
      if (modalityFilter !== 'todas' && evt.modality !== modalityFilter) {
        return false;
      }
      if (ownerFilter !== 'todos') {
        if (ownerFilter === 'sem_responsavel') {
          if (evt.ownerName?.trim()) return false;
        } else if (evt.ownerName?.trim() !== ownerFilter) {
          return false;
        }
      }
      if (meetingFilter === 'sem_vinculo') {
        if (evt.meetingId) return false;
      } else if (meetingFilter !== 'todas' && evt.meetingId !== meetingFilter) {
        return false;
      }

      const endMs = new Date(evt.endAt).getTime();
      const evtDayKey = new Date(evt.startAt).toLocaleDateString('en-CA');
      if (periodFilter === 'proximos' && endMs < now) return false;
      if (periodFilter === 'anteriores' && endMs >= now) return false;
      if (periodFilter === 'hoje' && evtDayKey !== todayKey) return false;

      if (q) {
        const linkedTitle = evt.meetingId
          ? meetingTitleMap[evt.meetingId] ?? ''
          : '';
        const hay = `${evt.title} ${evt.description ?? ''} ${evt.locationOrLink ?? ''} ${evt.ownerName ?? ''} ${evt.participantNames.join(' ')} ${linkedTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    events,
    statusFilter,
    modalityFilter,
    ownerFilter,
    meetingFilter,
    periodFilter,
    searchQuery,
    meetingTitleMap,
  ]);

  const { upcoming, past } = useMemo(() => {
    const now = Date.now();
    return {
      upcoming: filteredEvents.filter(
        (e) => new Date(e.endAt).getTime() >= now
      ),
      past: filteredEvents
        .filter((e) => new Date(e.endAt).getTime() < now)
        .reverse(),
    };
  }, [filteredEvents]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setStartAt(toLocalDateTimeInputValue());
    setEndAt(
      toLocalDateTimeInputValue(
        new Date(Date.now() + 60 * 60 * 1000).toISOString()
      )
    );
    setModality(CalendarModality.ONLINE);
    setStatus(CalendarEventStatus.AGENDADO);
    setOwnerName('');
    setLocationOrLink('');
    setLinkedMeetingId('');
    setParticipantsText('');
  };

  const handleEdit = (evt: CalendarEvent) => {
    setEditingId(evt.id);
    setTitle(evt.title);
    setDescription(evt.description ?? '');
    setStartAt(toLocalDateTimeInputValue(evt.startAt));
    setEndAt(toLocalDateTimeInputValue(evt.endAt));
    setModality(evt.modality);
    setStatus(evt.status ?? CalendarEventStatus.AGENDADO);
    setOwnerName(evt.ownerName ?? '');
    setLocationOrLink(evt.locationOrLink ?? '');
    setLinkedMeetingId(evt.meetingId ?? '');
    setParticipantsText(evt.participantNames.join(', '));
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Informe o título do compromisso.');
      return;
    }
    const startMs = new Date(startAt).getTime();
    const endMs = new Date(endAt).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      setError('A data/hora de término deve ser posterior ao início.');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const participantNames = participantsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (editingId) {
        await updateCalendarEvent({
          id: editingId,
          meetingId: linkedMeetingId || undefined,
          title,
          description,
          startAt: new Date(startAt).toISOString(),
          endAt: new Date(endAt).toISOString(),
          modality,
          status,
          ownerName,
          locationOrLink,
          participantNames,
        });
        setNotice('Compromisso atualizado na agenda local.');
      } else {
        await createCalendarEvent({
          meetingId: linkedMeetingId || undefined,
          title,
          description,
          startAt: new Date(startAt).toISOString(),
          endAt: new Date(endAt).toISOString(),
          modality,
          status,
          ownerName,
          locationOrLink,
          participantNames,
          createdBy: 'manual',
        });
        setNotice('Compromisso salvo na agenda local.');
      }
      setFormOpen(false);
      resetForm();
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao salvar compromisso.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (
    evt: CalendarEvent,
    nextStatus: CalendarEventStatus
  ) => {
    setError(null);
    try {
      await updateCalendarEvent({ id: evt.id, status: nextStatus });
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao alterar status do compromisso.'
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deleteCalendarEvent(deleteId);
      setDeleteId(null);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao remover compromisso.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const statusColorClass = (evtStatus: CalendarEventStatus): string => {
    switch (evtStatus) {
      case CalendarEventStatus.CONFIRMADO:
        return 'text-emerald-400';
      case CalendarEventStatus.CONCLUIDO:
        return 'text-[#8E92FF]';
      case CalendarEventStatus.CANCELADO:
        return 'text-red-400';
      default:
        return 'text-[#C5CBD8]';
    }
  };

  const renderEventRow = (evt: CalendarEvent) => {
    const evtStatus = evt.status ?? CalendarEventStatus.AGENDADO;
    const isCancelled = evtStatus === CalendarEventStatus.CANCELADO;

    return (
      <div
        key={evt.id}
        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#1D2028] transition-colors"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`text-sm font-medium truncate ${
                isCancelled
                  ? 'line-through text-[#7D8597]'
                  : 'text-[#ECEEF2]'
              }`}
            >
              {evt.title}
            </span>
            <span className={`text-[11px] font-medium ${statusColorClass(evtStatus)}`}>
              {CALENDAR_STATUS_LABELS[evtStatus]}
            </span>
          </div>
          {evt.description && (
            <p className="text-xs text-[#9CA3B4] truncate">{evt.description}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#7D8597] tabular-nums">
            <span>
              {formatDateTimePtBr(evt.startAt)} – {formatTimePtBr(evt.endAt)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{CALENDAR_MODALITY_LABELS[evt.modality]}</span>
            {evt.ownerName && (
              <>
                <span aria-hidden="true">·</span>
                <span>Responsável: {evt.ownerName}</span>
              </>
            )}
            {evt.locationOrLink && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[220px]">
                  {evt.locationOrLink}
                </span>
              </>
            )}
            {evt.participantNames.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{evt.participantNames.join(', ')}</span>
              </>
            )}
            {evt.meetingId && meetingTitleMap[evt.meetingId] && (
              <>
                <span aria-hidden="true">·</span>
                <span>Reunião: {meetingTitleMap[evt.meetingId]}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={evtStatus}
            onChange={(e) =>
              handleQuickStatusChange(
                evt,
                e.target.value as CalendarEventStatus
              )
            }
            aria-label={`Status de ${evt.title}`}
            className="px-2.5 py-1.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            {Object.values(CalendarEventStatus).map((s) => (
              <option key={s} value={s}>
                {CALENDAR_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          {evt.meetingId && (
            <button
              type="button"
              onClick={() => onOpenMeeting(evt.meetingId!)}
              className="px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#A5A8FF] transition-colors whitespace-nowrap"
            >
              Ver reunião
            </button>
          )}
          <button
            type="button"
            onClick={() => handleEdit(evt)}
            aria-label={`Editar ${evt.title}`}
            className="p-2 rounded-lg text-[#9CA3B4] hover:text-white hover:bg-[#252935] transition-colors"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDeleteId(evt.id)}
            aria-label={`Excluir ${evt.title}`}
            className="p-2 rounded-lg text-[#7D8597] hover:text-red-400 hover:bg-[#2A181B] transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#ECEEF2]">
            Agenda de compromissos
          </h2>
          <p className="text-xs text-[#9CA3B4]">
            Agenda local autônoma com IndexedDB, filtros completos e vínculo opcional a reuniões (sincronização OAuth com Google Calendar é extensão opcional)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {events.length > 0 && (
            <button
              type="button"
              onClick={() =>
                triggerTextDownload(
                  buildCalendarIcsExport(filteredEvents),
                  'meeting_ai_agenda.ics',
                  'text/calendar;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar .ics</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              resetForm();
              setFormOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Agendar compromisso</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-[#6B7285] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar título, local, participante ou reunião..."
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
          {Object.values(CalendarEventStatus).map((s) => (
            <option key={s} value={s}>
              {CALENDAR_STATUS_LABELS[s]}
            </option>
          ))}
        </select>

        <select
          value={modalityFilter}
          onChange={(e) => setModalityFilter(e.target.value)}
          aria-label="Filtrar por modalidade"
          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
        >
          <option value="todas">Todas modalidades</option>
          {Object.values(CalendarModality).map((m) => (
            <option key={m} value={m}>
              {CALENDAR_MODALITY_LABELS[m]}
            </option>
          ))}
        </select>

        <select
          value={ownerFilter}
          onChange={(e) => setOwnerFilter(e.target.value)}
          aria-label="Filtrar por responsável"
          className="px-3 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
        >
          <option value="todos">Todos responsáveis</option>
          <option value="sem_responsavel">Sem responsável definido</option>
          {uniqueOwners.map((owner) => (
            <option key={owner} value={owner}>
              {owner}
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
            <option value="sem_vinculo">Sem vínculo</option>
            {meetings.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>

          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            aria-label="Filtrar por período"
            className="px-2.5 py-2 rounded-lg bg-[#181A20] border border-[#242833] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todos">Todo período</option>
            <option value="proximos">Próximos</option>
            <option value="hoje">Hoje</option>
            <option value="anteriores">Anteriores</option>
          </select>
        </div>
      </div>

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-[#181A20] border border-[#2C3145] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#ECEEF2]">
              {editingId ? 'Editar compromisso' : 'Novo compromisso'}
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
                Título *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Revisão trimestral de metas"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Início *
              </label>
              <input
                type="datetime-local"
                required
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Término *
              </label>
              <input
                type="datetime-local"
                required
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Modalidade
              </label>
              <select
                value={modality}
                onChange={(e) =>
                  setModality(e.target.value as CalendarModality)
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              >
                {Object.values(CalendarModality).map((m) => (
                  <option key={m} value={m}>
                    {CALENDAR_MODALITY_LABELS[m]}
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
                onChange={(e) =>
                  setStatus(e.target.value as CalendarEventStatus)
                }
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              >
                {Object.values(CalendarEventStatus).map((s) => (
                  <option key={s} value={s}>
                    {CALENDAR_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Responsável / organizador (opcional)
              </label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Nome do responsável (opcional)"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Sala ou link (opcional)
              </label>
              <input
                type="text"
                value={locationOrLink}
                onChange={(e) => setLocationOrLink(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Vincular à reunião (opcional)
              </label>
              <select
                value={linkedMeetingId}
                onChange={(e) => setLinkedMeetingId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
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
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Participantes (separados por vírgula)
              </label>
              <input
                type="text"
                value={participantsText}
                onChange={(e) => setParticipantsText(e.target.value)}
                placeholder="Ex.: Carla, Bruno, Marina"
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#C5CBD8] mb-1">
                Descrição (opcional)
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors disabled:opacity-50"
            >
              {saving
                ? 'Salvando...'
                : editingId
                  ? 'Atualizar compromisso'
                  : 'Salvar compromisso'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="h-48 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse" />
      ) : events.length === 0 ? (
        <EmptyState
          icon={CalendarIcon}
          title="Nenhum compromisso agendado"
          description="Adicione reuniões futuras na agenda local ou marque a criação automática ao cadastrar uma nova reunião. Funciona localmente sem necessidade de Google Calendar."
          actionLabel="Agendar primeiro compromisso"
          onAction={() => {
            resetForm();
            setFormOpen(true);
          }}
        />
      ) : filteredEvents.length === 0 ? (
        <div className="rounded-xl bg-[#181A20] border border-[#242833] p-8 text-center text-sm text-[#9CA3B4]">
          Nenhum compromisso corresponde aos filtros aplicados.
        </div>
      ) : (
        <div className="space-y-6">
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#9CA3B4] tabular-nums">
              Próximos compromissos ({upcoming.length})
            </h3>
            {upcoming.length === 0 ? (
              <div className="rounded-xl bg-[#181A20] border border-[#242833] p-6 text-center text-xs text-[#7D8597]">
                Nenhum compromisso futuro nos filtros atuais.
              </div>
            ) : (
              <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833] overflow-hidden">
                {upcoming.map(renderEventRow)}
              </div>
            )}
          </section>

          {past.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#9CA3B4] tabular-nums">
                Compromissos anteriores ({past.length})
              </h3>
              <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833] overflow-hidden opacity-85">
                {past.map(renderEventRow)}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmModal
        open={deleteId !== null}
        title="Excluir compromisso da agenda"
        description="Deseja remover este compromisso da agenda local?"
        confirmLabel="Excluir"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
};
