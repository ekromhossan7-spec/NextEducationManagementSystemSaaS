'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Banknote,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileSpreadsheet,
  Globe,
  GraduationCap,
  History,
  LayoutDashboard,
  Play,
  Printer,
} from 'lucide-react';
import { AcademicHistoryTimelineView } from '../components/academic/AcademicHistoryTimelineView';
import { AssignmentsModule } from '../components/institution/AssignmentsModule';
import { FinanceModule } from '../components/institution/FinanceModule';
import { GovernanceModule } from '../components/institution/GovernanceModule';
import { StudentAttendanceView } from '../components/institution/StudentAttendanceView';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { Modal } from '../components/ui/Modal';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError, apiFetch } from '../lib/api';
import { downloadStudentMarksheetPdf } from '../lib/pdf';
import { printReportContent } from '../lib/print';
import type {
  ResultRecord,
  StudentAcademicHistoryResponse,
  StudentMarksheetResponse,
} from '../types/index';
import { ProfilePage } from './ProfilePage';

interface StudentDashboardData {
  organization: {
    id: number;
    name: string;
    code: string;
    email: string;
    phone: string;
    address: string;
    currency: string;
    logo_url?: string;
  } | null;
  studentProfile: {
    student_code: string;
    admission_number: string;
    roll_number: string;
    enrollment_date: string;
    guardian_name: string;
    guardian_phone: string;
    class_id: number | null;
    class_name: string | null;
    class_code: string | null;
    section_name: string | null;
    grade_level: string | null;
    schedule: string | null;
    room: string | null;
    teacher_name: string | null;
    teacher_email: string | null;
  } | null;
  enrollments: Array<{
    id: number;
    session_name: string;
    class_name: string;
    section_name: string | null;
    roll_number: string;
    status: string;
  }>;
  stats: {
    publishedResults: number;
    pendingAssignments: number;
    totalDueAmount: number;
    onlineExams?: number;
  };
}

interface StudentOnlineExam {
  id: number;
  name: string;
  category: string;
  delivery_mode: string;
  online_duration_minutes: number;
  online_instructions: string;
  class_name: string;
  session_name: string;
  subjects: Array<{
    subject_id: number;
    subject_name: string;
    subject_code: string;
    full_marks: number;
    pass_marks: number;
    question_count: number;
    attempt: {
      id: number;
      status: string;
      auto_score: number;
      manual_score: number;
      total_score: number;
      submitted_at: string | null;
    } | null;
  }>;
}

interface ActiveOnlineSession {
  exam: StudentOnlineExam;
  subjectId: number;
  subjectName: string;
  questions: Array<{
    id: number;
    question_text: string;
    question_type: 'mcq' | 'true_false' | 'short_answer';
    options: string[];
    marks: number;
  }>;
  answers: Record<number, { selectedOption: string; answerText: string }>;
  secondsLeft: number;
}

