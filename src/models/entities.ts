export enum MeetingModality {
  PRESENCIAL = 'presencial',
  ONLINE = 'online',
  IMPORTACAO = 'importacao',
}

export enum MeetingStatus {
  AGENDADA = 'agendada',
  EM_ANDAMENTO = 'em_andamento',
  PAUSADA = 'pausada',
  CONCLUIDA = 'concluida',
  CANCELADA = 'cancelada',
}

export enum RecordingStatus {
  AGUARDANDO_VALIDACAO = 'aguardando_validacao',
  REGISTRADO = 'registrado',
  PREPARANDO = 'preparando',
  TRANSCREVENDO = 'transcrevendo',
  CONCLUIDO = 'concluido',
  PARCIAL = 'parcial',
  AGUARDANDO_TRANSCRICAO = 'aguardando_transcricao',
  NAO_PROCESSADO = 'nao_processado',
  ERRO = 'erro',
  CANCELADO = 'cancelado',
  INCOMPATIVEL = 'incompativel',
}

export enum TranscriptSource {
  MANUAL = 'manual',
  IMPORTACAO_TEXTO = 'importacao_texto',
  TRANSCRICAO_AO_VIVO = 'transcricao_ao_vivo',
  IMPORTACAO_GRAVACAO = 'importacao_gravacao',
}

export enum TranscriptionProviderId {
  GEMINI_LIVE = 'gemini_live',
  ASSEMBLYAI_REALTIME = 'assemblyai_realtime',
  GROQ_WHISPER_V3 = 'groq_whisper_v3',
  GROQ_WHISPER_V3_TURBO = 'groq_whisper_v3_turbo',
  NVIDIA_NEMOTRON_ASR = 'nvidia_nemotron_asr',
  FASTER_WHISPER_REALTIMESTT = 'faster_whisper_realtimestt',
}

export enum RecordedProviderId {
  GEMINI_RECORDED = 'gemini_recorded',
  GROQ_WHISPER_V3_RECORDED = 'groq_whisper_v3_recorded',
  GROQ_WHISPER_V3_TURBO_RECORDED = 'groq_whisper_v3_turbo_recorded',
  ASSEMBLYAI_RECORDED = 'assemblyai_recorded',
  FASTER_WHISPER_LOCAL_RECORDED = 'faster_whisper_local_recorded',
}

export enum ProviderConnectionStatus {
  NAO_CONFIGURADO = 'nao_configurado',
  PRONTO = 'pronto',
  CONECTANDO = 'conectando',
  INDISPONIVEL = 'indisponivel',
  COTA_ESGOTADA = 'cota_esgotada',
}

export enum AudioSourceMode {
  NENHUM = 'nenhum',
  MICROFONE = 'microfone',
  ABA_COMPARTILHADA = 'aba_compartilhada',
  AMBOS = 'ambos',
}

export interface CaptureGap {
  id: string;
  startedAt: string;
  endedAt?: string;
  reason: string;
}

export enum ActionPriority {
  BAIXA = 'baixa',
  MEDIA = 'media',
  ALTA = 'alta',
}

export enum ActionStatus {
  PENDENTE = 'pendente',
  EM_ANDAMENTO = 'em_andamento',
  CONCLUIDA = 'concluida',
}

export enum CalendarModality {
  PRESENCIAL = 'presencial',
  ONLINE = 'online',
}

export enum CalendarEventStatus {
  AGENDADO = 'agendado',
  CONFIRMADO = 'confirmado',
  CONCLUIDO = 'concluido',
  CANCELADO = 'cancelado',
}

export interface ProviderCapabilities {
  live: boolean;
  file: boolean;
  diarization: boolean;
  timestamps: boolean;
  isLocal: boolean;
  requiresInternet: boolean;
  maxFileMb: number;
  maxChunkSeconds: number;
}

