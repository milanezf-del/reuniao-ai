import {
  CalendarEvent,
  CalendarEventStatus,
  CalendarModality,
  normalizeSourceActionKey,
} from '../models';
import {
  deleteRecord,
  generateId,
  getAllRecords,
  getRecordById,
  putRecord,
  STORES,
} from './db';

export interface CreateCalendarEventInput {
  meetingId?: string;
  title: string;
  description?: string;
  startAt: string;
  endAt: string;
  modality: CalendarModality;
  status?: CalendarEventStatus;
  ownerName?: string;
  locationOrLink?: string;
  participantNames: string[];
  sourceActionKey?: string;
  createdBy?: 'manual' | 'reuniao_auto' | 'ia_aprovada';
}

export interface UpdateCalendarEventInput
  extends Partial<CreateCalendarEventInput> {
  id: string;
}

export async function listCalendarEvents(): Promise<CalendarEvent[]> {
  const events = await getAllRecords(STORES.CALENDAR_EVENTS);
  return events.sort(
    (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()
  );
}

export async function findCalendarEventBySourceKey(
  meetingId: string | undefined,
  sourceActionKey: string
): Promise<CalendarEvent | null> {
  const normalizedKey = normalizeSourceActionKey(sourceActionKey);
  const targetMeeting = meetingId?.trim() || undefined;
  const allEvents = await getAllRecords(STORES.CALENDAR_EVENTS);
  return (
    allEvents.find(
      (evt) =>
        (evt.meetingId || undefined) === targetMeeting &&
        evt.sourceActionKey &&
        normalizeSourceActionKey(evt.sourceActionKey) === normalizedKey
    ) ?? null
  );
}

export async function createCalendarEvent(
  input: CreateCalendarEventInput
): Promise<CalendarEvent> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) {
    throw new Error('Informe o título do compromisso.');
  }

  const startMs = new Date(input.startAt).getTime();
  const endMs = new Date(input.endAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new Error(
      'Data/hora de início e término inválidas (término deve ser posterior ao início).'
    );
  }

  const now = new Date().toISOString();
  const event: CalendarEvent = {
    id: generateId('evt'),
    meetingId: input.meetingId?.trim() || undefined,
    title: cleanTitle,
    description: input.description?.trim() || undefined,
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(endMs).toISOString(),
    modality: input.modality,
    status: input.status ?? CalendarEventStatus.AGENDADO,
    ownerName: input.ownerName?.trim() || undefined,
    locationOrLink: input.locationOrLink?.trim() || undefined,
    participantNames: input.participantNames
      .map((n) => n.trim())
      .filter(Boolean),
    sourceActionKey: input.sourceActionKey
      ? normalizeSourceActionKey(input.sourceActionKey)
      : undefined,
    createdBy: input.createdBy ?? 'manual',
    createdAt: now,
    updatedAt: now,
  };
  return putRecord(STORES.CALENDAR_EVENTS, event);
}

/**
 * Cria compromisso na agenda local com idempotência por (meetingId, sourceActionKey).
 */
export async function createCalendarEventIdempotent(
  input: CreateCalendarEventInput & { sourceActionKey: string }
): Promise<{
  event: CalendarEvent;
  created: boolean;
  deduplicated: boolean;
}> {
  const normalizedKey = normalizeSourceActionKey(input.sourceActionKey);
  const existing = await findCalendarEventBySourceKey(
    input.meetingId,
    normalizedKey
  );
  if (existing) {
    return {
      event: existing,
      created: false,
      deduplicated: true,
    };
  }

  const event = await createCalendarEvent({
    ...input,
    sourceActionKey: normalizedKey,
  });

  return {
    event,
    created: true,
    deduplicated: false,
  };
}

export async function updateCalendarEvent(
  input: UpdateCalendarEventInput
): Promise<CalendarEvent> {
  const existing = await getRecordById(STORES.CALENDAR_EVENTS, input.id);
  if (!existing) {
    throw new Error('Evento não encontrado na agenda local.');
  }

  const nextStart = input.startAt ?? existing.startAt;
  const nextEnd = input.endAt ?? existing.endAt;
  const startMs = new Date(nextStart).getTime();
  const endMs = new Date(nextEnd).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new Error('A data/hora de término deve ser posterior ao início.');
  }

  const updated: CalendarEvent = {
    ...existing,
    meetingId:
      input.meetingId !== undefined
        ? input.meetingId.trim() || undefined
        : existing.meetingId,
    title:
      input.title !== undefined
        ? input.title.trim() || existing.title
        : existing.title,
    description:
      input.description !== undefined
        ? input.description.trim() || undefined
        : existing.description,
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(endMs).toISOString(),
    modality: input.modality ?? existing.modality,
    status: input.status ?? existing.status ?? CalendarEventStatus.AGENDADO,
    ownerName:
      input.ownerName !== undefined
        ? input.ownerName.trim() || undefined
        : existing.ownerName,
    locationOrLink:
      input.locationOrLink !== undefined
        ? input.locationOrLink.trim() || undefined
        : existing.locationOrLink,
    participantNames:
      input.participantNames !== undefined
        ? input.participantNames.map((n) => n.trim()).filter(Boolean)
        : existing.participantNames,
    updatedAt: new Date().toISOString(),
  };

  return putRecord(STORES.CALENDAR_EVENTS, updated);
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  await deleteRecord(STORES.CALENDAR_EVENTS, id);
}

function toIcsUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Gera conteúdo iCalendar (.ics) local sem depender de OAuth externo.
 */
export function buildCalendarIcsExport(events: CalendarEvent[]): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meeting AI//Agenda Local//PT-BR',
    'CALSCALE:GREGORIAN',
  ];

  for (const evt of events) {
    if (evt.status === CalendarEventStatus.CANCELADO) continue;
    const dtStart = toIcsUtc(evt.startAt);
    const dtEnd = toIcsUtc(evt.endAt);
    if (!dtStart || !dtEnd) continue;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${evt.id}@meeting-ai.local`);
    lines.push(`DTSTAMP:${toIcsUtc(evt.updatedAt || evt.createdAt)}`);
    lines.push(`DTSTART:${dtStart}`);
    lines.push(`DTEND:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcsText(evt.title)}`);
    if (evt.description) {
      lines.push(`DESCRIPTION:${escapeIcsText(evt.description)}`);
    }
    if (evt.locationOrLink) {
      lines.push(`LOCATION:${escapeIcsText(evt.locationOrLink)}`);
    }
    lines.push(
      `STATUS:${evt.status === CalendarEventStatus.CONFIRMADO ? 'CONFIRMED' : 'TENTATIVE'}`
    );
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
