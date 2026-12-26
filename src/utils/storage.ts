import type { DayKey, DayPlanData, ExamItem, PhaseInfo, RoutineSlot, SlotCategory } from '../data/studySystem';
import { sanitizeAlarmSoundId } from './alarmSounds';

export interface StudyTask {
  id: number;
  date: string;
  time?: string;
  subject: string;
  title: string;
  duration: number;
  done: boolean;
}

export interface FocusSession {
  date: string;
  minutes: number;
  subject: string;
  topic: string;
  at: string;
}

export interface AppState {
  tasks: StudyTask[];
  sessions: FocusSession[];
  routineChecks: Record<string, Record<string, boolean>>;
  reminderTime: string;
  motivationalNotificationsEnabled?: boolean;
  alarmSoundId?: string;
  customAlarmSoundUri?: string;
  customAlarmSoundLabel?: string;
  examChecklist?: Record<string, boolean>;
  customWeeklySystem?: Partial<Record<DayKey, DayPlanData>>;
  examStartDate?: string;
  examName?: string;
  customExams?: ExamItem[];
  customPhases?: PhaseInfo[];
  secondaryExams?: SecondaryExam[];
}

export interface SecondaryExam {
  id: string;
  title: string;
  date: string;
  subject: string;
  syllabus?: string;
  marks?: number;
  source: 'manual' | 'ai';
  papers?: ExamItem[];
}

export interface StoredTimerState {
  durationSec: number;
  remainingSec: number;
  timerRunning: boolean;
  timerActive: boolean;
  endAt: number | null;
  focusSubject: string;
  focusTopic: string;
}

export const STORAGE_KEY = 'madhyamik-focus-v1';
export const BACKUP_STORAGE_KEY = 'madhyamik-focus-v1-backup';
export const CLEARED_FLAG_KEY = 'madhyamik-focus-v1-cleared';
export const TIMER_STORAGE_KEY = 'madhyamik-focus-timer-v1';

const IDB_NAME = 'madhyamik-focus-db';
const IDB_VERSION = 1;
const IDB_STORE = 'stateStore';
const IDB_APP_RECORD_KEY = 'appState';
const IDB_TIMER_RECORD_KEY = 'timerState';

export const createEmptyAppState = (): AppState => ({
  tasks: [],
  sessions: [],
  routineChecks: {},
  reminderTime: '19:00',
  motivationalNotificationsEnabled: true,
  alarmSoundId: 'classic_chime',
  customAlarmSoundUri: '',
  customAlarmSoundLabel: '',
  examChecklist: {},
  customWeeklySystem: {},
  examStartDate: '',
  examName: '',
  customExams: [],
  customPhases: [],
  secondaryExams: [],
});

const isPlainObject = (val: unknown): val is Record<string, unknown> =>
  Boolean(val) && typeof val === 'object' && !Array.isArray(val);

const sanitizeTasks = (raw: unknown): StudyTask[] => {
  if (!Array.isArray(raw)) return [];
  const list: StudyTask[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isPlainObject(item)) continue;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) continue;
    const id =
      typeof item.id === 'number' && Number.isFinite(item.id)
        ? item.id
        : Date.now() + i;
    const date =
      typeof item.date === 'string' && isValidISODate(item.date.trim())
        ? item.date.trim()
        : '';
    if (!date) continue;
    const subject =
      typeof item.subject === 'string' && item.subject.trim()
        ? item.subject.trim()
        : 'Other';
    const time =
      typeof item.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(item.time)
        ? item.time
        : undefined;
    const duration =
      typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
        ? Math.round(item.duration)
        : 25;
    list.push({
      id,
      date,
      ...(time ? { time } : {}),
      subject,
      title,
      duration,
      done: Boolean(item.done),
    });
  }
  return list;
};

const sanitizeSessions = (raw: unknown): FocusSession[] => {
  if (!Array.isArray(raw)) return [];
  const list: FocusSession[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const date =
      typeof item.date === 'string' && isValidISODate(item.date.trim())
        ? item.date.trim()
        : '';
    if (!date) continue;
    const minutes =
      typeof item.minutes === 'number' && Number.isFinite(item.minutes) && item.minutes >= 0
        ? Math.round(item.minutes)
        : 0;
    if (minutes <= 0) continue;
    list.push({
      date,
      minutes,
      subject:
        typeof item.subject === 'string' && item.subject.trim()
          ? item.subject.trim()
          : 'Other',
      topic: typeof item.topic === 'string' ? item.topic : '',
      at: typeof item.at === 'string' && item.at ? item.at : `${date}T12:00:00.000Z`,
    });
  }
  return list;
};

