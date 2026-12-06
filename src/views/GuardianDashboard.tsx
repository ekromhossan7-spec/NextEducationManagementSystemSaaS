'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Banknote,
  Bell,
  ClipboardList,
  GraduationCap,
  LayoutDashboard,
  Users,
} from 'lucide-react';
import { FinanceModule } from '../components/institution/FinanceModule';
import { GovernanceModule } from '../components/institution/GovernanceModule';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError, apiFetch } from '../lib/api';
import type { ResultRecord } from '../types/index';
import { ProfilePage } from './ProfilePage';

interface LinkedChild {
  student_user_id: number;
  full_name: string;
  email: string;
  student_code: string;
  roll_number: string;
  class_id: number | null;
  class_name: string | null;
  section_name: string | null;
  relationship: string;
  can_view_results: number;
  can_view_payments: number;
}

interface GuardianAssignment {
  id: number;
  class_id: number;
  title: string;
  description: string;
  deadline: string;
  total_marks: number;
  subject_name: string;
  class_name: string;
}

export function GuardianDashboard() {
  const { user, addToast } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);

  const navItems: NavItem[] = useMemo(
    () => [
      { id: 'overview', label: t('nav.guardianOverview', 'Guardian Overview'), icon: LayoutDashboard },
      { id: 'results', label: t('nav.guardianResults', 'Child Results'), icon: Award },
      { id: 'assignments', label: t('nav.assignments', 'Assignments'), icon: ClipboardList },
      { id: 'fees', label: t('nav.guardianFees', 'Fees & Online Pay'), icon: Banknote },
      { id: 'notices', label: t('nav.teacherNotices', 'Notice Board'), icon: Bell },
    ],
    [t]
  );

  const [organization, setOrganization] = useState<{
    id: number;
    name: string;
    code: string;
    email: string;
    phone: string;
    logo_url?: string;
  } | null>(null);
  const [children, setChildren] = useState<LinkedChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<number | null>(null);
  const [results, setResults] = useState<ResultRecord[]>([]);
  const [dues, setDues] = useState<Array<{
    id: number;
    student_user_id: number;
    amount: number;
    discount_amount: number;
    late_fee: number;
    paid_amount: number;
    status: string;
  }>>([]);
  const [assignments, setAssignments] = useState<GuardianAssignment[]>([]);

  const loadGuardianData = useCallback(async () => {
    setLoading(true);
    try {
      const [dashRes, detailedResults] = await Promise.all([
        apiFetch<{
          organization: typeof organization;
          children: LinkedChild[];
          dues: typeof dues;
          assignments: GuardianAssignment[];
        }>('/api/guardian/dashboard'),
        apiFetch<{ results: ResultRecord[] }>('/api/org/results'),
      ]);
      setOrganization(dashRes.organization);
      setChildren(dashRes.children || []);
      setDues(dashRes.dues || []);
      setAssignments(dashRes.assignments || []);
      setResults(detailedResults.results || []);
      if (dashRes.children && dashRes.children.length > 0) {
        setSelectedChildId((prev) => prev || dashRes.children[0].student_user_id);
      }
    } catch (err) {
      addToast('error', 'Failed to load guardian portal', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadGuardianData();
  }, [loadGuardianData]);

  const activeChild = useMemo(
    () => children.find((c) => c.student_user_id === selectedChildId) || children[0] || null,
    [children, selectedChildId]
  );

  const childResults = useMemo(() => {
    if (!activeChild) return [];
    return results.filter((r) => Number(r.student_user_id) === Number(activeChild.student_user_id));
  }, [results, activeChild]);

  const childAssignments = useMemo(() => {
    if (!activeChild || !activeChild.class_id) return [];
    return assignments.filter((a) => Number(a.class_id) === Number(activeChild.class_id));
  }, [assignments, activeChild]);

  const childDueBalance = useMemo(() => {
    if (!activeChild) return 0;
    return dues
      .filter((d) => Number(d.student_user_id) === Number(activeChild.student_user_id) && (d.status === 'due' || d.status === 'partial'))
      .reduce((sum, d) => sum + Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)), 0);
  }, [dues, activeChild]);

  const breadcrumbCurrent =
    activeTab === 'profile'
      ? t('nav.profile', 'Personal Profile')
      : navItems.find((i) => i.id === activeTab)?.label || t('nav.overview', 'Overview');

  return (
    <DashboardLayout
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection="Guardian Portal"
      breadcrumbCurrent={breadcrumbCurrent}
    >
      {/* Linked Child Selector Bar */}
      {activeTab !== 'profile' && activeTab !== 'notices' && children.length > 0 && (
        <div className="mb-6 bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
            <Users className="w-4 h-4 text-blue-700" />
            <span>Viewing Student:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {children.map((c) => (
              <button
                key={c.student_user_id}
                type="button"
                onClick={() => setSelectedChildId(c.student_user_id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                  activeChild?.student_user_id === c.student_user_id
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {c.full_name} ({c.class_name || 'Unassigned'})
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : activeTab === 'notices' ? (
        <GovernanceModule initialTab="notices" noticesOnly />
      ) : children.length === 0 && !loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <Users className="w-8 h-8 text-slate-300 mx-auto" />
          <h2 className="text-base font-medium text-slate-900 mt-3">No Linked Students Yet</h2>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Ask your institution administrator to link your guardian account to your child&apos;s student profile.
          </p>
        </div>
      ) : activeTab === 'results' ? (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">
              Published Results — {activeChild?.full_name}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Official published examination marksheets and GPA records.
            </p>
          </div>
          {!activeChild?.can_view_results ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              Result viewing permission is currently disabled for this student link.
            </div>
          ) : childResults.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              No published examination results available yet for {activeChild.full_name}.
            </div>
          ) : (
            <div className="space-y-4">
              {childResults.map((r) => (
                <div key={r.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono text-slate-500">
                        {r.session_name} · {r.class_name}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900">{r.examination_name}</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {r.total_obtained}/{r.total_full} ({Number(r.percentage).toFixed(1)}%)
                      </span>
                      <span className="font-mono font-semibold text-blue-700 tabular-nums">
                        GPA {Number(r.gpa).toFixed(2)} ({r.grade})
                      </span>
                      {r.merit_rank && <span className="font-mono font-semibold text-slate-900">Rank #{r.merit_rank}</span>}
                      <StatusText status={r.pass_fail} />
                    </div>
                  </div>
                  {r.subject_marks && r.subject_marks.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/30">
                            <th className="px-5 py-2 font-semibold">Subject</th>
                            <th className="px-5 py-2 font-semibold text-right">Full Marks</th>
                            <th className="px-5 py-2 font-semibold text-right">Obtained</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {r.subject_marks.map((sm) => (
                            <tr key={sm.subject_id}>
                              <td className="px-5 py-2 font-medium text-slate-900">{sm.subject_name}</td>
                              <td className="px-5 py-2 text-right font-mono tabular-nums text-slate-600">{sm.full_marks}</td>
                              <td className="px-5 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                                {sm.obtained_marks}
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
      ) : activeTab === 'assignments' ? (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">
              Class Assignments — {activeChild?.full_name}
            </h1>
            <p className="text-sm text-slate-500 mt-1">Active homework and coursework deadlines.</p>
          </div>
          {childAssignments.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              No active assignments published for {activeChild?.class_name || 'this class'}.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {childAssignments.map((a) => (
                <div key={a.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
                  <p className="text-xs font-mono text-slate-500">
                    {a.subject_name} · Marks: {a.total_marks}
                  </p>
                  <h3 className="text-base font-semibold text-slate-900">{a.title}</h3>
                  <p className="text-sm text-slate-600">{a.description || 'No description provided.'}</p>
                  <p className="text-xs font-mono text-slate-500 pt-1">
                    Deadline: {a.deadline ? a.deadline.replace('T', ' ') : 'Open'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'fees' ? (
        !activeChild?.can_view_payments ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
            Fee & payment permission is currently disabled for this student link.
          </div>
        ) : (
          <FinanceModule mode="payer" selectedStudentId={activeChild?.student_user_id} />
        )
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-3.5">
            {(organization?.logo_url || logoUrl) && (
              <img
                src={organization?.logo_url || logoUrl}
                alt={organization?.name || 'Institute Logo'}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
              />
            )}
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user?.fullName}</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Guardian portal for {organization?.name || user?.organizationName || 'your institution'}
                {organization?.code ? ` (${organization.code})` : ''}.
              </p>
            </div>
          </div>

          {activeChild && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Student ID & Roll</span>
                  <GraduationCap className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-xl font-semibold font-mono text-slate-900 mt-2">{activeChild.student_code}</p>
                <p className="text-xs text-slate-500 mt-0.5 font-mono">
                  {activeChild.class_name || 'Unassigned'} · Roll {activeChild.roll_number || '—'}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Published Results</span>
                  <Award className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">{childResults.length}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('results')}
                  className="text-xs font-medium text-blue-700 hover:underline mt-1"
                >
                  Inspect report cards →
                </button>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Class Assignments</span>
                  <ClipboardList className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">{childAssignments.length}</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('assignments')}
                  className="text-xs font-medium text-blue-700 hover:underline mt-1"
                >
                  View coursework →
                </button>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Pending Fee Balance</span>
                  <Banknote className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-2xl font-semibold font-mono text-red-700 tabular-nums mt-2">
                  ৳{childDueBalance.toLocaleString('en-BD')}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('fees')}
                  className="text-xs font-medium text-blue-700 hover:underline mt-1"
                >
                  Pay via bKash / Nagad / Rocket →
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </DashboardLayout>
  );
}
