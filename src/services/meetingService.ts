import {
  ActionItem,
  ActionPriority,
  ActionStatus,
  AnyProviderId,
  CalendarEvent,
  CalendarEventStatus,
  CalendarModality,
  DashboardMetrics,
  normalizeSourceActionKey,
  Meeting,
  MeetingBundle,
  MeetingMinutes,
  MeetingModality,
  MeetingStatus,
  MinutesDecisionItem,
  MinutesFollowUpItem,
  MinutesGapConflictItem,
  MinutesParticipantEntry,
  MinutesPendingItem,
  MinutesProposalItem,
  MinutesTaskDraftItem,
  MinutesTopicDiscussion,
  Participant,
  RecordingFile,
  RecordingStatus,
  RetainedAudioBlob,
  TranscriptSegment,
  TranscriptSource,
} from '../models';
import {
  deleteByMeetingId,
  deleteRecord,
  generateId,
  getAllRecords,
  getRecordById,
  getRecordsByIndex,
  putManyRecords,
  putRecord,
  STORES,
} from './db';

export interface ParticipantDraft {
  id?: string;
  name: string;
  email?: string;
  role?: string;
  department?: string;
}

export interface RecordingMetadataDraft {
  id?: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number;
  orderIndex?: number;
  codecInfo?: string;
  hasRetainedBlob?: boolean;
  errorMessage?: string;
  status?: RecordingStatus;
  notes?: string;
}

export interface CreateMeetingInput {
  title: string;
  objective: string;
  agenda: string[];
  modality: MeetingModality;
  scheduledAt: string;
  locationOrLink?: string;
  participants: ParticipantDraft[];
  recordingFiles?: RecordingMetadataDraft[];
  status?: MeetingStatus;
  importStatus?: 'pendente' | 'parcial' | 'completa';
  startedAt?: string;
  endedAt?: string;
  durationSeconds?: number;
  autoCreateCalendarEvent?: boolean;
}

export interface UpdateMeetingInput {
  id: string;
  title?: string;
  objective?: string;
  agenda?: string[];
  modality?: MeetingModality;
  scheduledAt?: string;
  startedAt?: string;
  endedAt?: string;
  durationSeconds?: number;
  status?: MeetingStatus;
  importStatus?: 'pendente' | 'parcial' | 'completa';
  locationOrLink?: string;
}