const sanitizeRoutineChecks = (
  raw: unknown
): Record<string, Record<string, boolean>> => {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, Record<string, boolean>> = {};
  for (const [dayKey, dayMap] of Object.entries(raw)) {
    if (!isPlainObject(dayMap)) continue;
    const cleanDayMap: Record<string, boolean> = {};
    let hasEntry = false;
    for (const [slotId, checked] of Object.entries(dayMap)) {
      if (typeof checked === 'boolean') {
        cleanDayMap[slotId] = checked;
        hasEntry = true;
      }
    }
    if (hasEntry) {
      result[dayKey] = cleanDayMap;
    }
  }
  return result;
};

const sanitizeExamChecklist = (raw: unknown): Record<string, boolean> => {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'boolean') {
      result[key] = val;
    }
  }
  return result;
};

const VALID_DAY_META: Record<DayKey, { shortLabel: string; label: string }> = {
  monday: { shortLabel: 'Mon', label: 'Monday' },
  tuesday: { shortLabel: 'Tue', label: 'Tuesday' },
  wednesday: { shortLabel: 'Wed', label: 'Wednesday' },
  thursday: { shortLabel: 'Thu', label: 'Thursday' },
  friday: { shortLabel: 'Fri', label: 'Friday' },
  saturday: { shortLabel: 'Sat', label: 'Saturday' },
  sunday: { shortLabel: 'Sun', label: 'Sunday' },
};

const VALID_SLOT_CATEGORIES = new Set<string>([
  'routine',
  'study',
  'break',
  'tuition',
  'health',
  'recall',
  'error',
  'prep',
]);

const sanitizeCustomWeeklySystem = (
  raw: unknown
): Partial<Record<DayKey, DayPlanData>> => {
  if (!isPlainObject(raw)) return {};
  const result: Partial<Record<DayKey, DayPlanData>> = {};

  for (const [rawKey, rawPlan] of Object.entries(raw)) {
    const key = rawKey.trim().toLowerCase() as DayKey;
    const meta = VALID_DAY_META[key];
    if (!meta || !isPlainObject(rawPlan) || !Array.isArray(rawPlan.slots)) continue;

    const slots: RoutineSlot[] = [];
    for (let i = 0; i < rawPlan.slots.length && slots.length < 30; i++) {
      const s = rawPlan.slots[i];
      if (!isPlainObject(s)) continue;
      const start = typeof s.start === 'string' ? s.start.trim().slice(0, 32) : '';
      const title = typeof s.title === 'string' ? s.title.trim().slice(0, 180) : '';
      if (!start || !title) continue;
      const end = typeof s.end === 'string' ? s.end.trim().slice(0, 32) : '';
      const slotMeta =
        typeof s.meta === 'string' && s.meta.trim() ? s.meta.trim().slice(0, 100) : 'Scheduled';
      const rawCat = typeof s.category === 'string' ? s.category.trim().toLowerCase() : '';
      const category = (VALID_SLOT_CATEGORIES.has(rawCat) ? rawCat : 'study') as SlotCategory;
      const id =
        typeof s.id === 'string' && s.id.trim()
          ? s.id.trim().slice(0, 48)
          : `${key.slice(0, 3)}-ai-${slots.length + 1}`;
      slots.push({
        id,
        start,
        ...(end ? { end } : {}),
        title,
        meta: slotMeta,
        category,
      });
    }

    if (slots.length === 0) continue;

    const specialRuleTitle =
      typeof rawPlan.specialRuleTitle === 'string' && rawPlan.specialRuleTitle.trim()
        ? rawPlan.specialRuleTitle.trim().slice(0, 100)
        : undefined;

    result[key] = {
      key,
      shortLabel: meta.shortLabel,
      label: meta.label,
      subtitle:
        typeof rawPlan.subtitle === 'string' && rawPlan.subtitle.trim()
          ? rawPlan.subtitle.trim().slice(0, 80)
          : 'Custom Study Day',
      primaryFocus:
        typeof rawPlan.primaryFocus === 'string' && rawPlan.primaryFocus.trim()
          ? rawPlan.primaryFocus.trim().slice(0, 160)
          : 'Balanced Madhyamik Study',
      selfStudyTarget:
        typeof rawPlan.selfStudyTarget === 'string' && rawPlan.selfStudyTarget.trim()
          ? rawPlan.selfStudyTarget.trim().slice(0, 40)
          : '4–5 h',
      ...(specialRuleTitle ? { specialRuleTitle } : {}),
      specialRuleText:
        typeof rawPlan.specialRuleText === 'string' && rawPlan.specialRuleText.trim()
          ? rawPlan.specialRuleText.trim().slice(0, 240)
          : 'Follow blocks steadily with short breaks.',
      tuitionSummary:
        typeof rawPlan.tuitionSummary === 'string' && rawPlan.tuitionSummary.trim()
          ? rawPlan.tuitionSummary.trim().slice(0, 160)
          : 'As scheduled',
      slots,
    };
  }

  return result;
};

