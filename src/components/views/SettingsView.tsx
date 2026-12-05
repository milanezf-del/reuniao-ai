import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Database,
  Download,
  FileAudio,
  GitCompare,
  HardDrive,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  BenchmarkErrorAnnotation,
  MeetingModality,
  ProviderConnectionStatus,
  ProviderSettings,
  RecordedProviderDescriptor,
  RecordedProviderId,
  TranscriptionBenchmarkRun,
  TranscriptionProviderDescriptor,
  TranscriptionProviderId,
} from '../../models';
import {
  deleteBenchmarkRun,
  exportBenchmarksMarkdown,
  exportWorkspaceBackup,
  fetchRecordedProviders,
  fetchServerHealth,
  fetchTranscriptionProviders,
  getProviderSettings,
  listBenchmarkRuns,
  resetLocalWorkspace,
  resetTranscriptionSettingsToDefault,
  runProviderBenchmark,
  saveBenchmarkRun,
  saveProviderSettings,
  testRecordedProviderConnection,
  testTranscriptionProviderConnection,
  updateBenchmarkAnnotations,
} from '../../services';
import {
  MODALITY_LABELS,
  PROVIDER_STATUS_LABELS,
} from '../../utils/formatters';
import { ConfirmModal } from '../ui/ConfirmModal';
import { ErrorBanner } from '../ui/ErrorBanner';
import { FeatureNotice } from '../ui/FeatureNotice';

interface SettingsViewProps {
  onWorkspaceSettingsUpdated: (workspaceName: string) => void;
}

type SettingsTab = 'ai-transcription' | 'benchmark' | 'general-data';

const DEFAULT_FICTIONAL_SCRIPT =
  'Na reunião de quinta-feira às 14h30, Carolina Vasconcelos e Eduardo Nogueira revisaram o contrato 2026-418 no valor de R$ 48.750,00 para migração dos microsserviços gRPC e Kubernetes sob a norma ISO-27001 com SLA de 99,95%.';

