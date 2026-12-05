import {
  ActionItem,
  ActionPriority,
  ActionStatus,
  isValidIsoYmdDate,
  MeetingMinutes,
  normalizeSourceActionKey,
  Participant,
  TranscriptSegment,
} from '../models';
import {
  deleteRecord,
  generateId,
  getAllRecords,
  getRecordById,
  getRecordsByIndex,
  putRecord,
  STORES,
} from './db';

export interface CreateActionItemInput {
  meetingId: string;
  assigneeParticipantId?: string;
  assigneeName?: string;
  title: string;
  description?: string;
  dueDate?: string;
  dueText?: string;
  priority: ActionPriority;
  status?: ActionStatus;
  sourceActionKey?: string;
  sourceSegmentIds?: string[];
  createdBy?: 'manual' | 'ata' | 'ia_aprovada';
}

export interface UpdateActionItemInput {
  id: string;
  meetingId?: string;
  assigneeParticipantId?: string;
  assigneeName?: string;
  title?: string;
  description?: string;
  dueDate?: string;
  dueText?: string;
  priority?: ActionPriority;
  status?: ActionStatus;
}

export interface SuggestedTaskEvidence {
  segmentId: string;
  speakerName: string;
  timestampSeconds: number;
  startMs?: number;
  text: string;
}

export interface SuggestedActionTask {
  meetingId: string;
  meetingTitle: string;
  meetingScheduledAt: string;
  minutesId: string;
  taskId: string;
  title: string;
  assignee: string | null;
  dueDateIso: string | null;
  dueText: string | null;
  priority: ActionPriority;
  sourceSegmentIds: string[];
  evidences: SuggestedTaskEvidence[];
  participants: Participant[];
}

export async function listActionItems(): Promise<ActionItem[]> {
  const items = await getAllRecords(STORES.ACTION_ITEMS);
  return items.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export async function findActionItemBySourceKey(
  meetingId: string,
  sourceActionKey: string
): Promise<ActionItem | null> {
  const normalizedKey = normalizeSourceActionKey(sourceActionKey);
  const existing = await getRecordsByIndex(
    STORES.ACTION_ITEMS,
    'byMeetingId',
    meetingId
  );
  return (
    existing.find(
      (item) =>
        item.sourceActionKey &&
        normalizeSourceActionKey(item.sourceActionKey) === normalizedKey
    ) ?? null
  );
}

export async function createActionItem(
  input: CreateActionItemInput
): Promise<ActionItem> {
  if (!input.meetingId.trim()) {
    throw new Error('Selecione uma reunião vinculada para a tarefa.');
  }
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Informe o título da tarefa.');
  }

  let validatedDueDate: string | undefined;
  if (input.dueDate && input.dueDate.trim()) {
    if (!isValidIsoYmdDate(input.dueDate.trim())) {
      throw new Error('Prazo inválido. Use o formato YYYY-MM-DD ou deixe em aberto.');
    }
    validatedDueDate = input.dueDate.trim();
  }

  const now = new Date().toISOString();
  const item: ActionItem = {
    id: generateId('act'),
    meetingId: input.meetingId,
    assigneeParticipantId: input.assigneeParticipantId || undefined,
    assigneeName: input.assigneeName?.trim() || 'A definir',
    title: cleanTitle,
    description: input.description?.trim() || undefined,
    dueDate: validatedDueDate,
    dueText: input.dueText?.trim() || undefined,
    priority: input.priority,
    status: input.status ?? ActionStatus.PENDENTE,
    sourceActionKey: input.sourceActionKey
      ? normalizeSourceActionKey(input.sourceActionKey)
      : undefined,
    sourceSegmentIds:
      input.sourceSegmentIds && input.sourceSegmentIds.length > 0
        ? Array.from(new Set(input.sourceSegmentIds))
        : undefined,
    createdBy: input.createdBy ?? 'manual',
    createdAt: now,
    updatedAt: now,
  };
  return putRecord(STORES.ACTION_ITEMS, item);
}

/**
 * Cria um item de ação garantindo idempotência por (meetingId, sourceActionKey).
 * Evita duplicações ao confirmar tarefas sugeridas da ata ou propostas da IA.
 */
