import type { DayKey, DayPlanData, ExamItem, PhaseInfo, RoutineSlot } from '../data/studySystem';
import type { StudyTask } from './storage';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const DEFAULT_PAPER_OFFSETS: Array<{ offset: number; subject: string }> = [
  { offset: 0, subject: 'First Language' },
  { offset: 1, subject: 'Second Language' },
  { offset: 3, subject: 'History' },
  { offset: 6, subject: 'Geography' },
  { offset: 10, subject: 'Mathematics' },
  { offset: 11, subject: 'Physical Science' },
  { offset: 13, subject: 'Life Science' },
  { offset: 14, subject: 'Optional Subjects' },
];

export const isValidISODate = (val: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

export const parseISODate = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const toISODate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const shiftISODate = (iso: string, deltaDays: number): string => {
  const dt = parseISODate(iso);
  dt.setDate(dt.getDate() + deltaDays);
  return toISODate(dt);
};

export const getWeekdayName = (iso: string): string => {
  if (!isValidISODate(iso)) return '';
  return DAY_NAMES[parseISODate(iso).getDay()];
};

export const formatExamLongDate = (iso: string): string => {
  if (!isValidISODate(iso)) return iso;
  const dt = parseISODate(iso);
  const day = String(dt.getDate()).padStart(2, '0');
  return `${day} ${MONTH_NAMES[dt.getMonth()]} ${dt.getFullYear()}`;
};

export const formatShortRange = (startISO: string, endISO: string): string => {
  if (!isValidISODate(startISO) || !isValidISODate(endISO)) return '';
  const a = parseISODate(startISO);
  const b = parseISODate(endISO);
  const startLabel = `${a.getDate()} ${MONTH_SHORT[a.getMonth()]}`;
  const endLabel =
    a.getFullYear() !== b.getFullYear()
      ? `${b.getDate()} ${MONTH_SHORT[b.getMonth()]} ${b.getFullYear()}`
      : `${b.getDate()} ${MONTH_SHORT[b.getMonth()]}`;
  return startISO === endISO ? startLabel : `${startLabel} – ${endLabel}`;
};

export const daysBetweenISO = (fromISO: string, toISO: string): number => {
  if (!isValidISODate(fromISO) || !isValidISODate(toISO)) return 0;
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86400000);
};

/**
 * Generates an exam schedule starting on `startISO` following the WBBSE paper cadence
 * while automatically nudging papers off Sundays.
 */
export const generateExamSchedule = (startISO: string): ExamItem[] => {
  if (!isValidISODate(startISO)) return [];
  const items: ExamItem[] = [];
  let lastUsed = '';

  for (const entry of DEFAULT_PAPER_OFFSETS) {
    let candidate = shiftISODate(startISO, entry.offset);
    if (lastUsed && candidate <= lastUsed) {
      candidate = shiftISODate(lastUsed, 1);
    }
    if (parseISODate(candidate).getDay() === 0 && entry.offset > 0) {
      candidate = shiftISODate(candidate, 1);
    }
    lastUsed = candidate;
    items.push({
      date: candidate,
      day: getWeekdayName(candidate),
      subject: entry.subject,
    });
  }

  return items;
};

/**
 * Normalizes a custom list of exam items, sorting chronologically and updating weekday labels.
 */
export const normalizeCustomExamList = (items: ExamItem[]): ExamItem[] => {
  const clean: ExamItem[] = [];
  for (const item of items) {
    const subject = item.subject.trim();
    if (!subject || !isValidISODate(item.date)) continue;
    clean.push({
      date: item.date,
      day: getWeekdayName(item.date),
      subject,
    });
  }
  return clean.sort((a, b) => a.date.localeCompare(b.date));
};

export interface PersonalizedStudyPlanResult {
  examName: string;
  examStartDate: string;
  daysUntilExam: number;
  intensityLabel: string;
  exams: ExamItem[];
  phases: PhaseInfo[];
  weeklySystem: Record<DayKey, DayPlanData>;
  milestoneTasks: StudyTask[];
}

