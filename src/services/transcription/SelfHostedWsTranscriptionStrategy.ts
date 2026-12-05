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

interface ServerWsPayload {
  type: 'ready' | 'transcript' | 'error' | 'ended' | 'closed';
  status?: 'parcial' | 'final';
  text?: string;
  startMs?: number;
  endMs?: number;
  speakerId?: string;
  providerStatus?: ProviderConnectionStatus;
  message?: string;
}

/**
 * Estratégia para provedores em servidor próprio autenticado:
 * - NVIDIA Nemotron 3.5 ASR Streaming 0.6B (NEMOTRON_ASR_URL + NEMOTRON_ASR_TOKEN)
 * - Faster-Whisper / RealtimeSTT (FASTER_WHISPER_URL + FASTER_WHISPER_TOKEN)
 * Nunca simula execução no AI Studio quando URL/token ou servidor estiverem ausentes.
 */
export class SelfHostedWsTranscriptionStrategy implements ITranscriptionProvider {
  readonly id:
    | TranscriptionProviderId.NVIDIA_NEMOTRON_ASR
    | TranscriptionProviderId.FASTER_WHISPER_REALTIMESTT;
  readonly label: string;
  readonly model: string;

  private ws: WebSocket | null = null;
  private startOptions: TranscriptionStartOptions | null = null;
  private paused = false;
  private active = false;
  private intentionalStop = false;
  private partialSegmentId: string | null = null;
  private endResolve: (() => void) | null = null;

  private resultListeners = new Set<TranscriptionResultCallback>();
  private errorListeners = new Set<TranscriptionErrorCallback>();
  private statusListeners = new Set<TranscriptionStatusCallback>();
  private gapListeners = new Set<TranscriptionGapCallback>();

  constructor(
    providerId:
      | TranscriptionProviderId.NVIDIA_NEMOTRON_ASR
      | TranscriptionProviderId.FASTER_WHISPER_REALTIMESTT
  ) {
    this.id = providerId;
    if (providerId === TranscriptionProviderId.NVIDIA_NEMOTRON_ASR) {
      this.label = 'NVIDIA Nemotron';
      this.model = 'NVIDIA Nemotron 3.5 ASR Streaming 0.6B';
    } else {
      this.label = 'Faster-Whisper / RealtimeSTT';
      this.model = 'Faster-Whisper / RealtimeSTT';
    }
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
    if (this.ws) {
      await this.stop();
    }

    this.startOptions = options;
    this.paused = false;
    this.active = false;
    this.intentionalStop = false;
    this.partialSegmentId = null;

    this.emitStatus(ProviderConnectionStatus.CONECTANDO);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      provider: this.id,
      language: options.language,
      autoDetect: String(options.autoDetectLanguage),
    });
    const wsUrl = `${protocol}//${window.location.host}/ws/transcribe?${params.toString()}`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          const err: TranscriptionProviderError = {
            provider: this.id,
            status: ProviderConnectionStatus.INDISPONIVEL,
            message: `Tempo esgotado ao conectar ao servidor próprio autenticado (${this.label}).`,
            recoverable: true,
          };
          this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
          this.emitError(err);
          reject(new Error(err.message));
        }
      }, 12000);

      ws.onmessage = (event) => {
        let payload: ServerWsPayload;
        try {
          payload = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (payload.type === 'ready') {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeoutId);
            this.active = true;
            this.emitStatus(ProviderConnectionStatus.PRONTO);
            resolve();
          }
          return;
        }

        if (payload.type === 'transcript' && typeof payload.text === 'string') {
          const text = payload.text.trim();
          if (!text) return;

          const status = payload.status === 'parcial' ? 'parcial' : 'final';
          let segId: string;
          if (status === 'parcial') {
            if (!this.partialSegmentId) {
              this.partialSegmentId = generateId('seg');
            }
            segId = this.partialSegmentId;
          } else {
            segId = this.partialSegmentId ?? generateId('seg');
            this.partialSegmentId = null;
          }

          this.emitResult({
            id: segId,
            meetingId: options.meetingId,
            text,
            status,
            provider: this.id,
            startMs:
              typeof payload.startMs === 'number' ? payload.startMs : undefined,
            endMs:
              typeof payload.endMs === 'number' ? payload.endMs : undefined,
            speakerId:
              typeof payload.speakerId === 'string' && payload.speakerId.trim()
                ? payload.speakerId.trim()
                : undefined,
          });
          return;
        }

        if (payload.type === 'ended') {
          if (this.endResolve) {
            this.endResolve();
            this.endResolve = null;
          }
          return;
        }

        if (payload.type === 'error') {
          const pStatus =
            payload.providerStatus ?? ProviderConnectionStatus.INDISPONIVEL;
          const err: TranscriptionProviderError = {
            provider: this.id,
            status: pStatus,
            message:
              payload.message ??
              `Servidor próprio (${this.label}) indisponível ou não configurado.`,
            recoverable: pStatus !== ProviderConnectionStatus.NAO_CONFIGURADO,
          };
          this.emitStatus(pStatus);
          this.emitError(err);

          if (!settled) {
            settled = true;
            window.clearTimeout(timeoutId);
            reject(new Error(err.message));
          }
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          const msg = `Falha ao conectar ao servidor próprio (${this.label}). Verifique URL e token no servidor.`;
          this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
          this.emitError({
            provider: this.id,
            status: ProviderConnectionStatus.INDISPONIVEL,
            message: msg,
            recoverable: true,
          });
          reject(new Error(msg));
        }
      };

      ws.onclose = () => {
        const wasActive = this.active;
        this.active = false;
        if (this.endResolve) {
          this.endResolve();
          this.endResolve = null;
        }
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(
            new Error(
              `Conexão ao servidor próprio (${this.label}) encerrada antes de iniciar.`
            )
          );
          return;
        }
        if (wasActive && !this.intentionalStop) {
          this.emitGap({
            id: generateId('gap'),
            startedAt: new Date().toISOString(),
            reason: `Conexão perdida com o servidor próprio (${this.label}).`,
          });
          this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
        }
      };
    });
  }

  sendAudio(pcm16kBase64: string): void {
    if (!this.active || this.paused || !this.ws) return;
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'audio', data: pcm16kBase64 }));
  }

  async pause(): Promise<void> {
    this.paused = true;
  }

  async resume(): Promise<void> {
    this.paused = false;
  }

  async stop(): Promise<void> {
    this.intentionalStop = true;
    this.active = false;
    this.paused = false;
    this.partialSegmentId = null;

    const ws = this.ws;
    this.ws = null;

    if (ws && ws.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          this.endResolve = null;
          resolve();
        }, 2500);

        this.endResolve = () => {
          window.clearTimeout(timer);
          resolve();
        };

        try {
          ws.send(JSON.stringify({ type: 'end' }));
        } catch {
          window.clearTimeout(timer);
          this.endResolve = null;
          resolve();
        }
      });
    }

    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
}