export async function listMeetings(): Promise<Meeting[]> {
  const meetings = await getAllRecords(STORES.MEETINGS);
  return meetings.sort(
    (a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()
  );
}

export async function listAllParticipants(): Promise<Participant[]> {
  return getAllRecords(STORES.PARTICIPANTS);
}

export async function listAllTranscriptSegments(): Promise<TranscriptSegment[]> {
  return getAllRecords(STORES.TRANSCRIPT_SEGMENTS);
}

export async function listAllMeetingMinutes(): Promise<MeetingMinutes[]> {
  return getAllRecords(STORES.MEETING_MINUTES);
}

export async function getMeetingBundle(meetingId: string): Promise<MeetingBundle | null> {
  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (!meeting) return null;

  const [participants, recordingFiles, transcriptSegments, minutesList, actionItems] =
    await Promise.all([
      getRecordsByIndex(STORES.PARTICIPANTS, 'byMeetingId', meetingId),
      getRecordsByIndex(STORES.RECORDING_FILES, 'byMeetingId', meetingId),
      getRecordsByIndex(STORES.TRANSCRIPT_SEGMENTS, 'byMeetingId', meetingId),
      getRecordsByIndex(STORES.MEETING_MINUTES, 'byMeetingId', meetingId),
      getRecordsByIndex(STORES.ACTION_ITEMS, 'byMeetingId', meetingId),
    ]);

  const sortedRecordings = [...recordingFiles].sort(
    (a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
  );

  const sortedSegments = [...transcriptSegments].sort((a, b) => {
    const aMs = a.startMs ?? a.timestampSeconds * 1000;
    const bMs = b.startMs ?? b.timestampSeconds * 1000;
    if (aMs !== bMs) return aMs - bMs;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });

  return {
    meeting,
    participants,
    recordingFiles: sortedRecordings,
    transcriptSegments: sortedSegments,
    minutes: minutesList[0] ?? null,
    actionItems: actionItems.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    ),
  };
}

export async function createMeeting(input: CreateMeetingInput): Promise<MeetingBundle> {
  const now = new Date().toISOString();
  const meetingId = generateId('mtg');

  const participants: Participant[] = input.participants
    .filter((p) => p.name.trim().length > 0)
    .map((p) => ({
      id: p.id ?? generateId('prt'),
      meetingId,
      name: p.name.trim(),
      email: p.email?.trim() || undefined,
      role: p.role?.trim() || undefined,
      department: p.department?.trim() || undefined,
      createdAt: now,
    }));

  const recordingFiles: RecordingFile[] = (input.recordingFiles ?? []).map((r, idx) => ({
    id: r.id ?? generateId('rec'),
    meetingId,
    fileName: r.fileName,
    mimeType: r.mimeType || 'application/octet-stream',
    sizeBytes: r.sizeBytes,
    durationSeconds: r.durationSeconds,
    orderIndex: r.orderIndex ?? idx,
    codecInfo: r.codecInfo,
    hasRetainedBlob: r.hasRetainedBlob ?? false,
    errorMessage: r.errorMessage,
    status: r.status ?? RecordingStatus.AGUARDANDO_TRANSCRICAO,
    notes: r.notes?.trim() || undefined,
    uploadedAt: now,
  }));

  const meeting: Meeting = {
    id: meetingId,
    title: input.title.trim(),
    objective: input.objective.trim(),
    agenda: input.agenda.map((item) => item.trim()).filter(Boolean),
    modality: input.modality,
    scheduledAt: input.scheduledAt,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    durationSeconds: input.durationSeconds ?? 0,
    status: input.status ?? MeetingStatus.AGENDADA,
    importStatus: input.importStatus,
    locationOrLink: input.locationOrLink?.trim() || undefined,
    participantIds: participants.map((p) => p.id),
    recordingFileIds: recordingFiles.map((r) => r.id),
    createdAt: now,
    updatedAt: now,
  };

  await putRecord(STORES.MEETINGS, meeting);
  await putManyRecords(STORES.PARTICIPANTS, participants);
  await putManyRecords(STORES.RECORDING_FILES, recordingFiles);

  if (input.autoCreateCalendarEvent) {
    const start = new Date(meeting.scheduledAt);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const calEvent: CalendarEvent = {
      id: generateId('evt'),
      meetingId: meeting.id,
      title: meeting.title,
      description: meeting.objective || undefined,
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      modality:
        meeting.modality === MeetingModality.PRESENCIAL
          ? CalendarModality.PRESENCIAL
          : CalendarModality.ONLINE,
      status: CalendarEventStatus.AGENDADO,
      locationOrLink: meeting.locationOrLink,
      participantNames: participants.map((p) => p.name),
      sourceActionKey: `meeting_auto_${meeting.id}`,
      createdBy: 'reuniao_auto',
      createdAt: now,
      updatedAt: now,
    };
    await putRecord(STORES.CALENDAR_EVENTS, calEvent);
  }

  return {
    meeting,
    participants,
    recordingFiles,
    transcriptSegments: [],
    minutes: null,
    actionItems: [],
  };
}

export async function updateMeeting(input: UpdateMeetingInput): Promise<Meeting> {
  const existing = await getRecordById(STORES.MEETINGS, input.id);
  if (!existing) {
    throw new Error('Reunião não encontrada no armazenamento local.');
  }

  const updated: Meeting = {
    ...existing,
    title: input.title !== undefined ? input.title.trim() : existing.title,
    objective: input.objective !== undefined ? input.objective.trim() : existing.objective,
    agenda:
      input.agenda !== undefined
        ? input.agenda.map((a) => a.trim()).filter(Boolean)
        : existing.agenda,
    modality: input.modality ?? existing.modality,
    scheduledAt: input.scheduledAt ?? existing.scheduledAt,
    startedAt: input.startedAt !== undefined ? input.startedAt : existing.startedAt,
    endedAt: input.endedAt !== undefined ? input.endedAt : existing.endedAt,
    durationSeconds:
      input.durationSeconds !== undefined ? input.durationSeconds : existing.durationSeconds,
    status: input.status ?? existing.status,
    importStatus:
      input.importStatus !== undefined ? input.importStatus : existing.importStatus,
    locationOrLink:
      input.locationOrLink !== undefined
        ? input.locationOrLink.trim() || undefined
        : existing.locationOrLink,
    updatedAt: new Date().toISOString(),
  };

  return putRecord(STORES.MEETINGS, updated);
}

export async function addParticipantToMeeting(
  meetingId: string,
  draft: ParticipantDraft
): Promise<Participant> {
  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (!meeting) throw new Error('Reunião não encontrada.');

  const participant: Participant = {
    id: generateId('prt'),
    meetingId,
    name: draft.name.trim(),
    email: draft.email?.trim() || undefined,
    role: draft.role?.trim() || undefined,
    department: draft.department?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  await putRecord(STORES.PARTICIPANTS, participant);
  await putRecord(STORES.MEETINGS, {
    ...meeting,
    participantIds: [...meeting.participantIds, participant.id],
    updatedAt: new Date().toISOString(),
  });

  return participant;
}

export async function removeParticipantFromMeeting(
  meetingId: string,
  participantId: string
): Promise<void> {
  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  await deleteRecord(STORES.PARTICIPANTS, participantId);
  if (meeting) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      participantIds: meeting.participantIds.filter((id) => id !== participantId),
      updatedAt: new Date().toISOString(),
    });
  }
}