const buildPhasesForTimeline = (todayISO: string, examStartISO: string): PhaseInfo[] => {
  const totalDays = Math.max(0, daysBetweenISO(todayISO, examStartISO));

  if (totalDays <= 14) {
    const mid = shiftISODate(todayISO, Math.max(0, Math.floor(totalDays * 0.55)));
    return [
      {
        phase: 1,
        period: formatShortRange(todayISO, mid),
        title: 'High-Yield Revision Sprint',
        mission: 'Lock formulas, key diagrams & repeated exam questions',
        tagline: `Final ${totalDays} day${totalDays === 1 ? '' : 's'} — prioritize revision over new chapters.`,
        bullets: [
          'Revise top-weightage chapters in Mathematics, Physical Science, and Life Science first.',
          'Review your Error Book every evening and rewrite common mistakes.',
          'Complete at least 2 timed practice papers under real exam conditions.',
          'Protect 7.5–8 hours of sleep every night.',
        ],
      },
      {
        phase: 2,
        period: formatShortRange(mid, examStartISO),
        title: 'Final Exam Execution',
        mission: 'First-paper readiness & calm recall',
        tagline: 'Shift 60% focus to your opening paper while keeping core formulas sharp.',
        bullets: [
          'Keep study blocks short and focused with active recall.',
          'Avoid starting brand-new topics the day before an exam.',
          'Pack admit card, pens, geometry box, and water bottle the night before.',
          'Follow the 15-minute reading window carefully once inside the exam hall.',
        ],
      },
    ];
  }

  if (totalDays <= 45) {
    const p1End = shiftISODate(todayISO, Math.floor(totalDays * 0.4));
    const p2End = shiftISODate(todayISO, Math.floor(totalDays * 0.78));
    return [
      {
        phase: 1,
        period: formatShortRange(todayISO, p1End),
        title: 'Gap Repair & Consolidation',
        mission: 'Close remaining weak chapters and complete active recall notes',
        tagline: `${totalDays} days left — rapid consolidation mode.`,
        bullets: [
          'Prioritize weak/unfinished chapters in every subject during morning blocks.',
          'Practice Math problems and Science numericals daily with a timer.',
          'Update concise formula, reaction, and diagram sheets.',
        ],
      },
      {
        phase: 2,
        period: formatShortRange(shiftISODate(p1End, 1), p2End),
        title: 'Board Simulation & Mock Tests',
        mission: 'Full timed papers + rigorous error analysis',
        tagline: 'Train speed, presentation, and accuracy on exam-style papers.',
        bullets: [
          'Attempt 2–3 timed full/major papers per week.',
          'Classify every lost mark as Concept, Silly, or Time error.',
          'Drill History/Geography structured answers and maps under timed limits.',
        ],
      },
      {
        phase: 3,
        period: formatShortRange(shiftISODate(p2End, 1), examStartISO),
        title: 'Final Countdown Revision',
        mission: 'Light recall, Error Book mastery, and sleep protection',
        tagline: 'Enter the exam hall sharp, rested, and confident.',
        bullets: [
          'Focus heavily on the first 2 papers during the final week.',
          'Use formulas, flashcards, and previous mistakes instead of rereading full chapters.',
          'Maintain strict 8-hour sleep schedule.',
        ],
      },
    ];
  }

  const p1End = shiftISODate(todayISO, Math.floor(totalDays * 0.3));
  const p2End = shiftISODate(todayISO, Math.floor(totalDays * 0.58));
  const p3End = shiftISODate(todayISO, Math.floor(totalDays * 0.82));
  return [
    {
      phase: 1,
      period: formatShortRange(todayISO, p1End),
      title: 'Foundation & Syllabus Completion',
      mission: 'Strong first-pass mastery across all core subjects',
      tagline: `${totalDays} days available — build rock-solid fundamentals first.`,
      bullets: [
        'Complete core chapters across Mathematics, Sciences, Languages, and Humanities.',
        'Pair every study session with 10 minutes of closed-book active recall.',
        'Start logging tricky mistakes in your Error Book right away.',
      ],
    },
    {
      phase: 2,
      period: formatShortRange(shiftISODate(p1End, 1), p2End),
      title: 'Practice & Board-Style Questions',
      mission: 'Transition from reading to solving written answers',
      tagline: 'Turn understood chapters into high-scoring written responses.',
      bullets: [
        'Solve textbook exercises, board questions, and past-year papers.',
        'Practice Life Science diagrams and Geography maps weekly.',
        'Run one weekly timed test to build writing stamina.',
      ],
    },
    {
      phase: 3,
      period: formatShortRange(shiftISODate(p2End, 1), p3End),
      title: 'Revision Cycles & Mock Tests',
      mission: 'R1–R4 revision loops + timed full-syllabus mocks',
      tagline: 'Eliminate weak areas and stabilize exam-day speed.',
      bullets: [
        'Schedule at least two major timed papers each week.',
        'Review every mistake as Concept, Silly, or Time error.',
        'Target weak chapters systematically until confidence is high.',
      ],
    },
    {
      phase: 4,
      period: formatShortRange(shiftISODate(p3End, 1), examStartISO),
      title: 'Final Execution & Taper',
      mission: 'Formula recall, Error Book polish & rested exam readiness',
      tagline: 'Lock the opening papers and protect sleep.',
      bullets: [
        'Shift 60% focus to your upcoming papers during the final 10 days.',
        'Revise short notes, formulas, dates, and definitions only.',
        'Keep 8 hours of sleep intact before every exam day.',
      ],
    },
  ];
};

