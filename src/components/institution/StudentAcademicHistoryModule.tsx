'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { History, Search, UserSearch } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type {
  AdminAcademicHistorySearchItem,
  AdminAcademicHistorySearchResponse,
  StudentAcademicHistoryResponse,
} from '../../types/index';
import { AcademicHistoryTimelineView } from '../academic/AcademicHistoryTimelineView';
import { StatusText } from '../ui/StatusText';

export const StudentAcademicHistoryModule: React.FC = () => {
  const { addToast } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [matches, setMatches] = useState<AdminAcademicHistorySearchItem[]>([]);
  const [history, setHistory] = useState<StudentAcademicHistoryResponse | null>(null);

  const runSearch = useCallback(
    async (opts?: { q?: string; studentUserId?: number }) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (opts?.studentUserId) {
          qs.set('studentUserId', String(opts.studentUserId));
        } else if (opts?.q !== undefined && opts.q.trim()) {
          qs.set('studentId', opts.q.trim());
        }
        const res = await apiFetch<AdminAcademicHistorySearchResponse>(
          `/api/org/academic-history/search${qs.toString() ? `?${qs.toString()}` : ''}`
        );
        setMatches(res.matches || []);
        setHistory(res.history || null);
      } catch (err) {
        addToast(
          'error',
          'Failed to search academic history',
          err instanceof ApiError ? err.message : undefined
        );
      } finally {
        setLoading(false);
      }
    },
    [addToast]
  );

  useEffect(() => {
    runSearch();
  }, [runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    setSubmittedQuery(trimmed);
    runSearch({ q: trimmed });
  };

  const handleReset = () => {
    setSearchInput('');
    setSubmittedQuery('');
    runSearch({ q: '' });
  };

  return (
    <div className="space-y-6">
      <div className="no-print">
        <h1 className="text-2xl font-semibold text-slate-900">Student Academic History</h1>
        <p className="text-sm text-slate-500 mt-1">
          Search any student by Student ID, Admission Number, or Name—including active, graduated,
          transferred, or inactive records—to view their complete academic journey and examination
          history.
        </p>
      </div>

      {/* Student ID Search Bar */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 no-print"
      >
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Enter Student ID (e.g., ST-0001), Admission Number, or Student Name..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Search Student</span>
          </button>
          {(searchInput || submittedQuery || history) && (
            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      </form>

      {/* Matching Students Selector Directory */}
      {matches.length > 0 && (!history || matches.length > 1) && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden no-print">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserSearch className="w-4 h-4 text-slate-600" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                {submittedQuery
                  ? `Matching Students (${matches.length})`
                  : `Student Directory Archive (${matches.length})`}
              </h2>
            </div>
            <span className="text-xs text-slate-500">
              Select a student to inspect full academic history
            </span>
          </div>
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {matches.map((m) => {
              const selected = history?.student.id === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setSearchInput(m.student_code || m.full_name);
                    runSearch({ studentUserId: m.id });
                  }}
                  className={`w-full px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors cursor-pointer ${
                    selected ? 'bg-blue-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {m.full_name}{' '}
                      <span className="font-mono text-xs text-blue-700">
                        ({m.student_code || 'No ID'})
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Admission: <span className="font-mono">{m.admission_number || '—'}</span> ·{' '}
                      {m.session_name || 'No Session'} · {m.class_name || 'Unassigned'}
                      {m.section_name ? ` (${m.section_name})` : ''} · Roll {m.roll_number || '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusText status={m.academic_status || m.status || 'active'} />
                    <span className="text-xs font-medium text-blue-700">View History →</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      ) : history ? (
        <AcademicHistoryTimelineView history={history} mode="admin" />
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <History className="w-9 h-9 text-slate-300 mx-auto" />
          <h2 className="text-base font-medium text-slate-900 mt-3">
            {submittedQuery && matches.length === 0
              ? `No student record found matching "${submittedQuery}"`
              : 'Search or Select a Student'}
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            {submittedQuery && matches.length === 0
              ? 'Verify the Student ID or Admission Number and try again. Archived, graduated, and transferred students are also included in search.'
              : 'Enter a Student ID above and click Search Student, or choose a student from the directory list to inspect their complete academic progression and examination history.'}
          </p>
        </div>
      )}
    </div>
  );
};
