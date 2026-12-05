import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Edit3,
  FileText,
  History as HistoryIcon,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Meeting,
  MeetingMinutes,
  MeetingModality,
  MeetingStatus,
  Participant,
  TranscriptSegment,
} from '../../models';
import {
  deleteMeetingCascade,
  getMeetingBundle,
  listAllMeetingMinutes,
  listAllParticipants,
  listAllTranscriptSegments,
  listMeetings,
  normalizeTextForSearch,
} from '../../services';
import {
  formatDateTimePtBr,
  formatDurationHuman,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
} from '../../utils/formatters';
import {
  MeetingDetailTab,
  MeetingDetailWorkspace,
} from '../meetings/MeetingDetailWorkspace';
import { ConfirmModal } from '../ui/ConfirmModal';
import { EmptyState } from '../ui/EmptyState';
import { ErrorBanner } from '../ui/ErrorBanner';

interface HistoryViewProps {
  selectedMeetingId: string | null;
  initialTab?: MeetingDetailTab;
  initialSegmentId?: string | null;
  onSelectMeeting: (meetingId: string | null) => void;
  onCreateNewMeeting: () => void;
}

interface SearchMatchSummary {
  meeting: Meeting;
  matchedIn: string[];
  snippet: string | null;
  minutes: MeetingMinutes | null;
  participantsCount: number;
  segmentsCount: number;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  selectedMeetingId,
  initialTab = 'transcricao',
  initialSegmentId = null,
  onSelectMeeting,
  onCreateNewMeeting,
}) => {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [minutesList, setMinutesList] = useState<MeetingMinutes[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [modalityFilter, setModalityFilter] = useState<string>('todas');
  const [statusFilter, setStatusFilter] = useState<string>('todos');
  const [minutesFilter, setMinutesFilter] = useState<'todas' | 'com_ata' | 'sem_ata'>(
    'todas'
  );
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof getMeetingBundle>>>(
    null
  );
  const [bundleLoading, setBundleLoading] = useState(false);
  const [openInEditMode, setOpenInEditMode] = useState(false);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadMeetings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mtgs, mins, parts, segs] = await Promise.all([
        listMeetings(),
        listAllMeetingMinutes(),
        listAllParticipants(),
        listAllTranscriptSegments(),
      ]);
      setMeetings(mtgs);
      setMinutesList(mins);
      setParticipants(parts);
      setSegments(segs);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar histórico de reuniões.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBundle = useCallback(async (id: string) => {
    setBundleLoading(true);
    setError(null);
    try {
      const data = await getMeetingBundle(id);
      setBundle(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao abrir detalhes da reunião.'
      );
    } finally {
      setBundleLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMeetings();
  }, [loadMeetings]);

  useEffect(() => {
    if (selectedMeetingId) {
      void loadBundle(selectedMeetingId);
    } else {
      setBundle(null);
      setOpenInEditMode(false);
    }
  }, [selectedMeetingId, loadBundle]);

  const minutesByMeetingId = useMemo(
    () => new Map(minutesList.map((m) => [m.meetingId, m])),
    [minutesList]
  );

  const participantsByMeetingId = useMemo(() => {
    const map = new Map<string, Participant[]>();
    for (const p of participants) {
      const arr = map.get(p.meetingId) ?? [];
      arr.push(p);
      map.set(p.meetingId, arr);
    }
    return map;
  }, [participants]);

  const segmentsByMeetingId = useMemo(() => {
    const map = new Map<string, TranscriptSegment[]>();
    for (const s of segments) {
      if (s.status === 'parcial') continue;
      const arr = map.get(s.meetingId) ?? [];
      arr.push(s);
      map.set(s.meetingId, arr);
    }
    return map;
  }, [segments]);

  const filteredMatches: SearchMatchSummary[] = useMemo(() => {
    const normQuery = normalizeTextForSearch(searchQuery);
    const terms = normQuery ? normQuery.split(' ').filter((t) => t.length >= 2) : [];

    const matchesAllTerms = (haystack: string): boolean => {
      if (!normQuery) return true;
      const normHay = normalizeTextForSearch(haystack);
      if (normHay.includes(normQuery)) return true;
      return terms.length > 0 && terms.every((tk) => normHay.includes(tk));
    };

    const list: SearchMatchSummary[] = [];

    for (const m of meetings) {
      if (modalityFilter !== 'todas' && m.modality !== modalityFilter) continue;
      if (statusFilter !== 'todos' && m.status !== statusFilter) continue;

      const min = minutesByMeetingId.get(m.id) ?? null;
      if (minutesFilter === 'com_ata' && !min) continue;
      if (minutesFilter === 'sem_ata' && min) continue;

      const ymd = m.scheduledAt.slice(0, 10);
      if (dateFrom && ymd < dateFrom) continue;
      if (dateTo && ymd > dateTo) continue;

      const mtgParticipants = participantsByMeetingId.get(m.id) ?? [];
      const mtgSegments = segmentsByMeetingId.get(m.id) ?? [];

      if (!normQuery) {
        list.push({
          meeting: m,
          matchedIn: [],
          snippet: null,
          minutes: min,
          participantsCount: mtgParticipants.length,
          segmentsCount: mtgSegments.length,
        });
        continue;
      }

      const matchedIn: string[] = [];
      let snippet: string | null = null;

      if (matchesAllTerms(`${m.title} ${m.objective}`)) {
        matchedIn.push('Título/Objetivo');
      }
      if (m.agenda.some((item) => matchesAllTerms(item))) {
        matchedIn.push('Pauta');
      }
      if (mtgParticipants.some((p) => matchesAllTerms(`${p.name} ${p.role ?? ''}`))) {
        matchedIn.push('Participantes');
      }

      if (min) {
        const minText = [
          min.summary,
          ...(min.topicsDiscussed ?? []),
          ...(min.discussionsByTopic ?? []).map((d) => `${d.topic} ${d.summary}`),
          ...(min.structuredDecisions ?? []).map((d) => d.description),
          ...(min.decisions ?? []),
        ].join(' ');
        if (matchesAllTerms(minText)) {
          matchedIn.push('Ata');
          snippet = min.summary.slice(0, 140);
        }
      }

      const matchedSeg = mtgSegments.find((s) =>
        matchesAllTerms(`${s.speakerName} ${s.text}`)
      );
      if (matchedSeg) {
        matchedIn.push('Transcrição');
        if (!snippet) {
          snippet = `${matchedSeg.speakerName}: "${matchedSeg.text.slice(0, 140)}"`;
        }
      }

      // Também permite combinação entre título/pauta + transcrição
      if (matchedIn.length === 0) {
        const combined = [
          m.title,
          m.objective,
          ...m.agenda,
          ...mtgParticipants.map((p) => p.name),
          min?.summary ?? '',
          ...mtgSegments.map((s) => s.text),
        ].join(' ');
        if (!matchesAllTerms(combined)) continue;
        matchedIn.push('Assunto combinado');
      }

      list.push({
        meeting: m,
        matchedIn,
        snippet,
        minutes: min,
        participantsCount: mtgParticipants.length,
        segmentsCount: mtgSegments.length,
      });
    }

    return list;
  }, [
    meetings,
    searchQuery,
    modalityFilter,
    statusFilter,
    minutesFilter,
    dateFrom,
    dateTo,
    minutesByMeetingId,
    participantsByMeetingId,
    segmentsByMeetingId,
  ]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    modalityFilter !== 'todas' ||
    statusFilter !== 'todos' ||
    minutesFilter !== 'todas' ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const clearFilters = () => {
    setSearchQuery('');
    setModalityFilter('todas');
    setStatusFilter('todos');
    setMinutesFilter('todas');
    setDateFrom('');
    setDateTo('');
  };

  const handleRefreshBundleAndList = useCallback(
    async (meetingId: string) => {
      await Promise.all([loadMeetings(), loadBundle(meetingId)]);
    },
    [loadMeetings, loadBundle]
  );

  const handleConfirmDeleteMeeting = async () => {
    if (!deleteTargetId) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteMeetingCascade(deleteTargetId);
      if (selectedMeetingId === deleteTargetId) {
        onSelectMeeting(null);
      }
      setDeleteTargetId(null);
      await loadMeetings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir reunião.');
    } finally {
      setDeleting(false);
    }
  };

  const deleteTargetMeeting = deleteTargetId
    ? meetings.find((m) => m.id === deleteTargetId)
    : null;

  if (selectedMeetingId) {
    return (
      <div className="space-y-6">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        {bundleLoading && !bundle ? (
          <div className="h-64 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse" />
        ) : !bundle ? (
          <div className="rounded-xl bg-[#181A20] border border-[#242833] p-8 text-center space-y-3">
            <p className="text-sm text-[#9CA3B4]">
              Não foi possível localizar esta reunião no armazenamento local (ela pode ter sido excluída).
            </p>
            <button
              type="button"
              onClick={() => onSelectMeeting(null)}
              className="px-4 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
            >
              Voltar ao histórico
            </button>
          </div>
        ) : (
          <MeetingDetailWorkspace
            bundle={bundle}
            initialTab={initialTab}
            initialSegmentId={initialSegmentId}
            initialEditMode={openInEditMode}
            onBackToList={() => onSelectMeeting(null)}
            onRefreshBundle={handleRefreshBundleAndList}
            onRequestDeleteMeeting={(id) => setDeleteTargetId(id)}
          />
        )}

        <ConfirmModal
          open={deleteTargetId !== null}
          title={
            deleteTargetMeeting
              ? `Excluir "${deleteTargetMeeting.title}"`
              : 'Excluir reunião'
          }
          description="Esta ação removerá permanentemente a reunião e todos os participantes, segmentos de transcrição, ata, índice vetorial e itens de ação vinculados."
          confirmLabel="Excluir definitivamente"
          destructive
          busy={deleting}
          onConfirm={handleConfirmDeleteMeeting}
          onCancel={() => setDeleteTargetId(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onRetry={loadMeetings} />}

      {/* Search by subject and filters */}
      <div className="rounded-xl bg-[#181A20] border border-[#242833] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B7285] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Pesquisar por assunto, pauta, ata, participante ou fala da transcrição..."
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
            />
          </div>

          <select
            value={modalityFilter}
            onChange={(e) => setModalityFilter(e.target.value)}
            aria-label="Filtrar por modalidade"
            className="px-3 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todas">Todas modalidades</option>
            {Object.values(MeetingModality).map((m) => (
              <option key={m} value={m}>
                {MODALITY_LABELS[m]}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar por status"
            className="px-3 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todos">Todos os status</option>
            {Object.values(MeetingStatus).map((s) => (
              <option key={s} value={s}>
                {MEETING_STATUS_LABELS[s]}
              </option>
            ))}
          </select>

          <select
            value={minutesFilter}
            onChange={(e) =>
              setMinutesFilter(e.target.value as 'todas' | 'com_ata' | 'sem_ata')
            }
            aria-label="Filtrar por ata"
            className="px-3 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
          >
            <option value="todas">Com ou sem ata</option>
            <option value="com_ata">Somente com ata</option>
            <option value="sem_ata">Sem ata</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#8D95A8]">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-[#7D8597]" />
            <span>Período:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="Data inicial"
              className="px-2.5 py-1 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
            />
            <span>até</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="Data final"
              className="px-2.5 py-1 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
            />
          </div>

          <div className="flex items-center gap-3">
            <span className="tabular-nums">
              {filteredMatches.length} de {meetings.length} reunião(ões)
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#232732] hover:bg-[#2E3444] text-[#ECEEF2]"
              >
                <X className="w-3 h-3" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-20 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse"
            />
          ))}
        </div>
      ) : meetings.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="Histórico vazio"
          description="Você ainda não registrou nenhuma reunião. Crie uma reunião para acompanhar pautas, transcrições, atas e decisões."
          actionLabel="Nova reunião"
          onAction={onCreateNewMeeting}
        />
      ) : filteredMatches.length === 0 ? (
        <div className="rounded-xl bg-[#181A20] border border-[#242833] p-8 text-center space-y-3">
          <p className="text-sm text-[#9CA3B4]">
            Nenhuma reunião corresponde ao assunto ou aos filtros selecionados.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs text-[#ECEEF2]"
            >
              Redefinir pesquisa
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[#181A20] border border-[#242833] divide-y divide-[#242833] overflow-hidden">
          {filteredMatches.map(
            ({
              meeting: m,
              matchedIn,
              snippet,
              minutes,
              participantsCount,
              segmentsCount,
            }) => (
              <div
                key={m.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#1D2028] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenInEditMode(false);
                    onSelectMeeting(m.id);
                  }}
                  className="text-left flex-1 min-w-0 space-y-1.5 focus-visible:outline-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#ECEEF2] truncate">
                      {m.title}
                    </span>
                    {minutes && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1E2236] border border-[#31385A] text-[10px] font-medium text-[#A5A8FF]">
                        <FileText className="w-2.5 h-2.5" />
                        <span>
                          Ata{' '}
                          {minutes.approvalStatus === 'aprovada'
                            ? 'aprovada'
                            : 'minuta'}
                        </span>
                      </span>
                    )}
                  </div>

                  {m.objective && (
                    <p className="text-xs text-[#9CA3B4] truncate">{m.objective}</p>
                  )}

                  {snippet && (
                    <p className="text-xs text-[#C5CBD8] bg-[#14161D] border border-[#232734] rounded px-2.5 py-1.5 line-clamp-2">
                      {snippet}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#7D8597] tabular-nums">
                    <span>{MODALITY_LABELS[m.modality]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDateTimePtBr(m.scheduledAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{MEETING_STATUS_LABELS[m.status]}</span>
                    <span aria-hidden="true">·</span>
                    <span>{participantsCount} participantes</span>
                    <span aria-hidden="true">·</span>
                    <span>{segmentsCount} trechos</span>
                    {m.durationSeconds > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatDurationHuman(m.durationSeconds)}</span>
                      </>
                    )}
                  </div>

                  {matchedIn.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[10px] text-[#7D8597]">
                        Encontrado em:
                      </span>
                      {matchedIn.map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded bg-[#232736] text-[10px] text-[#A5A8FF]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenInEditMode(false);
                      onSelectMeeting(m.id);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
                  >
                    Abrir
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenInEditMode(true);
                      onSelectMeeting(m.id);
                    }}
                    aria-label={`Editar ${m.title}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#2D3240] hover:bg-[#232732] text-xs text-[#C5CBD8] transition-colors whitespace-nowrap"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTargetId(m.id)}
                    aria-label={`Excluir ${m.title}`}
                    className="p-2 rounded-lg text-[#7D8597] hover:text-red-400 hover:bg-[#2A181B] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}

      <ConfirmModal
        open={deleteTargetId !== null}
        title={
          deleteTargetMeeting
            ? `Excluir "${deleteTargetMeeting.title}"`
            : 'Excluir reunião'
        }
        description="Esta ação removerá permanentemente a reunião e todos os participantes, registros de transcrição, ata, índice vetorial e itens de ação vinculados."
        confirmLabel="Excluir definitivamente"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDeleteMeeting}
        onCancel={() => setDeleteTargetId(null)}
      />
    </div>
  );
};