const makeDailySlots = (
  prefix: string,
  primaryBlockTitle: string,
  primaryMeta: string,
  secondaryBlockTitle: string,
  secondaryMeta: string,
  afternoonBlockTitle: string,
  afternoonMeta: string,
  eveningTitle: string,
  eveningMeta: string,
  mode: 'sprint' | 'intensive' | 'consolidation' | 'foundation'
): RoutineSlot[] => {
  const recallTitle =
    mode === 'sprint'
      ? 'Rapid Error Book & formula recall'
      : mode === 'intensive'
        ? 'Timed previous-year Q&A recall'
        : 'Active recall (closed book)';
  const testTitle =
    mode === 'sprint'
      ? 'Timed rapid revision drill / short paper'
      : mode === 'intensive'
        ? 'Timed board-style paper practice'
        : 'Practice questions & structured answers';

  return [
    { id: `${prefix}-p-1`, start: '6:00 AM', end: '6:20 AM', title: 'Wake + water + freshen up', meta: 'Routine · 20 min', category: 'routine' },
    { id: `${prefix}-p-2`, start: '6:20 AM', end: '7:40 AM', title: primaryBlockTitle, meta: primaryMeta, category: 'study' },
    { id: `${prefix}-p-3`, start: '7:40 AM', end: '8:15 AM', title: 'Breakfast & rest', meta: 'Break · 35 min', category: 'break' },
    { id: `${prefix}-p-4`, start: '8:15 AM', end: '9:35 AM', title: secondaryBlockTitle, meta: secondaryMeta, category: 'study' },
    { id: `${prefix}-p-5`, start: '9:35 AM', end: '10:00 AM', title: 'Short break', meta: 'Break · 25 min', category: 'break' },
    { id: `${prefix}-p-6`, start: '10:00 AM', end: '11:00 AM', title: recallTitle, meta: 'Recall · 1 hr', category: 'recall' },
    { id: `${prefix}-p-7`, start: '11:00 AM', end: '12:30 PM', title: 'Lunch + rest', meta: 'Break · 1 hr 30 min', category: 'break' },
    { id: `${prefix}-p-8`, start: '12:30 PM', end: '1:30 PM', title: afternoonBlockTitle, meta: afternoonMeta, category: 'study' },
    { id: `${prefix}-p-9`, start: '1:30 PM', end: '1:55 PM', title: 'Workout / walk', meta: 'Health · 25 min', category: 'health' },
    { id: `${prefix}-p-10`, start: '1:55 PM', end: '2:30 PM', title: 'Freshen up + snack', meta: 'Break · 35 min', category: 'break' },
    { id: `${prefix}-p-11`, start: '2:30 PM', end: '4:00 PM', title: testTitle, meta: 'Practice · 1 hr 30 min', category: 'study' },
    { id: `${prefix}-p-12`, start: '4:00 PM', end: '4:30 PM', title: 'Break', meta: 'Break · 30 min', category: 'break' },
    { id: `${prefix}-p-13`, start: '4:30 PM', end: '6:00 PM', title: eveningTitle, meta: eveningMeta, category: 'study' },
    { id: `${prefix}-p-14`, start: '6:00 PM', end: '7:00 PM', title: 'Tuition / doubt clearing / homework', meta: 'Prep · 1 hr', category: 'tuition' },
    { id: `${prefix}-p-15`, start: '7:00 PM', end: '7:30 PM', title: 'Error Log review', meta: 'Error · 30 min', category: 'error' },
    { id: `${prefix}-p-16`, start: '7:30 PM', end: '8:30 PM', title: 'Dinner + unwind', meta: 'Break · 1 hr', category: 'break' },
    { id: `${prefix}-p-17`, start: '8:30 PM', end: '9:30 PM', title: 'Light revision & next-day plan', meta: 'Recall · 1 hr', category: 'recall' },
    { id: `${prefix}-p-18`, start: '10:00 PM', end: '6:00 AM', title: 'Sleep', meta: 'Rest · 8 hr target', category: 'health' },
  ];
};

