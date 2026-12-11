'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Calendar,
  Download,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Settings,
  Shield,
  Trash2,
} from 'lucide-react';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import { PrintReportModal } from '../ui/PrintReportModal';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToExcelXls } from '../../lib/excel';
import type {
  ActivityLogRecord,
  AuditLogRecord,
  ClassRecord,
  FieldPermissions,
  GradingRule,
  NoticeRecord,
  OrganizationRecord,
} from '../../types/index';

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getDatePresetRange(preset: 'today' | 'yesterday' | 'week' | 'month'): {
  specificDate: string;
  dateFrom: string;
  dateTo: string;
} {
  const now = new Date();
  const today = toIsoDate(now);
  if (preset === 'today') {
    return { specificDate: today, dateFrom: '', dateTo: '' };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return { specificDate: toIsoDate(y), dateFrom: '', dateTo: '' };
  }
  if (preset === 'week') {
    const start = new Date(now);
    const day = start.getDay();
    const diff = day === 0 ? 6 : day - 1;
    start.setDate(start.getDate() - diff);
    return { specificDate: '', dateFrom: toIsoDate(start), dateTo: today };
  }
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { specificDate: '', dateFrom: toIsoDate(monthStart), dateTo: today };
}

interface GovernanceModuleProps {
  initialTab?: 'notices' | 'logs' | 'settings';
  noticesOnly?: boolean;
}

