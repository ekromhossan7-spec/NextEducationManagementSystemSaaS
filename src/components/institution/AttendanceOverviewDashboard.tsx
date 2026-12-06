'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Percent, Users, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';

interface OverviewOrgOption {
  id: number;
  name: string;
  code: string;
  status: string;
}

interface OverviewSessionOption {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface OverviewClassOption {
  id: number;
  name: string;
  code: string;
  grade_level: string;
  class_order: number;
}

interface AttendanceOverviewContextResponse {
  organizationId: number | null;
  organizations?: OverviewOrgOption[];
  sessions: OverviewSessionOption[];
  classes: OverviewClassOption[];
}

interface AttendanceOverviewResponse {
  organizationId: number;
  session: { id: number; name: string; status: string };
  classInfo: { id: number; name: string; code: string; grade_level: string };
  latestDate: string | null;
  hasRecordedAttendance: boolean;
  summary: {
    totalStudents: number;
    totalPresent: number;
    totalAbsent: number;
    unmarkedCount: number;
    attendancePercentage: number;
  };
}

interface AttendanceOverviewDashboardProps {
  mode: 'org_admin' | 'super_admin';
  refreshTrigger?: number;
}

export function AttendanceOverviewDashboard({
  mode,
  refreshTrigger = 0,
}: AttendanceOverviewDashboardProps) {
  const { addToast } = useAuth();
  const isSuperAdmin = mode === 'super_admin';

  const [contextLoading, setContextLoading] = useState(true);
  const [organizations, setOrganizations] = useState<OverviewOrgOption[]>([]);
  const [organizationId, setOrganizationId] = useState('');
  const [sessions, setSessions] = useState<OverviewSessionOption[]>([]);
  const [classes, setClasses] = useState<OverviewClassOption[]>([]);

  const [sessionId, setSessionId] = useState('');
  const [classId, setClassId] = useState('');

  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overview, setOverview] = useState<AttendanceOverviewResponse | null>(null);