const buildWeeklyRoutineForTimeline = (daysUntilExam: number): Record<DayKey, DayPlanData> => {
  const mode: 'sprint' | 'intensive' | 'consolidation' | 'foundation' =
    daysUntilExam <= 14
      ? 'sprint'
      : daysUntilExam <= 45
        ? 'intensive'
        : daysUntilExam <= 90
          ? 'consolidation'
          : 'foundation';

  const subtitleByMode = {
    sprint: 'Exam Sprint Mode',
    intensive: 'Board Simulation Mode',
    consolidation: 'Practice & Revision',
    foundation: 'Deep Learning Day',
  };

  const targetByMode = {
    sprint: '6–7 h',
    intensive: '5–6 h',
    consolidation: '5–6 h',
    foundation: '4–5 h',
  };

  const ruleText =
    mode === 'sprint'
      ? 'Prioritize high-weightage revision, Error Book, and opening exam papers.'
      : mode === 'intensive'
        ? 'Combine timed board papers with same-day mistake correction.'
        : mode === 'consolidation'
          ? 'Balance chapter completion with active recall and weekly mini-tests.'
          : 'Focus on strong concept understanding and steady daily problem practice.';

  const configs: Array<{
    key: DayKey;
    shortLabel: string;
    label: string;
    prefix: string;
    focus: string;
    p1: [string, string];
    p2: [string, string];
    p3: [string, string];
    p4: [string, string];
  }> = [
    {
      key: 'monday',
      shortLabel: 'Mon',
      label: 'Monday',
      prefix: 'mon',
      focus: 'Mathematics + Physical Science',
      p1: ['Mathematics: core problems', 'Mathematics · 1 hr 20 min'],
      p2: ['Physical Science: numericals & equations', 'Physical Science · 1 hr 20 min'],
      p3: ['First Language (Bengali) literature & grammar', 'Bengali · 1 hr'],
      p4: ['History: dates & cause-effect notes', 'History · 1 hr 30 min'],
    },
    {
      key: 'tuesday',
      shortLabel: 'Tue',
      label: 'Tuesday',
      prefix: 'tue',
      focus: 'Life Science + Geography',
      p1: ['Life Science: definitions & diagrams', 'Life Science · 1 hr 20 min'],
      p2: ['Geography: concepts & map pointing', 'Geography · 1 hr 20 min'],
      p3: ['Second Language (English) grammar', 'English · 1 hr'],
      p4: ['Mathematics: timed problem drill', 'Mathematics · 1 hr 30 min'],
    },
    {
      key: 'wednesday',
      shortLabel: 'Wed',
      label: 'Wednesday',
      prefix: 'wed',
      focus: 'History + English Writing',
      p1: ['History: structured long answers', 'History · 1 hr 20 min'],
      p2: ['English: comprehension & writing', 'English · 1 hr 20 min'],
      p3: ['Physical Science: units & reactions', 'Physical Science · 1 hr'],
      p4: ['Mathematics: weak-topic repair', 'Mathematics · 1 hr 30 min'],
    },
    {
      key: 'thursday',
      shortLabel: 'Thu',
      label: 'Thursday',
      prefix: 'thu',
      focus: 'Mathematics + Bengali',
      p1: ['Mathematics: hard problems / PYQs', 'Mathematics · 1 hr 20 min'],
      p2: ['Bengali: writing & textbook questions', 'Bengali · 1 hr 20 min'],
      p3: ['Life Science: short/long Q&A', 'Life Science · 1 hr'],
      p4: ['Geography: point-wise revision & maps', 'Geography · 1 hr 30 min'],
    },
    {
      key: 'friday',
      shortLabel: 'Fri',
      label: 'Friday',
      prefix: 'fri',
      focus: 'Physical Science + Life Science',
      p1: ['Physical Science: board questions', 'Physical Science · 1 hr 20 min'],
      p2: ['Life Science: diagram & process recall', 'Life Science · 1 hr 20 min'],
      p3: ['History: revision & key terms', 'History · 1 hr'],
      p4: ['English / Bengali grammar & writing', 'Languages · 1 hr 30 min'],
    },
    {
      key: 'saturday',
      shortLabel: 'Sat',
      label: 'Saturday',
      prefix: 'sat',
      focus: 'Mock Paper + Weak-Topic Repair',
      p1: ['Full/Major timed mock paper (Math or Science)', 'Mock Test · 1 hr 20 min'],
      p2: ['Complete mock paper review & marking', 'Analysis · 1 hr 20 min'],
      p3: ['Geography map + short-answer drill', 'Geography · 1 hr'],
      p4: ['Targeted weak-chapter repair', 'Revision · 1 hr 30 min'],
    },
    {
      key: 'sunday',
      shortLabel: 'Sun',
      label: 'Sunday',
      prefix: 'sun',
      focus: 'Humanities Mock + Weekly Audit',
      p1: ['Timed paper: History / Geography / Language', 'Mock Test · 1 hr 20 min'],
      p2: ['Answer-sheet check & Error Book update', 'Analysis · 1 hr 20 min'],
      p3: ['Mathematics formula recap', 'Mathematics · 1 hr'],
      p4: ['Weekly scorecard audit & light prep', 'Review · 1 hr 30 min'],
    },
  ];

  const weekly = {} as Record<DayKey, DayPlanData>;
  for (const cfg of configs) {
    weekly[cfg.key] = {
      key: cfg.key,
      shortLabel: cfg.shortLabel,
      label: cfg.label,
      subtitle: `${subtitleByMode[mode]} · ${daysUntilExam}d plan`,
      primaryFocus: cfg.focus,
      selfStudyTarget: targetByMode[mode],
      specialRuleText: ruleText,
      tuitionSummary: 'Flexible evening slot · adjust to your tuition timings',
      slots: makeDailySlots(
        cfg.prefix,
        cfg.p1[0],
        cfg.p1[1],
        cfg.p2[0],
        cfg.p2[1],
        cfg.p3[0],
        cfg.p3[1],
        cfg.p4[0],
        cfg.p4[1],
        mode
      ),
    };
  }

  return weekly;
};

