import {
  NormalizedTranscriptSegment,
  ProviderCapabilities,
  RecordedProviderId,
} from '../../models';
import {
  IRecordedTranscriptionProvider,
  PreparedAudioJob,
  TranscribeChunkParams,
} from './IRecordedTranscriptionProvider';

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Consolida segmentos de chunks adjacentes removendo duplicação estritamente na janela de sobreposição,
 * sem apagar repetições legítimas que ocorram fora da fronteira temporal.
 */
export function consolidateChunkSegments(
  previousFileSegments: NormalizedTranscriptSegment[],
  nextChunkSegments: NormalizedTranscriptSegment[],
  chunkStartMs: number,
  overlapMs: number
): NormalizedTranscriptSegment[] {
  if (overlapMs <= 0 || previousFileSegments.length === 0) {
    return nextChunkSegments;
  }

  const overlapEndInFileMs = chunkStartMs + overlapMs + 2500;
  const tailSegments = previousFileSegments.filter((seg) => {
    const end = seg.fileEndMs ?? seg.fileStartMs ?? 0;
    return end >= Math.max(0, chunkStartMs - 1500);
  });

  if (tailSegments.length === 0) {
    return nextChunkSegments;
  }

  const tailWords = tailSegments.flatMap((s) => normalizeWords(s.text));
  if (tailWords.length < 3) {
    return nextChunkSegments;
  }

  const tailWindow = tailWords.slice(-30);
  const result: NormalizedTranscriptSegment[] = [];

  for (const seg of nextChunkSegments) {
    const segStartInFile = seg.fileStartMs ?? chunkStartMs;
    if (segStartInFile > overlapEndInFileMs) {
      result.push(seg);
      continue;
    }

    const words = normalizeWords(seg.text);
    if (words.length < 3) {
      result.push(seg);
      continue;
    }

    // Verifica se o segmento inteiro dentro da zona de sobreposição já aparece no final do chunk anterior
    const segJoined = words.join(' ');
    const tailJoined = tailWindow.join(' ');
    if (tailJoined.includes(segJoined)) {
      continue;
    }

    // Verifica prefixo sobreposto de 3..12 palavras no início do segmento
    let matchedPrefixLen = 0;
    const maxCheck = Math.min(12, words.length, tailWindow.length);
    for (let k = maxCheck; k >= 3; k--) {
      const prefix = words.slice(0, k).join(' ');
      if (tailJoined.endsWith(prefix)) {
        matchedPrefixLen = k;
        break;
      }
    }

    if (matchedPrefixLen > 0 && matchedPrefixLen < words.length) {
      const rawTokens = seg.text.trim().split(/\s+/);
      const trimmedText = rawTokens.slice(matchedPrefixLen).join(' ').trim();
      if (trimmedText) {
        result.push({
          ...seg,
          text: trimmedText,
        });
      }
    } else if (matchedPrefixLen === 0) {
      result.push(seg);
    }
  }

  return result;
}

class ServerBackedRecordedStrategy implements IRecordedTranscriptionProvider {
  readonly id: RecordedProviderId;
  readonly label: string;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  constructor(config: {
    id: RecordedProviderId;
    label: string;
    model: string;
    capabilities: ProviderCapabilities;
  }) {
    this.id = config.id;
    this.label = config.label;
    this.model = config.model;
    this.capabilities = config.capabilities;
  }

  async prepareFile(
    file: File,
    options?: { signal?: AbortSignal }
  ): Promise<PreparedAudioJob> {
    const formData = new FormData();
    formData.append('file', file, file.name);

    const res = await fetch('/api/recorded/prepare', {
      method: 'POST',
      body: formData,
      signal: options?.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        data.error ||
          `Falha ao validar e preparar arquivo (${res.status}).`
      );
    }
    return data as PreparedAudioJob;
  }

  async transcribeChunk(
    params: TranscribeChunkParams
  ): Promise<NormalizedTranscriptSegment[]> {
    const res = await fetch('/api/recorded/transcribe-chunk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        jobId: params.jobId,
        chunkId: params.chunk.chunkId,
        providerId: this.id,
        autoDetectLanguage: params.autoDetectLanguage,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        data.error ||
          `Falha ao transcrever trecho (${res.status}).`
      );
    }

    const rawSegments: Array<{
      text: string;
      startSec?: number;
      endSec?: number;
      speakerId?: string;
      segmentType?: 'fala' | 'inaudivel';
    }> = Array.isArray(data.segments) ? data.segments : [];