export async function addRecordingMetadataToMeeting(
  meetingId: string,
  draft: RecordingMetadataDraft
): Promise<RecordingFile> {
  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (!meeting) throw new Error('Reunião não encontrada.');

  const recording: RecordingFile = {
    id: draft.id ?? generateId('rec'),
    meetingId,
    fileName: draft.fileName,
    mimeType: draft.mimeType || 'application/octet-stream',
    sizeBytes: draft.sizeBytes,
    durationSeconds: draft.durationSeconds,
    orderIndex: draft.orderIndex ?? meeting.recordingFileIds.length,
    codecInfo: draft.codecInfo,
    hasRetainedBlob: draft.hasRetainedBlob ?? false,
    errorMessage: draft.errorMessage,
    status: draft.status ?? RecordingStatus.AGUARDANDO_TRANSCRICAO,
    notes: draft.notes?.trim() || undefined,
    uploadedAt: new Date().toISOString(),
  };

  await putRecord(STORES.RECORDING_FILES, recording);
  await putRecord(STORES.MEETINGS, {
    ...meeting,
    recordingFileIds: meeting.recordingFileIds.includes(recording.id)
      ? meeting.recordingFileIds
      : [...meeting.recordingFileIds, recording.id],
    updatedAt: new Date().toISOString(),
  });

  return recording;
}

export async function updateRecordingFile(
  recordingId: string,
  patch: Partial<
    Pick<
      RecordingFile,
      | 'durationSeconds'
      | 'orderIndex'
      | 'codecInfo'
      | 'hasRetainedBlob'
      | 'errorMessage'
      | 'status'
      | 'notes'
    >
  >
): Promise<RecordingFile | null> {
  const existing = await getRecordById(STORES.RECORDING_FILES, recordingId);
  if (!existing) return null;

  const updated: RecordingFile = {
    ...existing,
    ...patch,
  };
  return putRecord(STORES.RECORDING_FILES, updated);
}

export async function reorderMeetingRecordings(
  meetingId: string,
  orderedRecordingIds: string[]
): Promise<void> {
  const existing = await getRecordsByIndex(
    STORES.RECORDING_FILES,
    'byMeetingId',
    meetingId
  );
  const byId = new Map(existing.map((r) => [r.id, r]));
  const updated: RecordingFile[] = [];

  orderedRecordingIds.forEach((id, idx) => {
    const rec = byId.get(id);
    if (rec) {
      updated.push({ ...rec, orderIndex: idx });
    }
  });

  if (updated.length > 0) {
    await putManyRecords(STORES.RECORDING_FILES, updated);
  }

  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (meeting) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      recordingFileIds: orderedRecordingIds,
      updatedAt: new Date().toISOString(),
    });
  }
}