const isValidISODate = (raw: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

const sanitizeCustomExams = (raw: unknown): ExamItem[] => {
  if (!Array.isArray(raw)) return [];
  const items: ExamItem[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) continue;
    const rawDate = typeof item.date === 'string' ? item.date.trim() : '';
    const date = isValidISODate(rawDate) ? rawDate : '';
    const subject = typeof item.subject === 'string' ? item.subject.trim().slice(0, 80) : '';
    const day = typeof item.day === 'string' ? item.day.trim().slice(0, 20) : '';
    if (!date || !subject) continue;
    items.push({ date, day, subject });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 24);
};

const sanitizeCustomPhases = (raw: unknown): PhaseInfo[] => {
  if (!Array.isArray(raw)) return [];
  const phases: PhaseInfo[] = [];
  for (let i = 0; i < raw.length && phases.length < 10; i++) {
    const item = raw[i];
    if (!isPlainObject(item)) continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 80) : '';
    const period = typeof item.period === 'string' ? item.period.trim().slice(0, 60) : '';
    if (!title) continue;
    const bullets = Array.isArray(item.bullets)
      ? item.bullets
          .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
          .map((b) => b.trim().slice(0, 180))
          .slice(0, 8)
      : [];
    phases.push({
      phase: typeof item.phase === 'number' && Number.isFinite(item.phase) ? item.phase : i + 1,
      period,
      title,
      mission: typeof item.mission === 'string' ? item.mission.trim().slice(0, 140) : '',
      tagline: typeof item.tagline === 'string' ? item.tagline.trim().slice(0, 180) : '',
      bullets,
    });
  }
  return phases;
};