export interface Meeting {
  id: string;
  title: string;
  objective: string;
  agenda: string[];
  modality: MeetingModality;
  scheduledAt: string;
  startedAt?: string;
  endedAt?: string;
  durationSeconds: number;
  status: MeetingStatus;
  importStatus?: 'pendente' | 'parcial' | 'completa';
  locationOrLink?: string;
  participantIds: string[];
  recordingFileIds: string[];
  minutesId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Participant {
  id: string;
  meetingId: string;
  name: string;
  email?: string;
  role?: string;
  department?: string;
  createdAt: string;
}

/**
 * Armazena metadados do arquivo de gravação selecionado.
 * Nenhum áudio bruto é gravado por padrão; retenção local exige autorização explícita.
 */
export interface RecordingFile {
  id: string;
  meetingId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number;
  orderIndex?: number;
  codecInfo?: string;
  hasRetainedBlob?: boolean;
  errorMessage?: string;
  status: RecordingStatus;
  notes?: string;
  uploadedAt: string;
}

export interface RetainedAudioBlob {
  id: string; // mesmo id do RecordingFile
  meetingId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  retainedAt: string;
}

export type AnyProviderId = TranscriptionProviderId | RecordedProviderId;

export interface NormalizedTranscriptSegment {
  id: string;
  meetingId: string;
  sourceFileId?: string;
  chunkId?: string;
  text: string;
  status: 'parcial' | 'final';
  provider: AnyProviderId;
  startMs?: number;
  endMs?: number;
  fileStartMs?: number;
  fileEndMs?: number;
  speakerId?: string;
  segmentType?: 'fala' | 'lacuna' | 'inaudivel' | 'falha_parcial';
}

export interface TranscriptSegment {
  id: string;
  meetingId: string;
  sourceFileId?: string;
  chunkId?: string;
  participantId?: string;
  speakerName: string;
  text: string;
  timestampSeconds: number;
  source: TranscriptSource;
  status?: 'parcial' | 'final';
  provider?: AnyProviderId;
  startMs?: number;
  endMs?: number;
  fileStartMs?: number;
  fileEndMs?: number;
  speakerId?: string;
  segmentType?: 'fala' | 'lacuna' | 'inaudivel' | 'falha_parcial';
  createdAt: string;
}

import type {
  MinutesApprovalStatus,
  MinutesDecisionItem,
  MinutesFollowUpItem,
  MinutesGapConflictItem,
  MinutesParticipantEntry,
  MinutesPendingItem,
  MinutesProposalItem,
  MinutesTaskDraftItem,
  MinutesTopicDiscussion,
} from './minutesSchema';

export interface MeetingMinutes {
  id: string;
  meetingId: string;
  // Metadados estruturados da ata
  title?: string;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  modality?: string;
  confirmedParticipants?: MinutesParticipantEntry[];
  objective?: string | null;
  agenda?: string[];
  // Conteúdo executivo e legado compatível
  summary: string;
  decisions: string[];
  topicsDiscussed: string[];
  // Conteúdo estruturado com evidências (sourceSegmentIds)
  discussionsByTopic?: MinutesTopicDiscussion[];
  proposals?: MinutesProposalItem[];
  structuredDecisions?: MinutesDecisionItem[];
  followUps?: MinutesFollowUpItem[];
  tasks?: MinutesTaskDraftItem[];
  pendingItems?: MinutesPendingItem[];
  gapsAndConflicts?: MinutesGapConflictItem[];
  // Fluxo explícito de aprovação (minuta -> aprovada; edição reverte para minuta)
  approvalStatus?: MinutesApprovalStatus;
  approvedAt?: string | null;
  approvedBy?: string | null;
  approvalNote?: string | null;
  chunkedProcessing?: {
    used: boolean;
    partsCount: number;
  };
  generatedBy: 'manual' | 'ia';
  createdAt: string;
  updatedAt: string;
}

export interface SuggestedMinutesDraft {
  summary: string;
  topicsDiscussed: Array<{
    topic: string;
    evidence: string;
  }>;
  decisions: Array<{
    decision: string;
    evidence: string;
  }>;
  actionItems: Array<{
    title: string;
    assigneeName?: string;
    dueDate?: string;
    priority: ActionPriority;
    evidence: string;
  }>;
}

import type {
  AiSegmentCitation,
  AiToolProposal,
  AiToolTrace,
  RagRetrievalMetadata,
} from './assistantTools';

export interface SegmentEmbeddingRecord {
  id: string; // segmentId
  meetingId: string;
  textHash: string;
  model: string;
  vector: number[];
  updatedAt: string;
}

export interface ActionItem {
  id: string;
  meetingId: string;
  assigneeParticipantId?: string;
  assigneeName: string;
  title: string;
  description?: string;
  dueDate?: string;
  dueText?: string;
  priority: ActionPriority;
  status: ActionStatus;
  sourceActionKey?: string;
  sourceSegmentIds?: string[];
  createdBy?: 'manual' | 'ata' | 'ia_aprovada';
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEvent {
  id: string;
  meetingId?: string;
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  modality: CalendarModality;
  status?: CalendarEventStatus;
  ownerName?: string;
  locationOrLink?: string;
  participantNames: string[];
  sourceActionKey?: string;
  createdBy?: 'manual' | 'reuniao_auto' | 'ia_aprovada';
  createdAt: string;
  updatedAt: string;
}

export interface TranscriptionProviderDescriptor {
  id: TranscriptionProviderId;
  name: string;
  model: string;
  mode: string;
  language: 'pt-BR';
  supportsAutoDetect: boolean;
  freeTierCondition: string;
  requiresSelfHostedServer: boolean;
  envHint: string;
  serverEnvConfigured: boolean;
  implementedAndTested: boolean;
  status: ProviderConnectionStatus;
  statusDetail: string;
  capabilities?: ProviderCapabilities;
}

export interface RecordedProviderDescriptor {
  id: RecordedProviderId;
  name: string;
  model: string;
  mode: string;
  language: 'pt-BR';
  supportsAutoDetect: boolean;
  freeTierCondition: string;
  retentionPolicy: string;
  requiresSelfHostedServer: boolean;
  envHint: string;
  serverEnvConfigured: boolean;
  implementedAndCompatible: boolean;
  status: ProviderConnectionStatus;
  statusDetail: string;
  capabilities: ProviderCapabilities;
}

/**
 * Configurações locais da plataforma.
 * Segredos, tokens e chaves de API não são armazenados no navegador.
 */
export interface ProviderSettings {
  id: 'default';
  workspaceName: string;
  defaultModality: MeetingModality;
  language: 'pt-BR';
  preferredAiModel: 'gemini-4-hydrogen';
  transcriptionProviderId: TranscriptionProviderId;
  recordedProviderId: RecordedProviderId;
  autoDetectLanguage: boolean;
  autoCreateCalendarEvent: boolean;
  retainImportedAudioByDefault: boolean;
  updatedAt: string;
}

export interface MeetingBundle {
  meeting: Meeting;
  participants: Participant[];
  recordingFiles: RecordingFile[];
  transcriptSegments: TranscriptSegment[];
  minutes: MeetingMinutes | null;
  actionItems: ActionItem[];
}

export interface DashboardMetrics {
  totalMeetings: number;
  completedMeetings: number;
  activeMeetings: number;
  totalDurationSeconds: number;
  totalParticipants: number;
  pendingActions: number;
  inProgressActions: number;
  completedActions: number;
  overdueActions: number;
  upcomingEventsCount: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meetingIdContext?: string;
  toolTraces?: AiToolTrace[];
  citations?: AiSegmentCitation[];
  retrievalMeta?: RagRetrievalMetadata;
  proposals?: AiToolProposal[];
  createdAt: string;
  error?: boolean;
}

export interface BenchmarkErrorAnnotation {
  namesErrors: number;
  numbersErrors: number;
  technicalTermsErrors: number;
  notes: string;
}

export interface BenchmarkProviderResult {
  providerId: TranscriptionProviderId;
  providerName: string;
  model: string;
  modeLabel: string;
  status: 'sucesso' | 'erro';
  errorMessage?: string;
  firstTextLatencyMs: number | null;
  finalSegmentLatencyMs: number | null;
  totalElapsedMs: number;
  segmentsCount: number;
  transcriptText: string;
  werPercent: number | null;
  errors: BenchmarkErrorAnnotation;
}

export interface TranscriptionBenchmarkRun {
  id: string;
  audioFileName: string;
  audioSizeBytes: number;
  audioDurationMs: number;
  referenceText: string;
  autoDetectLanguage: boolean;
  providerAId: TranscriptionProviderId;
  providerBId: TranscriptionProviderId;
  results: [BenchmarkProviderResult, BenchmarkProviderResult];
  createdAt: string;
}

