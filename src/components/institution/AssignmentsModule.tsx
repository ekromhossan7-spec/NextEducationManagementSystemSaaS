'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckSquare, ClipboardList, Plus, Send, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type {
  AcademicSessionRecord,
  AssignmentRecord,
  AssignmentSubmissionRecord,
  ClassRecord,
  SubjectRecord,
} from '../../types/index';

export function AssignmentsModule() {
  const { user, addToast } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    sessionId: '',
    classId: '',
    subjectId: '',
    title: '',
    description: '',
    deadline: '',
    totalMarks: '10',
    attachmentName: '',
  });

  // Student submit modal
  const [submitTarget, setSubmitTarget] = useState<AssignmentRecord | null>(null);
  const [submitForm, setSubmitForm] = useState({ submissionText: '', attachmentName: '' });

  // Teacher evaluation modal
  const [evalTarget, setEvalTarget] = useState<AssignmentRecord | null>(null);
  const [submissions, setSubmissions] = useState<AssignmentSubmissionRecord[]>([]);
  const [evalScores, setEvalScores] = useState<Record<number, { marks: string; feedback: string }>>({});

  const isStaff = ['org_owner', 'org_admin', 'academic_admin', 'teacher'].includes(user?.primaryRole || '');
  const isStudent = user?.primaryRole === 'student';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const aRes = await apiFetch<{ assignments: AssignmentRecord[] }>('/api/org/assignments');
      setAssignments(aRes.assignments);

      if (isStaff) {
        const [sessRes, clsRes, subjRes] = await Promise.all([
          apiFetch<{ sessions: AcademicSessionRecord[] }>('/api/org/sessions'),
          apiFetch<{ classes: ClassRecord[] }>('/api/org/classes'),
          apiFetch<{ subjects: SubjectRecord[] }>('/api/org/subjects'),
        ]);
        setSessions(sessRes.sessions);
        setClasses(clsRes.classes);
        setSubjects(subjRes.subjects);
      }
    } catch (err) {
      addToast('error', 'Load failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, isStaff]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openSubmissions = async (a: AssignmentRecord) => {
    try {
      const data = await apiFetch<{ submissions: AssignmentSubmissionRecord[] }>(`/api/org/assignments/${a.id}/submissions`);
      setEvalTarget(a);
      setSubmissions(data.submissions);
      const map: Record<number, { marks: string; feedback: string }> = {};
      for (const s of data.submissions) {
        map[s.id] = {
          marks: s.obtained_marks !== null && s.obtained_marks !== undefined ? String(s.obtained_marks) : '',
          feedback: s.feedback || '',
        };
      }
      setEvalScores(map);
    } catch (err) {
      addToast('error', 'Failed to load submissions', err instanceof ApiError ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Assignments &amp; Homework</h1>
          <p className="text-sm text-slate-500 mt-1">
            {isStudent
              ? 'View published coursework, submit your work before deadlines, and review graded feedback.'
              : 'Create subject assignments, set deadlines, and evaluate student submissions.'}
          </p>
        </div>
        {isStaff && (
          <button
            type="button"
            onClick={() => {
              const activeSes = sessions.find((s) => s.status === 'active') || sessions[0];
              setCreateForm({
                sessionId: activeSes ? String(activeSes.id) : '',
                classId: classes[0] ? String(classes[0].id) : '',
                subjectId: subjects[0] ? String(subjects[0].id) : '',
                title: '',
                description: '',
                deadline: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
                totalMarks: '10',
                attachmentName: '',
              });
              setCreateModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Assignment</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : assignments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-900 mt-3">No assignments available</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {assignments.map((a) => (
            <div key={a.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">{a.title}</h3>
                    <StatusText status={a.status} />
                  </div>
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    {a.class_name} · {a.subject_name} ({a.subject_code}) · Teacher: {a.teacher_name} · Deadline: <span className="font-mono text-slate-700">{a.deadline}</span> · Total Marks: {a.total_marks}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isStaff && (
                    <>
                      <button
                        type="button"
                        onClick={() => openSubmissions(a)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>Submissions ({a.submission_count ?? 0})</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiFetch(`/api/org/assignments/${a.id}`, { method: 'DELETE' });
                            addToast('success', 'Assignment deleted');
                            await loadData();
                          } catch (err) {
                            addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
                          }
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {isStudent && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitTarget(a);
                        setSubmitForm({
                          submissionText: a.my_submission?.submission_text || '',
                          attachmentName: a.my_submission?.attachment_name || '',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{a.my_submission ? 'Update Submission' : 'Submit Work'}</span>
                    </button>
                  )}
                </div>
              </div>

              {a.description && <p className="text-sm text-slate-700 leading-relaxed">{a.description}</p>}

              {isStudent && a.my_submission && (
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500">Your Submission:</span>
                    <StatusText status={a.my_submission.status} />
                    {a.my_submission.feedback && (
                      <span className="text-slate-600">· Feedback: “{a.my_submission.feedback}”</span>
                    )}
                  </div>
                  {a.my_submission.obtained_marks !== null && (
                    <span className="font-mono font-semibold text-slate-900">
                      Score: {a.my_submission.obtained_marks} / {a.total_marks}
                    </span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Create Assignment Modal */}
      <Modal open={createModalOpen} onClose={() => setCreateModalOpen(false)} title="Create Assignment">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await apiFetch('/api/org/assignments', {
                method: 'POST',
                body: JSON.stringify({
                  ...createForm,
                  sessionId: Number(createForm.sessionId),
                  classId: Number(createForm.classId),
                  subjectId: Number(createForm.subjectId),
                  totalMarks: Number(createForm.totalMarks),
                }),
              });
              addToast('success', 'Assignment published');
              setCreateModalOpen(false);
              await loadData();
            } catch (err) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Session</label>
              <select
                required
                value={createForm.sessionId ?? ''}
                onChange={(e) => setCreateForm({ ...createForm, sessionId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
              <select
                required
                value={createForm.classId ?? ''}
                onChange={(e) => setCreateForm({ ...createForm, classId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
              <select
                required
                value={createForm.subjectId ?? ''}
                onChange={(e) => setCreateForm({ ...createForm, subjectId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {subjects.map((sub) => (
                  <option key={sub.id} value={String(sub.id)}>{sub.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Assignment Title</label>
            <input
              type="text"
              required
              value={createForm.title}
              onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Instructions / Description</label>
            <textarea
              rows={3}
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Submission Deadline</label>
              <input
                type="date"
                required
                value={createForm.deadline}
                onChange={(e) => setCreateForm({ ...createForm, deadline: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Total Marks</label>
              <input
                type="number"
                required
                min="1"
                value={createForm.totalMarks}
                onChange={(e) => setCreateForm({ ...createForm, totalMarks: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              Publish Assignment
            </button>
          </div>
        </form>
      </Modal>

      {/* Student Submit Modal */}
      <Modal open={Boolean(submitTarget)} onClose={() => setSubmitTarget(null)} title={`Submit: ${submitTarget?.title || ''}`}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!submitTarget) return;
            setSaving(true);
            try {
              const res = await apiFetch<{ message: string }>(`/api/org/assignments/${submitTarget.id}/submit`, {
                method: 'POST',
                body: JSON.stringify(submitForm),
              });
              addToast('success', 'Submitted', res.message);
              setSubmitTarget(null);
              await loadData();
            } catch (err) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Written Answer / Notes</label>
            <textarea
              rows={5}
              required
              value={submitForm.submissionText}
              onChange={(e) => setSubmitForm({ ...submitForm, submissionText: e.target.value })}
              placeholder="Write your assignment response here..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Attachment Filename / Link (optional)</label>
            <input
              type="text"
              value={submitForm.attachmentName}
              onChange={(e) => setSubmitForm({ ...submitForm, attachmentName: e.target.value })}
              placeholder="homework-sheet.pdf"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSubmitTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Submitting...' : 'Submit Assignment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Teacher Evaluation Modal */}
      <Modal
        open={Boolean(evalTarget)}
        onClose={() => setEvalTarget(null)}
        title={`Evaluate Submissions: ${evalTarget?.title || ''}`}
        maxWidth="lg"
      >
        {submissions.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">No student submissions received yet.</p>
        ) : (
          <div className="space-y-4">
            {submissions.map((s) => (
              <div key={s.id} className="border border-slate-200 rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {s.student_name} <span className="font-mono text-xs text-slate-500">({s.student_code})</span>
                    </p>
                    <p className="text-xs text-slate-500">Submitted: {s.submitted_at}</p>
                  </div>
                  <StatusText status={s.status} />
                </div>
                <p className="text-sm text-slate-700 bg-slate-50 p-3 rounded border border-slate-100">{s.submission_text}</p>
                {s.attachment_name && <p className="text-xs font-mono text-blue-700">Attachment: {s.attachment_name}</p>}
                <div className="grid sm:grid-cols-3 gap-2 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Marks (Max {evalTarget?.total_marks})</label>
                    <input
                      type="number"
                      min="0"
                      max={evalTarget?.total_marks}
                      value={evalScores[s.id]?.marks || ''}
                      onChange={(e) =>
                        setEvalScores((prev) => ({
                          ...prev,
                          [s.id]: { marks: e.target.value, feedback: prev[s.id]?.feedback || '' },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Teacher Feedback</label>
                    <input
                      type="text"
                      value={evalScores[s.id]?.feedback || ''}
                      onChange={(e) =>
                        setEvalScores((prev) => ({
                          ...prev,
                          [s.id]: { marks: prev[s.id]?.marks || '', feedback: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const entry = evalScores[s.id];
                      if (!entry || entry.marks === '') return;
                      try {
                        await apiFetch(`/api/org/submissions/${s.id}/evaluate`, {
                          method: 'POST',
                          body: JSON.stringify({
                            obtainedMarks: Number(entry.marks),
                            feedback: entry.feedback,
                            status: 'reviewed',
                          }),
                        });
                        addToast('success', 'Submission graded');
                        if (evalTarget) await openSubmissions(evalTarget);
                      } catch (err) {
                        addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                  >
                    Save Grade
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
