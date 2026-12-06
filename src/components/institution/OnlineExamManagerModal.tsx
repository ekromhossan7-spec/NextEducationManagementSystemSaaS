'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type {
  ExaminationRecord,
  OnlineExamAttemptRecord,
  OnlineExamQuestionRecord,
} from '../../types/index';

interface OnlineExamManagerModalProps {
  exam: ExaminationRecord | null;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
}

export function OnlineExamManagerModal({ exam, onClose, onUpdated }: OnlineExamManagerModalProps) {
  const { addToast } = useAuth();
  const [tab, setTab] = useState<'questions' | 'attempts'>('questions');
  const [subjectId, setSubjectId] = useState('');
  const [questions, setQuestions] = useState<OnlineExamQuestionRecord[]>([]);
  const [attempts, setAttempts] = useState<OnlineExamAttemptRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [qForm, setQForm] = useState({
    questionText: '',
    questionType: 'mcq' as 'mcq' | 'true_false' | 'short_answer',
    opt1: '',
    opt2: '',
    opt3: '',
    opt4: '',
    correctOption: '',
    marks: '2',
  });

  const [gradeInputs, setGradeInputs] = useState<Record<number, Record<number, string>>>({});

  useEffect(() => {
    if (exam?.subjects?.[0]) {
      setSubjectId(String(exam.subjects[0].subject_id));
    } else {
      setSubjectId('');
    }
    setTab('questions');
  }, [exam]);

  const loadData = useCallback(async () => {
    if (!exam) return;
    setLoading(true);
    try {
      const subjQuery = subjectId ? `?subjectId=${encodeURIComponent(subjectId)}` : '';
      const [qRes, aRes] = await Promise.all([
        apiFetch<{ questions: OnlineExamQuestionRecord[] }>(`/api/org/examinations/${exam.id}/questions${subjQuery}`),
        apiFetch<{ attempts: OnlineExamAttemptRecord[] }>(`/api/org/examinations/${exam.id}/attempts${subjQuery}`),
      ]);
      setQuestions(qRes.questions || []);
      setAttempts(aRes.attempts || []);
      const nextGrades: Record<number, Record<number, string>> = {};
      for (const att of aRes.attempts || []) {
        nextGrades[att.id] = {};
        for (const ans of att.answers || []) {
          nextGrades[att.id][ans.question_id] = String(ans.awarded_marks ?? 0);
        }
      }
      setGradeInputs(nextGrades);
    } catch (err) {
      addToast('error', 'Failed to load online exam data', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [exam, subjectId, addToast]);

  useEffect(() => {
    if (exam) loadData();
  }, [exam, loadData]);

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exam || !subjectId) return;
    setSaving(true);
    try {
      const options =
        qForm.questionType === 'mcq'
          ? [qForm.opt1, qForm.opt2, qForm.opt3, qForm.opt4].map((s) => s.trim()).filter(Boolean)
          : qForm.questionType === 'true_false'
            ? ['True', 'False']
            : [];

      await apiFetch(`/api/org/examinations/${exam.id}/questions`, {
        method: 'POST',
        body: JSON.stringify({
          subjectId: Number(subjectId),
          questionText: qForm.questionText,
          questionType: qForm.questionType,
          options,
          correctOption: qForm.questionType === 'short_answer' ? '' : qForm.correctOption,
          marks: Number(qForm.marks || 1),
          displayOrder: questions.length + 1,
        }),
      });
      addToast('success', 'Question added');
      setQForm({
        questionText: '',
        questionType: 'mcq',
        opt1: '',
        opt2: '',
        opt3: '',
        opt4: '',
        correctOption: '',
        marks: '2',
      });
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to add question', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSyncAll = async () => {
    if (!exam) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/org/examinations/${exam.id}/sync-online-marks`, {
        method: 'POST',
      });
      addToast('success', 'Online marks synced', res.message);
      await loadData();
      await onUpdated();
    } catch (err) {
      addToast('error', 'Sync failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleGradeAttempt = async (attempt: OnlineExamAttemptRecord) => {
    if (!exam) return;
    setSaving(true);
    try {
      const answersPayload = (attempt.answers || []).map((ans) => ({
        questionId: ans.question_id,
        awardedMarks: Number(gradeInputs[attempt.id]?.[ans.question_id] ?? ans.awarded_marks ?? 0),
      }));
      const res = await apiFetch<{ message: string }>(
        `/api/org/examinations/${exam.id}/online-attempts/${attempt.id}/grade`,
        {
          method: 'POST',
          body: JSON.stringify({ answers: answersPayload }),
        }
      );
      addToast('success', 'Attempt graded & transferred', res.message);
      await loadData();
      await onUpdated();
    } catch (err) {
      addToast('error', 'Grading failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const mcqOptions = [qForm.opt1, qForm.opt2, qForm.opt3, qForm.opt4].map((s) => s.trim()).filter(Boolean);

  return (
    <Modal
      open={Boolean(exam)}
      onClose={onClose}
      title={exam ? `Online Examination: ${exam.name}` : 'Online Examination'}
      description="Create subject questions, review student submissions, grade subjective responses, and transfer scores into centralized results."
      maxWidth="2xl"
    >
      {exam && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-700 whitespace-nowrap">Subject:</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
              >
                {(exam.subjects || []).map((s) => (
                  <option key={s.subject_id} value={String(s.subject_id)}>
                    {s.subject_name} (Full: {s.full_marks})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setTab('questions')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    tab === 'questions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Question Bank ({questions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('attempts')}
                  className={`px-3 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    tab === 'attempts' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Student Attempts ({attempts.length})
                </button>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={handleSyncAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Scores to Marks</span>
              </button>
            </div>
          </div>

          {!exam.subjects || exam.subjects.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              Add at least one subject to this examination before building online questions.
            </p>
          ) : tab === 'questions' ? (
            <div className="space-y-4">
              <form onSubmit={handleAddQuestion} className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Question Type</label>
                    <select
                      value={qForm.questionType}
                      onChange={(e) =>
                        setQForm({
                          ...qForm,
                          questionType: e.target.value as 'mcq' | 'true_false' | 'short_answer',
                          correctOption: e.target.value === 'true_false' ? 'True' : '',
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      <option value="mcq">Multiple Choice (Auto-Graded)</option>
                      <option value="true_false">True / False (Auto-Graded)</option>
                      <option value="short_answer">Short Answer (Manual Grading)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Marks</label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      required
                      value={qForm.marks}
                      onChange={(e) => setQForm({ ...qForm, marks: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white tabular-nums"
                    />
                  </div>
                  {qForm.questionType === 'true_false' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Correct Answer</label>
                      <select
                        value={qForm.correctOption || 'True'}
                        onChange={(e) => setQForm({ ...qForm, correctOption: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="True">True</option>
                        <option value="False">False</option>
                      </select>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Question Text</label>
                  <textarea
                    rows={2}
                    required
                    value={qForm.questionText}
                    onChange={(e) => setQForm({ ...qForm, questionText: e.target.value })}
                    placeholder="Enter question prompt..."
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                </div>

                {qForm.questionType === 'mcq' && (
                  <div className="space-y-2">
                    <div className="grid sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        placeholder="Option A"
                        value={qForm.opt1}
                        onChange={(e) => setQForm({ ...qForm, opt1: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Option B"
                        value={qForm.opt2}
                        onChange={(e) => setQForm({ ...qForm, opt2: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="text"
                        placeholder="Option C (Optional)"
                        value={qForm.opt3}
                        onChange={(e) => setQForm({ ...qForm, opt3: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                      <input
                        type="text"
                        placeholder="Option D (Optional)"
                        value={qForm.opt4}
                        onChange={(e) => setQForm({ ...qForm, opt4: e.target.value })}
                        className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Correct Option</label>
                      <select
                        required
                        value={qForm.correctOption}
                        onChange={(e) => setQForm({ ...qForm, correctOption: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                      >
                        <option value="">Select correct answer</option>
                        {mcqOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Question</span>
                  </button>
                </div>
              </form>

              {loading ? (
                <div className="h-24 bg-slate-100 rounded animate-pulse" />
              ) : questions.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">No questions added for this subject yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {questions.map((q, idx) => (
                    <div key={q.id} className="bg-white border border-slate-200 rounded-md p-3 flex items-start justify-between gap-3 text-xs">
                      <div className="space-y-1">
                        <p className="font-medium text-slate-900">
                          {idx + 1}. {q.question_text}
                        </p>
                        <p className="text-slate-500 font-mono">
                          Type: {q.question_type.toUpperCase()} · Marks: {q.marks}
                          {q.correct_option ? ` · Answer: ${q.correct_option}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/org/examinations/${exam.id}/questions/${q.id}`, {
                              method: 'DELETE',
                            });
                            await loadData();
                          } catch (err) {
                            addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
                          }
                        }}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        title="Remove question"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {attempts.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">No student attempts recorded yet.</p>
              ) : (
                attempts.map((att) => (
                  <div key={att.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {att.student_name} <span className="font-mono text-slate-500">({att.student_code})</span>
                        </p>
                        <p className="text-slate-500">
                          {att.subject_name} · Roll {att.roll_number || '—'} · Submitted{' '}
                          {att.submitted_at ? att.submitted_at.slice(0, 16).replace('T', ' ') : 'In Progress'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          Score: {att.total_score} (Auto {att.auto_score} + Manual {att.manual_score})
                        </span>
                        <StatusText status={att.status} />
                      </div>
                    </div>

                    {att.answers && att.answers.length > 0 && (
                      <div className="space-y-2">
                        {att.answers.map((ans) => (
                          <div key={ans.id} className="bg-slate-50 border border-slate-200 rounded p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <p className="font-medium text-slate-800">{ans.question_text}</p>
                              <p className="text-slate-600">
                                Student Answer:{' '}
                                <span className="font-semibold text-slate-900">
                                  {ans.selected_option || ans.answer_text || 'No answer'}
                                </span>
                                {ans.correct_option ? ` · Correct: ${ans.correct_option}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-slate-500 font-mono">Max {ans.max_marks}</span>
                              <input
                                type="number"
                                min={0}
                                max={ans.max_marks}
                                step="0.5"
                                value={gradeInputs[att.id]?.[ans.question_id] ?? String(ans.awarded_marks)}
                                onChange={(e) =>
                                  setGradeInputs((prev) => ({
                                    ...prev,
                                    [att.id]: {
                                      ...(prev[att.id] || {}),
                                      [ans.question_id]: e.target.value,
                                    },
                                  }))
                                }
                                className="w-20 px-2 py-1 border border-slate-300 rounded bg-white font-mono tabular-nums"
                              />
                            </div>
                          </div>
                        ))}
                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleGradeAttempt(att)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Save Grades &amp; Transfer to Marks</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