export const SettingsView: React.FC<SettingsViewProps> = ({
  onWorkspaceSettingsUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('ai-transcription');

  const [settings, setSettings] = useState<ProviderSettings | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [defaultModality, setDefaultModality] = useState<MeetingModality>(
    MeetingModality.ONLINE
  );
  const [autoCreateCalendarEvent, setAutoCreateCalendarEvent] = useState(true);

  // Streaming IA e Transcrição
  const [providers, setProviders] = useState<TranscriptionProviderDescriptor[]>([]);
  const [selectedProviderId, setSelectedProviderId] =
    useState<TranscriptionProviderId>(TranscriptionProviderId.GEMINI_LIVE);
  const [autoDetectLanguage, setAutoDetectLanguage] = useState(true);

  // Gravações (IRecordedTranscriptionProvider)
  const [recordedProviders, setRecordedProviders] = useState<
    RecordedProviderDescriptor[]
  >([]);
  const [selectedRecordedProviderId, setSelectedRecordedProviderId] =
    useState<RecordedProviderId>(RecordedProviderId.GEMINI_RECORDED);
  const [retainImportedAudioByDefault, setRetainImportedAudioByDefault] =
    useState(false);

  const [testingProviderId, setTestingProviderId] =
    useState<TranscriptionProviderId | null>(null);
  const [testingRecordedId, setTestingRecordedId] =
    useState<RecordedProviderId | null>(null);
  const [testMessages, setTestMessages] = useState<
    Record<string, { status: ProviderConnectionStatus; message: string; checkedAt?: string }>
  >({});

  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [serverModel, setServerModel] = useState<string>('gemini-4-hydrogen');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  // Comparativo de provedores no mesmo áudio
  const [benchmarkRuns, setBenchmarkRuns] = useState<TranscriptionBenchmarkRun[]>([]);
  const [benchProviderA, setBenchProviderA] = useState<TranscriptionProviderId>(
    TranscriptionProviderId.GEMINI_LIVE
  );
  const [benchProviderB, setBenchProviderB] = useState<TranscriptionProviderId>(
    TranscriptionProviderId.GROQ_WHISPER_V3_TURBO
  );
  const [benchReferenceText, setBenchReferenceText] = useState(
    DEFAULT_FICTIONAL_SCRIPT
  );
  const [benchAutoDetect, setBenchAutoDetect] = useState(false);
  const [benchAudioFile, setBenchAudioFile] = useState<File | null>(null);
  const [benchRunning, setBenchRunning] = useState(false);
  const [annotationDrafts, setAnnotationDrafts] = useState<
    Record<string, BenchmarkErrorAnnotation>
  >({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [loadedSettings, health, liveCatalog, recCatalog, runs] =
        await Promise.all([
          getProviderSettings(),
          fetchServerHealth().catch(() => ({
            ok: false,
            aiConfigured: false,
            model: 'gemini-4-hydrogen',
          })),
          fetchTranscriptionProviders().catch(() => []),
          fetchRecordedProviders().catch(() => []),
          listBenchmarkRuns().catch(() => []),
        ]);

      setSettings(loadedSettings);
      setWorkspaceName(loadedSettings.workspaceName);
      setDefaultModality(loadedSettings.defaultModality);
      setAutoCreateCalendarEvent(loadedSettings.autoCreateCalendarEvent);

      setSelectedProviderId(loadedSettings.transcriptionProviderId);
      setSelectedRecordedProviderId(loadedSettings.recordedProviderId);
      setAutoDetectLanguage(loadedSettings.autoDetectLanguage);
      setRetainImportedAudioByDefault(loadedSettings.retainImportedAudioByDefault);

      setProviders(liveCatalog);
      setRecordedProviders(recCatalog);
      setAiConfigured(health.aiConfigured);
      setServerModel(health.model || 'gemini-4-hydrogen');
      setBenchmarkRuns(runs);

      const readyProviders = liveCatalog.filter(
        (p) => p.status === ProviderConnectionStatus.PRONTO
      );
      if (readyProviders.length >= 2) {
        setBenchProviderA(readyProviders[0].id);
        setBenchProviderB(readyProviders[1].id);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar configurações locais.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedProviderId) ?? null,
    [providers, selectedProviderId]
  );

  const selectedRecordedProvider = useMemo(
    () =>
      recordedProviders.find((p) => p.id === selectedRecordedProviderId) ?? null,
    [recordedProviders, selectedRecordedProviderId]
  );

  const getEffectiveStatus = (
    id: string,
    baseStatus: ProviderConnectionStatus,
    isTesting: boolean
  ): ProviderConnectionStatus => {
    if (isTesting) {
      return ProviderConnectionStatus.CONECTANDO;
    }
    return testMessages[id]?.status ?? baseStatus;
  };

  const getEffectiveDetail = (id: string, baseDetail: string): string => {
    return testMessages[id]?.message ?? baseDetail;
  };

  const renderStatusIndicator = (status: ProviderConnectionStatus) => {
    switch (status) {
      case ProviderConnectionStatus.PRONTO:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{PROVIDER_STATUS_LABELS[status]}</span>
          </span>
        );
      case ProviderConnectionStatus.CONECTANDO:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8E92FF]">
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            <span>{PROVIDER_STATUS_LABELS[status]}</span>
          </span>
        );
      case ProviderConnectionStatus.COTA_ESGOTADA:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{PROVIDER_STATUS_LABELS[status]}</span>
          </span>
        );
      case ProviderConnectionStatus.INDISPONIVEL:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400">
            <XCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{PROVIDER_STATUS_LABELS[status]}</span>
          </span>
        );
      case ProviderConnectionStatus.NAO_CONFIGURADO:
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3B4]">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{PROVIDER_STATUS_LABELS[status]}</span>
          </span>
        );
    }
  };

  const handleTestLiveConnection = async (
    targetId: TranscriptionProviderId = selectedProviderId
  ) => {
    setTestingProviderId(targetId);
    setError(null);
    setSavedNotice(null);
    try {
      const result = await testTranscriptionProviderConnection({
        providerId: targetId,
        autoDetectLanguage,
      });
      setTestMessages((prev) => ({
        ...prev,
        [targetId]: {
          status: result.status,
          message: result.message,
          checkedAt: result.checkedAt,
        },
      }));
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao testar conexão com o provedor ao vivo.';
      setTestMessages((prev) => ({
        ...prev,
        [targetId]: {
          status: ProviderConnectionStatus.INDISPONIVEL,
          message,
        },
      }));
      setError(message);
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleTestRecordedConnection = async (
    targetId: RecordedProviderId = selectedRecordedProviderId
  ) => {
    setTestingRecordedId(targetId);
    setError(null);
    setSavedNotice(null);
    try {
      const result = await testRecordedProviderConnection({
        providerId: targetId,
      });
      setTestMessages((prev) => ({
        ...prev,
        [targetId]: {
          status: result.status,
          message: result.message,
          checkedAt: result.checkedAt,
        },
      }));
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Erro ao testar conexão com o provedor de gravações.';
      setTestMessages((prev) => ({
        ...prev,
        [targetId]: {
          status: ProviderConnectionStatus.INDISPONIVEL,
          message,
        },
      }));
      setError(message);
    } finally {
      setTestingRecordedId(null);
    }
  };

  const handleSaveTranscriptionPreferences = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await saveProviderSettings({
        transcriptionProviderId: selectedProviderId,
        recordedProviderId: selectedRecordedProviderId,
        autoDetectLanguage:
          selectedProvider?.supportsAutoDetect ||
          selectedRecordedProvider?.supportsAutoDetect
            ? autoDetectLanguage
            : false,
        retainImportedAudioByDefault,
      });
      setSettings(updated);
      setSavedNotice(
        'Preferências não sensíveis de IA e Transcrição (ao vivo e gravações) salvas no IndexedDB.'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar preferências de transcrição.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreDefaults = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await resetTranscriptionSettingsToDefault();
      setSettings(updated);
      setSelectedProviderId(updated.transcriptionProviderId);
      setSelectedRecordedProviderId(updated.recordedProviderId);
      setAutoDetectLanguage(updated.autoDetectLanguage);
      setRetainImportedAudioByDefault(updated.retainImportedAudioByDefault);
      setSavedNotice(
        'Padrão restaurado: gemini-3.5-transcribe-live (ao vivo), gemini-3.5-transcribe (gravações) e retenção local desativada.'
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao restaurar configurações padrão.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const updated = await saveProviderSettings({
        workspaceName,
        defaultModality,
        autoCreateCalendarEvent,
        retainImportedAudioByDefault,
      });
      setSettings(updated);
      onWorkspaceSettingsUpdated(updated.workspaceName);
      setSavedNotice('Configurações gerais salvas no IndexedDB.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao salvar configurações.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const json = await exportWorkspaceBackup();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meeting-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao exportar backup local.'
      );
    }
  };

  const handleResetWorkspace = async () => {
    setResetting(true);
    setError(null);
    try {
      await resetLocalWorkspace();
      setResetOpen(false);
      await loadAll();
      onWorkspaceSettingsUpdated('Espaço de Trabalho');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao limpar banco IndexedDB.'
      );
    } finally {
      setResetting(false);
    }
  };

  const readyBenchmarkProviders = useMemo(
    () => providers.filter((p) => p.status === ProviderConnectionStatus.PRONTO),
    [providers]
  );

  const handleRunBenchmark = async () => {
    setError(null);
    setSavedNotice(null);
    if (readyBenchmarkProviders.length < 2) {
      setError(
        'Comparativo indisponível: é necessário ter pelo menos dois provedores configurados e prontos no servidor. Nenhuma execução é simulada.'
      );
      return;
    }
    if (!benchAudioFile) {
      setError('Selecione um arquivo de áudio fictício (WAV, MP3, M4A, OGG ou WEBM).');
      return;
    }
    if (benchProviderA === benchProviderB) {
      setError('Selecione dois provedores diferentes para comparar no mesmo áudio.');
      return;
    }

    setBenchRunning(true);
    try {
      const response = await runProviderBenchmark({
        file: benchAudioFile,
        providerA: benchProviderA,
        providerB: benchProviderB,
        autoDetectLanguage: benchAutoDetect,
        referenceText: benchReferenceText,
      });

      const saved = await saveBenchmarkRun({
        audioFileName: benchAudioFile.name,
        audioSizeBytes: benchAudioFile.size,
        audioDurationMs: response.audioDurationMs,
        referenceText: benchReferenceText.trim(),
        autoDetectLanguage: benchAutoDetect,
        providerAId: benchProviderA,
        providerBId: benchProviderB,
        results: response.results,
      });

      setBenchmarkRuns((prev) => [saved, ...prev]);
      setSavedNotice(
        'Comparativo executado no mesmo áudio e salvo localmente para revisão de nomes, números e termos técnicos.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Falha ao executar comparativo de provedores.'
      );
    } finally {
      setBenchRunning(false);
    }
  };

  const getAnnotationDraft = (
    runId: string,
    idx: 0 | 1,
    fallback: BenchmarkErrorAnnotation
  ): BenchmarkErrorAnnotation => {
    return annotationDrafts[`${runId}:${idx}`] ?? fallback;
  };

  const updateAnnotationDraft = (
    runId: string,
    idx: 0 | 1,
    base: BenchmarkErrorAnnotation,
    patch: Partial<BenchmarkErrorAnnotation>
  ) => {
    const key = `${runId}:${idx}`;
    setAnnotationDrafts((prev) => ({
      ...prev,
      [key]: {
        ...(prev[key] ?? base),
        ...patch,
      },
    }));
  };

  const handleSaveBenchmarkAnnotations = async (
    run: TranscriptionBenchmarkRun,
    idx: 0 | 1
  ) => {
    const draft = getAnnotationDraft(run.id, idx, run.results[idx].errors);
    try {
      const updated = await updateBenchmarkAnnotations(run.id, idx, draft);
      setBenchmarkRuns((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
      setSavedNotice('Anotações de erros salvas no histórico comparativo.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao atualizar anotações do comparativo.'
      );
    }
  };

  const handleExportBenchmarkMd = (run: TranscriptionBenchmarkRun) => {
    const md = exportBenchmarksMarkdown(run);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `comparativo-${run.providerAId}-vs-${run.providerBId}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteBenchmark = async (runId: string) => {
    try {
      await deleteBenchmarkRun(runId);
      setBenchmarkRuns((prev) => prev.filter((item) => item.id !== runId));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erro ao excluir comparativo.'
      );
    }
  };

  if (loading) {
    return (
      <div className="h-64 rounded-xl bg-[#181A20] border border-[#242833] animate-pulse" />
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b border-[#242833]">
        <div className="text-xs text-[#9CA3B4]">
          Configurações <span aria-hidden="true">/</span>{' '}
          <span className="text-[#ECEEF2] font-medium">
            {activeTab === 'ai-transcription'
              ? 'IA e Transcrição'
              : activeTab === 'benchmark'
                ? 'Comparativo (Mesmo Áudio)'
                : 'Geral e Dados'}
          </span>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#15171D] border border-[#242833]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('ai-transcription');
              setSavedNotice(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'ai-transcription'
                ? 'bg-[#6366F1] text-white'
                : 'text-[#9CA3B4] hover:text-[#ECEEF2]'
            }`}
          >
            IA e Transcrição
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('benchmark');
              setSavedNotice(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'benchmark'
                ? 'bg-[#6366F1] text-white'
                : 'text-[#9CA3B4] hover:text-[#ECEEF2]'
            }`}
          >
            Comparativo (Mesmo Áudio)
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('general-data');
              setSavedNotice(null);
            }}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              activeTab === 'general-data'
                ? 'bg-[#6366F1] text-white'
                : 'text-[#9CA3B4] hover:text-[#ECEEF2]'
            }`}
          >
            Geral e Dados
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {savedNotice && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-[#16271F] border border-[#244B37] text-xs text-emerald-300">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{savedNotice}</span>
        </div>
      )}

      {activeTab === 'ai-transcription' ? (
        <div className="space-y-6">
          {/* 1. Provedor de Importação de Gravações (IRecordedTranscriptionProvider) */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#242833]">
              <div>
                <h2 className="text-base font-semibold text-[#ECEEF2] flex items-center gap-2">
                  <FileAudio className="w-4 h-4 text-[#8E92FF]" />
                  <span>
                    Provedor para Gravações Importadas (Arquivos MP3, WAV, M4A, OGG/OPUS, MP4, WEBM)
                  </span>
                </h2>
                <p className="text-xs text-[#9CA3B4] mt-0.5">
                  Configurado separadamente do streaming ao vivo. Nenhuma troca automática de fornecedor ou ativação de cobrança ocorre.
                </p>
              </div>
              {selectedRecordedProvider &&
                renderStatusIndicator(
                  getEffectiveStatus(
                    selectedRecordedProvider.id,
                    selectedRecordedProvider.status,
                    testingRecordedId === selectedRecordedProvider.id
                  )
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {recordedProviders.map((provider) => {
                const isSelected = provider.id === selectedRecordedProviderId;
                const status = getEffectiveStatus(
                  provider.id,
                  provider.status,
                  testingRecordedId === provider.id
                );
                const detail = getEffectiveDetail(provider.id, provider.statusDetail);

                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => {
                      setSelectedRecordedProviderId(provider.id);
                      setSavedNotice(null);
                    }}
                    className={`text-left rounded-xl p-4 border transition-colors space-y-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF] ${
                      isSelected
                        ? 'bg-[#1D2030] border-[#6366F1]'
                        : 'bg-[#13151B] border-[#242833] hover:border-[#343A4A]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#ECEEF2] flex items-center gap-2">
                          <span>{provider.name}</span>
                          {provider.capabilities.isLocal && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                              <HardDrive className="w-3 h-3" />
                              Local
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs text-[#A5A8FF] truncate">
                          {provider.model}
                        </div>
                      </div>
                      <div className="shrink-0">{renderStatusIndicator(status)}</div>
                    </div>

                    {/* Matriz explícita de capacidades */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#9CA3B4] tabular-nums">
                      <span>Arquivo: Sim</span>
                      <span aria-hidden="true">·</span>
                      <span>Ao vivo: Não</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Diarização: {provider.capabilities.diarization ? 'Sim' : 'Não'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Timestamps: {provider.capabilities.timestamps ? 'Sim' : 'Não'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Máx.: {provider.capabilities.maxFileMb} MB/envio</span>
                    </div>

                    <p className="text-xs text-[#B3B9CC] leading-relaxed">
                      {provider.freeTierCondition}
                    </p>

                    <div className="pt-2 border-t border-[#242833] space-y-1 text-[11px] text-[#7D8597]">
                      <div>
                        Retenção do provedor:{' '}
                        <span className="text-[#B8BFCE]">
                          {provider.retentionPolicy}
                        </span>
                      </div>
                      <div>
                        Credencial no servidor:{' '}
                        <span className="text-[#C5CBD8] font-mono">
                          {provider.envHint}
                        </span>{' '}
                        ({provider.serverEnvConfigured ? 'configurada' : 'ausente'})
                      </div>
                      <div className="text-[#9CA3B4]">{detail}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="rounded-lg bg-[#13151B] border border-[#242833] p-4 space-y-3">
              <label className="flex items-start gap-2.5 text-xs text-[#C5CBD8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={retainImportedAudioByDefault}
                  onChange={(e) => setRetainImportedAudioByDefault(e.target.checked)}
                  className="mt-0.5 rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                />
                <span>
                  Autorizar por padrão a retenção local opcional dos arquivos importados no IndexedDB para reprodução com salto temporal no Histórico (desmarcado por padrão; nunca envia nem salva áudio bruto sem autorização).
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    handleTestRecordedConnection(selectedRecordedProviderId)
                  }
                  disabled={testingRecordedId !== null}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {testingRecordedId === selectedRecordedProviderId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Activity className="w-3.5 h-3.5 text-[#8E92FF]" />
                  )}
                  <span>Testar conexão (Gravações)</span>
                </button>
              </div>
            </div>
          </section>

          {/* 2. Provedor de Transcrição em Tempo Real (ITranscriptionProvider) */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#242833]">
              <div>
                <h2 className="text-base font-semibold text-[#ECEEF2]">
                  Provedor de Transcrição em Tempo Real (Streaming)
                </h2>
                <p className="text-xs text-[#9CA3B4] mt-0.5">
                  Utilizado exclusivamente para reuniões presenciais ou online com captura ao vivo.
                </p>
              </div>
              {selectedProvider &&
                renderStatusIndicator(
                  getEffectiveStatus(
                    selectedProvider.id,
                    selectedProvider.status,
                    testingProviderId === selectedProvider.id
                  )
                )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {providers.map((provider) => {
                const isSelected = provider.id === selectedProviderId;
                const status = getEffectiveStatus(
                  provider.id,
                  provider.status,
                  testingProviderId === provider.id
                );
                const detail = getEffectiveDetail(
                  provider.id,
                  provider.statusDetail
                );

                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => {
                      setSelectedProviderId(provider.id);
                      setSavedNotice(null);
                    }}
                    className={`text-left rounded-xl p-4 border transition-colors space-y-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF] ${
                      isSelected
                        ? 'bg-[#1D2030] border-[#6366F1]'
                        : 'bg-[#13151B] border-[#242833] hover:border-[#343A4A]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#ECEEF2]">
                          {provider.name}
                        </div>
                        <div className="font-mono text-xs text-[#A5A8FF] truncate">
                          {provider.model}
                        </div>
                      </div>
                      <div className="shrink-0">{renderStatusIndicator(status)}</div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9CA3B4]">
                      <span>{provider.mode}</span>
                      <span aria-hidden="true">·</span>
                      <span>Idioma {provider.language}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Detecção automática:{' '}
                        {provider.supportsAutoDetect ? 'Suportada' : 'Não suportada'}
                      </span>
                    </div>

                    <p className="text-xs text-[#B3B9CC] leading-relaxed">
                      {provider.freeTierCondition}
                    </p>

                    <div className="pt-2 border-t border-[#242833] space-y-1 text-[11px] text-[#7D8597]">
                      <div>
                        Credencial no servidor:{' '}
                        <span className="text-[#C5CBD8] font-mono">
                          {provider.envHint}
                        </span>{' '}
                        ({provider.serverEnvConfigured ? 'configurada' : 'ausente'})
                      </div>
                      <div className="text-[#9CA3B4]">{detail}</div>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedProvider && (
              <div className="rounded-lg bg-[#13151B] border border-[#242833] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#ECEEF2]">
                    Streaming selecionado: {selectedProvider.name} —{' '}
                    <span className="font-mono text-[#A5A8FF]">
                      {selectedProvider.model}
                    </span>
                  </span>
                  <span className="text-[#9CA3B4]">
                    Idioma principal: {selectedProvider.language}
                  </span>
                </div>

                {selectedProvider.supportsAutoDetect ? (
                  <label className="flex items-center gap-2.5 text-xs text-[#C5CBD8] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoDetectLanguage}
                      onChange={(e) => setAutoDetectLanguage(e.target.checked)}
                      className="rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                    />
                    <span>
                      Ativar detecção automática de idioma (quando suportada pelo modelo)
                    </span>
                  </label>
                ) : (
                  <p className="text-xs text-[#7D8597]">
                    Detecção automática de idioma não é suportada neste perfil; utiliza idioma fixo {selectedProvider.language}.
                  </p>
                )}
              </div>
            )}

            {/* Action Buttons */}
            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleRestoreDefaults}
                disabled={
                  saving ||
                  testingProviderId !== null ||
                  testingRecordedId !== null
                }
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#2E3340] hover:bg-[#222630] text-xs font-medium text-[#D6DAE4] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restaurar padrão</span>
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleTestLiveConnection(selectedProviderId)}
                  disabled={testingProviderId !== null}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  {testingProviderId === selectedProviderId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Activity className="w-3.5 h-3.5 text-[#8E92FF]" />
                  )}
                  <span>Testar conexão (Ao vivo)</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveTranscriptionPreferences}
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Salvando...' : 'Salvar preferências'}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Minutes & Text AI Model Info */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-3">
            <h3 className="text-sm font-semibold text-[#ECEEF2] flex items-center gap-2">
              <Server className="w-4 h-4 text-[#8E92FF]" />
              <span>Geração de ata e Chat com IA (Texto + JSON Schema)</span>
            </h3>
            <div className="divide-y divide-[#242833] text-xs">
              <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">
                  Modelo Gemini de texto para atas com evidências (JSON Schema) e chat
                </span>
                <span className="font-mono text-[#A5A8FF]">{serverModel}</span>
              </div>
              <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Status no servidor</span>
                <span
                  className={
                    aiConfigured ? 'text-emerald-400 font-medium' : 'text-[#9CA3B4]'
                  }
                >
                  {aiConfigured === null
                    ? 'Verificando...'
                    : aiConfigured
                      ? 'Pronto (GEMINI_API_KEY configurada)'
                      : 'Não configurado (defina GEMINI_API_KEY em Settings > Secrets)'}
                </span>
              </div>
              <div className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#9CA3B4]">Persistência de credenciais</span>
                <span className="text-[#D6DAE4]">
                  Apenas preferências não sensíveis são salvas localmente
                </span>
              </div>
            </div>
          </section>

          <FeatureNotice
            title="Protocolos reais, segmentação Groq e servidores próprios sem simulação"
            description="Gemini Live (v1beta) e AssemblyAI STT 3.7 Realtime (Streaming v3) transmitem PCM 16 kHz por WebSocket. Groq Whisper V3 e Turbo operam em modo por segmentos WAV independentes (~7s com sobreposição de 1,2s e prompt incremental; não streaming nativo). NVIDIA Nemotron 3.5 ASR e Faster-Whisper/RealtimeSTT conectam-se apenas a servidor próprio autenticado com URL e token válidos e permanecem indisponíveis quando ausentes."
          />
        </div>
      ) : activeTab === 'benchmark' ? (
        <div className="space-y-6">
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#242833]">
              <div>
                <h2 className="text-base font-semibold text-[#ECEEF2] flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-[#8E92FF]" />
                  <span>Comparar dois provedores no mesmo áudio fictício</span>
                </h2>
                <p className="text-xs text-[#9CA3B4] mt-0.5">
                  Mede latência real até o 1º texto, latência até o segmento final, WER (%) e permite registrar erros em nomes, números e termos técnicos.
                </p>
              </div>
              <span className="text-xs text-[#9CA3B4] tabular-nums">
                Disponíveis agora: {readyBenchmarkProviders.length}/{providers.length}
              </span>
            </div>

            {readyBenchmarkProviders.length < 2 && (
              <div className="rounded-lg bg-[#241E15] border border-[#523F20] px-4 py-3 text-xs text-amber-200 leading-relaxed">
                Menos de dois provedores estão configurados e prontos neste ambiente. Defina ao menos duas credenciais ou servidores próprios autenticados (ex.: <span className="font-mono">GEMINI_API_KEY</span> + <span className="font-mono">GROQ_API_KEY</span> ou <span className="font-mono">ASSEMBLYAI_API_KEY</span>) para executar o comparativo real; nenhuma resposta é simulada.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="bench-provider-a"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  Provedor A
                </label>
                <select
                  id="bench-provider-a"
                  value={benchProviderA}
                  onChange={(e) =>
                    setBenchProviderA(e.target.value as TranscriptionProviderId)
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {providers.map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      disabled={p.status !== ProviderConnectionStatus.PRONTO}
                    >
                      {p.name} ({p.model}) — {PROVIDER_STATUS_LABELS[p.status]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="bench-provider-b"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  Provedor B
                </label>
                <select
                  id="bench-provider-b"
                  value={benchProviderB}
                  onChange={(e) =>
                    setBenchProviderB(e.target.value as TranscriptionProviderId)
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                >
                  {providers.map((p) => (
                    <option
                      key={p.id}
                      value={p.id}
                      disabled={p.status !== ProviderConnectionStatus.PRONTO}
                    >
                      {p.name} ({p.model}) — {PROVIDER_STATUS_LABELS[p.status]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="bench-reference"
                className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
              >
                Texto de referência do áudio fictício (para cálculo de WER e detecção de nomes, números e termos técnicos)
              </label>
              <textarea
                id="bench-reference"
                rows={3}
                value={benchReferenceText}
                onChange={(e) => setBenchReferenceText(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-xs text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div>
                <label
                  htmlFor="bench-audio-file"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  Arquivo de áudio fictício (WAV, MP3, M4A, OGG ou WEBM, até 25 MB)
                </label>
                <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#121419] border border-dashed border-[#343A4A] hover:border-[#6366F1] cursor-pointer text-xs text-[#C5CBD8]">
                  <Upload className="w-4 h-4 text-[#8E92FF] shrink-0" />
                  <span className="truncate">
                    {benchAudioFile
                      ? `${benchAudioFile.name} (${(benchAudioFile.size / 1024).toFixed(1)} KB)`
                      : 'Selecionar arquivo de áudio de teste'}
                  </span>
                  <input
                    id="bench-audio-file"
                    type="file"
                    accept="audio/*,video/webm,video/mp4"
                    onChange={(e) =>
                      setBenchAudioFile(e.target.files?.[0] ?? null)
                    }
                    className="hidden"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#C5CBD8] cursor-pointer pt-4 sm:pt-5">
                <input
                  type="checkbox"
                  checked={benchAutoDetect}
                  onChange={(e) => setBenchAutoDetect(e.target.checked)}
                  className="rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                />
                <span>Ativar detecção automática de idioma durante o teste</span>
              </label>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => void handleRunBenchmark()}
                disabled={
                  benchRunning ||
                  readyBenchmarkProviders.length < 2 ||
                  !benchAudioFile
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] disabled:bg-[#232732] disabled:text-[#60677A] text-white text-xs font-medium transition-colors"
              >
                {benchRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>
                  {benchRunning
                    ? 'Executando nos dois provedores...'
                    : 'Executar comparativo real'}
                </span>
              </button>
            </div>
          </section>

          {/* Histórico de Comparativos */}
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-[#ECEEF2]">
              Histórico de comparativos registrados ({benchmarkRuns.length})
            </h3>

            {benchmarkRuns.length === 0 ? (
              <div className="rounded-xl bg-[#181A20] border border-dashed border-[#242833] p-8 text-center text-xs text-[#7D8597]">
                Nenhum comparativo executado até o momento.
              </div>
            ) : (
              benchmarkRuns.map((run) => (
                <article
                  key={run.id}
                  className="rounded-xl bg-[#181A20] border border-[#242833] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#242833]">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-[#ECEEF2]">
                        {run.audioFileName}{' '}
                        <span className="font-mono text-xs text-[#9CA3B4] font-normal">
                          ({(run.audioDurationMs / 1000).toFixed(1)}s ·{' '}
                          {(run.audioSizeBytes / 1024).toFixed(1)} KB)
                        </span>
                      </div>
                      <div className="text-[11px] text-[#7D8597] tabular-nums">
                        {new Date(run.createdAt).toLocaleString('pt-BR')} ·{' '}
                        {run.autoDetectLanguage
                          ? 'Detecção automática'
                          : 'Idioma fixo pt-BR'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleExportBenchmarkMd(run)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2]"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Exportar .md</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBenchmark(run.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs text-[#F8B4B4]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {run.referenceText && (
                    <div className="rounded-lg bg-[#13151B] border border-[#242833] px-3.5 py-2.5 text-xs text-[#B3B9CC]">
                      <span className="text-[#7D8597] block mb-1">Referência:</span>
                      {run.referenceText}
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {([0, 1] as const).map((idx) => {
                      const res = run.results[idx];
                      const draft = getAnnotationDraft(run.id, idx, res.errors);
                      return (
                        <div
                          key={`${run.id}-${idx}`}
                          className="rounded-xl bg-[#13151B] border border-[#242833] p-4 space-y-3 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-[#ECEEF2]">
                                {res.providerName}
                              </div>
                              <div className="font-mono text-[11px] text-[#A5A8FF]">
                                {res.model} · {res.modeLabel}
                              </div>
                            </div>
                            <span
                              className={
                                res.status === 'sucesso'
                                  ? 'text-emerald-400 font-medium'
                                  : 'text-red-400 font-medium'
                              }
                            >
                              {res.status === 'sucesso' ? 'Concluído' : 'Erro'}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] tabular-nums">
                            <div className="rounded bg-[#181A20] border border-[#242833] p-2">
                              <span className="text-[#7D8597] block">1º Texto</span>
                              <span className="font-mono text-[#ECEEF2]">
                                {res.firstTextLatencyMs !== null
                                  ? `${res.firstTextLatencyMs} ms`
                                  : '—'}
                              </span>
                            </div>
                            <div className="rounded bg-[#181A20] border border-[#242833] p-2">
                              <span className="text-[#7D8597] block">Seg. Final</span>
                              <span className="font-mono text-[#ECEEF2]">
                                {res.finalSegmentLatencyMs !== null
                                  ? `${res.finalSegmentLatencyMs} ms`
                                  : '—'}
                              </span>
                            </div>
                            <div className="rounded bg-[#181A20] border border-[#242833] p-2">
                              <span className="text-[#7D8597] block">Total</span>
                              <span className="font-mono text-[#ECEEF2]">
                                {res.totalElapsedMs} ms
                              </span>
                            </div>
                            <div className="rounded bg-[#181A20] border border-[#242833] p-2">
                              <span className="text-[#7D8597] block">WER</span>
                              <span className="font-mono text-[#ECEEF2]">
                                {res.werPercent !== null ? `${res.werPercent}%` : '—'}
                              </span>
                            </div>
                          </div>

                          {res.errorMessage ? (
                            <div className="rounded bg-[#2A181B] border border-[#5B2730] p-2.5 text-[#F8B4B4]">
                              {res.errorMessage}
                            </div>
                          ) : (
                            <div className="rounded bg-[#181A20] border border-[#242833] p-3 text-[#D6DAE4] leading-relaxed max-h-36 overflow-y-auto">
                              {res.transcriptText || 'Sem texto retornado.'}
                            </div>
                          )}

                          <div className="pt-2 border-t border-[#242833] space-y-2">
                            <div className="grid grid-cols-3 gap-2">
                              <label className="text-[11px] text-[#9CA3B4] space-y-1">
                                <span>Erros nomes</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.namesErrors}
                                  onChange={(e) =>
                                    updateAnnotationDraft(run.id, idx, res.errors, {
                                      namesErrors: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-full px-2 py-1 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
                                />
                              </label>
                              <label className="text-[11px] text-[#9CA3B4] space-y-1">
                                <span>Erros números</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.numbersErrors}
                                  onChange={(e) =>
                                    updateAnnotationDraft(run.id, idx, res.errors, {
                                      numbersErrors: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-full px-2 py-1 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
                                />
                              </label>
                              <label className="text-[11px] text-[#9CA3B4] space-y-1">
                                <span>Termos técnicos</span>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.technicalTermsErrors}
                                  onChange={(e) =>
                                    updateAnnotationDraft(run.id, idx, res.errors, {
                                      technicalTermsErrors: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-full px-2 py-1 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2] tabular-nums"
                                />
                              </label>
                            </div>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={draft.notes}
                                onChange={(e) =>
                                  updateAnnotationDraft(run.id, idx, res.errors, {
                                    notes: e.target.value,
                                  })
                                }
                                placeholder="Observações sobre nomes, números ou termos técnicos"
                                className="flex-1 min-w-0 px-2.5 py-1.5 rounded bg-[#181A20] border border-[#2A2E38] text-xs text-[#ECEEF2]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  void handleSaveBenchmarkAnnotations(run, idx)
                                }
                                className="px-3 py-1.5 rounded bg-[#232732] hover:bg-[#2C313F] text-[11px] font-medium text-[#ECEEF2] shrink-0"
                              >
                                Salvar
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>
              ))
            )}
          </section>
        </div>
      ) : (
        <div className="space-y-6">
          {/* General Workspace Settings */}
          <form
            onSubmit={handleSaveGeneral}
            className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-5"
          >
            <div className="pb-4 border-b border-[#242833]">
              <h2 className="text-base font-semibold text-[#ECEEF2]">
                Preferências do espaço de trabalho
              </h2>
              <p className="text-xs text-[#9CA3B4]">
                Configurações persistidas localmente na entidade ProviderSettings
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="workspace-name"
                  className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                >
                  Nome do espaço de trabalho
                </label>
                <input
                  id="workspace-name"
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="default-modality"
                    className="block text-xs font-medium text-[#C5CBD8] mb-1.5"
                  >
                    Modalidade padrão ao criar reunião
                  </label>
                  <select
                    id="default-modality"
                    value={defaultModality}
                    onChange={(e) =>
                      setDefaultModality(e.target.value as MeetingModality)
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#2A2E38] text-sm text-[#ECEEF2] focus:outline-none focus:border-[#6366F1]"
                  >
                    {Object.values(MeetingModality).map((m) => (
                      <option key={m} value={m}>
                        {MODALITY_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#C5CBD8] mb-1.5">
                    Idioma da interface
                  </span>
                  <div className="px-3.5 py-2.5 rounded-lg bg-[#121419] border border-[#242833] text-sm text-[#9CA3B4]">
                    Português do Brasil (pt-BR)
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#C5CBD8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCreateCalendarEvent}
                  onChange={(e) => setAutoCreateCalendarEvent(e.target.checked)}
                  className="rounded border-[#323848] bg-[#121419] text-[#6366F1] focus:ring-[#6366F1]"
                />
                <span>
                  Marcar criação automática de evento na Agenda ao cadastrar novas reuniões
                </span>
              </label>
            </div>

            <div className="pt-4 border-t border-[#242833] flex items-center justify-end">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs font-medium transition-colors disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Salvando...' : 'Salvar preferências'}</span>
              </button>
            </div>
          </form>

          {/* Privacy & Security */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#ECEEF2] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#8E92FF]" />
              <span>Privacidade, segurança e armazenamento</span>
            </h2>

            <div className="divide-y divide-[#242833] text-xs">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#9CA3B4]">Segredos e tokens no navegador</span>
                <span className="text-[#ECEEF2] font-medium">
                  Nunca armazenados (apenas variáveis de servidor)
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#9CA3B4]">Áudio bruto no navegador</span>
                <span className="text-[#ECEEF2] font-medium">
                  Não gravado por padrão; retenção de importados só com autorização explícita
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <span className="text-[#9CA3B4]">Arquivos temporários no servidor</span>
                <span className="text-[#ECEEF2] font-medium">
                  Diretório isolado por job; excluídos após concluir, cancelar ou expirar (30 min)
                </span>
              </div>
              {settings && (
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <span className="text-[#9CA3B4]">
                    Última atualização das preferências
                  </span>
                  <span className="text-[#D6DAE4] tabular-nums">
                    {new Date(settings.updatedAt).toLocaleString('pt-BR')}
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Local Backup & Reset */}
          <section className="rounded-xl bg-[#181A20] border border-[#242833] p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#ECEEF2] flex items-center gap-2">
              <Database className="w-4 h-4 text-[#8E92FF]" />
              <span>Dados locais (IndexedDB)</span>
            </h2>
            <p className="text-xs text-[#9CA3B4] leading-relaxed">
              Exporte todas as entidades relacionadas ou redefina o banco local.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#232732] hover:bg-[#2C313F] text-xs font-medium text-[#ECEEF2] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Exportar backup JSON</span>
              </button>

              <button
                type="button"
                onClick={() => setResetOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#5B2730] bg-[#2A181B] hover:bg-[#3B2025] text-xs font-medium text-[#F8B4B4] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpar todos os dados locais</span>
              </button>
            </div>
          </section>
        </div>
      )}

      <ConfirmModal
        open={resetOpen}
        title="Limpar todos os dados locais"
        description="Esta ação apagará permanentemente todas as reuniões, participantes, transcrições, atas, tarefas, eventos de agenda e preferências armazenadas neste navegador."
        confirmLabel="Apagar tudo"
        destructive
        busy={resetting}
        onConfirm={handleResetWorkspace}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  );
};