export async function removeRecordingMetadataFromMeeting(
  meetingId: string,
  recordingId: string
): Promise<void> {
  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  await Promise.all([
    deleteRecord(STORES.RECORDING_FILES, recordingId),
    deleteRecord(STORES.RETAINED_AUDIO_BLOBS, recordingId),
  ]);
  if (meeting) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      recordingFileIds: meeting.recordingFileIds.filter((id) => id !== recordingId),
      updatedAt: new Date().toISOString(),
    });
  }
}

export async function saveRetainedAudioBlob(input: {
  recordingId: string;
  meetingId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}): Promise<RetainedAudioBlob> {
  const record: RetainedAudioBlob = {
    id: input.recordingId,
    meetingId: input.meetingId,
    fileName: input.fileName,
    mimeType: input.mimeType || 'application/octet-stream',
    blob: input.blob,
    retainedAt: new Date().toISOString(),
  };
  await putRecord(STORES.RETAINED_AUDIO_BLOBS, record);
  await updateRecordingFile(input.recordingId, { hasRetainedBlob: true });
  return record;
}

export async function getRetainedAudioBlob(
  recordingId: string
): Promise<RetainedAudioBlob | null> {
  const record = await getRecordById(STORES.RETAINED_AUDIO_BLOBS, recordingId);
  return record ?? null;
}

export async function listRetainedAudioBlobsByMeeting(
  meetingId: string
): Promise<RetainedAudioBlob[]> {
  return getRecordsByIndex(STORES.RETAINED_AUDIO_BLOBS, 'byMeetingId', meetingId);
}

export async function deleteRetainedAudioBlob(recordingId: string): Promise<void> {
  await deleteRecord(STORES.RETAINED_AUDIO_BLOBS, recordingId);
  await updateRecordingFile(recordingId, { hasRetainedBlob: false });
}

export async function addTranscriptSegment(input: {
  id?: string;
  meetingId: string;
  sourceFileId?: string;
  chunkId?: string;
  participantId?: string;
  speakerName?: string;
  text: string;
  timestampSeconds: number;
  source?: TranscriptSource;
  status?: 'parcial' | 'final';
  provider?: AnyProviderId;
  startMs?: number;
  endMs?: number;
  fileStartMs?: number;
  fileEndMs?: number;
  speakerId?: string;
  segmentType?: 'fala' | 'lacuna' | 'inaudivel' | 'falha_parcial';
}): Promise<TranscriptSegment> {
  const defaultSpeaker =
    input.segmentType === 'lacuna' || input.segmentType === 'falha_parcial'
      ? 'Aviso de processamento'
      : input.source === TranscriptSource.TRANSCRICAO_AO_VIVO
        ? 'Transcrição ao vivo'
        : input.source === TranscriptSource.IMPORTACAO_GRAVACAO
          ? 'Locutor não identificado'
          : 'Participante';

  const segment: TranscriptSegment = {
    id: input.id ?? generateId('seg'),
    meetingId: input.meetingId,
    sourceFileId: input.sourceFileId,
    chunkId: input.chunkId,
    participantId: input.participantId,
    speakerName:
      input.speakerName?.trim() || input.speakerId || defaultSpeaker,
    text: input.text.trim(),
    timestampSeconds: Math.max(0, Math.floor(input.timestampSeconds)),
    source: input.source ?? TranscriptSource.MANUAL,
    status: input.status,
    provider: input.provider,
    startMs: input.startMs,
    endMs: input.endMs,
    fileStartMs: input.fileStartMs,
    fileEndMs: input.fileEndMs,
    speakerId: input.speakerId,
    segmentType: input.segmentType ?? 'fala',
    createdAt: new Date().toISOString(),
  };

  return putRecord(STORES.TRANSCRIPT_SEGMENTS, segment);
}

