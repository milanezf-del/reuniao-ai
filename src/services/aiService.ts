import {
  AiSegmentCitation,
  AiToolProposal,
  AiToolTrace,
  AuthorizedWorkspaceScope,
  BenchmarkProviderResult,
  ChatMessage,
  MeetingBundle,
  ProviderConnectionStatus,
  RagRetrievalMetadata,
  RagRetrievedChunk,
  RecordedProviderDescriptor,
  RecordedProviderId,
  StructuredMinutesOutput,
  SuggestedMinutesDraft,
  TranscriptionProviderDescriptor,
  TranscriptionProviderId,
  validateStructuredMinutesOutput,
} from '../models';
import { RecordedCapabilitiesInfo } from './transcription/IRecordedTranscriptionProvider';

export interface ServerHealthStatus {
  ok: boolean;
  aiConfigured: boolean;
  model: string;
  recordedModel?: string;
  embeddingsModel?: string;
}

export interface GeneratedMinutesResult {
  minutes: StructuredMinutesOutput;
  model: string;
  chunkedProcessing: {
    used: boolean;
    partsCount: number;
  };
}

export interface ProviderTestResult {
  providerId: TranscriptionProviderId;
  status: ProviderConnectionStatus;
  message: string;
  checkedAt: string;
}

export interface RecordedProviderTestResult {
  providerId: RecordedProviderId;
  status: ProviderConnectionStatus;
  message: string;
  checkedAt: string;
}

export async function fetchServerHealth(): Promise<ServerHealthStatus> {
  const res = await fetch('/api/health');
  if (!res.ok) {
    throw new Error('Não foi possível verificar o runtime do servidor.');
  }
  return res.json();
}

export async function fetchTranscriptionProviders(): Promise<
  TranscriptionProviderDescriptor[]
> {
  const res = await fetch('/api/transcription/providers');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || 'Erro ao consultar provedores de transcrição no servidor.'
    );
  }
  return data.providers ?? [];
}

export async function fetchRecordedCapabilities(): Promise<RecordedCapabilitiesInfo> {
  const res = await fetch('/api/recorded/capabilities');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || 'Erro ao consultar capacidades de importação no servidor.'
    );
  }
  return data as RecordedCapabilitiesInfo;
}

export async function fetchRecordedProviders(): Promise<
  RecordedProviderDescriptor[]
> {
  const res = await fetch('/api/recorded/providers');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || 'Erro ao consultar provedores de gravações no servidor.'
    );
  }
  return data.providers ?? [];
}

export async function testTranscriptionProviderConnection(params: {
  providerId: TranscriptionProviderId;
  autoDetectLanguage: boolean;
}): Promise<ProviderTestResult> {
  const res = await fetch('/api/transcription/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.status) {
    throw new Error(
      data.error || `Falha ao testar conexão (${res.status}).`
    );
  }
  return data as ProviderTestResult;
}

export async function testRecordedProviderConnection(params: {
  providerId: RecordedProviderId;
}): Promise<RecordedProviderTestResult> {
  const res = await fetch('/api/recorded/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.status) {
    throw new Error(
      data.error || `Falha ao testar conexão do provedor de gravação (${res.status}).`
    );
  }
  return data as RecordedProviderTestResult;
}

export async function fetchTextEmbeddings(
  items: Array<{ id: string; text: string }>
): Promise<{
  model: string;
  embeddings: Array<{ id: string; values: number[] }>;
}> {
  const res = await fetch('/api/ai/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || `Embeddings indisponíveis (${res.status}).`
    );
  }
  return {
    model: typeof data.model === 'string' ? data.model : 'gemini-embedding-2',
    embeddings: Array.isArray(data.embeddings) ? data.embeddings : [],
  };
}