export function StudentDashboard() {
  const { user, addToast } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<StudentDashboardData | null>(null);
  const [results, setResults] = useState<ResultRecord[]>([]);

  // Marksheet State
  const [marksheetData, setMarksheetData] = useState<StudentMarksheetResponse | null>(null);
  const [msSessionFilter, setMsSessionFilter] = useState('');
  const [msClassFilter, setMsClassFilter] = useState('');
  const [msExamFilter, setMsExamFilter] = useState('');
  const [msSubjectFilter, setMsSubjectFilter] = useState('');
  const [selectedMarksheetId, setSelectedMarksheetId] = useState<number | null>(null);
  const [marksheetLoading, setMarksheetLoading] = useState(false);

  // Academic History State
  const [academicHistory, setAcademicHistory] = useState<StudentAcademicHistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Online Exam State
  const [onlineExams, setOnlineExams] = useState<StudentOnlineExam[]>([]);
  const [onlineSession, setOnlineSession] = useState<ActiveOnlineSession | null>(null);
  const [submittingExam, setSubmittingExam] = useState(false);

  const navItems: NavItem[] = [
    { id: 'overview', label: t('nav.studentOverview', 'Student Overview'), icon: LayoutDashboard },
    { id: 'attendance', label: t('nav.studentAttendance', 'Attendance'), icon: CalendarCheck2 },
    { id: 'marksheet', label: t('nav.studentMarksheet', 'My Results / Marksheet'), icon: FileSpreadsheet },
    { id: 'academic-history', label: t('nav.academicHistory', 'Academic History'), icon: History },
    { id: 'online-exams', label: t('nav.studentOnlineExams', 'Online Exams'), icon: Globe },
    { id: 'results', label: t('nav.studentResults', 'Published Results'), icon: Award },
    { id: 'assignments', label: t('nav.assignments', 'Assignments'), icon: ClipboardList },
    { id: 'fees', label: t('nav.studentFees', 'Fees & Invoices'), icon: Banknote },
    { id: 'notices', label: t('nav.teacherNotices', 'Notice Board'), icon: Bell },
    { id: 'class', label: t('nav.studentClass', 'Class & Enrollment'), icon: BookOpen },
  ];

  const loadStudentPortal = useCallback(async () => {
    setLoading(true);
    try {
      const [dashRes, resultsRes, onlineRes] = await Promise.all([
        apiFetch<StudentDashboardData>('/api/student/dashboard'),
        apiFetch<{ results: ResultRecord[] }>('/api/org/results'),
        apiFetch<{ exams: StudentOnlineExam[] }>('/api/student/online-exams'),
      ]);
      setData(dashRes);
      setResults(resultsRes.results || []);
      setOnlineExams(onlineRes.exams || []);
    } catch (err) {
      addToast('error', 'Failed to load student dashboard', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  const loadMarksheets = useCallback(async () => {
    setMarksheetLoading(true);
    try {
      const qs = new URLSearchParams();
      if (msSessionFilter) qs.set('sessionId', msSessionFilter);
      if (msClassFilter) qs.set('classId', msClassFilter);
      if (msExamFilter) qs.set('examinationId', msExamFilter);
      if (msSubjectFilter) qs.set('subjectId', msSubjectFilter);
      const res = await apiFetch<StudentMarksheetResponse>(
        `/api/student/marksheets${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      setMarksheetData(res);
      if (res.marksheets.length > 0) {
        setSelectedMarksheetId((prev) =>
          prev && res.marksheets.some((m) => m.id === prev) ? prev : res.marksheets[0].id
        );
      } else {
        setSelectedMarksheetId(null);
      }
    } catch (err) {
      addToast('error', 'Failed to load marksheets', err instanceof ApiError ? err.message : undefined);
    } finally {
      setMarksheetLoading(false);
    }
  }, [msSessionFilter, msClassFilter, msExamFilter, msSubjectFilter, addToast]);

  const loadAcademicHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await apiFetch<StudentAcademicHistoryResponse>('/api/student/academic-history');
      setAcademicHistory(res);
    } catch (err) {
      addToast('error', 'Failed to load academic history', err instanceof ApiError ? err.message : undefined);
    } finally {
      setHistoryLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadStudentPortal();
  }, [loadStudentPortal]);

  useEffect(() => {
    if (activeTab === 'marksheet') {
      loadMarksheets();
    } else if (activeTab === 'academic-history') {
      loadAcademicHistory();
    }
  }, [activeTab, loadMarksheets, loadAcademicHistory]);

  // Live countdown timer for active online exam
  useEffect(() => {
    if (!onlineSession) return;
    const timer = window.setInterval(() => {
      setOnlineSession((prev) => {
        if (!prev) return null;
        if (prev.secondsLeft <= 1) return { ...prev, secondsLeft: 0 };
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [Boolean(onlineSession)]);

  const handleStartOnlineExam = async (exam: StudentOnlineExam, subjectId: number, subjectName: string) => {
    try {
      const res = await apiFetch<{
        questions: ActiveOnlineSession['questions'];
      }>(`/api/student/online-exams/${exam.id}/start`, {
        method: 'POST',
        body: JSON.stringify({ subjectId }),
      });
      setOnlineSession({
        exam,
        subjectId,
        subjectName,
        questions: res.questions || [],
        answers: {},
        secondsLeft: (exam.online_duration_minutes || 45) * 60,
      });
    } catch (err) {
      addToast('error', 'Cannot start online exam', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSubmitOnlineExam = async () => {
    if (!onlineSession) return;
    setSubmittingExam(true);
    try {
      const answersPayload = onlineSession.questions.map((q) => ({
        questionId: q.id,
        selectedOption: onlineSession.answers[q.id]?.selectedOption || '',
        answerText: onlineSession.answers[q.id]?.answerText || '',
      }));
      const res = await apiFetch<{ message: string }>(
        `/api/student/online-exams/${onlineSession.exam.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            subjectId: onlineSession.subjectId,
            answers: answersPayload,
          }),
        }
      );
      addToast('success', 'Exam Submitted', res.message);
      setOnlineSession(null);
      await loadStudentPortal();
    } catch (err) {
      addToast('error', 'Submission failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSubmittingExam(false);
    }
  };

  const profile = data?.studentProfile;
  const org = data?.organization;
  const selectedMarksheet =
    marksheetData?.marksheets.find((m) => m.id === selectedMarksheetId) ||
    marksheetData?.marksheets[0] ||
    null;

  const breadcrumbCurrent =
    activeTab === 'profile'
      ? t('nav.profile', 'Personal Profile')
      : navItems.find((i) => i.id === activeTab)?.label || t('nav.overview', 'Overview');

  return (
    <DashboardLayout
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection="Student Portal"
      breadcrumbCurrent={breadcrumbCurrent}
    >
      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : activeTab === 'attendance' ? (
        <StudentAttendanceView />
      ) : activeTab === 'assignments' ? (
        <AssignmentsModule />
      ) : activeTab === 'fees' ? (
        <FinanceModule mode="payer" />
      ) : activeTab === 'notices' ? (
        <GovernanceModule initialTab="notices" noticesOnly />
      ) : activeTab === 'marksheet' ? (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Official Academic Marksheet</h1>
              <p className="text-sm text-slate-500 mt-1">
                Access, print, and download your published marksheets across current and previous academic sessions.
              </p>
            </div>
            {selectedMarksheet && marksheetData && (
              <div className="flex flex-wrap items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() =>
                    printReportContent({
                      onFallbackPdf: () =>
                        downloadStudentMarksheetPdf({
                          organization: marksheetData.organization,
                          student: marksheetData.student,
                          result: selectedMarksheet,
                          enableMeritRank: marksheetData.enableMeritRank,
                        }),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Marksheet</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadStudentMarksheetPdf({
                      organization: marksheetData.organization,
                      student: marksheetData.student,
                      result: selectedMarksheet,
                      enableMeritRank: marksheetData.enableMeritRank,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Marksheet PDF</span>
                </button>
              </div>
            )}
          </div>

          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
              <select
                value={msSessionFilter}
                onChange={(e) => setMsSessionFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Academic Sessions</option>
                {(marksheetData?.availableSessions || []).map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
              <select
                value={msClassFilter}
                onChange={(e) => setMsClassFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Classes</option>
                {(marksheetData?.availableClasses || []).map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Examination</label>
              <select
                value={msExamFilter}
                onChange={(e) => setMsExamFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Published Examinations</option>
                {(marksheetData?.marksheets || []).map((m) => (
                  <option key={m.examination_id} value={String(m.examination_id)}>
                    {m.examination_name} ({m.class_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject (Optional)</label>
              <select
                value={msSubjectFilter}
                onChange={(e) => setMsSubjectFilter(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Subjects</option>
                {(marksheetData?.availableSubjects || []).map((sub) => (
                  <option key={sub.id} value={String(sub.id)}>
                    {sub.name} ({sub.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {marksheetLoading ? (
            <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : !marksheetData || marksheetData.marksheets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
              <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
              <h2 className="text-base font-medium text-slate-900 mt-3">No Published Marksheets Available</h2>
              <p className="text-xs text-slate-500 mt-1">
                Unpublished examination results remain hidden until approved and published by your institution administrator.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 items-start">
              {/* Marksheet Selector List */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden no-print">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Available Marksheets ({marksheetData.marksheets.length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {marksheetData.marksheets.map((ms) => {
                    const active = selectedMarksheet?.id === ms.id;
                    return (
                      <button
                        key={ms.id}
                        type="button"
                        onClick={() => setSelectedMarksheetId(ms.id)}
                        className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                          active ? 'bg-blue-50 border-l-4 border-l-blue-700' : 'hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-sm font-semibold text-slate-900">{ms.examination_name}</p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {ms.session_name} · {ms.class_name}
                        </p>
                        <div className="flex items-center justify-between mt-1.5 text-xs font-mono">
                          <span className="font-semibold text-blue-700">
                            GPA {Number(ms.gpa).toFixed(2)} ({ms.grade})
                          </span>
                          <StatusText status={ms.pass_fail} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Official Formal Marksheet Preview */}
              {selectedMarksheet && (
                <div
                  id="print-report-root"
                  className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6"
                >
                  {/* Institution Header */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b-2 border-slate-900">
                    <div className="flex items-center gap-3.5">
                      {(marksheetData.organization?.logo_url || logoUrl) && (
                        <img
                          src={marksheetData.organization?.logo_url || logoUrl}
                          alt={marksheetData.organization?.name || 'Logo'}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                        />
                      )}
                      <div>
                        <h2 className="text-lg font-bold text-slate-900">
                          {marksheetData.organization?.name || org?.name}
                        </h2>
                        <p className="text-xs text-slate-500">
                          {[marksheetData.organization?.address, marksheetData.organization?.phone, marksheetData.organization?.email]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-xs font-bold uppercase tracking-wider text-blue-700">
                        Official Academic Marksheet
                      </p>
                      <p className="text-base font-semibold text-slate-900">{selectedMarksheet.examination_name}</p>
                      <p className="text-xs text-slate-500 font-mono">
                        Published: {selectedMarksheet.published_at ? selectedMarksheet.published_at.slice(0, 10) : 'Official'}
                      </p>
                    </div>
                  </div>

                  {/* Student Details */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                    <div>
                      <p className="text-slate-500">Student Name</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {marksheetData.student?.full_name || user?.fullName}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Student ID / Admission</p>
                      <p className="font-mono font-semibold text-slate-900 mt-0.5">
                        {marksheetData.student?.student_code || '—'} · {marksheetData.student?.admission_number || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Academic Session</p>
                      <p className="font-semibold text-slate-900 mt-0.5">{selectedMarksheet.session_name}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Class, Section &amp; Roll</p>
                      <p className="font-semibold text-slate-900 mt-0.5">
                        {selectedMarksheet.class_name}
                        {selectedMarksheet.section_name ? ` (${selectedMarksheet.section_name})` : ''} · Roll{' '}
                        {selectedMarksheet.roll_number || '—'}
                      </p>
                    </div>
                  </div>

                  {/* Subject Breakdown Table */}
                  {msSubjectFilter && (
                    <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-md px-3.5 py-2 text-xs text-blue-900 no-print">
                      <span>
                        Showing marks filtered for selected subject. Clear filter to inspect all subjects in this marksheet.
                      </span>
                      <button
                        type="button"
                        onClick={() => setMsSubjectFilter('')}
                        className="font-semibold text-blue-700 hover:underline cursor-pointer shrink-0 ml-3"
                      >
                        Show All Subjects
                      </button>
                    </div>
                  )}
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-900 text-white">
                          <th className="px-4 py-2.5 font-semibold">Subject</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Full Marks</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Pass Marks</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Obtained</th>
                          <th className="px-4 py-2.5 font-semibold text-center">Grade</th>
                          <th className="px-4 py-2.5 font-semibold text-right">GPA</th>
                          <th className="px-4 py-2.5 font-semibold text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {(selectedMarksheet.subject_marks || [])
                          .filter((sm) => !msSubjectFilter || String(sm.subject_id) === msSubjectFilter)
                          .map((sm) => {
                            const isOpt =
                              Boolean(sm.is_optional) ||
                              String(sm.subject_type || '').toLowerCase() === 'optional';
                            return (
                              <tr key={sm.subject_id}>
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  {sm.subject_name}{' '}
                                  <span className="font-mono text-slate-400">({sm.subject_code})</span>
                                  {isOpt && (
                                    <span className="ml-1.5 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                      4th / Optional
                                    </span>
                                  )}
                                </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                              {sm.full_marks}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                              {sm.pass_marks}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {sm.obtained_marks}
                              {Boolean(sm.has_practical) && (
                                <span className="block text-[10px] font-normal text-slate-500">
                                  Th: {sm.theory_marks ?? 0} · Pr: {sm.practical_marks ?? 0}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-center font-mono font-semibold text-slate-900">
                              {sm.subject_grade || '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—'}
                            </td>
                                <td className="px-4 py-2.5 text-center">
                                  <StatusText status={sm.subject_pass_fail || 'Pass'} />
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>

                  {/* Summary Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">Total Obtained</p>
                      <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {selectedMarksheet.total_obtained}/{selectedMarksheet.total_full}
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">Percentage</p>
                      <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {Number(selectedMarksheet.percentage).toFixed(2)}%
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">GPA (5.0)</p>
                      <p className="text-base font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                        {Number(selectedMarksheet.gpa).toFixed(2)}
                      </p>
                      {Number(selectedMarksheet.optional_bonus_gpa || 0) > 0 && (
                        <p className="text-[10px] font-mono text-indigo-700 mt-0.5">
                          Base {Number(selectedMarksheet.base_gpa ?? selectedMarksheet.gpa).toFixed(2)} + Opt{' '}
                          {Number(selectedMarksheet.optional_bonus_gpa).toFixed(2)}
                        </p>
                      )}
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">Final Grade</p>
                      <p className="text-base font-bold font-mono text-slate-900 mt-0.5">
                        {selectedMarksheet.grade}
                      </p>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">Result Status</p>
                      <div className="mt-1">
                        <StatusText status={selectedMarksheet.pass_fail} />
                      </div>
                    </div>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
                      <p className="text-slate-500">Merit Position</p>
                      <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {marksheetData.enableMeritRank && selectedMarksheet.merit_rank
                          ? `#${selectedMarksheet.merit_rank}`
                          : '—'}
                      </p>
                    </div>
                  </div>

                  {/* Signature Footer */}
                  <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs text-slate-600">
                    <div className="border-t border-slate-300 pt-2">Class Teacher</div>
                    <div className="border-t border-slate-300 pt-2">Exam Controller</div>
                    <div className="border-t border-slate-300 pt-2">Principal / Head of Institution</div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : activeTab === 'academic-history' ? (
        <div className="space-y-6">
          <div className="no-print">
            <h1 className="text-2xl font-semibold text-slate-900">My Academic History</h1>
            <p className="text-sm text-slate-500 mt-1">
              Complete chronological record of your academic journey—from admission through every class promotion and published examination result.
            </p>
          </div>

          {historyLoading ? (
            <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : !academicHistory ? (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
              <History className="w-8 h-8 text-slate-300 mx-auto" />
              <h2 className="text-base font-medium text-slate-900 mt-3">No Academic History Available</h2>
              <p className="text-xs text-slate-500 mt-1">
                Your session enrollments and published examination records will appear here.
              </p>
            </div>
          ) : (
            <AcademicHistoryTimelineView history={academicHistory} mode="student" />
          )}
        </div>
      ) : activeTab === 'online-exams' ? (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Online Examinations</h1>
            <p className="text-sm text-slate-500 mt-1">
              Participate in published online assessments. Objective scores and graded answers feed directly into your official examination marksheet.
            </p>
          </div>

          {loading ? (
            <div className="h-44 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : onlineExams.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
              <Globe className="w-8 h-8 text-slate-300 mx-auto" />
              <h2 className="text-base font-medium text-slate-900 mt-3">No Online Examinations Scheduled</h2>
              <p className="text-xs text-slate-500 mt-1">
                When your teachers publish an online or hybrid exam for your class, it will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {onlineExams.map((ex) => (
                <div key={ex.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">{ex.name}</h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {ex.session_name} · {ex.class_name} · Duration: {ex.online_duration_minutes} mins
                      </p>
                      {ex.online_instructions && (
                        <p className="text-xs text-slate-600 mt-1">{ex.online_instructions}</p>
                      )}
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {ex.subjects.map((sub) => (
                      <div
                        key={sub.subject_id}
                        className="border border-slate-200 rounded-md p-3.5 bg-slate-50/70 flex flex-col justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-semibold text-slate-900">
                            {sub.subject_name} <span className="font-mono text-xs text-slate-400">({sub.subject_code})</span>
                          </p>
                          <p className="text-xs text-slate-500 font-mono mt-1">
                            {sub.question_count} Questions · Full {sub.full_marks} · Pass {sub.pass_marks}
                          </p>
                        </div>

                        {sub.attempt && sub.attempt.status !== 'in_progress' ? (
                          <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-xs">
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Submitted ({sub.attempt.total_score} marks)</span>
                            </span>
                            <StatusText status={sub.attempt.status} />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStartOnlineExam(ex, sub.subject_id, sub.subject_name)}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{sub.attempt ? 'Resume Online Exam' : 'Start Online Exam'}</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'results' ? (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Published Examination Results</h1>
              <p className="text-sm text-slate-500 mt-1">
                Official transcripts, GPA (5.0 scale), merit position, and subject-wise marks breakdown.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('marksheet')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer self-start"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Open Official Marksheets &amp; PDF</span>
            </button>
          </div>

          {loading ? (
            <div className="h-44 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : results.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
              <Award className="w-8 h-8 text-slate-300 mx-auto" />
              <h2 className="text-base font-medium text-slate-900 mt-3">No Published Results Yet</h2>
              <p className="text-xs text-slate-500 mt-1">
                Only results approved and published by your institution administrator appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {results.map((r) => (
                <div key={r.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono text-slate-500">
                        {r.session_name} · {r.class_name} · {r.examination_category}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900 mt-0.5">{r.examination_name}</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <div>
                        <span className="text-slate-500">Score: </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {r.total_obtained}/{r.total_full} ({Number(r.percentage).toFixed(1)}%)
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">GPA: </span>
                        <span className="font-mono font-semibold text-blue-700 tabular-nums">
                          {Number(r.gpa).toFixed(2)} ({r.grade})
                        </span>
                      </div>
                      {r.merit_rank && (
                        <div>
                          <span className="text-slate-500">Merit Rank: </span>
                          <span className="font-mono font-semibold text-slate-900">#{r.merit_rank}</span>
                        </div>
                      )}
                      <StatusText status={r.pass_fail} />
                      <button
                        type="button"
                        onClick={() => {
                          setMsExamFilter(String(r.examination_id));
                          setActiveTab('marksheet');
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                      >
                        Marksheet / PDF
                      </button>
                    </div>
                  </div>

                  {r.subject_marks && r.subject_marks.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/30">
                            <th className="px-5 py-2 font-semibold">Subject</th>
                            <th className="px-5 py-2 font-semibold text-right">Full Marks</th>
                            <th className="px-5 py-2 font-semibold text-right">Pass Marks</th>
                            <th className="px-5 py-2 font-semibold text-right">Obtained</th>
                            <th className="px-5 py-2 font-semibold text-center">Grade</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {r.subject_marks.map((sm) => (
                            <tr key={sm.subject_id}>
                              <td className="px-5 py-2 font-medium text-slate-900">
                                {sm.subject_name}{' '}
                                <span className="font-mono text-slate-400">({sm.subject_code})</span>
                              </td>
                              <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-600">
                                {sm.full_marks}
                              </td>
                              <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-600">
                                {sm.pass_marks}
                              </td>
                              <td className="px-5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {sm.obtained_marks}
                              </td>
                              <td className="px-5 py-2 text-center font-mono font-semibold text-slate-800">
                                {sm.subject_grade || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'class' ? (
        <div className="space-y-6 max-w-4xl">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Class Information &amp; Enrollment History</h1>
            <p className="text-sm text-slate-500 mt-1">
              Details for your current class and academic session enrollments at {org?.name || 'your institution'}.
            </p>
          </div>

          {loading ? (
            <div className="h-44 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : !profile?.class_id ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
              <h2 className="text-base font-medium text-slate-900 mt-3">No Class Assigned Yet</h2>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {profile.class_name} {profile.section_name ? `— Section ${profile.section_name}` : ''}
                  </h2>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {profile.class_code} · Roll {profile.roll_number || '—'}
                  </p>
                </div>
                <span className="text-xs font-medium text-blue-700">{profile.grade_level || 'Standard Track'}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Class Teacher</p>
                  <p className="font-medium text-slate-900 mt-0.5">{profile.teacher_name || 'To be assigned'}</p>
                  {profile.teacher_email && <p className="text-xs text-slate-500 mt-0.5">{profile.teacher_email}</p>}
                </div>
                <div>
                  <p className="text-xs text-slate-500">Schedule &amp; Room</p>
                  <p className="font-medium text-slate-900 mt-0.5">{profile.schedule || 'Schedule pending'}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {profile.room ? `Room ${profile.room}` : 'Room not assigned'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {data?.enrollments && data.enrollments.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-semibold text-slate-900">Session Enrollment History</h2>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/40">
                    <th className="px-4 py-2">Session</th>
                    <th className="px-4 py-2">Class</th>
                    <th className="px-4 py-2">Roll</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.enrollments.map((en) => (
                    <tr key={en.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{en.session_name}</td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {en.class_name} {en.section_name ? `(${en.section_name})` : ''}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">{en.roll_number || '—'}</td>
                      <td className="px-4 py-2.5"><StatusText status={en.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-3.5">
            {(org?.logo_url || logoUrl) && (
              <img
                src={org?.logo_url || logoUrl}
                alt={org?.name || 'Institute Logo'}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
              />
            )}
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user?.fullName}</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Student portal for {org?.name || user?.organizationName || 'your institution'}
                {org?.code ? ` (${org.code})` : ''}.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Student ID &amp; Roll</span>
                <GraduationCap className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-2">
                {loading ? '—' : profile?.student_code || '—'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5 font-mono">
                Roll: {profile?.roll_number || '—'}
                {user?.loginUserId ? ` · User ID: ${user.loginUserId}` : ''}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Published Marksheets</span>
                <FileSpreadsheet className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : data?.stats.publishedResults ?? 0}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('marksheet')}
                className="text-xs font-medium text-blue-700 hover:underline mt-1 cursor-pointer"
              >
                View &amp; download marksheets →
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Online Exams / Tasks</span>
                <Globe className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-blue-700 tabular-nums mt-2">
                {loading ? '—' : data?.stats.onlineExams ?? 0}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('online-exams')}
                className="text-xs font-medium text-blue-700 hover:underline mt-1 cursor-pointer"
              >
                Open online exams →
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Pending Fee Dues</span>
                <Banknote className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-2">
                {loading ? '—' : `৳${Number(data?.stats.totalDueAmount ?? 0).toLocaleString('en-BD')}`}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('fees')}
                className="text-xs font-medium text-blue-700 hover:underline mt-1 cursor-pointer"
              >
                Pay fees / invoices →
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-base font-semibold text-slate-900">Academic &amp; Enrollment Summary</h2>
              <button
                type="button"
                onClick={() => setActiveTab('academic-history')}
                className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                View Full Academic History →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Institution</p>
                <p className="font-medium text-slate-900 mt-0.5 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  <span>{org?.name || '—'}</span>
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Class / Section</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {profile?.class_name || 'Unassigned'}
                  {profile?.section_name ? ` (${profile.section_name})` : ''}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Admission Number</p>
                <p className="font-mono text-slate-900 mt-0.5">{profile?.admission_number || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Guardian Contact</p>
                <p className="text-slate-900 mt-0.5">
                  {profile?.guardian_name || 'Not listed'}
                  {profile?.guardian_phone ? ` (${profile.guardian_phone})` : ''}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Active Online Exam Modal */}
      <Modal
        open={Boolean(onlineSession)}
        onClose={() => {
          if (!submittingExam) setOnlineSession(null);
        }}
        title={onlineSession ? `${onlineSession.exam.name} — ${onlineSession.subjectName}` : 'Online Exam'}
        maxWidth="2xl"
      >
        {onlineSession && (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5 text-xs">
              <span className="font-medium text-slate-700">
                Questions: {onlineSession.questions.length}
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-blue-700 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  {Math.floor(onlineSession.secondsLeft / 60)}:
                  {String(onlineSession.secondsLeft % 60).padStart(2, '0')}
                </span>
              </span>
            </div>

            <div className="space-y-3 max-h-[58vh] overflow-y-auto pr-1">
              {onlineSession.questions.map((q, idx) => (
                <div key={q.id} className="border border-slate-200 rounded-lg p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2 text-sm">
                    <p className="font-medium text-slate-900">
                      {idx + 1}. {q.question_text}
                    </p>
                    <span className="text-xs font-mono text-slate-500 shrink-0">{q.marks} pts</span>
                  </div>

                  {q.question_type === 'short_answer' ? (
                    <textarea
                      rows={3}
                      placeholder="Write your answer..."
                      value={onlineSession.answers[q.id]?.answerText || ''}
                      onChange={(e) =>
                        setOnlineSession((prev) =>
                          prev
                            ? {
                                ...prev,
                                answers: {
                                  ...prev.answers,
                                  [q.id]: { selectedOption: '', answerText: e.target.value },
                                },
                              }
                            : null
                        )
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                    />
                  ) : (
                    <div className="grid sm:grid-cols-2 gap-2">
                      {(q.options || []).map((opt) => {
                        const checked = onlineSession.answers[q.id]?.selectedOption === opt;
                        return (
                          <label
                            key={opt}
                            className={`flex items-center gap-2 px-3 py-2 text-xs border rounded-md cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-400 text-blue-900 font-medium'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`q-${q.id}`}
                              checked={checked}
                              onChange={() =>
                                setOnlineSession((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        answers: {
                                          ...prev.answers,
                                          [q.id]: { selectedOption: opt, answerText: '' },
                                        },
                                      }
                                    : null
                                )
                              }
                            />
                            <span>{opt}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={submittingExam}
                onClick={() => setOnlineSession(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
              >
                Save &amp; Exit
              </button>
              <button
                type="button"
                disabled={submittingExam}
                onClick={handleSubmitOnlineExam}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
              >
                Submit Online Exam
              </button>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
}