export async function updateTranscriptSegment(input: {
  id: string;
  text?: string;
  speakerName?: string;
}): Promise<TranscriptSegment> {
  const existing = await getRecordById(STORES.TRANSCRIPT_SEGMENTS, input.id);
  if (!existing) {
    throw new Error('Segmento de transcrição não encontrado.');
  }

  const updated: TranscriptSegment = {
    ...existing,
    text: input.text !== undefined ? input.text.trim() : existing.text,
    speakerName:
      input.speakerName !== undefined
        ? input.speakerName.trim() || existing.speakerName
        : existing.speakerName,
  };

  const saved = await putRecord(STORES.TRANSCRIPT_SEGMENTS, updated);
  await deleteRecord(STORES.SEGMENT_EMBEDDINGS, input.id).catch(() => {});
  return saved;
}

export async function deleteTranscriptSegment(segmentId: string): Promise<void> {
  await Promise.all([
    deleteRecord(STORES.TRANSCRIPT_SEGMENTS, segmentId),
    deleteRecord(STORES.SEGMENT_EMBEDDINGS, segmentId).catch(() => {}),
  ]);
}

export async function deleteTranscriptSegmentsBySourceFile(
  meetingId: string,
  sourceFileId: string
): Promise<void> {
  const segments = await getRecordsByIndex(
    STORES.TRANSCRIPT_SEGMENTS,
    'byMeetingId',
    meetingId
  );
  await Promise.all(
    segments
      .filter((s) => s.sourceFileId === sourceFileId)
      .flatMap((s) => [
        deleteRecord(STORES.TRANSCRIPT_SEGMENTS, s.id),
        deleteRecord(STORES.SEGMENT_EMBEDDINGS, s.id).catch(() => {}),
      ])
  );
}

export interface SaveMeetingMinutesInput {
  meetingId: string;
  existingId?: string;
  title?: string;
  date?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  modality?: string;
  confirmedParticipants?: MinutesParticipantEntry[];
  objective?: string | null;
  agenda?: string[];
  summary: string;
  decisions?: string[];
  topicsDiscussed?: string[];
  discussionsByTopic?: MinutesTopicDiscussion[];
  proposals?: MinutesProposalItem[];
  structuredDecisions?: MinutesDecisionItem[];
  followUps?: MinutesFollowUpItem[];
  tasks?: MinutesTaskDraftItem[];
  pendingItems?: MinutesPendingItem[];
  gapsAndConflicts?: MinutesGapConflictItem[];
  chunkedProcessing?: {
    used: boolean;
    partsCount: number;
  };
  generatedBy: 'manual' | 'ia';
}

/**
 * Persiste a ata sempre no estado 'minuta' ao gerar ou editar.
 * Se a ata estava 'aprovada', qualquer alteração reverte explicitamente para 'minuta'.
 */