export async function sendAiChatMessage(params: {
  message: string;
  history: Pick<ChatMessage, 'role' | 'content'>[];
  workspaceSummary?: {
    totalMeetings: number;
    pendingActions: number;
    upcomingEvents: number;
  };
  retrievedContext?: {
    chunks: RagRetrievedChunk[];
    retrievalMeta: RagRetrievalMetadata;
  };
  authorizedScope?: AuthorizedWorkspaceScope;
}): Promise<{
  reply: string;
  model: string;
  toolTraces: AiToolTrace[];
  citations: AiSegmentCitation[];
  retrievalMeta?: RagRetrievalMetadata;
  proposals: AiToolProposal[];
}> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || `Erro na comunicação com o assistente (${res.status}).`
    );
  }
  return {
    reply: typeof data.reply === 'string' ? data.reply : '',
    model: typeof data.model === 'string' ? data.model : 'gemini-4-hydrogen',
    toolTraces: Array.isArray(data.toolTraces) ? data.toolTraces : [],
    citations: Array.isArray(data.citations) ? data.citations : [],
    retrievalMeta: data.retrievalMeta,
    proposals: Array.isArray(data.proposals) ? data.proposals : [],
  };
}

export async function generateMinutesFromMeetingData(
  bundle: MeetingBundle
): Promise<GeneratedMinutesResult> {
  const finalSegments = bundle.transcriptSegments.filter(
    (s) => s.status !== 'parcial'
  );
  const timeZone =
    typeof Intl !== 'undefined'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : 'America/Sao_Paulo';

  const res = await fetch('/api/ai/minutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      meetingBundle: {
        ...bundle,
        transcriptSegments: finalSegments,
      },
      timeZone,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || `Não foi possível estruturar a ata (${res.status}).`
    );
  }

  const validSegmentIds = new Set(finalSegments.map((s) => s.id));
  const validated = validateStructuredMinutesOutput(data.minutes, {
    validSegmentIds,
    fallback: {
      title: bundle.meeting.title,
      date: bundle.meeting.scheduledAt.slice(0, 10),
      startTime: null,
      endTime: null,
      modality: bundle.meeting.modality,
      confirmedParticipants: bundle.participants.map((p) => ({
        name: p.name,
        role: p.role ?? null,
        confirmed: true,
      })),
      objective: bundle.meeting.objective || null,
      agenda: bundle.meeting.agenda ?? [],
    },
  });

  // Mantém date/startTime/endTime/modality formatados retornados pelo servidor quando válidos
  if (data.minutes && typeof data.minutes === 'object') {
    if (typeof data.minutes.date === 'string' || data.minutes.date === null) {
      validated.date = data.minutes.date;
    }
    if (
      typeof data.minutes.startTime === 'string' ||
      data.minutes.startTime === null
    ) {
      validated.startTime = data.minutes.startTime;
    }
    if (
      typeof data.minutes.endTime === 'string' ||
      data.minutes.endTime === null
    ) {
      validated.endTime = data.minutes.endTime;
    }
    if (typeof data.minutes.modality === 'string' && data.minutes.modality.trim()) {
      validated.modality = data.minutes.modality.trim();
    }
  }

  return {
    minutes: validated,
    model: typeof data.model === 'string' ? data.model : 'gemini-4-hydrogen',
    chunkedProcessing: {
      used: Boolean(data.chunkedProcessing?.used),
      partsCount: Number(data.chunkedProcessing?.partsCount ?? 1),
    },
  };
}

export async function generateMinutesDraftWithEvidence(
  bundle: MeetingBundle
): Promise<SuggestedMinutesDraft> {
  const res = await fetch('/api/ai/minutes/draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meetingBundle: bundle }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || `Não foi possível gerar rascunho revisável da ata (${res.status}).`
    );
  }
  return data as SuggestedMinutesDraft;
}

export async function runProviderBenchmark(params: {
  file: File;
  providerA: TranscriptionProviderId;
  providerB: TranscriptionProviderId;
  autoDetectLanguage: boolean;
  referenceText: string;
}): Promise<{
  audioDurationMs: number;
  results: [BenchmarkProviderResult, BenchmarkProviderResult];
}> {
  const form = new FormData();
  form.append('file', params.file, params.file.name || 'benchmark-audio.wav');
  form.append('providerA', params.providerA);
  form.append('providerB', params.providerB);
  form.append('autoDetectLanguage', params.autoDetectLanguage ? 'true' : 'false');
  form.append('referenceText', params.referenceText);

  const res = await fetch('/api/transcription/benchmark', {
    method: 'POST',
    body: form,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      data.error || `Falha ao executar comparativo de provedores (${res.status}).`
    );
  }

  return data as {
    audioDurationMs: number;
    results: [BenchmarkProviderResult, BenchmarkProviderResult];
  };
}

