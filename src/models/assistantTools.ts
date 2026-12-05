import type {
  MinutesDecisionItem,
  MinutesFollowUpItem,
  MinutesGapConflictItem,
  MinutesPendingItem,
  MinutesProposalItem,
  MinutesTaskDraftItem,
  MinutesTopicDiscussion,
} from './minutesSchema';

export type AllowedGeminiToolName =
  | 'listarReunioes'
  | 'consultarAta'
  | 'listarTarefas'
  | 'consultarAgenda'
  | 'proporCriacaoTarefa'
  | 'proporCompromisso';

export interface AiToolTrace {
  name: AllowedGeminiToolName;
  summary: string;
}

export type RagRetrievalMode = 'lexical' | 'hibrido';

export interface RagRetrievedChunk {
  meetingId: string;
  meetingTitle: string;
  meetingScheduledAt: string;
  meetingModality: string;
  segmentId: string;
  speakerName: string;
  timestampSeconds: number;
  startMs?: number;
  text: string;
  score: number;
  lexicalScore: number;
  vectorScore?: number;
  matchType: 'lexical' | 'vetorial' | 'hibrido';
  matchedTerms: string[];
}

export interface RagRetrievalMetadata {
  modeRequested: RagRetrievalMode;
  modeUsed: RagRetrievalMode;
  vectorAvailable: boolean;
  vectorFallbackReason?: string | null;
  searchedMeetingsCount: number;
  searchedSegmentsCount: number;
  returnedChunksCount: number;
  appliedFilters?: {
    scopedMeetingId?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    modality?: string | null;
    onlyWithMinutes?: boolean;
  };
}

export interface AiSegmentCitation {
  meetingId: string;
  meetingTitle: string;
  meetingScheduledAt?: string;
  segmentId?: string;
  targetTab: 'transcricao' | 'ata';
  speakerName?: string;
  timestampSeconds?: number;
  excerpt?: string;
  matchType?: 'lexical' | 'vetorial' | 'hibrido' | 'ata';
}

export interface AiTaskProposal {
  proposalId: string;
  kind: 'criar_tarefa';
  sourceActionKey: string;
  idempotencyKey: string;
  meetingId: string | null;
  meetingTitle: string | null;
  title: string;
  assigneeName: string | null;
  dueDate: string | null;
  dueText: string | null;
  priority: 'baixa' | 'media' | 'alta';
  description: string | null;
  evidence: string | null;
  sourceSegmentIds: string[];
  duplicateActionItemId: string | null;
  validationWarnings: string[];
  requiresApproval: true;
}

export interface AiCalendarProposal {
  proposalId: string;
  kind: 'criar_compromisso';
  sourceActionKey: string;
  idempotencyKey: string;
  meetingId: string | null;
  meetingTitle: string | null;
  title: string;
  startAt: string | null;
  endAt: string | null;
  modality: 'presencial' | 'online';
  locationOrLink: string | null;
  ownerName: string | null;
  participantNames: string[];
  description: string | null;
  evidence: string | null;
  duplicateEventId: string | null;
  validationWarnings: string[];
  requiresApproval: true;
}

export type AiToolProposal = AiTaskProposal | AiCalendarProposal;

export interface AuthorizedScopeMeeting {
  id: string;
  title: string;
  objective?: string;
  agenda?: string[];
  modality: string;
  scheduledAt: string;
  status: string;
  durationSeconds?: number;
  locationOrLink?: string;
  participantNames?: string[];
  hasMinutes?: boolean;
  minutesApprovalStatus?: 'minuta' | 'aprovada';
  minutesTopics?: string[];
}

export interface AuthorizedScopeMinutes {
  id: string;
  meetingId: string;
  title?: string;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  modality?: string;
  objective?: string | null;
  agenda?: string[];
  summary: string;
  approvalStatus?: 'minuta' | 'aprovada';
  approvedBy?: string | null;
  approvedAt?: string | null;
  discussionsByTopic?: MinutesTopicDiscussion[];
  proposals?: MinutesProposalItem[];
  structuredDecisions?: MinutesDecisionItem[];
  followUps?: MinutesFollowUpItem[];
  tasks?: MinutesTaskDraftItem[];
  pendingItems?: MinutesPendingItem[];
  gapsAndConflicts?: MinutesGapConflictItem[];
}

export interface AuthorizedScopeActionItem {
  id: string;
  meetingId: string;
  title: string;
  description?: string;
  assigneeName: string;
  dueDate?: string;
  dueText?: string;
  priority: 'baixa' | 'media' | 'alta';
  status: 'pendente' | 'em_andamento' | 'concluida';
  sourceActionKey?: string;
  createdAt: string;
}

export interface AuthorizedScopeCalendarEvent {
  id: string;
  meetingId?: string;
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  modality: 'presencial' | 'online';
  status?: 'agendado' | 'confirmado' | 'concluido' | 'cancelado';
  ownerName?: string;
  locationOrLink?: string;
  participantNames: string[];
  sourceActionKey?: string;
}

export interface AuthorizedWorkspaceScope {
  scopedMeetingId: string | null;
  timeZone: string;
  meetings: AuthorizedScopeMeeting[];
  minutes?: AuthorizedScopeMinutes[];
  actionItems: AuthorizedScopeActionItem[];
  calendarEvents: AuthorizedScopeCalendarEvent[];
}

export function normalizeSourceActionKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 80) || 'acao_sem_chave';
}

export function buildIdempotencyKey(
  meetingId: string | null | undefined,
  sourceActionKey: string
): string {
  const scope = meetingId?.trim() ? meetingId.trim() : 'sem_reuniao';
  return `${scope}::${normalizeSourceActionKey(sourceActionKey)}`;
}

export function isValidIsoYmdDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidIsoDateTimeValue(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  const d = new Date(value.trim());
  return !Number.isNaN(d.getTime());
}
