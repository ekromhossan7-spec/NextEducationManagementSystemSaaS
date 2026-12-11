'use client';

import React, { useEffect, useState } from 'react';
import { Banknote, Briefcase, Calendar, LayoutDashboard, ShieldCheck, UserCheck } from 'lucide-react';
import { EmployeeServiceBook } from '../components/institution/EmployeeServiceBook';
import { StaffSalaryManagementModule } from '../components/institution/StaffSalaryManagementModule';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { apiFetch } from '../lib/api';
import { ProfilePage } from './ProfilePage';

interface MySalarySummary {
  profile: {
    designation: string;
    joining_date: string;
    basic_salary: number;
    employment_status: string;
  };
  records: Array<{
    id: number;
    salary_month: number;
    salary_year: number;
    net_payable: number;
    payment_status: string;
  }>;
}

function formatBDT(amount: number): string {
  return `৳${Number(amount || 0).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function OthersDashboard() {
  const { user } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const [activeTab, setActiveTab] = useState('overview');
  const [summary, setSummary] = useState<MySalarySummary | null>(null);

  useEffect(() => {
    apiFetch<MySalarySummary>('/api/staff/my-salary')
      .then((res) => setSummary(res))
      .catch(() => null);
  }, []);

  const navItems: NavItem[] = [
    { id: 'overview', label: t('nav.overview', 'Personal Overview'), icon: LayoutDashboard },
    { id: 'my-salary', label: t('nav.mySalary', 'Salary & Employment History'), icon: UserCheck },
    { id: 'my-service-book', label: t('nav.myServiceBook', 'My Service Book'), icon: Briefcase },
  ];

  const breadcrumbCurrent =
    activeTab === 'profile'
      ? 'Personal Profile'
      : activeTab === 'my-salary'
        ? 'Salary & Employment History'
        : activeTab === 'my-service-book'
          ? 'My Service Book'
          : 'Personal Overview';

  const latestRecord = summary?.records?.[0];

  return (
    <DashboardLayout
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection="Employee Portal"
      breadcrumbCurrent={breadcrumbCurrent}
    >
      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : activeTab === 'my-salary' ? (
        <StaffSalaryManagementModule mode="staff" />
      ) : activeTab === 'my-service-book' ? (
        <EmployeeServiceBook mode="self" />
      ) : (
        <div className="space-y-6 max-w-4xl">
          <div className="flex items-center gap-3.5">
            {logoUrl && (
              <img
                src={logoUrl}
                alt="Institute Logo"
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
              />
            )}
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user?.fullName}</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Personal employee portal for {user?.organizationName || 'your institution'}.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Designation / Position</span>
                <ShieldCheck className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-lg font-semibold text-slate-900 mt-2">
                {summary?.profile?.designation || 'Staff Member'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {user?.organizationName || 'Assigned Institution'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Current Monthly Salary</span>
                <Banknote className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-blue-700 mt-2">
                {summary?.profile ? formatBDT(summary.profile.basic_salary ?? 0) : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {latestRecord ? `Latest status: ${latestRecord.payment_status.toUpperCase()}` : 'Monthly salary (BDT)'}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Joining Date &amp; Status</span>
                <Calendar className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-2">
                {summary?.profile?.joining_date || '—'}
              </p>
              <div className="mt-1">
                <StatusText status={summary?.profile?.employment_status || 'active'} />
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <div>
                <p className="text-xs font-medium text-slate-500">Employment Information</p>
                <h2 className="text-lg font-semibold text-slate-900 mt-0.5">{user?.fullName}</h2>
              </div>
              <StatusText status={summary?.profile?.employment_status || 'active'} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
              <div>
                <p className="text-xs text-slate-500">Designation / Position</p>
                <p className="font-medium text-slate-900 mt-1">
                  {summary?.profile?.designation || 'Staff Member'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Account Email / Login ID</p>
                <p className="font-mono text-slate-900 mt-1">{user?.email || user?.loginUserId || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Institution</p>
                <p className="font-medium text-slate-900 mt-1">{user?.organizationName || 'Assigned Institution'}</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
              <p className="text-xs text-slate-500">
                View your monthly salary records, Paid/Unpaid status, and personal Employee Service Book.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('my-service-book')}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Open My Service Book
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('my-salary')}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                >
                  View My Salary History →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
