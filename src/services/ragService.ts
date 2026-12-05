import {
  Meeting,
  MeetingMinutes,
  Participant,
  RagRetrievalMetadata,
  RagRetrievalMode,
  RagRetrievedChunk,
  SegmentEmbeddingRecord,
  TranscriptSegment,
} from '../models';
import { fetchTextEmbeddings } from './aiService';
import { getAllRecords, putManyRecords, STORES } from './db';

const PT_STOPWORDS = new Set([
  'a',
  'o',
  'as',
  'os',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'ou',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'um',
  'uma',
  'uns',
  'umas',
  'para',
  'por',
  'com',
  'sem',
  'sob',
  'sobre',
  'que',
  'qual',
  'quais',
  'quem',
  'quando',
  'onde',
  'como',
  'porque',
  'por que',
  'foi',
  'foram',
  'era',
  'eram',
  'ser',
  'esta',
  'este',
  'esse',
  'essa',
  'isso',
  'isto',
  'aquilo',
  'seu',
  'sua',
  'seus',
  'suas',
  'meu',
  'minha',
  'nosso',
  'nossa',
  'tem',
  'ter',
  'tinha',
  'teve',
  'tiveram',
  'mais',
  'menos',
  'muito',
  'muita',
  'tambem',
  'ja',
  'ainda',
  'nao',
  'sim',
  'reuniao',
  'reunioes',
  'falaram',
  'disse',
  'disseram',
  'sobre',
  'entre',
  'ate',
  'apos',
  'antes',
  'depois',
]);

