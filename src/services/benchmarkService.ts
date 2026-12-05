import {
  BenchmarkErrorAnnotation,
  BenchmarkProviderResult,
  TranscriptionBenchmarkRun,
} from '../models';
import { generateId, STORES, tx } from './db';

export async function listBenchmarkRuns(): Promise<TranscriptionBenchmarkRun[]> {
  return tx<TranscriptionBenchmarkRun[]>(
    STORES.PROVIDER_BENCHMARKS,
    'readonly',
    (store) =>
      new Promise((resolve, reject) => {
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result as TranscriptionBenchmarkRun[]) ?? [];
          list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          resolve(list);
        };
        req.onerror = () => reject(req.error);
      })
  );
}

export async function saveBenchmarkRun(
  draft: Omit<TranscriptionBenchmarkRun, 'id' | 'createdAt'>
): Promise<TranscriptionBenchmarkRun> {
  const record: TranscriptionBenchmarkRun = {
    ...draft,
    id: generateId('bench'),
    createdAt: new Date().toISOString(),
  };

  await tx(
    STORES.PROVIDER_BENCHMARKS,
    'readwrite',
    (store) =>
      new Promise<void>((resolve, reject) => {
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      })
  );

  return record;
}

export async function updateBenchmarkAnnotations(
  runId: string,
  providerIndex: 0 | 1,
  errors: BenchmarkErrorAnnotation
): Promise<TranscriptionBenchmarkRun> {
  return tx<TranscriptionBenchmarkRun>(
    STORES.PROVIDER_BENCHMARKS,
    'readwrite',
    (store) =>
      new Promise((resolve, reject) => {
        const getReq = store.get(runId);
        getReq.onsuccess = () => {
          const existing = getReq.result as TranscriptionBenchmarkRun | undefined;
          if (!existing) {
            reject(new Error('Execução comparativa não encontrada.'));
            return;
          }
          const nextResults: [BenchmarkProviderResult, BenchmarkProviderResult] = [
            existing.results[0],
            existing.results[1],
          ];
          nextResults[providerIndex] = {
            ...nextResults[providerIndex],
            errors: {
              namesErrors: Math.max(0, Math.floor(errors.namesErrors || 0)),
              numbersErrors: Math.max(0, Math.floor(errors.numbersErrors || 0)),
              technicalTermsErrors: Math.max(
                0,
                Math.floor(errors.technicalTermsErrors || 0)
              ),
              notes: (errors.notes ?? '').trim(),
            },
          };
          const updated: TranscriptionBenchmarkRun = {
            ...existing,
            results: nextResults,
          };
          const putReq = store.put(updated);
          putReq.onsuccess = () => resolve(updated);
          putReq.onerror = () => reject(putReq.error);
        };
        getReq.onerror = () => reject(getReq.error);
      })
  );
}

export async function deleteBenchmarkRun(runId: string): Promise<void> {
  await tx(
    STORES.PROVIDER_BENCHMARKS,
    'readwrite',
    (store) =>
      new Promise<void>((resolve, reject) => {
        const req = store.delete(runId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      })
  );
}

export function exportBenchmarksMarkdown(run: TranscriptionBenchmarkRun): string {
  const lines: string[] = [
    `# Comparativo de Provedores de Transcrição — Meeting AI`,
    ``,
    `- **Data do teste:** ${new Date(run.createdAt).toLocaleString('pt-BR')}`,
    `- **Arquivo de áudio:** ${run.audioFileName} (${(run.audioSizeBytes / 1024).toFixed(1)} KB · ${(run.audioDurationMs / 1000).toFixed(1)}s)`,
    `- **Detecção automática de idioma:** ${run.autoDetectLanguage ? 'Sim' : 'Fixo em pt-BR'}`,
    ``,
    `## Roteiro de referência`,
    ``,
    run.referenceText ? `> ${run.referenceText}` : '_Não informado._',
    ``,
    `## Resultados lado a lado`,
    ``,
    `| Provedor | Modelo | Modo | Status | 1º Texto (ms) | Seg. Final (ms) | Total (ms) | WER (%) | Erros Nomes | Erros Números | Erros Termos Técnicos |`,
    `|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|`,
  ];

  for (const r of run.results) {
    lines.push(
      `| ${r.providerName} | ${r.model} | ${r.modeLabel} | ${r.status} | ${r.firstTextLatencyMs ?? '—'} | ${r.finalSegmentLatencyMs ?? '—'} | ${r.totalElapsedMs} | ${r.werPercent ?? '—'} | ${r.errors.namesErrors} | ${r.errors.numbersErrors} | ${r.errors.technicalTermsErrors} |`
    );
  }

  lines.push('', '## Transcrições obtidas e observações', '');
  for (const r of run.results) {
    lines.push(`### ${r.providerName} (${r.model})`);
    lines.push('');
    if (r.status === 'erro') {
      lines.push(`**Erro:** ${r.errorMessage ?? 'Falha na execução.'}`);
    } else {
      lines.push(r.transcriptText || '_Texto vazio._');
    }
    if (r.errors.notes) {
      lines.push('', `**Observações de erros:** ${r.errors.notes}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}
