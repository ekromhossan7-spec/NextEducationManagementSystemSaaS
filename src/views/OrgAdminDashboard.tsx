'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  Banknote,
  BookOpen,
  Calendar,
  CalendarCheck2,
  ClipboardEdit,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  GraduationCap,
  History,
  Landmark,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Link2,
  Palette,
  Shield,
  Table2,
  Tags,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { UiCustomizationSettings } from '../components/customization/UiCustomizationSettings';
import { AcademicManagement, type AcademicSection } from '../components/institution/AcademicManagement';
import { AssignmentsModule } from '../components/institution/AssignmentsModule';
import { AttendanceModule } from '../components/institution/AttendanceModule';
import { ExaminationModule } from '../components/institution/ExaminationModule';
import { FinanceModule, type FinanceTabId } from '../components/institution/FinanceModule';
import { GovernanceModule } from '../components/institution/GovernanceModule';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { ServiceBookDirectoryModule } from '../components/institution/ServiceBookDirectoryModule';
import { StudentAcademicHistoryModule } from '../components/institution/StudentAcademicHistoryModule';
import { StudentManagementModule } from '../components/institution/StudentManagementModule';
import { AnnouncementBanner } from '../components/ui/AnnouncementBanner';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError, apiFetch } from '../lib/api';
import type {
  AcademicSessionRecord,
  OrganizationRecord,
  SubscriptionRecord,
} from '../types/index';
import { ProfilePage } from './ProfilePage';

