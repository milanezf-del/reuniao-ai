export type MinutesApprovalStatus = 'minuta' | 'aprovada';

export type GapConflictKind = 'lacuna' | 'conflito' | 'informacao_ausente';

export interface MinutesParticipantEntry {
  name: string;
  role: string | null;
  confirmed: boolean;
}

export interface MinutesTopicDiscussion {
  id: string;
  topic: string;
  summary: string;
  sourceSegmentIds: string[];
}

export interface MinutesProposalItem {
  id: string;
  description: string;
  proposedBy: string | null;
  statusNote: string | null;
  sourceSegmentIds: string[];
}

export interface MinutesDecisionItem {
  id: string;
  description: string;
  owner: string | null;
  sourceSegmentIds: string[];
}

export interface MinutesFollowUpItem {
  id: string;
  description: string;
  owner: string | null;
  dueText: string | null;
  dueDateIso: string | null;
  sourceSegmentIds: string[];
}

export interface MinutesTaskDraftItem {
  id: string;
  title: string;
  assignee: string | null;
  dueText: string | null;
  dueDateIso: string | null;
  priority: 'baixa' | 'media' | 'alta' | null;
  sourceSegmentIds: string[];
  linkedActionItemId?: string | null;
}

export interface MinutesPendingItem {
  id: string;
  description: string;
  owner: string | null;
  dueText: string | null;
  dueDateIso: string | null;
  sourceSegmentIds: string[];
}

export interface MinutesGapConflictItem {
  id: string;
  kind: GapConflictKind;
  description: string;
  sourceSegmentIds: string[];
}

export interface StructuredMinutesOutput {
  title: string;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  modality: string;
  confirmedParticipants: MinutesParticipantEntry[];
  objective: string | null;
  agenda: string[];
  summary: string;
  discussionsByTopic: MinutesTopicDiscussion[];
  proposals: MinutesProposalItem[];
  decisions: MinutesDecisionItem[];
  followUps: MinutesFollowUpItem[];
  tasks: MinutesTaskDraftItem[];
  pendingItems: MinutesPendingItem[];
  gapsAndConflicts: MinutesGapConflictItem[];
}

export interface ChunkExtractionResult {
  partIndex: number;
  chunkSummary: string;
  discussionsByTopic: Array<{
    topic: string;
    summary: string;
    sourceSegmentIds: string[];
  }>;
  proposals: Array<{
    description: string;
    proposedBy: string | null;
    statusNote: string | null;
    sourceSegmentIds: string[];
  }>;
  decisions: Array<{
    description: string;
    owner: string | null;
    sourceSegmentIds: string[];
  }>;
  followUps: Array<{
    description: string;
    owner: string | null;
    dueText: string | null;
    dueDateIso: string | null;
    sourceSegmentIds: string[];
  }>;
  tasks: Array<{
    title: string;
    assignee: string | null;
    dueText: string | null;
    dueDateIso: string | null;
    priority: 'baixa' | 'media' | 'alta' | null;
    sourceSegmentIds: string[];
  }>;
  pendingItems: Array<{
    description: string;
    owner: string | null;
    dueText: string | null;
    dueDateIso: string | null;
    sourceSegmentIds: string[];
  }>;
  gapsAndConflicts: Array<{
    kind: GapConflictKind;
    description: string;
    sourceSegmentIds: string[];
  }>;
}

export interface MinutesGenerationMetadataFallback {
  title: string;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  modality: string;
  confirmedParticipants: MinutesParticipantEntry[];
  objective: string | null;
  agenda: string[];
}

export class MinutesSchemaValidationError extends Error {
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'MinutesSchemaValidationError';
    this.details = details;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  return trimmed;
}

export function isValidIsoDateYmd(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() + 1 === month &&
    dt.getUTCDate() === day
  );
}

function normalizeIsoDateOrNull(value: unknown): string | null {
  const str = cleanNullableString(value);
  if (!str) return null;
  return isValidIsoDateYmd(str) ? str : null;
}

function normalizeSourceIds(
  value: unknown,
  validSegmentIds?: Set<string>
): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (validSegmentIds && !validSegmentIds.has(trimmed)) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function normalizePriority(
  value: unknown
): 'baixa' | 'media' | 'alta' | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  if (lower === 'baixa' || lower === 'media' || lower === 'alta') {
    return lower;
  }
  return null;
}

function normalizeGapKind(value: unknown): GapConflictKind {
  if (typeof value !== 'string') return 'lacuna';
  const lower = value.trim().toLowerCase();
  if (lower === 'conflito') return 'conflito';
  if (lower === 'informacao_ausente') return 'informacao_ausente';
  return 'lacuna';
}

