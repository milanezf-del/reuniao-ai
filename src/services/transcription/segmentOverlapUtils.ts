/**
 * Utilitários compartilhados (navegador e Node) para:
 * - Geração de arquivos WAV PCM 16-bit mono válidos e independentes (cabeçalho RIFF completo)
 * - Contexto incremental (prompt) entre segmentos sequenciais do Groq Whisper
 * - Deduplicação de fronteira por sobreposição temporal e prefixo/sufixo de palavras
 * - Cálculo de métricas objetivas para comparativo de provedores no mesmo áudio
 */

export function buildPcm16MonoWavBytes(
  samples: Int16Array,
  sampleRate = 16000
): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataByteLength = samples.length * 2;
  const totalByteLength = 44 + dataByteLength;

  const buffer = new ArrayBuffer(totalByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // PCM audio format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const outBytes = new Uint8Array(buffer);
  const pcmBytes = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength
  );
  outBytes.set(pcmBytes, 44);
  return outBytes;
}

export function buildGroqContextPrompt(
  committedText: string,
  maxChars = 200
): string {
  const clean = committedText.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(clean.length - maxChars);
  const firstSpace = sliced.indexOf(' ');
  return firstSpace > 0 ? sliced.slice(firstSpace + 1).trim() : sliced.trim();
}

function normalizeToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

const WHISPER_SILENCE_ARTIFACTS = new Set([
  'obrigado',
  'obrigada',
  'obrigado por assistir',
  'legendas pela comunidade amara org',
  'legendas por amara org',
  'tchau',
  'amem',
]);

export function isLikelySilenceArtifact(text: string, rms: number): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (rms < 0.008) {
    const norm = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!norm || WHISPER_SILENCE_ARTIFACTS.has(norm)) {
      return true;
    }
  }
  return false;
}

export interface IncomingGroqSubSegment {
  text: string;
  startSec?: number;
  endSec?: number;
}

export function deduplicateOverlappingTranscript(params: {
  previousText: string;
  incomingText: string;
  incomingSubSegments?: IncomingGroqSubSegment[];
  overlapSec: number;
}): {
  text: string;
  effectiveStartOffsetSec: number;
  deduplicatedWords: number;
} {
  const { previousText, incomingText, incomingSubSegments, overlapSec } = params;

  let candidateText = incomingText.replace(/\s+/g, ' ').trim();
  let effectiveStartOffsetSec = overlapSec > 0 ? overlapSec : 0;

  // 1. Quando o servidor retorna sub-segmentos com timestamps internos do chunk WAV,
  // descartar sub-segmentos cujo término esteja inteiramente dentro da janela de sobreposição anterior.
  if (
    overlapSec > 0.2 &&
    Array.isArray(incomingSubSegments) &&
    incomingSubSegments.length > 0
  ) {
    const filtered = incomingSubSegments.filter((seg) => {
      if (typeof seg.endSec === 'number') {
        return seg.endSec > overlapSec - 0.15;
      }
      if (typeof seg.startSec === 'number') {
        return seg.startSec >= overlapSec - 0.35;
      }
      return true;
    });
    if (filtered.length === 0) {
      return { text: '', effectiveStartOffsetSec: overlapSec, deduplicatedWords: 0 };
    }
    candidateText = filtered
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (typeof filtered[0]?.startSec === 'number') {
      effectiveStartOffsetSec = filtered[0].startSec;
    }
  }

  if (!candidateText) {
    return { text: '', effectiveStartOffsetSec, deduplicatedWords: 0 };
  }

  const prevClean = previousText.replace(/\s+/g, ' ').trim();
  if (!prevClean) {
    return { text: candidateText, effectiveStartOffsetSec, deduplicatedWords: 0 };
  }

  // 2. Deduplicação por maior prefixo/sufixo de palavras (2..14 palavras; 1 palavra apenas se >= 5 chars)
  const prevWords = prevClean.split(' ');
  const nextWords = candidateText.split(' ');
  const maxOverlap = Math.min(14, prevWords.length, nextWords.length);

  let matchedWords = 0;
  for (let len = maxOverlap; len >= 1; len -= 1) {
    const tail = prevWords.slice(prevWords.length - len).map(normalizeToken);
    const head = nextWords.slice(0, len).map(normalizeToken);

    if (len === 1 && head[0].length < 5) {
      continue;
    }

    let equal = tail.every((t, idx) => t.length > 0 && t === head[idx]);
    if (equal) {
      matchedWords = len;
      break;
    }
  }

  const remaining = nextWords.slice(matchedWords).join(' ').trim();
  return {
    text: remaining,
    effectiveStartOffsetSec,
    deduplicatedWords: matchedWords,
  };
}

function tokenizeWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function levenshteinWords(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export function computeWordErrorMetrics(
  referenceText: string,
  hypothesisText: string
): {
  werPercent: number | null;
  namesErrors: number;
  numbersErrors: number;
  technicalTermsErrors: number;
} {
  const refClean = referenceText.trim();
  if (!refClean) {
    return {
      werPercent: null,
      namesErrors: 0,
      numbersErrors: 0,
      technicalTermsErrors: 0,
    };
  }

  const refWords = tokenizeWords(refClean);
  const hypWords = tokenizeWords(hypothesisText);
  const dist = levenshteinWords(refWords, hypWords);
  const werPercent =
    refWords.length > 0
      ? Number(Math.min(100, (dist / refWords.length) * 100).toFixed(1))
      : 0;

  const hypNormalized = ` ${tokenizeWords(hypothesisText).join(' ')} `;

  // Números e valores (ex.: 48750, 14, 99,95, 2026)
  const refNumbers = Array.from(
    new Set(refClean.match(/\d+(?:[.,:/-]\d+)*/g) ?? [])
  );
  const numbersErrors = refNumbers.filter((num) => {
    const digits = num.replace(/[^\d]/g, '');
    const spacedNum = tokenizeWords(num).join(' ');
    return (
      !hypothesisText.includes(num) &&
      !hypNormalized.includes(` ${spacedNum} `) &&
      (digits.length < 2 || !hypothesisText.replace(/[^\d]/g, '').includes(digits))
    );
  }).length;

  // Termos técnicos / siglas / alfanuméricos (ex.: Kubernetes, gRPC, WebSocket, ISO-27001, SLA, API)
  const techMatches =
    refClean.match(
      /\b(?:[A-Z]{2,}[A-Za-z0-9-]*|[a-z]+[A-Z][A-Za-z0-9]*|[A-Za-z]+-\d+)\b/g
    ) ?? [];
  const refTech = Array.from(new Set(techMatches));
  const technicalTermsErrors = refTech.filter((term) => {
    const norm = tokenizeWords(term).join(' ');
    return norm.length > 1 && !hypNormalized.includes(` ${norm} `);
  }).length;

  // Nomes próprios capitalizados no meio da frase ou após preposição (exclui siglas puras já contadas)
  const rawWords = refClean.split(/\s+/);
  const candidateNames = new Set<string>();
  for (let i = 1; i < rawWords.length; i += 1) {
    const w = rawWords[i].replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
    const prev = rawWords[i - 1];
    if (
      /^[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇ][a-záàâãéèêíïóôõöúç]{2,}$/.test(w) &&
      !/[.!?]$/.test(prev)
    ) {
      candidateNames.add(w);
    }
  }
  const namesErrors = Array.from(candidateNames).filter((name) => {
    const norm = normalizeToken(name);
    return norm.length > 2 && !hypNormalized.includes(` ${norm} `);
  }).length;

  return {
    werPercent,
    namesErrors,
    numbersErrors,
    technicalTermsErrors,
  };
}