export async function createActionItemIdempotent(
  input: CreateActionItemInput & { sourceActionKey: string }
): Promise<{
  item: ActionItem;
  created: boolean;
  deduplicated: boolean;
}> {
  if (!input.meetingId.trim()) {
    throw new Error('Selecione uma reunião vinculada para confirmar a tarefa.');
  }

  const normalizedKey = normalizeSourceActionKey(input.sourceActionKey);
  const existing = await findActionItemBySourceKey(
    input.meetingId,
    normalizedKey
  );
  if (existing) {
    return {
      item: existing,
      created: false,
      deduplicated: true,
    };
  }

  const createdItem = await createActionItem({
    ...input,
    sourceActionKey: normalizedKey,
  });

  return {
    item: createdItem,
    created: true,
    deduplicated: false,
  };
}

export async function updateActionItem(
  input: UpdateActionItemInput
): Promise<ActionItem> {
  const existing = await getRecordById(STORES.ACTION_ITEMS, input.id);
  if (!existing) {
    throw new Error('Item de ação não encontrado.');
  }

  let nextDueDate = existing.dueDate;
  if (input.dueDate !== undefined) {
    const trimmed = input.dueDate.trim();
    if (!trimmed) {
      nextDueDate = undefined;
    } else {
      if (!isValidIsoYmdDate(trimmed)) {
        throw new Error('Prazo inválido. Use o formato YYYY-MM-DD.');
      }
      nextDueDate = trimmed;
    }
  }

  const updated: ActionItem = {
    ...existing,
    meetingId: input.meetingId ?? existing.meetingId,
    assigneeParticipantId:
      input.assigneeParticipantId !== undefined
        ? input.assigneeParticipantId || undefined
        : existing.assigneeParticipantId,
    assigneeName:
      input.assigneeName !== undefined
        ? input.assigneeName.trim() || 'A definir'
        : existing.assigneeName,
    title:
      input.title !== undefined
        ? input.title.trim() || existing.title
        : existing.title,
    description:
      input.description !== undefined
        ? input.description.trim() || undefined
        : existing.description,
    dueDate: nextDueDate,
    dueText:
      input.dueText !== undefined
        ? input.dueText.trim() || undefined
        : existing.dueText,
    priority: input.priority ?? existing.priority,
    status: input.status ?? existing.status,
    updatedAt: new Date().toISOString(),
  };

  return putRecord(STORES.ACTION_ITEMS, updated);
}

export async function deleteActionItem(id: string): Promise<void> {
  const existing = await getRecordById(STORES.ACTION_ITEMS, id);
  await deleteRecord(STORES.ACTION_ITEMS, id);

  if (existing) {
    const minutesList = await getRecordsByIndex(
      STORES.MEETING_MINUTES,
      'byMeetingId',
      existing.meetingId
    );
    const now = new Date().toISOString();
    for (const min of minutesList) {
      if (!min.tasks?.some((t) => t.linkedActionItemId === id)) continue;
      await putRecord(STORES.MEETING_MINUTES, {
        ...min,
        tasks: min.tasks.map((t) =>
          t.linkedActionItemId === id ? { ...t, linkedActionItemId: null } : t
        ),
        updatedAt: now,
      });
    }
  }
}

/**
 * Agrega tarefas sugeridas de todas as atas que ainda não foram efetivadas
 * no Plano de Ação, hidratando os trechos literais da transcrição como evidências.
 */
export async function listSuggestedTasksFromMinutes(): Promise<
  SuggestedActionTask[]