export function GovernanceModule({ initialTab = 'notices', noticesOnly = false }: GovernanceModuleProps) {
  const { user, addToast } = useAuth();
  const { t } = useUiConfig();
  const role = user?.primaryRole || 'student';
  const canPublishNotice = ['org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher'].includes(role);
  const canDeleteNotice = ['org_owner', 'org_admin', 'academic_admin'].includes(role);
  const canViewLogs = ['org_owner', 'org_admin', 'academic_admin'].includes(role);
  const canManageSettings = ['org_owner', 'org_admin'].includes(role);

  const [tab, setTab] = useState<'notices' | 'logs' | 'settings'>(
    initialTab === 'logs' && (!canViewLogs || noticesOnly) ? 'notices' : initialTab
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Notices
  const [notices, setNotices] = useState<NoticeRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [noticeModalOpen, setNoticeModalOpen] = useState(false);
  const [noticeForm, setNoticeForm] = useState({
    title: '',
    content: '',
    noticeType: 'general',
    targetAudience: 'all',
    targetClassId: '',
  });

  // Logs
  const [logMode, setLogMode] = useState<'audit' | 'activity'>('audit');
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [logSearch, setLogSearch] = useState('');
  const [logModuleFilter, setLogModuleFilter] = useState('all');
  const [logActionFilter, setLogActionFilter] = useState('all');
  const [logSpecificDate, setLogSpecificDate] = useState('');
  const [logDateFrom, setLogDateFrom] = useState('');
  const [logDateTo, setLogDateTo] = useState('');
  const [logPreset, setLogPreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'specific' | 'custom'>('all');
  const [printLogsOpen, setPrintLogsOpen] = useState(false);

  // Settings & Privacy
  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
    institutionType: 'school',
    website: '',
    timezone: 'Asia/Dhaka',
    currency: 'BDT',
    dateFormat: 'YYYY-MM-DD',
    passingPercentage: '33',
    enableMeritRank: true,
  });
  const [fieldPermissions, setFieldPermissions] = useState<FieldPermissions>({
    teacherViewGuardianPhone: true,
    teacherViewStudentAddress: false,
    accountantViewGuardianPhone: true,
    accountantViewStudentAddress: false,
    accountantViewServiceBook: false,
  });
  const [gradingScale, setGradingScale] = useState<GradingRule[]>([]);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    try {
      const requests: [Promise<{ notices: NoticeRecord[] }>, Promise<{ classes: ClassRecord[] }> | null] = [
        apiFetch<{ notices: NoticeRecord[] }>('/api/org/notices'),
        canPublishNotice ? apiFetch<{ classes: ClassRecord[] }>('/api/org/classes') : null,
      ];
      const [noticesRes, clsRes] = await Promise.all([requests[0], requests[1]]);
      setNotices(noticesRes.notices);
      if (clsRes) setClasses(clsRes.classes);
    } catch (err) {
      addToast('error', 'Failed to load notices', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, canPublishNotice]);

  const loadLogs = useCallback(async () => {
    if (!canViewLogs) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (logSearch.trim()) qs.set('search', logSearch.trim());
      if (logModuleFilter !== 'all') qs.set('module', logModuleFilter);
      if (logActionFilter !== 'all') qs.set('actionType', logActionFilter);
      if (logSpecificDate) qs.set('specificDate', logSpecificDate);
      if (!logSpecificDate && logDateFrom) qs.set('dateFrom', logDateFrom);
      if (!logSpecificDate && logDateTo) qs.set('dateTo', logDateTo);
      const data = await apiFetch<{
        organization?: OrganizationRecord;
        auditLogs: AuditLogRecord[];
        activityLogs: ActivityLogRecord[];
      }>(`/api/org/logs?${qs.toString()}`);
      if (data.organization) setOrganization(data.organization);
      setAuditLogs(data.auditLogs);
      setActivityLogs(data.activityLogs);
    } catch (err) {
      addToast('error', 'Failed to load audit logs', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, canViewLogs, logSearch, logModuleFilter, logActionFilter, logSpecificDate, logDateFrom, logDateTo]);

  const loadSettings = useCallback(async () => {
    if (!canManageSettings) return;
    setLoading(true);
    try {
      const data = await apiFetch<{
        organization: OrganizationRecord;
        settings: {
          gradingScale: GradingRule[];
          passingPercentage: number;
          enableMeritRank: boolean;
          fieldPermissions: FieldPermissions;
        };
      }>('/api/org/settings');
      setOrganization(data.organization);
      setSettingsForm({
        name: data.organization.name || '',
        email: data.organization.email || '',
        phone: data.organization.phone || '',
        address: data.organization.address || '',
        institutionType: data.organization.institution_type || 'school',
        website: data.organization.website || '',
        timezone: data.organization.timezone || 'Asia/Dhaka',
        currency: data.organization.currency || 'BDT',
        dateFormat: data.organization.date_format || 'YYYY-MM-DD',
        passingPercentage: String(data.settings.passingPercentage ?? 33),
        enableMeritRank: data.settings.enableMeritRank,
      });
      setFieldPermissions(data.settings.fieldPermissions);
      setGradingScale(data.settings.gradingScale);
    } catch (err) {
      addToast('error', 'Failed to load settings', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, canManageSettings]);

  useEffect(() => {
    if (tab === 'notices') loadNotices();
    else if (tab === 'logs') loadLogs();
    else if (tab === 'settings') loadSettings();
  }, [tab, loadNotices, loadLogs, loadSettings]);

  const handlePublishNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/notices', {
        method: 'POST',
        body: JSON.stringify({
          ...noticeForm,
          targetClassId: noticeForm.targetAudience === 'class' && noticeForm.targetClassId ? Number(noticeForm.targetClassId) : null,
        }),
      });
      addToast('success', 'Notice published');
      setNoticeModalOpen(false);
      setNoticeForm({ title: '', content: '', noticeType: 'general', targetAudience: 'all', targetClassId: '' });
      await loadNotices();
    } catch (err) {
      addToast('error', 'Failed to publish notice', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNotice = async (id: number) => {
    try {
      await apiFetch(`/api/org/notices/${id}`, { method: 'DELETE' });
      addToast('success', 'Notice deleted');
      await loadNotices();
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          ...settingsForm,
          passingPercentage: Number(settingsForm.passingPercentage || 33),
          gradingScale,
          fieldPermissions,
        }),
      });
      addToast('success', 'Institution settings and privacy rules saved');
      await loadSettings();
    } catch (err) {
      addToast('error', 'Failed to save settings', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const applyLogPreset = (preset: 'today' | 'yesterday' | 'week' | 'month') => {
    const range = getDatePresetRange(preset);
    setLogPreset(preset);
    setLogSpecificDate(range.specificDate);
    setLogDateFrom(range.dateFrom);
    setLogDateTo(range.dateTo);
  };

  const resetLogFilters = () => {
    setLogPreset('all');
    setLogSpecificDate('');
    setLogDateFrom('');
    setLogDateTo('');
    setLogModuleFilter('all');
    setLogActionFilter('all');
    setLogSearch('');
  };

  const logDateRangeLabel = logSpecificDate
    ? `Date: ${logSpecificDate}`
    : logDateFrom || logDateTo
      ? `Range: ${logDateFrom || 'Start'} to ${logDateTo || 'Today'}`
      : 'All Available Dates';

  const handleExportLogsExcel = () => {
    const orgLabel = organization?.name || user?.organizationName || 'Institution';
    if (logMode === 'audit') {
      exportToExcelXls({
        filename: `audit-logs-${toIsoDate(new Date())}.xls`,
        sheetName: 'Audit Logs',
        title: `${orgLabel} — Audit Log Report`,
        subtitle: `Filter: ${logDateRangeLabel} | Generated: ${new Date().toLocaleString()}`,
        columns: [
          'Activity ID',
          'Date & Time',
          'User Name',
          'User Role',
          'IP Address',
          'Module',
          'Action Type',
          'Target Entity',
          'Changed Field',
          'Previous Value',
          'New Value',
          'Reason / Note',
        ],
        rows: auditLogs.map((r) => [
          `AUD-${r.id}`,
          r.created_at.slice(0, 19).replace('T', ' '),
          r.actor_name,
          r.actor_role.replace(/_/g, ' '),
          r.ip_address || '—',
          r.module,
          r.action_type,
          `${r.entity_type} #${r.entity_id}${r.entity_label ? ` (${r.entity_label})` : ''}`,
          r.field_name || '—',
          r.previous_value || '—',
          r.new_value || '—',
          r.reason || '',
        ]),
      });
    } else {
      exportToExcelXls({
        filename: `activity-logs-${toIsoDate(new Date())}.xls`,
        sheetName: 'Activity Feed',
        title: `${orgLabel} — Activity Log Report`,
        subtitle: `Filter: ${logDateRangeLabel} | Generated: ${new Date().toLocaleString()}`,
        columns: ['Activity ID', 'Date & Time', 'User Name', 'User Role', 'Module', 'Action', 'Details'],
        rows: activityLogs.map((r) => [
          `ACT-${r.id}`,
          r.created_at.slice(0, 19).replace('T', ' '),
          r.actor_name,
          r.actor_role.replace(/_/g, ' '),
          r.module,
          r.action,
          r.details || '',
        ]),
      });
    }
    addToast('success', 'Excel Export Ready', 'Filtered audit report downloaded.');
  };

  const auditColumns: ColumnDef<AuditLogRecord>[] = [
    {
      key: 'id',
      header: 'Activity ID',
      render: (r) => <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">AUD-{r.id}</span>,
    },
    {
      key: 'time',
      header: 'Date & Time',
      render: (r) => <span className="font-mono text-xs tabular-nums text-slate-600">{r.created_at.slice(0, 19).replace('T', ' ')}</span>,
    },
    {
      key: 'actor',
      header: 'User & IP',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-slate-900">{r.actor_name}</p>
          <p className="text-xs text-slate-500 capitalize">
            {r.actor_role.replace(/_/g, ' ')}
            {r.ip_address ? <span className="font-mono text-slate-400"> · {r.ip_address}</span> : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Module · Action',
      render: (r) => (
        <div>
          <p className="text-xs font-semibold text-slate-900">
            {r.module} · {r.action_type}
          </p>
          <p className="text-xs text-slate-500">
            {r.entity_type} #{r.entity_id} {r.entity_label ? `(${r.entity_label})` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'diff',
      header: 'Field Change (Previous → New)',
      render: (r) => (
        <div className="text-xs">
          <p className="font-mono text-slate-700">{r.field_name || '—'}</p>
          <p className="text-slate-500">
            <span className="line-through text-red-600">{r.previous_value || '—'}</span>
            {' → '}
            <span className="text-emerald-700 font-medium">{r.new_value || '—'}</span>
          </p>
          {r.reason && <p className="text-slate-400 mt-0.5">Reason: {r.reason}</p>}
        </div>
      ),
    },
  ];

  const activityColumns: ColumnDef<ActivityLogRecord>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (r) => <span className="font-mono text-xs tabular-nums text-slate-600">{r.created_at.slice(0, 19).replace('T', ' ')}</span>,
    },
    {
      key: 'actor',
      header: 'User',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-slate-900">{r.actor_name}</p>
          <p className="text-xs text-slate-500 capitalize">{r.actor_role.replace(/_/g, ' ')}</p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Activity',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-slate-900">{r.action}</p>
          <p className="text-xs text-slate-500">{r.module}</p>
        </div>
      ),
    },
    {
      key: 'details',
      header: 'Details',
      render: (r) => <span className="text-xs text-slate-600">{r.details || '—'}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            {noticesOnly ? t('nav.noticesOnly') : t('governance.title')}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {noticesOnly
              ? 'Announcements and academic updates published by your institution.'
              : 'Targeted notice board, tamper-evident audit trails, and institution configuration.'}
          </p>
        </div>
        {tab === 'notices' && canPublishNotice && (
          <button
            type="button"
            onClick={() => setNoticeModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Publish Notice</span>
          </button>
        )}
      </div>

      {!noticesOnly && (
        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setTab('notices')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors ${
              tab === 'notices' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>{t('governance.tabNotices')}</span>
          </button>
          {canViewLogs && (
            <button
              type="button"
              onClick={() => setTab('logs')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'logs' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>{t('governance.tabAudit')}</span>
            </button>
          )}
          {canManageSettings && (
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors ${
                tab === 'settings' ? 'border-blue-700 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>{t('governance.tabSettings')}</span>
            </button>
          )}
        </div>
      )}

      {tab === 'notices' && (
        <div className="space-y-4">
          {loading ? (
            <div className="space-y-3">
              <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
              <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : notices.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
              <Bell className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-900 mt-3">No notices published</p>
              <p className="text-xs text-slate-500 mt-1">Announcements targeted to your role will appear here.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {notices.map((n) => (
                <div key={n.id} className="bg-white border border-slate-200 rounded-lg p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold uppercase text-blue-700">{n.notice_type}</span>
                        <span>·</span>
                        <span className="capitalize">
                          Audience: {n.target_audience}
                          {n.class_name ? ` (${n.class_name})` : ''}
                        </span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{n.created_at.slice(0, 10)}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 mt-1">{n.title}</h3>
                      <p className="text-sm text-slate-700 mt-2 whitespace-pre-line">{n.content}</p>
                      {n.author_name && (
                        <p className="text-xs text-slate-400 mt-3">Published by {n.author_name}</p>
                      )}
                    </div>
                    {canDeleteNotice && (
                      <button
                        type="button"
                        onClick={() => handleDeleteNotice(n.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        title="Delete notice"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'logs' && canViewLogs && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setLogMode('audit')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                  logMode === 'audit'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Append-Only Audit Trail
              </button>
              <button
                type="button"
                onClick={() => setLogMode('activity')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                  logMode === 'activity'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Activity Feed
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500 mr-2">
                <Lock className="w-3.5 h-3.5 text-emerald-700" />
                <span>Append-only audit trail</span>
              </div>
              <button
                type="button"
                onClick={handleExportLogsExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintLogsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>View &amp; Print PDF</span>
              </button>
            </div>
          </div>

          {/* Date-Based Filtering Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-blue-700" />
                <span>Date &amp; Range Filter</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'yesterday', label: 'Yesterday' },
                    { id: 'week', label: 'This Week' },
                    { id: 'month', label: 'This Month' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyLogPreset(preset.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap transition-colors ${
                      logPreset === preset.id
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={resetLogFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Specific Date</label>
                <input
                  type="date"
                  value={logSpecificDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLogSpecificDate(val);
                    setLogDateFrom('');
                    setLogDateTo('');
                    setLogPreset(val ? 'specific' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={logDateFrom}
                  onChange={(e) => {
                    setLogSpecificDate('');
                    setLogDateFrom(e.target.value);
                    setLogPreset(e.target.value || logDateTo ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={logDateTo}
                  onChange={(e) => {
                    setLogSpecificDate('');
                    setLogDateTo(e.target.value);
                    setLogPreset(logDateFrom || e.target.value ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
            </div>
          </div>

          {logMode === 'audit' ? (
            <DataTable
              data={auditLogs}
              columns={auditColumns}
              keyExtractor={(r) => r.id}
              loading={loading}
              searchValue={logSearch}
              onSearchChange={setLogSearch}
              searchPlaceholder="Search student ID, entity, field, IP address, or user..."
              filters={
                <>
                  <select
                    value={logModuleFilter ?? 'all'}
                    onChange={(e) => setLogModuleFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Modules</option>
                    <option value="Academic">Academic</option>
                    <option value="Student">Student</option>
                    <option value="Examination">Examination</option>
                    <option value="Result">Result</option>
                    <option value="Promotion">Promotion</option>
                    <option value="Fee">Fee</option>
                    <option value="Payment">Payment</option>
                    <option value="Finance">Finance</option>
                    <option value="Income">Income</option>
                    <option value="Expense">Expense</option>
                    <option value="Users">Users</option>
                    <option value="Settings">Settings</option>
                    <option value="Branding">Branding</option>
                    <option value="Security">Security</option>
                  </select>
                  <select
                    value={logActionFilter ?? 'all'}
                    onChange={(e) => setLogActionFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Actions</option>
                    <option value="CREATE">CREATE</option>
                    <option value="UPDATE">UPDATE</option>
                    <option value="DELETE">DELETE</option>
                    <option value="STATUS_CHANGE">STATUS CHANGE</option>
                    <option value="PUBLISH">PUBLISH</option>
                    <option value="REVISE">REVISE</option>
                    <option value="REVERSE">REVERSE</option>
                    <option value="PAYMENT">PAYMENT</option>
                  </select>
                </>
              }
              emptyTitle="No matching audit events"
              emptyDescription="Changes to names, mobile numbers, fees, payments, income/expenses, marks, and profiles are recorded here."
            />
          ) : (
            <DataTable
              data={activityLogs}
              columns={activityColumns}
              keyExtractor={(r) => r.id}
              loading={loading}
              searchValue={logSearch}
              onSearchChange={setLogSearch}
              searchPlaceholder="Search user, action, or details..."
              emptyTitle="No activity recorded for this filter"
            />
          )}
        </div>
      )}

      {tab === 'settings' && canManageSettings && (
        <form onSubmit={handleSaveSettings} className="space-y-6 max-w-4xl">
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Institution Profile & Localization</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Institution Name</label>
                <input
                  type="text"
                  required
                  value={settingsForm.name}
                  onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Institution Type</label>
                <select
                  value={settingsForm.institutionType || 'school'}
                  onChange={(e) => setSettingsForm({ ...settingsForm, institutionType: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="school">School</option>
                  <option value="college">College</option>
                  <option value="madrasa">Madrasa</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Official Email</label>
                <input
                  type="email"
                  required
                  value={settingsForm.email}
                  onChange={(e) => setSettingsForm({ ...settingsForm, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Official Mobile / Phone</label>
                <input
                  type="text"
                  value={settingsForm.phone}
                  onChange={(e) => setSettingsForm({ ...settingsForm, phone: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={settingsForm.address}
                  onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                <input
                  type="text"
                  value={settingsForm.currency}
                  onChange={(e) => setSettingsForm({ ...settingsForm, currency: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Timezone</label>
                <input
                  type="text"
                  value={settingsForm.timezone}
                  onChange={(e) => setSettingsForm({ ...settingsForm, timezone: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>
            {organization && (
              <p className="text-xs text-slate-500">
                Institution Code: <span className="font-mono font-semibold text-slate-800">{organization.code}</span>
              </p>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-blue-700" />
              <h2 className="text-base font-semibold text-slate-900">Field-Level Student Privacy Controls</h2>
            </div>
            <p className="text-xs text-slate-500">
              Control which sensitive student fields Teachers and Accountants can view across directories and rosters.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="flex items-center gap-2 p-3 border border-slate-200 rounded-md">
                <input
                  type="checkbox"
                  checked={fieldPermissions.teacherViewGuardianPhone}
                  onChange={(e) =>
                    setFieldPermissions({ ...fieldPermissions, teacherViewGuardianPhone: e.target.checked })
                  }
                />
                <span>Teachers can view Guardian Phone</span>
              </label>
              <label className="flex items-center gap-2 p-3 border border-slate-200 rounded-md">
                <input
                  type="checkbox"
                  checked={fieldPermissions.teacherViewStudentAddress}
                  onChange={(e) =>
                    setFieldPermissions({ ...fieldPermissions, teacherViewStudentAddress: e.target.checked })
                  }
                />
                <span>Teachers can view Student Present Address</span>
              </label>
              <label className="flex items-center gap-2 p-3 border border-slate-200 rounded-md">
                <input
                  type="checkbox"
                  checked={fieldPermissions.accountantViewGuardianPhone}
                  onChange={(e) =>
                    setFieldPermissions({ ...fieldPermissions, accountantViewGuardianPhone: e.target.checked })
                  }
                />
                <span>Accountants can view Guardian Phone</span>
              </label>
              <label className="flex items-center gap-2 p-3 border border-slate-200 rounded-md">
                <input
                  type="checkbox"
                  checked={fieldPermissions.accountantViewStudentAddress}
                  onChange={(e) =>
                    setFieldPermissions({ ...fieldPermissions, accountantViewStudentAddress: e.target.checked })
                  }
                />
                <span>Accountants can view Student Present Address</span>
              </label>
              <label className="flex items-center gap-2 p-3 border border-slate-200 rounded-md sm:col-span-2 bg-slate-50/70">
                <input
                  type="checkbox"
                  checked={Boolean(fieldPermissions.accountantViewServiceBook)}
                  onChange={(e) =>
                    setFieldPermissions({ ...fieldPermissions, accountantViewServiceBook: e.target.checked })
                  }
                />
                <span>Accountants can view Employee Service Book &amp; Career History (Read-Only)</span>
              </label>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Bangladesh 5.0 GPA Grading & Result Rules</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Default Passing Percentage (%)</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={settingsForm.passingPercentage}
                  onChange={(e) => setSettingsForm({ ...settingsForm, passingPercentage: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 pt-5">
                <input
                  type="checkbox"
                  checked={settingsForm.enableMeritRank}
                  onChange={(e) => setSettingsForm({ ...settingsForm, enableMeritRank: e.target.checked })}
                />
                <span>Enable automatic class merit position ranking</span>
              </label>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="px-3 py-2">Grade</th>
                    <th className="px-3 py-2">Min %</th>
                    <th className="px-3 py-2">Max %</th>
                    <th className="px-3 py-2">GPA (5.0 Scale)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gradingScale.map((rule, idx) => (
                    <tr key={rule.grade}>
                      <td className="px-3 py-2 font-semibold text-slate-900">{rule.grade}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{rule.minPercent}%</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{rule.maxPercent}%</td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="5"
                          value={rule.gpa}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setGradingScale((prev) => prev.map((r, i) => (i === idx ? { ...r, gpa: val } : r)));
                          }}
                          className="w-20 px-2 py-1 font-mono border border-slate-300 rounded"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Institution Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Publish Notice Modal */}
      <Modal open={noticeModalOpen} onClose={() => setNoticeModalOpen(false)} title="Publish Institution Notice" maxWidth="md">
        <form onSubmit={handlePublishNotice} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notice Title</label>
            <input
              type="text"
              required
              value={noticeForm.title}
              onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })}
              placeholder="e.g. Half-Yearly Examination Schedule 2026"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Notice Type</label>
              <select
                value={noticeForm.noticeType || 'general'}
                onChange={(e) => setNoticeForm({ ...noticeForm, noticeType: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="general">General</option>
                <option value="academic">Academic</option>
                <option value="exam">Examination</option>
                <option value="fee">Fee / Accounts</option>
                <option value="holiday">Holiday</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Audience</label>
              <select
                value={noticeForm.targetAudience || 'all'}
                onChange={(e) => setNoticeForm({ ...noticeForm, targetAudience: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All Institution Users</option>
                <option value="teachers">Teachers Only</option>
                <option value="students">Students Only</option>
                <option value="guardians">Guardians Only</option>
                <option value="class">Specific Class</option>
              </select>
            </div>
          </div>
          {noticeForm.targetAudience === 'class' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Select Class</label>
              <select
                required
                value={noticeForm.targetClassId ?? ''}
                onChange={(e) => setNoticeForm({ ...noticeForm, targetClassId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Choose class...</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Announcement Content</label>
            <textarea
              required
              rows={4}
              value={noticeForm.content}
              onChange={(e) => setNoticeForm({ ...noticeForm, content: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setNoticeModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              {t('common.cancelButton')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Publish Notice
            </button>
          </div>
        </form>
      </Modal>

      <PrintReportModal
        isOpen={printLogsOpen}
        onClose={() => setPrintLogsOpen(false)}
        title={logMode === 'audit' ? 'Audit Log Report' : 'Institution Activity Log Report'}
        subtitle={`Module: ${logModuleFilter === 'all' ? 'All Modules' : logModuleFilter} · Action: ${logActionFilter === 'all' ? 'All Actions' : logActionFilter}`}
        institutionName={organization?.name || user?.organizationName || 'Institution'}
        institutionCode={organization?.code}
        institutionLogoUrl={organization?.logo_url}
        institutionAddress={organization?.address}
        institutionPhone={organization?.phone}
        dateRangeLabel={logDateRangeLabel}
        generatedBy={user?.fullName}
        columns={
          logMode === 'audit'
            ? [
                { key: 'id', label: 'Activity ID', mono: true },
                { key: 'timestamp', label: 'Date & Time', mono: true },
                { key: 'actor', label: 'User & IP' },
                { key: 'moduleAction', label: 'Module · Action' },
                { key: 'field', label: 'Changed Field', mono: true },
                { key: 'change', label: 'Previous → New' },
              ]
            : [
                { key: 'id', label: 'ID', mono: true },
                { key: 'timestamp', label: 'Date & Time', mono: true },
                { key: 'actor', label: 'User' },
                { key: 'module', label: 'Module' },
                { key: 'action', label: 'Activity' },
                { key: 'details', label: 'Details' },
              ]
        }
        rows={
          logMode === 'audit'
            ? auditLogs.map((r) => ({
                id: `AUD-${r.id}`,
                timestamp: r.created_at.slice(0, 19).replace('T', ' '),
                actor: `${r.actor_name} (${r.actor_role.replace(/_/g, ' ')})${r.ip_address ? ` · ${r.ip_address}` : ''}`,
                moduleAction: `${r.module} · ${r.action_type} (${r.entity_type} #${r.entity_id})`,
                field: r.field_name || '—',
                change: `${r.previous_value || '—'} → ${r.new_value || '—'}${r.reason ? ` (${r.reason})` : ''}`,
              }))
            : activityLogs.map((r) => ({
                id: `ACT-${r.id}`,
                timestamp: r.created_at.slice(0, 19).replace('T', ' '),
                actor: `${r.actor_name} (${r.actor_role.replace(/_/g, ' ')})`,
                module: r.module,
                action: r.action,
                details: r.details || '—',
              }))
        }
        footerNote="Append-only institutional audit trail — system generated"
      />
    </div>
  );
}
