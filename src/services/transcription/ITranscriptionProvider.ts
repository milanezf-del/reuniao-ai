import {
  CaptureGap,
  NormalizedTranscriptSegment,
  ProviderConnectionStatus,
  TranscriptionProviderId,
} from '../../models';

export interface TranscriptionStartOptions {
  meetingId: string;
  language: 'pt-BR';
  autoDetectLanguage: boolean;
}

export interface TranscriptionProviderError {
  provider: TranscriptionProviderId;
  status: ProviderConnectionStatus;
  message: string;
  recoverable?: boolean;
}

export type TranscriptionResultCallback = (
  segment: NormalizedTranscriptSegment
) => void;

export type TranscriptionErrorCallback = (
  error: TranscriptionProviderError
) => void;

export type TranscriptionStatusCallback = (
  status: ProviderConnectionStatus
) => void;

export type TranscriptionGapCallback = (gap: CaptureGap) => void;

export interface ITranscriptionProvider {
  readonly id: TranscriptionProviderId;
  readonly label: string;
  readonly model: string;

  start(options: TranscriptionStartOptions): Promise<void>;
  sendAudio(pcm16kBase64: string): void;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  onResult(callback: TranscriptionResultCallback): () => void;
  onError(callback: TranscriptionErrorCallback): () => void;
  onStatusChange?(callback: TranscriptionStatusCallback): () => void;
  onGap?(callback: TranscriptionGapCallback): () => void;
}
