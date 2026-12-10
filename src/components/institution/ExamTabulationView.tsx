'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Printer, Table2 } from 'lucide-react';
import { CsvExportButton } from '../ui/BulkCsvTools';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type { CsvColumnDef } from '../../lib/csv';
import { downloadTabulationSheetPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type {
  AcademicSessionRecord,
  ClassRecord,
  ExaminationRecord,
  SectionRecord,
  TabulationResponse,
  TabulationStudentRow,
} from '../../types/index';

interface ExamTabulationViewProps {
  sessions: AcademicSessionRecord[];
  classes: ClassRecord[];
  sections: SectionRecord[];
  exams: ExaminationRecord[];
}

export function ExamTabulationView({ sessions, classes, sections, exams }: ExamTabulationViewProps) {
  const { addToast } = useAuth();
  const [sessionId, setSessionId] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [examId, setExamId] = useState('');
  const [loading, setLoading] = useState(false);
  const [tabulation, setTabulation] = useState<TabulationResponse | null>(null);

  const filteredExams = exams.filter((ex) => {
    if (sessionId && String(ex.session_id) !== sessionId) return false;
    if (classId && String(ex.class_id) !== classId) return false;
    return true;
  });

  useEffect(() => {
    if (!examId && filteredExams[0]) {
      setExamId(String(filteredExams[0].id));
    } else if (examId && !filteredExams.some((e) => String(e.id) === examId)) {
      setExamId(filteredExams[0] ? String(filteredExams[0].id) : '');
    }
  }, [filteredExams, examId]);

  const classSections = sections.filter((s) => !classId || String(s.class_id) === classId);

  const loadTabulation = useCallback(async () => {
    if (!examId) {
      setTabulation(null);
      return;
    }
    setLoading(true);
    try {
      const qs = new URLSearchParams({ examinationId: examId });
      if (sectionId) qs.set('sectionId', sectionId);
      const data = await apiFetch<TabulationResponse>(`/api/org/tabulation?${qs.toString()}`);
      setTabulation(data);
    } catch (err) {
      setTabulation(null);
      addToast('error', 'Tabulation load failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [examId, sectionId, addToast]);

  useEffect(() => {
    loadTabulation();
  }, [loadTabulation]);

  const csvColumns: CsvColumnDef<TabulationStudentRow>[] = tabulation
    ? [
        { header: 'roll_number', accessor: (r) => r.roll_number || '' },
        { header: 'student_code', accessor: (r) => r.student_code },
        { header: 'student_name', accessor: (r) => r.student_name },
        { header: 'section', accessor: (r) => r.section_name || '' },
        ...tabulation.subjects.map((sub) => ({
          header: `${sub.subject_code || sub.subject_name}_marks`,
          accessor: (r: TabulationStudentRow) => r.subjectMarks?.[sub.subject_id]?.obtained_marks ?? '',
        })),
        { header: 'total_obtained', accessor: (r) => r.total_obtained },
        { header: 'total_full', accessor: (r) => r.total_full },
        { header: 'percentage', accessor: (r) => r.percentage },
        { header: 'gpa', accessor: (r) => Number(r.gpa).toFixed(2) },
        { header: 'grade', accessor: (r) => r.grade },
        { header: 'merit_rank', accessor: (r) => r.merit_rank ?? '' },
        { header: 'pass_fail', accessor: (r) => r.pass_fail },
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
            <select
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Sessions</option>
              {sessions.map((s) => (
                <option key={s.id} value={String(s.id)}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
            <select
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setSectionId('');
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Classes</option>
              {classes.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Section</label>
            <select
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Sections</option>
              {classSections.map((sec) => (
                <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Examination</label>
            <select
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select examination</option>
              {filteredExams.map((ex) => (
                <option key={ex.id} value={String(ex.id)}>
                  {ex.name} — {ex.class_name} ({(ex.delivery_mode || 'offline').toUpperCase()})
                </option>
              ))}
            </select>
          </div>
        </div>

        {tabulation && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{tabulation.exam.name}</span> · {tabulation.exam.class_name} ·{' '}
              {tabulation.exam.session_name} ·{' '}
              <span className="uppercase font-mono text-[11px]">{tabulation.exam.delivery_mode || 'offline'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CsvExportButton
                label="Export Tabulation CSV"
                filename={`tabulation-${tabulation.exam.class_name || 'class'}-${tabulation.exam.id}.csv`}
                columns={csvColumns}
                rows={tabulation.students}
              />
              <button
                type="button"
                onClick={() =>
                  printReportContent({
                    landscape: true,
                    onFallbackPdf: () => downloadTabulationSheetPdf(tabulation),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Tabulation</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTabulationSheetPdf(tabulation)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : !tabulation ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Table2 className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-900 mt-3">Select an Examination for Tabulation</p>
          <p className="text-xs text-slate-500 mt-1">
            Consolidated subject marks, GPA, merit ranking, and pass/fail summaries will appear here.
          </p>
        </div>
      ) : (
        <div id="print-report-root" className="space-y-4">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Total Students</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">{tabulation.summary.totalStudents}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Appeared</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">{tabulation.summary.appearedStudents}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Passed</p>
              <p className="text-xl font-semibold text-emerald-700 tabular-nums mt-1">{tabulation.summary.passedStudents}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Failed</p>
              <p className="text-xl font-semibold text-rose-700 tabular-nums mt-1">{tabulation.summary.failedStudents}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Pass Rate</p>
              <p className="text-xl font-semibold text-blue-700 tabular-nums mt-1">{tabulation.summary.passPercentage}%</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Highest Total</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">{tabulation.summary.highestMarks}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <p className="text-[11px] font-medium text-slate-500">Highest GPA</p>
              <p className="text-xl font-semibold text-slate-900 tabular-nums mt-1">
                {Number(tabulation.summary.highestGpa || 0).toFixed(2)}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {tabulation.organization?.name} — Consolidated Class Tabulation Sheet
                </h2>
                <p className="text-xs text-slate-500">
                  {tabulation.exam.name} · {tabulation.exam.class_name} · {tabulation.exam.session_name}
                </p>
              </div>
              <StatusText status={tabulation.exam.approval_status} />
            </div>

            {tabulation.students.length === 0 ? (
              <p className="text-sm text-slate-500 py-10 text-center">
                No student marks or computed results exist for this examination yet. Enter marks first to generate tabulation.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="px-3 py-2.5 whitespace-nowrap">Roll</th>
                      <th className="px-3 py-2.5 whitespace-nowrap min-w-[160px]">Student</th>
                      {tabulation.subjects.map((sub) => {
                        const isOpt =
                          Boolean(sub.is_optional) || String(sub.subject_type || '').toLowerCase() === 'optional';
                        return (
                          <th key={sub.subject_id} className="px-3 py-2.5 text-center whitespace-nowrap">
                            <div>
                              {sub.subject_name}
                              {isOpt && (
                                <span className="ml-1 text-[10px] font-semibold text-indigo-700">[4th]</span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 font-normal">
                              Full {sub.full_marks} · Pass {sub.pass_marks}
                            </div>
                          </th>
                        );
                      })}
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Total</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">%</th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">GPA</th>
                      <th className="px-3 py-2.5 text-center whitespace-nowrap">Grade</th>
                      {tabulation.enableMeritRank && <th className="px-3 py-2.5 text-center whitespace-nowrap">Rank</th>}
                      <th className="px-3 py-2.5 text-center whitespace-nowrap">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tabulation.students.map((st) => (
                      <tr key={st.student_user_id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                          {st.roll_number || '—'}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">{st.student_name}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {st.student_code}
                            {st.section_name ? ` · Sec ${st.section_name}` : ''}
                          </p>
                        </td>
                        {tabulation.subjects.map((sub) => {
                          const cell = st.subjectMarks?.[sub.subject_id];
                          const isFail = cell?.pass_fail === 'Fail';
                          return (
                            <td key={sub.subject_id} className="px-3 py-2.5 text-center whitespace-nowrap font-mono tabular-nums">
                              {cell && cell.obtained_marks !== null && cell.obtained_marks !== undefined ? (
                                <div>
                                  <span className={`font-semibold ${isFail ? 'text-rose-700' : 'text-slate-900'}`}>
                                    {cell.obtained_marks}
                                  </span>
                                  <span className={`ml-1 text-[11px] ${isFail ? 'text-rose-600' : 'text-slate-500'}`}>
                                    ({cell.grade})
                                  </span>
                                  {Boolean(sub.has_practical) && (
                                    <div className="text-[10px] text-slate-400">
                                      T:{cell.theory_marks ?? 0} P:{cell.practical_marks ?? 0}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {st.total_obtained}/{st.total_full}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {Number(st.percentage || 0).toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-blue-700 tabular-nums whitespace-nowrap">
                          <div>{Number(st.gpa || 0).toFixed(2)}</div>
                          {Number(st.optional_bonus_gpa || 0) > 0 && (
                            <div className="text-[10px] font-normal text-indigo-700">
                              +{Number(st.optional_bonus_gpa).toFixed(2)} opt
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {st.grade}
                        </td>
                        {tabulation.enableMeritRank && (
                          <td className="px-3 py-2.5 text-center font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {st.merit_rank ? `#${st.merit_rank}` : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <StatusText status={st.pass_fail} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
