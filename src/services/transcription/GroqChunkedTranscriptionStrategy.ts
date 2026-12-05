import {
  CaptureGap,
  NormalizedTranscriptSegment,
  ProviderConnectionStatus,
  TranscriptionProviderId,
} from '../../models';
import { generateId } from '../db';
import {
  ITranscriptionProvider,
  TranscriptionErrorCallback,
  TranscriptionGapCallback,
  TranscriptionProviderError,
  TranscriptionResultCallback,
  TranscriptionStartOptions,
  TranscriptionStatusCallback,
} from './ITranscriptionProvider';
import {
  buildGroqContextPrompt,
  buildPcm16MonoWavBytes,
  deduplicateOverlappingTranscript,
  isLikelySilenceArtifact,
} from './segmentOverlapUtils';

const SAMPLE_RATE = 16000;
const SEGMENT_DURATION_SEC = 7.0; // Dentro da faixa solicitada de 5-10s
const OVERLAP_DURATION_SEC = 1.2; // Sobreposição acústica para continuidade sem duplicação
const STEP_SAMPLES = Math.round(
  (SEGMENT_DURATION_SEC - OVERLAP_DURATION_SEC) * SAMPLE_RATE
);
const WINDOW_SAMPLES = Math.round(SEGMENT_DURATION_SEC * SAMPLE_RATE);
const OVERLAP_SAMPLES = Math.round(OVERLAP_DURATION_SEC * SAMPLE_RATE);
const MIN_FINAL_FLUSH_SAMPLES = Math.round(0.45 * SAMPLE_RATE);
const MAX_QUEUED_CHUNKS = 8;

function base64ToInt16(base64: string): Int16Array {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  return new Int16Array(bytes.buffer, bytes.byteOffset, sampleCount);
}

interface QueuedWavJob {
  wavBytes: Uint8Array;
  windowStartSample: number;
  windowEndSample: number;
  overlapSec: number;
  rms: number;
}

/**
 * Estratégia por segmentos independentes WAV (não streaming nativo) para Groq Whisper:
 * - Gera arquivos RIFF/WAV PCM 16kHz válidos de ~7s com 1,2s de sobreposição
 * - Respeita limite de 25 MB/arquivo e fila sequencial com backoff em HTTP 429
 * - Envia contexto textual acumulado (prompt) e deduplica palavras na borda de sobreposição
 */
export class GroqChunkedTranscriptionStrategy implements ITranscriptionProvider {
  readonly id:
    | TranscriptionProviderId.GROQ_WHISPER_V3
    | TranscriptionProviderId.GROQ_WHISPER_V3_TURBO;
  readonly label = 'Groq (Por segmentos WAV)';
  readonly model: 'whisper-large-v3' | 'whisper-large-v3-turbo';

  private startOptions: TranscriptionStartOptions | null = null;
  private active = false;
  private paused = false;
  private quotaExhausted = false;

  private sampleQueue: number[] = [];
  private overlapTail: Int16Array = new Int16Array(0);
  private totalTimelineSamples = 0;
  private committedTextHistory = '';
  private pendingJobs: QueuedWavJob[] = [];
  private processingQueue = false;
  private queueIdleResolvers: Array<() => void> = [];
  private currentAbort: AbortController | null = null;

  private resultListeners = new Set<TranscriptionResultCallback>();
  private errorListeners = new Set<TranscriptionErrorCallback>();
  private statusListeners = new Set<TranscriptionStatusCallback>();
  private gapListeners = new Set<TranscriptionGapCallback>();

  constructor(
    providerId:
      | TranscriptionProviderId.GROQ_WHISPER_V3
      | TranscriptionProviderId.GROQ_WHISPER_V3_TURBO
  ) {
    this.id = providerId;
    this.model =
      providerId === TranscriptionProviderId.GROQ_WHISPER_V3
        ? 'whisper-large-v3'
        : 'whisper-large-v3-turbo';
  }

  onResult(callback: TranscriptionResultCallback): () => void {
    this.resultListeners.add(callback);
    return () => {
      this.resultListeners.delete(callback);
    };
  }

  onError(callback: TranscriptionErrorCallback): () => void {
    this.errorListeners.add(callback);
    return () => {
      this.errorListeners.delete(callback);
    };
  }

  onStatusChange(callback: TranscriptionStatusCallback): () => void {
    this.statusListeners.add(callback);
    return () => {
      this.statusListeners.delete(callback);
    };
  }

  onGap(callback: TranscriptionGapCallback): () => void {
    this.gapListeners.add(callback);
    return () => {
      this.gapListeners.delete(callback);
    };
  }

  private emitResult(segment: NormalizedTranscriptSegment): void {
    for (const cb of this.resultListeners) cb(segment);
  }

  private emitError(err: TranscriptionProviderError): void {
    for (const cb of this.errorListeners) cb(err);
  }

  private emitStatus(status: ProviderConnectionStatus): void {
    for (const cb of this.statusListeners) cb(status);
  }

  private emitGap(gap: CaptureGap): void {
    for (const cb of this.gapListeners) cb(gap);
  }

