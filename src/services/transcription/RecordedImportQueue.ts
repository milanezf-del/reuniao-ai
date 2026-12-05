import { NormalizedTranscriptSegment, RecordingStatus } from '../../models';
import {
  IRecordedTranscriptionProvider,
  PreparedAudioChunk,
  PreparedAudioJob,
} from './IRecordedTranscriptionProvider';
import { consolidateChunkSegments } from './RecordedProviderStrategies';

export interface ImportedQueueFileItem {
  localId: string;
  recordingId?: string;
  file: File;
  orderIndex: number;
  durationSeconds?: number;
  codecInfo?: string;
  status: RecordingStatus;
  stageLabel: string;
  totalChunks: number;
  completedChunks: number;
  failedChunks: PreparedAudioChunk[];
  preparedJob?: PreparedAudioJob;
  errorMessage?: string;
  objectUrl?: string;
  retainedLocally: boolean;
}

export interface QueueRunCallbacks {
  onFileUpdate: (
    localId: string,
    patch: Partial<ImportedQueueFileItem>
  ) => void;
  onSegmentsReady: (segments: NormalizedTranscriptSegment[]) => Promise<void>;
  onFailureMarker: (marker: {
    sourceFileId: string;
    chunkId?: string;
    fileStartMs?: number;
    meetingTimelineMs?: number;
    text: string;
  }) => Promise<void>;
}

/**
 * Orquestra processamento em fila com concorrência limitada (2 chunks por vez),
 * identificadores idempotentes, cancelamento de pendentes e retry apenas dos falhos.
 */
export class RecordedImportQueue {
  private readonly concurrency: number;

  constructor(concurrency = 2) {
    this.concurrency = Math.max(1, concurrency);
  }

  async processItems(params: {
    meetingId: string;
    items: ImportedQueueFileItem[];
    provider: IRecordedTranscriptionProvider;
    autoDetectLanguage: boolean;
    signal: AbortSignal;
    callbacks: QueueRunCallbacks;
    retryFailedOnly?: boolean;
  }): Promise<{ hasAnyFailure: boolean; wasCancelled: boolean }> {
    const {
      meetingId,
      items,
      provider,
      autoDetectLanguage,
      signal,
      callbacks,
      retryFailedOnly = false,
    } = params;

    let hasAnyFailure = false;
    let wasCancelled = false;
    let cumulativeTimelineMs: number | null = 0;

    // Calcula deslocamento temporal acumulado dos arquivos anteriores apenas quando todas as durações anteriores são conhecidas
    const baseTimelineByLocalId = new Map<string, number | null>();
    for (const item of items) {
      baseTimelineByLocalId.set(item.localId, cumulativeTimelineMs);
      if (
        cumulativeTimelineMs !== null &&
        typeof item.durationSeconds === 'number' &&
        item.durationSeconds > 0
      ) {
        cumulativeTimelineMs += Math.round(item.durationSeconds * 1000);
      } else if (items.length > 1) {
        cumulativeTimelineMs = null;
      }
    }

    for (const item of items) {
      if (signal.aborted) {
        wasCancelled = true;
        callbacks.onFileUpdate(item.localId, {
          status: RecordingStatus.CANCELADO,
          stageLabel: 'Envio cancelado antes de iniciar.',
        });
        continue;
      }

      if (
        retryFailedOnly &&
        item.status !== RecordingStatus.ERRO &&
        item.status !== RecordingStatus.PARCIAL
      ) {
        continue;
      }

      const sourceFileId = item.recordingId ?? item.localId;
      let job: PreparedAudioJob | undefined = item.preparedJob;
      let chunksToRun: PreparedAudioChunk[] = [];

      try {
        if (!job) {
          callbacks.onFileUpdate(item.localId, {
            status: RecordingStatus.PREPARANDO,
            stageLabel: 'Validando formato e extraindo áudio...',
            errorMessage: undefined,
          });

          job = await provider.prepareFile(item.file, { signal });
          chunksToRun = job.chunks;

          const updatedDurationSec =
            typeof job.durationMs === 'number' && job.durationMs > 0
              ? Math.round(job.durationMs / 1000)
              : item.durationSeconds;

          callbacks.onFileUpdate(item.localId, {
            preparedJob: job,
            durationSeconds: updatedDurationSec,
            codecInfo: job.codecInfo,
            totalChunks: job.chunks.length,
            completedChunks: 0,
            failedChunks: [],
            status: RecordingStatus.TRANSCREVENDO,
            stageLabel: `Transcrevendo 0/${job.chunks.length} trecho(s)...`,
          });
        } else {
          // Retry apenas dos chunks que falharam no job já preparado
          chunksToRun =
            item.failedChunks.length > 0 ? item.failedChunks : job.chunks;
          callbacks.onFileUpdate(item.localId, {
            status: RecordingStatus.TRANSCREVENDO,
            stageLabel: `Tentando novamente ${chunksToRun.length} trecho(s)...`,
            errorMessage: undefined,
          });
        }
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          wasCancelled = true;
          callbacks.onFileUpdate(item.localId, {
            status: RecordingStatus.CANCELADO,
            stageLabel: 'Preparação cancelada pelo usuário.',
          });
          continue;
        }

        hasAnyFailure = true;
        const message =
          err instanceof Error ? err.message : 'Erro ao preparar arquivo de áudio.';
        const isIncompatible =
          message.toLowerCase().includes('faixa de áudio') ||
          message.toLowerCase().includes('corrompido') ||
          message.toLowerCase().includes('incompat') ||
          message.toLowerCase().includes('vazio');

        callbacks.onFileUpdate(item.localId, {
          status: isIncompatible
            ? RecordingStatus.INCOMPATIVEL
            : RecordingStatus.ERRO,
          stageLabel: isIncompatible
            ? 'Arquivo rejeitado na validação'
            : 'Falha na preparação',
          errorMessage: message,
        });
        continue;
      }

      if (!job || chunksToRun.length === 0) {
        continue;
      }

      const activeJob = job;
      const orderedResults = new Map<number, NormalizedTranscriptSegment[]>();
      const failedInRun: PreparedAudioChunk[] = [];
      let completedInRun = activeJob.chunks.length - chunksToRun.length;
      const timelineBaseMs = baseTimelineByLocalId.get(item.localId) ?? null;

      let cursor = 0;
      const runWorker = async () => {
        while (cursor < chunksToRun.length) {
          if (signal.aborted) return;
          const currentIndex = cursor++;
          const chunk = chunksToRun[currentIndex];

          try {
            const rawSegs = await provider.transcribeChunk({
              meetingId,
              sourceFileId,
              jobId: activeJob.jobId,
              chunk,
              meetingTimelineBaseMs: timelineBaseMs,
              autoDetectLanguage,
              signal,
            });
            orderedResults.set(chunk.index, rawSegs);
            completedInRun += 1;
            callbacks.onFileUpdate(item.localId, {
              completedChunks: completedInRun,
              stageLabel: `Transcrevendo ${completedInRun}/${activeJob.chunks.length} trecho(s)...`,
            });
          } catch (err) {
            if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
              wasCancelled = true;
              return;
            }
            failedInRun.push(chunk);
            hasAnyFailure = true;
            const errMsg =
              err instanceof Error ? err.message : 'Falha na transcrição do trecho.';
            await callbacks.onFailureMarker({
              sourceFileId,
              chunkId: chunk.chunkId,
              fileStartMs: chunk.startMs,
              meetingTimelineMs:
                timelineBaseMs !== null ? timelineBaseMs + chunk.startMs : undefined,
              text: `[Falha parcial no trecho ${chunk.index + 1} do arquivo "${item.file.name}": ${errMsg}]`,
            });
          }
        }
      };

