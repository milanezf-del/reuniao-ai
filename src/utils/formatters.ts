import {
  ActionPriority,
  ActionStatus,
  CalendarEventStatus,
  CalendarModality,
  MeetingModality,
  MeetingStatus,
  ProviderConnectionStatus,
  RecordingStatus,
} from '../models';

export function formatDatePtBr(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimePtBr(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTimePtBr(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatMsTimestamp(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export function formatDurationHuman(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe === 0) return '0 min';
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}min`;
  if (h > 0) return `${h}h`;
  return `${Math.max(1, m)} min`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function toLocalDateTimeInputValue(iso?: string): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const MODALITY_LABELS: Record<MeetingModality, string> = {
  [MeetingModality.PRESENCIAL]: 'Presencial',
  [MeetingModality.ONLINE]: 'Online',
  [MeetingModality.IMPORTACAO]: 'Importar gravação',
};

export const CALENDAR_MODALITY_LABELS: Record<CalendarModality, string> = {
  [CalendarModality.PRESENCIAL]: 'Presencial',
  [CalendarModality.ONLINE]: 'Online',
};

export const MEETING_STATUS_LABELS: Record<MeetingStatus, string> = {
  [MeetingStatus.AGENDADA]: 'Agendada',
  [MeetingStatus.EM_ANDAMENTO]: 'Em andamento',
  [MeetingStatus.PAUSADA]: 'Pausada',
  [MeetingStatus.CONCLUIDA]: 'Concluída',
  [MeetingStatus.CANCELADA]: 'Cancelada',
};

export const RECORDING_STATUS_LABELS: Record<RecordingStatus, string> = {
  [RecordingStatus.AGUARDANDO_VALIDACAO]: 'Aguardando validação',
  [RecordingStatus.REGISTRADO]: 'Metadados registrados',
  [RecordingStatus.PREPARANDO]: 'Preparando e validando',
  [RecordingStatus.TRANSCREVENDO]: 'Transcrevendo',
  [RecordingStatus.CONCLUIDO]: 'Concluído',
  [RecordingStatus.PARCIAL]: 'Concluído parcialmente',
  [RecordingStatus.AGUARDANDO_TRANSCRICAO]: 'Aguardando transcrição',
  [RecordingStatus.NAO_PROCESSADO]: 'Não processado',
  [RecordingStatus.ERRO]: 'Erro',
  [RecordingStatus.CANCELADO]: 'Cancelado',
  [RecordingStatus.INCOMPATIVEL]: 'Formato incompatível',
};

export const ACTION_PRIORITY_LABELS: Record<ActionPriority, string> = {
  [ActionPriority.BAIXA]: 'Baixa',
  [ActionPriority.MEDIA]: 'Média',
  [ActionPriority.ALTA]: 'Alta',
};

export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  [ActionStatus.PENDENTE]: 'Pendente',
  [ActionStatus.EM_ANDAMENTO]: 'Em andamento',
  [ActionStatus.CONCLUIDA]: 'Concluída',
};

export const CALENDAR_STATUS_LABELS: Record<CalendarEventStatus, string> = {
  [CalendarEventStatus.AGENDADO]: 'Agendado',
  [CalendarEventStatus.CONFIRMADO]: 'Confirmado',
  [CalendarEventStatus.CONCLUIDO]: 'Concluído',
  [CalendarEventStatus.CANCELADO]: 'Cancelado',
};

export function isActionOverdue(dueDate?: string, status?: ActionStatus): boolean {
  if (!dueDate || status === ActionStatus.CONCLUIDA) return false;
  const dueMs = new Date(`${dueDate}T23:59:59`).getTime();
  return !Number.isNaN(dueMs) && dueMs < Date.now();
}

export const PROVIDER_STATUS_LABELS: Record<ProviderConnectionStatus, string> = {
  [ProviderConnectionStatus.NAO_CONFIGURADO]: 'Não configurado',
  [ProviderConnectionStatus.PRONTO]: 'Pronto',
  [ProviderConnectionStatus.CONECTANDO]: 'Conectando',
  [ProviderConnectionStatus.INDISPONIVEL]: 'Indisponível',
  [ProviderConnectionStatus.COTA_ESGOTADA]: 'Cota esgotada',
};
