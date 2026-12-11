'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  History,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { downloadEmployeeServiceBookPdf } from '../../lib/pdf';
import type {
  EmployeeServiceBookPayload,
  ServiceBookEventRecord,
  ServiceEventType,
} from '../../types/index';

interface EmployeeServiceBookProps {
  userId?: number;
  mode?: 'admin' | 'read-only' | 'self';
  onUpdated?: () => void;
}

const EVENT_TYPE_META: Record<
  ServiceEventType,
  { label: string; badgeClass: string; dotClass: string }
> = {
  appointment: {
    label: 'Initial Appointment',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
    dotClass: 'bg-slate-700 border-slate-200',
  },
  promotion: {
    label: 'Promotion',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotClass: 'bg-emerald-600 border-emerald-100',
  },
  salary_increment: {
    label: 'Salary Increment',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    dotClass: 'bg-blue-600 border-blue-100',
  },
  designation_change: {
    label: 'Designation Change',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    dotClass: 'bg-amber-600 border-amber-100',
  },
  department_transfer: {
    label: 'Department Transfer',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    dotClass: 'bg-indigo-600 border-indigo-100',
  },
  other: {
    label: 'Employment Update',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    dotClass: 'bg-slate-500 border-slate-100',
  },
};

function formatBdt(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return '—';
  return `৳${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function EmployeeServiceBook({
  userId,
  mode = 'admin',
  onUpdated,
}: EmployeeServiceBookProps) {
  const { user, addToast } = useAuth();

  const [payload, setPayload] = useState<EmployeeServiceBookPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'timeline' | 'promotions' | 'increments'>('timeline');
  const [eventFilter, setEventFilter] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'latest' | 'chronological'>('latest');
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Promotion Modal State
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoSaving, setPromoSaving] = useState(false);
  const [promoForm, setPromoForm] = useState({
    previousDesignation: '',
    newDesignation: '',
    previousDepartment: '',
    newDepartment: '',
    effectiveDate: new Date().toISOString().slice(0, 10),
    reason: '',
    comments: '',
    supportingDocument: '',
  });

  // Manual Entry Modal State
  const [manualOpen, setManualOpen] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualForm, setManualForm] = useState({
    eventType: 'other' as ServiceEventType,
    effectiveDate: new Date().toISOString().slice(0, 10),
    previousDesignation: '',
    newDesignation: '',
    previousDepartment: '',
    newDepartment: '',
    previousSalary: '',
    newSalary: '',
    reason: '',
    comments: '',
    supportingDocument: '',
  });

  const loadServiceBook = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const endpoint =
        mode === 'self' || !userId
          ? '/api/staff/my-service-book'
          : `/api/org/service-book/${userId}`;
      const data = await apiFetch<EmployeeServiceBookPayload>(endpoint);
      setPayload(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load Employee Service Book.');
    } finally {
      setLoading(false);
    }
  }, [user, mode, userId]);

  useEffect(() => {
    void loadServiceBook();
  }, [loadServiceBook]);

  const canManage = Boolean(
    payload?.permissions.canManage && mode !== 'self' && mode !== 'read-only'
  );

  const openPromotionModal = () => {
    if (!payload) return;
    setPromoForm({
      previousDesignation: payload.employee.designation || '',
      newDesignation: '',
      previousDepartment: payload.employee.department || '',
      newDepartment: payload.employee.department || '',
      effectiveDate: new Date().toISOString().slice(0, 10),
      reason: '',
      comments: '',
      supportingDocument: '',
    });
    setPromoOpen(true);
  };

  const openManualModal = () => {
    if (!payload) return;
    setManualForm({
      eventType: 'other',
      effectiveDate: new Date().toISOString().slice(0, 10),
      previousDesignation: payload.employee.designation || '',
      newDesignation: '',
      previousDepartment: payload.employee.department || '',
      newDepartment: '',
      previousSalary: '',
      newSalary: '',
      reason: '',
      comments: '',
      supportingDocument: '',
    });
    setManualOpen(true);
  };

  const handleCreatePromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !payload) return;
    setPromoSaving(true);
    try {
      await apiFetch(`/api/org/service-book/${payload.employee.user_id}/promotions`, {
        method: 'POST',
        body: JSON.stringify(promoForm),
      });
      addToast('success', 'Promotion Recorded', 'Promotion has been saved to the Employee Service Book.');
      setPromoOpen(false);
      await loadServiceBook();
      onUpdated?.();
    } catch (err) {
      addToast('error', 'Promotion Failed', err instanceof ApiError ? err.message : 'Unable to save promotion.');
    } finally {
      setPromoSaving(false);
    }
  };

  const handleCreateManualEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !payload) return;
    setManualSaving(true);
    try {
      await apiFetch(`/api/org/service-book/${payload.employee.user_id}/manual-events`, {
        method: 'POST',
        body: JSON.stringify({
          ...manualForm,
          previousSalary: manualForm.previousSalary === '' ? null : Number(manualForm.previousSalary),
          newSalary: manualForm.newSalary === '' ? null : Number(manualForm.newSalary),
        }),
      });
      addToast('success', 'Historical Entry Added', 'Manual entry recorded permanently and audit logged.');
      setManualOpen(false);
      await loadServiceBook();
      onUpdated?.();
    } catch (err) {
      addToast('error', 'Entry Failed', err instanceof ApiError ? err.message : 'Unable to add historical entry.');
    } finally {
      setManualSaving(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!payload) return;
    setDownloadingPdf(true);
    try {
      await downloadEmployeeServiceBookPdf(payload);
      addToast('success', 'PDF Downloaded', 'Employee Service Book PDF has been generated.');
    } catch {
      addToast('error', 'PDF Export Failed', 'Could not generate Employee Service Book PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const filteredTimeline = useMemo(() => {
    if (!payload) return [];
    const base =
      eventFilter === 'all'
        ? payload.timeline
        : payload.timeline.filter((ev) => ev.event_type === eventFilter);
    return sortOrder === 'latest'
      ? base
      : [...base].sort((a, b) => {
          const cmp = String(a.effective_date).localeCompare(String(b.effective_date));
          return cmp !== 0 ? cmp : Number(a.id) - Number(b.id);
        });
  }, [payload, eventFilter, sortOrder]);

  const promotionColumns: ColumnDef<ServiceBookEventRecord>[] = [
    {
      key: 'effective_date',
      header: 'Effective Date',
      render: (r) => <span className="font-mono text-xs text-slate-800">{r.effective_date}</span>,
    },
    {
      key: 'designation_transition',
      header: 'Designation Change',
      render: (r) => (
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500">{r.previous_designation || '—'}</span>
          <ArrowRight className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span className="font-semibold text-slate-900">{r.new_designation || '—'}</span>
        </div>
      ),
    },
    {
      key: 'department_transition',
      header: 'Department',
      render: (r) => (
        <span className="text-xs text-slate-600">
          {r.previous_department || r.new_department
            ? r.previous_department && r.new_department && r.previous_department !== r.new_department
              ? `${r.previous_department} → ${r.new_department}`
              : r.new_department || r.previous_department
            : '—'}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason & Comments',
      render: (r) => (
        <div className="text-xs">
          <div className="font-medium text-slate-800">{r.reason || '—'}</div>
          {r.comments && <div className="text-slate-500 mt-0.5">{r.comments}</div>}
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source & Authority',
      render: (r) => (
        <div className="text-xs space-y-0.5">
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium border ${
              r.record_source === 'manual'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-slate-100 text-slate-700 border-slate-200'
            }`}
          >
            {r.record_source === 'manual' ? 'Manual Entry' : 'System'}
          </span>
          <div className="text-slate-500">{r.approved_by_name || r.created_by_name || 'Administrator'}</div>
          {r.supporting_document && (
            <div className="text-blue-700 truncate max-w-[160px]" title={r.supporting_document}>
              Doc: {r.supporting_document}
            </div>
          )}
        </div>
      ),
    },
  ];

  const incrementColumns: ColumnDef<ServiceBookEventRecord>[] = [
    {
      key: 'effective_date',
      header: 'Effective Date',
      render: (r) => <span className="font-mono text-xs text-slate-800">{r.effective_date}</span>,
    },
    {
      key: 'previous_salary',
      header: 'Previous Monthly Salary (BDT)',
      align: 'right',
      render: (r) => <span className="font-mono text-xs text-slate-600">{formatBdt(r.previous_salary)}</span>,
    },
    {
      key: 'increment_amount',
      header: 'Increment Amount (BDT)',
      align: 'right',
      render: (r) => {
        const diff =
          r.previous_salary !== null && r.new_salary !== null
            ? Number(r.new_salary) - Number(r.previous_salary)
            : null;
        return (
          <span className="font-mono text-xs font-semibold text-emerald-700">
            {diff !== null ? `+${formatBdt(diff)}` : '—'}
          </span>
        );
      },
    },
    {
      key: 'new_salary',
      header: 'New Monthly Salary (BDT)',
      align: 'right',
      render: (r) => <span className="font-mono text-xs font-bold text-slate-900">{formatBdt(r.new_salary)}</span>,
    },
    {
      key: 'reason',
      header: 'Increment Reason',
      render: (r) => (
        <div className="text-xs">
          <div className="text-slate-800">{r.reason || '—'}</div>
          {r.supporting_document && (
            <div className="text-blue-700 mt-0.5 truncate max-w-[180px]" title={r.supporting_document}>
              Doc: {r.supporting_document}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'approval',
      header: 'Approval Details',
      render: (r) => (
        <div className="text-xs space-y-0.5">
          <StatusText status={r.approval_status === 'recorded' ? 'active' : 'approved'} />
          <div className="text-slate-500">
            {r.approved_by_name || r.created_by_name || 'System'}
            {r.approved_at ? ` (${String(r.approved_at).slice(0, 10)})` : ''}
          </div>
        </div>
      ),
    },
  ];

  if (loading) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">
        Loading Employee Service Book...
      </div>
    );
  }

  if (error || !payload) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-5 text-sm text-red-700 flex items-center gap-2.5">
        <Lock className="w-4 h-4 shrink-0" />
        <span>{error || 'Employee Service Book record could not be loaded.'}</span>
      </div>
    );
  }

  const { employee, promotions, increments } = payload;
  const initials = (employee.full_name || 'EM')
    .split(/\s+/)
    .map((part) => part[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <div className="space-y-5">
      {/* Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
            <Briefcase className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-slate-900">Employee Service Book & Career History</h2>
              {!canManage && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                  <Lock className="w-3 h-3" /> Read-Only
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Complete permanent service record from joining date through promotions and approved increments.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            {downloadingPdf ? 'Generating PDF...' : 'Download Service Book PDF'}
          </button>

          {canManage && (
            <>
              <button
                type="button"
                onClick={openManualModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Add Historical Entry
              </button>
              <button
                type="button"
                onClick={openPromotionModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
              >
                <Award className="w-3.5 h-3.5" />
                Record Promotion
              </button>
            </>
          )}
        </div>
      </div>

      {/* Employee Basic Information Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-4">
            {employee.photo_url ? (
              <img
                src={employee.photo_url}
                alt={employee.full_name}
                className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-bold text-lg flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-bold text-slate-900">{employee.full_name}</h3>
                <StatusText status={employee.employment_status || 'active'} />
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span className="font-mono font-semibold text-slate-800">ID: {employee.employee_code}</span>
                <span>{employee.role_display}</span>
                {employee.department && (
                  <span className="inline-flex items-center gap-1">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                    {employee.department}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                {employee.email && (
                  <span className="inline-flex items-center gap-1">
                    <Mail className="w-3 h-3" /> {employee.email}
                  </span>
                )}
                {employee.mobile && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="w-3 h-3" /> {employee.mobile}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="text-left sm:text-right text-xs text-slate-500 space-y-1">
            <div>Current Designation</div>
            <div className="text-sm font-bold text-slate-900">{employee.designation}</div>
            <div className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" /> Service Book Active
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3 rounded-md border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Joining Date</div>
            <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold font-mono text-slate-900">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {employee.joining_date}
            </div>
          </div>

          <div className="p-3 rounded-md border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Department</div>
            <div className="mt-1 text-sm font-semibold text-slate-900">
              {employee.department || 'General'}
            </div>
          </div>

          <div className="p-3 rounded-md border border-slate-200 bg-slate-50/70">
            <div className="text-[11px] font-medium text-slate-500">Initial Monthly Salary (BDT)</div>
            <div className="mt-1 text-sm font-semibold font-mono text-slate-700">
              {formatBdt(employee.initial_salary)}
            </div>
          </div>

          <div className="p-3 rounded-md border border-blue-200 bg-blue-50/60">
            <div className="text-[11px] font-medium text-blue-700">Current Monthly Salary (BDT)</div>
            <div className="mt-1 text-sm font-bold font-mono text-blue-950">
              {formatBdt(employee.current_salary)}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 border-b border-slate-200 bg-slate-50/60">
          <div className="flex items-center gap-1">
            {[
              { id: 'timeline', label: 'Employment Timeline', count: payload.timeline.length, icon: History },
              { id: 'promotions', label: 'Promotion History', count: promotions.length, icon: Award },
              { id: 'increments', label: 'Salary Increment History', count: increments.length, icon: TrendingUp },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={`inline-flex items-center gap-1.5 px-3 py-3 text-xs font-semibold border-b-2 transition-colors ${
                    isActive
                      ? 'border-blue-700 text-blue-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  <span className="ml-1 px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700 font-mono text-[10px]">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {activeTab === 'timeline' && (
            <div className="flex items-center gap-2 py-2">
              <select
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value)}
                className="px-2.5 py-1 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Event Types</option>
                <option value="appointment">Initial Appointment</option>
                <option value="promotion">Promotions</option>
                <option value="salary_increment">Salary Increments</option>
                <option value="designation_change">Designation Changes</option>
                <option value="department_transfer">Department Transfers</option>
                <option value="other">Other Changes</option>
              </select>
              <button
                type="button"
                onClick={() => setSortOrder((prev) => (prev === 'latest' ? 'chronological' : 'latest'))}
                className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md bg-white text-slate-700 hover:bg-slate-50"
              >
                {sortOrder === 'latest' ? 'Order: Latest First' : 'Order: Oldest First'}
              </button>
            </div>
          )}
        </div>

        <div className="p-5">
          {activeTab === 'timeline' && (
            <div className="space-y-4">
              {filteredTimeline.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  No service events match the selected filter.
                </div>
              ) : (
                <div className="relative pl-6 space-y-4 before:content-[''] before:absolute before:left-[9px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                  {filteredTimeline.map((ev) => {
                    const meta = EVENT_TYPE_META[ev.event_type] || EVENT_TYPE_META.other;
                    const salaryDiff =
                      ev.previous_salary !== null && ev.new_salary !== null
                        ? Number(ev.new_salary) - Number(ev.previous_salary)
                        : null;

                    return (
                      <div
                        key={ev.id}
                        className="relative bg-slate-50/60 border border-slate-200 rounded-lg p-4 hover:border-slate-300 transition-colors"
                      >
                        <span
                          className={`absolute -left-[22px] top-4 w-3.5 h-3.5 rounded-full border-2 ${meta.dotClass}`}
                        />

                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-800">
                              {ev.effective_date}
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                                ev.record_source === 'manual'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              {ev.record_source === 'manual' ? 'Manual Historical Entry' : 'System Generated'}
                            </span>
                          </div>

                          <div className="text-[11px] text-slate-500 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            <span>
                              {ev.approval_status === 'recorded' ? 'Recorded' : 'Approved'}
                              {ev.approved_by_name || ev.created_by_name
                                ? ` by ${ev.approved_by_name || ev.created_by_name}`
                                : ''}
                            </span>
                          </div>
                        </div>

                        <div className="mt-2.5 space-y-1.5">
                          {(ev.previous_designation || ev.new_designation) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-slate-500 font-medium">Designation:</span>
                              {ev.previous_designation && (
                                <>
                                  <span className="text-slate-600">{ev.previous_designation}</span>
                                  <ArrowRight className="w-3 h-3 text-slate-400" />
                                </>
                              )}
                              <span className="font-semibold text-slate-900">
                                {ev.new_designation || ev.previous_designation}
                              </span>
                            </div>
                          )}

                          {(ev.previous_department || ev.new_department) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-slate-500 font-medium">Department:</span>
                              {ev.previous_department &&
                              ev.new_department &&
                              ev.previous_department !== ev.new_department ? (
                                <>
                                  <span className="text-slate-600">{ev.previous_department}</span>
                                  <ArrowRight className="w-3 h-3 text-slate-400" />
                                  <span className="font-semibold text-slate-900">{ev.new_department}</span>
                                </>
                              ) : (
                                <span className="text-slate-800">
                                  {ev.new_department || ev.previous_department}
                                </span>
                              )}
                            </div>
                          )}

                          {(ev.previous_salary !== null || ev.new_salary !== null) && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-slate-500 font-medium">Monthly Salary:</span>
                              {ev.previous_salary !== null ? (
                                <>
                                  <span className="font-mono text-slate-600">{formatBdt(ev.previous_salary)}</span>
                                  <ArrowRight className="w-3 h-3 text-slate-400" />
                                </>
                              ) : null}
                              <span className="font-mono font-bold text-slate-900">
                                {formatBdt(ev.new_salary ?? ev.previous_salary)}
                              </span>
                              {salaryDiff !== null && salaryDiff !== 0 && (
                                <span
                                  className={`font-mono text-[11px] font-semibold ${
                                    salaryDiff > 0 ? 'text-emerald-700' : 'text-red-600'
                                  }`}
                                >
                                  ({salaryDiff > 0 ? '+' : ''}
                                  {formatBdt(salaryDiff)})
                                </span>
                              )}
                            </div>
                          )}

                          <p className="text-xs text-slate-700 pt-0.5">
                            <span className="font-medium text-slate-800">Reason: </span>
                            {ev.reason || '—'}
                          </p>
                          {ev.comments && (
                            <p className="text-xs text-slate-500">{ev.comments}</p>
                          )}
                          {ev.supporting_document && (
                            <div className="pt-1 flex items-center gap-1.5 text-xs text-blue-700">
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                              {/^(https?:\/\/|\/api\/storage\/)/i.test(ev.supporting_document) ? (
                                <a
                                  href={ev.supporting_document}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="underline hover:text-blue-800"
                                >
                                  View Supporting Document
                                </a>
                              ) : (
                                <span>Document Ref: {ev.supporting_document}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'promotions' && (
            <DataTable
              columns={promotionColumns}
              data={promotions}
              keyExtractor={(r) => r.id}
              emptyTitle="No promotion records found"
              emptyDescription="No promotion records found for this employee."
            />
          )}

          {activeTab === 'increments' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                <UserCheck className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span>
                  Only approved salary increments are recorded in the Employee Service Book. Pending or rejected proposals are excluded.
                </span>
              </div>
              <DataTable
                columns={incrementColumns}
                data={increments}
                keyExtractor={(r) => r.id}
                emptyTitle="No approved increments yet"
                emptyDescription="No approved salary increments recorded yet."
              />
            </div>
          )}
        </div>
      </div>

      {/* Record Promotion Modal */}
      <Modal
        open={promoOpen}
        onClose={() => setPromoOpen(false)}
        title="Record Employee Promotion"
        description={`Permanent promotion record for ${employee.full_name} (${employee.employee_code})`}
        maxWidth="lg"
      >
        <form onSubmit={handleCreatePromotion} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Employee Name</label>
              <input
                type="text"
                readOnly
                value={employee.full_name}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-slate-50 text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Promotion Effective Date *</label>
              <input
                type="date"
                required
                value={promoForm.effectiveDate}
                onChange={(e) => setPromoForm({ ...promoForm, effectiveDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Previous Designation</label>
              <input
                type="text"
                value={promoForm.previousDesignation}
                onChange={(e) => setPromoForm({ ...promoForm, previousDesignation: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Designation *</label>
              <input
                type="text"
                required
                placeholder="e.g. Senior Teacher / Head of Department"
                value={promoForm.newDesignation}
                onChange={(e) => setPromoForm({ ...promoForm, newDesignation: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Previous Department</label>
              <input
                type="text"
                placeholder="Optional"
                value={promoForm.previousDepartment}
                onChange={(e) => setPromoForm({ ...promoForm, previousDepartment: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Department</label>
              <input
                type="text"
                placeholder="Optional (leave same if unchanged)"
                value={promoForm.newDepartment}
                onChange={(e) => setPromoForm({ ...promoForm, newDepartment: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Promotion Reason *</label>
            <input
              type="text"
              required
              placeholder="e.g. Outstanding academic leadership and 3 years of service"
              value={promoForm.reason}
              onChange={(e) => setPromoForm({ ...promoForm, reason: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Additional Comments</label>
            <textarea
              rows={2}
              placeholder="Optional remarks or committee decision note..."
              value={promoForm.comments}
              onChange={(e) => setPromoForm({ ...promoForm, comments: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Supporting Document (Optional)</label>
            <input
              type="text"
              placeholder="Office order number, reference ID, or document URL"
              value={promoForm.supportingDocument}
              onChange={(e) => setPromoForm({ ...promoForm, supportingDocument: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPromoOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={promoSaving}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60"
            >
              {promoSaving ? 'Saving Promotion...' : 'Save Promotion'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Manual Historical Entry Modal */}
      <Modal
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title="Add Manual Historical Service Entry"
        description={`Append a historical service event for ${employee.full_name}. Recorded in audit log.`}
        maxWidth="lg"
      >
        <form onSubmit={handleCreateManualEntry} className="space-y-4">
          <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Manual entries are marked as <strong>Manual Historical Entry</strong>, cannot overwrite existing system records, and are permanently logged in the audit trail.
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Type *</label>
              <select
                value={manualForm.eventType}
                onChange={(e) => setManualForm({ ...manualForm, eventType: e.target.value as ServiceEventType })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="appointment">Initial Appointment</option>
                <option value="promotion">Promotion</option>
                <option value="salary_increment">Salary Increment (Historical)</option>
                <option value="designation_change">Designation Change</option>
                <option value="department_transfer">Department Transfer</option>
                <option value="other">Other Employment Event</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Effective Date *</label>
              <input
                type="date"
                required
                value={manualForm.effectiveDate}
                onChange={(e) => setManualForm({ ...manualForm, effectiveDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Previous Designation</label>
              <input
                type="text"
                placeholder="Optional"
                value={manualForm.previousDesignation}
                onChange={(e) => setManualForm({ ...manualForm, previousDesignation: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Designation</label>
              <input
                type="text"
                placeholder="Optional"
                value={manualForm.newDesignation}
                onChange={(e) => setManualForm({ ...manualForm, newDesignation: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Previous Department</label>
              <input
                type="text"
                placeholder="Optional"
                value={manualForm.previousDepartment}
                onChange={(e) => setManualForm({ ...manualForm, previousDepartment: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Department</label>
              <input
                type="text"
                placeholder="Optional"
                value={manualForm.newDepartment}
                onChange={(e) => setManualForm({ ...manualForm, newDepartment: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Previous Monthly Salary (BDT)</label>
              <input
                type="number"
                min="0"
                step="any"
                placeholder="Optional"
                value={manualForm.previousSalary}
                onChange={(e) => setManualForm({ ...manualForm, previousSalary: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Monthly Salary (BDT)</label>
              <input
                type="number"
                min="0"
                step="any"
                placeholder="Optional"
                value={manualForm.newSalary}
                onChange={(e) => setManualForm({ ...manualForm, newSalary: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Reason / Event Description *</label>
            <input
              type="text"
              required
              placeholder="e.g. Historical annual increment recorded from legacy register"
              value={manualForm.reason}
              onChange={(e) => setManualForm({ ...manualForm, reason: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Additional Comments</label>
            <textarea
              rows={2}
              placeholder="Optional historical notes..."
              value={manualForm.comments}
              onChange={(e) => setManualForm({ ...manualForm, comments: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Supporting Document (Optional)</label>
            <input
              type="text"
              placeholder="Reference number, archive file code, or URL"
              value={manualForm.supportingDocument}
              onChange={(e) => setManualForm({ ...manualForm, supportingDocument: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={manualSaving}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60"
            >
              {manualSaving ? 'Saving Entry...' : 'Save Historical Entry'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