      const workers = Array.from(
        { length: Math.min(this.concurrency, chunksToRun.length) },
        () => runWorker()
      );
      await Promise.all(workers);

      // Consolida em ordem de índice preservando repetições fora da janela de sobreposição
      const sortedChunkIndices = Array.from(orderedResults.keys()).sort(
        (a, b) => a - b
      );
      let accumulatedSegmentsForFile: NormalizedTranscriptSegment[] = [];

      for (const idx of sortedChunkIndices) {
        const chunkObj = activeJob.chunks.find((c) => c.index === idx);
        const chunkSegs = orderedResults.get(idx) ?? [];
        const consolidated = consolidateChunkSegments(
          accumulatedSegmentsForFile,
          chunkSegs,
          chunkObj?.startMs ?? 0,
          chunkObj?.overlapMs ?? 0
        );
        accumulatedSegmentsForFile = [
          ...accumulatedSegmentsForFile,
          ...consolidated,
        ];
      }

      if (accumulatedSegmentsForFile.length > 0) {
        await callbacks.onSegmentsReady(accumulatedSegmentsForFile);
      }

      if (signal.aborted) {
        wasCancelled = true;
        await provider.cleanupJob(activeJob.jobId);
        callbacks.onFileUpdate(item.localId, {
          status:
            completedInRun > 0 ? RecordingStatus.PARCIAL : RecordingStatus.CANCELADO,
          failedChunks: failedInRun,
          stageLabel:
            completedInRun > 0
              ? `Cancelado após ${completedInRun}/${activeJob.chunks.length} trecho(s)`
              : 'Cancelado antes de concluir',
        });
      } else if (failedInRun.length > 0) {
        callbacks.onFileUpdate(item.localId, {
          status:
            completedInRun > 0 ? RecordingStatus.PARCIAL : RecordingStatus.ERRO,
          failedChunks: failedInRun,
          preparedJob: activeJob,
          errorMessage: `${failedInRun.length} trecho(s) falharam. Clique em "Tentar novamente itens com falha" para reenviar apenas os trechos pendentes.`,
          stageLabel:
            completedInRun > 0
              ? `Parcial (${completedInRun}/${activeJob.chunks.length} concluídos)`
              : 'Falha ao transcrever arquivo',
        });
      } else {
        await provider.cleanupJob(activeJob.jobId);
        callbacks.onFileUpdate(item.localId, {
          status: RecordingStatus.CONCLUIDO,
          failedChunks: [],
          preparedJob: undefined,
          stageLabel: `Concluído (${activeJob.chunks.length}/${activeJob.chunks.length} trechos)`,
        });
      }
    }

    return { hasAnyFailure, wasCancelled };
  }
}
