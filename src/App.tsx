import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type PageId =
  | 'overview'
  | 'planner'
  | 'routine'
  | 'timer'
  | 'practice'
  | 'analytics'
  | 'updates'
  | 'settings';

type TaskFilter = 'all' | 'today' | 'pending' | 'done';

interface StudyTask {
  id: number;
  date: string;
  subject: string;
  title: string;
  duration: number;
  done: boolean;
}

interface FocusSession {
  date: string;
  minutes: number;
  subject: string;
  topic: string;
  at: string;
}

interface QuizAttempt {
  score: number;
  total: number;
  date: string;
}

interface AppState {
  tasks: StudyTask[];
  sessions: FocusSession[];
  quizAttempts: QuizAttempt[];
  reminderTime: string;
}

interface ExamItem {
  date: string;
  day: string;
  subject: string;
}

interface QuizQuestion {
  subject: string;
  q: string;
  opts: string[];
  a: number;
  why: string;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const STORAGE_KEY = 'madhyamik-focus-v1';

const EXAMS: ExamItem[] = [
  { date: '2027-03-02', day: 'Tuesday', subject: 'First Language' },
  { date: '2027-03-03', day: 'Wednesday', subject: 'Second Language' },
  { date: '2027-03-05', day: 'Friday', subject: 'History' },
  { date: '2027-03-08', day: 'Monday', subject: 'Geography' },
  { date: '2027-03-12', day: 'Friday', subject: 'Mathematics' },
  { date: '2027-03-13', day: 'Saturday', subject: 'Physical Science' },
  { date: '2027-03-15', day: 'Monday', subject: 'Life Science' },
  { date: '2027-03-16', day: 'Tuesday', subject: 'Optional Subjects' },
];

const QUESTIONS: QuizQuestion[] = [
  {
    subject: 'Mathematics',
    q: 'The roots of x² − 5x + 6 = 0 are:',
    opts: ['1 and 6', '2 and 3', '−2 and −3', '3 and 5'],
    a: 1,
    why: 'x² − 5x + 6 = (x − 2)(x − 3), so the roots are 2 and 3.',
  },
  {
    subject: 'Physical Science',
    q: 'What is the SI unit of electric current?',
    opts: ['Volt', 'Ohm', 'Ampere', 'Watt'],
    a: 2,
    why: 'Electric current is measured in ampere (A), the SI base unit for current.',
  },
  {
    subject: 'Life Science',
    q: 'Photosynthesis mainly takes place in which cell organelle?',
    opts: ['Mitochondrion', 'Chloroplast', 'Nucleus', 'Ribosome'],
    a: 1,
    why: 'Chloroplasts contain chlorophyll and are the main site of photosynthesis in green plant cells.',
  },
  {
    subject: 'History',
    q: 'Who was the Viceroy of India when the Partition of Bengal took place in 1905?',
    opts: ['Lord Curzon', 'Lord Ripon', 'Lord Dalhousie', 'Lord Mountbatten'],
    a: 0,
    why: 'The Partition of Bengal in 1905 was carried out during the viceroyalty of Lord Curzon.',
  },
  {
    subject: 'English',
    q: 'Choose the correct verb: “She ___ to school every day.”',
    opts: ['go', 'goes', 'going', 'gone'],
    a: 1,
    why: '“She” is third-person singular, so the simple present form is “goes”.',
  },
];

const SUBJECT_PROGRESS_LIST = [
  'History',
  'Mathematics',
  'Physical Science',
  'Life Science',
  'Geography',
  'Bengali',
  'English',
];

const PLANNER_SUBJECTS = [
  'History',
  'Mathematics',
  'Physical Science',
  'Life Science',
  'Geography',
  'Bengali',
  'English',
  'Optional Subject',
  'Other',
];

const TIMER_SUBJECTS = [
  'History',
  'Mathematics',
  'Physical Science',
  'Life Science',
  'Geography',
  'Bengali',
  'English',
  'Other',
];

const EXAM_CHECKLIST_ITEMS = [
  'Admit card and required stationery ready',
  'Check exam centre and reporting instructions',
  'Reach the centre with enough time',
  'Read the question paper calmly first',
];

const todayISO = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fmtDate = (iso: string): string =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

const minsText = (m: number): string => `${Math.floor(m / 60)}h ${m % 60}m`;

const dayDiff = (date: string): number => {
  const a = new Date(`${todayISO()}T00:00:00`);
  const b = new Date(`${date}T00:00:00`);
  return Math.max(0, Math.ceil((b.getTime() - a.getTime()) / 86400000));
};

const getDefaultTasks = (): StudyTask[] => {
  const today = todayISO();
  return [
    { id: 1, date: today, subject: 'History', title: 'Revise one important History topic', duration: 30, done: false },
    { id: 2, date: today, subject: 'Mathematics', title: 'Solve 10 Mathematics problems', duration: 45, done: false },
    { id: 3, date: today, subject: 'Physical Science', title: 'Review key formulas and concepts', duration: 30, done: false },
  ];
};

const loadInitialState = (): AppState => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && Array.isArray(saved.tasks)) {
      return {
        tasks: saved.tasks,
        sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
        quizAttempts: Array.isArray(saved.quizAttempts) ? saved.quizAttempts : [],
        reminderTime: typeof saved.reminderTime === 'string' ? saved.reminderTime : '19:00',
      };
    }
  } catch {
    // Ignore invalid storage data
  }
  return {
    tasks: getDefaultTasks(),
    sessions: [],
    quizAttempts: [],
    reminderTime: '19:00',
  };
};