const sanitizeSecondaryExams = (raw: unknown): SecondaryExam[] => {
  if (!Array.isArray(raw)) return [];
  const items: SecondaryExam[] = [];
  for (let i = 0; i < raw.length && items.length < 40; i++) {
    const item = raw[i];
    if (!isPlainObject(item)) continue;
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 100) : '';
    const rawDate = typeof item.date === 'string' ? item.date.trim() : '';
    const date = isValidISODate(rawDate) ? rawDate : '';
    if (!title || !date) continue;
    const subject =
      typeof item.subject === 'string' && item.subject.trim()
        ? item.subject.trim().slice(0, 60)
        : 'Multiple';
    const syllabus =
      typeof item.syllabus === 'string' && item.syllabus.trim()
        ? item.syllabus.trim().slice(0, 200)
        : undefined;
    const marks =
      typeof item.marks === 'number' && Number.isFinite(item.marks) && item.marks > 0
        ? Math.min(1000, Math.round(item.marks))
        : undefined;
    const papers = sanitizeCustomExams(item.papers);
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : `sec-${Date.now()}-${i}`;
    items.push({
      id,
      title,
      date,
      subject,
      ...(syllabus ? { syllabus } : {}),
      ...(marks ? { marks } : {}),
      source: item.source === 'ai' ? 'ai' : 'manual',
      ...(papers.length > 0 ? { papers } : {}),
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
};

const isRecognizedAppPayload = (raw: unknown): raw is Record<string, unknown> => {
  if (!isPlainObject(raw)) return false;
  return (
    'tasks' in raw ||
    'sessions' in raw ||
    'routineChecks' in raw ||
    'reminderTime' in raw ||
    'examChecklist' in raw ||
    'customWeeklySystem' in raw ||
    'examStartDate' in raw ||
    'customExams' in raw ||
    'secondaryExams' in raw
  );
};

export const normalizeAppState = (raw: unknown): AppState | null => {
  if (!isRecognizedAppPayload(raw)) return null;

  // Validate declared collection shapes if present so unrelated JSON files are rejected on import
  if ('tasks' in raw && raw.tasks !== undefined && !Array.isArray(raw.tasks)) {
    return null;
  }
  if ('sessions' in raw && raw.sessions !== undefined && !Array.isArray(raw.sessions)) {
    return null;
  }
  if (
    'routineChecks' in raw &&
    raw.routineChecks !== undefined &&
    !isPlainObject(raw.routineChecks)
  ) {
    return null;
  }
  if (
    'examChecklist' in raw &&
    raw.examChecklist !== undefined &&
    !isPlainObject(raw.examChecklist)
  ) {
    return null;
  }

  const reminderRaw =
    typeof raw.reminderTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.reminderTime)
      ? raw.reminderTime
      : '19:00';

  const motivationalNotificationsEnabled =
    typeof raw.motivationalNotificationsEnabled === 'boolean'
      ? raw.motivationalNotificationsEnabled
      : true;

  const alarmSoundId = sanitizeAlarmSoundId(raw.alarmSoundId);

  const customAlarmSoundUri =
    typeof raw.customAlarmSoundUri === 'string' ? raw.customAlarmSoundUri.trim() : '';

  const customAlarmSoundLabel =
    typeof raw.customAlarmSoundLabel === 'string' ? raw.customAlarmSoundLabel.trim() : '';

  return {
    tasks: sanitizeTasks(raw.tasks),
    sessions: sanitizeSessions(raw.sessions),
    routineChecks: sanitizeRoutineChecks(raw.routineChecks),
    reminderTime: reminderRaw,
    motivationalNotificationsEnabled,
    alarmSoundId,
    customAlarmSoundUri,
    customAlarmSoundLabel,
    examChecklist: sanitizeExamChecklist(raw.examChecklist),
    customWeeklySystem: sanitizeCustomWeeklySystem(raw.customWeeklySystem),
    examStartDate:
      typeof raw.examStartDate === 'string' && isValidISODate(raw.examStartDate.trim())
        ? raw.examStartDate.trim()
        : '',
    examName: typeof raw.examName === 'string' ? raw.examName.trim().slice(0, 60) : '',
    customExams: sanitizeCustomExams(raw.customExams),
    customPhases: sanitizeCustomPhases(raw.customPhases),
    secondaryExams: sanitizeSecondaryExams(raw.secondaryExams),
  };
};

export const hasMeaningfulAppData = (state: AppState): boolean => {
  if (state.tasks.length > 0 || state.sessions.length > 0) return true;
  if (state.reminderTime && state.reminderTime !== '19:00') return true;
  if (state.motivationalNotificationsEnabled === false) return true;
  if (state.alarmSoundId && state.alarmSoundId !== 'classic_chime') return true;
  if (state.customAlarmSoundUri) return true;
  if (state.examStartDate || state.examName) return true;
  if (state.customExams && state.customExams.length > 0) return true;
  if (state.customPhases && state.customPhases.length > 0) return true;
  if (state.secondaryExams && state.secondaryExams.length > 0) return true;
  if (state.customWeeklySystem && Object.keys(state.customWeeklySystem).length > 0) {
    return true;
  }
  for (const dayChecks of Object.values(state.routineChecks)) {
    if (dayChecks && Object.values(dayChecks).some(Boolean)) return true;
  }
  if (state.examChecklist && Object.values(state.examChecklist).some(Boolean)) {
    return true;
  }
  return false;
};

export const wasDataExplicitlyCleared = (): boolean => {
  try {
    return localStorage.getItem(CLEARED_FLAG_KEY) === '1';
  } catch {
    return false;
  }
};

export interface LoadedInitialAppState {
  state: AppState;
  recoveredFromBackup: boolean;
}

const readNormalizedFromKey = (key: string): AppState | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeAppState(parsed);
  } catch {
    return null;
  }
};

export const loadInitialAppState = (): LoadedInitialAppState => {
  const primary = readNormalizedFromKey(STORAGE_KEY);
  const backup = readNormalizedFromKey(BACKUP_STORAGE_KEY);

  if (primary && (hasMeaningfulAppData(primary) || !backup || !hasMeaningfulAppData(backup))) {
    return { state: primary, recoveredFromBackup: false };
  }

  if (backup && !wasDataExplicitlyCleared() && hasMeaningfulAppData(backup)) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(backup));
    } catch {
      // Ignore write failures during initial load
    }
    return { state: backup, recoveredFromBackup: true };
  }

  return {
    state: primary || createEmptyAppState(),
    recoveredFromBackup: false,
  };
};

export const saveAppStateToLocalStorage = (state: AppState): boolean => {
  try {
    const serialized = JSON.stringify(state);
    localStorage.setItem(STORAGE_KEY, serialized);
    localStorage.setItem(BACKUP_STORAGE_KEY, serialized);
    if (hasMeaningfulAppData(state)) {
      localStorage.removeItem(CLEARED_FLAG_KEY);
    }
    return true;
  } catch {
    return false;
  }
};

