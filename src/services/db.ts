import {
  ActionItem,
  CalendarEvent,
  Meeting,
  MeetingMinutes,
  Participant,
  ProviderSettings,
  RecordingFile,
  RetainedAudioBlob,
  SegmentEmbeddingRecord,
  TranscriptSegment,
  TranscriptionBenchmarkRun,
} from '../models';

const DB_NAME = 'meeting_ai_db';
const DB_VERSION = 4;

export const STORES = {
  MEETINGS: 'meetings',
  PARTICIPANTS: 'participants',
  RECORDING_FILES: 'recordingFiles',
  RETAINED_AUDIO_BLOBS: 'retainedAudioBlobs',
  TRANSCRIPT_SEGMENTS: 'transcriptSegments',
  MEETING_MINUTES: 'meetingMinutes',
  ACTION_ITEMS: 'actionItems',
  CALENDAR_EVENTS: 'calendarEvents',
  PROVIDER_SETTINGS: 'providerSettings',
  SEGMENT_EMBEDDINGS: 'segmentEmbeddings',
  PROVIDER_BENCHMARKS: 'providerBenchmarks',
} as const;

export type StoreName = (typeof STORES)[keyof typeof STORES];

export interface StoreTypeMap {
  [STORES.MEETINGS]: Meeting;
  [STORES.PARTICIPANTS]: Participant;
  [STORES.RECORDING_FILES]: RecordingFile;
  [STORES.RETAINED_AUDIO_BLOBS]: RetainedAudioBlob;
  [STORES.TRANSCRIPT_SEGMENTS]: TranscriptSegment;
  [STORES.MEETING_MINUTES]: MeetingMinutes;
  [STORES.ACTION_ITEMS]: ActionItem;
  [STORES.CALENDAR_EVENTS]: CalendarEvent;
  [STORES.PROVIDER_SETTINGS]: ProviderSettings;
  [STORES.SEGMENT_EMBEDDINGS]: SegmentEmbeddingRecord;
  [STORES.PROVIDER_BENCHMARKS]: TranscriptionBenchmarkRun;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(
      new Error('IndexedDB não está disponível neste navegador.')
    );
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORES.MEETINGS)) {
        const store = db.createObjectStore(STORES.MEETINGS, { keyPath: 'id' });
        store.createIndex('byScheduledAt', 'scheduledAt', { unique: false });
        store.createIndex('byStatus', 'status', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PARTICIPANTS)) {
        const store = db.createObjectStore(STORES.PARTICIPANTS, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.RECORDING_FILES)) {
        const store = db.createObjectStore(STORES.RECORDING_FILES, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.RETAINED_AUDIO_BLOBS)) {
        const store = db.createObjectStore(STORES.RETAINED_AUDIO_BLOBS, {
          keyPath: 'id',
        });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.TRANSCRIPT_SEGMENTS)) {
        const store = db.createObjectStore(STORES.TRANSCRIPT_SEGMENTS, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.MEETING_MINUTES)) {
        const store = db.createObjectStore(STORES.MEETING_MINUTES, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: true });
      }

      if (!db.objectStoreNames.contains(STORES.ACTION_ITEMS)) {
        const store = db.createObjectStore(STORES.ACTION_ITEMS, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
        store.createIndex('byStatus', 'status', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.CALENDAR_EVENTS)) {
        const store = db.createObjectStore(STORES.CALENDAR_EVENTS, { keyPath: 'id' });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
        store.createIndex('byStartAt', 'startAt', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PROVIDER_SETTINGS)) {
        db.createObjectStore(STORES.PROVIDER_SETTINGS, { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains(STORES.SEGMENT_EMBEDDINGS)) {
        const store = db.createObjectStore(STORES.SEGMENT_EMBEDDINGS, {
          keyPath: 'id',
        });
        store.createIndex('byMeetingId', 'meetingId', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORES.PROVIDER_BENCHMARKS)) {
        const store = db.createObjectStore(STORES.PROVIDER_BENCHMARKS, {
          keyPath: 'id',
        });
        store.createIndex('byCreatedAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(
        request.error ?? new Error('Falha ao abrir o banco de dados local IndexedDB.')
      );
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(
        new Error('Abertura do IndexedDB bloqueada por outra aba aberta.')
      );
    };
  });

  return dbPromise;
}

export async function getAllRecords<K extends StoreName>(
  storeName: K
): Promise<StoreTypeMap[K][]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result ?? []) as StoreTypeMap[K][]);
    req.onerror = () =>
      reject(req.error ?? new Error(`Erro ao listar registros de ${storeName}.`));
  });
}

export async function getRecordById<K extends StoreName>(
  storeName: K,
  id: string
): Promise<StoreTypeMap[K] | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(id);
    req.onsuccess = () => resolve((req.result as StoreTypeMap[K]) ?? null);
    req.onerror = () =>
      reject(req.error ?? new Error(`Erro ao buscar registro ${id} em ${storeName}.`));
  });
}

export async function getRecordsByIndex<K extends StoreName>(
  storeName: K,
  indexName: string,
  value: IDBValidKey
): Promise<StoreTypeMap[K][]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    const req = index.getAll(value);
    req.onsuccess = () => resolve((req.result ?? []) as StoreTypeMap[K][]);
    req.onerror = () =>
      reject(
        req.error ?? new Error(`Erro ao consultar índice ${indexName} em ${storeName}.`)
      );
  });
}

export async function putRecord<K extends StoreName>(
  storeName: K,
  record: StoreTypeMap[K]
): Promise<StoreTypeMap[K]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    req.onerror = () =>
      reject(req.error ?? new Error(`Erro ao salvar registro em ${storeName}.`));
  });
}

export async function putManyRecords<K extends StoreName>(
  storeName: K,
  records: StoreTypeMap[K][]
): Promise<void> {
  if (records.length === 0) return;
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const record of records) {
      store.put(record);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error(`Erro ao salvar múltiplos registros em ${storeName}.`));
  });
}

export async function deleteRecord(storeName: StoreName, id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error(`Erro ao remover registro ${id} de ${storeName}.`));
  });
}

export async function deleteByMeetingId(
  storeName: StoreName,
  meetingId: string
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    if (!store.indexNames.contains('byMeetingId')) {
      resolve();
      return;
    }
    const index = store.index('byMeetingId');
    const req = index.getAllKeys(meetingId);
    req.onsuccess = () => {
      const keys = req.result ?? [];
      for (const key of keys) {
        store.delete(key);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error(`Erro ao limpar vínculos em ${storeName}.`));
  });
}

export async function clearAllStores(): Promise<void> {
  const db = await openDatabase();
  const storeNames = Object.values(STORES);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, 'readwrite');
    for (const name of storeNames) {
      tx.objectStore(name).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('Erro ao limpar o banco de dados local.'));
  });
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