function BrandLogo() {
  return (
    <div className="brand-mark">
      <svg viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
        <path d="m9 9 2 2 4-4" />
      </svg>
    </div>
  );
}

function WeekBars({ sessions }: { sessions: FocusSession[] }) {
  const labels = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const today = todayISO();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const vals = dates.map((d) =>
    sessions.filter((s) => s.date === d).reduce((a, s) => a + s.minutes, 0)
  );
  const max = Math.max(60, ...vals);

  return (
    <div className="week-bars">
      {dates.map((d, i) => {
        const dayIndex = new Date(`${d}T12:00:00`).getDay();
        const barHeight = Math.max(3, (vals[i] / max) * 78);
        return (
          <div className="week-bar-wrap" key={d}>
            <div className="week-val">{vals[i] ? `${vals[i]}m` : ''}</div>
            <div className="week-bar" style={{ height: `${barHeight}px` }} />
            <div className="week-label">{labels[dayIndex]}</div>
          </div>
        );
      })}
    </div>
  );
}

function TaskItemRow({
  task,
  onToggle,
  onDelete,
}: {
  task: StudyTask;
  onToggle: (id: number, done: boolean) => void;
  onDelete: (id: number) => void;
}) {
  return (
    <div className={`task ${task.done ? 'done' : ''}`}>
      <input
        type="checkbox"
        checked={task.done}
        onChange={(e) => onToggle(task.id, e.target.checked)}
        aria-label="Mark task completed"
      />
      <div className="task-main">
        <div className="task-name">{task.title}</div>
        <div className="task-meta">
          {task.subject} · {task.duration} min · {fmtDate(task.date)}
        </div>
      </div>
      <span className={`tag ${task.done ? 'teal' : ''}`}>
        {task.done ? 'Done' : 'Planned'}
      </span>
      <button
        type="button"
        className="text-link"
        onClick={() => onDelete(task.id)}
        title="Delete task"
      >
        ✕
      </button>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<AppState>(loadInitialState);
  const [activePage, setActivePage] = useState<PageId>('overview');

  // Toast
  const [toastMsg, setToastMsg] = useState('');
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastVisible(true);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastVisible(false);
    }, 2400);
  }, []);

  // Persist state
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  // Service worker
  useEffect(() => {
    if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  // Install prompt
  const installPromptRef = useRef<BeforeInstallPromptEvent | null>(null);
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      installPromptRef.current = e as BeforeInstallPromptEvent;
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallClick = async () => {
    if (installPromptRef.current) {
      await installPromptRef.current.prompt();
      await installPromptRef.current.userChoice;
      installPromptRef.current = null;
    } else {
      showToast('Use your browser menu and choose “Add to Home screen” when available.');
    }
  };

  // Daily reminder scheduling
  const reminderTimeoutRef = useRef<number | null>(null);
  const [reminderInput, setReminderInput] = useState(state.reminderTime || '19:00');

  useEffect(() => {
    setReminderInput(state.reminderTime || '19:00');
  }, [state.reminderTime]);

  const scheduleReminder = useCallback((timeStr: string) => {
    if (reminderTimeoutRef.current !== null) {
      window.clearTimeout(reminderTimeoutRef.current);
    }
    const [h, m] = (timeStr || '19:00').split(':').map(Number);
    const now = new Date();
    const next = new Date();
    next.setHours(h, m, 0, 0);
    if (next <= now) {
      next.setDate(next.getDate() + 1);
    }
    reminderTimeoutRef.current = window.setTimeout(() => {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('Madhyamik Focus', {
          body: 'Your planned study time is here. Open your study plan and choose one small task.',
        });
      }
      scheduleReminder(timeStr);
    }, next.getTime() - now.getTime());
  }, []);

  useEffect(() => {
    scheduleReminder(state.reminderTime || '19:00');
    return () => {
      if (reminderTimeoutRef.current !== null) {
        window.clearTimeout(reminderTimeoutRef.current);
      }
    };
  }, [state.reminderTime, scheduleReminder]);

  const requestNotifications = async () => {
    if (!('Notification' in window)) {
      showToast('Notifications are not supported by this browser');
      return;
    }
    const p = await Notification.requestPermission();
    showToast(
      p === 'granted'
        ? 'Notifications enabled'
        : p === 'denied'
          ? 'Notifications were blocked'
          : 'Permission not granted'
    );
  };

  const navigate = (page: PageId) => {
    setActivePage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Planner form state
  const [taskDate, setTaskDate] = useState(todayISO);
  const [taskSubject, setTaskSubject] = useState('History');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDuration, setTaskDuration] = useState(25);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = taskTitle.trim();
    if (!trimmed) return;
    setState((prev) => ({
      ...prev,
      tasks: [
        ...prev.tasks,
        {
          id: Date.now(),
          date: taskDate,
          subject: taskSubject,
          title: trimmed,
          duration: taskDuration,
          done: false,
        },
      ],
    }));
    setTaskTitle('');
    showToast('Task added to your plan');
  };

  const toggleTask = (id: number, done: boolean) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === id ? { ...t, done } : t)),
    }));
  };

  const deleteTask = (id: number) => {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== id),
    }));
    showToast('Task removed');
  };

  // Focus timer state
  const [durationSec, setDurationSec] = useState(25 * 60);
  const [remainingSec, setRemainingSec] = useState(25 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [focusSubject, setFocusSubject] = useState('History');
  const [focusTopic, setFocusTopic] = useState('');

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          setTimerRunning(false);
          const mins = Math.max(1, Math.round(durationSec / 60));
          setState((s) => ({
            ...s,
            sessions: [
              ...s.sessions,
              {
                date: todayISO(),
                minutes: mins,
                subject: focusSubject,
                topic: focusTopic.trim(),
                at: new Date().toISOString(),
              },
            ],
          }));
          showToast('Focus session saved');
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('Focus session complete', {
              body: `${mins} minutes recorded for ${focusSubject}.`,
            });
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning, durationSec, focusSubject, focusTopic, showToast]);

  const handleTimerStartPause = () => {
    if (timerRunning) {
      setTimerRunning(false);
      return;
    }
    if (remainingSec === 0) {
      setRemainingSec(durationSec);
    }
    setTimerRunning(true);
  };

  const handleTimerReset = () => {
    setTimerRunning(false);
    setRemainingSec(durationSec);
  };

  const handleSelectPreset = (minutes: number) => {
    setTimerRunning(false);
    const secs = minutes * 60;
    setDurationSec(secs);
    setRemainingSec(secs);
  };

  // Quiz state
  const [qIndex, setQIndex] = useState(0);
  const [score, setScore] = useState(0);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);
  const [quizFinished, setQuizFinished] = useState(false);

  const handleAnswerQuiz = (choice: number) => {
    if (selectedOpt !== null || quizFinished) return;
    setSelectedOpt(choice);
    if (choice === QUESTIONS[qIndex].a) {
      setScore((s) => s + 1);
    }
  };

  const handleNextQuiz = () => {
    if (selectedOpt === null || quizFinished) return;
    if (qIndex < QUESTIONS.length - 1) {
      setQIndex((i) => i + 1);
      setSelectedOpt(null);
    } else {
      setQuizFinished(true);
      setState((prev) => ({
        ...prev,
        quizAttempts: [
          ...prev.quizAttempts,
          { score, total: QUESTIONS.length, date: todayISO() },
        ],
      }));
    }
  };

  const handleRestartQuiz = () => {
    setQIndex(0);
    setScore(0);
    setSelectedOpt(null);
    setQuizFinished(false);
  };

  // Clear data confirmation modal
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // Derived metrics
  const today = todayISO();
  const todayPillText = useMemo(
    () =>
      new Date().toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    []
  );

  const currentExam = useMemo(
    () => EXAMS.find((x) => x.date >= today) || EXAMS[EXAMS.length - 1],
    [today]
  );

  const weekSessions = useMemo(() => {
    const start = addDays(today, -6);
    return state.sessions.filter((s) => s.date >= start && s.date <= today);
  }, [state.sessions, today]);

  const weekMinutes = weekSessions.reduce((a, s) => a + s.minutes, 0);
  const totalMinutes = state.sessions.reduce((a, s) => a + s.minutes, 0);
  const todaysFocusMinutes = state.sessions
    .filter((s) => s.date === today)
    .reduce((a, s) => a + s.minutes, 0);

  const doneCount = state.tasks.filter((t) => t.done).length;
  const totalTasksCount = state.tasks.length;
  const completionRate = totalTasksCount
    ? Math.round((doneCount / totalTasksCount) * 100)
    : 0;

  const accuracy = state.quizAttempts.length
    ? Math.round(
        (state.quizAttempts.reduce((a, q) => a + q.score / q.total, 0) /
          state.quizAttempts.length) *
          100
      )
    : null;

  const todayTasks = state.tasks.filter((t) => t.date === today);

  const filteredTasks = useMemo(() => {
    const sorted = [...state.tasks].sort((a, b) => a.date.localeCompare(b.date));
    if (taskFilter === 'today') return sorted.filter((t) => t.date === today);
    if (taskFilter === 'pending') return sorted.filter((t) => !t.done);
    if (taskFilter === 'done') return sorted.filter((t) => t.done);
    return sorted;
  }, [state.tasks, taskFilter, today]);

  const timerMinutes = Math.floor(remainingSec / 60);
  const timerSeconds = remainingSec % 60;
  const timerProgress = (1 - remainingSec / durationSec) * 100;
  const timerStateLabel = timerRunning
    ? 'Focus in progress'
    : remainingSec === 0
      ? 'Session complete'
      : 'Ready to focus';

  const currentQuestion = QUESTIONS[qIndex];
  const quizPct = Math.round((score / QUESTIONS.length) * 100);
  const quizBarWidth = quizFinished ? 100 : ((qIndex + 1) / QUESTIONS.length) * 100;

  const exportData = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'madhyamik-focus-backup.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const clearAllData = () => {
    setState({
      tasks: [],
      sessions: [],
      quizAttempts: [],
      reminderTime: '19:00',
    });
    setConfirmClearOpen(false);
    showToast('Local data cleared');
  };

  const crumbLabel = `Workspace / ${activePage[0].toUpperCase() + activePage.slice(1)}`;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo />
          <div>
            <div className="brand-name">Madhyamik Focus</div>
            <div className="brand-sub">CLASS 10 · WBBSE 2027</div>
          </div>
        </div>
        <div className="nav-label">Workspace</div>
        <nav className="nav">
          <button
            type="button"
            className={`nav-btn ${activePage === 'overview' ? 'active' : ''}`}
            onClick={() => navigate('overview')}
          >
            <span className="nav-ico">⌂</span>Overview
          </button>
          <button
            type="button"
            className={`nav-btn ${activePage === 'planner' ? 'active' : ''}`}
            onClick={() => navigate('planner')}
          >
            <span className="nav-ico">▦</span>Study Planner
          </button>
          <button
            type="button"
            className={`nav-btn ${activePage === 'routine' ? 'active' : ''}`}
            onClick={() => navigate('routine')}
          >
            <span className="nav-ico">▤</span>Exam Routine
          </button>
          <button
            type="button"
            className={`nav-btn ${activePage === 'timer' ? 'active' : ''}`}
            onClick={() => navigate('timer')}
          >
            <span className="nav-ico">◷</span>Focus Timer
          </button>
          <button
            type="button"
            className={`nav-btn ${activePage === 'practice' ? 'active' : ''}`}
            onClick={() => navigate('practice')}
          >
            <span className="nav-ico">✎</span>Practice Quiz
          </button>
          <button
            type="button"
            className={`nav-btn ${activePage === 'analytics' ? 'active' : ''}`}
            onClick={() => navigate('analytics')}
          >
            <span className="nav-ico">▥</span>Progress
          </button>
        </nav>
        <div className="side-bottom">
          <div className="nav-label">System</div>
          <nav className="nav">
            <button
              type="button"
              className={`nav-btn ${activePage === 'updates' ? 'active' : ''}`}
              onClick={() => navigate('updates')}
            >
              <span className="nav-ico">◉</span>Board Updates
            </button>
            <button
              type="button"
              className={`nav-btn ${activePage === 'settings' ? 'active' : ''}`}
              onClick={() => navigate('settings')}
            >
              <span className="nav-ico">⚙</span>Settings
            </button>
          </nav>
          <div className="offline-chip">
            <span className="dot" />
            <span>Offline-ready · Data on this device</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="mobile-head">
            <BrandLogo />
            <div>
              <div className="brand-name">Madhyamik Focus</div>
              <div className="brand-sub">WBBSE · 2027</div>
            </div>
          </div>
          <div className="crumb">{crumbLabel}</div>
          <div className="top-actions">
            <span className="today-pill">{todayPillText}</span>
            <button
              type="button"
              className="icon-btn"
              title="Enable reminders"
              onClick={requestNotifications}
            >
              ♧
            </button>
          </div>
        </header>

        {/* Overview */}
        <section className={`page ${activePage === 'overview' ? 'active' : ''}`}>
          <div className="hero">
            <div className="hero-left">
              <div className="eyebrow">Your exam journey · 2027</div>
              <h1>Make every study session count.</h1>
              <p>
                Your personal space to plan chapters, stay consistent, practise exam-style questions and track your Madhyamik preparation.
              </p>
            </div>
            <div className="hero-right">
              <div className="count-num">{dayDiff('2027-03-02')}</div>
              <div>
                <div className="count-label">Days to first paper</div>
                <div className="count-date">02 March 2027</div>
              </div>
            </div>
          </div>

          <div className="grid stats">
            <div className="stat">
              <div className="stat-head">
                Study time · this week <span className="stat-icon">◷</span>
              </div>
              <div className="stat-value">{minsText(weekMinutes)}</div>
              <div className="stat-note">Recorded focus sessions</div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Tasks completed <span className="stat-icon">✓</span>
              </div>
              <div className="stat-value">{completionRate}%</div>
              <div className="stat-note">
                {doneCount} of {totalTasksCount} planned tasks
              </div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Practice accuracy <span className="stat-icon">✎</span>
              </div>
              <div className="stat-value">{accuracy === null ? '—' : `${accuracy}%`}</div>
              <div className="stat-note">Across completed quiz attempts</div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Next exam <span className="stat-icon">⌁</span>
              </div>
              <div className="stat-value">{currentExam.subject}</div>
              <div className="stat-note">{fmtDate(currentExam.date)}</div>
            </div>
          </div>

          <div className="grid two-col">
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Today&apos;s study plan</div>
                  <div className="card-sub">Keep your daily goals visible and manageable.</div>
                </div>
                <button type="button" className="text-link" onClick={() => navigate('planner')}>
                  Manage plan →
                </button>
              </div>
              <div className="task-list">
                {todayTasks.length ? (
                  todayTasks.map((t) => (
                    <TaskItemRow key={t.id} task={t} onToggle={toggleTask} onDelete={deleteTask} />
                  ))
                ) : (
                  <div className="empty">No tasks planned for today. Add a goal in Study Planner.</div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Latest board update</div>
                  <div className="card-sub">Checked against the latest available notice.</div>
                </div>
                <span className="tag amber">Updated 02 Nov</span>
              </div>
              <div className="update-box">
                <div className="update-date">WBBSE · MEMO 16/PRES/26</div>
                <h3>Madhyamik 2027 exam dates revised</h3>
                <p>
                  The revised programme moves the main written papers to 2–16 March 2027. The earlier February dates should not be used.
                </p>
                <div className="update-actions">
                  <button
                    type="button"
                    className="small-btn primary"
                    onClick={() => navigate('routine')}
                  >
                    View revised routine
                  </button>
                  <a
                    className="small-btn"
                    href="https://wbbse.wb.gov.in/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    WBBSE website ↗
                  </a>
                </div>
              </div>
              <div className="notice">
                Reminder: WBBSE&apos;s school enrolment window for Madhyamik 2027 is listed as 2–19 December 2026. This is a school-admin process; check with your school rather than submitting anything yourself.
              </div>
            </div>
          </div>

          <div className="grid two-col mt-16">
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">This week&apos;s focus</div>
                  <div className="card-sub">Hours saved from your completed timer sessions.</div>
                </div>
                <button type="button" className="text-link" onClick={() => navigate('analytics')}>
                  Full progress →
                </button>
              </div>
              <WeekBars sessions={weekSessions} />
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Quick actions</div>
                  <div className="card-sub">Jump straight into your next task.</div>
                </div>
              </div>
              <div className="grid quick-actions-grid">
                <button type="button" className="secondary-btn" onClick={() => navigate('timer')}>
                  ◷ Start focus
                </button>
                <button type="button" className="secondary-btn" onClick={() => navigate('practice')}>
                  ✎ Take a quiz
                </button>
                <button type="button" className="secondary-btn" onClick={() => navigate('planner')}>
                  ＋ Add task
                </button>
                <button type="button" className="secondary-btn" onClick={() => navigate('routine')}>
                  ▤ Exam routine
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Planner */}
        <section className={`page ${activePage === 'planner' ? 'active' : ''}`}>
          <div className="section-title">Study Planner</div>
          <p className="section-desc">
            Create your own daily goals. Your plan text is saved exactly as you enter it, in any language.
          </p>
          <div className="grid two-col">
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Add a study task</div>
                  <div className="card-sub">Choose a date, subject and a clear target.</div>
                </div>
              </div>
              <form onSubmit={handleAddTask}>
                <div className="form-row">
                  <div className="field">
                    <label htmlFor="taskDate">DATE</label>
                    <input
                      id="taskDate"
                      type="date"
                      value={taskDate}
                      onChange={(e) => setTaskDate(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="taskSubject">SUBJECT</label>
                    <select
                      id="taskSubject"
                      value={taskSubject}
                      onChange={(e) => setTaskSubject(e.target.value)}
                    >
                      {PLANNER_SUBJECTS.map((subj) => (
                        <option key={subj} value={subj}>
                          {subj}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="field mt-12">
                  <label htmlFor="taskTitle">YOUR TASK / PERSONAL PLAN</label>
                  <input
                    id="taskTitle"
                    maxLength={120}
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="e.g. Revise Chapter 3, solve 10 questions…"
                    required
                  />
                </div>
                <div className="form-row form-row-end">
                  <div className="field">
                    <label htmlFor="taskDuration">TARGET DURATION</label>
                    <select
                      id="taskDuration"
                      value={taskDuration}
                      onChange={(e) => setTaskDuration(Number(e.target.value))}
                    >
                      <option value={25}>25 minutes</option>
                      <option value={30}>30 minutes</option>
                      <option value={45}>45 minutes</option>
                      <option value={60}>60 minutes</option>
                      <option value={90}>90 minutes</option>
                    </select>
                  </div>
                  <button className="primary-btn" type="submit">
                    ＋ Add to plan
                  </button>
                </div>
              </form>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Plan progress</div>
                  <div className="card-sub">Your completion rate for all saved tasks.</div>
                </div>
                <span className="tag teal">{completionRate}% done</span>
              </div>
              <div className="progress-track planner-track">
                <div className="progress-fill" style={{ width: `${completionRate}%` }} />
              </div>
              <div className="progress-list">
                {SUBJECT_PROGRESS_LIST.map((subj) => {
                  const a = state.tasks.filter((t) => t.subject === subj);
                  const d = a.filter((t) => t.done).length;
                  const p = a.length ? Math.round((d / a.length) * 100) : 0;
                  return (
                    <div className="progress-row" key={subj}>
                      <span>{subj}</span>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${p}%` }} />
                      </div>
                      <span>{a.length ? `${d}/${a.length}` : '—'}</span>
                    </div>
                  );
                })}
              </div>
              <div className="notice mt-16">
                Tip: Break large chapters into small targets. You can keep personal timetable notes in Bengali or any language—nothing is automatically translated.
              </div>
            </div>
          </div>

          <div className="card mt-16">
            <div className="card-head">
              <div>
                <div className="card-title">Your saved tasks</div>
                <div className="card-sub">Mark tasks complete or remove them when your plan changes.</div>
              </div>
              <select
                className="task-filter-select"
                value={taskFilter}
                onChange={(e) => setTaskFilter(e.target.value as TaskFilter)}
              >
                <option value="all">All tasks</option>
                <option value="today">Today</option>
                <option value="pending">Pending</option>
                <option value="done">Completed</option>
              </select>
            </div>
            <div className="task-list">
              {filteredTasks.length ? (
                filteredTasks.map((t) => (
                  <TaskItemRow key={t.id} task={t} onToggle={toggleTask} onDelete={deleteTask} />
                ))
              ) : (
                <div className="empty">Nothing here yet. Add a study task above.</div>
              )}
            </div>
          </div>
        </section>

        {/* Routine */}
        <section className={`page ${activePage === 'routine' ? 'active' : ''}`}>
          <div className="section-title">Madhyamik 2027 · Exam Routine</div>
          <p className="section-desc">
            Revised programme dated 2 November 2026 · WBBSE Memo No. 16/Pres/26.
          </p>
          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">Main written examination</div>
                <div className="card-sub">
                  One paper per day · first 15 minutes are for reading the question paper.
                </div>
              </div>
              <span className="tag teal">Revised schedule</span>
            </div>
            <div className="routine">
              {EXAMS.map((x) => (
                <div
                  key={x.date}
                  className={`routine-row ${x.date === currentExam.date ? 'next' : ''}`}
                >
                  <div>
                    <div className="routine-date">{fmtDate(x.date)}</div>
                    <div className="routine-day">{x.day}</div>
                  </div>
                  <div>
                    <div className="routine-subject">{x.subject}</div>
                    <div className="routine-day">
                      {x.date === currentExam.date ? 'Next scheduled paper' : 'Madhyamik 2027'}
                    </div>
                  </div>
                  <div className="routine-time">10:45 AM – 2:00 PM</div>
                </div>
              ))}
            </div>
            <div className="notice mt-14">
              The original programme states 10:45 AM–2:00 PM, with 10:45–11:00 AM for reading. Confirm the time and any later changes with the latest WBBSE notice and your school.
            </div>
            <div className="update-actions">
              <a
                className="small-btn primary"
                href="https://drive.google.com/file/d/1Yr2KdB_zk2n4I9hR1E-vCLY57au27GKk/view?usp=sharing"
                target="_blank"
                rel="noreferrer"
              >
                Open revised programme PDF ↗
              </a>
              <a
                className="small-btn"
                href="https://wbbse.wb.gov.in/"
                target="_blank"
                rel="noreferrer"
              >
                Official WBBSE site ↗
              </a>
            </div>
          </div>

          <div className="grid two-col mt-16">
            <div className="card">
              <div className="card-title">Exam-day checklist</div>
              <div className="card-sub mb-12">
                A simple checklist you can review before each paper.
              </div>
              <div className="task-list">
                {EXAM_CHECKLIST_ITEMS.map((item) => (
                  <label className="task" key={item}>
                    <input type="checkbox" />
                    <span className="task-main">
                      <span className="task-name">{item}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="card">
              <div className="card-title">Routine source</div>
              <p className="card-sub routine-source-copy">
                The revised dates are listed in the WBBSE President&apos;s Memo No. 16/Pres/26 dated 02.11.2026. The official board website remains the primary place to check for later corrections.
              </p>
              <a
                className="small-btn"
                href="https://wbbse.wb.gov.in/"
                target="_blank"
                rel="noreferrer"
              >
                Visit WBBSE ↗
              </a>
            </div>
          </div>
        </section>

        {/* Timer */}
        <section className={`page ${activePage === 'timer' ? 'active' : ''}`}>
          <div className="section-title">Focus Timer</div>
          <p className="section-desc">
            Use a focused block, take a break and let your study time add up.
          </p>
          <div className="timer-layout">
            <div className="card timer-card">
              <div className="eyebrow">Deep work session</div>
              <div
                className="timer-ring"
                style={{ '--progress': `${timerProgress}%` } as React.CSSProperties}
              >
                <div className="timer-time">
                  {String(timerMinutes).padStart(2, '0')}:{String(timerSeconds).padStart(2, '0')}
                </div>
              </div>
              <div className="timer-label">{timerStateLabel}</div>
              <div className="timer-presets">
                {[25, 45, 60, 90].map((min) => (
                  <button
                    key={min}
                    type="button"
                    className={`preset ${durationSec === min * 60 ? 'active' : ''}`}
                    onClick={() => handleSelectPreset(min)}
                  >
                    {min} min
                  </button>
                ))}
              </div>
              <div className="timer-actions">
                <button
                  type="button"
                  className="primary-btn big-start"
                  onClick={handleTimerStartPause}
                >
                  {timerRunning ? 'Pause' : 'Start session'}
                </button>
                <button type="button" className="secondary-btn" onClick={handleTimerReset}>
                  Reset
                </button>
              </div>
              <div className="focus-note">Keep this tab open while the timer is running.</div>
            </div>

            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Session details</div>
                  <div className="card-sub">Choose what you&apos;re working on.</div>
                </div>
              </div>
              <div className="field">
                <label htmlFor="focusSubject">SUBJECT</label>
                <select
                  id="focusSubject"
                  value={focusSubject}
                  onChange={(e) => setFocusSubject(e.target.value)}
                >
                  {TIMER_SUBJECTS.map((subj) => (
                    <option key={subj} value={subj}>
                      {subj}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field mt-12">
                <label htmlFor="focusTopic">TOPIC (OPTIONAL)</label>
                <input
                  id="focusTopic"
                  value={focusTopic}
                  onChange={(e) => setFocusTopic(e.target.value)}
                  placeholder="e.g. Chapter 4 revision"
                />
              </div>
              <div className="today-total-wrap">
                <div className="card-title">Today&apos;s total</div>
                <div className="stat-value">{minsText(todaysFocusMinutes)}</div>
                <div className="stat-note">Completed timer sessions</div>
              </div>
              <div className="notice mt-16">
                This timer records completed sessions on this device. It does not block apps or track activity outside this page.
              </div>
            </div>
          </div>
        </section>

        {/* Practice */}
        <section className={`page ${activePage === 'practice' ? 'active' : ''}`}>
          <div className="section-title">Practice Quiz</div>
          <p className="section-desc">
            A small starter set to test the quiz flow. These are sample questions, not an official WBBSE question bank.
          </p>
          <div className="grid two-col">
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    {quizFinished ? 'Quiz complete' : `${currentQuestion.subject} · Starter question`}
                  </div>
                  <div className="card-sub">
                    {quizFinished
                      ? `${QUESTIONS.length} questions completed`
                      : `Question ${qIndex + 1} of ${QUESTIONS.length}`}
                  </div>
                </div>
                <span className="tag">Score: {score}</span>
              </div>
              <div className="progress-track quiz-track">
                <div className="progress-fill" style={{ width: `${quizBarWidth}%` }} />
              </div>

              {quizFinished ? (
                <>
                  <div className="quiz-q">
                    You scored {score} out of {QUESTIONS.length}.
                  </div>
                  <div className="quiz-options">
                    <div className="notice">
                      {quizPct >= 80
                        ? 'Great work. Review the explanations and keep practising.'
                        : quizPct >= 60
                          ? 'Good attempt. Review the questions you missed.'
                          : 'Use the explanations to revise the concepts, then try again.'}
                      <br />
                      <br />
                      Accuracy: <b>{quizPct}%</b>
                    </div>
                  </div>
                  <div className="quiz-feedback">Your result has been saved to Progress.</div>
                </>
              ) : (
                <>
                  <div className="quiz-q">{currentQuestion.q}</div>
                  <div className="quiz-options">
                    {currentQuestion.opts.map((opt, idx) => {
                      let cls = 'quiz-option';
                      if (selectedOpt !== null) {
                        if (idx === currentQuestion.a) cls += ' correct';
                        else if (idx === selectedOpt) cls += ' wrong';
                      }
                      return (
                        <button
                          key={opt}
                          type="button"
                          className={cls}
                          disabled={selectedOpt !== null}
                          onClick={() => handleAnswerQuiz(idx)}
                        >
                          {String.fromCharCode(65 + idx)}. {opt}
                        </button>
                      );
                    })}
                  </div>
                  <div className="quiz-feedback">
                    {selectedOpt === null
                      ? 'Choose the best answer.'
                      : `${selectedOpt === currentQuestion.a ? 'Correct. ' : 'Not quite. '}${currentQuestion.why}`}
                  </div>
                </>
              )}

              <div className="update-actions mt-14">
                <button
                  type="button"
                  className="primary-btn"
                  disabled={selectedOpt === null || quizFinished}
                  onClick={handleNextQuiz}
                >
                  {quizFinished
                    ? 'Finished'
                    : qIndex === QUESTIONS.length - 1
                      ? 'See result →'
                      : 'Next question →'}
                </button>
                <button type="button" className="secondary-btn" onClick={handleRestartQuiz}>
                  Restart quiz
                </button>
              </div>
            </div>

            <div className="card">
              <div className="card-title">How practice works</div>
              <div className="progress-list mt-15">
                <div>
                  <div className="task-name">1. Read carefully</div>
                  <div className="task-meta">Take your time with each question.</div>
                </div>
                <div>
                  <div className="task-name">2. Choose one answer</div>
                  <div className="task-meta">You will see a short explanation after answering.</div>
                </div>
                <div>
                  <div className="task-name">3. Review your result</div>
                  <div className="task-meta">Your score is saved in local progress.</div>
                </div>
              </div>
              <div className="notice mt-18">
                To make a full exam-grade question bank, add questions from your WBBSE textbook or verified school materials. The sample set here is only a demonstration.
              </div>
            </div>
          </div>
        </section>

        {/* Analytics */}
        <section className={`page ${activePage === 'analytics' ? 'active' : ''}`}>
          <div className="section-title">Your Progress</div>
          <p className="section-desc">
            A local snapshot of your study consistency and practice activity.
          </p>
          <div className="grid stats">
            <div className="stat">
              <div className="stat-head">
                Total focus time <span className="stat-icon">◷</span>
              </div>
              <div className="stat-value">{minsText(totalMinutes)}</div>
              <div className="stat-note">All recorded sessions</div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Completed tasks <span className="stat-icon">✓</span>
              </div>
              <div className="stat-value">{doneCount}</div>
              <div className="stat-note">Tasks marked done</div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Quiz attempts <span className="stat-icon">✎</span>
              </div>
              <div className="stat-value">{state.quizAttempts.length}</div>
              <div className="stat-note">Completed starter quizzes</div>
            </div>
            <div className="stat">
              <div className="stat-head">
                Average accuracy <span className="stat-icon">◎</span>
              </div>
              <div className="stat-value">{accuracy === null ? '—' : `${accuracy}%`}</div>
              <div className="stat-note">Across all attempts</div>
            </div>
          </div>
          <div className="grid two-col">
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Study time · last 7 days</div>
                  <div className="card-sub">Only sessions saved on this device appear here.</div>
                </div>
              </div>
              <WeekBars sessions={weekSessions} />
            </div>
            <div className="card">
              <div className="card-title">Subject task progress</div>
              <div className="card-sub mb-17">
                Completed tasks compared with planned tasks.
              </div>
              <div className="progress-list">
                {SUBJECT_PROGRESS_LIST.map((subj) => {
                  const a = state.tasks.filter((t) => t.subject === subj);
                  const d = a.filter((t) => t.done).length;
                  const p = a.length ? Math.round((d / a.length) * 100) : 0;
                  return (
                    <div className="progress-row" key={subj}>
                      <span>{subj}</span>
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${p}%` }} />
                      </div>
                      <span>{p}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Updates */}
        <section className={`page ${activePage === 'updates' ? 'active' : ''}`}>
          <div className="section-title">Board Updates</div>
          <p className="section-desc">
            Key items currently reflected in this app. Always verify later changes with WBBSE or your school.
          </p>
          <div className="card">
            <div className="update-box">
              <div className="update-date">02 NOVEMBER 2026 · MEMO 16/PRES/26</div>
              <h3>Revised Madhyamik 2027 examination dates</h3>
              <p>
                Main written papers are scheduled from 2 March to 16 March 2027 in the revised programme, in view of Census 2027 field operations.
              </p>
              <div className="update-actions">
                <a
                  className="small-btn primary"
                  href="https://drive.google.com/file/d/1Yr2KdB_zk2n4I9hR1E-vCLY57au27GKk/view?usp=sharing"
                  target="_blank"
                  rel="noreferrer"
                >
                  Revised routine PDF ↗
                </a>
              </div>
            </div>

            <div className="update-box">
              <div className="update-date">20 NOVEMBER 2026 · NO. DS(E)/116/26</div>
              <h3>Class IX registration update for Madhyamik 2028</h3>
              <p>
                WBBSE listed a late-fee registration notice for the next examination year. This is not a task for current Madhyamik 2027 candidates.
              </p>
            </div>

            <div className="update-box">
              <div className="update-date">WBBSE ENROLMENT WINDOW · 02–19 DECEMBER 2026</div>
              <h3>School enrolment process for Madhyamik 2027</h3>
              <p>
                The board&apos;s camp-office schedule says schools complete the eligible-candidate enrolment through the board portal during this period. Ask your school if you need to confirm your status.
              </p>
            </div>

            <div className="notice">
              Sources:{' '}
              <a href="https://wbbse.wb.gov.in/" target="_blank" rel="noreferrer">
                WBBSE official website
              </a>{' '}
              and the reproduced notice page at{' '}
              <a
                href="https://www.wbhmnews.com/2026/05/madhyamik-programme-2027.html?m=1"
                target="_blank"
                rel="noreferrer"
              >
                Paschimbanga HM News
              </a>
              . Update checked: 1 December 2026. This page does not automatically fetch new board notices.
            </div>
          </div>
        </section>

        {/* Settings */}
        <section className={`page ${activePage === 'settings' ? 'active' : ''}`}>
          <div className="section-title">Settings &amp; Data</div>
          <p className="section-desc">
            Manage local reminders, install the app and protect your personal study data.
          </p>
          <div className="grid two-col">
            <div className="card">
              <div className="card-title">Reminders</div>
              <div className="card-sub mb-15">
                Set a daily nudge for your planned study start.
              </div>
              <div className="field">
                <label htmlFor="reminderTime">DAILY REMINDER TIME</label>
                <input
                  type="time"
                  id="reminderTime"
                  value={reminderInput}
                  onChange={(e) => setReminderInput(e.target.value)}
                />
              </div>
              <div className="update-actions">
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    const nextTime = reminderInput || '19:00';
                    setState((prev) => ({ ...prev, reminderTime: nextTime }));
                    scheduleReminder(nextTime);
                    showToast('Daily reminder saved on this device');
                  }}
                >
                  Save reminder
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={requestNotifications}
                >
                  Enable notifications
                </button>
              </div>
              <div className="notice mt-13">
                On-device reminders work while this app is open. Reliable push reminders when the app is closed need a push-notification server, which is not connected in this build.
              </div>
            </div>

            <div className="card">
              <div className="card-title">Install &amp; offline use</div>
              <div className="card-sub mb-14">
                Install Madhyamik Focus on your phone for a home-screen shortcut.
              </div>
              <button type="button" className="primary-btn" onClick={handleInstallClick}>
                Install app
              </button>
              <div className="notice mt-13">
                After the first successful load, the app shell is cached for offline use. Updates and external board links need an internet connection.
              </div>
            </div>
          </div>

          <div className="card mt-16">
            <div className="card-title">Your data</div>
            <div className="card-sub mb-10">
              Study tasks, focus sessions and quiz scores stay in this browser&apos;s local storage.
            </div>
            <div className="settings-list">
              <div className="setting-row">
                <div>
                  <div className="setting-name">Export a backup</div>
                  <div className="setting-desc">
                    Download your saved study data as a JSON file.
                  </div>
                </div>
                <button type="button" className="secondary-btn" onClick={exportData}>
                  Export data
                </button>
              </div>
              <div className="setting-row">
                <div>
                  <div className="setting-name">Clear local data</div>
                  <div className="setting-desc">
                    Remove tasks, focus history and scores from this device.
                  </div>
                </div>
                <button
                  type="button"
                  className="danger-btn"
                  onClick={() => setConfirmClearOpen(true)}
                >
                  Clear data
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <nav className="mobile-nav">
        <button
          type="button"
          className={activePage === 'overview' ? 'active' : ''}
          onClick={() => navigate('overview')}
        >
          <span>⌂</span>Home
        </button>
        <button
          type="button"
          className={activePage === 'planner' ? 'active' : ''}
          onClick={() => navigate('planner')}
        >
          <span>▦</span>Plan
        </button>
        <button
          type="button"
          className={activePage === 'timer' ? 'active' : ''}
          onClick={() => navigate('timer')}
        >
          <span>◷</span>Timer
        </button>
        <button
          type="button"
          className={activePage === 'routine' ? 'active' : ''}
          onClick={() => navigate('routine')}
        >
          <span>▤</span>Routine
        </button>
        <button
          type="button"
          className={activePage === 'practice' ? 'active' : ''}
          onClick={() => navigate('practice')}
        >
          <span>✎</span>Quiz
        </button>
      </nav>

      {confirmClearOpen && (
        <div className="confirm-backdrop" role="dialog" aria-modal="true">
          <div className="confirm-modal">
            <div className="card-title">Clear local data</div>
            <p className="card-sub mt-12">
              Clear all saved tasks, focus sessions and quiz scores on this device?
            </p>
            <div className="update-actions mt-16">
              <button type="button" className="danger-btn" onClick={clearAllData}>
                Clear data
              </button>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setConfirmClearOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={`toast ${toastVisible ? 'show' : ''}`}>{toastMsg}</div>
    </div>
  );
}