export async function saveMeetingMinutes(
  input: SaveMeetingMinutesInput
): Promise<MeetingMinutes> {
  const now = new Date().toISOString();
  const existing = input.existingId
    ? await getRecordById(STORES.MEETING_MINUTES, input.existingId)
    : (await getRecordsByIndex(STORES.MEETING_MINUTES, 'byMeetingId', input.meetingId))[0];

  const structuredDecisions = input.structuredDecisions ?? existing?.structuredDecisions;
  const legacyDecisions =
    input.decisions !== undefined
      ? input.decisions.map((d) => d.trim()).filter(Boolean)
      : structuredDecisions
        ? structuredDecisions.map((d) => d.description.trim()).filter(Boolean)
        : existing?.decisions ?? [];

  const discussionsByTopic = input.discussionsByTopic ?? existing?.discussionsByTopic;
  const legacyTopics =
    input.topicsDiscussed !== undefined
      ? input.topicsDiscussed.map((t) => t.trim()).filter(Boolean)
      : discussionsByTopic
        ? discussionsByTopic.map((t) => t.topic.trim()).filter(Boolean)
        : existing?.topicsDiscussed ?? [];

  const minutes: MeetingMinutes = {
    id: existing?.id ?? generateId('min'),
    meetingId: input.meetingId,
    title: input.title !== undefined ? input.title : existing?.title,
    date: input.date !== undefined ? input.date : existing?.date,
    startTime: input.startTime !== undefined ? input.startTime : existing?.startTime,
    endTime: input.endTime !== undefined ? input.endTime : existing?.endTime,
    modality: input.modality !== undefined ? input.modality : existing?.modality,
    confirmedParticipants:
      input.confirmedParticipants !== undefined
        ? input.confirmedParticipants
        : existing?.confirmedParticipants,
    objective: input.objective !== undefined ? input.objective : existing?.objective,
    agenda: input.agenda !== undefined ? input.agenda : existing?.agenda,
    summary: input.summary.trim(),
    decisions: legacyDecisions,
    topicsDiscussed: legacyTopics,
    discussionsByTopic,
    proposals:
      input.proposals !== undefined ? input.proposals : existing?.proposals,
    structuredDecisions,
    followUps:
      input.followUps !== undefined ? input.followUps : existing?.followUps,
    tasks: input.tasks !== undefined ? input.tasks : existing?.tasks,
    pendingItems:
      input.pendingItems !== undefined
        ? input.pendingItems
        : existing?.pendingItems,
    gapsAndConflicts:
      input.gapsAndConflicts !== undefined
        ? input.gapsAndConflicts
        : existing?.gapsAndConflicts,
    chunkedProcessing:
      input.chunkedProcessing !== undefined
        ? input.chunkedProcessing
        : existing?.chunkedProcessing,
    // Qualquer geração ou edição mantém/reverte para minuta aguardando aprovação explícita
    approvalStatus: 'minuta',
    approvedAt: null,
    approvedBy: null,
    approvalNote: null,
    generatedBy: input.generatedBy,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  await putRecord(STORES.MEETING_MINUTES, minutes);

  const meeting = await getRecordById(STORES.MEETINGS, input.meetingId);
  if (meeting && meeting.minutesId !== minutes.id) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      minutesId: minutes.id,
      updatedAt: now,
    });
  }

  return minutes;
}

export async function approveMeetingMinutes(input: {
  meetingId: string;
  minutesId: string;
  approvedBy: string;
  approvalNote?: string;
}): Promise<MeetingMinutes> {
  const existing = await getRecordById(STORES.MEETING_MINUTES, input.minutesId);
  if (!existing || existing.meetingId !== input.meetingId) {
    throw new Error('Ata não encontrada para aprovação.');
  }
  const approver = input.approvedBy.trim();
  if (!approver) {
    throw new Error('Informe o nome do responsável pela aprovação da ata final.');
  }

  const now = new Date().toISOString();
  const approved: MeetingMinutes = {
    ...existing,
    approvalStatus: 'aprovada',
    approvedAt: now,
    approvedBy: approver,
    approvalNote: input.approvalNote?.trim() || null,
    updatedAt: now,
  };

  return putRecord(STORES.MEETING_MINUTES, approved);
}

/**
 * Converte manualmente uma tarefa sugerida na ata em um ActionItem real no Plano de Ação.
 * Nunca executado automaticamente na geração da ata.
 */