function formatBDT(amount: number): string {
  return `৳${Number(amount || 0).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const ACADEMIC_SECTIONS = new Set<string>([
  'sessions',
  'classes',
  'sections',
  'subjects',
  'teacher-assignments',
  'user-management',
  'add-teacher-staff',
  'guardians',
]);

const ACCOUNTANT_FINANCE_TAB_MAP: Record<string, FinanceTabId> = {
  overview: 'overview',
  'finance-ledger': 'ledger',
  'finance-due-collection': 'due-collection',
  'finance-dues': 'dues',
  'finance-cash': 'cash',
  'finance-transactions': 'transactions',
  'finance-purposes': 'purposes',
  'finance-income-expense': 'income-expense',
  'finance-salary': 'salary',
  'finance-gateways': 'gateways',
};

const ADMIN_FINANCE_TAB_MAP: Record<string, FinanceTabId> = {
  finance: 'overview',
  'finance-overview': 'overview',
  'finance-ledger': 'ledger',
  'finance-due-collection': 'due-collection',
  'finance-dues': 'dues',
  'finance-cash': 'cash',
  'finance-transactions': 'transactions',
  'finance-purposes': 'purposes',
  'finance-income-expense': 'income-expense',
  'finance-salary': 'salary',
  'finance-gateways': 'gateways',
};

const FINANCE_TO_SIDEBAR_TAB: Partial<Record<FinanceTabId, string>> = {
  overview: 'overview',
  ledger: 'finance-ledger',
  'due-collection': 'finance-due-collection',
  dues: 'finance-dues',
  cash: 'finance-cash',
  transactions: 'finance-transactions',
  purposes: 'finance-purposes',
  'income-expense': 'finance-income-expense',
  salary: 'finance-salary',
  gateways: 'finance-gateways',
};

const EXAM_TAB_TO_VIEW: Record<string, 'exams' | 'marks' | 'results' | 'tabulation' | 'promotions'> = {
  'exam-management': 'exams',
  'exam-marks': 'marks',
  'exam-results': 'results',
  'exam-tabulation': 'tabulation',
  'exam-promotion': 'promotions',
  exams: 'exams',
};

export function OrgAdminDashboard() {
  const { user, addToast } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const role = user?.primaryRole || 'org_admin';
  const isAdmin = role === 'org_owner' || role === 'org_admin';
  const isAcademicAdmin = role === 'academic_admin';
  const isAccountant = role === 'accountant';
  const canAcademicAdminCustomize = isAcademicAdmin && Boolean(user?.canCustomizeUi);

  const navItems: NavItem[] = useMemo(() => {
    if (isAccountant) {
      return [
        { id: 'overview', label: t('nav.overview', 'Overview'), icon: LayoutDashboard },
        { id: 'finance-ledger', label: t('nav.ledger', 'Ledger'), icon: FileSpreadsheet, section: 'Accounting' },
        {
          id: 'finance-group',
          label: t('nav.finance', 'Accounts & Fees'),
          icon: Banknote,
          section: 'Accounting',
          children: [
            { id: 'finance-due-collection', label: 'Student Due Collection' },
            { id: 'finance-dues', label: 'Student Fees Due' },
            { id: 'finance-cash', label: 'Counter Cash Collection' },
            { id: 'finance-transactions', label: 'Transaction & Invoice' },
            { id: 'finance-salary', label: 'Staff & Teacher Salary' },
          ],
        },
        { id: 'finance-purposes', label: t('nav.feePurposes', 'Fee Purpose & Structures'), icon: Tags, section: 'Accounting' },
        { id: 'finance-income-expense', label: t('nav.incomeExpense', 'Income & Expense'), icon: Wallet, section: 'Accounting' },
        { id: 'finance-gateways', label: t('nav.paymentSetup', 'Payment & Bank Setup'), icon: Landmark, section: 'Setup' },
        { id: 'governance', label: t('nav.noticesOnly', 'Notices'), icon: Shield, section: 'Setup' },
      ];
    }

    const items: NavItem[] = [
      { id: 'overview', label: t('nav.overview', 'Overview'), icon: LayoutDashboard },
    ];

    if (isAdmin || isAcademicAdmin) {
      items.push(
        {
          id: 'user-roles-group',
          label: t('nav.userRoles', 'User & Roles'),
          icon: Users,
          section: 'People & Directory',
          children: [
            { id: 'user-management', label: t('nav.userManagement', 'User Management') },
            { id: 'add-teacher-staff', label: t('nav.addTeacherStaff', 'Add Teacher & Staff') },
            { id: 'service-book', label: t('nav.serviceBook', 'Service Book') },
          ],
        },
        { id: 'student-management', label: t('nav.studentManagement', 'Student Management'), icon: GraduationCap, section: 'People & Directory' },
        { id: 'student-academic-history', label: t('nav.studentAcademicHistory', 'Student Academic History'), icon: History, section: 'People & Directory' },
        { id: 'guardians', label: t('nav.guardians', 'Guardian Links'), icon: Link2, section: 'People & Directory' },
        { id: 'sessions', label: t('nav.sessions', 'Academic Sessions'), icon: Calendar, section: 'Academics' },
        { id: 'classes', label: t('nav.classManagement', 'Class Management'), icon: Layers, section: 'Academics' },
        { id: 'sections', label: t('nav.sectionManagement', 'Section Management'), icon: LayoutGrid, section: 'Academics' },
        { id: 'subjects', label: t('nav.subjectManagement', 'Subject Management'), icon: BookOpen, section: 'Academics' },
        { id: 'teacher-assignments', label: t('nav.teacherAssignment', 'Teacher Assignment'), icon: UserCheck, section: 'Academics' },
        { id: 'attendance', label: t('nav.attendance', 'Attendance'), icon: CalendarCheck2, section: 'Academics' },
        {
          id: 'exam-grading-group',
          label: t('nav.examGrading', 'Examination & Grading'),
          icon: Award,
          featured: true,
          section: 'Exams & Learning',
          children: [
            { id: 'exam-management', label: t('nav.examManagement', 'Examination'), icon: FileSpreadsheet },
            { id: 'exam-marks', label: t('nav.markEntry', 'Mark Entry'), icon: ClipboardEdit },
            { id: 'exam-results', label: t('nav.examResult', 'Result'), icon: Award },
            { id: 'exam-tabulation', label: t('nav.tabulation', 'Tabulation'), icon: Table2 },
            { id: 'exam-promotion', label: t('nav.studentPromotion', 'Student Promotion'), icon: ArrowUpRight },
          ],
        },
        { id: 'assignments', label: t('nav.assignments', 'Assignments'), icon: ClipboardList, section: 'Exams & Learning' }
      );
    }

    if (isAdmin) {
      items.push(
        { id: 'finance-ledger', label: t('nav.ledger', 'Ledger'), icon: FileSpreadsheet, section: 'Accounting' },
        {
          id: 'finance-group',
          label: t('nav.finance', 'Accounts & Fees'),
          icon: Banknote,
          section: 'Accounting',
          children: [
            { id: 'finance-due-collection', label: 'Student Due Collection' },
            { id: 'finance-dues', label: 'Student Fees Due' },
            { id: 'finance-cash', label: 'Counter Cash Collection' },
            { id: 'finance-transactions', label: 'Transaction & Invoice' },
            { id: 'finance-salary', label: 'Staff & Teacher Salary' },
            { id: 'finance-overview', label: 'Collection Overview' },
          ],
        },
        { id: 'finance-purposes', label: t('nav.feePurposes', 'Fee Purpose & Structures'), icon: Tags, section: 'Accounting' },
        { id: 'finance-income-expense', label: t('nav.incomeExpense', 'Income & Expense'), icon: Wallet, section: 'Accounting' },
        { id: 'finance-gateways', label: t('nav.paymentSetup', 'Payment & Bank Setup'), icon: Landmark, section: 'Administration' }
      );
    } else if (isAcademicAdmin) {
      items.push({
        id: 'finance-group',
        label: t('nav.finance', 'Accounts & Fees'),
        icon: Banknote,
        section: 'Accounting',
        children: [
          { id: 'finance-salary', label: t('finance.tabSalary', 'Staff & Teacher Salary') },
        ],
      });
    }

    items.push({
      id: 'governance',
      label: t('nav.governance', 'Notices & Audit'),
      icon: Shield,
      section: 'Administration',
    });

    if (isAdmin) {
      items.push({ id: 'subscription', label: t('nav.subscription', 'Subscription'), icon: CreditCard, section: 'Administration' });
    }

    if (canAcademicAdminCustomize) {
      items.push({ id: 'ui-customization', label: t('nav.uiCustomization', 'UI Customization'), icon: Palette, section: 'Administration' });
    }

    return items;
  }, [isAdmin, isAcademicAdmin, isAccountant, canAcademicAdminCustomize, t]);

  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);

  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionRecord | null>(null);
  const [activeSession, setActiveSession] = useState<AcademicSessionRecord | null>(null);
  const [stats, setStats] = useState({
    totalUsers: 0,
    totalTeachers: 0,
    totalStudents: 0,
    totalGuardians: 0,
    totalClasses: 0,
    pendingResultApprovals: 0,
    totalPendingDues: 0,
  });

  const loadOverview = useCallback(async () => {
    if (isAccountant) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{
        organization: OrganizationRecord;
        subscription: SubscriptionRecord | null;
        activeSession: AcademicSessionRecord | null;
        stats: typeof stats;
      }>('/api/org/overview');
      setOrganization(res.organization);
      setSubscription(res.subscription);
      setActiveSession(res.activeSession);
      setStats(res.stats);
    } catch (err) {
      addToast('error', 'Failed to load institution overview', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isAccountant, addToast]);

  useEffect(() => {
    if (activeTab === 'overview') {
      loadOverview();
    }
  }, [activeTab, loadOverview]);

  const seatLimit = subscription?.max_users ?? 0;
  const seatPercent = seatLimit > 0 ? Math.min(100, Math.round((stats.totalUsers / seatLimit) * 100)) : 0;

  const breadcrumbSection =
    role === 'org_owner'
      ? 'Institution Owner'
      : role === 'academic_admin'
        ? 'Academic Admin'
        : role === 'accountant'
          ? 'Accounts & Finance'
          : 'Institution Admin';

  const breadcrumbCurrent = useMemo(() => {
    if (activeTab === 'profile') return 'Personal Profile';
    for (const item of navItems) {
      if (item.id === activeTab) return item.label;
      if (item.children) {
        const matched = item.children.find((c) => c.id === activeTab);
        if (matched) return matched.label;
      }
    }
    return 'Overview';
  }, [activeTab, navItems]);

  const accountantFinanceTab = isAccountant ? ACCOUNTANT_FINANCE_TAB_MAP[activeTab] : undefined;
  const adminFinanceTab = isAdmin ? ADMIN_FINANCE_TAB_MAP[activeTab] : undefined;

  return (
    <DashboardLayout
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection={breadcrumbSection}
      breadcrumbCurrent={breadcrumbCurrent}
    >
      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : isAccountant && accountantFinanceTab ? (
        <FinanceModule
          mode="admin"
          externalTab={accountantFinanceTab}
          hideInternalTabs
          onRequestTabChange={(nextTab) => {
            const targetSidebarTab = FINANCE_TO_SIDEBAR_TAB[nextTab];
            if (targetSidebarTab) {
              setActiveTab(targetSidebarTab);
            }
          }}
        />
      ) : isAdmin && adminFinanceTab ? (
        <FinanceModule
          mode="admin"
          externalTab={adminFinanceTab}
          hideInternalTabs
          onRequestTabChange={(nextTab) => {
            const targetSidebarTab =
              nextTab === 'overview' ? 'finance-overview' : FINANCE_TO_SIDEBAR_TAB[nextTab];
            if (targetSidebarTab) {
              setActiveTab(targetSidebarTab);
            }
          }}
        />
      ) : isAcademicAdmin && activeTab === 'finance-salary' ? (
        <FinanceModule mode="admin" externalTab="salary" hideInternalTabs salaryOnly />
      ) : !isAccountant && activeTab === 'student-management' ? (
        <StudentManagementModule />
      ) : !isAccountant && activeTab === 'student-academic-history' ? (
        <StudentAcademicHistoryModule />
      ) : !isAccountant && activeTab === 'service-book' ? (
        <ServiceBookDirectoryModule />
      ) : !isAccountant && ACADEMIC_SECTIONS.has(activeTab) ? (
        <AcademicManagement section={activeTab as AcademicSection} />
      ) : !isAccountant && EXAM_TAB_TO_VIEW[activeTab] ? (
        <ExaminationModule initialView={EXAM_TAB_TO_VIEW[activeTab]} />
      ) : !isAccountant && activeTab === 'attendance' ? (
        <AttendanceModule />
      ) : !isAccountant && activeTab === 'assignments' ? (
        <AssignmentsModule />
      ) : activeTab === 'governance' ? (
        <GovernanceModule initialTab="notices" noticesOnly={isAccountant} />
      ) : activeTab === 'ui-customization' && canAcademicAdminCustomize ? (
        <UiCustomizationSettings mode="academic_admin" />
      ) : isAdmin && activeTab === 'subscription' ? (
        <div className="space-y-6 max-w-4xl">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Subscription Plan</h1>
            <p className="text-sm text-slate-500 mt-1">
              Current billing plan, user seat allocation, and renewal dates for {organization?.name}.
            </p>
          </div>

          {loading ? (
            <div className="h-52 bg-white border border-slate-200 rounded-lg animate-pulse" />
          ) : !subscription ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-slate-900">No subscription assigned</p>
              <p className="text-xs text-slate-500 mt-1">Contact the platform administrator to activate a plan.</p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-medium text-slate-500">Current Plan</p>
                  <h2 className="text-2xl font-semibold text-slate-900 mt-0.5">{subscription.plan_name}</h2>
                  {subscription.plan_description && (
                    <p className="text-xs text-slate-500 mt-1">{subscription.plan_description}</p>
                  )}
                </div>
                <div className="text-left sm:text-right">
                  <StatusText status={subscription.status || subscription.subscription_status} />
                  <p className="text-lg font-semibold font-mono text-slate-900 tabular-nums mt-1">
                    {formatBDT(Number(subscription.monthly_price ?? 0))}{' '}
                    <span className="text-xs font-sans font-normal text-slate-500">/ month</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
                <div>
                  <p className="text-xs text-slate-500">Subscription Start Date</p>
                  <p className="font-mono tabular-nums text-slate-900 font-medium mt-1">
                    {subscription.start_date || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Subscription Expiry Date</p>
                  <p className="font-mono tabular-nums text-slate-900 font-medium mt-1">
                    {subscription.expiry_date || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Maximum User Limit</p>
                  <p className="font-mono tabular-nums text-slate-900 font-medium mt-1">
                    {stats.totalUsers} / {subscription.max_users} users
                  </p>
                </div>
              </div>

              <div className="pt-2">
                <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
                  <span>Seat Utilization</span>
                  <span className="tabular-nums font-medium">{seatPercent}% used</span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      seatPercent >= 90 ? 'bg-red-600' : seatPercent >= 70 ? 'bg-amber-500' : 'bg-blue-700'
                    }`}
                    style={{ width: `${seatPercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              {(organization?.logo_url || logoUrl) && (
                <img
                  src={organization?.logo_url || logoUrl}
                  alt={organization?.name || 'Institute Logo'}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                />
              )}
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold text-slate-900 truncate">
                  {organization?.name || 'Institution Dashboard'}
                </h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                  <span className="font-mono">{organization?.code}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{organization?.institution_type || 'school'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{organization?.email}</span>
                  {activeSession && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-emerald-700">Active Session: {activeSession.name}</span>
                    </>
                  )}
                </div>
              </div>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('governance')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>{t('dashboard.settingsShortcut', 'Institution Settings & Privacy')}</span>
              </button>
            )}
          </div>

          {(isAdmin || isAcademicAdmin) && <AnnouncementBanner />}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t('dashboard.statStudents', 'Students & Guardians')}</span>
                <GraduationCap className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.totalStudents}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.totalGuardians} linked guardian accounts
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t('dashboard.statFaculty', 'Faculty & Classes')}</span>
                <BookOpen className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.totalTeachers}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.totalClasses} classes · {stats.totalUsers} total accounts
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t('dashboard.statPendingResults', 'Pending Result Approvals')}</span>
                <Award className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-amber-700 tabular-nums mt-2">
                {loading ? '—' : stats.pendingResultApprovals}
              </p>
              <p className="text-xs text-slate-500 mt-1">Submitted or awaiting publication</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t('dashboard.statPendingDues', 'Pending Fee Dues')}</span>
                <Banknote className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono text-slate-900 tabular-nums mt-2">
                {loading ? '—' : formatBDT(stats.totalPendingDues)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Unpaid &amp; partial student balances</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">Active Subscription</p>
                  <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
                    {subscription ? `${subscription.plan_name} Plan` : 'No Plan Assigned'}
                  </h2>
                </div>
                <StatusText status={subscription?.status || subscription?.subscription_status} />
              </div>
              <div className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-slate-100 text-xs">
                <div>
                  <p className="text-slate-500">Start Date</p>
                  <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {subscription?.start_date || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Expiry Date</p>
                  <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {subscription?.expiry_date || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">User Quota</p>
                  <p className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {stats.totalUsers} / {subscription?.max_users ?? 0}
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {t('dashboard.quickWorkflowsTitle', 'Quick Workflows')}
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Jump straight into student admissions, examinations, user management, or fee collection.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 mt-4">
                {(isAdmin || isAcademicAdmin) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('student-management')}
                    className="w-full px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors text-left cursor-pointer"
                  >
                    Student Management &amp; Admissions →
                  </button>
                )}
                {(isAdmin || isAcademicAdmin) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('student-academic-history')}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors text-left cursor-pointer"
                  >
                    Student Academic History Lookup →
                  </button>
                )}
                {(isAdmin || isAcademicAdmin) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('user-management')}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors text-left cursor-pointer"
                  >
                    User &amp; Role Management →
                  </button>
                )}
                {(isAdmin || isAcademicAdmin) && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('exam-management')}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors text-left cursor-pointer"
                  >
                    Examinations, Result Approval &amp; Promotions →
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('finance-due-collection')}
                    className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors text-left cursor-pointer"
                  >
                    Monthly Dues &amp; Cash/Online Collection →
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
