import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckSquare,
  Clock,
  Users,
  Video,
} from 'lucide-react';
import {
  ActionItem,
  ActionStatus,
  CalendarEvent,
  DashboardMetrics,
  Meeting,
  MeetingStatus,
  Participant,
} from '../../models';
import { getDashboardData } from '../../services';
import {
  ACTION_PRIORITY_LABELS,
  ACTION_STATUS_LABELS,
  CALENDAR_MODALITY_LABELS,
  formatDatePtBr,
  formatDateTimePtBr,
  formatDurationHuman,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
} from '../../utils/formatters';
import { EmptyState } from '../ui/EmptyState';
import { ErrorBanner } from '../ui/ErrorBanner';
import { NavSection } from '../layout/AppShell';

interface DashboardViewProps {
  onNavigate: (section: NavSection) => void;
  onOpenMeeting: (meetingId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onOpenMeeting,
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<DashboardMetrics>({
    totalMeetings: 0,
    completedMeetings: 0,
    activeMeetings: 0,
    totalDurationSeconds: 0,
    totalParticipants: 0,
    pendingActions: 0,
    inProgressActions: 0,
    completedActions: 0,
    overdueActions: 0,
    upcomingEventsCount: 0,
  });
  const [recentMeetings, setRecentMeetings] = useState<Meeting[]>([]);
  const [upcomingEvents, setUpcomingEvents] = useState<CalendarEvent[]>([]);
  const [pendingActions, setPendingActions] = useState<ActionItem[]>([]);
  const [participantsMap, setParticipantsMap] = useState<Record<string, Participant[]>>(
    {}
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDashboardData();
      setMetrics(data.metrics);
      setRecentMeetings(data.recentMeetings);
      setUpcomingEvents(data.upcomingEvents);
      setPendingActions(data.pendingActionItems);
      setParticipantsMap(data.participantsByMeeting);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao calcular indicadores no armazenamento local.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const statusColorClass = (status: MeetingStatus): string => {
    switch (status) {
      case MeetingStatus.CONCLUIDA:
        return 'text-emerald-400';
      case MeetingStatus.EM_ANDAMENTO:
        return 'text-[#8E92FF]';
      case MeetingStatus.PAUSADA:
        return 'text-amber-400';
      case MeetingStatus.CANCELADA:
        return 'text-red-400';
      default:
        return 'text-[#9CA3B4]';
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((item) => (
            <div
              key={item}
              className="h-28 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {/* 4 KPI cards strictly computed from IndexedDB records */}
      <section aria-label="Indicadores gerais">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-xl bg-[#181A20] border border-[#242833] p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3B4] mb-3">
              <span>Reuniões registradas</span>
              <Video className="w-4 h-4 text-[#8E92FF]" />
            </div>
            <div className="text-2xl font-bold text-[#ECEEF2] tabular-nums">
              {metrics.totalMeetings}
            </div>
            <div className="mt-2 text-xs text-[#7D8597] tabular-nums">
              {metrics.completedMeetings} concluídas · {metrics.activeMeetings} em sessão
            </div>
          </div>

          <div className="rounded-xl bg-[#181A20] border border-[#242833] p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3B4] mb-3">
              <span>Tempo total registrado</span>
              <Clock className="w-4 h-4 text-[#8E92FF]" />
            </div>
            <div className="text-2xl font-bold text-[#ECEEF2] tabular-nums">
              {formatDurationHuman(metrics.totalDurationSeconds)}
            </div>
            <div className="mt-2 text-xs text-[#7D8597] tabular-nums">
              {metrics.totalParticipants} participantes vinculados
            </div>
          </div>

          <div className="rounded-xl bg-[#181A20] border border-[#242833] p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3B4] mb-3">
              <span>Plano de ação aberto</span>
              <CheckSquare className="w-4 h-4 text-[#8E92FF]" />
            </div>
            <div className="text-2xl font-bold text-[#ECEEF2] tabular-nums">
              {metrics.pendingActions + metrics.inProgressActions}
            </div>
            <div className="mt-2 text-xs text-[#7D8597] tabular-nums">
              {metrics.completedActions} concluídas ·{' '}
              <span className={metrics.overdueActions > 0 ? 'text-red-400' : ''}>
                {metrics.overdueActions} em atraso
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-[#181A20] border border-[#242833] p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3B4] mb-3">
              <span>Próximos eventos</span>
              <Calendar className="w-4 h-4 text-[#8E92FF]" />
            </div>
            <div className="text-2xl font-bold text-[#ECEEF2] tabular-nums">
              {metrics.upcomingEventsCount}
            </div>
            <div className="mt-2 text-xs text-[#7D8597]">
              Agendados na agenda local
            </div>
          </div>
        </div>
      </section>

      {/* Reuniões recentes */}
      <section aria-label="Reuniões recentes" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#ECEEF2]">
              Reuniões recentes
            </h2>
            <p className="text-xs text-[#9CA3B4]">
              Registros armazenados localmente no navegador
            </p>
          </div>
          {recentMeetings.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8E92FF] hover:text-[#A5A8FF] transition-colors whitespace-nowrap"
            >
              <span>Ver histórico completo</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {recentMeetings.length === 0 ? (
          <EmptyState
            icon={Video}
            title="Nenhuma reunião registrada ainda"
            description="Crie sua primeira reunião para registrar pautas, participantes, controle de sessão e itens de ação. Os indicadores acima são calculados em tempo real a partir dos seus registros."
            actionLabel="Criar primeira reunião"
            onAction={() => onNavigate('new-meeting')}
          />
        ) : (
          <div className="rounded-xl bg-[#181A20] border border-[#242833] overflow-hidden">
            <div className="divide-y divide-[#242833]">
              {recentMeetings.map((meeting) => {
                const participantCount =
                  participantsMap[meeting.id]?.length ?? meeting.participantIds.length;
                return (
                  <button
                    key={meeting.id}
                    type="button"
                    onClick={() => onOpenMeeting(meeting.id)}
                    className="w-full text-left px-5 py-4 hover:bg-[#1E2129] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 focus-visible:outline-none focus-visible:bg-[#1E2129]"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-medium text-[#ECEEF2] truncate">
                        {meeting.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9CA3B4] tabular-nums">
                        <span>{MODALITY_LABELS[meeting.modality]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateTimePtBr(meeting.scheduledAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {participantCount} participante{participantCount === 1 ? '' : 's'}
                        </span>
                        {meeting.durationSeconds > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{formatDurationHuman(meeting.durationSeconds)}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`text-xs font-medium ${statusColorClass(
                          meeting.status
                        )}`}
                      >
                        {MEETING_STATUS_LABELS[meeting.status]}
                      </span>
                      <ArrowRight className="w-4 h-4 text-[#6B7285]" />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Split: Plano de Ação + Agenda */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section aria-label="Próximas ações" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#ECEEF2]">
              Ações pendentes
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('action-plan')}
              className="text-xs font-medium text-[#8E92FF] hover:text-[#A5A8FF] transition-colors whitespace-nowrap"
            >
              Abrir plano de ação
            </button>
          </div>

          {pendingActions.length === 0 ? (
            <div className="rounded-xl bg-[#181A20] border border-[#242833] p-6 text-center text-sm text-[#9CA3B4]">
              Nenhuma tarefa pendente registrada.
            </div>
          ) : (
            <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833]">
              {pendingActions.map((item) => (
                <div key={item.id} className="px-4 py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium text-[#ECEEF2] truncate">
                      {item.title}
                    </span>
                    <span className="text-xs text-[#9CA3B4] shrink-0">
                      {ACTION_PRIORITY_LABELS[item.priority]}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#7D8597] tabular-nums">
                    <span>{item.assigneeName}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {item.status === ActionStatus.EM_ANDAMENTO
                        ? ACTION_STATUS_LABELS[item.status]
                        : ACTION_STATUS_LABELS[ActionStatus.PENDENTE]}
                    </span>
                    {item.dueDate && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Prazo {formatDatePtBr(item.dueDate)}</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section aria-label="Próximos eventos da agenda" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#ECEEF2]">
              Próximos compromissos
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-medium text-[#8E92FF] hover:text-[#A5A8FF] transition-colors whitespace-nowrap"
            >
              Abrir agenda
            </button>
          </div>

          {upcomingEvents.length === 0 ? (
            <div className="rounded-xl bg-[#181A20] border border-[#242833] p-6 text-center text-sm text-[#9CA3B4]">
              Nenhum evento futuro na agenda local.
            </div>
          ) : (
            <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833]">
              {upcomingEvents.map((evt) => (
                <div key={evt.id} className="px-4 py-3.5 space-y-1">
                  <div className="text-sm font-medium text-[#ECEEF2] truncate">
                    {evt.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#7D8597] tabular-nums">
                    <span>{formatDateTimePtBr(evt.startAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{CALENDAR_MODALITY_LABELS[evt.modality]}</span>
                    {evt.participantNames.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{evt.participantNames.length} participantes</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
