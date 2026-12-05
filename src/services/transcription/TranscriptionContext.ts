import { TranscriptionProviderId } from '../../models';
import { AssemblyAiRealtimeStrategy } from './AssemblyAiRealtimeStrategy';
import { GeminiLiveTranscriptionStrategy } from './GeminiLiveTranscriptionStrategy';
import { GroqChunkedTranscriptionStrategy } from './GroqChunkedTranscriptionStrategy';
import { ITranscriptionProvider } from './ITranscriptionProvider';
import { SelfHostedWsTranscriptionStrategy } from './SelfHostedWsTranscriptionStrategy';

export function createTranscriptionProvider(
  providerId: TranscriptionProviderId
): ITranscriptionProvider {
  switch (providerId) {
    case TranscriptionProviderId.GEMINI_LIVE:
      return new GeminiLiveTranscriptionStrategy();
    case TranscriptionProviderId.ASSEMBLYAI_REALTIME:
      return new AssemblyAiRealtimeStrategy();
    case TranscriptionProviderId.GROQ_WHISPER_V3:
      return new GroqChunkedTranscriptionStrategy(
        TranscriptionProviderId.GROQ_WHISPER_V3
      );
    case TranscriptionProviderId.GROQ_WHISPER_V3_TURBO:
      return new GroqChunkedTranscriptionStrategy(
        TranscriptionProviderId.GROQ_WHISPER_V3_TURBO
      );
    case TranscriptionProviderId.NVIDIA_NEMOTRON_ASR:
      return new SelfHostedWsTranscriptionStrategy(
        TranscriptionProviderId.NVIDIA_NEMOTRON_ASR
      );
    case TranscriptionProviderId.FASTER_WHISPER_REALTIMESTT:
      return new SelfHostedWsTranscriptionStrategy(
        TranscriptionProviderId.FASTER_WHISPER_REALTIMESTT
      );
  }
}
