import {
  NormalizedTranscriptSegment,
  ProviderCapabilities,
  RecordedProviderId,
} from '../../models';

export interface PreparedAudioChunk {
  chunkId: string;
  index: number;
  startMs: number;
  endMs: number;
  overlapMs: number;
  sizeBytes: number;
}

export interface PreparedAudioJob {
  jobId: string;
  fileName: string;
  mimeType: string;
  durationMs: number | null;
  codecInfo: string;
  chunks: PreparedAudioChunk[];
}

export interface RecordedCapabilitiesInfo {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  acceptedExtensions: string[];
  acceptedMimePrefixes: string[];
  maxUploadMb: number;
  chunkDurationSeconds: number;
  overlapSeconds: number;
}

export interface TranscribeChunkParams {
  meetingId: string;
  sourceFileId: string;
  jobId: string;
  chunk: PreparedAudioChunk;
  meetingTimelineBaseMs: number | null;
  autoDetectLanguage: boolean;
  signal?: AbortSignal;
}

export interface IRecordedTranscriptionProvider {
  readonly id: RecordedProviderId;
  readonly label: string;
  readonly model: string;
  readonly capabilities: ProviderCapabilities;

  prepareFile(
    file: File,
    options?: { signal?: AbortSignal }
  ): Promise<PreparedAudioJob>;

  transcribeChunk(
    params: TranscribeChunkParams
  ): Promise<NormalizedTranscriptSegment[]>;

  cleanupJob(jobId: string): Promise<void>;
}
