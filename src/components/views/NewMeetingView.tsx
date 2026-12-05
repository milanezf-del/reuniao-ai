import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  FileAudio,
  HardDrive,
  Headphones,
  Loader2,
  MapPin,
  Mic,
  MonitorSpeaker,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Video,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AudioSourceMode,
  CaptureGap,
  MeetingModality,
  MeetingStatus,
  NormalizedTranscriptSegment,
  ProviderConnectionStatus,
  RecordedProviderDescriptor,
  RecordedProviderId,
  RecordingStatus,
  TranscriptionProviderDescriptor,
  TranscriptionProviderId,
  TranscriptSegment,
  TranscriptSource,
} from '../../models';
import {
  addParticipantToMeeting,
  addRecordingMetadataToMeeting,
  addTranscriptSegment,
  AudioCaptureEngine,
  AudioCaptureInfo,
  createMeeting,
  createRecordedProvider,
  createTranscriptionProvider,
  deleteRetainedAudioBlob,
  deleteTranscriptSegment,
  fetchRecordedCapabilities,
  fetchRecordedProviders,
  fetchTranscriptionProviders,
  getProviderSettings,
  ImportedQueueFileItem,
  ITranscriptionProvider,
  ParticipantDraft,
  RecordedCapabilitiesInfo,
  RecordedImportQueue,
  RecordingMetadataDraft,
  removeParticipantFromMeeting,
  removeRecordingMetadataFromMeeting,
  reorderMeetingRecordings,
  saveProviderSettings,
  saveRetainedAudioBlob,
  updateMeeting,
  updateRecordingFile,
  updateTranscriptSegment,
} from '../../services';
import { generateId } from '../../services/db';
import {
  formatBytes,
  formatDuration,
  formatMsTimestamp,
  formatTimePtBr,
  MEETING_STATUS_LABELS,
  MODALITY_LABELS,
  PROVIDER_STATUS_LABELS,
  RECORDING_STATUS_LABELS,
  toLocalDateTimeInputValue,
} from '../../utils/formatters';
import { ErrorBanner } from '../ui/ErrorBanner';
import { FeatureNotice } from '../ui/FeatureNotice';
import { MeetingDetailTab } from '../meetings/MeetingDetailWorkspace';

interface NewMeetingViewProps {
  onMeetingCreatedOrFinished?: (
    meetingId: string,
    tab?: MeetingDetailTab
  ) => void;
}

const AUDIO_SOURCE_LABELS: Record<AudioSourceMode, string> = {
  [AudioSourceMode.NENHUM]: 'Sem captura ao vivo',
  [AudioSourceMode.MICROFONE]: 'Microfone',
  [AudioSourceMode.ABA_COMPARTILHADA]: 'Aba compartilhada',
  [AudioSourceMode.AMBOS]: 'Microfone + Aba',
};

const SUPPORTED_EXT_REGEX = /\.(mp3|wav|m4a|ogg|opus|mp4|webm|aac|mpeg)$/i;

async function probeLocalFileDuration(file: File): Promise<{
  durationSeconds?: number;
  browserCanPlay: boolean;
}> {
  if (typeof document === 'undefined') {
    return { browserCanPlay: false };
  }
  const url = URL.createObjectURL(file);
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
  const el = document.createElement(isVideo ? 'video' : 'audio');
  el.preload = 'metadata';

  return new Promise((resolve) => {
    const finish = (durationSeconds?: number, browserCanPlay = false) => {
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve({ durationSeconds, browserCanPlay });
    };

    const timer = window.setTimeout(() => finish(undefined, false), 3000);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur =
        Number.isFinite(el.duration) && el.duration > 0
          ? Math.round(el.duration)
          : undefined;
      finish(dur, true);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined, false);
    };
    el.src = url;
  });
}

