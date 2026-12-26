import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import type { ExamItem } from '../data/studySystem';
import {
  PersonalizedStudyPlanResult,
  daysBetweenISO,
  formatExamLongDate,
  generateExamSchedule,
  generatePersonalizedPlan,
  getWeekdayName,
  isValidISODate,
} from '../utils/examPlan';

interface ExamPlanModalProps {
  open: boolean;
  todayISO: string;
  currentExamName: string;
  currentExamStartDate: string;
  currentExams: ExamItem[];
  hasCustomPlan: boolean;
  onClose: () => void;
  onApplyPlan: (
    plan: PersonalizedStudyPlanResult,
    options: { updateWeeklyRoutine: boolean; addMilestoneTasks: boolean }
  ) => void;
  onResetDefault: () => void;
}

export const ExamPlanModal: React.FC<ExamPlanModalProps> = ({
  open,
  todayISO,
  currentExamName,
  currentExamStartDate,
  currentExams,
  hasCustomPlan,
  onClose,
  onApplyPlan,
  onResetDefault,
}) => {
  const [examName, setExamName] = useState(currentExamName);
  const [startDate, setStartDate] = useState(currentExamStartDate);
  const [editPapers, setEditPapers] = useState(false);
  const [papers, setPapers] = useState<ExamItem[]>(currentExams);
  const [useCustomPapers, setUseCustomPapers] = useState(false);
  const [updateWeeklyRoutine, setUpdateWeeklyRoutine] = useState(true);
  const [addMilestoneTasks, setAddMilestoneTasks] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setExamName(currentExamName);
    setStartDate(currentExamStartDate);
    setPapers(currentExams.map((p) => ({ ...p })));
    const defaultSchedule = isValidISODate(currentExamStartDate)
      ? generateExamSchedule(currentExamStartDate)
      : [];
    const matchesDefault =
      currentExams.length === defaultSchedule.length &&
      currentExams.every(
        (p, idx) =>
          p.date === defaultSchedule[idx]?.date &&
          p.subject.trim() === defaultSchedule[idx]?.subject.trim()
      );
    setUseCustomPapers(currentExams.length > 0 && !matchesDefault);
    setEditPapers(false);
    setUpdateWeeklyRoutine(true);
    setAddMilestoneTasks(true);
    setError('');
  }, [open, currentExamName, currentExamStartDate, currentExams]);

  const previewPapers = useMemo(() => {
    if (useCustomPapers && papers.length > 0) return papers;
    return isValidISODate(startDate) ? generateExamSchedule(startDate) : [];
  }, [useCustomPapers, papers, startDate]);

  const daysRemaining = useMemo(() => {
    const target = previewPapers[0]?.date || startDate;
    if (!isValidISODate(target)) return 0;
    return Math.max(0, daysBetweenISO(todayISO, target));
  }, [previewPapers, startDate, todayISO]);

  const intensityLabel =
    daysRemaining <= 14
      ? 'Exam Sprint'
      : daysRemaining <= 45
        ? 'Board Simulation'
        : daysRemaining <= 90
          ? 'Focused Consolidation'
          : 'Full Foundation';

  if (!open) return null;

  const handleStartDateChange = (nextDate: string) => {
    setStartDate(nextDate);
    setError('');
    if (isValidISODate(nextDate)) {
      const shifted = generateExamSchedule(nextDate);
      setPapers(shifted);
      setUseCustomPapers(false);
    }
  };

  const handleTogglePaperEdit = () => {
    if (!editPapers && !useCustomPapers && isValidISODate(startDate)) {
      setPapers(generateExamSchedule(startDate));
    }
    setEditPapers((prev) => !prev);
  };

  const handlePaperChange = (index: number, field: 'date' | 'subject', value: string) => {
    setUseCustomPapers(true);
    setPapers((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        if (field === 'date') {
          return { ...item, date: value, day: getWeekdayName(value) };
        }
        return { ...item, subject: value };
      })
    );
  };

  const handleAddPaper = () => {
    setUseCustomPapers(true);
    const lastDate = papers[papers.length - 1]?.date || startDate || todayISO;
    setPapers((prev) => [
      ...prev,
      {
        date: lastDate,
        day: getWeekdayName(lastDate),
        subject: '',
      },
    ]);
  };

  const handleRemovePaper = (index: number) => {
    setUseCustomPapers(true);
    setPapers((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidISODate(startDate)) {
      setError('Please pick a valid exam start date.');
      return;
    }

    const cleanedPapers = useCustomPapers
      ? papers.filter((p) => p.subject.trim() && isValidISODate(p.date))
      : undefined;

    if (useCustomPapers && (!cleanedPapers || cleanedPapers.length === 0)) {
      setError('Add at least one exam paper with a valid date and subject name.');
      return;
    }

    const result = generatePersonalizedPlan({
      examStartDate: startDate,
      examName: examName.trim() || `Madhyamik ${startDate.slice(0, 4)}`,
      todayISO,
      customExams: cleanedPapers,
      includeMilestoneTasks: addMilestoneTasks,
    });

    onApplyPlan(result, { updateWeeklyRoutine, addMilestoneTasks });
    onClose();
  };

  return (
    <div
      className="confirm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="examPlanModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="confirm-card exam-plan-modal-card">
        <div className="exam-plan-modal-head">
          <div>
            <div className="card-title exam-plan-modal-title" id="examPlanModalTitle">
              <CalendarDays size={16} /> Set Exam Date &amp; Generate Study Plan
            </div>
            <div className="card-sub">
              Updates your countdown, exam routine schedule, study phases, and daily routine automatically.
            </div>
          </div>
          <button
            type="button"
            className="exam-plan-close-btn"
            onClick={onClose}
            aria-label="Close exam date dialog"
          >
            <X size={16} />
          </button>
        </div>

        <form className="exam-plan-form" onSubmit={handleSubmit}>
          <div className="form-row">
            <div className="field">
              <label htmlFor="examPlanName">EXAM NAME</label>
              <input
                id="examPlanName"
                type="text"
                maxLength={60}
                value={examName}
                onChange={(e) => setExamName(e.target.value)}
                placeholder="e.g. Madhyamik 2027"
              />
            </div>
            <div className="field">
              <label htmlFor="examPlanStartDate">FIRST EXAM DATE</label>
              <input
                id="examPlanStartDate"
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="exam-plan-summary-strip">
            <div>
              <div className="exam-plan-summary-num">{daysRemaining}</div>
              <div className="exam-plan-summary-label">days left</div>
            </div>
            <div className="exam-plan-summary-info">
              <div className="exam-plan-summary-mode">{intensityLabel} Plan</div>
              <div className="exam-plan-summary-sub">
                {isValidISODate(startDate)
                  ? `${previewPapers.length} papers starting ${formatExamLongDate(previewPapers[0]?.date || startDate)}`
                  : 'Choose a date to preview your schedule'}
              </div>
            </div>
          </div>

          <div className="exam-plan-papers-header">
            <span className="exam-plan-section-label">Generated exam schedule</span>
            <button
              type="button"
              className="text-link"
              onClick={handleTogglePaperEdit}
            >
              {editPapers ? 'Done editing' : 'Customize paper dates'}
            </button>
          </div>

          {editPapers ? (
            <div className="exam-plan-papers-edit">
              {papers.map((paper, idx) => (
                <div key={idx} className="exam-plan-paper-row">
                  <input
                    type="date"
                    value={paper.date}
                    onChange={(e) => handlePaperChange(idx, 'date', e.target.value)}
                    aria-label={`Date for paper ${idx + 1}`}
                  />
                  <input
                    type="text"
                    value={paper.subject}
                    onChange={(e) => handlePaperChange(idx, 'subject', e.target.value)}
                    placeholder="Subject name"
                    aria-label={`Subject for paper ${idx + 1}`}
                  />
                  <button
                    type="button"
                    className="exam-plan-icon-btn"
                    onClick={() => handleRemovePaper(idx)}
                    disabled={papers.length <= 1}
                    aria-label="Remove paper"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="small-btn exam-plan-add-btn"
                onClick={handleAddPaper}
              >
                <Plus size={12} /> Add paper
              </button>
            </div>
          ) : (
            <div className="exam-plan-papers-preview">
              {previewPapers.map((p, idx) => (
                <div key={`${idx}-${p.date}-${p.subject}`} className="exam-plan-preview-chip">
                  <span className="exam-plan-preview-date">{p.date.slice(5)}</span>
                  <span className="exam-plan-preview-subj">{p.subject}</span>
                </div>
              ))}
            </div>
          )}

          <div className="exam-plan-options">
            <label className="exam-plan-check-row">
              <input
                type="checkbox"
                checked={updateWeeklyRoutine}
                onChange={(e) => setUpdateWeeklyRoutine(e.target.checked)}
              />
              <span>
                Generate personalized weekly study routine matched to {daysRemaining} days remaining
              </span>
            </label>
            <label className="exam-plan-check-row">
              <input
                type="checkbox"
                checked={addMilestoneTasks}
                onChange={(e) => setAddMilestoneTasks(e.target.checked)}
              />
              <span>
                Add mock-test &amp; pre-exam revision milestones to Study Planner
              </span>
            </label>
          </div>

          {error && <div className="routine-chat-inline-error">{error}</div>}

          <div className="exam-plan-modal-actions">
            {hasCustomPlan && (
              <button
                type="button"
                className="secondary-btn exam-plan-reset-btn"
                onClick={() => {
                  onResetDefault();
                  onClose();
                }}
              >
                <RotateCcw size={13} /> Reset default
              </button>
            )}
            <div className="exam-plan-actions-right">
              <button type="button" className="secondary-btn" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="primary-btn exam-plan-submit-btn">
                <Sparkles size={14} /> Generate &amp; apply
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
