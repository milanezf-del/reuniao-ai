import {
  MeetingModality,
  ProviderSettings,
  RecordedProviderId,
  TranscriptionProviderId,
} from '../models';
import {
  clearAllStores,
  getAllRecords,
  getRecordById,
  putRecord,
  STORES,
} from './db';

export function getDefaultSettings(): ProviderSettings {
  return {
    id: 'default',
    workspaceName: 'Espaço de Trabalho',
    defaultModality: MeetingModality.ONLINE,
    language: 'pt-BR',
    preferredAiModel: 'gemini-4-hydrogen',
    transcriptionProviderId: TranscriptionProviderId.GEMINI_LIVE,
    recordedProviderId: RecordedProviderId.GEMINI_RECORDED,
    autoDetectLanguage: true,
    autoCreateCalendarEvent: true,
    retainImportedAudioByDefault: false,
    updatedAt: new Date().toISOString(),
  };
}

export async function getProviderSettings(): Promise<ProviderSettings> {
  const saved = await getRecordById(STORES.PROVIDER_SETTINGS, 'default');
  const defaults = getDefaultSettings();
  if (saved) {
    return {
      ...defaults,
      ...saved,
      transcriptionProviderId:
        saved.transcriptionProviderId ?? defaults.transcriptionProviderId,
      recordedProviderId:
        saved.recordedProviderId ?? defaults.recordedProviderId,
      autoDetectLanguage:
        saved.autoDetectLanguage ?? defaults.autoDetectLanguage,
      retainImportedAudioByDefault: false,
    };
  }
  await putRecord(STORES.PROVIDER_SETTINGS, defaults);
  return defaults;
}

export async function saveProviderSettings(
  updates: Partial<Omit<ProviderSettings, 'id' | 'updatedAt'>>
): Promise<ProviderSettings> {
  const current = await getProviderSettings();
  const next: ProviderSettings = {
    ...current,
    workspaceName:
      updates.workspaceName !== undefined
        ? updates.workspaceName.trim() || 'Espaço de Trabalho'
        : current.workspaceName,
    defaultModality: updates.defaultModality ?? current.defaultModality,
    language: 'pt-BR',
    preferredAiModel: 'gemini-4-hydrogen',
    transcriptionProviderId:
      updates.transcriptionProviderId ?? current.transcriptionProviderId,
    recordedProviderId:
      updates.recordedProviderId ?? current.recordedProviderId,
    autoDetectLanguage:
      updates.autoDetectLanguage ?? current.autoDetectLanguage,
    autoCreateCalendarEvent:
      updates.autoCreateCalendarEvent ?? current.autoCreateCalendarEvent,
    retainImportedAudioByDefault: false,
    updatedAt: new Date().toISOString(),
  };
  return putRecord(STORES.PROVIDER_SETTINGS, next);
}

export async function resetTranscriptionSettingsToDefault(): Promise<ProviderSettings> {
  const current = await getProviderSettings();
  const defaults = getDefaultSettings();
  const next: ProviderSettings = {
    ...current,
    transcriptionProviderId: defaults.transcriptionProviderId,
    recordedProviderId: defaults.recordedProviderId,
    autoDetectLanguage: defaults.autoDetectLanguage,
    language: 'pt-BR',
    preferredAiModel: 'gemini-4-hydrogen',
    retainImportedAudioByDefault: false,
    updatedAt: new Date().toISOString(),
  };
  return putRecord(STORES.PROVIDER_SETTINGS, next);
}

export async function exportWorkspaceBackup(): Promise<string> {
  const [
    meetings,
    participants,
    recordingFiles,
    transcriptSegments,
    meetingMinutes,
    actionItems,
    calendarEvents,
    providerSettings,
  ] = await Promise.all([
    getAllRecords(STORES.MEETINGS),
    getAllRecords(STORES.PARTICIPANTS),
    getAllRecords(STORES.RECORDING_FILES),
    getAllRecords(STORES.TRANSCRIPT_SEGMENTS),
    getAllRecords(STORES.MEETING_MINUTES),
    getAllRecords(STORES.ACTION_ITEMS),
    getAllRecords(STORES.CALENDAR_EVENTS),
    getAllRecords(STORES.PROVIDER_SETTINGS),
  ]);

  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      application: 'Meeting AI',
      entities: {
        meetings,
        participants,
        recordingFiles,
        transcriptSegments,
        meetingMinutes,
        actionItems,
        calendarEvents,
        providerSettings,
      },
    },
    null,
    2
  );
}

export async function resetLocalWorkspace(): Promise<void> {
  await clearAllStores();
}