export const NewMeetingView: React.FC<NewMeetingViewProps> = ({
  onMeetingCreatedOrFinished,
}) => {
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [modality, setModality] = useState<MeetingModality>(MeetingModality.ONLINE);
  const [scheduledAt, setScheduledAt] = useState<string>(() =>
    toLocalDateTimeInputValue()
  );
  const [locationOrLink, setLocationOrLink] = useState('');
  const [autoCalendar, setAutoCalendar] = useState(true);

  // Agenda items
  const [agendaInput, setAgendaInput] = useState('');
  const [agendaItems, setAgendaItems] = useState<string[]>([]);

  // Manual participants
  const [partName, setPartName] = useState('');
  const [partRole, setPartRole] = useState('');
  const [partEmail, setPartEmail] = useState('');
  const [participants, setParticipants] = useState<ParticipantDraft[]>([]);

  // Active meeting session state
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<MeetingStatus>(
    MeetingStatus.AGENDADA
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const elapsedRef = useRef(0);
  const [startedAtIso, setStartedAtIso] = useState<string | undefined>(undefined);

  // Live Transcription Strategy state
  const [audioSourceMode, setAudioSourceMode] = useState<AudioSourceMode>(
    AudioSourceMode.MICROFONE
  );
  const [configuredProviderId, setConfiguredProviderId] =
    useState<TranscriptionProviderId>(TranscriptionProviderId.GEMINI_LIVE);
  const [autoDetectLanguage, setAutoDetectLanguage] = useState(true);
  const [liveProvidersCatalog, setLiveProvidersCatalog] = useState<
    TranscriptionProviderDescriptor[]
  >([]);
  const [providerDescriptor, setProviderDescriptor] =
    useState<TranscriptionProviderDescriptor | null>(null);
  const [liveStatus, setLiveStatus] = useState<ProviderConnectionStatus>(
    ProviderConnectionStatus.NAO_CONFIGURADO
  );

  // Authorized provider switch modal (only allowed in a new unstarted session)
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [switchTargetProviderId, setSwitchTargetProviderId] =
    useState<TranscriptionProviderId>(TranscriptionProviderId.GEMINI_LIVE);
  const [switchAuthorizedChecked, setSwitchAuthorizedChecked] = useState(false);

  // Consent Modal (Live capture)
  const [consentModalOpen, setConsentModalOpen] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);

  // Recorded Import State (Independent Modality)
  const [recordedProviderId, setRecordedProviderId] = useState<RecordedProviderId>(
    RecordedProviderId.GEMINI_RECORDED
  );
  const [recordedDescriptor, setRecordedDescriptor] =
    useState<RecordedProviderDescriptor | null>(null);
  const [recordedCapabilities, setRecordedCapabilities] =
    useState<RecordedCapabilitiesInfo | null>(null);
  const [importedFiles, setImportedFiles] = useState<ImportedQueueFileItem[]>([]);
  const [retainAudioAuthorized, setRetainAudioAuthorized] = useState(false);
  const [importConsentOpen, setImportConsentOpen] = useState(false);
  const [importConsentChecked, setImportConsentChecked] = useState(false);
  const [queueRunning, setQueueRunning] = useState(false);
  const [queueCancelRequested, setQueueCancelRequested] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [activePlaybackFileId, setActivePlaybackFileId] = useState<string | null>(
    null
  );
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Capture telemetry (real values only)
  const [captureActive, setCaptureActive] = useState(false);
  const [captureInfo, setCaptureInfo] = useState<AudioCaptureInfo | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [finalizingSession, setFinalizingSession] = useState(false);
  const [captureGaps, setCaptureGaps] = useState<CaptureGap[]>([]);

  // Partial vs final segments
  const [interimSegment, setInterimSegment] =
    useState<NormalizedTranscriptSegment | null>(null);
  const utteranceStartSecRef = useRef<number | null>(null);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);

  // Inline editing for saved segments
  const [editingSegId, setEditingSegId] = useState<string | null>(null);
  const [editingSegSpeaker, setEditingSegSpeaker] = useState('');
  const [editingSegText, setEditingSegText] = useState('');

  // Manual transcript entry
  const [speakerName, setSpeakerName] = useState('');
  const [segmentText, setSegmentText] = useState('');

  // Feedback states
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const providerRef = useRef<ITranscriptionProvider | null>(null);
  const audioEngineRef = useRef<AudioCaptureEngine | null>(null);
  const unsubsRef = useRef<Array<() => void>>([]);
  const objectUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    Promise.all([
      getProviderSettings(),
      fetchTranscriptionProviders().catch(() => []),
      fetchRecordedProviders().catch(() => []),
      fetchRecordedCapabilities().catch(() => null),
    ])
      .then(([settings, liveCatalog, recordedCatalog, capabilities]) => {
        setModality(settings.defaultModality);
        setAutoCalendar(settings.autoCreateCalendarEvent);
        setConfiguredProviderId(settings.transcriptionProviderId);
        setRecordedProviderId(settings.recordedProviderId);
        setAutoDetectLanguage(settings.autoDetectLanguage);
        setRetainAudioAuthorized(settings.retainImportedAudioByDefault);
        setRecordedCapabilities(capabilities);
        setLiveProvidersCatalog(liveCatalog);

        const desc =
          liveCatalog.find((p) => p.id === settings.transcriptionProviderId) ?? null;
        setProviderDescriptor(desc);
        setSwitchTargetProviderId(settings.transcriptionProviderId);
        if (desc) {
          setLiveStatus(desc.status);
        }

        const recDesc =
          recordedCatalog.find((p) => p.id === settings.recordedProviderId) ??
          null;
        setRecordedDescriptor(recDesc);
      })
      .catch(() => {});
  }, []);

  // Cleanup tracks, audio context, sockets & ObjectURLs on unmount
  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const unsub of unsubsRef.current) unsub();
      unsubsRef.current = [];
      audioEngineRef.current?.stop().catch(() => {});
      providerRef.current?.stop().catch(() => {});
      importAbortRef.current?.abort();
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  // Session chronometer (only for live presencial/online)
  useEffect(() => {
    if (
      modality === MeetingModality.IMPORTACAO ||
      sessionStatus !== MeetingStatus.EM_ANDAMENTO
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sessionStatus, modality]);

  const effectiveAudioMode =
    modality === MeetingModality.IMPORTACAO
      ? AudioSourceMode.NENHUM
      : audioSourceMode;

  const isSecureMediaContext =
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices);

  const fileNameMap = useMemo(() => {
    const map = new Map<string, string>();
    importedFiles.forEach((f) => {
      map.set(f.recordingId ?? f.localId, f.file.name);
    });
    return map;
  }, [importedFiles]);

  const activePlaybackItem = useMemo(
    () =>
      importedFiles.find(
        (f) => (f.recordingId ?? f.localId) === activePlaybackFileId
      ) ??
      importedFiles[0] ??
      null,
    [importedFiles, activePlaybackFileId]
  );

  const hasFailedImportItems = useMemo(
    () =>
      importedFiles.some(
        (f) =>
          f.status === RecordingStatus.ERRO ||
          f.status === RecordingStatus.PARCIAL
      ),
    [importedFiles]
  );

  const cloudBlockedOffline =
    !isOnline && !(recordedDescriptor?.capabilities.isLocal ?? false);

  const teardownLiveSession = async () => {
    if (audioEngineRef.current) {
      await audioEngineRef.current.stop().catch(() => {});
      audioEngineRef.current = null;
    }
    setCaptureActive(false);
    setCaptureInfo(null);
    setAudioLevel(0);

    if (providerRef.current) {
      await providerRef.current.stop().catch(() => {});
      providerRef.current = null;
    }

    for (const unsub of unsubsRef.current) unsub();
    unsubsRef.current = [];
    setInterimSegment(null);
    utteranceStartSecRef.current = null;
  };

  const handleAddAgendaItem = () => {
    const trimmed = agendaInput.trim();
    if (!trimmed) return;
    setAgendaItems((prev) => [...prev, trimmed]);
    setAgendaInput('');
  };

  const handleRemoveAgendaItem = (index: number) => {
    setAgendaItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleAddParticipant = async () => {
    const trimmed = partName.trim();
    if (!trimmed) {
      setError('Informe o nome do participante antes de adicionar.');
      return;
    }
    setError(null);

    const draft: ParticipantDraft = {
      name: trimmed,
      role: partRole.trim() || undefined,
      email: partEmail.trim() || undefined,
    };

    if (activeMeetingId) {
      try {
        const created = await addParticipantToMeeting(activeMeetingId, draft);
        setParticipants((prev) => [...prev, { ...draft, id: created.id }]);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Erro ao vincular participante.'
        );
        return;
      }
    } else {
      setParticipants((prev) => [...prev, draft]);
    }

    if (!speakerName) {
      setSpeakerName(trimmed);
    }
    setPartName('');
    setPartRole('');
    setPartEmail('');
  };

  const handleRemoveParticipant = async (index: number) => {
    const target = participants[index];
    if (activeMeetingId && target?.id) {
      try {
        await removeParticipantFromMeeting(activeMeetingId, target.id);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Erro ao remover participante.'
        );
        return;
      }
    }
    setParticipants((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleFileSelection = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);

    const maxBytes =
      (recordedCapabilities?.maxUploadMb ?? 200) * 1024 * 1024;
    const ffmpegAvailable = recordedCapabilities?.ffmpegAvailable ?? true;

    const newItems: ImportedQueueFileItem[] = [];
    const rejectedMessages: string[] = [];

    for (const file of Array.from(files)) {
      if (file.size <= 0) {
        rejectedMessages.push(`${file.name}: arquivo vazio (0 bytes).`);
        continue;
      }
      if (file.size > maxBytes) {
        rejectedMessages.push(
          `${file.name}: excede o limite de ${recordedCapabilities?.maxUploadMb ?? 200} MB.`
        );
        continue;
      }

      const extValid = SUPPORTED_EXT_REGEX.test(file.name);
      const mimeValid =
        file.type.startsWith('audio/') ||
        file.type === 'video/mp4' ||
        file.type === 'video/webm' ||
        file.type === 'application/ogg';

      if (!extValid && !mimeValid) {
        rejectedMessages.push(
          `${file.name}: formato não aceito (use MP3, WAV, M4A, OGG/OPUS, MP4 ou WEBM).`
        );
        continue;
      }

      const probe = await probeLocalFileDuration(file);
      // Aceita somente se o navegador ou o conversor FFmpeg do servidor conseguir decodificar/converter
      if (!probe.browserCanPlay && !ffmpegAvailable) {
        rejectedMessages.push(
          `${file.name}: o navegador e o servidor não possuem decodificador disponível para este formato.`
        );
        continue;
      }

      const objUrl = URL.createObjectURL(file);
      objectUrlsRef.current.add(objUrl);

      const orderIndex = importedFiles.length + newItems.length;
      let persistedRecId: string | undefined;

      if (activeMeetingId) {
        try {
          const rec = await addRecordingMetadataToMeeting(activeMeetingId, {
            fileName: file.name,
            mimeType: file.type || 'audio/unknown',
            sizeBytes: file.size,
            durationSeconds: probe.durationSeconds,
            orderIndex,
            hasRetainedBlob: retainAudioAuthorized,
            status: RecordingStatus.AGUARDANDO_TRANSCRICAO,
          });
          persistedRecId = rec.id;

          if (retainAudioAuthorized) {
            await saveRetainedAudioBlob({
              recordingId: rec.id,
              meetingId: activeMeetingId,
              fileName: file.name,
              mimeType: file.type || 'audio/unknown',
              blob: file,
            });
          }
        } catch (err) {
          rejectedMessages.push(
            `${file.name}: ${err instanceof Error ? err.message : 'erro ao registrar metadados.'}`
          );
          continue;
        }
      }

      newItems.push({
        localId: persistedRecId ?? generateId('imp'),
        recordingId: persistedRecId,
        file,
        orderIndex,
        durationSeconds: probe.durationSeconds,
        status: RecordingStatus.AGUARDANDO_TRANSCRICAO,
        stageLabel: probe.durationSeconds
          ? 'Pronto para processar'
          : 'Duração será validada no servidor',
        totalChunks: 0,
        completedChunks: 0,
        failedChunks: [],
        objectUrl: objUrl,
        retainedLocally: Boolean(persistedRecId && retainAudioAuthorized),
      });
    }

    if (newItems.length > 0) {
      setImportedFiles((prev) => [...prev, ...newItems]);
      if (!activePlaybackFileId) {
        setActivePlaybackFileId(
          newItems[0].recordingId ?? newItems[0].localId
        );
      }
    }

    if (rejectedMessages.length > 0) {
      setError(rejectedMessages.join(' | '));
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleMoveRecording = async (index: number, direction: -1 | 1) => {
    if (queueRunning) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= importedFiles.length) return;

    const copy = [...importedFiles];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, moved);

    const reindexed = copy.map((item, idx) => ({ ...item, orderIndex: idx }));
    setImportedFiles(reindexed);

    if (activeMeetingId) {
      const ids = reindexed
        .map((i) => i.recordingId)
        .filter((id): id is string => Boolean(id));
      if (ids.length === reindexed.length) {
        await reorderMeetingRecordings(activeMeetingId, ids).catch(() => {});
      }
    }
  };

  const handleRemoveRecording = async (index: number) => {
    if (queueRunning) return;
    const target = importedFiles[index];
    if (!target) return;

    if (activeMeetingId && target.recordingId) {
      try {
        await removeRecordingMetadataFromMeeting(
          activeMeetingId,
          target.recordingId
        );
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Erro ao remover arquivo vinculado.'
        );
        return;
      }
    }

    if (target.objectUrl) {
      URL.revokeObjectURL(target.objectUrl);
      objectUrlsRef.current.delete(target.objectUrl);
    }
    setImportedFiles((prev) =>
      prev
        .filter((_, idx) => idx !== index)
        .map((item, idx) => ({ ...item, orderIndex: idx }))
    );
  };

  const handleToggleRetainForFile = async (item: ImportedQueueFileItem) => {
    if (!item.recordingId || !activeMeetingId) return;
    try {
      if (item.retainedLocally) {
        await deleteRetainedAudioBlob(item.recordingId);
        setImportedFiles((prev) =>
          prev.map((f) =>
            f.localId === item.localId ? { ...f, retainedLocally: false } : f
          )
        );
      } else {
        await saveRetainedAudioBlob({
          recordingId: item.recordingId,
          meetingId: activeMeetingId,
          fileName: item.file.name,
          mimeType: item.file.type || 'audio/unknown',
          blob: item.file,
        });
        setImportedFiles((prev) =>
          prev.map((f) =>
            f.localId === item.localId ? { ...f, retainedLocally: true } : f
          )
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao atualizar retenção local do áudio.'
      );
    }
  };

  const validateMeetingForm = (): boolean => {
    if (!title.trim()) {
      setError('Informe um título para a reunião antes de salvar ou iniciar.');
      return false;
    }
    if (!scheduledAt) {
      setError('Informe a data e hora original da reunião.');
      return false;
    }
    return true;
  };

  const ensurePersistedMeeting = async (
    initialStatus: MeetingStatus,
    startIso?: string
  ): Promise<{ meetingId: string; currentFiles: ImportedQueueFileItem[] } | null> => {
    if (!validateMeetingForm()) return null;
    setError(null);
    setSaving(true);

    try {
      if (activeMeetingId) {
        await updateMeeting({
          id: activeMeetingId,
          title,
          objective,
          agenda: agendaItems,
          modality,
          scheduledAt: new Date(scheduledAt).toISOString(),
          locationOrLink,
          status: initialStatus,
          startedAt: startIso ?? startedAtIso,
          durationSeconds: elapsedSeconds,
        });
        return { meetingId: activeMeetingId, currentFiles: importedFiles };
      }

      const recordingDrafts: RecordingMetadataDraft[] = importedFiles.map(
        (item, idx) => ({
          id: item.recordingId ?? item.localId,
          fileName: item.file.name,
          mimeType: item.file.type || 'audio/unknown',
          sizeBytes: item.file.size,
          durationSeconds: item.durationSeconds,
          orderIndex: idx,
          codecInfo: item.codecInfo,
          hasRetainedBlob: retainAudioAuthorized,
          status: item.status,
        })
      );

      const bundle = await createMeeting({
        title,
        objective,
        agenda: agendaItems,
        modality,
        scheduledAt: new Date(scheduledAt).toISOString(),
        locationOrLink,
        participants,
        recordingFiles: recordingDrafts,
        status: initialStatus,
        importStatus:
          modality === MeetingModality.IMPORTACAO ? 'pendente' : undefined,
        startedAt: startIso,
        durationSeconds: elapsedSeconds,
        autoCreateCalendarEvent: autoCalendar,
      });

      const updatedFiles = importedFiles.map((item, idx) => {
        const persisted = bundle.recordingFiles[idx];
        return {
          ...item,
          recordingId: persisted?.id ?? item.localId,
          retainedLocally: retainAudioAuthorized,
        };
      });

      if (retainAudioAuthorized) {
        for (const item of updatedFiles) {
          if (item.recordingId) {
            await saveRetainedAudioBlob({
              recordingId: item.recordingId,
              meetingId: bundle.meeting.id,
              fileName: item.file.name,
              mimeType: item.file.type || 'audio/unknown',
              blob: item.file,
            });
          }
        }
      }

      setActiveMeetingId(bundle.meeting.id);
      setParticipants(
        bundle.participants.map((p) => ({
          id: p.id,
          name: p.name,
          role: p.role,
          email: p.email,
        }))
      );
      setImportedFiles(updatedFiles);

      return { meetingId: bundle.meeting.id, currentFiles: updatedFiles };
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar a reunião no IndexedDB.'
      );
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMsg(null);
    const res = await ensurePersistedMeeting(sessionStatus);
    if (res) {
      setSuccessMsg('Reunião salva localmente com sucesso.');
    }
  };

  const handleRequestStartImport = () => {
    setError(null);
    setSuccessMsg(null);
    if (importedFiles.length === 0) {
      setError('Selecione ao menos um arquivo de áudio ou vídeo antes de transcrever.');
      return;
    }
    if (!validateMeetingForm()) return;
    if (cloudBlockedOffline) {
      setError(
        'Sem conexão com a internet: mantenha os arquivos preparados localmente ou configure um provedor local Faster-Whisper em Configurações.'
      );
      return;
    }
    setImportConsentChecked(false);
    setImportConsentOpen(true);
  };

  const runImportQueue = async (retryFailedOnly: boolean) => {
    const persisted = await ensurePersistedMeeting(MeetingStatus.EM_ANDAMENTO);
    if (!persisted) return;

    setSessionStatus(MeetingStatus.EM_ANDAMENTO);
    setQueueRunning(true);
    setQueueCancelRequested(false);
    setError(null);

    const controller = new AbortController();
    importAbortRef.current = controller;

    const provider = createRecordedProvider(recordedProviderId);
    const queue = new RecordedImportQueue(2);
    const latestFilesState = [...persisted.currentFiles];

    const result = await queue.processItems({
      meetingId: persisted.meetingId,
      items: latestFilesState,
      provider,
      autoDetectLanguage,
      signal: controller.signal,
      retryFailedOnly,
      callbacks: {
        onFileUpdate: (localId, patch) => {
          const idx = latestFilesState.findIndex((f) => f.localId === localId);
          if (idx >= 0) {
            latestFilesState[idx] = { ...latestFilesState[idx], ...patch };
          }
          setImportedFiles((prev) =>
            prev.map((f) => (f.localId === localId ? { ...f, ...patch } : f))
          );

          const recId = latestFilesState[idx]?.recordingId;
          if (recId) {
            void updateRecordingFile(recId, {
              status: patch.status,
              durationSeconds: patch.durationSeconds,
              codecInfo: patch.codecInfo,
              errorMessage: patch.errorMessage,
            }).catch(() => {});
          }
        },
        onSegmentsReady: async (normalizedSegments) => {
          const createdList: TranscriptSegment[] = [];
          for (const seg of normalizedSegments) {
            const tsSeconds =
              seg.startMs !== undefined
                ? Math.floor(seg.startMs / 1000)
                : seg.fileStartMs !== undefined
                  ? Math.floor(seg.fileStartMs / 1000)
                  : 0;
            const saved = await addTranscriptSegment({
              id: seg.id,
              meetingId: persisted.meetingId,
              sourceFileId: seg.sourceFileId,
              chunkId: seg.chunkId,
              speakerName:
                seg.segmentType === 'inaudivel'
                  ? 'Trecho inaudível'
                  : seg.speakerId ?? 'Locutor não identificado',
              text: seg.text,
              timestampSeconds: tsSeconds,
              source: TranscriptSource.IMPORTACAO_GRAVACAO,
              status: 'final',
              provider: seg.provider,
              startMs: seg.startMs,
              endMs: seg.endMs,
              fileStartMs: seg.fileStartMs,
              fileEndMs: seg.fileEndMs,
              speakerId: seg.speakerId,
              segmentType: seg.segmentType ?? 'fala',
            });
            createdList.push(saved);
          }

          setSegments((prev) => {
            const existingIds = new Set(prev.map((s) => s.id));
            const filteredNew = createdList.filter((c) => !existingIds.has(c.id));
            return [...prev, ...filteredNew].sort((a, b) => {
              const aMs = a.startMs ?? a.timestampSeconds * 1000;
              const bMs = b.startMs ?? b.timestampSeconds * 1000;
              return aMs - bMs;
            });
          });
        },
        onFailureMarker: async (marker) => {
          const saved = await addTranscriptSegment({
            meetingId: persisted.meetingId,
            sourceFileId: marker.sourceFileId,
            chunkId: marker.chunkId,
            speakerName: 'Falha parcial',
            text: marker.text,
            timestampSeconds: Math.floor(
              (marker.meetingTimelineMs ?? marker.fileStartMs ?? 0) / 1000
            ),
            source: TranscriptSource.IMPORTACAO_GRAVACAO,
            status: 'final',
            provider: recordedProviderId,
            startMs: marker.meetingTimelineMs,
            fileStartMs: marker.fileStartMs,
            segmentType: 'falha_parcial',
          });
          setSegments((prev) => [...prev, saved]);
        },
      },
    });

    setQueueRunning(false);
    importAbortRef.current = null;

    const totalKnownDurationSec = latestFilesState.reduce(
      (acc, f) => acc + (f.durationSeconds ?? 0),
      0
    );
    const importStatus: 'parcial' | 'completa' =
      result.hasAnyFailure || result.wasCancelled ? 'parcial' : 'completa';

    await updateMeeting({
      id: persisted.meetingId,
      status: MeetingStatus.CONCLUIDA,
      importStatus,
      endedAt: new Date().toISOString(),
      durationSeconds: totalKnownDurationSec,
    });
    setSessionStatus(MeetingStatus.CONCLUIDA);
    setElapsedSeconds(totalKnownDurationSec);

    if (importStatus === 'parcial') {
      setError(
        'Importação concluída parcialmente: há trechos ou arquivos com falha ou cancelados. Você pode tentar novamente apenas os itens com falha.'
      );
    } else {
      setSuccessMsg(
        'Gravações processadas e transcrição consolidada salva no Histórico.'
      );
    }
  };

  const handleConfirmImportConsent = async () => {
    if (!importConsentChecked) return;
    setImportConsentOpen(false);
    await runImportQueue(false);
  };

  const handleCancelImportQueue = () => {
    if (!queueRunning) return;
    setQueueCancelRequested(true);
    importAbortRef.current?.abort();
  };

  const handleSeekAudioToSegment = (seg: TranscriptSegment) => {
    const targetFileId = seg.sourceFileId;
    if (!targetFileId) return;
    const targetItem = importedFiles.find(
      (f) => (f.recordingId ?? f.localId) === targetFileId
    );
    if (!targetItem?.objectUrl) return;

    setActivePlaybackFileId(targetFileId);
    const seekSec =
      typeof seg.fileStartMs === 'number'
        ? seg.fileStartMs / 1000
        : seg.timestampSeconds;

    window.setTimeout(() => {
      const audioEl = audioPlayerRef.current;
      if (audioEl) {
        audioEl.currentTime = Math.max(0, seekSec);
        void audioEl.play().catch(() => {});
      }
    }, 60);
  };

  const startLiveAudioAndStrategy = async (meetingId: string) => {
    if (effectiveAudioMode === AudioSourceMode.NENHUM) return;

    await teardownLiveSession();
    setLiveStatus(ProviderConnectionStatus.CONECTANDO);

    const strategy = createTranscriptionProvider(configuredProviderId);
    providerRef.current = strategy;

    const unsubResult = strategy.onResult(async (normalized) => {
      if (normalized.status === 'parcial') {
        if (utteranceStartSecRef.current === null) {
          utteranceStartSecRef.current = elapsedRef.current;
        }
        setInterimSegment(normalized);
        return;
      }

      const knownTimestampSec =
        utteranceStartSecRef.current ?? elapsedRef.current;
      utteranceStartSecRef.current = null;
      setInterimSegment(null);

      const safeSpeakerLabel = normalized.speakerId
        ? normalized.speakerId
        : 'Locutor não identificado';

      try {
        const saved = await addTranscriptSegment({
          id: normalized.id,
          meetingId,
          speakerName: safeSpeakerLabel,
          text: normalized.text,
          timestampSeconds: knownTimestampSec,
          source: TranscriptSource.TRANSCRICAO_AO_VIVO,
          status: 'final',
          provider: normalized.provider,
          startMs: normalized.startMs,
          endMs: normalized.endMs,
          speakerId: normalized.speakerId,
        });
        setSegments((prev) => {
          if (prev.some((item) => item.id === saved.id)) return prev;
          return [...prev, saved];
        });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Erro ao persistir segmento transcrito.'
        );
      }
    });

    const unsubError = strategy.onError((err) => {
      setLiveStatus(err.status);
      setError(err.message);
      if (
        err.status === ProviderConnectionStatus.COTA_ESGOTADA ||
        err.status === ProviderConnectionStatus.NAO_CONFIGURADO
      ) {
        audioEngineRef.current?.stop().catch(() => {});
        setCaptureActive(false);
        setAudioLevel(0);
      }
    });

    const unsubStatus =
      strategy.onStatusChange?.((status) => {
        setLiveStatus(status);
      }) ?? (() => {});

    const unsubGap =
      strategy.onGap?.((gap) => {
        setCaptureGaps((prev) => {
          const exists = prev.some((g) => g.id === gap.id);
          if (exists) {
            return prev.map((g) => (g.id === gap.id ? gap : g));
          }
          return [...prev, gap];
        });
      }) ?? (() => {});

    unsubsRef.current = [unsubResult, unsubError, unsubStatus, unsubGap];

    try {
      await strategy.start({
        meetingId,
        language: 'pt-BR',
        autoDetectLanguage,
      });

      const engine = new AudioCaptureEngine();
      audioEngineRef.current = engine;
      const info = await engine.start(effectiveAudioMode, {
        onAudioChunk: (pcm16kBase64) => {
          strategy.sendAudio(pcm16kBase64);
        },
        onLevel: (level) => {
          setAudioLevel(level);
        },
        onTrackEnded: (endedSource) => {
          const label =
            endedSource === 'aba_compartilhada'
              ? 'Compartilhamento de áudio da aba encerrado pelo navegador.'
              : 'Faixa de áudio do microfone interrompida pelo dispositivo.';
          setCaptureGaps((prev) => [
            ...prev,
            {
              id: generateId('gap'),
              startedAt: new Date().toISOString(),
              reason: label,
            },
          ]);
          setError(
            `${label} Os segmentos finais anteriores foram preservados.`
          );
          setAudioLevel(0);
          setCaptureActive(false);
        },
      });

      setCaptureInfo(info);
      setCaptureActive(true);
      setLiveStatus(ProviderConnectionStatus.PRONTO);
    } catch (err) {
      await teardownLiveSession();
      const message =
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar captura ou sessão de transcrição.';
      setError(message);
      setCaptureGaps((prev) => [
        ...prev,
        {
          id: generateId('gap'),
          startedAt: new Date().toISOString(),
          endedAt: new Date().toISOString(),
          reason: message,
        },
      ]);
      if (providerDescriptor) {
        setLiveStatus(
          providerDescriptor.id === TranscriptionProviderId.GEMINI_LIVE
            ? ProviderConnectionStatus.INDISPONIVEL
            : providerDescriptor.status
        );
      }
    }
  };

  const canSwitchProviderInCurrentSession =
    !activeMeetingId && sessionStatus === MeetingStatus.AGENDADA;

  const handleOpenSwitchProviderModal = () => {
    if (!canSwitchProviderInCurrentSession) {
      setError(
        'A troca de fornecedor é permitida apenas em uma nova sessão antes do início, mediante autorização explícita.'
      );
      return;
    }
    setSwitchTargetProviderId(configuredProviderId);
    setSwitchAuthorizedChecked(false);
    setSwitchModalOpen(true);
  };

  const handleConfirmProviderSwitch = async () => {
    if (!canSwitchProviderInCurrentSession || !switchAuthorizedChecked) return;
    const chosen =
      liveProvidersCatalog.find((p) => p.id === switchTargetProviderId) ?? null;
    if (!chosen) return;
    if (
      chosen.status === ProviderConnectionStatus.NAO_CONFIGURADO ||
      chosen.status === ProviderConnectionStatus.INDISPONIVEL
    ) {
      setError(
        `${chosen.name} está ${PROVIDER_STATUS_LABELS[chosen.status].toLowerCase()} no servidor. Configure as credenciais ou servidor próprio antes de selecioná-lo.`
      );
      return;
    }

    try {
      await saveProviderSettings({
        transcriptionProviderId: chosen.id,
        autoDetectLanguage: chosen.supportsAutoDetect ? autoDetectLanguage : false,
      });
    } catch {
      // mantém seleção da nova sessão em memória mesmo se persistência opcional falhar
    }

    setConfiguredProviderId(chosen.id);
    setProviderDescriptor(chosen);
    setLiveStatus(chosen.status);
    if (!chosen.supportsAutoDetect) {
      setAutoDetectLanguage(false);
    }
    setSwitchModalOpen(false);
    setError(null);
    setSuccessMsg(
      `Fornecedor autorizado para esta nova sessão: ${chosen.name} (${chosen.model}).`
    );
  };

  const handleClickStartLive = async () => {
    setSuccessMsg(null);
    if (!validateMeetingForm()) return;

    if (effectiveAudioMode !== AudioSourceMode.NENHUM) {
      if (
        liveStatus === ProviderConnectionStatus.NAO_CONFIGURADO ||
        liveStatus === ProviderConnectionStatus.INDISPONIVEL ||
        liveStatus === ProviderConnectionStatus.COTA_ESGOTADA
      ) {
        setError(
          `Não é possível iniciar captura com ${providerDescriptor?.name ?? configuredProviderId}: status atual "${PROVIDER_STATUS_LABELS[liveStatus]}". Não há troca automática de fornecedor nem simulação.`
        );
        return;
      }
      setConsentChecked(false);
      setConsentModalOpen(true);
      return;
    }

    await executeStartSession(false);
  };

  const executeStartSession = async (withAudioCapture: boolean) => {
    const nowIso = new Date().toISOString();
    const res = await ensurePersistedMeeting(MeetingStatus.EM_ANDAMENTO, nowIso);
    if (!res) return;

    setStartedAtIso(nowIso);
    setSessionStatus(MeetingStatus.EM_ANDAMENTO);
    setSuccessMsg('Sessão iniciada e registrada no armazenamento local.');

    if (withAudioCapture) {
      await startLiveAudioAndStrategy(res.meetingId);
    }
  };

  const handleConfirmConsentAndStart = async () => {
    if (!consentChecked) return;
    setConsentModalOpen(false);
    await executeStartSession(true);
  };

  const handlePauseSession = async () => {
    if (!activeMeetingId) return;
    setError(null);
    try {
      audioEngineRef.current?.pause();
      setAudioLevel(0);
      await providerRef.current?.pause();
      await updateMeeting({
        id: activeMeetingId,
        status: MeetingStatus.PAUSADA,
        durationSeconds: elapsedSeconds,
      });
      setSessionStatus(MeetingStatus.PAUSADA);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao pausar sessão.');
    }
  };

  const handleResumeSession = async () => {
    if (!activeMeetingId) return;
    setError(null);
    try {
      audioEngineRef.current?.resume();
      await providerRef.current?.resume();
      await updateMeeting({
        id: activeMeetingId,
        status: MeetingStatus.EM_ANDAMENTO,
        durationSeconds: elapsedSeconds,
      });
      setSessionStatus(MeetingStatus.EM_ANDAMENTO);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao retomar sessão.');
    }
  };

  const handleManualReconnect = async () => {
    const provider = providerRef.current as
      | (ITranscriptionProvider & { reconnectNow?: () => Promise<void> })
      | null;
    if (!provider || typeof provider.reconnectNow !== 'function') return;
    setError(null);
    try {
      await provider.reconnectNow();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Falha ao reconectar sessão.'
      );
    }
  };

  const handleEndSession = async () => {
    if (!activeMeetingId) return;
    setError(null);
    setFinalizingSession(true);
    const endedAt = new Date().toISOString();
    try {
      await teardownLiveSession();
      await updateMeeting({
        id: activeMeetingId,
        title,
        objective,
        agenda: agendaItems,
        modality,
        scheduledAt: new Date(scheduledAt).toISOString(),
        locationOrLink,
        status: MeetingStatus.CONCLUIDA,
        endedAt,
        durationSeconds: elapsedSeconds,
      });
      setSessionStatus(MeetingStatus.CONCLUIDA);
      setSuccessMsg(
        'Reunião encerrada, faixas de áudio liberadas e transcrição salva no histórico.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao encerrar reunião.');
    } finally {
      setFinalizingSession(false);
    }
  };

  const handleAddSegment = async () => {
    if (!segmentText.trim()) {
      setError('Digite o conteúdo do trecho antes de registrar.');
      return;
    }
    const res = activeMeetingId
      ? { meetingId: activeMeetingId }
      : await ensurePersistedMeeting(sessionStatus);
    if (!res) return;

    setError(null);
    try {
      const matchedParticipant = participants.find(
        (p) => p.name.toLowerCase() === speakerName.trim().toLowerCase()
      );
      const seg = await addTranscriptSegment({
        meetingId: res.meetingId,
        participantId: matchedParticipant?.id,
        speakerName: speakerName.trim() || 'Participante',
        text: segmentText,
        timestampSeconds: elapsedSeconds,
        source: TranscriptSource.MANUAL,
        status: 'final',
      });
      setSegments((prev) => [...prev, seg]);
      setSegmentText('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao registrar trecho de transcrição.'
      );
    }
  };

  const handleStartEditSegment = (seg: TranscriptSegment) => {
    setEditingSegId(seg.id);
    setEditingSegSpeaker(seg.speakerName);
    setEditingSegText(seg.text);
  };

  const handleSaveEditSegment = async () => {
    if (!editingSegId || !editingSegText.trim()) return;
    setError(null);
    try {
      const updated = await updateTranscriptSegment({
        id: editingSegId,
        speakerName: editingSegSpeaker,
        text: editingSegText,
      });
      setSegments((prev) =>
        prev.map((s) => (s.id === updated.id ? updated : s))
      );
      setEditingSegId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao editar segmento.');
    }
  };

  const handleRemoveSegment = async (segmentId: string) => {
    try {
      await deleteTranscriptSegment(segmentId);
      setSegments((prev) => prev.filter((s) => s.id !== segmentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover trecho.');
    }
  };

  const handleResetForm = async () => {
    await teardownLiveSession();
    importAbortRef.current?.abort();
    for (const f of importedFiles) {
      if (f.objectUrl) {
        URL.revokeObjectURL(f.objectUrl);
        objectUrlsRef.current.delete(f.objectUrl);
      }
    }
    setActiveMeetingId(null);
    setTitle('');
    setObjective('');
    setAgendaItems([]);
    setAgendaInput('');
    setParticipants([]);
    setImportedFiles([]);
    setActivePlaybackFileId(null);
    setSegments([]);
    setCaptureGaps([]);
    setElapsedSeconds(0);
    setStartedAtIso(undefined);
    setSessionStatus(MeetingStatus.AGENDADA);
    setScheduledAt(toLocalDateTimeInputValue());
    setLocationOrLink('');
    setError(null);
    setSuccessMsg(null);
    if (providerDescriptor) {
      setLiveStatus(providerDescriptor.status);
    }
  };

  const importFilesTotalChunks = importedFiles.reduce(
    (acc, f) => acc + f.totalChunks,
    0
  );
  const importFilesCompletedChunks = importedFiles.reduce(
    (acc, f) => acc + f.completedChunks,
    0
  );

  return (
    <div className="space-y-6">
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {successMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#16271F] border border-[#244B37] text-sm text-emerald-300">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
          {activeMeetingId && onMeetingCreatedOrFinished && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onMeetingCreatedOrFinished(activeMeetingId, 'ata')}
                className="px-2.5 py-1 rounded bg-[#6366F1] hover:bg-[#5558E3] text-xs font-medium text-white whitespace-nowrap transition-colors"
              >
                Gerar ata e revisar
              </button>
              <button
                type="button"
                onClick={() => onMeetingCreatedOrFinished(activeMeetingId)}
                className="text-xs font-medium text-emerald-200 underline hover:text-white whitespace-nowrap"
              >
                Abrir no histórico
              </button>
            </div>
          )}
        </div>
      )}

      {!isOnline && (
        <div className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-[#241E15] border border-[#523F20] text-xs text-amber-200">
          <WifiOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Modo offline detectado: você pode cadastrar dados, selecionar e ouvir gravações localmente, porém provedores em nuvem permanecem indisponíveis até restabelecer a conexão.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Meeting Form + Independent Recording File Import */}
        <form
          onSubmit={handleSaveDraft}
          className="xl:col-span-7 space-y-6 rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#242833]">
            <div>
              <h2 className="text-base font-semibold text-[#ECEEF2]">
                Dados da reunião
              </h2>
              <p className="text-xs text-[#9CA3B4]">
                Preencha contexto, pauta, modalidade e participantes
              </p>
            </div>
            {activeMeetingId && (
              <button
                type="button"
                onClick={handleResetForm}
                disabled={queueRunning}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2E3340] text-xs font-medium text-[#9CA3B4] hover:text-white hover:bg-[#222630] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Limpar para nova</span>
              </button>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="meeting-title"
                className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
              >
                Título da reunião *
              </label>
              <input
                id="meeting-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Alinhamento semanal de produto"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div>
              <label
                htmlFor="meeting-objective"
                className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
              >
                Objetivo
              </label>
              <textarea
                id="meeting-objective"
                rows={2}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                placeholder="Descreva o resultado esperado ao final do encontro"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            {/* Modality Selector (Presencial, Online, Importar gravação) */}
            <div>
              <span className="block text-xs font-medium text-[#C5CBD8] mb-1.5">
                Modalidade
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-1 rounded-lg bg-[#121419] border border-[#2A2E38]">
                {(
                  [
                    {
                      value: MeetingModality.PRESENCIAL,
                      label: MODALITY_LABELS[MeetingModality.PRESENCIAL],
                      icon: MapPin,
                    },
                    {
                      value: MeetingModality.ONLINE,
                      label: MODALITY_LABELS[MeetingModality.ONLINE],
                      icon: Video,
                    },
                    {
                      value: MeetingModality.IMPORTACAO,
                      label: 'Importar gravação',
                      icon: Upload,
                    },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = modality === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={
                        queueRunning ||
                        sessionStatus === MeetingStatus.EM_ANDAMENTO ||
                        sessionStatus === MeetingStatus.PAUSADA
                      }
                      onClick={() => setModality(opt.value)}
                      className={`flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-60 ${
                        active
                          ? 'bg-[#6366F1] text-white'
                          : 'text-[#9CA3B4] hover:text-[#ECEEF2] hover:bg-[#1C1F27]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="meeting-date"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  {modality === MeetingModality.IMPORTACAO
                    ? 'Data original da reunião *'
                    : 'Data e hora *'}
                </label>
                <input
                  id="meeting-date"
                  type="datetime-local"
                  required
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] tabular-nums focus:outline-none focus:border-[#6366F1]"
                />
              </div>

              <div>
                <label
                  htmlFor="meeting-location"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  {modality === MeetingModality.PRESENCIAL
                    ? 'Sala ou endereço'
                    : modality === MeetingModality.ONLINE
                      ? 'Link da videoconferência'
                      : 'Origem dos arquivos (ex.: WhatsApp, Zoom)'}
                </label>
                <input
                  id="meeting-location"
                  type="text"
                  value={locationOrLink}
                  onChange={(e) => setLocationOrLink(e.target.value)}
                  placeholder={
                    modality === MeetingModality.PRESENCIAL
                      ? 'Ex.: Sala de Reuniões 3B'
                      : modality === MeetingModality.ONLINE
                        ? 'https://meet.exemplo.com/sala'
                        : 'Ex.: Áudio exportado do WhatsApp / Meet'
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
              </div>
            </div>

            {/* Pauta */}
            <div className="space-y-2.5 pt-2 border-t border-[#242833]">
              <label
                htmlFor="agenda-item-input"
                className="block text-xs font-medium text-[#C5CBD8]"
              >
                Pauta da reunião
              </label>
              <div className="flex gap-2">
                <input
                  id="agenda-item-input"
                  type="text"
                  value={agendaInput}
                  onChange={(e) => setAgendaInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddAgendaItem();
                    }
                  }}
                  placeholder="Adicionar tópico à pauta"
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <button
                  type="button"
                  onClick={handleAddAgendaItem}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              </div>
              {agendaItems.length > 0 && (
                <ul className="space-y-1.5">
                  {agendaItems.map((item, idx) => (
                    <li
                      key={`${item}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#13151B] border border-[#242833] text-sm"
                    >
                      <span className="text-[#D6DAE4] truncate">
                        <span className="text-[#6B7285] font-mono mr-2 tabular-nums">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        {item}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveAgendaItem(idx)}
                        aria-label={`Remover tópico ${item}`}
                        className="text-[#7D8597] hover:text-red-400 transition-colors p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Participantes manuais */}
            <div className="space-y-2.5 pt-2 border-t border-[#242833]">
              <span className="block text-xs font-medium text-[#C5CBD8]">
                Participantes (cadastro manual)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={partName}
                  onChange={(e) => setPartName(e.target.value)}
                  placeholder="Nome completo"
                  aria-label="Nome do participante"
                  className="px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <input
                  type="text"
                  value={partRole}
                  onChange={(e) => setPartRole(e.target.value)}
                  placeholder="Cargo / função (opcional)"
                  aria-label="Cargo do participante"
                  className="px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <div className="flex gap-2">
                  <input
                    type="email"
                    value={partEmail}
                    onChange={(e) => setPartEmail(e.target.value)}
                    placeholder="E-mail (opcional)"
                    aria-label="E-mail do participante"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                  />
                  <button
                    type="button"
                    onClick={handleAddParticipant}
                    aria-label="Adicionar participante"
                    className="inline-flex items-center justify-center px-3 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-[#ECEEF2] transition-colors shrink-0"
                  >
                    <UserPlus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {participants.length > 0 && (
                <div className="divide-y divide-[#242833] rounded-lg border border-[#242833] bg-[#13151B]">
                  {participants.map((p, idx) => (
                    <div
                      key={p.id ?? `${p.name}-${idx}`}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-[#ECEEF2]">{p.name}</span>
                        {(p.role || p.email) && (
                          <span className="text-xs text-[#8D95A8] ml-2">
                            {[p.role, p.email].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveParticipant(idx)}
                        aria-label={`Remover participante ${p.name}`}
                        className="text-[#7D8597] hover:text-red-400 transition-colors p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Drag-and-drop Upload & Queue Management */}
            <div className="space-y-3 pt-2 border-t border-[#242833]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#C5CBD8]">
                  Arquivos de gravação (áudio ou vídeo com faixa de áudio)
                </span>
                <span className="text-[11px] text-[#7D8597] tabular-nums">
                  MP3, WAV, M4A, OGG/OPUS (WhatsApp), MP4, WEBM · Máx.{' '}
                  {recordedCapabilities?.maxUploadMb ?? 200} MB
                </span>
              </div>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleFileSelection(e.dataTransfer.files);
                }}
                className={`rounded-lg border border-dashed p-5 text-center space-y-2.5 ${
                  modality === MeetingModality.IMPORTACAO
                    ? 'border-[#6366F1]/70 bg-[#171926]'
                    : 'border-[#323848] bg-[#13151B]'
                }`}
              >
                <FileAudio className="w-6 h-6 text-[#8E92FF] mx-auto" />
                <div className="text-xs text-[#B8BFCE]">
                  Arraste múltiplos arquivos de gravação ou selecione manualmente do dispositivo. Nunca acessamos contas do WhatsApp automaticamente.
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".mp3,.wav,.m4a,.ogg,.opus,.mp4,.webm,.aac,.mpeg,audio/*,video/mp4,video/webm"
                    onChange={(e) => void handleFileSelection(e.target.files)}
                    className="hidden"
                    id="recording-file-input"
                  />
                  <label
                    htmlFor="recording-file-input"
                    className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] cursor-pointer transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Selecionar arquivo(s)</span>
                  </label>
                </div>
              </div>

              {importedFiles.length > 0 && (
                <div className="space-y-3">
                  {/* Lista ordenada de arquivos */}
                  <div className="divide-y divide-[#242833] rounded-lg border border-[#242833] bg-[#13151B]">
                    {importedFiles.map((item, idx) => (
                      <div
                        key={item.localId}
                        className="px-3.5 py-3 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] text-[#8E92FF] tabular-nums">
                                #{String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="font-medium text-[#ECEEF2] truncate">
                                {item.file.name}
                              </span>
                            </div>
                            <p className="text-[#8D95A8] tabular-nums">
                              {formatBytes(item.file.size)}
                              {item.durationSeconds !== undefined &&
                                ` · ${formatDuration(item.durationSeconds)}`}
                              {item.codecInfo && ` · ${item.codecInfo}`}
                              {' · '}
                              <span
                                className={
                                  item.status === RecordingStatus.CONCLUIDO
                                    ? 'text-emerald-400 font-medium'
                                    : item.status === RecordingStatus.ERRO ||
                                        item.status === RecordingStatus.INCOMPATIVEL ||
                                        item.status === RecordingStatus.PARCIAL
                                      ? 'text-amber-400 font-medium'
                                      : item.status === RecordingStatus.PREPARANDO ||
                                          item.status === RecordingStatus.TRANSCREVENDO
                                        ? 'text-[#A5A8FF] font-medium'
                                        : 'text-[#9CA3B4]'
                                }
                              >
                                {RECORDING_STATUS_LABELS[item.status]}
                              </span>
                            </p>
                            <p className="text-[11px] text-[#7D8597]">
                              {item.stageLabel}
                            </p>
                            {item.errorMessage && (
                              <p className="text-[11px] text-red-400">
                                {item.errorMessage}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setActivePlaybackFileId(
                                  item.recordingId ?? item.localId
                                )
                              }
                              aria-label={`Ouvir ${item.file.name}`}
                              className="p-1.5 rounded text-[#9CA3B4] hover:text-[#ECEEF2] hover:bg-[#1E222C]"
                              title="Ouvir no reprodutor"
                            >
                              <Headphones className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={queueRunning || idx === 0}
                              onClick={() => void handleMoveRecording(idx, -1)}
                              aria-label="Mover para cima"
                              className="p-1.5 rounded text-[#9CA3B4] hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={
                                queueRunning || idx === importedFiles.length - 1
                              }
                              onClick={() => void handleMoveRecording(idx, 1)}
                              aria-label="Mover para baixo"
                              className="p-1.5 rounded text-[#9CA3B4] hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={queueRunning}
                              onClick={() => void handleRemoveRecording(idx)}
                              aria-label={`Remover arquivo ${item.file.name}`}
                              className="p-1.5 rounded text-[#7D8597] hover:text-red-400 disabled:opacity-30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {activeMeetingId && item.recordingId && (
                          <div className="flex items-center justify-between pt-1.5 border-t border-[#1F232D] text-[11px]">
                            <span className="text-[#7D8597]">
                              {item.retainedLocally
                                ? 'Retido localmente no navegador (mediante sua autorização)'
                                : 'Sem cópia bruta salva no navegador'}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleToggleRetainForFile(item)}
                              className="text-[#A5A8FF] hover:text-white underline"
                            >
                              {item.retainedLocally
                                ? 'Remover áudio salvo'
                                : 'Autorizar retenção local'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Audio Preview / Seek Player */}
                  {activePlaybackItem?.objectUrl && (
                    <div className="rounded-lg bg-[#13151B] border border-[#242833] p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-[#9CA3B4]">
                        <span className="truncate">
                          Reprodução local:{' '}
                          <strong className="text-[#ECEEF2]">
                            {activePlaybackItem.file.name}
                          </strong>
                        </span>
                        <span>Clique em um horário na transcrição para saltar</span>
                      </div>
                      <audio
                        ref={audioPlayerRef}
                        controls
                        src={activePlaybackItem.objectUrl}
                        className="w-full h-9"
                      />
                    </div>
                  )}

                  {/* Local Retention Preference */}
                  <label className="flex items-start gap-2.5 text-xs text-[#9CA3B4] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={retainAudioAuthorized}
                      onChange={(e) => setRetainAudioAuthorized(e.target.checked)}
                      className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                    />
                    <span>
                      Autorizar retenção opcional do arquivo original no IndexedDB para ouvir novamente no Histórico (padrão desativado).
                    </span>
                  </label>
                </div>
              )}

              {modality !== MeetingModality.IMPORTACAO && (
                <FeatureNotice
                  title="Importação de gravações também disponível na modalidade dedicada"
                  description="Ao selecionar arquivos aqui, você pode mudar para a modalidade 'Importar gravação' acima para extrair apenas o áudio no servidor e transcrever sem usar o microfone."
                />
              )}
            </div>

            {!activeMeetingId && (
              <label className="flex items-center gap-2.5 pt-2 text-xs text-[#B8BFCE] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCalendar}
                  onChange={(e) => setAutoCalendar(e.target.checked)}
                  className="rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                />
                <span>Criar evento correspondente automaticamente na Agenda local</span>
              </label>
            )}
          </div>

          <div className="pt-4 border-t border-[#242833] flex items-center justify-end gap-3">
            <button
              type="submit"
              disabled={saving || queueRunning}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{activeMeetingId ? 'Atualizar reunião' : 'Salvar reunião'}</span>
            </button>
          </div>
        </form>

        {/* Right: Transcription & Session/Import Panel */}
        <section
          aria-label="Painel de transcrição e controle de sessão"
          className="xl:col-span-5 space-y-5 rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6"
        >
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#242833]">
            <div>
              <h2 className="text-base font-semibold text-[#ECEEF2]">
                {modality === MeetingModality.IMPORTACAO
                  ? 'Processamento de gravações'
                  : 'Painel de transcrição'}
              </h2>
              <p className="text-xs text-[#9CA3B4]">
                Sessão: {MEETING_STATUS_LABELS[sessionStatus]}
              </p>
            </div>
            <div className="font-mono text-xl font-semibold text-[#ECEEF2] tabular-nums">
              {formatDuration(elapsedSeconds)}
            </div>
          </div>

          {modality === MeetingModality.IMPORTACAO ? (
            /* MODO IMPORTAÇÃO DE GRAVAÇÃO */
            <div className="space-y-4">
              <div className="rounded-lg bg-[#13151B] border border-[#242833] p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[#9CA3B4]">Provedor de gravações: </span>
                    <span className="font-medium text-[#ECEEF2]">
                      {recordedDescriptor?.name ?? 'Gemini (Gravações)'}
                    </span>
                    <span className="font-mono text-[#A5A8FF] ml-1.5">
                      {recordedDescriptor?.model ?? 'gemini-3.5-transcribe'}
                    </span>
                  </div>
                  {recordedDescriptor?.capabilities.isLocal && (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <HardDrive className="w-3.5 h-3.5" />
                      Local
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-[#8D95A8] leading-relaxed">
                  {recordedDescriptor?.capabilities.isLocal
                    ? 'Processamento local: o áudio não será enviado para nuvem externa.'
                    : 'Microfone desativado. Vídeos MP4/WEBM têm apenas a faixa de áudio extraída no servidor e dividida em trechos de até 5 min com sobreposição de 5s.'}
                </p>

                {recordedDescriptor && (
                  <div className="pt-2 border-t border-[#242833] flex flex-wrap gap-x-2 text-[11px] text-[#7D8597]">
                    <span>
                      Diarização:{' '}
                      {recordedDescriptor.capabilities.diarization ? 'Sim' : 'Não'}
                    </span>
                    <span>·</span>
                    <span>
                      Timestamps:{' '}
                      {recordedDescriptor.capabilities.timestamps ? 'Sim' : 'Não'}
                    </span>
                    <span>·</span>
                    <span>
                      Status: {PROVIDER_STATUS_LABELS[recordedDescriptor.status]}
                    </span>
                  </div>
                )}
              </div>

              {/* Progresso real da fila */}
              {queueRunning && (
                <div className="rounded-lg bg-[#13151B] border border-[#2D334A] p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[#ECEEF2]">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8E92FF]" />
                      {importFilesTotalChunks > 0
                        ? `Transcrevendo ${importFilesCompletedChunks}/${importFilesTotalChunks} trechos`
                        : 'Validando formato e extraindo áudio...'}
                    </span>
                    {importFilesTotalChunks > 0 && (
                      <span className="font-mono tabular-nums text-[#A5A8FF]">
                        {Math.round(
                          (importFilesCompletedChunks / importFilesTotalChunks) * 100
                        )}
                        %
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#1C1F27] overflow-hidden">
                    {importFilesTotalChunks > 0 ? (
                      <div
                        className="h-full bg-[#6366F1] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (importFilesCompletedChunks / importFilesTotalChunks) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    ) : (
                      <div className="h-full w-1/3 bg-[#6366F1] animate-pulse rounded-full" />
                    )}
                  </div>
                  {queueCancelRequested && (
                    <p className="text-[11px] text-amber-300">
                      Cancelando novos envios pendentes. Solicitações já enviadas podem não ser canceláveis no provedor.
                    </p>
                  )}
                </div>
              )}

              {/* Ações da fila de importação */}
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleRequestStartImport}
                  disabled={
                    queueRunning ||
                    saving ||
                    importedFiles.length === 0 ||
                    cloudBlockedOffline
                  }
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:bg-[#232732] disabled:text-[#60677A] text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {queueRunning ? 'Processando...' : 'Transcrever gravações'}
                  </span>
                </button>

                {queueRunning && (
                  <button
                    type="button"
                    onClick={handleCancelImportQueue}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs font-medium text-[#F8B4B4] transition-colors whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Cancelar novos envios</span>
                  </button>
                )}

                {!queueRunning && hasFailedImportItems && (
                  <button
                    type="button"
                    onClick={() => void runImportQueue(true)}
                    disabled={cloudBlockedOffline}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#2A1E15] border border-[#523F20] hover:bg-[#3A2A1D] text-xs font-medium text-amber-300 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Tentar novamente itens com falha</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* MODO AO VIVO (PRESENCIAL / ONLINE) */
            <>
              <div className="rounded-lg bg-[#13151B] border border-[#242833] p-3.5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 space-y-1">
                    <div>
                      <span className="text-[#9CA3B4]">Fornecedor: </span>
                      <span className="font-medium text-[#ECEEF2]">
                        {providerDescriptor?.name ?? 'Gemini (Gratuito)'}
                      </span>
                      <span className="font-mono text-[#A5A8FF] ml-1.5">
                        {providerDescriptor?.model ?? 'gemini-3.5-transcribe-live'}
                      </span>
                    </div>
                    {providerDescriptor && (
                      <div className="text-[11px] text-[#9CA3B4]">
                        Modo: <span className="text-[#D6DAE4]">{providerDescriptor.mode}</span>
                      </div>
                    )}
                    {canSwitchProviderInCurrentSession ? (
                      <button
                        type="button"
                        onClick={handleOpenSwitchProviderModal}
                        className="text-[11px] text-[#8E92FF] hover:text-white underline"
                      >
                        Trocar fornecedor nesta nova sessão (requer autorização)
                      </button>
                    ) : (
                      <div className="text-[11px] text-[#7D8597]">
                        Fornecedor fixado para esta sessão; troca permitida apenas em nova sessão com autorização.
                      </div>
                    )}
                  </div>
                  <span
                    className={`font-medium shrink-0 ${
                      liveStatus === ProviderConnectionStatus.PRONTO
                        ? 'text-emerald-400'
                        : liveStatus === ProviderConnectionStatus.CONECTANDO
                          ? 'text-[#8E92FF]'
                          : liveStatus === ProviderConnectionStatus.COTA_ESGOTADA
                            ? 'text-amber-400'
                            : liveStatus === ProviderConnectionStatus.INDISPONIVEL
                              ? 'text-red-400'
                              : 'text-[#9CA3B4]'
                    }`}
                  >
                    {PROVIDER_STATUS_LABELS[liveStatus]}
                  </span>
                </div>

                {(configuredProviderId === TranscriptionProviderId.GROQ_WHISPER_V3 ||
                  configuredProviderId ===
                    TranscriptionProviderId.GROQ_WHISPER_V3_TURBO) && (
                  <div className="rounded-md bg-[#191D29] border border-[#303752] px-3 py-2 text-[11px] text-[#C5CBD8]">
                    Operação <strong>por segmentos WAV (~7s · não streaming nativo)</strong>: arquivos WAV independentes com sobreposição de 1,2s, deduplicação e contexto incremental via servidor.
                  </div>
                )}

                {(configuredProviderId ===
                  TranscriptionProviderId.NVIDIA_NEMOTRON_ASR ||
                  configuredProviderId ===
                    TranscriptionProviderId.FASTER_WHISPER_REALTIMESTT) && (
                  <div className="rounded-md bg-[#191D29] border border-[#303752] px-3 py-2 text-[11px] text-[#C5CBD8]">
                    Conexão exclusiva com <strong>servidor próprio autenticado</strong> (sem simulação no navegador).
                  </div>
                )}

                <div className="space-y-2">
                  <span className="block text-[11px] font-medium text-[#9CA3B4]">
                    Fonte de áudio para captura explícita
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        AudioSourceMode.MICROFONE,
                        AudioSourceMode.ABA_COMPARTILHADA,
                        AudioSourceMode.AMBOS,
                        AudioSourceMode.NENHUM,
                      ] as AudioSourceMode[]
                    ).map((mode) => {
                      const selected = audioSourceMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          disabled={
                            sessionStatus === MeetingStatus.EM_ANDAMENTO ||
                            sessionStatus === MeetingStatus.PAUSADA
                          }
                          onClick={() => setAudioSourceMode(mode)}
                          className={`px-2.5 py-1.5 rounded-md text-xs font-medium text-left transition-colors truncate disabled:opacity-50 ${
                            selected
                              ? 'bg-[#6366F1]/20 border border-[#6366F1] text-[#D7D9FF]'
                              : 'bg-[#191C24] border border-[#262A36] text-[#9CA3B4] hover:text-[#ECEEF2]'
                          }`}
                        >
                          {AUDIO_SOURCE_LABELS[mode]}
                        </button>
                      );
                    })}
                  </div>
                  {(audioSourceMode === AudioSourceMode.ABA_COMPARTILHADA ||
                    audioSourceMode === AudioSourceMode.AMBOS) && (
                    <p className="text-[11px] text-[#8D95A8]">
                      Ao compartilhar aba, marque "Compartilhar áudio da guia". Nenhuma imagem da tela é capturada ou enviada.
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t border-[#242833] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 text-[#C5CBD8]">
                      {captureActive &&
                      sessionStatus === MeetingStatus.EM_ANDAMENTO ? (
                        <>
                          <Mic className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400 font-medium">
                            Capturando: {AUDIO_SOURCE_LABELS[effectiveAudioMode]}
                          </span>
                          {captureInfo && (
                            <span className="text-[11px] text-[#7D8597]">
                              ({captureInfo.pipeline})
                            </span>
                          )}
                        </>
                      ) : sessionStatus === MeetingStatus.PAUSADA ? (
                        <>
                          <Pause className="w-3.5 h-3.5 text-amber-400" />
                          <span className="text-amber-400">
                            Envio de áudio pausado
                          </span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="w-3.5 h-3.5 text-[#6B7285]" />
                          <span className="text-[#8D95A8]">Captura inativa</span>
                        </>
                      )}
                    </span>

                    <span className="font-mono text-[11px] text-[#9CA3B4] tabular-nums">
                      Nível: {audioLevel}%
                    </span>
                  </div>

                  <div
                    aria-label="Medidor real de nível de áudio"
                    className="h-1.5 w-full rounded-full bg-[#1C1F27] overflow-hidden"
                  >
                    <div
                      className="h-full bg-[#6366F1] transition-all duration-75"
                      style={{
                        width: `${Math.min(100, Math.max(0, audioLevel))}%`,
                      }}
                    />
                  </div>
                </div>

                {!isSecureMediaContext && (
                  <p className="text-[11px] text-amber-400">
                    Contexto seguro (HTTPS) necessário para captura de áudio em navegadores modernos. Teste fora do preview em HTTPS quando necessário.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleClickStartLive}
                  disabled={
                    saving ||
                    finalizingSession ||
                    sessionStatus === MeetingStatus.EM_ANDAMENTO ||
                    sessionStatus === MeetingStatus.PAUSADA ||
                    sessionStatus === MeetingStatus.CONCLUIDA
                  }
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:bg-[#232732] disabled:text-[#60677A] text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Iniciar</span>
                </button>

                <button
                  type="button"
                  onClick={handlePauseSession}
                  disabled={
                    finalizingSession ||
                    sessionStatus !== MeetingStatus.EM_ANDAMENTO
                  }
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#232732] hover:bg-[#2D3240] disabled:opacity-40 text-[#ECEEF2] text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pausar</span>
                </button>

                <button
                  type="button"
                  onClick={handleResumeSession}
                  disabled={
                    finalizingSession || sessionStatus !== MeetingStatus.PAUSADA
                  }
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg bg-[#232732] hover:bg-[#2D3240] disabled:opacity-40 text-[#ECEEF2] text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Retomar</span>
                </button>

                <button
                  type="button"
                  onClick={handleEndSession}
                  disabled={
                    finalizingSession ||
                    !activeMeetingId ||
                    (sessionStatus !== MeetingStatus.EM_ANDAMENTO &&
                      sessionStatus !== MeetingStatus.PAUSADA)
                  }
                  className="inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] disabled:opacity-40 text-[#F8B4B4] text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>{finalizingSession ? 'Finalizando...' : 'Encerrar'}</span>
                </button>
              </div>

              {sessionStatus === MeetingStatus.EM_ANDAMENTO &&
                effectiveAudioMode !== AudioSourceMode.NENHUM &&
                liveStatus === ProviderConnectionStatus.INDISPONIVEL && (
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#2A181B] border border-[#5B2730] text-xs text-[#F8B4B4]">
                    <span>Conexão de transcrição interrompida.</span>
                    <button
                      type="button"
                      onClick={handleManualReconnect}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#3B2025] hover:bg-[#4C2A30] text-white font-medium shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Reconectar</span>
                    </button>
                  </div>
                )}

              {captureGaps.length > 0 && (
                <div className="rounded-lg bg-[#241E15] border border-[#523F20] p-3 space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 font-medium text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Lacunas sinalizadas na captura ({captureGaps.length})
                    </span>
                  </div>
                  <ul className="space-y-1 text-[#D9C7A3]">
                    {captureGaps.map((g) => (
                      <li key={g.id} className="tabular-nums">
                        {formatTimePtBr(g.startedAt)}
                        {g.endedAt
                          ? ` – ${formatTimePtBr(g.endedAt)}`
                          : ' (em aberto)'}
                        : {g.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {interimSegment && (
                <div className="p-3 rounded-lg bg-[#1B1D2B] border border-[#353959] text-xs space-y-1">
                  <div className="flex items-center justify-between text-[#A5A8FF]">
                    <span>Transcrição parcial (temporária)</span>
                    <span className="font-mono">parcial</span>
                  </div>
                  <p className="text-[#ECEEF2] leading-relaxed">
                    {interimSegment.text}
                  </p>
                </div>
              )}
            </>
          )}

          {/* Manual transcript segment input */}
          <div className="space-y-3 pt-2 border-t border-[#242833]">
            <h3 className="text-xs font-semibold text-[#C5CBD8]">
              Registro manual de falas e anotações
            </h3>
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  list="participant-speaker-suggestions"
                  value={speakerName}
                  onChange={(e) => setSpeakerName(e.target.value)}
                  placeholder="Orador (opcional)"
                  aria-label="Nome do orador"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
                />
                <datalist id="participant-speaker-suggestions">
                  {participants.map((p, i) => (
                    <option key={p.id ?? i} value={p.name} />
                  ))}
                </datalist>
                <span className="px-2.5 py-2 rounded-lg bg-[#121419] border border-[#242833] font-mono text-xs text-[#8D95A8] tabular-nums shrink-0">
                  {formatDuration(elapsedSeconds)}
                </span>
              </div>
              <textarea
                rows={2}
                value={segmentText}
                onChange={(e) => setSegmentText(e.target.value)}
                placeholder="Digite a fala, ponto discutido ou decisão observada..."
                aria-label="Texto do segmento de transcrição"
                className="w-full px-3 py-2 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] placeholder-[#60677A] focus:outline-none focus:border-[#6366F1]"
              />
              <button
                type="button"
                onClick={handleAddSegment}
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2D3240] text-xs font-medium text-[#ECEEF2] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Registrar trecho na transcrição</span>
              </button>
            </div>
          </div>

          {/* Persisted Final Transcript Segments */}
          <div className="space-y-2 pt-2 border-t border-[#242833]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CA3B4]">
              <span>Segmentos finais persistidos</span>
              <div className="flex items-center gap-3">
                <span className="tabular-nums">{segments.length}</span>
                {activeMeetingId &&
                  segments.length > 0 &&
                  onMeetingCreatedOrFinished && (
                    <button
                      type="button"
                      onClick={() =>
                        onMeetingCreatedOrFinished(activeMeetingId, 'ata')
                      }
                      className="px-2.5 py-1 rounded-md bg-[#6366F1] hover:bg-[#5558E3] text-[11px] font-medium text-white transition-colors whitespace-nowrap"
                    >
                      Gerar ata e revisar
                    </button>
                  )}
              </div>
            </div>

            {segments.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#7D8597] border border-dashed border-[#242833] rounded-lg">
                Nenhum trecho final registrado nesta reunião até o momento.
              </div>
            ) : (
              <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                {segments.map((seg) => {
                  const isEditing = editingSegId === seg.id;
                  const isWarning =
                    seg.segmentType === 'falha_parcial' ||
                    seg.segmentType === 'lacuna';
                  const isInaudible = seg.segmentType === 'inaudivel';
                  const originFileName = seg.sourceFileId
                    ? fileNameMap.get(seg.sourceFileId)
                    : undefined;
                  const canSeek =
                    Boolean(seg.sourceFileId) &&
                    importedFiles.some(
                      (f) =>
                        (f.recordingId ?? f.localId) === seg.sourceFileId &&
                        Boolean(f.objectUrl)
                    );

                  return (
                    <div
                      key={seg.id}
                      className={`p-3 rounded-lg border space-y-1.5 ${
                        isWarning
                          ? 'bg-[#241E15] border-[#523F20]'
                          : isInaudible
                            ? 'bg-[#191B22] border-[#343846]'
                            : 'bg-[#13151B] border-[#242833]'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editingSegSpeaker}
                            onChange={(e) => setEditingSegSpeaker(e.target.value)}
                            placeholder="Orador"
                            className="w-full px-2.5 py-1.5 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                          />
                          <textarea
                            rows={2}
                            value={editingSegText}
                            onChange={(e) => setEditingSegText(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSegId(null)}
                              className="px-2.5 py-1 rounded text-xs text-[#9CA3B4] hover:text-white"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveEditSegment}
                              className="px-2.5 py-1 rounded bg-[#6366F1] hover:bg-[#5558E3] text-xs text-white font-medium"
                            >
                              Salvar edição
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2 text-xs">
                            <div className="min-w-0 space-y-0.5">
                              <div
                                className={`font-medium truncate ${
                                  isWarning
                                    ? 'text-amber-300'
                                    : isInaudible
                                      ? 'text-[#9CA3B4]'
                                      : 'text-[#A5A8FF]'
                                }`}
                              >
                                {seg.speakerName}
                              </div>
                              {originFileName && (
                                <div className="text-[11px] text-[#7D8597] truncate">
                                  {originFileName}
                                  {typeof seg.fileStartMs === 'number' &&
                                    ` · no arquivo ${formatMsTimestamp(seg.fileStartMs)}`}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {canSeek ? (
                                <button
                                  type="button"
                                  onClick={() => handleSeekAudioToSegment(seg)}
                                  title="Ouvir a partir deste ponto"
                                  className="font-mono text-[#8E92FF] hover:text-white underline tabular-nums"
                                >
                                  {typeof seg.startMs === 'number'
                                    ? formatMsTimestamp(seg.startMs)
                                    : formatDuration(seg.timestampSeconds)}
                                </button>
                              ) : (
                                <span className="font-mono text-[#7D8597] tabular-nums">
                                  {typeof seg.startMs === 'number'
                                    ? formatMsTimestamp(seg.startMs)
                                    : formatDuration(seg.timestampSeconds)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => handleStartEditSegment(seg)}
                                aria-label="Editar trecho"
                                className="text-[#7D8597] hover:text-white transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSegment(seg.id)}
                                aria-label="Excluir trecho"
                                className="text-[#7D8597] hover:text-red-400 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-[#D6DAE4] leading-relaxed">
                            {seg.text}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Consent Modal: Live Streaming */}
      {consentModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="consent-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg rounded-xl bg-[#1A1D24] border border-[#2C313D] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#23263B] text-[#8E92FF] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h2
                    id="consent-modal-title"
                    className="text-base font-semibold text-[#ECEEF2]"
                  >
                    Autorização para captura e envio de áudio
                  </h2>
                  <p className="text-xs text-[#9CA3B4]">
                    Confirmação obrigatória antes de iniciar o streaming
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConsentModalOpen(false)}
                aria-label="Cancelar"
                className="p-1.5 rounded-md text-[#9CA3B4] hover:text-white hover:bg-[#252934]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg bg-[#13151B] border border-[#242833] p-4 space-y-2 text-xs text-[#C5CBD8]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Fornecedor que receberá o áudio:</span>
                <span className="font-semibold text-[#ECEEF2]">
                  {providerDescriptor?.name ?? 'Gemini (Gratuito)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Modelo:</span>
                <span className="font-mono text-[#A5A8FF]">
                  {providerDescriptor?.model ?? 'gemini-3.5-transcribe-live'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Fonte de captura:</span>
                <span className="text-[#ECEEF2] inline-flex items-center gap-1.5">
                  <MonitorSpeaker className="w-3.5 h-3.5 text-[#8E92FF]" />
                  {AUDIO_SOURCE_LABELS[effectiveAudioMode]}
                </span>
              </div>
              <p className="pt-2 border-t border-[#242833] text-[#9CA3B4] leading-relaxed">
                O áudio é transmitido em tempo real via servidor seguro e WebSocket. Nenhum arquivo de áudio bruto é gravado no navegador por padrão.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#ECEEF2] cursor-pointer leading-relaxed">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
              />
              <span>
                Confirmo que todos os participantes da reunião foram informados sobre a captura de áudio e transcrição por{' '}
                <strong>{providerDescriptor?.name ?? 'Gemini (Gratuito)'}</strong> e autorizaram sua utilização.
              </span>
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConsentModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#2E3340] text-xs font-medium text-[#D1D5DB] hover:bg-[#232732]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!consentChecked}
                onClick={handleConfirmConsentAndStart}
                className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-xs font-medium text-white transition-colors"
              >
                Autorizar e iniciar captura
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consent Modal: Import Recording Upload */}
      {importConsentOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-consent-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg rounded-xl bg-[#1A1D24] border border-[#2C313D] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#23263B] text-[#8E92FF] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4" />
                </div>
                <div>
                  <h2
                    id="import-consent-modal-title"
                    className="text-base font-semibold text-[#ECEEF2]"
                  >
                    Autorização para envio e transcrição de gravações
                  </h2>
                  <p className="text-xs text-[#9CA3B4]">
                    Confirmação obrigatória antes de enviar {importedFiles.length} arquivo(s)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setImportConsentOpen(false)}
                aria-label="Cancelar"
                className="p-1.5 rounded-md text-[#9CA3B4] hover:text-white hover:bg-[#252934]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-lg bg-[#13151B] border border-[#242833] p-4 space-y-2 text-xs text-[#C5CBD8]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Provedor selecionado:</span>
                <span className="font-semibold text-[#ECEEF2]">
                  {recordedDescriptor?.name ?? 'Gemini (Gravações)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Modelo:</span>
                <span className="font-mono text-[#A5A8FF]">
                  {recordedDescriptor?.model ?? 'gemini-3.5-transcribe'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Destino dos dados:</span>
                <span className="text-[#ECEEF2]">
                  {recordedDescriptor?.capabilities.isLocal
                    ? 'Servidor local configurado (sem nuvem externa)'
                    : 'Envio autenticado via servidor para API selecionada'}
                </span>
              </div>
              <p className="pt-2 border-t border-[#242833] text-[#9CA3B4] leading-relaxed">
                {recordedDescriptor?.retentionPolicy ??
                  'Os arquivos temporários de extração no servidor são excluídos automaticamente ao concluir ou cancelar.'}
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#ECEEF2] cursor-pointer leading-relaxed">
              <input
                type="checkbox"
                checked={importConsentChecked}
                onChange={(e) => setImportConsentChecked(e.target.checked)}
                className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
              />
              <span>
                Confirmo que possuo autorização dos participantes da reunião gravada para enviar apenas o conteúdo de áudio para transcrição por{' '}
                <strong>{recordedDescriptor?.name ?? 'Gemini (Gravações)'}</strong>.
              </span>
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setImportConsentOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#2E3340] text-xs font-medium text-[#D1D5DB] hover:bg-[#232732]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!importConsentChecked}
                onClick={() => void handleConfirmImportConsent()}
                className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-xs font-medium text-white transition-colors"
              >
                Autorizar e iniciar transcrição
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal: Troca autorizada de fornecedor em nova sessão */}
      {switchModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="switch-provider-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg rounded-xl bg-[#1A1D24] border border-[#2C313D] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="switch-provider-modal-title"
                  className="text-base font-semibold text-[#ECEEF2]"
                >
                  Trocar fornecedor nesta nova sessão
                </h2>
                <p className="text-xs text-[#9CA3B4] mt-0.5">
                  Permitido apenas antes do início da gravação, sem troca automática e sem ativação de cobrança.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSwitchModalOpen(false)}
                aria-label="Cancelar"
                className="p-1.5 rounded-md text-[#9CA3B4] hover:text-white hover:bg-[#252934]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {liveProvidersCatalog.map((item) => {
                const selected = item.id === switchTargetProviderId;
                const unavailable =
                  item.status === ProviderConnectionStatus.NAO_CONFIGURADO ||
                  item.status === ProviderConnectionStatus.INDISPONIVEL;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={unavailable}
                    onClick={() => setSwitchTargetProviderId(item.id)}
                    className={`w-full text-left rounded-lg p-3 border text-xs space-y-1 transition-colors disabled:opacity-50 ${
                      selected
                        ? 'bg-[#1D2030] border-[#6366F1]'
                        : 'bg-[#13151B] border-[#242833] hover:border-[#343A4A]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#ECEEF2]">{item.name}</span>
                      <span
                        className={
                          unavailable ? 'text-[#9CA3B4]' : 'text-emerald-400 font-medium'
                        }
                      >
                        {PROVIDER_STATUS_LABELS[item.status]}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-[#A5A8FF]">
                      {item.model} · {item.mode}
                    </div>
                  </button>
                );
              })}
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#ECEEF2] cursor-pointer leading-relaxed">
              <input
                type="checkbox"
                checked={switchAuthorizedChecked}
                onChange={(e) => setSwitchAuthorizedChecked(e.target.checked)}
                className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
              />
              <span>
                Autorizo explicitamente alterar o fornecedor de transcrição para esta nova sessão e confirmo ciência do modo de transmissão e limites.
              </span>
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setSwitchModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-[#2E3340] text-xs font-medium text-[#D1D5DB] hover:bg-[#232732]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!switchAuthorizedChecked}
                onClick={() => void handleConfirmProviderSwitch()}
                className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:opacity-40 text-xs font-medium text-white transition-colors"
              >
                Confirmar troca autorizada
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
