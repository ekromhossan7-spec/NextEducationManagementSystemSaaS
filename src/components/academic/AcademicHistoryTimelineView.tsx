'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  GraduationCap,
  Printer,
  UserCheck,
} from 'lucide-react';
import {
  downloadAcademicTranscriptPdf,
  downloadStudentMarksheetPdf,
} from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type {
  AcademicHistoryExamRecord,
  AcademicHistoryTimelineSession,
  StudentAcademicHistoryResponse,
} from '../../types/index';
import { StatusText } from '../ui/StatusText';

interface AcademicHistoryTimelineViewProps {
  history: StudentAcademicHistoryResponse;
  mode: 'student' | 'admin';
}

function formatDecisionLabel(decision: string): string {
  switch (decision.toLowerCase()) {
    case 'promoted':
      return 'Promoted';
    case 'repeated':
      return 'Repeated';
    case 'graduated':
      return 'Graduated';
    case 'transferred':
      return 'Transferred';
    case 'withdrawn':
      return 'Withdrawn';
    default:
      return decision;
  }
}

export const AcademicHistoryTimelineView: React.FC<AcademicHistoryTimelineViewProps> = ({
  history,
  mode,
}) => {
  const { organization, student, timeline, enableMeritRank } = history;
  const [expandedSessionKey, setExpandedSessionKey] = useState<string | null>(null);
  const [expandedExamId, setExpandedExamId] = useState<number | null>(null);
  const [downloadingTranscript, setDownloadingTranscript] = useState(false);

  useEffect(() => {
    if (timeline.length === 0) {
      setExpandedSessionKey(null);
      setExpandedExamId(null);
      return;
    }
    const preferred =
      timeline.find((t) => t.is_current && t.examinations.length > 0) ||
      [...timeline].reverse().find((t) => t.examinations.length > 0) ||
      timeline[timeline.length - 1];
    setExpandedSessionKey(preferred.key);
    setExpandedExamId(preferred.examinations[0]?.id ?? null);
  }, [student.id, timeline]);

  const handleToggleSession = (ses: AcademicHistoryTimelineSession) => {
    setExpandedSessionKey((prev) => {
      if (prev === ses.key) return null;
      if (ses.examinations.length > 0) {
        setExpandedExamId(ses.examinations[0].id);
      } else {
        setExpandedExamId(null);
      }
      return ses.key;
    });
  };

  const handleDownloadTranscript = async () => {
    setDownloadingTranscript(true);
    try {
      await downloadAcademicTranscriptPdf(history);
    } finally {
      setDownloadingTranscript(false);
    }
  };

  const handleDownloadExamMarksheet = async (exam: AcademicHistoryExamRecord) => {
    await downloadStudentMarksheetPdf({
      organization: organization
        ? {
            name: organization.name,
            code: organization.code,
            email: organization.email,
            phone: organization.phone,
            address: organization.address,
            logo_url: organization.logo_url,
          }
        : null,
      student: {
        full_name: student.full_name,
        student_code: student.student_code,
        admission_number: student.admission_number,
        roll_number: exam.roll_number || student.roll_number,
        father_name: student.father_name,
        mother_name: student.mother_name,
      },
      result: exam,
      enableMeritRank,
    });
  };

  const initials = (student.full_name || 'ST')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const printRootRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={printRootRef} id="print-report-root" className="space-y-6">
      {/* Student Profile Summary Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-3.5 min-w-0">
            {student.photo_url ? (
              <img
                src={student.photo_url}
                alt={student.full_name}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-lg bg-slate-900 text-white font-bold text-base flex items-center justify-center shrink-0">
                {initials || 'ST'}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900 truncate">{student.full_name}</h2>
                <StatusText status={student.academic_status || student.status || 'active'} />
              </div>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                Student ID: <span className="font-semibold text-slate-800">{student.student_code || '—'}</span> ·
                Admission No: <span className="font-semibold text-slate-800">{student.admission_number || '—'}</span> ·
                Roll: <span className="font-semibold text-slate-800">{student.roll_number || '—'}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 no-print shrink-0">
            <button
              type="button"
              onClick={() =>
                printReportContent({
                  targetElement: printRootRef.current,
                  onFallbackPdf: handleDownloadTranscript,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
            <button
              type="button"
              disabled={downloadingTranscript}
              onClick={handleDownloadTranscript}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadingTranscript ? 'Preparing PDF...' : 'Download Transcript PDF'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <p className="text-slate-500">Father&apos;s Name</p>
            <p className="font-semibold text-slate-900 mt-0.5">{student.father_name || '—'}</p>
          </div>
          <div>
            <p className="text-slate-500">Mother&apos;s Name</p>
            <p className="font-semibold text-slate-900 mt-0.5">{student.mother_name || '—'}</p>
          </div>
          <div>
            <p className="text-slate-500">Admission Date &amp; Initial Class</p>
            <p className="font-semibold text-slate-900 mt-0.5">
              <span className="font-mono tabular-nums">{student.initial_admission_date || '—'}</span>
              {student.initial_class_name ? ` · ${student.initial_class_name}` : ''}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Current Session &amp; Class</p>
            <p className="font-semibold text-slate-900 mt-0.5">
              {student.current_session_name || '—'} · {student.current_class_name || 'Unassigned'}
              {student.current_section_name ? ` (${student.current_section_name})` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Chronological Progression Overview Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GraduationCap className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Chronological Academic Progression Timeline ({timeline.length}{' '}
              {timeline.length === 1 ? 'Session' : 'Sessions'})
            </h3>
          </div>
          <span className="text-xs text-slate-500">
            Click any session row or card below to inspect examination marksheets
          </span>
        </div>

        {timeline.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No academic session enrollments or progression records found yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-slate-600">
                  <th className="px-5 py-2.5 font-semibold">Session</th>
                  <th className="px-5 py-2.5 font-semibold">Class &amp; Section</th>
                  <th className="px-5 py-2.5 font-semibold">Roll</th>
                  <th className="px-5 py-2.5 font-semibold">Academic Status</th>
                  <th className="px-5 py-2.5 font-semibold">Decision / Milestone</th>
                  <th className="px-5 py-2.5 font-semibold text-right">Exams</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {timeline.map((item) => {
                  const isExpanded = expandedSessionKey === item.key;
                  return (
                    <tr
                      key={item.key}
                      onClick={() => handleToggleSession(item)}
                      className={`cursor-pointer transition-colors ${
                        isExpanded ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-5 py-3 font-medium text-slate-900">
                        <div className="flex items-center gap-2">
                          <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{item.session_name}</span>
                          {item.is_current && (
                            <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-blue-100 text-blue-800 rounded">
                              Current
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-slate-800 font-medium">
                        {item.class_name}
                        {item.section_name ? ` (${item.section_name})` : ''}
                      </td>
                      <td className="px-5 py-3 font-mono tabular-nums text-slate-600">
                        {item.roll_number || '—'}
                      </td>
                      <td className="px-5 py-3">
                        <StatusText status={item.academic_status} />
                      </td>
                      <td className="px-5 py-3 text-slate-700">
                        {item.promotion_decision ? (
                          <span className="inline-flex items-center gap-1 font-medium">
                            <span>{formatDecisionLabel(item.promotion_decision.decision)}</span>
                            {(item.promotion_decision.decision === 'promoted' ||
                              item.promotion_decision.decision === 'repeated') && (
                              <>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <span>{item.promotion_decision.to_class_name}</span>
                              </>
                            )}
                          </span>
                        ) : (
                          <span>{item.entry_event}</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-700">
                        {item.examinations.length}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Interactive Journey Cards with Expandable Examination Results */}
      {timeline.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Detailed Academic Journey &amp; Examination Records
            </h3>
            <span className="text-xs text-slate-500">
              {mode === 'student'
                ? 'Showing officially published examination results'
                : 'Showing full institutional exam records & marksheets'}
            </span>
          </div>

          <div className="relative pl-5 space-y-4 before:content-[''] before:absolute before:left-2 before:top-3 before:bottom-3 before:w-0.5 before:bg-slate-200">
            {timeline.map((ses, idx) => {
              const isExpanded = expandedSessionKey === ses.key;
              const activeExam =
                ses.examinations.find((ex) => ex.id === expandedExamId) ||
                ses.examinations[0] ||
                null;

              return (
                <div key={ses.key} className="relative">
                  {/* Timeline Node Dot */}
                  <span
                    className={`absolute -left-5 top-5 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                      ses.is_current
                        ? 'bg-blue-700 border-blue-200'
                        : 'bg-white border-slate-400'
                    }`}
                  />

                  <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => handleToggleSession(ses)}
                      className="w-full px-5 py-4 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono font-semibold text-slate-500">
                            #{idx + 1} · {ses.session_name}
                          </span>
                          <span className="text-xs text-slate-300">•</span>
                          <span className="text-sm font-bold text-slate-900">
                            {ses.class_name}
                            {ses.section_name ? ` (Section ${ses.section_name})` : ''}
                          </span>
                          {ses.is_initial_admission && (
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                              Admission Entry
                            </span>
                          )}
                          {ses.is_current && (
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 rounded">
                              Current Class
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {ses.entry_event} · Roll:{' '}
                          <span className="font-mono font-medium text-slate-700">
                            {ses.roll_number || '—'}
                          </span>
                          {ses.promotion_decision
                            ? ` · Decision: ${formatDecisionLabel(ses.promotion_decision.decision)}${
                                ses.promotion_decision.to_class_name
                                  ? ` -> ${ses.promotion_decision.to_class_name} (${ses.promotion_decision.to_session_name})`
                                  : ''
                              }`
                            : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <StatusText status={ses.academic_status} />
                        <span className="text-xs font-mono text-slate-600">
                          {ses.examinations.length}{' '}
                          {ses.examinations.length === 1 ? 'Exam' : 'Exams'}
                        </span>
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-500" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-500" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-200 p-5 bg-slate-50/40 space-y-5">
                        {/* Academic & Promotion Info Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-slate-200 rounded-md p-4 text-xs">
                          <div>
                            <p className="text-slate-500">Session</p>
                            <p className="font-semibold text-slate-900 mt-0.5">{ses.session_name}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Class &amp; Section</p>
                            <p className="font-semibold text-slate-900 mt-0.5">
                              {ses.class_name}
                              {ses.section_name ? ` (${ses.section_name})` : ''}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Admission / Start Date</p>
                            <p className="font-mono font-semibold text-slate-900 mt-0.5">
                              {ses.is_initial_admission
                                ? student.initial_admission_date || ses.start_date || '—'
                                : ses.start_date || '—'}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Promotion Decision</p>
                            <p className="font-semibold text-slate-900 mt-0.5">
                              {ses.promotion_decision ? (
                                <span>
                                  {formatDecisionLabel(ses.promotion_decision.decision)}
                                  {ses.promotion_decision.to_class_name
                                    ? ` to ${ses.promotion_decision.to_class_name}`
                                    : ''}
                                </span>
                              ) : ses.is_current ? (
                                'In Progress'
                              ) : (
                                ses.entry_event
                              )}
                            </p>
                          </div>
                        </div>

                        {ses.promotion_decision && (
                          <div className="bg-white border border-slate-200 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 text-slate-700">
                              <UserCheck className="w-4 h-4 text-blue-700 shrink-0" />
                              <span>
                                Transition:{' '}
                                <strong>
                                  {ses.promotion_decision.from_session_name} (
                                  {ses.promotion_decision.from_class_name})
                                </strong>{' '}
                                {'->'}{' '}
                                <strong>
                                  {ses.promotion_decision.to_session_name} (
                                  {ses.promotion_decision.to_class_name})
                                </strong>
                                {ses.promotion_decision.examination_name
                                  ? ` · Reference Exam: ${ses.promotion_decision.examination_name}`
                                  : ''}
                              </span>
                            </div>
                            <span className="text-slate-500 font-mono">
                              {ses.promotion_decision.processed_by_name
                                ? `Processed by ${ses.promotion_decision.processed_by_name}`
                                : ''}
                              {ses.promotion_decision.decided_at
                                ? ` · ${ses.promotion_decision.decided_at.slice(0, 10)}`
                                : ''}
                            </span>
                          </div>
                        )}

                        {/* Examinations List & Subject-wise Breakdown */}
                        {ses.examinations.length === 0 ? (
                          <div className="bg-white border border-slate-200 rounded-md p-6 text-center text-xs text-slate-500">
                            <BookOpen className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                            {mode === 'student'
                              ? 'No published examination results recorded for this session yet.'
                              : 'No examination results recorded for this session yet.'}
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {/* Exam Selector Pills */}
                            <div className="flex flex-wrap items-center gap-2">
                              {ses.examinations.map((exam) => {
                                const isExamSelected = activeExam?.id === exam.id;
                                return (
                                  <button
                                    key={exam.id}
                                    type="button"
                                    onClick={() => setExpandedExamId(exam.id)}
                                    className={`px-3 py-2 rounded-md border text-xs font-medium transition-colors inline-flex items-center gap-2 cursor-pointer ${
                                      isExamSelected
                                        ? 'bg-blue-700 border-blue-700 text-white'
                                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    <Award className="w-3.5 h-3.5" />
                                    <span>{exam.examination_name}</span>
                                    <span
                                      className={`font-mono text-[11px] ${
                                        isExamSelected ? 'text-blue-100' : 'text-slate-500'
                                      }`}
                                    >
                                      GPA {Number(exam.gpa || 0).toFixed(2)} ({exam.grade})
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            {activeExam && (
                              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <h4 className="text-sm font-bold text-slate-900">
                                        {activeExam.examination_name}
                                      </h4>
                                      <span className="text-[11px] font-mono text-slate-500 capitalize">
                                        ({activeExam.examination_category})
                                      </span>
                                      {mode === 'admin' && activeExam.exam_approval_status && (
                                        <StatusText status={activeExam.exam_approval_status} />
                                      )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-0.5">
                                      {activeExam.session_name} · {activeExam.class_name}
                                      {activeExam.section_name ? ` (${activeExam.section_name})` : ''} · Roll{' '}
                                      {activeExam.roll_number || ses.roll_number || '—'}
                                      {activeExam.published_at
                                        ? ` · Published ${activeExam.published_at.slice(0, 10)}`
                                        : ''}
                                    </p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 no-print">
                                    <StatusText status={activeExam.pass_fail} />
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadExamMarksheet(activeExam)}
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                                    >
                                      <FileSpreadsheet className="w-3.5 h-3.5" />
                                      <span>Download Marksheet PDF</span>
                                    </button>
                                  </div>
                                </div>

                                <div className="overflow-x-auto">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <thead>
                                      <tr className="border-b border-slate-200 bg-slate-900 text-white">
                                        <th className="px-4 py-2.5 font-semibold">Subject</th>
                                        <th className="px-4 py-2.5 font-semibold text-right">Full Marks</th>
                                        <th className="px-4 py-2.5 font-semibold text-right">Pass Marks</th>
                                        <th className="px-4 py-2.5 font-semibold text-right">Obtained Marks</th>
                                        <th className="px-4 py-2.5 font-semibold text-center">Grade</th>
                                        <th className="px-4 py-2.5 font-semibold text-right">GPA</th>
                                        <th className="px-4 py-2.5 font-semibold text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {(!activeExam.subject_marks || activeExam.subject_marks.length === 0) ? (
                                        <tr>
                                          <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                                            No subject-wise marks recorded for this examination.
                                          </td>
                                        </tr>
                                      ) : (
                                        activeExam.subject_marks.map((sm) => {
                                          const isOpt =
                                            Boolean(sm.is_optional) ||
                                            String(sm.subject_type || '').toLowerCase() === 'optional';
                                          return (
                                            <tr key={sm.subject_id}>
                                              <td className="px-4 py-2.5 font-medium text-slate-900">
                                                {sm.subject_name}{' '}
                                                <span className="font-mono text-slate-400">
                                                  ({sm.subject_code})
                                                </span>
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
                                              {sm.subject_gpa !== undefined
                                                ? Number(sm.subject_gpa).toFixed(2)
                                                : '—'}
                                            </td>
                                              <td className="px-4 py-2.5 text-center">
                                                <StatusText status={sm.subject_pass_fail || 'Pass'} />
                                              </td>
                                            </tr>
                                          );
                                        })
                                      )}
                                    </tbody>
                                  </table>
                                </div>

                                <div className="p-4 bg-slate-50/70 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
                                  <div>
                                    <p className="text-slate-500">Total Obtained</p>
                                    <p className="font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                                      {activeExam.total_obtained} / {activeExam.total_full}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-slate-500">Percentage</p>
                                    <p className="font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                                      {Number(activeExam.percentage || 0).toFixed(2)}%
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-slate-500">Overall GPA</p>
                                    <p className="font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                                      {Number(activeExam.gpa || 0).toFixed(2)}
                                    </p>
                                    {Number(activeExam.optional_bonus_gpa || 0) > 0 && (
                                      <p className="text-[10px] font-mono text-indigo-700 mt-0.5">
                                        Base {Number(activeExam.base_gpa ?? activeExam.gpa).toFixed(2)} + Opt{' '}
                                        {Number(activeExam.optional_bonus_gpa).toFixed(2)}
                                      </p>
                                    )}
                                  </div>
                                  <div>
                                    <p className="text-slate-500">Final Grade</p>
                                    <p className="font-bold font-mono text-slate-900 mt-0.5">
                                      {activeExam.grade}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-slate-500">Merit Position</p>
                                    <p className="font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                                      {enableMeritRank && activeExam.merit_rank
                                        ? `#${activeExam.merit_rank}`
                                        : '—'}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-slate-500">Final Result</p>
                                    <div className="mt-0.5">
                                      <StatusText status={activeExam.pass_fail} />
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
