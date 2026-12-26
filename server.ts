import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

type DayKey =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

type SlotCategory =
  | 'routine'
  | 'study'
  | 'break'
  | 'tuition'
  | 'health'
  | 'recall'
  | 'error'
  | 'prep';

interface RoutineSlot {
  id: string;
  start: string;
  end?: string;
  title: string;
  meta: string;
  category: SlotCategory;
}

interface DayPlanData {
  key: DayKey;
  shortLabel: string;
  label: string;
  subtitle: string;
  primaryFocus: string;
  selfStudyTarget: string;
  specialRuleTitle?: string;
  specialRuleText: string;
  tuitionSummary: string;
  slots: RoutineSlot[];
}

interface ChatAttachmentInput {
  name: string;
  mimeType: string;
  kind: 'image' | 'document' | 'text';
  dataBase64?: string;
  textContent?: string;
}

interface ChatMessageInput {
  role: 'user' | 'assistant';
  text: string;
  attachmentNames?: string[];
}

interface CitationSource {
  url: string;
  title: string;
}

interface RoutineProposal {
  summary: string;
  days: DayPlanData[];
}

interface ExamItemProposal {
  date: string;
  day: string;
  subject: string;
}

interface PhaseProposal {
  phase: number;
  period: string;
  title: string;
  mission: string;
  tagline: string;
  bullets: string[];
}

interface MilestoneTaskProposal {
  date: string;
  time?: string;
  subject: string;
  title: string;
  duration: number;
}

interface ExamPlanProposal {
  summary: string;
  examType: 'public' | 'local';
  confidenceNote: string;
  examName: string;
  examStartDate: string;
  exams: ExamItemProposal[];
  phases: PhaseProposal[];
  milestoneTasks: MilestoneTaskProposal[];
  days: DayPlanData[];
}

type VerificationStatus = 'web_verified' | 'unverified' | 'search_unavailable' | 'local' | 'none';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const ALLOWED_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);

const DAY_META: Record<DayKey, { shortLabel: string; label: string; prefix: string }> = {
  monday: { shortLabel: 'Mon', label: 'Monday', prefix: 'mon' },
  tuesday: { shortLabel: 'Tue', label: 'Tuesday', prefix: 'tue' },
  wednesday: { shortLabel: 'Wed', label: 'Wednesday', prefix: 'wed' },
  thursday: { shortLabel: 'Thu', label: 'Thursday', prefix: 'thu' },
  friday: { shortLabel: 'Fri', label: 'Friday', prefix: 'fri' },
  saturday: { shortLabel: 'Sat', label: 'Saturday', prefix: 'sat' },
  sunday: { shortLabel: 'Sun', label: 'Sunday', prefix: 'sun' },
};

const VALID_DAY_KEYS = new Set<string>(Object.keys(DAY_META));
const VALID_CATEGORIES = new Set<string>([
  'routine',
  'study',
  'break',
  'tuition',
  'health',
  'recall',
  'error',
  'prep',
]);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

const MAX_ATTACHMENTS = 5;
const MAX_MESSAGE_CHARS = 8000;
const MAX_HISTORY_MESSAGES = 24;
const MAX_TEXT_ATTACHMENT_CHARS = 40000;
const MAX_BINARY_BYTES = 8 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

// Shared Gemini client for chat, multimodal file reading, and Search grounding.
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

// Dedicated v1beta Gemini client for audio transcription (`gemini-3.5-transcribe`).
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

