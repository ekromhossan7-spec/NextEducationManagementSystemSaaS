'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Percent, Search, UserCheck, Users, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type { OrganizationRecord } from '../../types/index';
import { AttendanceCalendar, type AttendanceDayRecord } from './AttendanceCalendar';

interface SearchStudentResult {
  studentUserId: number;
  fullName: string;
  studentCode: string;
  loginUserId: string;
  admissionNumber: string;
  rollNumber: string;
  status: string;
  organizationId: number;
  organizationName: string;
  className: string;
  sectionName: string;
}

interface StudentReportResponse {
  student: {
    studentUserId: number;
    fullName: string;
    studentCode: string;
    rollNumber: string;
    organizationId: number;
    organizationName: string;
    className: string;
    sectionName: string;
  };
  sessions: Array<{
    id: number;
    name: string;
    start_date: string;
    end_date: string;
    status: string;
  }>;
  selectedSession: {
    id: number;
    name: string;
    start_date: string;
    end_date: string;
    status: string;
  } | null;
  selectedMonth: 'all' | number;
  summary: {
    totalPresent: number;
    totalAbsent: number;
    totalDays: number;
    attendancePercentage: number;
  };
  records: AttendanceDayRecord[];
}

const MONTH_OPTIONS = [
  { value: 'all', label: 'All Months (Full Academic Year)' },
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

interface StudentAttendanceReportViewProps {
  mode: 'org_admin' | 'super_admin';
  organizations?: OrganizationRecord[];
}

export function StudentAttendanceReportView({
  mode,
  organizations = [],
}: StudentAttendanceReportViewProps) {
  const { addToast } = useAuth();
  const isSuperAdmin = mode === 'super_admin';

  const [orgFilter, setOrgFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchStudentResult[]>([]);
  const [searching, setSearching] = useState(false);

  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [monthFilter, setMonthFilter] = useState('all');

  const [reportLoading, setReportLoading] = useState(false);
  const [report, setReport] = useState<StudentReportResponse | null>(null);

  const runSearch = useCallback(async () => {
    setSearching(true);
    try {
      const qs = new URLSearchParams();
      if (searchQuery.trim()) {
        qs.set('q', searchQuery.trim());
      }
      if (isSuperAdmin && orgFilter) {
        qs.set('organizationId', orgFilter);
      }
      const res = await apiFetch<{ students: SearchStudentResult[] }>(
        `/api/org/attendance/students/search?${qs.toString()}`
      );
      setSearchResults(res.students);
    } catch (err) {
      addToast('error', 'Student search failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSearching(false);
    }
  }, [searchQuery, isSuperAdmin, orgFilter, addToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      runSearch();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [runSearch]);

  const loadReport = useCallback(async () => {
    if (!selectedStudentId) {
      setReport(null);
      return;
    }
    setReportLoading(true);
    try {
      const qs = new URLSearchParams({
        studentUserId: String(selectedStudentId),
        month: monthFilter || 'all',
      });
      if (sessionId) {
        qs.set('sessionId', sessionId);
      }
      const res = await apiFetch<StudentReportResponse>(
        `/api/org/attendance/student-report?${qs.toString()}`
      );
      setReport(res);
      if (res.selectedSession && !sessionId) {
        setSessionId(String(res.selectedSession.id));
      }
    } catch (err) {
      addToast('error', 'Failed to load student attendance report', err instanceof ApiError ? err.message : undefined);
      setReport(null);
    } finally {
      setReportLoading(false);
    }
  }, [selectedStudentId, sessionId, monthFilter, addToast]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleSelectStudent = (student: SearchStudentResult) => {
    setSelectedStudentId(student.studentUserId);
    setSessionId('');
  };

  const selectedMonthLabel =
    MONTH_OPTIONS.find((m) => m.value === monthFilter)?.label || 'All Months (Full Academic Year)';

  const calendarTiming = useMemo(() => {
    if (!report) {
      const now = new Date();
      return {
        mode: 'monthly' as const,
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        fromDate: '',
        toDate: '',
      };
    }

    if (report.selectedMonth !== 'all') {
      const monthNum = Number(report.selectedMonth);
      let year = new Date().getFullYear();
      if (report.records.length > 0) {
        year = Number(report.records[0].date.slice(0, 4)) || year;
      } else if (report.selectedSession?.start_date) {
        const startY = Number(report.selectedSession.start_date.slice(0, 4));
        const startM = Number(report.selectedSession.start_date.slice(5, 7));
        const endY = Number(report.selectedSession.end_date.slice(0, 4));
        if (startY && endY && startY !== endY && monthNum < startM) {
          year = endY;
        } else if (startY) {
          year = startY;
        }
      }
      return {
        mode: 'monthly' as const,
        year,
        month: monthNum,
        fromDate: '',
        toDate: '',
      };
    }

    const fromDate = report.selectedSession?.start_date || `${new Date().getFullYear()}-01-01`;
    const toDate = report.selectedSession?.end_date || `${new Date().getFullYear()}-12-31`;
    return {
      mode: 'yearly' as const,
      year: Number(fromDate.slice(0, 4)) || new Date().getFullYear(),
      month: 1,
      fromDate,
      toDate,
    };
  }, [report]);

  return (
    <div className="space-y-5">
      {isSuperAdmin && (
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Student Attendance Search &amp; Reports
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Search students across authorized institutions by name or student ID and inspect monthly or academic-year attendance records.
          </p>
        </div>
      )}

      {/* Search & Institution Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
        <div className={`grid grid-cols-1 ${isSuperAdmin ? 'md:grid-cols-3' : 'md:grid-cols-1'} gap-4 items-end`}>
          {isSuperAdmin && (
            <div>
              <label htmlFor="report-org-filter" className="block text-xs font-medium text-slate-700 mb-1.5">
                Institution Scope
              </label>
              <select
                id="report-org-filter"
                value={orgFilter}
                onChange={(e) => {
                  setOrgFilter(e.target.value);
                  setSelectedStudentId(null);
                  setSessionId('');
                }}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">All Institutions</option>
                {organizations.map((org) => (
                  <option key={org.id} value={String(org.id)}>
                    {org.name} ({org.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className={isSuperAdmin ? 'md:col-span-2' : ''}>
            <label htmlFor="report-student-search" className="block text-xs font-medium text-slate-700 mb-1.5">
              Search Student by Name or Student ID
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="report-student-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Enter student name, student ID, login ID, or admission number..."
                  className="w-full h-10 pl-9 pr-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={runSearch}
                disabled={searching}
                className="px-4 h-10 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </div>
          </div>
        </div>

        {/* Matching Student Results */}
        <div className="pt-4 border-t border-slate-200">
          <div className="pb-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">
              Matching Students
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              {searching ? 'Searching...' : `${searchResults.length} shown`}
            </span>
          </div>

          {searching ? (
            <div className="p-4 space-y-2">
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : searchResults.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <Users className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700 mt-2">No matching students found</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Try another student name or student ID{isSuperAdmin && orgFilter ? ', or switch to All Institutions' : ''}.
              </p>
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
              {searchResults.map((stu) => {
                const isSelected = selectedStudentId === stu.studentUserId;
                return (
                  <button
                    key={stu.studentUserId}
                    type="button"
                    onClick={() => handleSelectStudent(stu)}
                    className={`w-full text-left px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {stu.fullName}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                        <span className="font-mono tabular-nums text-slate-700">
                          ID: {stu.studentCode || '—'}
                        </span>
                        {stu.className && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {stu.className}
                              {stu.sectionName ? ` (${stu.sectionName})` : ''}
                            </span>
                          </>
                        )}
                        {stu.rollNumber && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">Roll {stu.rollNumber}</span>
                          </>
                        )}
                        {isSuperAdmin && stu.organizationName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-600">{stu.organizationName}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        isSelected ? 'text-blue-700' : 'text-slate-600'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>{isSelected ? 'Selected' : 'View Report'}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Selected Student Report */}
      {!selectedStudentId ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-12 text-center">
          <Search className="w-8 h-8 text-slate-300 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 mt-3">
            Select a Student to View Attendance Report
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Click any student from the search results above to inspect their monthly and academic-year attendance statistics.
          </p>
        </div>
      ) : reportLoading && !report ? (
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : report ? (
        <div className="space-y-5">
          {/* Period Filters for Selected Student */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div>
                <label htmlFor="report-academic-year" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Academic Year
                </label>
                <select
                  id="report-academic-year"
                  value={sessionId}
                  onChange={(e) => setSessionId(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {report.sessions.length === 0 ? (
                    <option value="">No Academic Years</option>
                  ) : (
                    report.sessions.map((ses) => (
                      <option key={ses.id} value={String(ses.id)}>
                        {ses.name} {ses.status === 'active' ? '(Active)' : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label htmlFor="report-month" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Month Filter
                </label>
                <select
                  id="report-month"
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2 text-xs text-slate-500 flex flex-wrap items-center gap-2 pb-2">
                <span>Showing records for</span>
                <strong className="text-slate-900">{report.student.fullName}</strong>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-700">{report.selectedSession?.name || 'All Years'}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedMonthLabel}</span>
              </div>
            </div>
          </div>

          {/* Student & Period Identity Summary */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-slate-500">Student Name</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{report.student.fullName}</p>
                {report.student.className && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {report.student.className}
                    {report.student.sectionName ? ` (${report.student.sectionName})` : ''}
                    {isSuperAdmin && report.student.organizationName ? ` · ${report.student.organizationName}` : ''}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">Student ID</p>
                <p className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-1">
                  {report.student.studentCode || '—'}
                </p>
                {report.student.rollNumber && (
                  <p className="text-xs font-mono text-slate-500 mt-0.5">Roll: {report.student.rollNumber}</p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">Selected Academic Year</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {report.selectedSession?.name || '—'}
                </p>
                {report.selectedSession && (
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {report.selectedSession.start_date} to {report.selectedSession.end_date}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-slate-500">Selected Month</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{selectedMonthLabel}</p>
              </div>
            </div>
          </div>

          {/* 4 Attendance Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Present Days</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-3xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
                {reportLoading ? '—' : report.summary.totalPresent}
              </p>
              <p className="text-xs text-slate-500 mt-1">Days marked present</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Absent Days</span>
                <XCircle className="w-4 h-4 text-red-600" />
              </div>
              <p className="text-3xl font-semibold font-mono tabular-nums text-red-700 mt-2">
                {reportLoading ? '—' : report.summary.totalAbsent}
              </p>
              <p className="text-xs text-slate-500 mt-1">Days marked absent</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Attendance Days</span>
                <CalendarDays className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
                {reportLoading ? '—' : report.summary.totalDays}
              </p>
              <p className="text-xs text-slate-500 mt-1">Recorded school days in period</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Attendance Percentage</span>
                <Percent className="w-4 h-4 text-blue-600" />
              </div>
              <p className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
                {reportLoading ? '—' : `${report.summary.attendancePercentage.toFixed(1)}%`}
              </p>
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                <div
                  className={`h-full transition-all ${
                    report.summary.attendancePercentage >= 75
                      ? 'bg-emerald-600'
                      : report.summary.attendancePercentage >= 50
                        ? 'bg-amber-500'
                        : 'bg-red-600'
                  }`}
                  style={{ width: `${Math.min(100, report.summary.attendancePercentage)}%` }}
                />
              </div>
            </div>
          </div>

          <AttendanceCalendar
            records={report.records}
            mode={calendarTiming.mode}
            year={calendarTiming.year}
            month={calendarTiming.month}
            fromDate={calendarTiming.fromDate}
            toDate={calendarTiming.toDate}
          />
        </div>
      ) : null}
    </div>
  );
}