export async function promoteMinutesTaskToActionItem(input: {
  meetingId: string;
  minutesId: string;
  taskId: string;
  participants: Participant[];
}): Promise<{ actionItem: ActionItem; minutes: MeetingMinutes }> {
  const existing = await getRecordById(STORES.MEETING_MINUTES, input.minutesId);
  if (!existing || existing.meetingId !== input.meetingId) {
    throw new Error('Ata não encontrada.');
  }

  const tasks = existing.tasks ?? [];
  const targetTask = tasks.find((t) => t.id === input.taskId);
  if (!targetTask) {
    throw new Error('Tarefa sugerida não encontrada na ata.');
  }
  if (targetTask.linkedActionItemId) {
    const alreadyCreated = await getRecordById(
      STORES.ACTION_ITEMS,
      targetTask.linkedActionItemId
    );
    if (alreadyCreated) {
      return { actionItem: alreadyCreated, minutes: existing };
    }
  }

  const normalizedKey = normalizeSourceActionKey(input.taskId);
  const existingMeetingActions = await getRecordsByIndex(
    STORES.ACTION_ITEMS,
    'byMeetingId',
    input.meetingId
  );
  const existingByKey = existingMeetingActions.find(
    (a) =>
      a.sourceActionKey &&
      normalizeSourceActionKey(a.sourceActionKey) === normalizedKey
  );
  if (existingByKey) {
    const nowSync = new Date().toISOString();
    const syncedMinutes: MeetingMinutes = {
      ...existing,
      tasks: tasks.map((t) =>
        t.id === input.taskId ? { ...t, linkedActionItemId: existingByKey.id } : t
      ),
      updatedAt: nowSync,
    };
    await putRecord(STORES.MEETING_MINUTES, syncedMinutes);
    return { actionItem: existingByKey, minutes: syncedMinutes };
  }

  const now = new Date().toISOString();
  const assigneeName = targetTask.assignee?.trim() || 'A definir';
  const matchedParticipant = input.participants.find(
    (p) => p.name.toLowerCase() === assigneeName.toLowerCase()
  );

  const descriptionParts: string[] = [];
  if (targetTask.dueText && !targetTask.dueDateIso) {
    descriptionParts.push(`Prazo citado na ata: ${targetTask.dueText}`);
  } else if (targetTask.dueText && targetTask.dueDateIso) {
    descriptionParts.push(`Expressão original do prazo: ${targetTask.dueText}`);
  }
  if (targetTask.sourceSegmentIds.length > 0) {
    descriptionParts.push(
      `Origem na transcrição: ${targetTask.sourceSegmentIds.join(', ')}`
    );
  }

  const priority =
    targetTask.priority === 'alta'
      ? ActionPriority.ALTA
      : targetTask.priority === 'baixa'
        ? ActionPriority.BAIXA
        : ActionPriority.MEDIA;

  const actionItem: ActionItem = {
    id: generateId('act'),
    meetingId: input.meetingId,
    assigneeParticipantId: matchedParticipant?.id,
    assigneeName,
    title: targetTask.title.trim(),
    description:
      descriptionParts.length > 0 ? descriptionParts.join(' · ') : undefined,
    dueDate: targetTask.dueDateIso ?? undefined,
    dueText: targetTask.dueText ?? undefined,
    priority,
    status: ActionStatus.PENDENTE,
    sourceActionKey: normalizedKey,
    sourceSegmentIds: targetTask.sourceSegmentIds,
    createdBy: 'ata',
    createdAt: now,
    updatedAt: now,
  };

  await putRecord(STORES.ACTION_ITEMS, actionItem);

  const updatedMinutes: MeetingMinutes = {
    ...existing,
    tasks: tasks.map((t) =>
      t.id === input.taskId ? { ...t, linkedActionItemId: actionItem.id } : t
    ),
    updatedAt: now,
  };
  await putRecord(STORES.MEETING_MINUTES, updatedMinutes);

  return { actionItem, minutes: updatedMinutes };
}

export async function deleteMeetingMinutes(
  meetingId: string,
  minutesId: string,
  options?: { deleteAtaCreatedTasks?: boolean }
): Promise<{ removedAtaTasksCount: number }> {
  await deleteRecord(STORES.MEETING_MINUTES, minutesId);

  let removedAtaTasksCount = 0;
  if (options?.deleteAtaCreatedTasks) {
    const meetingActions = await getRecordsByIndex(
      STORES.ACTION_ITEMS,
      'byMeetingId',
      meetingId
    );
    const ataOriginTasks = meetingActions.filter((a) => a.createdBy === 'ata');
    await Promise.all(
      ataOriginTasks.map((a) => deleteRecord(STORES.ACTION_ITEMS, a.id))
    );
    removedAtaTasksCount = ataOriginTasks.length;
  }

  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (meeting) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      minutesId: undefined,
      updatedAt: new Date().toISOString(),
    });
  }

  return { removedAtaTasksCount };
}

export async function deleteMeetingTranscriptAndDerived(
  meetingId: string,
  options: { alsoDeleteMinutes: boolean }
): Promise<void> {
  const ops: Promise<unknown>[] = [
    deleteByMeetingId(STORES.TRANSCRIPT_SEGMENTS, meetingId),
    deleteByMeetingId(STORES.SEGMENT_EMBEDDINGS, meetingId).catch(() => {}),
    deleteByMeetingId(STORES.RETAINED_AUDIO_BLOBS, meetingId),
  ];

  if (options.alsoDeleteMinutes) {
    ops.push(deleteByMeetingId(STORES.MEETING_MINUTES, meetingId));
  }

  await Promise.all(ops);

  const meeting = await getRecordById(STORES.MEETINGS, meetingId);
  if (meeting) {
    await putRecord(STORES.MEETINGS, {
      ...meeting,
      minutesId: options.alsoDeleteMinutes ? undefined : meeting.minutesId,
      updatedAt: new Date().toISOString(),
    });
  }
}

