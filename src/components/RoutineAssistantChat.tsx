import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  Mic,
  Paperclip,
  RotateCcw,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { DayKey, DayPlanData } from '../data/studySystem';

export interface CitationSource {
  url: string;
  title: string;
}

export interface RoutineProposal {
  summary: string;
  days: DayPlanData[];
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachmentNames?: string[];
  sources?: CitationSource[];
  routineProposal?: RoutineProposal | null;
  appliedDays?: DayKey[];
  modelUsed?: string;
  isError?: boolean;
  createdAt: number;
}

interface PendingAttachment {
  id: string;
  name: string;
  mimeType: string;
  kind: 'image' | 'document' | 'text';
  dataBase64?: string;
  textContent?: string;
  sizeBytes: number;
}

interface RoutineAssistantChatProps {
  currentWeeklySystem: Record<DayKey, DayPlanData>;
  customDayKeys: DayKey[];
  onApplyRoutineDays: (days: DayPlanData[]) => void;
  onResetRoutine: () => void;
  onNotify: (message: string) => void;
}

const CHAT_STORAGE_KEY = 'madhyamik-focus-routine-chat-v1';
const MAX_ATTACHMENTS = 5;
const MAX_BINARY_BYTES = 8 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

const STARTER_PROMPTS = [
  'Build my weekday routine with school from 10:30 AM to 4:00 PM',
  'I have heavy tuition on Mon & Thu evenings — help me balance study',
  'Create a weekend revision & mock test routine',
];

const isSafeExternalUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const readFileAsBase64 = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma !== -1 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });

const readFileAsText = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read text file.'));
    reader.readAsText(file);
  });

