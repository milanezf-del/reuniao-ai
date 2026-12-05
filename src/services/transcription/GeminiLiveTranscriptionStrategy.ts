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

const MAX_RECONNECT_ATTEMPTS = 3;

export class GeminiLiveTranscriptionStrategy implements ITranscriptionProvider {
  readonly id = TranscriptionProviderId.GEMINI_LIVE;
  readonly label = 'Gemini (Gratuito)';
  readonly model = 'gemini-3.5-transcribe-live';

  private ws: WebSocket | null = null;
  private startOptions: TranscriptionStartOptions | null = null;
  private paused = false;
  private active = false;
  private intentionalStop = false;
  private reconnecting = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private partialSegmentId: string | null = null;
  private activeGap: CaptureGap | null = null;
  private lastTerminalStatus: ProviderConnectionStatus | null = null;

  private endResolve: (() => void) | null = null;

  private resultListeners = new Set<TranscriptionResultCallback>();
  private errorListeners = new Set<TranscriptionErrorCallback>();
  private statusListeners = new Set<TranscriptionStatusCallback>();
  private gapListeners = new Set<TranscriptionGapCallback>();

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
    for (const cb of this.resultListeners) {
      cb(segment);
    }
  }

  private emitError(err: TranscriptionProviderError): void {
    for (const cb of this.errorListeners) {
      cb(err);
    }
  }

  private emitStatus(status: ProviderConnectionStatus): void {
    for (const cb of this.statusListeners) {
      cb(status);
    }
  }

  private emitGap(gap: CaptureGap): void {
    for (const cb of this.gapListeners) {
      cb(gap);
    }
  }

  async start(options: TranscriptionStartOptions): Promise<void> {
    if (this.ws) {
      await this.stop();
    }

    this.startOptions = options;
    this.paused = false;
    this.active = false;
    this.intentionalStop = false;
    this.reconnecting = false;
    this.reconnectAttempts = 0;
    this.partialSegmentId = null;
    this.activeGap = null;
    this.lastTerminalStatus = null;

    await this.openSocket(options);
  }

  private openSocket(options: TranscriptionStartOptions): Promise<void> {
    this.emitStatus(ProviderConnectionStatus.CONECTANDO);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      provider: this.id,
      language: options.language,
      autoDetect: String(options.autoDetectLanguage),
    });
    const wsUrl = `${protocol}//${window.location.host}/ws/transcribe?${params.toString()}`;

    return new Promise<void>((resolve, reject) => {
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
            message: 'Tempo esgotado ao conectar à sessão Gemini Live.',
            recoverable: true,
          };
          this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
          this.emitError(err);
          reject(new Error(err.message));
        }
      }, 15000);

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
            this.reconnecting = false;
            this.reconnectAttempts = 0;
            this.emitStatus(ProviderConnectionStatus.PRONTO);

            if (this.activeGap) {
              const closedGap: CaptureGap = {
                ...this.activeGap,
                endedAt: new Date().toISOString(),
              };
              this.activeGap = null;
              this.emitGap(closedGap);
            }
            resolve();
          }
          return;
        }

        if (payload.type === 'transcript' && typeof payload.text === 'string') {
          const text = payload.text;
          if (!text.trim()) return;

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

          // Diarização: utilizar apenas se o servidor retornar identificador confiável
          const rawSpeaker =
            typeof payload.speakerId === 'string' && payload.speakerId.trim()
              ? payload.speakerId.trim()
              : undefined;

          this.emitResult({
            id: segId,
            meetingId: options.meetingId,
            text,
            status,
            provider: this.id,
            startMs:
              typeof payload.startMs === 'number' ? payload.startMs : undefined,
            endMs: typeof payload.endMs === 'number' ? payload.endMs : undefined,
            speakerId: rawSpeaker,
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
          const isTerminal =
            pStatus === ProviderConnectionStatus.COTA_ESGOTADA ||
            pStatus === ProviderConnectionStatus.NAO_CONFIGURADO;

          if (isTerminal) {
            this.lastTerminalStatus = pStatus;
          }

          const err: TranscriptionProviderError = {
            provider: this.id,
            status: pStatus,
            message:
              payload.message ?? 'Erro na sessão de transcrição Gemini Live.',
            recoverable: !isTerminal,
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
        const err: TranscriptionProviderError = {
          provider: this.id,
          status: ProviderConnectionStatus.INDISPONIVEL,
          message: 'Falha na conexão WebSocket com o servidor de transcrição.',
          recoverable: true,
        };
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
          this.emitError(err);
          reject(new Error(err.message));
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
              'Conexão WebSocket encerrada antes da abertura da sessão.'
            )
          );
          return;
        }

        if (
          wasActive &&
          !this.intentionalStop &&
          !this.lastTerminalStatus &&
          this.startOptions
        ) {
          this.handleUnexpectedDisconnect();
        }
      };
    });
  }

  private handleUnexpectedDisconnect(): void {
    if (this.reconnecting || this.intentionalStop || !this.startOptions) return;

    if (!this.activeGap) {
      this.activeGap = {
        id: generateId('gap'),
        startedAt: new Date().toISOString(),
        reason: 'Conexão WebSocket perdida durante a sessão.',
      };
      this.emitGap({ ...this.activeGap });
    }

    this.partialSegmentId = null;
    this.attemptReconnect();
  }

  private attemptReconnect(): void {
    if (this.intentionalStop || !this.startOptions) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.reconnecting = false;
      this.emitStatus(ProviderConnectionStatus.INDISPONIVEL);
      this.emitError({
        provider: this.id,
        status: ProviderConnectionStatus.INDISPONIVEL,
        message:
          'Conexão perdida e limite de reconexões atingido. Segmentos finais anteriores foram preservados; verifique sua rede e tente reconectar.',
        recoverable: true,
      });
      return;
    }

    this.reconnecting = true;
    this.reconnectAttempts += 1;
    this.emitStatus(ProviderConnectionStatus.CONECTANDO);

    const delayMs = 1500 * Math.pow(2, this.reconnectAttempts - 1);
    this.reconnectTimer = window.setTimeout(() => {
      if (this.intentionalStop || !this.startOptions) return;
      this.openSocket(this.startOptions).catch(() => {
        if (!this.intentionalStop && !this.lastTerminalStatus) {
          this.attemptReconnect();
        }
      });
    }, delayMs);
  }

  async reconnectNow(): Promise<void> {
    if (!this.startOptions) {
      throw new Error('Nenhuma sessão ativa para reconectar.');
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempts = 0;
    this.lastTerminalStatus = null;
    await this.openSocket(this.startOptions);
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
    this.reconnecting = false;
    this.partialSegmentId = null;

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const ws = this.ws;
    this.ws = null;

    if (ws && ws.readyState === WebSocket.OPEN) {
      await new Promise<void>((resolve) => {
        const finishTimer = window.setTimeout(() => {
          this.endResolve = null;
          resolve();
        }, 3000);

        this.endResolve = () => {
          window.clearTimeout(finishTimer);
          resolve();
        };

        try {
          ws.send(JSON.stringify({ type: 'end' }));
        } catch {
          window.clearTimeout(finishTimer);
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