export async function deleteMeetingCascade(meetingId: string): Promise<void> {
  await Promise.all([
    deleteByMeetingId(STORES.PARTICIPANTS, meetingId),
    deleteByMeetingId(STORES.RECORDING_FILES, meetingId),
    deleteByMeetingId(STORES.RETAINED_AUDIO_BLOBS, meetingId),
    deleteByMeetingId(STORES.TRANSCRIPT_SEGMENTS, meetingId),
    deleteByMeetingId(STORES.SEGMENT_EMBEDDINGS, meetingId).catch(() => {}),
    deleteByMeetingId(STORES.MEETING_MINUTES, meetingId),
    deleteByMeetingId(STORES.ACTION_ITEMS, meetingId),
    deleteByMeetingId(STORES.CALENDAR_EVENTS, meetingId),
  ]);
  await deleteRecord(STORES.MEETINGS, meetingId);
}

export async function getDashboardData(): Promise<{
  metrics: DashboardMetrics;
  recentMeetings: Meeting[];
  upcomingEvents: CalendarEvent[];
  pendingActionItems: ActionItem[];
  participantsByMeeting: Record<string, Participant[]>;
}> {
  const [meetings, participants, actionItems, calendarEvents] = await Promise.all([
    listMeetings(),
    getAllRecords(STORES.PARTICIPANTS),
    getAllRecords(STORES.ACTION_ITEMS),
    getAllRecords(STORES.CALENDAR_EVENTS),
  ]);

  const nowMs = Date.now();
  const completedMeetings = meetings.filter(
    (m) => m.status === MeetingStatus.CONCLUIDA
  ).length;
  const activeMeetings = meetings.filter(
    (m) => m.status === MeetingStatus.EM_ANDAMENTO || m.status === MeetingStatus.PAUSADA
  ).length;
  const totalDurationSeconds = meetings.reduce(
    (acc, m) => acc + (m.durationSeconds || 0),
    0
  );

  const pendingActions = actionItems.filter(
    (a) => a.status === ActionStatus.PENDENTE
  ).length;
  const inProgressActions = actionItems.filter(
    (a) => a.status === ActionStatus.EM_ANDAMENTO
  ).length;
  const completedActions = actionItems.filter(
    (a) => a.status === ActionStatus.CONCLUIDA
  ).length;
  const overdueActions = actionItems.filter((a) => {
    if (a.status === ActionStatus.CONCLUIDA || !a.dueDate) return false;
    const dueMs = new Date(`${a.dueDate}T23:59:59`).getTime();
    return !Number.isNaN(dueMs) && dueMs < nowMs;
  }).length;

  const upcomingEvents = calendarEvents
    .filter(
      (e) =>
        e.status !== CalendarEventStatus.CANCELADO &&
        new Date(e.endAt).getTime() >= nowMs
    )
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

  const participantsByMeeting: Record<string, Participant[]> = {};
  for (const p of participants) {
    if (!participantsByMeeting[p.meetingId]) {
      participantsByMeeting[p.meetingId] = [];
    }
    participantsByMeeting[p.meetingId].push(p);
  }

  return {
    metrics: {
      totalMeetings: meetings.length,
      completedMeetings,
      activeMeetings,
      totalDurationSeconds,
      totalParticipants: participants.length,
      pendingActions,
      inProgressActions,
      completedActions,
      overdueActions,
      upcomingEventsCount: upcomingEvents.length,
    },
    recentMeetings: meetings.slice(0, 6),
    upcomingEvents: upcomingEvents.slice(0, 5),
    pendingActionItems: actionItems
      .filter((a) => a.status !== ActionStatus.CONCLUIDA)
      .sort((a, b) => {
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      })
      .slice(0, 5),
    participantsByMeeting,
  };
}