> {
  const [minutesList, meetings, participants, segments, actionItems] =
    await Promise.all([
      getAllRecords(STORES.MEETING_MINUTES),
      getAllRecords(STORES.MEETINGS),
      getAllRecords(STORES.PARTICIPANTS),
      getAllRecords(STORES.TRANSCRIPT_SEGMENTS),
      getAllRecords(STORES.ACTION_ITEMS),
    ]);

  const meetingMap = new Map(meetings.map((m) => [m.id, m]));
  const participantsByMeeting = new Map<string, Participant[]>();
  for (const p of participants) {
    const list = participantsByMeeting.get(p.meetingId) ?? [];
    list.push(p);
    participantsByMeeting.set(p.meetingId, list);
  }

  const segmentMap = new Map<string, TranscriptSegment>();
  for (const seg of segments) {
    segmentMap.set(seg.id, seg);
  }

  const existingKeys = new Set<string>();
  const existingIds = new Set<string>();
  for (const act of actionItems) {
    existingIds.add(act.id);
    if (act.sourceActionKey) {
      existingKeys.add(
        `${act.meetingId}::${normalizeSourceActionKey(act.sourceActionKey)}`
      );
    }
  }

  const suggestions: SuggestedActionTask[] = [];

  for (const min of minutesList) {
    const meeting = meetingMap.get(min.meetingId);
    if (!meeting) continue;
    const tasks = min.tasks ?? [];
    for (const t of tasks) {
      if (t.linkedActionItemId && existingIds.has(t.linkedActionItemId)) {
        continue;
      }
      const key = `${min.meetingId}::${normalizeSourceActionKey(t.id)}`;
      if (existingKeys.has(key)) {
        continue;
      }

      const evidences: SuggestedTaskEvidence[] = [];
      for (const segId of t.sourceSegmentIds ?? []) {
        const seg = segmentMap.get(segId);
        if (seg) {
          evidences.push({
            segmentId: seg.id,
            speakerName: seg.speakerName,
            timestampSeconds: seg.timestampSeconds,
            startMs: seg.startMs,
            text: seg.text,
          });
        }
      }

      const priority =
        t.priority === 'alta'
          ? ActionPriority.ALTA
          : t.priority === 'baixa'
            ? ActionPriority.BAIXA
            : ActionPriority.MEDIA;

      suggestions.push({
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        meetingScheduledAt: meeting.scheduledAt,
        minutesId: min.id,
        taskId: t.id,
        title: t.title,
        assignee: t.assignee ?? null,
        dueDateIso: t.dueDateIso ?? null,
        dueText: t.dueText ?? null,
        priority,
        sourceSegmentIds: t.sourceSegmentIds ?? [],
        evidences,
        participants: participantsByMeeting.get(meeting.id) ?? [],
      });
    }
  }

  return suggestions.sort(
    (a, b) =>
      new Date(b.meetingScheduledAt).getTime() -
      new Date(a.meetingScheduledAt).getTime()
  );
}

export interface ConfirmSuggestedTaskSelection {
  meetingId: string;
  minutesId: string;
  taskId: string;
  title: string;
  assigneeName?: string;
  assigneeParticipantId?: string;
  dueDate?: string;
  dueText?: string;
  priority: ActionPriority;
  status?: ActionStatus;
  description?: string;
  sourceSegmentIds?: string[];
}

export async function confirmSuggestedTasksBatch(
  selections: ConfirmSuggestedTaskSelection[]
): Promise<{
  createdCount: number;
  deduplicatedCount: number;
  items: ActionItem[];
}> {
  if (selections.length === 0) {
    return { createdCount: 0, deduplicatedCount: 0, items: [] };
  }

  const createdItems: ActionItem[] = [];
  let createdCount = 0;
  let deduplicatedCount = 0;
  const linkedByMinutes = new Map<string, Map<string, string>>();

  for (const sel of selections) {
    const res = await createActionItemIdempotent({
      meetingId: sel.meetingId,
      assigneeParticipantId: sel.assigneeParticipantId,
      assigneeName: sel.assigneeName,
      title: sel.title,
      description: sel.description,
      dueDate: sel.dueDate,
      dueText: sel.dueText,
      priority: sel.priority,
      status: sel.status ?? ActionStatus.PENDENTE,
      sourceActionKey: sel.taskId,
      sourceSegmentIds: sel.sourceSegmentIds,
      createdBy: 'ata',
    });

    createdItems.push(res.item);
    if (res.created) createdCount += 1;
    if (res.deduplicated) deduplicatedCount += 1;

    const mapForMin =
      linkedByMinutes.get(sel.minutesId) ?? new Map<string, string>();
    mapForMin.set(sel.taskId, res.item.id);
    linkedByMinutes.set(sel.minutesId, mapForMin);
  }

  // Atualiza os vínculos nas atas correspondentes
  const now = new Date().toISOString();
  for (const [minutesId, taskLinks] of linkedByMinutes.entries()) {
    const min: MeetingMinutes | null = await getRecordById(
      STORES.MEETING_MINUTES,
      minutesId
    );
    if (!min || !min.tasks) continue;
    const updatedTasks = min.tasks.map((t) => {
      const linkedId = taskLinks.get(t.id);
      return linkedId ? { ...t, linkedActionItemId: linkedId } : t;
    });
    await putRecord(STORES.MEETING_MINUTES, {
      ...min,
      tasks: updatedTasks,
      updatedAt: now,
    });
  }

  return {
    createdCount,
    deduplicatedCount,
    items: createdItems,
  };
}