const formatInlineBold = (line: string, keyPrefix: string): React.ReactNode[] => {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}-${idx}`}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
};

const renderFormattedText = (text: string): React.ReactNode => {
  const lines = text.split('\n');
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={`sp-${i}`} className="routine-chat-spacer" />;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      return (
        <div key={`li-${i}`} className="routine-chat-bullet">
          <span className="routine-chat-bullet-dot" aria-hidden="true">
            •
          </span>
          <span>{formatInlineBold(trimmed.replace(/^[-*]\s+/, ''), `li-${i}`)}</span>
        </div>
      );
    }
    if (/^#{1,3}\s+/.test(trimmed)) {
      return (
        <div key={`hd-${i}`} className="routine-chat-heading">
          {formatInlineBold(trimmed.replace(/^#{1,3}\s+/, ''), `hd-${i}`)}
        </div>
      );
    }
    return (
      <p key={`p-${i}`} className="routine-chat-para">
        {formatInlineBold(line, `p-${i}`)}
      </p>
    );
  });
};

const loadStoredMessages = (): ChatMessage[] => {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is ChatMessage =>
          Boolean(m) &&
          typeof m === 'object' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          typeof m.id === 'string'
      )
      .slice(-30);
  } catch {
    return [];
  }
};

export const RoutineAssistantChat: React.FC<RoutineAssistantChatProps> = ({
  currentWeeklySystem,
  customDayKeys,
  onApplyRoutineDays,
  onResetRoutine,
  onNotify,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadStoredMessages());
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [model, setModel] = useState<'gemini-helium' | 'gemini-3.5-flash-lite'>('gemini-helium');
  const [useSearch, setUseSearch] = useState(false);
  const [sending, setSending] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [expandedProposals, setExpandedProposals] = useState<Record<string, boolean>>({});
  const [statusError, setStatusError] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // Ignore storage quota errors
    }
  }, [messages]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const transcribeBlob = async (blob: Blob, label: string) => {
    if (blob.size > MAX_AUDIO_BYTES) {
      setStatusError('Audio file is too large. Please keep recordings under 10 MB.');
      return;
    }
    setTranscribing(true);
    setStatusError('');
    try {
      const dataBase64 = await readFileAsBase64(blob);
      const mimeType = (blob.type || 'audio/webm').split(';')[0].trim().toLowerCase();
      const response = await fetch('/api/ai/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64, mimeType }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || 'Could not transcribe audio.');
      }
      const transcript = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!transcript) {
        throw new Error('No speech was detected in that audio.');
      }
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
      onNotify(`Transcribed ${label}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      setStatusError(msg);
    } finally {
      setTranscribing(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    setStatusError('');

    const files = Array.from(fileList);
    event.target.value = '';

    for (const file of files) {
      const lowerName = file.name.toLowerCase();
      const mime = (file.type || '').toLowerCase();

      // Audio files are transcribed into the message composer automatically
      if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|webm|aac|flac)$/.test(lowerName)) {
        await transcribeBlob(file, file.name);
        continue;
      }

      if (attachments.length >= MAX_ATTACHMENTS) {
        setStatusError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
        break;
      }

      try {
        if (mime.startsWith('image/')) {
          if (file.size > MAX_BINARY_BYTES) {
            setStatusError(`"${file.name}" exceeds the 8 MB image limit.`);
            continue;
          }
          const dataBase64 = await readFileAsBase64(file);
          setAttachments((prev) => {
            if (prev.length >= MAX_ATTACHMENTS) return prev;
            return [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: file.name,
                mimeType: mime,
                kind: 'image',
                dataBase64,
                sizeBytes: file.size,
              },
            ];
          });
        } else if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
          if (file.size > MAX_BINARY_BYTES) {
            setStatusError(`"${file.name}" exceeds the 8 MB PDF limit.`);
            continue;
          }
          const dataBase64 = await readFileAsBase64(file);
          setAttachments((prev) => {
            if (prev.length >= MAX_ATTACHMENTS) return prev;
            return [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: file.name,
                mimeType: 'application/pdf',
                kind: 'document',
                dataBase64,
                sizeBytes: file.size,
              },
            ];
          });
        } else if (
          mime.startsWith('text/') ||
          mime === 'application/json' ||
          /\.(txt|csv|json|md|tsv)$/.test(lowerName)
        ) {
          const textContent = (await readFileAsText(file)).slice(0, 40000);
          setAttachments((prev) => {
            if (prev.length >= MAX_ATTACHMENTS) return prev;
            return [
              ...prev,
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                name: file.name,
                mimeType: mime || 'text/plain',
                kind: 'text',
                textContent,
                sizeBytes: file.size,
              },
            ];
          });
        } else {
          setStatusError(
            `Unsupported file "${file.name}". Upload an image, PDF, TXT, CSV, JSON, or audio file.`
          );
        }
      } catch {
        setStatusError(`Could not read "${file.name}".`);
      }
    }
  };

  const toggleRecording = async () => {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setStatusError('Microphone recording is not supported on this device. You can upload an audio file instead.');
      return;
    }

    setStatusError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (blob.size > 0) {
          void transcribeBlob(blob, 'voice note');
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setStatusError('Microphone permission was denied. Allow access or upload an audio file.');
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const trimmed = (overrideText ?? input).trim();
    if ((!trimmed && attachments.length === 0) || sending || transcribing) return;

    const currentAttachments = attachments;
    const attachmentNames = currentAttachments.map((a) => a.name);

    const userMessage: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed || 'Please create a balanced study routine from the attached file(s).',
      attachmentNames: attachmentNames.length > 0 ? attachmentNames : undefined,
      createdAt: Date.now(),
    };

    const nextHistory = [...messages.filter((m) => !m.isError), userMessage];
    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setAttachments([]);
    setStatusError('');
    setSending(true);

    try {
      const response = await fetch('/api/ai/routine-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          useSearch: useSearch && model === 'gemini-helium',
          currentRoutine: currentWeeklySystem,
          messages: nextHistory.map((m) => ({
            role: m.role,
            text: m.text,
            attachmentNames: m.attachmentNames,
          })),
          attachments: currentAttachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            kind: a.kind,
            dataBase64: a.dataBase64,
            textContent: a.textContent,
          })),
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload.error || 'Unable to generate a routine response.');
      }

      const assistantMessage: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: typeof payload.reply === 'string' ? payload.reply : 'Here is your routine update.',
        routineProposal: payload.routineProposal || null,
        sources: Array.isArray(payload.sources) ? payload.sources : [],
        modelUsed: typeof payload.modelUsed === 'string' ? payload.modelUsed : model,
        appliedDays: [],
        createdAt: Date.now(),
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: msg,
          isError: true,
          createdAt: Date.now(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleApplyProposal = (messageId: string, days: DayPlanData[]) => {
    onApplyRoutineDays(days);
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const merged = new Set<DayKey>([...(m.appliedDays || []), ...days.map((d) => d.key)]);
        return { ...m, appliedDays: Array.from(merged) };
      })
    );
  };

  const handleClearChat = () => {
    setMessages([]);
    setAttachments([]);
    setStatusError('');
    try {
      localStorage.removeItem(CHAT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    onNotify('Routine chat cleared');
  };

  return (
    <div className="card routine-chat-card mt-16">
      <div className="routine-chat-header">
        <div>
          <div className="card-title routine-chat-title">
            <MessageSquareText size={16} /> Routine Builder Chat
          </div>
          <div className="card-sub">
            Design or update your daily routine through chat, timetable uploads (image, PDF, TXT, CSV, JSON), or voice notes.
          </div>
        </div>
        <div className="routine-chat-header-actions">
          {customDayKeys.length > 0 && (
            <button
              type="button"
              className="small-btn"
              onClick={onResetRoutine}
              title="Restore built-in weekly routine"
            >
              <RotateCcw size={12} /> Reset default ({customDayKeys.length})
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              className="small-btn"
              onClick={handleClearChat}
              aria-label="Clear conversation"
            >
              <Trash2 size={12} /> Clear
            </button>
          )}
        </div>
      </div>

      <div className="routine-chat-controls">
        <div className="routine-chat-model-switch" role="group" aria-label="Response mode">
          <button
            type="button"
            className={`routine-chat-mode-btn ${model === 'gemini-helium' ? 'active' : ''}`}
            onClick={() => setModel('gemini-helium')}
          >
            Balanced
          </button>
          <button
            type="button"
            className={`routine-chat-mode-btn ${model === 'gemini-3.5-flash-lite' ? 'active' : ''}`}
            onClick={() => setModel('gemini-3.5-flash-lite')}
          >
            Fast
          </button>
        </div>
        <button
          type="button"
          className={`routine-chat-search-btn ${useSearch && model === 'gemini-helium' ? 'active' : ''}`}
          disabled={model !== 'gemini-helium'}
          onClick={() => setUseSearch((prev) => !prev)}
          title={
            model === 'gemini-helium'
              ? 'Include live web search for up-to-date exam or syllabus details'
              : 'Switch to Balanced mode to enable web search'
          }
        >
          <Globe size={13} />
          Web search
        </button>
      </div>

      <div className="routine-chat-thread" aria-live="polite">
        {messages.length === 0 ? (
          <div className="routine-chat-empty">
            <div className="routine-chat-empty-title">Create your personal daily routine</div>
            <div className="routine-chat-empty-sub">
              Tell me your wake time, school or tuition hours, and weak subjects — or attach a photo, PDF, or voice note of your timetable.
            </div>
            <div className="routine-chat-starters">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="routine-chat-starter-btn"
                  onClick={() => void sendMessage(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`routine-chat-msg ${msg.role} ${msg.isError ? 'error' : ''}`}
            >
              <div className="routine-chat-bubble">
                {msg.attachmentNames && msg.attachmentNames.length > 0 && (
                  <div className="routine-chat-msg-files">
                    {msg.attachmentNames.map((name, idx) => (
                      <span key={`${msg.id}-att-${idx}`} className="routine-chat-file-tag">
                        <Paperclip size={11} /> {name}
                      </span>
                    ))}
                  </div>
                )}
                <div className="routine-chat-msg-text">{renderFormattedText(msg.text)}</div>

                {msg.sources && msg.sources.length > 0 && (
                  <div className="routine-chat-sources">
                    <div className="routine-chat-sources-label">Sources</div>
                    <div className="routine-chat-sources-list">
                      {msg.sources
                        .filter((src) => isSafeExternalUrl(src.url))
                        .map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="routine-chat-source-link"
                          >
                            {src.title} <ExternalLink size={10} />
                          </a>
                        ))}
                    </div>
                  </div>
                )}

                {msg.routineProposal && msg.routineProposal.days.length > 0 && (() => {
                  const proposal = msg.routineProposal;
                  const isExpanded = Boolean(expandedProposals[msg.id]);
                  const appliedSet = new Set(msg.appliedDays || []);
                  const allApplied = proposal.days.every((d) => appliedSet.has(d.key));

                  return (
                    <div className="routine-proposal-card">
                      <div className="routine-proposal-head">
                        <div>
                          <div className="routine-proposal-title">Suggested Routine</div>
                          <div className="routine-proposal-summary">{proposal.summary}</div>
                        </div>
                        <button
                          type="button"
                          className="routine-proposal-toggle"
                          onClick={() =>
                            setExpandedProposals((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                        >
                          {isExpanded ? 'Hide schedule' : 'Preview blocks'}
                        </button>
                      </div>

                      <div className="routine-proposal-days">
                        {proposal.days.map((day) => {
                          const isApplied = appliedSet.has(day.key);
                          return (
                            <div key={day.key} className="routine-proposal-day-block">
                              <div className="routine-proposal-day-top">
                                <div>
                                  <span className="routine-proposal-day-name">{day.label}</span>
                                  <span className="routine-proposal-day-meta">
                                    {day.slots.length} blocks · {day.selfStudyTarget} self-study
                                  </span>
                                </div>
                                {proposal.days.length > 1 && (
                                  <button
                                    type="button"
                                    className={`small-btn routine-proposal-day-apply ${isApplied ? 'applied' : ''}`}
                                    onClick={() => handleApplyProposal(msg.id, [day])}
                                  >
                                    {isApplied ? (
                                      <>
                                        <Check size={11} /> Applied
                                      </>
                                    ) : (
                                      `Apply ${day.shortLabel}`
                                    )}
                                  </button>
                                )}
                              </div>

                              {isExpanded && (
                                <div className="routine-proposal-slots">
                                  {day.slots.map((slot) => (
                                    <div key={slot.id} className="routine-proposal-slot">
                                      <span className="routine-proposal-slot-time">
                                        {slot.start}
                                        {slot.end ? ` – ${slot.end}` : ''}
                                      </span>
                                      <span className="routine-proposal-slot-title">
                                        {slot.title}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="routine-proposal-actions">
                        <button
                          type="button"
                          className={`primary-btn routine-proposal-apply-btn ${allApplied ? 'applied' : ''}`}
                          onClick={() => handleApplyProposal(msg.id, proposal.days)}
                        >
                          {allApplied ? (
                            <>
                              <Check size={14} /> Applied to routine
                            </>
                          ) : proposal.days.length === 1 ? (
                            `Apply ${proposal.days[0].label} routine`
                          ) : (
                            `Apply all ${proposal.days.length} days`
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          ))
        )}

        {sending && (
          <div className="routine-chat-msg assistant">
            <div className="routine-chat-bubble routine-chat-typing">
              <Loader2 size={14} className="routine-chat-spin" />
              <span>Building your routine…</span>
            </div>
          </div>
        )}
        <div ref={threadEndRef} />
      </div>

      {statusError && (
        <div className="routine-chat-inline-error" role="alert">
          <span>{statusError}</span>
          <button
            type="button"
            className="routine-chat-error-close"
            onClick={() => setStatusError('')}
            aria-label="Dismiss error"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {transcribing && (
        <div className="routine-chat-transcribing">
          <Loader2 size={13} className="routine-chat-spin" />
          <span>Transcribing audio…</span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="routine-chat-attachments">
          {attachments.map((att) => (
            <div key={att.id} className="routine-chat-att-chip">
              {att.kind === 'image' ? <ImageIcon size={12} /> : <FileText size={12} />}
              <span className="routine-chat-att-name">{att.name}</span>
              <button
                type="button"
                className="routine-chat-att-remove"
                onClick={() =>
                  setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                }
                aria-label={`Remove ${att.name}`}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="routine-chat-composer">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.pdf,application/pdf,.txt,.csv,.json,.md,.tsv,audio/*"
          className="hidden"
          aria-label="Upload timetable or audio file"
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="routine-chat-tool-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={sending || transcribing}
          title="Attach image, PDF, text, CSV, JSON, or audio file"
          aria-label="Attach file"
        >
          <Paperclip size={16} />
        </button>
        <button
          type="button"
          className={`routine-chat-tool-btn ${recording ? 'recording' : ''}`}
          onClick={() => void toggleRecording()}
          disabled={sending || transcribing}
          title={recording ? 'Stop recording and transcribe' : 'Record voice note'}
          aria-label={recording ? 'Stop recording' : 'Record voice note'}
        >
          {recording ? <Square size={14} /> : <Mic size={16} />}
        </button>
        <textarea
          className="routine-chat-input"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void sendMessage();
            }
          }}
          placeholder={
            recording
              ? 'Recording voice note… tap stop when finished'
              : 'Describe your day or upload a timetable…'
          }
          disabled={sending}
        />
        <button
          type="button"
          className="routine-chat-send-btn"
          onClick={() => void sendMessage()}
          disabled={sending || transcribing || (!input.trim() && attachments.length === 0)}
          aria-label="Send message"
        >
          {sending ? <Loader2 size={16} className="routine-chat-spin" /> : <Send size={15} />}
        </button>
      </div>
      <div className="routine-chat-hint">
        Supports images, PDFs, TXT/CSV/JSON timetables, and audio transcription (MP3, WAV, M4A, WebM, OGG).
      </div>
    </div>
  );
};