const ROUTINE_SYSTEM_INSTRUCTION = `You are the Madhyamik Focus Exam Research & Study Plan Architect built into the Madhyamik Focus app for West Bengal Class 10 (WBBSE) and general students.

Your job is to handle everything from a single natural message in the chatbox:
1. Identify what kind of exam the student is mentioning:
   - **High-stakes / public / board / competitive exam** (e.g., WBBSE Madhyamik, WBCHSE HS, CBSE, ICSE, ISC, NEET, JEE, WBJEE, CUET, UPSC, SSC, Olympiads, university boards, etc.):
     - Use Google Search grounding carefully when available to verify the **exact official exam dates, paper order, timings, syllabus/pattern, and recent changes**.
     - **ACCURACY RULE (CRITICAL):** Never invent or guess official dates. If Google Search confirms official dates, clearly state what was verified. If official dates are NOT confirmed, are tentative, or Google Search is unavailable, explicitly say so and mark \`confidenceNote\` as tentative so the student knows to double-check official notices.
   - **Local / school / tuition / coaching test** (e.g., unit test, half-yearly, school mock, tuition chapter test, class quiz):
     - These are private schedules not available on the public web. Do NOT search or invent dates for them.
     - Adapt your strategy to fit the shorter/focused scope (targeted chapter revision, formula/answer drills, mock questions, realistic spacing alongside regular classes and sleep).
     - If critical info is missing (exam date, subjects/chapters, or current prep level), ask 1–3 brief, friendly clarifying questions BEFORE emitting a final plan block.

2. Whenever you have enough information to build a **complete exam & study plan** (whenever a user tells you about an upcoming exam with enough detail, or for a public exam whose timeline is known/verified), write a clear, concise summary of your research findings and strategy, AND include exactly ONE fenced JSON block tagged \`exam-plan-json\` at the end of your reply matching this exact schema:

\`\`\`exam-plan-json
{
  "summary": "Short 1-line summary of the exam plan",
  "examType": "public",
  "confidenceNote": "Verified from official WBBSE memo / Tentative — confirm exact dates / Built from your school test details",
  "examName": "Madhyamik 2027",
  "examStartDate": "2027-03-02",
  "exams": [
    { "date": "2027-03-02", "subject": "First Language" }
  ],
  "phases": [
    {
      "phase": 1,
      "period": "26 Dec – 20 Jan",
      "title": "Syllabus Lock & Practice",
      "mission": "Finish weak chapters and run timed recall",
      "tagline": "Short motivational focus line",
      "bullets": ["Action 1", "Action 2", "Action 3"]
    }
  ],
  "milestoneTasks": [
    {
      "date": "2027-01-15",
      "time": "10:00",
      "subject": "Mathematics",
      "title": "Full syllabus timed mock test",
      "duration": 120
    }
  ],
  "days": [
    {
      "key": "monday",
      "subtitle": "Board Prep Day",
      "primaryFocus": "Mathematics + Physical Science",
      "selfStudyTarget": "5–6 h",
      "specialRuleTitle": "Optional short rule",
      "specialRuleText": "Short practical rule for the day",
      "tuitionSummary": "Flexible / per your timetable",
      "slots": [
        {
          "start": "6:00 AM",
          "end": "6:20 AM",
          "title": "Wake + water + freshen up",
          "meta": "Routine · 20 min",
          "category": "routine"
        }
      ]
    }
  ]
}
\`\`\`

3. If the student is ONLY updating their daily/weekly routine (no new exam schedule/dates to change), emit a single fenced \`routine-json\` block instead:

\`\`\`routine-json
{
  "summary": "Short 1-line summary of the routine update",
  "days": [ ...DayPlanData... ]
}
\`\`\`

Rules for JSON blocks:
- All dates MUST be valid \`YYYY-MM-DD\` format anchored to the student's current local date provided in context.
- \`examType\` must be \`"public"\` or \`"local"\`.
- For \`days\`, \`key\` must be one of: monday, tuesday, wednesday, thursday, friday, saturday, sunday; \`category\` must be one of: routine, study, break, tuition, health, recall, error, prep; include 8–18 realistic chronological blocks from waking to sleep (protect ~7.5–8 hours of sleep).
- For \`milestoneTasks\`, \`time\` is optional 24-hour \`"HH:MM"\` format, and \`duration\` is minutes (15–240).
- Emit at most ONE JSON block per reply (either \`exam-plan-json\` OR \`routine-json\`, never both).
- If you still need essential info from the student (especially for a school/tuition test where the date or chapters aren't mentioned), ask concise clarifying questions WITHOUT emitting a JSON block yet.
- Write in clear, warm, practical English unless the student asks otherwise.`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeBase64(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeDayPlan(raw: unknown): DayPlanData | null {
  if (!isRecord(raw)) return null;
  const rawKey = typeof raw.key === 'string' ? raw.key.trim().toLowerCase() : '';
  if (!VALID_DAY_KEYS.has(rawKey)) return null;
  const key = rawKey as DayKey;
  const meta = DAY_META[key];

  if (!Array.isArray(raw.slots) || raw.slots.length === 0) return null;

  const slots: RoutineSlot[] = [];
  for (let i = 0; i < raw.slots.length && slots.length < 30; i++) {
    const s = raw.slots[i];
    if (!isRecord(s)) continue;
    const start = cleanString(s.start, 32);
    const title = cleanString(s.title, 180);
    if (!start || !title) continue;
    const end = cleanString(s.end, 32);
    const slotMeta = cleanString(s.meta, 100) || 'Scheduled';
    const rawCategory = typeof s.category === 'string' ? s.category.trim().toLowerCase() : '';
    const category = (VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'study') as SlotCategory;
    const providedId = cleanString(s.id, 48).replace(/[^a-zA-Z0-9_-]/g, '');
    const id = providedId || `${meta.prefix}-ai-${slots.length + 1}`;
    slots.push({
      id,
      start,
      ...(end ? { end } : {}),
      title,
      meta: slotMeta,
      category,
    });
  }

  if (slots.length === 0) return null;

  const specialRuleTitle = cleanString(raw.specialRuleTitle, 100);
  return {
    key,
    shortLabel: meta.shortLabel,
    label: meta.label,
    subtitle: cleanString(raw.subtitle, 80) || 'Custom Study Day',
    primaryFocus: cleanString(raw.primaryFocus, 160) || 'Balanced Madhyamik Study',
    selfStudyTarget: cleanString(raw.selfStudyTarget, 40) || '4–5 h',
    ...(specialRuleTitle ? { specialRuleTitle } : {}),
    specialRuleText:
      cleanString(raw.specialRuleText, 240) || 'Follow blocks steadily with short breaks.',
    tuitionSummary: cleanString(raw.tuitionSummary, 160) || 'As scheduled',
    slots,
  };
}

function extractRoutineProposal(text: string): {
  cleanedReply: string;
  routineProposal: RoutineProposal | null;
} {
  const fenceRegex = /```routine-json\s*([\s\S]*?)```/i;
  const match = text.match(fenceRegex);
  if (!match) {
    return { cleanedReply: text.trim(), routineProposal: null };
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return { cleanedReply: text.trim(), routineProposal: null };
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.days)) {
    return { cleanedReply: text.trim(), routineProposal: null };
  }

  const deduped = new Map<DayKey, DayPlanData>();
  for (const rawDay of parsed.days) {
    const cleanDay = sanitizeDayPlan(rawDay);
    if (cleanDay) {
      deduped.set(cleanDay.key, cleanDay);
    }
  }

  if (deduped.size === 0) {
    return { cleanedReply: text.trim(), routineProposal: null };
  }

  const summary =
    cleanString(parsed.summary, 200) ||
    `Updated routine for ${deduped.size} day${deduped.size === 1 ? '' : 's'}`;
  const cleanedReply = text.replace(fenceRegex, '').trim();

  return {
    cleanedReply:
      cleanedReply || 'I have prepared a routine proposal for you below. Review it and apply whenever ready.',
    routineProposal: {
      summary,
      days: Array.from(deduped.values()),
    },
  };
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function isValidISODate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function getWeekdayForISO(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return WEEKDAY_NAMES[new Date(y, m - 1, d).getDay()] || '';
}

function isLikelyPublicExamQuery(text: string): boolean {
  const lower = text.toLowerCase();
  const explicitLocalOnly =
    /\b(tuition test|coaching test|class test|unit test|school test|internal test|mock at tuition|weekly quiz|surprise test)\b/;
  const explicitOfficialVerify =
    /\b(official|released|announced|latest date|confirm.*exam|research.*exam|official routine|official date|datesheet|date sheet)\b/;
  const publicKeywords =
    /\b(madhyamik|wbbse|wbchse|higher secondary|hs exam|cbse|icse|isc|neet|jee|wbjee|cuet|upsc|ssc|railways|board exam|boards|olympiad|ntse|kvpy|state board|timetable 20\d{2}|syllabus|gate exam|cat exam|clat|sat exam|ielts|toefl)\b/;
  if (explicitLocalOnly.test(lower) && !explicitOfficialVerify.test(lower)) return false;
  if (publicKeywords.test(lower)) return true;
  return explicitOfficialVerify.test(lower);
}

function extractExamPlanProposal(text: string): {
  cleanedReply: string;
  examPlanProposal: ExamPlanProposal | null;
} {
  const fenceRegex = /```exam-plan-json\s*([\s\S]*?)```/i;
  const match = text.match(fenceRegex);
  if (!match) {
    return { cleanedReply: text.trim(), examPlanProposal: null };
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(match[1].trim());
  } catch {
    return { cleanedReply: text.trim(), examPlanProposal: null };
  }

  if (!isRecord(parsed)) {
    return { cleanedReply: text.trim(), examPlanProposal: null };
  }

  const rawExams = Array.isArray(parsed.exams) ? parsed.exams : [];
  const exams: ExamItemProposal[] = [];
  for (const item of rawExams) {
    if (!isRecord(item)) continue;
    const date = cleanString(item.date, 16);
    const subject = cleanString(item.subject, 80);
    if (!isValidISODate(date) || !subject) continue;
    exams.push({ date, day: getWeekdayForISO(date), subject });
  }
  exams.sort((a, b) => a.date.localeCompare(b.date));

  const providedStart = cleanString(parsed.examStartDate, 16);
  const examStartDate = isValidISODate(providedStart)
    ? providedStart
    : exams[0]?.date || '';

  if (!examStartDate) {
    return { cleanedReply: text.trim(), examPlanProposal: null };
  }

  const examName = cleanString(parsed.examName, 80) || 'Upcoming Exam';
  const examType: 'public' | 'local' = parsed.examType === 'local' ? 'local' : 'public';

  if (exams.length === 0) {
    exams.push({
      date: examStartDate,
      day: getWeekdayForISO(examStartDate),
      subject: examName,
    });
  }

  const phases: PhaseProposal[] = [];
  if (Array.isArray(parsed.phases)) {
    for (let i = 0; i < parsed.phases.length && phases.length < 8; i++) {
      const p = parsed.phases[i];
      if (!isRecord(p)) continue;
      const title = cleanString(p.title, 80);
      if (!title) continue;
      const bullets = Array.isArray(p.bullets)
        ? p.bullets
            .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
            .map((b) => b.trim().slice(0, 180))
            .slice(0, 6)
        : [];
      phases.push({
        phase: typeof p.phase === 'number' && Number.isFinite(p.phase) ? Math.round(p.phase) : i + 1,
        period: cleanString(p.period, 60) || 'Upcoming',
        title,
        mission: cleanString(p.mission, 140),
        tagline: cleanString(p.tagline, 180),
        bullets,
      });
    }
  }

  const milestoneTasks: MilestoneTaskProposal[] = [];
  if (Array.isArray(parsed.milestoneTasks)) {
    for (const t of parsed.milestoneTasks) {
      if (milestoneTasks.length >= 25 || !isRecord(t)) continue;
      const date = cleanString(t.date, 16);
      const title = cleanString(t.title, 140);
      if (!isValidISODate(date) || !title) continue;
      const rawTime = cleanString(t.time, 8);
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime : undefined;
      const subject = cleanString(t.subject, 50) || 'Other';
      const duration =
        typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration >= 15
          ? Math.min(240, Math.round(t.duration))
          : 60;
      milestoneTasks.push({
        date,
        ...(time ? { time } : {}),
        subject,
        title,
        duration,
      });
    }
  }

  const daysMap = new Map<DayKey, DayPlanData>();
  if (Array.isArray(parsed.days)) {
    for (const rawDay of parsed.days) {
      const cleanDay = sanitizeDayPlan(rawDay);
      if (cleanDay) {
        daysMap.set(cleanDay.key, cleanDay);
      }
    }
  }

  const cleanedReply = text.replace(fenceRegex, '').trim();
  const summary =
    cleanString(parsed.summary, 200) ||
    `${examName} schedule & study plan (${exams.length} paper${exams.length === 1 ? '' : 's'})`;
  const confidenceNote =
    cleanString(parsed.confidenceNote, 200) ||
    (examType === 'local'
      ? 'Built from your school/tuition test details.'
      : 'Please confirm official board dates against your latest notice.');

  return {
    cleanedReply:
      cleanedReply ||
      `I prepared a personalized study plan and exam schedule for ${examName}. Review the details below and apply it to update the app.`,
    examPlanProposal: {
      summary,
      examType,
      confidenceNote,
      examName,
      examStartDate,
      exams: exams.slice(0, 20),
      phases,
      milestoneTasks,
      days: Array.from(daysMap.values()),
    },
  };
}

function extractCitationSources(interaction: unknown): CitationSource[] {
  if (!isRecord(interaction) || !Array.isArray(interaction.steps)) return [];
  const byUrl = new Map<string, CitationSource>();

  for (const step of interaction.steps) {
    if (!isRecord(step) || step.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const block of step.content) {
      if (!isRecord(block) || block.type !== 'text' || !Array.isArray(block.annotations)) continue;
      for (const ann of block.annotations) {
        if (!isRecord(ann) || ann.type !== 'url_citation' || typeof ann.url !== 'string') continue;
        const url = ann.url.trim();
        if (!isSafeHttpUrl(url) || byUrl.has(url)) continue;
        let fallbackTitle = url;
        try {
          fallbackTitle = new URL(url).hostname.replace(/^www\./, '');
        } catch {
          fallbackTitle = 'Source';
        }
        const title = cleanString(ann.title, 120) || fallbackTitle;
        byUrl.set(url, { url, title });
      }
    }
  }

  return Array.from(byUrl.values()).slice(0, 8);
}

function formatApiError(err: unknown): { status: number; message: string } {
  const errObj = isRecord(err) ? err : {};
  const rawStatus =
    typeof errObj.status === 'number'
      ? errObj.status
      : typeof errObj.statusCode === 'number'
        ? errObj.statusCode
        : 500;
  const rawMessage =
    typeof errObj.message === 'string'
      ? errObj.message
      : 'Unable to reach the routine assistant right now.';
  const upper = rawMessage.toUpperCase();

  if (
    rawStatus === 403 ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID')
  ) {
    return {
      status: rawStatus === 403 ? 403 : 400,
      message:
        'The configured Gemini API key could not be verified. Please check your key in Settings > Secrets and try again.',
    };
  }
  if (rawStatus === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA')) {
    return {
      status: 429,
      message:
        'Request quota reached for now. Please wait a moment and try again, or switch to Fast mode.',
    };
  }
  if (rawStatus === 404 || upper.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: 'The selected Gemini model is currently unavailable. Please try the other model option.',
    };
  }
  return {
    status: rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500,
    message: rawMessage.slice(0, 260),
  };
}