export function normalizeTextForSearch(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizePtBr(input: string): string[] {
  const normalized = normalizeTextForSearch(input);
  if (!normalized) return [];
  return normalized
    .split(' ')
    .filter((token) => token.length >= 2 && !PT_STOPWORDS.has(token));
}

function hashTextSync(input: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(16);
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

export interface RagFilterOptions {
  scopedMeetingId?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  modality?: string | null;
  onlyWithMinutes?: boolean;
  speakerQuery?: string | null;
}

export interface RagRetrievalInput {
  query: string;
  meetings: Meeting[];
  minutes: MeetingMinutes[];
  segments: TranscriptSegment[];
  participants?: Participant[];
  filters?: RagFilterOptions;
  mode?: RagRetrievalMode;
  topK?: number;
}

export interface RagRetrievalOutput {
  chunks: RagRetrievedChunk[];
  metadata: RagRetrievalMetadata;
  filteredMeetings: Meeting[];
}

/**
 * Primeira versão real de RAG lexical com suporte a evolução vetorial opcional (embeddings).
 * Nunca envia todo o histórico indiscriminadamente: seleciona apenas os trechos mais pertinentes
 * dentro dos registros não excluídos e respeitando escopo e filtros aplicados.
 */
export async function retrieveRelevantMeetingSegments(
  input: RagRetrievalInput
): Promise<RagRetrievalOutput> {
  const topK = Math.min(14, Math.max(4, input.topK ?? 10));
  const modeRequested: RagRetrievalMode = input.mode ?? 'lexical';
  const filters = input.filters ?? {};
  const minutesByMeetingId = new Map<string, MeetingMinutes>(
    input.minutes.map((m) => [m.meetingId, m])
  );

  // 1. Filtra reuniões autorizadas e não excluídas conforme escopo e filtros
  const filteredMeetings = input.meetings.filter((m) => {
    if (filters.scopedMeetingId && m.id !== filters.scopedMeetingId) {
      return false;
    }
    if (
      filters.modality &&
      filters.modality !== 'todas' &&
      m.modality !== filters.modality
    ) {
      return false;
    }
    const ymd = m.scheduledAt.slice(0, 10);
    if (filters.dateFrom && ymd < filters.dateFrom) return false;
    if (filters.dateTo && ymd > filters.dateTo) return false;
    if (filters.onlyWithMinutes && !minutesByMeetingId.has(m.id)) {
      return false;
    }
    return true;
  });

  const meetingMap = new Map<string, Meeting>(
    filteredMeetings.map((m) => [m.id, m])
  );

  // 2. Filtra apenas segmentos finais de fala dentro das reuniões autorizadas
  const speakerFilterNorm = filters.speakerQuery
    ? normalizeTextForSearch(filters.speakerQuery)
    : '';

  const candidateSegments = input.segments.filter((seg) => {
    const meeting = meetingMap.get(seg.meetingId);
    if (!meeting) return false;
    if (seg.status === 'parcial') return false;
    if (
      seg.segmentType === 'lacuna' ||
      seg.segmentType === 'falha_parcial'
    ) {
      return false;
    }
    if (!seg.text.trim()) return false;
    if (
      speakerFilterNorm &&
      !normalizeTextForSearch(seg.speakerName).includes(speakerFilterNorm)
    ) {
      return false;
    }
    return true;
  });

  const queryNormalized = normalizeTextForSearch(input.query);
  const queryTokens = Array.from(new Set(tokenizePtBr(input.query)));

  // 3. Indexação lexical (BM25 simplificado com IDF sobre o conjunto filtrado)
  const docCount = Math.max(1, candidateSegments.length);
  const docFrequency = new Map<string, number>();
  const segmentTokenCache = new Map<
    string,
    {
      tokens: string[];
      normText: string;
      normSpeaker: string;
      normMeetingMeta: string;
    }
  >();

  let totalTokens = 0;
  for (const seg of candidateSegments) {
    const mtg = meetingMap.get(seg.meetingId)!;
    const min = minutesByMeetingId.get(seg.meetingId);
    const metaString = [
      mtg.title,
      mtg.objective,
      ...mtg.agenda,
      ...(min?.topicsDiscussed ?? []),
    ]
      .filter(Boolean)
      .join(' ');
    const tokens = tokenizePtBr(seg.text);
    totalTokens += tokens.length;

    const uniqueTokens = new Set(tokens);
    for (const tk of uniqueTokens) {
      docFrequency.set(tk, (docFrequency.get(tk) ?? 0) + 1);
    }

    segmentTokenCache.set(seg.id, {
      tokens,
      normText: normalizeTextForSearch(seg.text),
      normSpeaker: normalizeTextForSearch(seg.speakerName),
      normMeetingMeta: normalizeTextForSearch(metaString),
    });
  }

  const avgDocLen = Math.max(8, totalTokens / docCount);
  const k1 = 1.4;
  const b = 0.65;

  const lexicalScores = new Map<
    string,
    { score: number; matchedTerms: string[] }
  >();

  for (const seg of candidateSegments) {
    const cache = segmentTokenCache.get(seg.id)!;
    const docLen = Math.max(1, cache.tokens.length);
    let score = 0;
    const matched = new Set<string>();

    // Term frequency map
    const tfMap = new Map<string, number>();
    for (const tk of cache.tokens) {
      tfMap.set(tk, (tfMap.get(tk) ?? 0) + 1);
    }

    for (const qToken of queryTokens) {
      // Match exato ou por radical prefixado (mín. 4 chars)
      let tf = tfMap.get(qToken) ?? 0;
      let df = docFrequency.get(qToken) ?? 0;
      let matchedTerm = qToken;

      if (tf === 0 && qToken.length >= 4) {
        const stem = qToken.slice(0, Math.max(4, qToken.length - 2));
        for (const [docTk, count] of tfMap.entries()) {
          if (docTk.startsWith(stem) || stem.startsWith(docTk.slice(0, 4))) {
            tf += count * 0.7;
            df = Math.max(df, docFrequency.get(docTk) ?? 1);
            matchedTerm = docTk;
          }
        }
      }

      if (tf > 0) {
        const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
        const tfNorm =
          (tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * docLen) / avgDocLen));
        score += idf * tfNorm;
        matched.add(matchedTerm);
      }

      // Reforço quando termo aparece no locutor ou no título/pauta da reunião
      if (cache.normSpeaker.includes(qToken)) {
        score += 0.9;
        matched.add(qToken);
      }
      if (cache.normMeetingMeta.includes(qToken)) {
        score += 0.45;
      }
    }

    // Bônus por correspondência de frase ou múltiplos termos próximos
    if (queryTokens.length >= 2) {
      const biGram = `${queryTokens[0]} ${queryTokens[1]}`;
      if (cache.normText.includes(biGram)) {
        score += 1.8;
      }
    }
    if (queryNormalized.length >= 6 && cache.normText.includes(queryNormalized)) {
      score += 2.5;
    }

    lexicalScores.set(seg.id, {
      score,
      matchedTerms: Array.from(matched),
    });
  }

  // 4. Evolução opcional: busca vetorial com embeddings se habilitada e disponível
  let modeUsed: RagRetrievalMode = 'lexical';
  let vectorAvailable = false;
  let vectorFallbackReason: string | null = null;
  const vectorScores = new Map<string, number>();

  if (modeRequested === 'hibrido' && candidateSegments.length > 0 && queryNormalized) {
    try {
      const cachedRows = await getAllRecords(STORES.SEGMENT_EMBEDDINGS);
      const cachedMap = new Map<string, SegmentEmbeddingRecord>(
        cachedRows.map((r) => [r.id, r])
      );

      // Limita indexação incremental por consulta para não sobrecarregar API
      const candidatePool = [...candidateSegments]
        .sort((a, b) => {
          const sa = lexicalScores.get(a.id)?.score ?? 0;
          const sb = lexicalScores.get(b.id)?.score ?? 0;
          if (sb !== sa) return sb - sa;
          return (
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
        })
        .slice(0, 60);

      const toEmbed: Array<{ id: string; text: string; seg: TranscriptSegment; hash: string }> = [];
      for (const seg of candidatePool) {
        const mtg = meetingMap.get(seg.meetingId)!;
        const embedInput = `[${mtg.title}] ${seg.speakerName}: ${seg.text}`.slice(0, 1800);
        const hash = hashTextSync(embedInput);
        const existing = cachedMap.get(seg.id);
        if (!existing || existing.textHash !== hash || existing.vector.length === 0) {
          toEmbed.push({ id: seg.id, text: embedInput, seg, hash });
        }
      }

      // Gera embedding da consulta + lotes ausentes (máx 24 novos por chamada)
      const batchToEmbed = toEmbed.slice(0, 24);
      const requestItems = [
        { id: '__query__', text: input.query.trim().slice(0, 1500) },
        ...batchToEmbed.map((b) => ({ id: b.id, text: b.text })),
      ];

      const embedRes = await fetchTextEmbeddings(requestItems);
      const queryVec = embedRes.embeddings.find((e) => e.id === '__query__')?.values;

      if (queryVec && queryVec.length > 0) {
        vectorAvailable = true;
        modeUsed = 'hibrido';

        const newRecords: SegmentEmbeddingRecord[] = [];
        const now = new Date().toISOString();
        for (const item of batchToEmbed) {
          const vec = embedRes.embeddings.find((e) => e.id === item.id)?.values;
          if (vec && vec.length > 0) {
            const rec: SegmentEmbeddingRecord = {
              id: item.seg.id,
              meetingId: item.seg.meetingId,
              textHash: item.hash,
              model: embedRes.model,
              vector: vec,
              updatedAt: now,
            };
            newRecords.push(rec);
            cachedMap.set(rec.id, rec);
          }
        }
        if (newRecords.length > 0) {
          await putManyRecords(STORES.SEGMENT_EMBEDDINGS, newRecords).catch(
            () => {}
          );
        }

        for (const seg of candidatePool) {
          const rec = cachedMap.get(seg.id);
          if (rec && rec.vector.length === queryVec.length) {
            const sim = cosineSimilarity(queryVec, rec.vector);
            if (sim > 0.25) {
              vectorScores.set(seg.id, sim);
            }
          }
        }
      } else {
        vectorFallbackReason = 'Resposta de embeddings vazia; usando RAG lexical.';
      }
    } catch (err) {
      vectorAvailable = false;
      modeUsed = 'lexical';
      vectorFallbackReason =
        err instanceof Error
          ? `${err.message} (fallback automático para RAG lexical)`
          : 'Busca vetorial indisponível; usando RAG lexical.';
    }
  }

  // 5. Ranqueia e seleciona apenas trechos realmente pertinentes
  const maxLex = Math.max(
    1,
    ...Array.from(lexicalScores.values()).map((v) => v.score)
  );

  const scored: RagRetrievedChunk[] = [];
  for (const seg of candidateSegments) {
    const lex = lexicalScores.get(seg.id) ?? { score: 0, matchedTerms: [] };
    const vec = vectorScores.get(seg.id);
    const hasLexMatch = lex.score > 0;
    const hasVecMatch = typeof vec === 'number' && vec >= 0.42;

    if (!hasLexMatch && !hasVecMatch) {
      continue;
    }

    const normLex = lex.score / maxLex;
    const combinedScore =
      modeUsed === 'hibrido' && typeof vec === 'number'
        ? normLex * 0.58 + vec * 0.42
        : lex.score;

    const mtg = meetingMap.get(seg.meetingId)!;
    const matchType: RagRetrievedChunk['matchType'] =
      hasLexMatch && typeof vec === 'number' && vec >= 0.35
        ? 'hibrido'
        : typeof vec === 'number' && !hasLexMatch
          ? 'vetorial'
          : 'lexical';

    scored.push({
      meetingId: mtg.id,
      meetingTitle: mtg.title,
      meetingScheduledAt: mtg.scheduledAt,
      meetingModality: mtg.modality,
      segmentId: seg.id,
      speakerName: seg.speakerName,
      timestampSeconds: seg.timestampSeconds,
      startMs: seg.startMs,
      text: seg.text.trim(),
      score: Number(combinedScore.toFixed(4)),
      lexicalScore: Number(lex.score.toFixed(4)),
      vectorScore: typeof vec === 'number' ? Number(vec.toFixed(4)) : undefined,
      matchType,
      matchedTerms: lex.matchedTerms,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (
      new Date(b.meetingScheduledAt).getTime() -
      new Date(a.meetingScheduledAt).getTime()
    );
  });

  // Limita diversidade máxima por reunião quando escopo é amplo para não monopolizar um único arquivo
  const finalChunks: RagRetrievedChunk[] = [];
  const perMeetingCount = new Map<string, number>();
  const maxPerMeeting = filters.scopedMeetingId ? topK : 4;

  for (const chunk of scored) {
    const count = perMeetingCount.get(chunk.meetingId) ?? 0;
    if (count >= maxPerMeeting) continue;
    finalChunks.push(chunk);
    perMeetingCount.set(chunk.meetingId, count + 1);
    if (finalChunks.length >= topK) break;
  }

  return {
    chunks: finalChunks,
    filteredMeetings,
    metadata: {
      modeRequested,
      modeUsed,
      vectorAvailable,
      vectorFallbackReason,
      searchedMeetingsCount: filteredMeetings.length,
      searchedSegmentsCount: candidateSegments.length,
      returnedChunksCount: finalChunks.length,
      appliedFilters: {
        scopedMeetingId: filters.scopedMeetingId ?? null,
        dateFrom: filters.dateFrom ?? null,
        dateTo: filters.dateTo ?? null,
        modality:
          filters.modality && filters.modality !== 'todas'
            ? filters.modality
            : null,
        onlyWithMinutes: Boolean(filters.onlyWithMinutes),
      },
    },
  };
}