function stableItemId(prefix: string, index: number): string {
  return `${prefix}_${index + 1}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Valida em tempo de execução a saída estruturada gerada pelo modelo Gemini.
 * Rejeita payloads malformados e garante tipagem, nulabilidade e IDs de origem válidos.
 */
export function validateStructuredMinutesOutput(
  raw: unknown,
  options: {
    validSegmentIds: Set<string>;
    fallback: MinutesGenerationMetadataFallback;
  }
): StructuredMinutesOutput {
  if (!isPlainObject(raw)) {
    throw new MinutesSchemaValidationError(
      'A resposta estruturada da ata não retornou um objeto JSON válido.'
    );
  }

  const errors: string[] = [];

  if (typeof raw.summary !== 'string') {
    errors.push('Campo obrigatório "summary" ausente ou inválido.');
  }

  const arrayFields = [
    'discussionsByTopic',
    'proposals',
    'decisions',
    'followUps',
    'tasks',
    'pendingItems',
    'gapsAndConflicts',
  ] as const;

  for (const field of arrayFields) {
    if (!Array.isArray(raw[field])) {
      errors.push(`Campo obrigatório "${field}" deve ser um array JSON.`);
    }
  }

  if (errors.length > 0) {
    throw new MinutesSchemaValidationError(
      'A ata gerada falhou na validação do JSON Schema.',
      errors
    );
  }

  const rawTopics = raw.discussionsByTopic as unknown[];
  const discussionsByTopic: MinutesTopicDiscussion[] = [];
  rawTopics.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`discussionsByTopic[${idx}] inválido.`);
      return;
    }
    const topic = cleanNullableString(item.topic);
    const summary = cleanNullableString(item.summary);
    if (!topic || !summary) {
      errors.push(`discussionsByTopic[${idx}] sem "topic" ou "summary".`);
      return;
    }
    discussionsByTopic.push({
      id: stableItemId('top', idx),
      topic,
      summary,
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  const rawProposals = raw.proposals as unknown[];
  const proposals: MinutesProposalItem[] = [];
  rawProposals.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`proposals[${idx}] inválido.`);
      return;
    }
    const description = cleanNullableString(item.description);
    if (!description) {
      errors.push(`proposals[${idx}] sem "description".`);
      return;
    }
    proposals.push({
      id: stableItemId('prop', idx),
      description,
      proposedBy: cleanNullableString(item.proposedBy),
      statusNote: cleanNullableString(item.statusNote),
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  const rawDecisions = raw.decisions as unknown[];
  const decisions: MinutesDecisionItem[] = [];
  rawDecisions.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`decisions[${idx}] inválido.`);
      return;
    }
    const description = cleanNullableString(item.description);
    if (!description) {
      errors.push(`decisions[${idx}] sem "description".`);
      return;
    }
    decisions.push({
      id: stableItemId('dec', idx),
      description,
      owner: cleanNullableString(item.owner),
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  const rawFollowUps = raw.followUps as unknown[];
  const followUps: MinutesFollowUpItem[] = [];
  rawFollowUps.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`followUps[${idx}] inválido.`);
      return;
    }
    const description = cleanNullableString(item.description);
    if (!description) {
      errors.push(`followUps[${idx}] sem "description".`);
      return;
    }
    followUps.push({
      id: stableItemId('fup', idx),
      description,
      owner: cleanNullableString(item.owner),
      dueText: cleanNullableString(item.dueText),
      dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  const rawTasks = raw.tasks as unknown[];
  const tasks: MinutesTaskDraftItem[] = [];
  rawTasks.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`tasks[${idx}] inválido.`);
      return;
    }
    const title = cleanNullableString(item.title);
    if (!title) {
      errors.push(`tasks[${idx}] sem "title".`);
      return;
    }
    tasks.push({
      id: stableItemId('tsk', idx),
      title,
      assignee: cleanNullableString(item.assignee),
      dueText: cleanNullableString(item.dueText),
      dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
      priority: normalizePriority(item.priority),
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
      linkedActionItemId: null,
    });
  });

  const rawPending = raw.pendingItems as unknown[];
  const pendingItems: MinutesPendingItem[] = [];
  rawPending.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`pendingItems[${idx}] inválido.`);
      return;
    }
    const description = cleanNullableString(item.description);
    if (!description) {
      errors.push(`pendingItems[${idx}] sem "description".`);
      return;
    }
    pendingItems.push({
      id: stableItemId('pnd', idx),
      description,
      owner: cleanNullableString(item.owner),
      dueText: cleanNullableString(item.dueText),
      dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  const rawGaps = raw.gapsAndConflicts as unknown[];
  const gapsAndConflicts: MinutesGapConflictItem[] = [];
  rawGaps.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      errors.push(`gapsAndConflicts[${idx}] inválido.`);
      return;
    }
    const description = cleanNullableString(item.description);
    if (!description) {
      errors.push(`gapsAndConflicts[${idx}] sem "description".`);
      return;
    }
    gapsAndConflicts.push({
      id: stableItemId('gap', idx),
      kind: normalizeGapKind(item.kind),
      description,
      sourceSegmentIds: normalizeSourceIds(
        item.sourceSegmentIds,
        options.validSegmentIds
      ),
    });
  });

  if (errors.length > 0) {
    throw new MinutesSchemaValidationError(
      'Elementos internos da ata falharam na validação do JSON Schema.',
      errors
    );
  }

  // Metadados factuais são ancorados nos registros reais para evitar invenção pelo modelo
  const confirmedParticipants: MinutesParticipantEntry[] =
    options.fallback.confirmedParticipants.length > 0
      ? options.fallback.confirmedParticipants
      : Array.isArray(raw.confirmedParticipants)
        ? raw.confirmedParticipants
            .filter(isPlainObject)
            .map((p) => ({
              name: cleanNullableString(p.name) ?? '',
              role: cleanNullableString(p.role),
              confirmed: Boolean(p.confirmed),
            }))
            .filter((p) => p.name.length > 0)
        : [];

  const agenda =
    options.fallback.agenda.length > 0
      ? options.fallback.agenda
      : Array.isArray(raw.agenda)
        ? raw.agenda
            .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
            .map((a) => a.trim())
        : [];

  return {
    title: options.fallback.title,
    date: options.fallback.date,
    startTime: options.fallback.startTime,
    endTime: options.fallback.endTime,
    modality: options.fallback.modality,
    confirmedParticipants,
    objective: options.fallback.objective,
    agenda,
    summary: String(raw.summary).trim(),
    discussionsByTopic,
    proposals,
    decisions,
    followUps,
    tasks,
    pendingItems,
    gapsAndConflicts,
  };
}

export function validateChunkExtractionOutput(
  raw: unknown,
  partIndex: number,
  validSegmentIds: Set<string>
): ChunkExtractionResult {
  if (!isPlainObject(raw)) {
    throw new MinutesSchemaValidationError(
      `Parte ${partIndex + 1}: retorno não é um objeto JSON válido.`
    );
  }

  const chunkSummary =
    typeof raw.chunkSummary === 'string' ? raw.chunkSummary.trim() : '';

  const normalizeTopicList = Array.isArray(raw.discussionsByTopic)
    ? raw.discussionsByTopic
        .filter(isPlainObject)
        .map((item) => ({
          topic: cleanNullableString(item.topic) ?? '',
          summary: cleanNullableString(item.summary) ?? '',
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.topic && item.summary)
    : [];

  const normalizeProposalList = Array.isArray(raw.proposals)
    ? raw.proposals
        .filter(isPlainObject)
        .map((item) => ({
          description: cleanNullableString(item.description) ?? '',
          proposedBy: cleanNullableString(item.proposedBy),
          statusNote: cleanNullableString(item.statusNote),
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.description)
    : [];

  const normalizeDecisionList = Array.isArray(raw.decisions)
    ? raw.decisions
        .filter(isPlainObject)
        .map((item) => ({
          description: cleanNullableString(item.description) ?? '',
          owner: cleanNullableString(item.owner),
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.description)
    : [];

  const normalizeFollowUps = Array.isArray(raw.followUps)
    ? raw.followUps
        .filter(isPlainObject)
        .map((item) => ({
          description: cleanNullableString(item.description) ?? '',
          owner: cleanNullableString(item.owner),
          dueText: cleanNullableString(item.dueText),
          dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.description)
    : [];

  const normalizeTasks = Array.isArray(raw.tasks)
    ? raw.tasks
        .filter(isPlainObject)
        .map((item) => ({
          title: cleanNullableString(item.title) ?? '',
          assignee: cleanNullableString(item.assignee),
          dueText: cleanNullableString(item.dueText),
          dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
          priority: normalizePriority(item.priority),
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.title)
    : [];

  const normalizePending = Array.isArray(raw.pendingItems)
    ? raw.pendingItems
        .filter(isPlainObject)
        .map((item) => ({
          description: cleanNullableString(item.description) ?? '',
          owner: cleanNullableString(item.owner),
          dueText: cleanNullableString(item.dueText),
          dueDateIso: normalizeIsoDateOrNull(item.dueDateIso),
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.description)
    : [];

  const normalizeGaps = Array.isArray(raw.gapsAndConflicts)
    ? raw.gapsAndConflicts
        .filter(isPlainObject)
        .map((item) => ({
          kind: normalizeGapKind(item.kind),
          description: cleanNullableString(item.description) ?? '',
          sourceSegmentIds: normalizeSourceIds(
            item.sourceSegmentIds,
            validSegmentIds
          ),
        }))
        .filter((item) => item.description)
    : [];

  return {
    partIndex,
    chunkSummary,
    discussionsByTopic: normalizeTopicList,
    proposals: normalizeProposalList,
    decisions: normalizeDecisionList,
    followUps: normalizeFollowUps,
    tasks: normalizeTasks,
    pendingItems: normalizePending,
    gapsAndConflicts: normalizeGaps,
  };
}