  const loadContext = useCallback(
    async (targetOrgId?: string) => {
      setContextLoading(true);
      setOverviewError(null);
      try {
        const qs = new URLSearchParams();
        if (isSuperAdmin && targetOrgId) {
          qs.set('organizationId', targetOrgId);
        }
        const query = qs.toString();
        const data = await apiFetch<AttendanceOverviewContextResponse>(
          `/api/org/attendance/overview-context${query ? `?${query}` : ''}`
        );

        if (isSuperAdmin && Array.isArray(data.organizations)) {
          setOrganizations(data.organizations);
        }
        if (data.organizationId) {
          setOrganizationId(String(data.organizationId));
        } else {
          setOrganizationId('');
        }

        setSessions(data.sessions);
        setClasses(data.classes);

        const defaultSession =
          data.sessions.find((s) => s.status === 'active') || data.sessions[0] || null;

        setSessionId((prev) => {
          if (!targetOrgId && prev && data.sessions.some((s) => String(s.id) === prev)) {
            return prev;
          }
          return defaultSession ? String(defaultSession.id) : '';
        });

        setClassId((prev) => {
          if (!targetOrgId && (prev === 'all' || (prev && data.classes.some((c) => String(c.id) === prev)))) {
            return prev;
          }
          return 'all';
        });
      } catch (err) {
        const message = err instanceof ApiError ? err.message : 'Unable to load attendance overview filters.';
        setOverviewError(message);
        addToast('error', 'Failed to load attendance overview', message);
      } finally {
        setContextLoading(false);
      }
    },
    [isSuperAdmin, addToast]
  );

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  const loadOverview = useCallback(async () => {
    if (!sessionId || !classId || (isSuperAdmin && !organizationId)) {
      setOverview(null);
      return;
    }

    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const qs = new URLSearchParams({
        sessionId,
        classId,
      });
      if (isSuperAdmin && organizationId) {
        qs.set('organizationId', organizationId);
      }
      const data = await apiFetch<AttendanceOverviewResponse>(
        `/api/org/attendance/overview?${qs.toString()}`
      );
      setOverview(data);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to load attendance statistics.';
      setOverviewError(message);
      setOverview(null);
    } finally {
      setOverviewLoading(false);
    }
  }, [sessionId, classId, isSuperAdmin, organizationId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshTrigger]);

  const handleOrganizationChange = (nextOrgId: string) => {
    setOrganizationId(nextOrgId);
    setSessionId('');
    setClassId('');
    setOverview(null);
    loadContext(nextOrgId);
  };

  const summary = overview?.summary ?? {
    totalStudents: 0,
    totalPresent: 0,
    totalAbsent: 0,
    unmarkedCount: 0,
    attendancePercentage: 0,
  };

  const percentageBarWidth = Math.min(100, Math.max(0, summary.attendancePercentage));

  return (
    <section aria-label="Attendance Overview" className="space-y-4">
      {/* Top Filter & Context Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 tracking-tight">
              Attendance Overview
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              {overview ? (
                <>
                  <span>{overview.session.name}</span>
                  <span aria-hidden="true">·</span>
                  <span>{overview.classInfo.name}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {overview.hasRecordedAttendance && overview.latestDate
                      ? `Latest recorded date: ${overview.latestDate}`
                      : 'No attendance recorded yet for this class'}
                  </span>
                </>
              ) : (
                <span>Select an academic session and class to view attendance statistics</span>
              )}
            </div>
          </div>

          <div
            className={`grid grid-cols-1 ${
              isSuperAdmin ? 'sm:grid-cols-3 lg:min-w-[540px]' : 'sm:grid-cols-2 lg:min-w-[380px]'
            } gap-3`}
          >
            {isSuperAdmin && (
              <div>
                <label
                  htmlFor="overview-organization"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Institution
                </label>
                <select
                  id="overview-organization"
                  value={organizationId}
                  onChange={(e) => handleOrganizationChange(e.target.value)}
                  disabled={contextLoading || organizations.length === 0}
                  className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-50 disabled:text-slate-400"
                >
                  {organizations.length === 0 ? (
                    <option value="">No Institutions</option>
                  ) : (
                    organizations.map((org) => (
                      <option key={org.id} value={String(org.id)}>
                        {org.name} ({org.code})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="overview-session"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Academic Session
              </label>
              <select
                id="overview-session"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                disabled={contextLoading || sessions.length === 0}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-50 disabled:text-slate-400"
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
              <label
                htmlFor="overview-class"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Class
              </label>
              <select
                id="overview-class"
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                disabled={contextLoading}
                className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="all">All Class</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} {c.code ? `(${c.code})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Summary Cards Grid */}
      {contextLoading || overviewLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-24 bg-slate-100 rounded animate-pulse" />
                <div className="h-8 w-8 bg-slate-100 rounded-lg animate-pulse" />
              </div>
              <div className="h-8 w-20 bg-slate-100 rounded animate-pulse" />
              <div className="h-3 w-32 bg-slate-100 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : overviewError ? (
        <div className="bg-white border border-red-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-sm font-medium text-red-700">{overviewError}</p>
          <button
            type="button"
            onClick={loadOverview}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* Card 1: Total Students */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-600">Total Students</span>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-100 text-slate-700 shrink-0">
                <Users className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums tracking-tight">
                {summary.totalStudents}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {overview
                  ? classId === 'all'
                    ? 'Enrolled across all classes'
                    : `Enrolled in ${overview.classInfo.name}`
                  : 'Select session & class'}
              </p>
            </div>
          </div>

          {/* Card 2: Total Present (Green) */}
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-emerald-900">Total Present</span>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-semibold text-emerald-700 tabular-nums tracking-tight">
                {summary.totalPresent}
              </p>
              <p className="text-xs text-emerald-800/80 mt-1">
                Marked present
              </p>
            </div>
          </div>

          {/* Card 3: Total Absent (Red) */}
          <div className="bg-red-50/70 border border-red-200 rounded-lg p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-red-900">Total Absent</span>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-red-100 text-red-700 shrink-0">
                <XCircle className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-semibold text-red-700 tabular-nums tracking-tight">
                {summary.totalAbsent}
              </p>
              <p className="text-xs text-red-800/80 mt-1">
                Marked absent
              </p>
            </div>
          </div>

          {/* Card 4: Attendance Percentage */}
          <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-indigo-950">Attendance Percentage</span>
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
                <Percent className="w-4 h-4" />
              </span>
            </div>
            <div>
              <p className="text-2xl sm:text-3xl font-semibold text-indigo-800 tabular-nums tracking-tight">
                {summary.attendancePercentage}%
              </p>
              <div className="mt-2 h-1.5 w-full bg-indigo-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-200"
                  style={{ width: `${percentageBarWidth}%` }}
                />
              </div>
              <p className="text-xs text-indigo-900/75 mt-1.5 tabular-nums">
                {summary.totalStudents > 0
                  ? `${summary.totalPresent} / ${summary.totalStudents} students present`
                  : 'No enrolled students'}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