    return rawSegments
      .filter((s) => typeof s.text === 'string' && s.text.trim().length > 0)
      .map((s, idx) => {
        const hasLocalStart =
          typeof s.startSec === 'number' && !Number.isNaN(s.startSec) && s.startSec >= 0;
        const hasLocalEnd =
          typeof s.endSec === 'number' && !Number.isNaN(s.endSec) && s.endSec >= 0;

        const fileStartMs = hasLocalStart
          ? Math.round(params.chunk.startMs + s.startSec! * 1000)
          : params.chunk.startMs;

        const fileEndMs = hasLocalEnd
          ? Math.round(params.chunk.startMs + s.endSec! * 1000)
          : undefined;

        const startMs =
          params.meetingTimelineBaseMs !== null
            ? params.meetingTimelineBaseMs + fileStartMs
            : undefined;

        const endMs =
          params.meetingTimelineBaseMs !== null && fileEndMs !== undefined
            ? params.meetingTimelineBaseMs + fileEndMs
            : undefined;

        return {
          id: `recseg_${params.sourceFileId}_${params.chunk.chunkId}_${idx}`,
          meetingId: params.meetingId,
          sourceFileId: params.sourceFileId,
          chunkId: params.chunk.chunkId,
          text: s.text.trim(),
          status: 'final',
          provider: this.id,
          startMs,
          endMs,
          fileStartMs,
          fileEndMs,
          speakerId:
            typeof s.speakerId === 'string' && s.speakerId.trim()
              ? s.speakerId.trim()
              : undefined,
          segmentType: s.segmentType === 'inaudivel' ? 'inaudivel' : 'fala',
        };
      });
  }

  async cleanupJob(jobId: string): Promise<void> {
    await fetch(`/api/recorded/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    }).catch(() => {});
  }
}

export function createRecordedProvider(
  providerId: RecordedProviderId
): IRecordedTranscriptionProvider {
  switch (providerId) {
    case RecordedProviderId.GROQ_WHISPER_V3_RECORDED:
      return new ServerBackedRecordedStrategy({
        id: providerId,
        label: 'Groq Whisper Large V3',
        model: 'whisper-large-v3',
        capabilities: {
          live: false,
          file: true,
          diarization: false,
          timestamps: true,
          isLocal: false,
          requiresInternet: true,
          maxFileMb: 25,
          maxChunkSeconds: 300,
        },
      });
    case RecordedProviderId.GROQ_WHISPER_V3_TURBO_RECORDED:
      return new ServerBackedRecordedStrategy({
        id: providerId,
        label: 'Groq Whisper Large V3 Turbo',
        model: 'whisper-large-v3-turbo',
        capabilities: {
          live: false,
          file: true,
          diarization: false,
          timestamps: true,
          isLocal: false,
          requiresInternet: true,
          maxFileMb: 25,
          maxChunkSeconds: 300,
        },
      });
    case RecordedProviderId.ASSEMBLYAI_RECORDED:
      return new ServerBackedRecordedStrategy({
        id: providerId,
        label: 'AssemblyAI (Arquivos)',
        model: 'universal-2 / speech-to-text',
        capabilities: {
          live: false,
          file: true,
          diarization: true,
          timestamps: true,
          isLocal: false,
          requiresInternet: true,
          maxFileMb: 200,
          maxChunkSeconds: 600,
        },
      });
    case RecordedProviderId.FASTER_WHISPER_LOCAL_RECORDED:
      return new ServerBackedRecordedStrategy({
        id: providerId,
        label: 'Faster-Whisper (Servidor local)',
        model: 'faster-whisper',
        capabilities: {
          live: false,
          file: true,
          diarization: false,
          timestamps: true,
          isLocal: true,
          requiresInternet: false,
          maxFileMb: 200,
          maxChunkSeconds: 300,
        },
      });
    case RecordedProviderId.GEMINI_RECORDED:
    default:
      return new ServerBackedRecordedStrategy({
        id: RecordedProviderId.GEMINI_RECORDED,
        label: 'Gemini (Gravações)',
        model: 'gemini-3.5-transcribe',
        capabilities: {
          live: false,
          file: true,
          diarization: true,
          timestamps: true,
          isLocal: false,
          requiresInternet: true,
          maxFileMb: 200,
          maxChunkSeconds: 300,
        },
      });
  }
}