  async start(options: TranscriptionStartOptions): Promise<void> {
    await this.stop();

    this.emitStatus(ProviderConnectionStatus.CONECTANDO);

    // Valida disponibilidade real no servidor antes de aceitar captura de áudio
    const testRes = await fetch('/api/transcription/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: this.id,
        autoDetectLanguage: options.autoDetectLanguage,
      }),
    });
    const testData = await testRes.json().catch(() => ({}));
    const testedStatus: ProviderConnectionStatus =
      testData?.status ?? ProviderConnectionStatus.INDISPONIVEL;

    if (testedStatus !== ProviderConnectionStatus.PRONTO) {
      const msg =
        testData?.message ||
        `Groq (${this.model}) indisponível ou sem chave GROQ_API_KEY configurada no servidor.`;
      this.emitStatus(testedStatus);
      this.emitError({
        provider: this.id,
        status: testedStatus,
        message: msg,
        recoverable: testedStatus !== ProviderConnectionStatus.NAO_CONFIGURADO,
      });
      throw new Error(msg);
    }

    this.startOptions = options;
    this.active = true;
    this.paused = false;
    this.quotaExhausted = false;
    this.sampleQueue = [];
    this.overlapTail = new Int16Array(0);
    this.totalTimelineSamples = 0;
    this.committedTextHistory = '';
    this.pendingJobs = [];
    this.emitStatus(ProviderConnectionStatus.PRONTO);
  }

  sendAudio(pcm16kBase64: string): void {
    if (!this.active || this.paused || this.quotaExhausted) return;
    const chunk = base64ToInt16(pcm16kBase64);
    for (let i = 0; i < chunk.length; i += 1) {
      this.sampleQueue.push(chunk[i]);
    }

    const neededNewSamples =
      this.overlapTail.length === 0 ? WINDOW_SAMPLES : STEP_SAMPLES;

    if (this.sampleQueue.length >= neededNewSamples) {
      this.enqueueWindowFromBuffer(neededNewSamples);
    }
  }

  private enqueueWindowFromBuffer(consumeCount: number): void {
    const newSamples = this.sampleQueue.splice(0, consumeCount);
    const overlapLen = this.overlapTail.length;
    const combined = new Int16Array(overlapLen + newSamples.length);
    if (overlapLen > 0) {
      combined.set(this.overlapTail, 0);
    }
    for (let i = 0; i < newSamples.length; i += 1) {
      combined[overlapLen + i] = newSamples[i];
    }

    const windowStartSample = Math.max(
      0,
      this.totalTimelineSamples - overlapLen
    );
    this.totalTimelineSamples += newSamples.length;
    const windowEndSample = this.totalTimelineSamples;

    // Preserva cauda acústica de 1,2s para continuidade do próximo arquivo WAV
    const tailLen = Math.min(OVERLAP_SAMPLES, combined.length);
    this.overlapTail = combined.slice(combined.length - tailLen);

    // Calcula RMS real para evitar envios de silêncio puro (reduz alucinações Whisper e economiza cota)
    let sumSq = 0;
    for (let i = 0; i < combined.length; i += 1) {
      const normalized = combined[i] / 32768;
      sumSq += normalized * normalized;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, combined.length));
    if (rms < 0.0035) {
      return;
    }

    const wavBytes = buildPcm16MonoWavBytes(combined, SAMPLE_RATE);
    if (wavBytes.byteLength > 25 * 1024 * 1024) {
      this.emitGap({
        id: generateId('gap'),
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        reason: 'Segmento WAV excedeu limite de 25 MB da API Groq e foi descartado.',
      });
      return;
    }

    if (this.pendingJobs.length >= MAX_QUEUED_CHUNKS) {
      this.pendingJobs.shift();
      this.emitGap({
        id: generateId('gap'),
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        reason:
          'Backpressure: fila de segmentos WAV para Groq atingiu o limite; segmento mais antigo descartado.',
      });
    }

    this.pendingJobs.push({
      wavBytes,
      windowStartSample,
      windowEndSample,
      overlapSec: overlapLen / SAMPLE_RATE,
      rms,
    });

    void this.drainQueue();
  }

  private async drainQueue(): Promise<void> {
    if (this.processingQueue) return;
    this.processingQueue = true;

    try {
      while (this.pendingJobs.length > 0 && !this.quotaExhausted) {
        const job = this.pendingJobs.shift()!;
        await this.processSingleWavJob(job);
      }
    } finally {
      this.processingQueue = false;
      if (this.pendingJobs.length === 0) {
        const resolvers = this.queueIdleResolvers.splice(0);
        resolvers.forEach((fn) => fn());
      }
    }
  }

  private async processSingleWavJob(job: QueuedWavJob): Promise<void> {
    if (!this.startOptions) return;

    const options = this.startOptions;
    const partialId = generateId('seg_groq_wait');
    const segDurationSec =
      (job.windowEndSample - job.windowStartSample) / SAMPLE_RATE;

    this.emitResult({
      id: partialId,
      meetingId: options.meetingId,
      text: `Processando segmento WAV independente (${segDurationSec.toFixed(1)}s) via Groq ${this.model} — não streaming nativo...`,
      status: 'parcial',
      provider: this.id,
      startMs: Math.round((job.windowStartSample / SAMPLE_RATE) * 1000),
      endMs: Math.round((job.windowEndSample / SAMPLE_RATE) * 1000),
    });

    const promptContext = buildGroqContextPrompt(this.committedTextHistory, 200);
    const form = new FormData();
    const copy = new Uint8Array(job.wavBytes.byteLength);
    copy.set(job.wavBytes);
    form.append('file', new Blob([copy.buffer], { type: 'audio/wav' }), 'segment.wav');
    form.append('model', this.model);
    form.append('autoDetectLanguage', String(options.autoDetectLanguage));
    if (promptContext) {
      form.append('prompt', promptContext);
    }

    let attempt = 0;
    const maxAttempts = 2;

    while (attempt < maxAttempts) {
      attempt += 1;
      const controller = new AbortController();
      this.currentAbort = controller;

      try {
        const res = await fetch('/api/transcription/groq-segment', {
          method: 'POST',
          body: form,
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 429) {
          const retrySec = Number(data?.retryAfterSec ?? 0);
          if (attempt < maxAttempts && retrySec > 0 && retrySec <= 8) {
            await new Promise((r) => setTimeout(r, retrySec * 1000));
            continue;
          }
          this.quotaExhausted = true;
          this.emitStatus(ProviderConnectionStatus.COTA_ESGOTADA);
          this.emitError({
            provider: this.id,
            status: ProviderConnectionStatus.COTA_ESGOTADA,
            message:
              data?.error ||
              'Limite de taxa ou cota da API Groq Whisper esgotado (HTTP 429).',
            recoverable: false,
          });
          this.emitGap({
            id: generateId('gap'),
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
            reason: 'Cota/limite Groq 429 atingido durante envio de segmento WAV.',
          });
          return;
        }

        if (!res.ok) {
          const pStatus =
            res.status === 503
              ? ProviderConnectionStatus.NAO_CONFIGURADO
              : ProviderConnectionStatus.INDISPONIVEL;
          this.emitStatus(pStatus);
          this.emitError({
            provider: this.id,
            status: pStatus,
            message:
              data?.error || `Erro ao transcrever segmento WAV no Groq (${res.status}).`,
            recoverable: res.status !== 503 && res.status !== 401 && res.status !== 403,
          });
          this.emitGap({
            id: generateId('gap'),
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
            reason: `Falha em segmento WAV (${res.status}): ${data?.error || 'erro remoto'}`,
          });
          return;
        }

        const rawText = typeof data?.text === 'string' ? data.text.trim() : '';
        if (!rawText || isLikelySilenceArtifact(rawText, job.rms)) {
          return;
        }

        const deduped = deduplicateOverlappingTranscript({
          previousText: this.committedTextHistory,
          incomingText: rawText,
          incomingSubSegments: Array.isArray(data?.segments)
            ? data.segments
            : undefined,
          overlapSec: job.overlapSec,
        });

        if (!deduped.text) {
          return;
        }

        this.committedTextHistory = `${this.committedTextHistory} ${deduped.text}`
          .trim()
          .slice(-1500);

        const startMs = Math.round(
          (job.windowStartSample / SAMPLE_RATE + deduped.effectiveStartOffsetSec) *
            1000
        );
        const endMs = Math.round((job.windowEndSample / SAMPLE_RATE) * 1000);

        this.emitResult({
          id: generateId('seg'),
          meetingId: options.meetingId,
          text: deduped.text,
          status: 'final',
          provider: this.id,
          startMs: Math.min(startMs, endMs),
          endMs: Math.max(startMs + 200, endMs),
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Falha de rede ao enviar arquivo WAV ao Groq.';
        this.emitGap({
          id: generateId('gap'),
          startedAt: new Date().toISOString(),
          endedAt: new Date().toISOString(),
          reason: msg,
        });
        this.emitError({
          provider: this.id,
          status: ProviderConnectionStatus.INDISPONIVEL,
          message: msg,
          recoverable: true,
        });
        return;
      } finally {
        this.currentAbort = null;
      }
    }
  }

  async pause(): Promise<void> {
    this.paused = true;
    if (this.sampleQueue.length >= MIN_FINAL_FLUSH_SAMPLES) {
      this.enqueueWindowFromBuffer(this.sampleQueue.length);
    }
  }

  async resume(): Promise<void> {
    this.paused = false;
  }

  async stop(): Promise<void> {
    const wasActive = this.active;
    this.active = false;
    this.paused = false;

    if (wasActive && this.sampleQueue.length >= MIN_FINAL_FLUSH_SAMPLES) {
      this.enqueueWindowFromBuffer(this.sampleQueue.length);
    } else {
      this.sampleQueue = [];
    }

    if (this.processingQueue || this.pendingJobs.length > 0) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          this.currentAbort?.abort();
          resolve();
        }, 8000);
        this.queueIdleResolvers.push(() => {
          window.clearTimeout(timer);
          resolve();
        });
      });
    }

    this.sampleQueue = [];
    this.overlapTail = new Int16Array(0);
    this.pendingJobs = [];
    this.startOptions = null;
  }
}
