'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, CheckCircle2, Percent, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { AttendanceCalendar, type AttendanceDayRecord } from './AttendanceCalendar';

interface StudentAttendanceResponse {
  mode: 'monthly' | 'yearly' | 'range';
  year: number;
  month: number;
  fromDate: string;
  toDate: string;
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
  records: AttendanceDayRecord[];
  summary: {
    totalPresent: number;
    totalAbsent: number;
    totalDays: number;
    attendancePercentage: number;
  };
}

const MONTH_OPTIONS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

export function StudentAttendanceView() {
  const { addToast } = useAuth();
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [mode, setMode] = useState<'monthly' | 'yearly' | 'range'>('monthly');
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [fromDate, setFromDate] = useState(() => `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`);
  const [toDate, setToDate] = useState(() => now.toISOString().slice(0, 10));

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<StudentAttendanceResponse | null>(null);

  const loadAttendance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ mode });
      if (mode === 'monthly') {
        qs.set('year', String(selectedYear));
        qs.set('month', String(selectedMonth));
      } else if (mode === 'yearly') {
        if (selectedSessionId) {
          qs.set('sessionId', selectedSessionId);
        } else {
          qs.set('year', String(selectedYear));
        }
      } else {
        if (!fromDate || !toDate) {
          setError('Please select both From Date and To Date.');
          setLoading(false);
          return;
        }
        if (fromDate > toDate) {
          setError('From Date must be on or before To Date.');
          setLoading(false);
          return;
        }
        qs.set('fromDate', fromDate);
        qs.set('toDate', toDate);
      }

      const res = await apiFetch<StudentAttendanceResponse>(`/api/student/attendance?${qs.toString()}`);
      setData(res);
      if (res.selectedSession && !selectedSessionId) {
        setSelectedSessionId(String(res.selectedSession.id));
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Failed to load attendance.';
      setError(message);
      addToast('error', 'Attendance Load Failed', message);
    } finally {
      setLoading(false);
    }
  }, [mode, selectedYear, selectedMonth, selectedSessionId, fromDate, toDate, addToast]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  const yearOptions: number[] = [];
  for (let y = currentYear + 1; y >= currentYear - 4; y--) {
    yearOptions.push(y);
  }

  const summary = data?.summary ?? {
    totalPresent: 0,
    totalAbsent: 0,
    totalDays: 0,
    attendancePercentage: 0,
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            My Attendance
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Review your daily attendance calendar, monthly or academic year statistics, and custom date ranges.
          </p>
        </div>

        {/* Monthly / Yearly / Custom Date Range Filter Tabs */}
        <div
          role="tablist"
          aria-label="Attendance view filter"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'monthly'}
            onClick={() => setMode('monthly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'monthly'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'yearly'}
            onClick={() => setMode('yearly')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'yearly'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Yearly
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'range'}
            onClick={() => setMode('range')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'range'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Custom Date Range
          </button>
        </div>
      </div>

      {/* Active Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        {mode === 'monthly' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div>
              <label htmlFor="student-att-month" className="block text-xs font-medium text-slate-700 mb-1.5">
                Month
              </label>
              <select
                id="student-att-month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="student-att-year" className="block text-xs font-medium text-slate-700 mb-1.5">
                Year
              </label>
              <select
                id="student-att-year"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : mode === 'yearly' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
            <div>
              <label htmlFor="student-att-session" className="block text-xs font-medium text-slate-700 mb-1.5">
                Academic Year / Session
              </label>
              <select
                id="student-att-session"
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {(data?.sessions || []).length === 0 ? (
                  <option value="">{selectedYear} Calendar Year</option>
                ) : (
                  (data?.sessions || []).map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name} ({s.start_date} to {s.end_date})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div>
              <label htmlFor="student-att-from" className="block text-xs font-medium text-slate-700 mb-1.5">
                From Date
              </label>
              <input
                id="student-att-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label htmlFor="student-att-to" className="block text-xs font-medium text-slate-700 mb-1.5">
                To Date
              </label>
              <input
                id="student-att-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
        )}
      </div>

      {/* Attendance Summary Dashboard Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Present Days</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-3xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
            {loading ? '—' : summary.totalPresent}
          </p>
          <p className="text-xs text-slate-500 mt-1">Days marked present</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Absent Days</span>
            <XCircle className="w-4 h-4 text-red-600" />
          </div>
          <p className="text-3xl font-semibold font-mono tabular-nums text-red-700 mt-2">
            {loading ? '—' : summary.totalAbsent}
          </p>
          <p className="text-xs text-slate-500 mt-1">Days marked absent</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Attendance Days</span>
            <CalendarDays className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {loading ? '—' : summary.totalDays}
          </p>
          <p className="text-xs text-slate-500 mt-1">Recorded school days in period</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Attendance Percentage</span>
            <Percent className="w-4 h-4 text-blue-600" />
          </div>
          <p className="text-3xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {loading ? '—' : `${summary.attendancePercentage.toFixed(1)}%`}
          </p>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
            <div
              className={`h-full transition-all ${
                summary.attendancePercentage >= 75
                  ? 'bg-emerald-600'
                  : summary.attendancePercentage >= 50
                    ? 'bg-amber-500'
                    : 'bg-red-600'
              }`}
              style={{ width: `${Math.min(100, summary.attendancePercentage)}%` }}
            />
          </div>
        </div>
      </div>

      {error ? (
        <div className="bg-white border border-red-200 rounded-lg p-8 text-center">
          <p className="text-sm font-medium text-red-700">{error}</p>
        </div>
      ) : loading ? (
        <div className="h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : (
        <>
          <AttendanceCalendar
            records={data?.records || []}
            mode={mode}
            year={selectedYear}
            month={selectedMonth}
            fromDate={data?.fromDate || fromDate}
            toDate={data?.toDate || toDate}
          />

          {(data?.records || []).length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-slate-900">
                No attendance records saved for this period
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Once your teacher or institution administrator saves attendance for this period, it will appear on the calendar above.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Recorded Attendance Log
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {data?.records.length || 0} entries
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-4 py-2.5 font-semibold">Date</th>
                      <th className="px-4 py-2.5 font-semibold">Session</th>
                      <th className="px-4 py-2.5 font-semibold">Class</th>
                      <th className="px-4 py-2.5 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.records || []).map((rec) => (
                      <tr key={rec.date} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono tabular-nums font-medium text-slate-900">
                          {rec.date}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{rec.sessionName || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{rec.className || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-semibold">
                          <span className={rec.status === 'present' ? 'text-emerald-700' : 'text-red-700'}>
                            {rec.status === 'present' ? 'Present' : 'Absent'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