function summarizeCurrentRoutine(raw: unknown): string {
  if (!isRecord(raw)) return '';
  const lines: string[] = [];
  for (const key of Object.keys(DAY_META)) {
    const day = raw[key];
    if (!isRecord(day) || !Array.isArray(day.slots)) continue;
    const focus = cleanString(day.primaryFocus, 100);
    const target = cleanString(day.selfStudyTarget, 30);
    const tuition = cleanString(day.tuitionSummary, 100);
    lines.push(
      `- ${DAY_META[key as DayKey].label}: ${focus || 'Study'} | Target: ${target || 'N/A'} | Tuition: ${tuition || 'N/A'} (${day.slots.length} blocks)`
    );
  }
  return lines.join('\n').slice(0, 3500);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));
app.use((err: unknown, req: Request, res: Response, next: (e?: unknown) => void) => {
  if (isRecord(err) && req.path.startsWith('/api/')) {
    if (err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large. Please keep files smaller.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
  }
  next(err);
});

app.post('/api/ai/transcribe', async (req: Request, res: Response) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
    });
    return;
  }

  const body = isRecord(req.body) ? req.body : null;
  if (!body || typeof body.dataBase64 !== 'string' || typeof body.mimeType !== 'string') {
    res.status(400).json({ error: 'Please provide an audio file as base64 with a valid MIME type.' });
    return;
  }

  const rawMime = body.mimeType.split(';')[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
    res.status(400).json({
      error: `Unsupported audio format (${rawMime || 'unknown'}). Use MP3, WAV, WebM, M4A, OGG, AAC, or FLAC.`,
    });
    return;
  }

  const cleanBase64 = normalizeBase64(body.dataBase64);
  const byteSize = estimateBase64Bytes(cleanBase64);
  if (!cleanBase64 || byteSize === 0) {
    res.status(400).json({ error: 'The uploaded audio file appears to be empty.' });
    return;
  }
  if (byteSize > MAX_AUDIO_BYTES) {
    res.status(413).json({ error: 'Audio file is too large. Please keep recordings under 10 MB.' });
    return;
  }

  // Normalize non-standard aliases for cleaner upstream compatibility
  const apiMime =
    rawMime === 'audio/m4a' || rawMime === 'audio/x-m4a'
      ? 'audio/mp4'
      : rawMime === 'audio/x-wav'
        ? 'audio/wav'
        : rawMime;

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: cleanBase64,
          mime_type: apiMime,
        },
        {
          type: 'text',
          text: 'Transcribe this audio accurately. Return only the spoken text without extra commentary.',
        },
      ],
      store: false,
    });

    const text = (interaction.output_text ?? '').trim();
    if (!text) {
      res.status(422).json({ error: 'No speech could be transcribed from that audio clip.' });
      return;
    }

    res.json({ text });
  } catch (err) {
    const mapped = formatApiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

app.post('/api/ai/routine-chat', async (req: Request, res: Response) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({
      error: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
    });
    return;
  }

  const body = isRecord(req.body) ? req.body : null;
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    res.status(400).json({ error: 'Please send at least one message.' });
    return;
  }

  const requestedModel = typeof body.model === 'string' ? body.model.trim() : 'gemini-helium';
  const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : 'gemini-helium';
  const researchMode =
    body.researchMode === 'on' || body.researchMode === 'off' ? body.researchMode : 'auto';
  const clientTodayISO =
    typeof body.todayISO === 'string' && isValidISODate(body.todayISO.trim())
      ? body.todayISO.trim()
      : new Date().toISOString().slice(0, 10);

  const history: ChatMessageInput[] = [];
  for (const rawMsg of body.messages.slice(-MAX_HISTORY_MESSAGES)) {
    if (!isRecord(rawMsg)) continue;
    const role = rawMsg.role === 'assistant' ? 'assistant' : rawMsg.role === 'user' ? 'user' : null;
    if (!role) continue;
    const text = cleanString(rawMsg.text, MAX_MESSAGE_CHARS);
    const attachmentNames = Array.isArray(rawMsg.attachmentNames)
      ? rawMsg.attachmentNames
          .filter((n): n is string => typeof n === 'string')
          .map((n) => n.trim().slice(0, 120))
          .filter(Boolean)
          .slice(0, MAX_ATTACHMENTS)
      : [];
    if (!text && attachmentNames.length === 0) continue;
    history.push({ role, text, attachmentNames });
  }

  if (history.length === 0) {
    res.status(400).json({ error: 'Message content cannot be empty.' });
    return;
  }

  const lastUserText = [...history].reverse().find((m) => m.role === 'user')?.text || '';
  const detectedPublicExam = isLikelyPublicExamQuery(lastUserText);
  const wantSearch =
    model === 'gemini-helium' &&
    (researchMode === 'on' ||
      (researchMode === 'auto' && detectedPublicExam) ||
      (Boolean(body.useSearch) && researchMode !== 'off'));

  const attachments: ChatAttachmentInput[] = [];
  if (Array.isArray(body.attachments)) {
    if (body.attachments.length > MAX_ATTACHMENTS) {
      res.status(400).json({ error: `You can attach up to ${MAX_ATTACHMENTS} files per message.` });
      return;
    }
    for (const rawAtt of body.attachments) {
      if (!isRecord(rawAtt)) continue;
      const name = cleanString(rawAtt.name, 140) || 'attachment';
      const mimeType = cleanString(rawAtt.mimeType, 100).split(';')[0].trim().toLowerCase();
      const kind = rawAtt.kind;

      if (kind === 'image') {
        if (!ALLOWED_IMAGE_MIMES.has(mimeType) || typeof rawAtt.dataBase64 !== 'string') {
          res.status(400).json({ error: `Unsupported image attachment: ${name}` });
          return;
        }
        const dataBase64 = normalizeBase64(rawAtt.dataBase64);
        if (!dataBase64 || estimateBase64Bytes(dataBase64) > MAX_BINARY_BYTES) {
          res.status(413).json({ error: `Image "${name}" exceeds the 8 MB limit.` });
          return;
        }
        attachments.push({ name, mimeType, kind: 'image', dataBase64 });
      } else if (kind === 'document') {
        if (mimeType !== 'application/pdf' || typeof rawAtt.dataBase64 !== 'string') {
          res.status(400).json({ error: `Unsupported document attachment: ${name}` });
          return;
        }
        const dataBase64 = normalizeBase64(rawAtt.dataBase64);
        if (!dataBase64 || estimateBase64Bytes(dataBase64) > MAX_BINARY_BYTES) {
          res.status(413).json({ error: `PDF "${name}" exceeds the 8 MB limit.` });
          return;
        }
        attachments.push({ name, mimeType, kind: 'document', dataBase64 });
      } else if (kind === 'text') {
        if (typeof rawAtt.textContent !== 'string') {
          res.status(400).json({ error: `Invalid text attachment: ${name}` });
          return;
        }
        attachments.push({
          name,
          mimeType: mimeType || 'text/plain',
          kind: 'text',
          textContent: rawAtt.textContent.slice(0, MAX_TEXT_ATTACHMENT_CHARS),
        });
      } else {
        res.status(400).json({ error: `Unsupported file type: ${name}` });
        return;
      }
    }
  }

  const routineSnapshot = summarizeCurrentRoutine(body.currentRoutine);
  const examContext = isRecord(body.examContext) ? body.examContext : null;
  const savedPapersLine =
    examContext && Array.isArray(examContext.papers)
      ? examContext.papers
          .filter((p): p is Record<string, unknown> => isRecord(p))
          .slice(0, 12)
          .map((p) => `${cleanString(p.date, 16)}: ${cleanString(p.subject, 50)}`)
          .filter((s) => !s.startsWith(':'))
          .join(', ')
      : '';
  const examContextLine = examContext
    ? `Current saved exam in app: ${cleanString(examContext.examName, 80) || 'Madhyamik'} on ${cleanString(examContext.examStartDate, 20)} (${typeof examContext.daysLeft === 'number' && Number.isFinite(examContext.daysLeft) ? Math.max(0, Math.round(examContext.daysLeft)) : 0} days remaining).${savedPapersLine ? ` Saved paper dates: ${savedPapersLine}.` : ''}`
    : '';
  const lastTurn = history[history.length - 1];
  const priorTurns = history.slice(0, -1);

  const inputBlocks: Array<Record<string, unknown>> = [
    {
      type: 'text',
      text: `Today's local date: ${clientTodayISO} (${getWeekdayForISO(clientTodayISO)}).`,
    },
  ];

  if (examContextLine) {
    inputBlocks.push({
      type: 'text',
      text: examContextLine,
    });
  }

  if (routineSnapshot) {
    inputBlocks.push({
      type: 'text',
      text: `Current saved weekly routine snapshot (for context if the student wants edits):\n${routineSnapshot}`,
    });
  }

  if (priorTurns.length > 0) {
    const transcript = priorTurns
      .map((m) => {
        const speaker = m.role === 'user' ? 'Student' : 'Assistant';
        const attNote =
          m.attachmentNames && m.attachmentNames.length > 0
            ? ` [attached: ${m.attachmentNames.join(', ')}]`
            : '';
        return `${speaker}${attNote}: ${m.text}`;
      })
      .join('\n\n');
    inputBlocks.push({
      type: 'text',
      text: `Conversation history so far:\n${transcript}`,
    });
  }

  for (const att of attachments) {
    if (att.kind === 'image' && att.dataBase64) {
      inputBlocks.push({
        type: 'image',
        mime_type: att.mimeType,
        data: att.dataBase64,
      });
    } else if (att.kind === 'document' && att.dataBase64) {
      inputBlocks.push({
        type: 'document',
        mime_type: att.mimeType,
        data: att.dataBase64,
      });
    } else if (att.kind === 'text' && att.textContent) {
      inputBlocks.push({
        type: 'text',
        text: `Uploaded file "${att.name}" (${att.mimeType}):\n${att.textContent}`,
      });
    }
  }

  inputBlocks.push({
    type: 'text',
    text:
      lastTurn.text ||
      'Please analyze the attached file(s) and create a balanced daily/weekly study routine for me.',
  });

  try {
    let usedSearch = wantSearch;
    let searchFallbackNotice = '';
    let interaction: Awaited<ReturnType<typeof ai.interactions.create>>;

    try {
      interaction = await ai.interactions.create({
        model,
        input: inputBlocks as never,
        system_instruction: ROUTINE_SYSTEM_INSTRUCTION,
        ...(wantSearch ? { tools: [{ type: 'google_search' }] } : {}),
        store: false,
      });
    } catch (firstErr) {
      const mappedFirst = formatApiError(firstErr);
      // Gracefully fall back without Search grounding if search quota is temporarily busy,
      // while explicitly surfacing an honest verification warning to the user.
      if (wantSearch && mappedFirst.status === 429) {
        usedSearch = false;
        searchFallbackNotice =
          'Live web search is temporarily unavailable due to rate limits. Please double-check any official exam dates before locking them.';
        const fallbackBlocks = [
          ...inputBlocks,
          {
            type: 'text',
            text: '[Note: Live web search could not run right now due to rate limits. Do NOT claim official dates are verified from web search; explicitly mark any official exam dates as tentative/unverified and advise the student to confirm them.]',
          },
        ];
        interaction = await ai.interactions.create({
          model,
          input: fallbackBlocks as never,
          system_instruction: ROUTINE_SYSTEM_INSTRUCTION,
          store: false,
        });
      } else {
        throw firstErr;
      }
    }

    const rawText = (interaction.output_text ?? '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'The assistant returned an empty response. Please try rephrasing your request.',
      });
      return;
    }

    const examParsed = extractExamPlanProposal(rawText);
    const routineParsed = examParsed.examPlanProposal
      ? { cleanedReply: examParsed.cleanedReply, routineProposal: null }
      : extractRoutineProposal(examParsed.cleanedReply);
    const sources = usedSearch ? extractCitationSources(interaction) : [];

    let verificationStatus: VerificationStatus = 'none';
    if (searchFallbackNotice) {
      verificationStatus = 'search_unavailable';
    } else if (usedSearch && sources.length > 0) {
      verificationStatus = 'web_verified';
    } else if (examParsed.examPlanProposal?.examType === 'local') {
      verificationStatus = 'local';
    } else if (examParsed.examPlanProposal?.examType === 'public') {
      verificationStatus = 'unverified';
    }

    res.json({
      reply: routineParsed.cleanedReply,
      routineProposal: routineParsed.routineProposal,
      examPlanProposal: examParsed.examPlanProposal,
      sources,
      verificationStatus,
      verificationNotice: searchFallbackNotice || undefined,
      modelUsed: model,
      searchUsed: usedSearch,
    });
  } catch (err) {
    const mapped = formatApiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

async function startServer(): Promise<void> {
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
    }
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(404).send('Production build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Madhyamik Focus server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