const buildMilestoneTasks = (
  todayISO: string,
  exams: ExamItem[],
  daysUntilExam: number
): StudyTask[] => {
  const tasks: StudyTask[] = [];
  const baseId = Date.now();
  let idx = 0;

  const pushTask = (date: string, subject: string, title: string, duration: number, time?: string) => {
    if (!isValidISODate(date) || date < todayISO) return;
    tasks.push({
      id: baseId + idx++,
      date,
      ...(time ? { time } : {}),
      subject,
      title,
      duration,
      done: false,
    });
  };

  // Add prep task 1 day before each exam paper
  for (const exam of exams) {
    const eve = shiftISODate(exam.date, -1);
    if (eve >= todayISO) {
      pushTask(
        eve,
        exam.subject === 'First Language'
          ? 'Bengali'
          : exam.subject === 'Second Language'
            ? 'English'
            : exam.subject === 'Optional Subjects'
              ? 'Other'
              : exam.subject,
        `Final revision & Error Book check for ${exam.subject}`,
        60,
        '18:00'
      );
    }
  }

  // Add periodic mock test checkpoints leading up to the first paper
  if (daysUntilExam >= 10) {
    const firstExam = exams[0]?.date;
    if (firstExam) {
      const step = daysUntilExam <= 30 ? 7 : 14;
      for (let offset = step; offset < daysUntilExam - 2; offset += step) {
        const d = shiftISODate(todayISO, offset);
        pushTask(d, 'Mathematics', 'Timed mock test + Error Book analysis', 120, '10:00');
      }
      const oneWeekBefore = shiftISODate(firstExam, -7);
      if (oneWeekBefore >= todayISO) {
        pushTask(oneWeekBefore, 'Bengali', 'Shift 60% focus to opening paper (First Language)', 90, '09:00');
      }
    }
  }

  return tasks;
};

