'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, Check, RotateCcw, Save, Search, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { AttendanceOverviewDashboard } from './AttendanceOverviewDashboard';
import { StudentAttendanceReportView } from './StudentAttendanceReportView';

interface AttendanceSessionOption {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface AttendanceClassOption {
  id: number;
  name: string;
  code: string;
  grade_level: string;
}

interface AttendanceSectionOption {
  id: number;
  class_id: number;
  name: string;
}

interface AttendanceStudentItem {
  studentUserId: number;
  fullName: string;
  studentCode: string;
  rollNumber: string;
  sectionId: number | null;
  sectionName: string | null;
  gender: string;
  photoUrl: string;
  status: 'present' | 'absent';
  isSaved: boolean;
}

interface AttendanceRosterResponse {
  session: { id: number; name: string; status: string };
  classInfo: { id: number; name: string; code: string; grade_level: string };
  date: string;
  alreadySaved: boolean;
  lastMarkedAt: string | null;
  lastMarkedBy: string | null;
  students: AttendanceStudentItem[];
  summary: { total: number; present: number; absent: number };
}

export function AttendanceModule() {
  const { user, addToast } = useAuth();
  const canViewReports = ['org_owner', 'org_admin', 'academic_admin'].includes(user?.primaryRole || '');
  const [subView, setSubView] = useState<'daily' | 'report'>('daily');
  const [overviewRefreshKey, setOverviewRefreshKey] = useState(0);

  const [contextLoading, setContextLoading] = useState(true);
  const [sessions, setSessions] = useState<AttendanceSessionOption[]>([]);
  const [classes, setClasses] = useState<AttendanceClassOption[]>([]);
  const [sections, setSections] = useState<AttendanceSectionOption[]>([]);

  const [sessionId, setSessionId] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [attendanceDate, setAttendanceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [searchQuery, setSearchQuery] = useState('');

  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [students, setStudents] = useState<AttendanceStudentItem[]>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<number, boolean>>({});
  const [alreadySaved, setAlreadySaved] = useState(false);
  const [lastMarkedAt, setLastMarkedAt] = useState<string | null>(null);
  const [lastMarkedBy, setLastMarkedBy] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadContext = useCallback(async () => {
    setContextLoading(true);
    try {
      const data = await apiFetch<{
        sessions: AttendanceSessionOption[];
        classes: AttendanceClassOption[];
        sections: AttendanceSectionOption[];
        today: string;
      }>('/api/org/attendance/context');

      setSessions(data.sessions);
      setClasses(data.classes);
      setSections(data.sections);
      if (data.today) {
        setAttendanceDate(data.today);
      }
      const activeSession = data.sessions.find((s) => s.status === 'active') || data.sessions[0];
      if (activeSession) {
        setSessionId((prev) => prev || String(activeSession.id));
      }
    } catch (err) {
      addToast('error', 'Failed to load attendance options', err instanceof ApiError ? err.message : undefined);
    } finally {
      setContextLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const classSections = useMemo(() => {
    if (!classId) return [];
    return sections.filter((s) => String(s.class_id) === classId);
  }, [sections, classId]);

  const loadRoster = useCallback(async () => {
    if (!sessionId || !classId || !attendanceDate) {
      setStudents([]);
      setAttendanceMap({});
      setAlreadySaved(false);
      setLastMarkedAt(null);
      setLastMarkedBy(null);
      setRosterError(null);
      setHasUnsavedChanges(false);
      return;
    }

    setRosterLoading(true);
    setRosterError(null);
    try {
      const params = new URLSearchParams({
        sessionId,
        classId,
        date: attendanceDate,
      });
      if (sectionId) {
        params.set('sectionId', sectionId);
      }

      const data = await apiFetch<AttendanceRosterResponse>(`/api/org/attendance?${params.toString()}`);
      setStudents(data.students);
      const nextMap: Record<number, boolean> = {};
      for (const s of data.students) {
        nextMap[s.studentUserId] = s.status === 'present';
      }
      setAttendanceMap(nextMap);
      setAlreadySaved(data.alreadySaved);
      setLastMarkedAt(data.lastMarkedAt);
      setLastMarkedBy(data.lastMarkedBy);
      setHasUnsavedChanges(false);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to load enrolled students.';
      setRosterError(message);
      setStudents([]);
      setAttendanceMap({});
    } finally {
      setRosterLoading(false);
    }
  }, [sessionId, classId, sectionId, attendanceDate]);

  useEffect(() => {
    loadRoster();
  }, [loadRoster]);

  const handleClassChange = (nextClassId: string) => {
    setClassId(nextClassId);
    setSectionId('');
  };

  const toggleStudent = (studentUserId: number) => {
    setAttendanceMap((prev) => ({
      ...prev,
      [studentUserId]: !prev[studentUserId],
    }));
    setHasUnsavedChanges(true);
  };

  const setAllVisible = (present: boolean) => {
    setAttendanceMap((prev) => {
      const next = { ...prev };
      for (const s of filteredStudents) {
        next[s.studentUserId] = present;
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.studentCode.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        (s.sectionName || '').toLowerCase().includes(q)
    );
  }, [students, searchQuery]);

  const counts = useMemo(() => {
    let present = 0;
    for (const s of students) {
      if (attendanceMap[s.studentUserId]) {
        present++;
      }
    }
    return {
      total: students.length,
      present,
      absent: students.length - present,
    };
  }, [students, attendanceMap]);

  const selectedSession = sessions.find((s) => String(s.id) === sessionId);
  const selectedClass = classes.find((c) => String(c.id) === classId);

  const handleSaveAttendance = async () => {
    if (!sessionId || !classId || !attendanceDate || students.length === 0) return;

    setSaving(true);
    try {
      const records = students.map((s) => ({
        studentUserId: s.studentUserId,
        status: attendanceMap[s.studentUserId] ? ('present' as const) : ('absent' as const),
      }));

      const res = await apiFetch<{
        message: string;
        alreadySaved: boolean;
        summary: { total: number; present: number; absent: number };
      }>('/api/org/attendance', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: Number(sessionId),
          classId: Number(classId),
          sectionId: sectionId ? Number(sectionId) : null,
          date: attendanceDate,
          records,
        }),
      });

      setAlreadySaved(true);
      setHasUnsavedChanges(false);
      setOverviewRefreshKey((k) => k + 1);
      addToast(
        'success',
        res.message,
        `${res.summary.present} present · ${res.summary.absent} absent`
      );
      await loadRoster();
    } catch (err) {
      addToast('error', 'Failed to save attendance', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            {canViewReports && subView === 'report' ? 'Student Attendance Search & Report' : 'Student Attendance'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {canViewReports && subView === 'report'
              ? 'Search any enrolled student by name or Student ID and review monthly or academic-year attendance statistics.'
              : 'Select an academic session, class, and date, then toggle students ON for present or leave OFF for absent.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewReports && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setSubView('daily')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  subView === 'daily'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daily Attendance
              </button>
              <button
                type="button"
                onClick={() => setSubView('report')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  subView === 'report'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Student Attendance Report
              </button>
            </div>
          )}

          {subView === 'daily' && selectedSession && selectedClass && students.length > 0 && (
            <button
              type="button"
              onClick={handleSaveAttendance}
              disabled={saving || rosterLoading}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>
                {saving
                  ? 'Saving Attendance...'
                  : alreadySaved
                    ? 'Update Attendance'
                    : 'Save Attendance'}
              </span>
            </button>
          )}
        </div>
      </div>

      {canViewReports && (
        <AttendanceOverviewDashboard mode="org_admin" refreshTrigger={overviewRefreshKey} />
      )}

      {canViewReports && subView === 'report' ? (
        <StudentAttendanceReportView mode="org_admin" />
      ) : (
        <>
          {/* Filter & Context Bar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
        {contextLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="h-14 bg-slate-100 rounded animate-pulse" />
            <div className="h-14 bg-slate-100 rounded animate-pulse" />
            <div className="h-14 bg-slate-100 rounded animate-pulse" />
            <div className="h-14 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="attendance-session" className="block text-xs font-medium text-slate-700 mb-1.5">
                Academic Session
              </label>
              <select
                id="attendance-session"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Select Session</option>
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name} {s.status === 'active' ? '(Active)' : `(${s.status})`}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="attendance-class" className="block text-xs font-medium text-slate-700 mb-1.5">
                Class
              </label>
              <select
                id="attendance-class"
                value={classId}
                onChange={(e) => handleClassChange(e.target.value)}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Select Class</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} {c.code ? `(${c.code})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="attendance-section" className="block text-xs font-medium text-slate-700 mb-1.5">
                Section / Branch
              </label>
              <select
                id="attendance-section"
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={!classId || classSections.length === 0}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="">
                  {!classId
                    ? 'Select a class first'
                    : classSections.length === 0
                      ? 'All Students (No Sections)'
                      : 'All Sections'}
                </option>
                {classSections.map((sec) => (
                  <option key={sec.id} value={String(sec.id)}>
                    {sec.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="attendance-date" className="block text-xs font-medium text-slate-700 mb-1.5">
                Attendance Date
              </label>
              <input
                id="attendance-date"
                type="date"
                value={attendanceDate}
                onChange={(e) => setAttendanceDate(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Roster Area */}
      {!sessionId || !classId ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-14 text-center">
          <CalendarCheck2 className="w-9 h-9 text-slate-300 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 mt-3">
            Select an Academic Session and Class
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Choose the session and class above to load the enrolled student roster and record daily attendance.
          </p>
        </div>
      ) : rosterLoading ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="h-5 w-48 bg-slate-100 rounded animate-pulse" />
            <div className="h-5 w-36 bg-slate-100 rounded animate-pulse" />
          </div>
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
                <div className="space-y-2">
                  <div className="h-4 w-44 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-32 bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="h-7 w-28 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      ) : rosterError ? (
        <div className="bg-white border border-red-200 rounded-lg px-6 py-10 text-center">
          <p className="text-sm font-semibold text-red-700">{rosterError}</p>
          <button
            type="button"
            onClick={loadRoster}
            className="mt-3 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
          >
            Try Again
          </button>
        </div>
      ) : students.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-14 text-center">
          <Users className="w-9 h-9 text-slate-300 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900 mt-3">
            No Enrolled Students Found
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            No active students are currently enrolled in {selectedClass?.name || 'this class'} for{' '}
            {selectedSession?.name || 'the selected session'}.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {/* Roster Summary & Bulk Controls Header */}
          <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-900">{selectedClass?.name}</span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="text-slate-600">{selectedSession?.name}</span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-700">{attendanceDate}</span>
                {hasUnsavedChanges ? (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-amber-700">Unsaved changes</span>
                  </>
                ) : alreadySaved ? (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-emerald-700">
                      Saved{lastMarkedBy ? ` by ${lastMarkedBy}` : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-xs text-slate-500">Not recorded yet</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                <span className="text-slate-600">
                  Total Students: <strong className="text-slate-900 font-mono">{counts.total}</strong>
                </span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="text-emerald-700 font-medium">
                  Present (ON): <strong className="font-mono">{counts.present}</strong>
                </span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span className="text-red-700 font-medium">
                  Absent (OFF): <strong className="font-mono">{counts.absent}</strong>
                </span>
                {lastMarkedAt && !hasUnsavedChanges && (
                  <>
                    <span className="text-slate-300 hidden sm:inline" aria-hidden="true">·</span>
                    <span className="text-slate-400 font-mono hidden sm:inline">
                      Updated {lastMarkedAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial min-w-[190px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, roll, or ID..."
                  aria-label="Search students"
                  className="w-full h-9 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <button
                type="button"
                onClick={() => setAllVisible(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>All Present</span>
              </button>

              <button
                type="button"
                onClick={() => setAllVisible(false)}
                className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>All Absent</span>
              </button>
            </div>
          </div>

          {/* Student List with Individual ON/OFF Toggle */}
          {filteredStudents.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              No enrolled students match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredStudents.map((student, index) => {
                const isPresent = Boolean(attendanceMap[student.studentUserId]);
                return (
                  <div
                    key={student.studentUserId}
                    className={`px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 transition-colors ${
                      isPresent ? 'hover:bg-emerald-50/30' : 'hover:bg-red-50/20'
                    }`}
                  >
                    {/* Left: Student Information */}
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden">
                        {student.photoUrl ? (
                          <img
                            src={student.photoUrl}
                            alt={student.fullName}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                              if (fallback) fallback.style.display = 'flex';
                            }}
                            className="w-full h-full object-cover"
                          />
                        ) : null}
                        <span
                          className="text-xs font-mono font-semibold text-slate-600 tabular-nums items-center justify-center w-full h-full"
                          style={{ display: student.photoUrl ? 'none' : 'flex' }}
                        >
                          {student.rollNumber || '01'}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {student.fullName}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                          <span className="font-mono tabular-nums">
                            Roll: {student.rollNumber || '—'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            ID: {student.studentCode || '—'}
                          </span>
                          {student.sectionName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Section {student.sectionName}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Individual ON/OFF Toggle Button */}
                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`text-xs font-semibold whitespace-nowrap min-w-[82px] text-right tabular-nums ${
                          isPresent ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {isPresent ? 'ON · Present' : 'OFF · Absent'}
                      </span>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={isPresent}
                        aria-label={`Mark ${student.fullName} as ${isPresent ? 'Absent' : 'Present'}`}
                        onClick={() => toggleStudent(student.studentUserId)}
                        className={`relative inline-flex items-center h-8 w-16 rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 cursor-pointer shrink-0 ${
                          isPresent
                            ? 'bg-emerald-600 border-emerald-700 focus-visible:ring-emerald-600'
                            : 'bg-red-600 border-red-700 focus-visible:ring-red-600'
                        }`}
                      >
                        <span
                          className={`absolute text-[10px] font-bold tracking-wide text-white select-none transition-opacity duration-150 ${
                            isPresent ? 'left-2 opacity-100' : 'right-2 opacity-100'
                          }`}
                        >
                          {isPresent ? 'ON' : 'OFF'}
                        </span>
                        <span
                          className={`inline-block w-6 h-6 rounded-full bg-white shadow-sm transform transition-transform duration-150 ${
                            isPresent ? 'translate-x-9' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer Submit Bar */}
          <div className="px-4 sm:px-5 py-4 border-t border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600 tabular-nums">
              Ready to record <strong className="text-emerald-700">{counts.present} Present</strong> and{' '}
              <strong className="text-red-700">{counts.absent} Absent</strong> for{' '}
              <span className="font-mono text-slate-800">{attendanceDate}</span>.
            </p>
            <button
              type="button"
              onClick={handleSaveAttendance}
              disabled={saving || rosterLoading}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>
                {saving
                  ? 'Saving Attendance...'
                  : alreadySaved
                    ? 'Update Attendance Records'
                    : 'Submit Attendance'}
              </span>
            </button>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