const openStorageDB = (): Promise<IDBDatabase | null> => {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const readFromIDB = async (recordKey: string): Promise<unknown> => {
  const db = await openStorageDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(recordKey);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
};

const writeToIDB = async (recordKey: string, value: unknown): Promise<void> => {
  const db = await openStorageDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, recordKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
};

const deleteFromIDB = async (recordKey: string): Promise<void> => {
  const db = await openStorageDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(recordKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
};

export const saveAppStateToIndexedDB = async (state: AppState): Promise<void> => {
  await writeToIDB(IDB_APP_RECORD_KEY, {
    state,
    savedAt: Date.now(),
    version: 1,
  });
};

export const loadAppStateFromIndexedDB = async (): Promise<AppState | null> => {
  const raw = await readFromIDB(IDB_APP_RECORD_KEY);
  if (!raw) return null;
  if (isPlainObject(raw) && 'state' in raw) {
    return normalizeAppState(raw.state);
  }
  return normalizeAppState(raw);
};

export const saveTimerStateToLocalStorage = (payload: StoredTimerState): void => {
  try {
    localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
};

export const saveTimerStateToIndexedDB = async (payload: StoredTimerState): Promise<void> => {
  await writeToIDB(IDB_TIMER_RECORD_KEY, payload);
};

export const loadTimerStateFromIndexedDB = async (): Promise<Partial<StoredTimerState> | null> => {
  const raw = await readFromIDB(IDB_TIMER_RECORD_KEY);
  return isPlainObject(raw) ? (raw as Partial<StoredTimerState>) : null;
};

export const clearAllPersistedData = async (): Promise<void> => {
  try {
    localStorage.setItem(CLEARED_FLAG_KEY, '1');
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(BACKUP_STORAGE_KEY);
    localStorage.removeItem(TIMER_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  await Promise.all([
    deleteFromIDB(IDB_APP_RECORD_KEY),
    deleteFromIDB(IDB_TIMER_RECORD_KEY),
  ]);
};

export const requestPersistentBrowserStorage = async (): Promise<void> => {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      const alreadyPersisted =
        typeof navigator.storage.persisted === 'function'
          ? await navigator.storage.persisted()
          : false;
      if (!alreadyPersisted) {
        await navigator.storage.persist();
      }
    }
  } catch {
    // Ignore unsupported persistent storage permission APIs
  }
};

export const mergeAppStates = (base: AppState, extra: AppState): AppState => {
  const taskMap = new Map<number, StudyTask>();
  for (const t of base.tasks) taskMap.set(t.id, t);
  for (const t of extra.tasks) taskMap.set(t.id, t);

  const sessionMap = new Map<string, FocusSession>();
  for (const s of [...base.sessions, ...extra.sessions]) {
    sessionMap.set(`${s.date}|${s.at}|${s.subject}|${s.minutes}`, s);
  }

  const routineChecks: Record<string, Record<string, boolean>> = { ...base.routineChecks };
  for (const [key, dayMap] of Object.entries(extra.routineChecks)) {
    routineChecks[key] = { ...(routineChecks[key] || {}), ...dayMap };
  }

  return {
    tasks: Array.from(taskMap.values()),
    sessions: Array.from(sessionMap.values()),
    routineChecks,
    reminderTime: extra.reminderTime !== '19:00' ? extra.reminderTime : base.reminderTime,
    motivationalNotificationsEnabled:
      typeof extra.motivationalNotificationsEnabled === 'boolean'
        ? extra.motivationalNotificationsEnabled
        : (base.motivationalNotificationsEnabled ?? true),
    alarmSoundId:
      extra.alarmSoundId && extra.alarmSoundId !== 'classic_chime'
        ? extra.alarmSoundId
        : (base.alarmSoundId || 'classic_chime'),
    customAlarmSoundUri: extra.customAlarmSoundUri || base.customAlarmSoundUri || '',
    customAlarmSoundLabel: extra.customAlarmSoundLabel || base.customAlarmSoundLabel || '',
    examChecklist: { ...(base.examChecklist || {}), ...(extra.examChecklist || {}) },
    customWeeklySystem: {
      ...(base.customWeeklySystem || {}),
      ...(extra.customWeeklySystem || {}),
    },
    examStartDate: extra.examStartDate || base.examStartDate || '',
    examName: extra.examName || base.examName || '',
    customExams:
      extra.customExams && extra.customExams.length > 0
        ? extra.customExams
        : base.customExams || [],
    customPhases:
      extra.customPhases && extra.customPhases.length > 0
        ? extra.customPhases
        : base.customPhases || [],
    secondaryExams: Array.from(
      new Map(
        [...(base.secondaryExams || []), ...(extra.secondaryExams || [])].map((e) => [e.id, e])
      ).values()
    ).sort((a, b) => a.date.localeCompare(b.date)),
  };
};