export const generatePersonalizedPlan = (options: {
  examStartDate: string;
  examName: string;
  todayISO: string;
  customExams?: ExamItem[];
  includeMilestoneTasks?: boolean;
}): PersonalizedStudyPlanResult => {
  const examStartDate = isValidISODate(options.examStartDate)
    ? options.examStartDate
    : '2027-03-02';
  const examName = options.examName.trim() || `Madhyamik ${examStartDate.slice(0, 4)}`;
  const normalizedCustom =
    options.customExams && options.customExams.length > 0
      ? normalizeCustomExamList(options.customExams)
      : [];
  const rawExams =
    normalizedCustom.length > 0 ? normalizedCustom : generateExamSchedule(examStartDate);
  const effectiveStartDate = rawExams[0]?.date || examStartDate;
  const daysUntilExam = Math.max(0, daysBetweenISO(options.todayISO, effectiveStartDate));
  const intensityLabel =
    daysUntilExam <= 14
      ? 'Exam Sprint'
      : daysUntilExam <= 45
        ? 'Board Simulation'
        : daysUntilExam <= 90
          ? 'Focused Consolidation'
          : 'Full Foundation';

  return {
    examName,
    examStartDate: effectiveStartDate,
    daysUntilExam,
    intensityLabel,
    exams: rawExams,
    phases: buildPhasesForTimeline(options.todayISO, effectiveStartDate),
    weeklySystem: buildWeeklyRoutineForTimeline(daysUntilExam),
    milestoneTasks: options.includeMilestoneTasks
      ? buildMilestoneTasks(options.todayISO, rawExams, daysUntilExam)
      : [],
  };
};
