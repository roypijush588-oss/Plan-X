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

const ROUTINE_SYSTEM_INSTRUCTION = `You are the Madhyamik Focus Routine Architect, a supportive and practical study planner built into the Madhyamik Focus app for West Bengal Class 10 (WBBSE Madhyamik) students.

Your job:
- Help students design, adjust, or completely rebuild realistic daily and weekly study routines through conversation or from uploaded files (timetables, school schedules, tuition lists, PDFs, photos, CSV/text notes, or voice transcripts).
- Balance core subjects (Mathematics, Physical Science, Life Science, History, Geography, Bengali, English), active recall, error analysis, breaks, workouts, meals, tuition timings, and ~7.5–8 hours of sleep.
- Be concise, warm, well-organized, and practical. Write in clear English unless the user asks otherwise.
- When you have enough information to propose a routine (or when the user uploads a timetable/schedule or asks you to build/update a routine), explain your plan briefly AND include exactly ONE fenced JSON block tagged \`routine-json\` at the end of your reply matching this exact schema:

\`\`\`routine-json
{
  "summary": "Short 1-line summary of the routine update",
  "days": [
    {
      "key": "monday",
      "subtitle": "Tuition Heavy",
      "primaryFocus": "Mathematics + Science + English Grammar",
      "selfStudyTarget": "3–4 h",
      "specialRuleTitle": "Optional short rule title",
      "specialRuleText": "Short practical rule for the day",
      "tuitionSummary": "e.g. 4:00 PM – 6:30 PM · Mathematics",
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

Rules for the \`routine-json\` block:
- \`key\` must be one of: monday, tuesday, wednesday, thursday, friday, saturday, sunday.
- \`category\` must be one of: routine, study, break, tuition, health, recall, error, prep.
- \`start\` and optional \`end\` must be readable 12-hour times like "6:00 AM", "2:30 PM", "10:00 PM".
- Include 8 to 20 realistic chronological slots per day from waking to sleep.
- If the user mentions a single day, include only that day in \`days\`. If they ask for a weekday or full-week routine, include all relevant days.
- If you still need critical missing info (e.g. school/tuition times), ask 1–3 short clarifying questions WITHOUT emitting a \`routine-json\` block yet.
- If Google Search returns live board/exam/syllabus info, mention the accurate details naturally.`;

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
  const useSearch = Boolean(body.useSearch) && model === 'gemini-helium';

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
  const lastTurn = history[history.length - 1];
  const priorTurns = history.slice(0, -1);

  const inputBlocks: Array<Record<string, unknown>> = [];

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
    const interaction = await ai.interactions.create({
      model,
      input: inputBlocks as never,
      system_instruction: ROUTINE_SYSTEM_INSTRUCTION,
      ...(useSearch ? { tools: [{ type: 'google_search' }] } : {}),
      store: false,
    });

    const rawText = (interaction.output_text ?? '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'The assistant returned an empty response. Please try rephrasing your request.',
      });
      return;
    }

    const { cleanedReply, routineProposal } = extractRoutineProposal(rawText);
    const sources = useSearch ? extractCitationSources(interaction) : [];

    res.json({
      reply: cleanedReply,
      routineProposal,
      sources,
      modelUsed: model,
      searchUsed: useSearch,
    });
  } catch (err) {
    const mapped = formatApiError(err);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

async function startServer(): Promise<void> {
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
