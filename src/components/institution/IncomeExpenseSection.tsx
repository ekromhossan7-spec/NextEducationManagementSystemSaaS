'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Download,
  Edit3,
  FileText,
  FolderKanban,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import { PrintReportModal } from '../ui/PrintReportModal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToExcelXls } from '../../lib/excel';
import type {
  FinancialDashboardPayload,
  FinancialEntryRecord,
  FinancialHeadRecord,
  OrganizationRecord,
} from '../../types/index';

function formatBDT(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  return `৳${num.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getPresetRange(preset: 'today' | 'yesterday' | 'week' | 'month'): {
  specificDate: string;
  dateFrom: string;
  dateTo: string;
} {
  const now = new Date();
  const today = toIsoDate(now);
  if (preset === 'today') return { specificDate: today, dateFrom: '', dateTo: '' };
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

interface ReportResponse {
  organization: OrganizationRecord | null;
  summary: {
    totalIncome: number;
    totalExpense: number;
    netBalance: number;
    entryCount: number;
  };
  items: Array<{
    id: number;
    entry_date: string;
    reference_number: string;
    entry_type: string;
    head_name: string;
    party_name: string;
    description: string;
    payment_method: string;
    debit_amount: number;
    credit_amount: number;
    status: string;
  }>;
  categoryBreakdown: Array<{
    head_name: string;
    entry_type: string;
    total_credit: number;
    total_debit: number;
    count: number;
  }>;
}

interface IncomeExpenseSectionProps {
  onDataChanged?: () => void;
}

export function IncomeExpenseSection({ onDataChanged }: IncomeExpenseSectionProps) {
  const { user, addToast } = useAuth();
  const [subView, setSubView] = useState<'dashboard' | 'income' | 'expense' | 'heads' | 'reports'>('dashboard');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [heads, setHeads] = useState<FinancialHeadRecord[]>([]);
  const [dashboard, setDashboard] = useState<FinancialDashboardPayload | null>(null);
  const [entries, setEntries] = useState<FinancialEntryRecord[]>([]);
  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);

  // Entry Filters
  const [entrySearch, setEntrySearch] = useState('');
  const [entryHeadFilter, setEntryHeadFilter] = useState('all');
  const [entryMethodFilter, setEntryMethodFilter] = useState('all');
  const [entryStatusFilter, setEntryStatusFilter] = useState('all');
  const [entrySpecificDate, setEntrySpecificDate] = useState('');
  const [entryDateFrom, setEntryDateFrom] = useState('');
  const [entryDateTo, setEntryDateTo] = useState('');
  const [entryPreset, setEntryPreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'specific' | 'custom'>('all');

  // Entry Modal
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<FinancialEntryRecord | null>(null);
  const [entryForm, setEntryForm] = useState({
    entryType: 'income' as 'income' | 'expense',
    headId: '',
    title: '',
    amount: '',
    entryDate: toIsoDate(new Date()),
    paymentMethod: 'cash',
    partyName: '',
    referenceNumber: '',
    description: '',
    attachmentName: '',
    attachmentUrl: '',
  });
  const [previewAttachment, setPreviewAttachment] = useState<{ name: string; url: string } | null>(null);

  // Head Modal
  const [headModalOpen, setHeadModalOpen] = useState(false);
  const [editingHead, setEditingHead] = useState<FinancialHeadRecord | null>(null);
  const [headForm, setHeadForm] = useState({
    type: 'income' as 'income' | 'expense',
    name: '',
    code: '',
    description: '',
    status: 'active' as 'active' | 'inactive',
  });

  // Financial Reports State
  const [reportType, setReportType] = useState<'combined' | 'income' | 'expense' | 'category'>('combined');
  const [reportMethod, setReportMethod] = useState('all');
  const [reportHeadName, setReportHeadName] = useState('all');
  const [reportSpecificDate, setReportSpecificDate] = useState('');
  const [reportDateFrom, setReportDateFrom] = useState('');
  const [reportDateTo, setReportDateTo] = useState('');
  const [reportPreset, setReportPreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'specific' | 'custom'>('month');
  const [reportData, setReportData] = useState<ReportResponse | null>(null);

  // Print Modal
  const [printOpen, setPrintOpen] = useState(false);

  // Initialize default report month range once
  useEffect(() => {
    const range = getPresetRange('month');
    setReportDateFrom(range.dateFrom);
    setReportDateTo(range.dateTo);
  }, []);

  const loadHeadsAndDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const [headsRes, dashRes, orgRes] = await Promise.all([
        apiFetch<{ heads: FinancialHeadRecord[] }>('/api/org/financial-heads'),
        apiFetch<FinancialDashboardPayload>('/api/org/financial-dashboard'),
        apiFetch<{ organization: OrganizationRecord }>('/api/org/overview').catch(() => null),
      ]);
      setHeads(headsRes.heads || []);
      setDashboard(dashRes);
      if (orgRes?.organization) setOrganization(orgRes.organization);
    } catch (err) {
      addToast('error', 'Failed to load financial overview', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  const loadEntries = useCallback(async () => {
    if (subView !== 'income' && subView !== 'expense') return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('type', subView);
      if (entrySearch.trim()) qs.set('search', entrySearch.trim());
      if (entryHeadFilter !== 'all') qs.set('headId', entryHeadFilter);
      if (entryMethodFilter !== 'all') qs.set('paymentMethod', entryMethodFilter);
      if (entryStatusFilter !== 'all') qs.set('status', entryStatusFilter);
      if (entrySpecificDate) qs.set('specificDate', entrySpecificDate);
      if (!entrySpecificDate && entryDateFrom) qs.set('dateFrom', entryDateFrom);
      if (!entrySpecificDate && entryDateTo) qs.set('dateTo', entryDateTo);

      const res = await apiFetch<{ entries: FinancialEntryRecord[] }>(`/api/org/financial-entries?${qs.toString()}`);
      setEntries(res.entries || []);
    } catch (err) {
      addToast('error', 'Failed to load entries', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [
    addToast,
    subView,
    entrySearch,
    entryHeadFilter,
    entryMethodFilter,
    entryStatusFilter,
    entrySpecificDate,
    entryDateFrom,
    entryDateTo,
  ]);

  const loadReports = useCallback(async () => {
    if (subView !== 'reports') return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('reportType', reportType === 'category' ? 'combined' : reportType);
      if (reportMethod !== 'all') qs.set('paymentMethod', reportMethod);
      if (reportHeadName !== 'all') qs.set('headName', reportHeadName);
      if (reportSpecificDate) qs.set('specificDate', reportSpecificDate);
      if (!reportSpecificDate && reportDateFrom) qs.set('dateFrom', reportDateFrom);
      if (!reportSpecificDate && reportDateTo) qs.set('dateTo', reportDateTo);

      const res = await apiFetch<ReportResponse>(`/api/org/financial-reports?${qs.toString()}`);
      setReportData(res);
      if (res.organization) setOrganization(res.organization);
    } catch (err) {
      addToast('error', 'Failed to generate financial report', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, subView, reportType, reportMethod, reportHeadName, reportSpecificDate, reportDateFrom, reportDateTo]);

  useEffect(() => {
    loadHeadsAndDashboard();
  }, [loadHeadsAndDashboard]);

  useEffect(() => {
    loadEntries();
  }, [loadEntries]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const incomeHeads = useMemo(() => heads.filter((h) => h.type === 'income'), [heads]);
  const expenseHeads = useMemo(() => heads.filter((h) => h.type === 'expense'), [heads]);
  const activeModalHeads = useMemo(
    () => heads.filter((h) => h.type === entryForm.entryType && h.status === 'active'),
    [heads, entryForm.entryType]
  );

  const openCreateEntry = (type: 'income' | 'expense') => {
    const defaultHead = heads.find((h) => h.type === type && h.status === 'active');
    setEditingEntry(null);
    setEntryForm({
      entryType: type,
      headId: defaultHead ? String(defaultHead.id) : '',
      title: '',
      amount: '',
      entryDate: toIsoDate(new Date()),
      paymentMethod: 'cash',
      partyName: '',
      referenceNumber: '',
      description: '',
      attachmentName: '',
      attachmentUrl: '',
    });
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: FinancialEntryRecord) => {
    setEditingEntry(entry);
    setEntryForm({
      entryType: entry.entry_type || 'income',
      headId: entry.head_id ? String(entry.head_id) : '',
      title: entry.title || '',
      amount: String(entry.amount ?? ''),
      entryDate: entry.entry_date || '',
      paymentMethod: entry.payment_method || 'cash',
      partyName: entry.party_name || '',
      referenceNumber: entry.reference_number || '',
      description: entry.description || '',
      attachmentName: entry.attachment_name || '',
      attachmentUrl: entry.attachment_url || '',
    });
    setEntryModalOpen(true);
  };

  const handleAttachmentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type.toLowerCase())) {
      addToast('error', 'Unsupported Attachment', 'Upload a PNG, JPG, WebP, or PDF receipt.');
      return;
    }
    if (file.size > 500 * 1024) {
      addToast('error', 'File Too Large', 'Attachment must be smaller than 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setEntryForm((prev) => ({
          ...prev,
          attachmentName: file.name,
          attachmentUrl: reader.result as string,
        }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        entryType: entryForm.entryType,
        headId: entryForm.headId ? Number(entryForm.headId) : null,
        title: entryForm.title,
        amount: Number(entryForm.amount),
        entryDate: entryForm.entryDate,
        paymentMethod: entryForm.paymentMethod,
        partyName: entryForm.partyName,
        referenceNumber: entryForm.referenceNumber,
        description: entryForm.description,
        attachmentName: entryForm.attachmentName,
        attachmentUrl: entryForm.attachmentUrl,
      };
      if (editingEntry) {
        await apiFetch(`/api/org/financial-entries/${editingEntry.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Entry Updated', 'Ledger and audit trail updated automatically.');
      } else {
        await apiFetch('/api/org/financial-entries', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast(
          'success',
          `${entryForm.entryType === 'income' ? 'Income' : 'Expense'} Recorded`,
          'Automatically posted to General Ledger.'
        );
      }
      setEntryModalOpen(false);
      await Promise.all([loadHeadsAndDashboard(), loadEntries()]);
      onDataChanged?.();
    } catch (err) {
      addToast('error', 'Save failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEntryStatus = async (entry: FinancialEntryRecord) => {
    const nextStatus = entry.status === 'posted' ? 'cancelled' : 'posted';
    try {
      await apiFetch(`/api/org/financial-entries/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      addToast(
        'success',
        nextStatus === 'cancelled' ? 'Entry Cancelled & Reversed' : 'Entry Restored',
        'Ledger balances synchronized.'
      );
      await Promise.all([loadHeadsAndDashboard(), loadEntries()]);
      onDataChanged?.();
    } catch (err) {
      addToast('error', 'Status update failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleDeleteEntry = async (entry: FinancialEntryRecord) => {
    try {
      await apiFetch(`/api/org/financial-entries/${entry.id}`, { method: 'DELETE' });
      addToast('success', 'Entry Deleted', 'Removed from entries and General Ledger.');
      await Promise.all([loadHeadsAndDashboard(), loadEntries()]);
      onDataChanged?.();
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveHead = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingHead) {
        await apiFetch(`/api/org/financial-heads/${editingHead.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: headForm.name,
            description: headForm.description,
            status: headForm.status,
          }),
        });
        addToast('success', 'Financial head updated');
      } else {
        await apiFetch('/api/org/financial-heads', {
          method: 'POST',
          body: JSON.stringify({
            type: headForm.type,
            name: headForm.name,
            code: headForm.code,
            description: headForm.description,
          }),
        });
        addToast('success', 'Financial head created');
      }
      setHeadModalOpen(false);
      await loadHeadsAndDashboard();
    } catch (err) {
      addToast('error', 'Failed to save head', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHead = async (head: FinancialHeadRecord) => {
    try {
      await apiFetch(`/api/org/financial-heads/${head.id}`, { method: 'DELETE' });
      addToast('success', 'Financial head deleted');
      await loadHeadsAndDashboard();
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const applyEntryPreset = (preset: 'today' | 'yesterday' | 'week' | 'month') => {
    const r = getPresetRange(preset);
    setEntryPreset(preset);
    setEntrySpecificDate(r.specificDate);
    setEntryDateFrom(r.dateFrom);
    setEntryDateTo(r.dateTo);
  };

  const resetEntryFilters = () => {
    setEntryPreset('all');
    setEntrySpecificDate('');
    setEntryDateFrom('');
    setEntryDateTo('');
    setEntryHeadFilter('all');
    setEntryMethodFilter('all');
    setEntryStatusFilter('all');
    setEntrySearch('');
  };

  const applyReportPreset = (preset: 'today' | 'yesterday' | 'week' | 'month') => {
    const r = getPresetRange(preset);
    setReportPreset(preset);
    setReportSpecificDate(r.specificDate);
    setReportDateFrom(r.dateFrom);
    setReportDateTo(r.dateTo);
  };

  const resetReportFilters = () => {
    setReportPreset('all');
    setReportSpecificDate('');
    setReportDateFrom('');
    setReportDateTo('');
    setReportType('combined');
    setReportMethod('all');
    setReportHeadName('all');
  };

  const entryDateRangeLabel = entrySpecificDate
    ? `Date: ${entrySpecificDate}`
    : entryDateFrom || entryDateTo
      ? `Range: ${entryDateFrom || 'Start'} to ${entryDateTo || 'Today'}`
      : 'All Dates';

  const reportDateRangeLabel = reportSpecificDate
    ? `Date: ${reportSpecificDate}`
    : reportDateFrom || reportDateTo
      ? `Range: ${reportDateFrom || 'Start'} to ${reportDateTo || 'Today'}`
      : 'All Dates';

  const handleExportEntriesExcel = () => {
    const label = subView === 'income' ? 'Income' : 'Expense';
    exportToExcelXls({
      filename: `${subView}-entries-${toIsoDate(new Date())}.xls`,
      sheetName: `${label} Entries`,
      title: `${organization?.name || user?.organizationName || 'Institution'} — ${label} Ledger Entries`,
      subtitle: `Filter: ${entryDateRangeLabel} | Generated: ${new Date().toLocaleString()}`,
      columns: [
        'Date',
        'Reference #',
        'Title',
        'Category / Head',
        subView === 'income' ? 'Received From' : 'Paid To',
        'Payment Method',
        'Amount (BDT)',
        'Status',
        'Description',
      ],
      numericColumns: [6],
      rows: entries.map((r) => [
        r.entry_date,
        r.reference_number,
        r.title,
        r.head_name || 'Uncategorized',
        r.party_name || '—',
        r.payment_method.replace(/_/g, ' '),
        Number(r.amount),
        r.status,
        r.description || '',
      ]),
    });
    addToast('success', 'Excel Export Ready', `${label} entries exported.`);
  };

  const handleExportReportExcel = () => {
    if (!reportData) return;
    if (reportType === 'category') {
      exportToExcelXls({
        filename: `category-financial-report-${toIsoDate(new Date())}.xls`,
        sheetName: 'Category Summary',
        title: `${organization?.name || user?.organizationName || 'Institution'} — Category-Wise Financial Summary`,
        subtitle: `Filter: ${reportDateRangeLabel} | Generated: ${new Date().toLocaleString()}`,
        columns: ['Category / Head', 'Type', 'Entries', 'Total Income (BDT)', 'Total Expense (BDT)'],
        numericColumns: [2, 3, 4],
        rows: reportData.categoryBreakdown.map((c) => [
          c.head_name,
          c.entry_type,
          Number(c.count),
          Number(c.total_credit),
          Number(c.total_debit),
        ]),
      });
    } else {
      exportToExcelXls({
        filename: `financial-report-${reportType}-${toIsoDate(new Date())}.xls`,
        sheetName: 'Financial Report',
        title: `${organization?.name || user?.organizationName || 'Institution'} — Financial Report (${reportType.toUpperCase()})`,
        subtitle: `Filter: ${reportDateRangeLabel} | Net Balance: ${formatBDT(reportData.summary.netBalance)}`,
        columns: ['Date', 'Reference #', 'Type', 'Category / Head', 'Party / Student', 'Method', 'Credit (Income)', 'Debit (Expense)'],
        numericColumns: [6, 7],
        rows: reportData.items.map((item) => [
          item.entry_date,
          item.reference_number,
          item.entry_type,
          item.head_name,
          item.party_name || '—',
          item.payment_method.replace(/_/g, ' '),
          Number(item.credit_amount || 0),
          Number(item.debit_amount || 0),
        ]),
      });
    }
    addToast('success', 'Excel Export Ready', 'Financial report downloaded.');
  };

  const entryColumns: ColumnDef<FinancialEntryRecord>[] = [
    {
      key: 'date',
      header: 'Date & Ref',
      render: (r) => (
        <div>
          <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">{r.entry_date}</p>
          <p className="font-mono text-[11px] text-slate-500">{r.reference_number}</p>
        </div>
      ),
    },
    {
      key: 'title',
      header: 'Title & Category',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.title}</p>
          <p className="text-xs text-slate-500">{r.head_name || 'Uncategorized'}</p>
        </div>
      ),
    },
    {
      key: 'party',
      header: subView === 'income' ? 'Received From' : 'Paid To',
      render: (r) => (
        <div>
          <p className="text-xs font-medium text-slate-800">{r.party_name || '—'}</p>
          <p className="text-[11px] uppercase text-slate-400">{r.payment_method.replace(/_/g, ' ')}</p>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (r) => (
        <span
          className={`font-mono tabular-nums font-semibold ${
            r.status === 'cancelled'
              ? 'line-through text-slate-400'
              : r.entry_type === 'income'
                ? 'text-emerald-700'
                : 'text-rose-700'
          }`}
        >
          {formatBDT(r.amount)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusText status={r.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-1">
          {r.attachment_url && (
            <button
              type="button"
              onClick={() => setPreviewAttachment({ name: r.attachment_name || 'Attachment', url: r.attachment_url! })}
              title="View attachment"
              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded"
            >
              <Paperclip className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => openEditEntry(r)}
            title="Edit entry"
            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleToggleEntryStatus(r)}
            className="px-2 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap"
          >
            {r.status === 'posted' ? 'Cancel' : 'Restore'}
          </button>
          <button
            type="button"
            onClick={() => handleDeleteEntry(r)}
            title="Delete entry"
            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  // Chart calculations
  const maxDailyVal = useMemo(() => {
    if (!dashboard?.dailySeries.length) return 1;
    return Math.max(1, ...dashboard.dailySeries.flatMap((d) => [d.income, d.expense]));
  }, [dashboard]);

  const maxMonthlyVal = useMemo(() => {
    if (!dashboard?.monthlySeries.length) return 1;
    return Math.max(1, ...dashboard.monthlySeries.flatMap((m) => [m.income, m.expense]));
  }, [dashboard]);

  const totalCategoryIncome = useMemo(
    () => (dashboard?.incomeByCategory || []).reduce((sum, r) => sum + Number(r.total || 0), 0),
    [dashboard]
  );

  const totalCategoryExpense = useMemo(
    () => (dashboard?.expenseByCategory || []).reduce((sum, r) => sum + Number(r.total || 0), 0),
    [dashboard]
  );

  return (
    <div className="space-y-6">
      {/* Section Header & View Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'dashboard', label: 'Income & Expense Dashboard', icon: Wallet },
              { id: 'income', label: 'Income Management', icon: ArrowUpRight },
              { id: 'expense', label: 'Expense Management', icon: ArrowDownRight },
              { id: 'heads', label: 'Financial Heads', icon: FolderKanban },
              { id: 'reports', label: 'Financial Reports', icon: FileText },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubView(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap transition-colors ${
                  subView === item.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => openCreateEntry('income')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Income</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateEntry('expense')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Expense</span>
          </button>
        </div>
      </div>

      {/* VIEW 1: INCOME & EXPENSE DASHBOARD */}
      {subView === 'dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Today&apos;s Total Income</span>
                <TrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.todayIncome)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Includes fee collections &amp; direct income entries</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Today&apos;s Total Expense</span>
                <TrendingDown className="w-4 h-4 text-rose-600" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-rose-700 mt-2">
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.todayExpense)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Posted operational &amp; payroll disbursements</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Today&apos;s Net Balance</span>
                <Wallet className="w-4 h-4 text-blue-700" />
              </div>
              <p
                className={`text-2xl font-semibold font-mono tabular-nums mt-2 ${
                  (dashboard?.kpis.todayNet ?? 0) >= 0 ? 'text-slate-900' : 'text-rose-700'
                }`}
              >
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.todayNet)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Today Income minus Today Expense</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Monthly Total Income</span>
                <ArrowUpRight className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.monthlyIncome)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Current calendar month posted credits</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Monthly Total Expense</span>
                <ArrowDownRight className="w-4 h-4 text-rose-600" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-rose-700 mt-2">
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.monthlyExpense)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Current calendar month posted debits</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Monthly Net Balance</span>
                <Wallet className="w-4 h-4 text-blue-700" />
              </div>
              <p
                className={`text-2xl font-semibold font-mono tabular-nums mt-2 ${
                  (dashboard?.kpis.monthlyNet ?? 0) >= 0 ? 'text-blue-700' : 'text-rose-700'
                }`}
              >
                {loading || !dashboard ? '—' : formatBDT(dashboard.kpis.monthlyNet)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">Current month surplus / deficit</p>
            </div>
          </div>

          {/* Daily & Monthly Comparison Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">14-Day Daily Income vs Expense</h3>
                  <p className="text-xs text-slate-500">Daily posted ledger inflow and outflow</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> Income
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Expense
                  </span>
                </div>
              </div>
              <div className="h-44 flex items-end gap-1.5 pt-4 border-b border-slate-200 pb-2">
                {(dashboard?.dailySeries || []).map((point) => {
                  const incH = Math.max(2, Math.round((point.income / maxDailyVal) * 100));
                  const expH = Math.max(2, Math.round((point.expense / maxDailyVal) * 100));
                  return (
                    <div key={point.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end min-w-0">
                      <div className="w-full flex items-end justify-center gap-0.5 h-32">
                        <div
                          title={`${point.date} Income: ${formatBDT(point.income)}`}
                          className="w-2.5 sm:w-3 bg-emerald-600 rounded-t-sm transition-all"
                          style={{ height: `${point.income > 0 ? incH : 2}%` }}
                        />
                        <div
                          title={`${point.date} Expense: ${formatBDT(point.expense)}`}
                          className="w-2.5 sm:w-3 bg-rose-500 rounded-t-sm transition-all"
                          style={{ height: `${point.expense > 0 ? expH : 2}%` }}
                        />
                      </div>
                      <span className="text-[9px] font-mono text-slate-500 truncate">{point.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">6-Month Monthly Income vs Expense</h3>
                  <p className="text-xs text-slate-500">Monthly cashflow performance trend</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> Income
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Expense
                  </span>
                </div>
              </div>
              <div className="h-44 flex items-end gap-3 pt-4 border-b border-slate-200 pb-2">
                {(dashboard?.monthlySeries || []).map((point) => {
                  const incH = Math.max(2, Math.round((point.income / maxMonthlyVal) * 100));
                  const expH = Math.max(2, Math.round((point.expense / maxMonthlyVal) * 100));
                  return (
                    <div key={point.month} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                      <div className="w-full flex items-end justify-center gap-1 h-32">
                        <div
                          title={`${point.month} Income: ${formatBDT(point.income)}`}
                          className="w-4 sm:w-5 bg-emerald-600 rounded-t-sm transition-all"
                          style={{ height: `${point.income > 0 ? incH : 2}%` }}
                        />
                        <div
                          title={`${point.month} Expense: ${formatBDT(point.expense)}`}
                          className="w-4 sm:w-5 bg-rose-500 rounded-t-sm transition-all"
                          style={{ height: `${point.expense > 0 ? expH : 2}%` }}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-slate-600">{point.month}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Category Breakdowns */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">This Month Income by Category</h3>
              {!dashboard?.incomeByCategory.length ? (
                <p className="text-xs text-slate-500 py-4">No posted income recorded for this month yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {dashboard.incomeByCategory.map((cat) => {
                    const pct = totalCategoryIncome > 0 ? Math.round((Number(cat.total) / totalCategoryIncome) * 100) : 0;
                    return (
                      <div key={cat.category} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-800">{cat.category}</span>
                          <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                            {formatBDT(cat.total)} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-sm overflow-hidden">
                          <div className="h-full bg-emerald-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">This Month Expense by Category</h3>
              {!dashboard?.expenseByCategory.length ? (
                <p className="text-xs text-slate-500 py-4">No posted expenses recorded for this month yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {dashboard.expenseByCategory.map((cat) => {
                    const pct = totalCategoryExpense > 0 ? Math.round((Number(cat.total) / totalCategoryExpense) * 100) : 0;
                    return (
                      <div key={cat.category} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-800">{cat.category}</span>
                          <span className="font-mono tabular-nums text-rose-700 font-semibold">
                            {formatBDT(cat.total)} ({pct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-sm overflow-hidden">
                          <div className="h-full bg-rose-600" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Recent Income & Recent Expense Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Recent Income Transactions</h3>
                <button
                  type="button"
                  onClick={() => setSubView('income')}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  View all →
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {!dashboard?.recentIncome.length ? (
                  <p className="px-4 py-6 text-xs text-slate-500 text-center">No income entries recorded yet.</p>
                ) : (
                  dashboard.recentIncome.map((r) => (
                    <div key={r.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{r.title}</p>
                        <p className="text-slate-500 font-mono">
                          {r.entry_date} · {r.head_name || 'Income'}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-700 shrink-0">
                        +{formatBDT(r.amount)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Recent Expense Transactions</h3>
                <button
                  type="button"
                  onClick={() => setSubView('expense')}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  View all →
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {!dashboard?.recentExpense.length ? (
                  <p className="px-4 py-6 text-xs text-slate-500 text-center">No expense entries recorded yet.</p>
                ) : (
                  dashboard.recentExpense.map((r) => (
                    <div key={r.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{r.title}</p>
                        <p className="text-slate-500 font-mono">
                          {r.entry_date} · {r.head_name || 'Expense'}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-rose-700 shrink-0">
                        -{formatBDT(r.amount)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2 & 3: INCOME / EXPENSE ENTRIES LIST */}
      {(subView === 'income' || subView === 'expense') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {subView === 'income' ? 'Income Entries & Receipts' : 'Expense Entries & Disbursements'}
              </h2>
              <p className="text-xs text-slate-500">
                Every posted entry automatically updates the institution General Ledger and audit trail.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportEntriesExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print PDF</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateEntry(subView)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white rounded-md whitespace-nowrap ${
                  subView === 'income' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New {subView === 'income' ? 'Income' : 'Expense'}</span>
              </button>
            </div>
          </div>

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
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyEntryPreset(p.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap ${
                      entryPreset === p.id
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={resetEntryFilters}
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
                  value={entrySpecificDate}
                  onChange={(e) => {
                    setEntrySpecificDate(e.target.value);
                    setEntryDateFrom('');
                    setEntryDateTo('');
                    setEntryPreset(e.target.value ? 'specific' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={entryDateFrom}
                  onChange={(e) => {
                    setEntrySpecificDate('');
                    setEntryDateFrom(e.target.value);
                    setEntryPreset(e.target.value || entryDateTo ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={entryDateTo}
                  onChange={(e) => {
                    setEntrySpecificDate('');
                    setEntryDateTo(e.target.value);
                    setEntryPreset(entryDateFrom || e.target.value ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
            </div>
          </div>

          <DataTable
            data={entries}
            columns={entryColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={entrySearch}
            onSearchChange={setEntrySearch}
            searchPlaceholder="Search title, reference #, party, or head..."
            filters={
              <>
                <select
                  value={entryHeadFilter ?? 'all'}
                  onChange={(e) => setEntryHeadFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Categories</option>
                  {(subView === 'income' ? incomeHeads : expenseHeads).map((h) => (
                    <option key={h.id} value={String(h.id)}>
                      {h.name}
                    </option>
                  ))}
                </select>
                <select
                  value={entryMethodFilter ?? 'all'}
                  onChange={(e) => setEntryMethodFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Methods</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="bkash">bKash</option>
                  <option value="nagad">Nagad</option>
                  <option value="cheque">Cheque</option>
                </select>
                <select
                  value={entryStatusFilter ?? 'all'}
                  onChange={(e) => setEntryStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="posted">Posted</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </>
            }
            emptyTitle={`No ${subView} entries recorded`}
            emptyDescription={`Record your first ${subView} transaction to auto-post into the General Ledger.`}
          />
        </div>
      )}

      {/* VIEW 4: FINANCIAL HEADS */}
      {subView === 'heads' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Income &amp; Expense Heads</h2>
              <p className="text-xs text-slate-500">
                Configure structured revenue and expenditure categories for entries and financial reports.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingHead(null);
                  setHeadForm({ type: 'income', name: '', code: '', description: '', status: 'active' });
                  setHeadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Income Head</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingHead(null);
                  setHeadForm({ type: 'expense', name: '', code: '', description: '', status: 'active' });
                  setHeadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Expense Head</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {(
              [
                { title: 'Income Heads', items: incomeHeads, tone: 'text-emerald-700' },
                { title: 'Expense Heads', items: expenseHeads, tone: 'text-rose-700' },
              ] as const
            ).map((group) => (
              <div key={group.title} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                  <h3 className={`text-sm font-semibold ${group.tone}`}>{group.title}</h3>
                  <span className="text-xs font-mono text-slate-500">{group.items.length} heads</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {group.items.map((h) => (
                    <div key={h.id} className="px-4 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium text-slate-900">{h.name}</p>
                          <span className="text-[11px] font-mono text-slate-500">{h.code}</span>
                          <StatusText status={h.status} />
                        </div>
                        {h.description && <p className="text-xs text-slate-500 mt-0.5">{h.description}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingHead(h);
                            setHeadForm({
                              type: h.type,
                              name: h.name,
                              code: h.code,
                              description: h.description || '',
                              status: h.status,
                            });
                            setHeadModalOpen(true);
                          }}
                          className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteHead(h)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* VIEW 5: FINANCIAL REPORTS */}
      {subView === 'reports' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Financial Reports &amp; Statements</h2>
              <p className="text-xs text-slate-500">
                Generate Income, Expense, Combined Cashflow, or Category-wise reports with Excel and PDF exports.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleExportReportExcel}
                disabled={!reportData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(true)}
                disabled={!reportData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>View &amp; Print PDF</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-blue-700" />
                <span>Report Scope &amp; Date Filters</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'yesterday', label: 'Yesterday' },
                    { id: 'week', label: 'This Week' },
                    { id: 'month', label: 'This Month' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyReportPreset(p.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap ${
                      reportPreset === p.id
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={resetReportFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Report View</label>
                <select
                  value={reportType || 'combined'}
                  onChange={(e) => setReportType(e.target.value as 'combined' | 'income' | 'expense' | 'category')}
                  className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="combined">Combined Income &amp; Expense</option>
                  <option value="income">Income Report Only</option>
                  <option value="expense">Expense Report Only</option>
                  <option value="category">Category-Wise Summary</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Specific Date</label>
                <input
                  type="date"
                  value={reportSpecificDate}
                  onChange={(e) => {
                    setReportSpecificDate(e.target.value);
                    setReportDateFrom('');
                    setReportDateTo('');
                    setReportPreset(e.target.value ? 'specific' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                <input
                  type="date"
                  value={reportDateFrom}
                  onChange={(e) => {
                    setReportSpecificDate('');
                    setReportDateFrom(e.target.value);
                    setReportPreset(e.target.value || reportDateTo ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                <input
                  type="date"
                  value={reportDateTo}
                  onChange={(e) => {
                    setReportSpecificDate('');
                    setReportDateTo(e.target.value);
                    setReportPreset(reportDateFrom || e.target.value ? 'custom' : 'all');
                  }}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Payment Method</label>
                <select
                  value={reportMethod ?? 'all'}
                  onChange={(e) => setReportMethod(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Methods</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="bkash">bKash</option>
                  <option value="nagad">Nagad</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Category / Head</label>
                <select
                  value={reportHeadName ?? 'all'}
                  onChange={(e) => setReportHeadName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Categories</option>
                  {heads.map((h) => (
                    <option key={h.id} value={h.name}>
                      {h.name} ({h.type})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Report Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Total Income (Credit)</p>
              <p className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                {formatBDT(reportData?.summary.totalIncome)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Total Expense (Debit)</p>
              <p className="text-xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
                {formatBDT(reportData?.summary.totalExpense)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Net Balance</p>
              <p
                className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                  (reportData?.summary.netBalance ?? 0) >= 0 ? 'text-blue-700' : 'text-rose-700'
                }`}
              >
                {formatBDT(reportData?.summary.netBalance)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs text-slate-500">Total Posted Entries</p>
              <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                {reportData?.summary.entryCount ?? 0}
              </p>
            </div>
          </div>

          {reportType === 'category' ? (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h3 className="text-sm font-semibold text-slate-900">Category-Wise Financial Summary</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="px-4 py-2.5">Category / Head</th>
                      <th className="px-4 py-2.5">Type</th>
                      <th className="px-4 py-2.5 text-right">Entries</th>
                      <th className="px-4 py-2.5 text-right">Total Income</th>
                      <th className="px-4 py-2.5 text-right">Total Expense</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!reportData?.categoryBreakdown.length ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                          No matching financial activity in this period.
                        </td>
                      </tr>
                    ) : (
                      reportData.categoryBreakdown.map((c, idx) => (
                        <tr key={`${c.head_name}-${c.entry_type}-${idx}`}>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{c.head_name}</td>
                          <td className="px-4 py-2.5 uppercase font-mono text-slate-600">{c.entry_type}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">{c.count}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                            {formatBDT(c.total_credit)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-700 font-semibold">
                            {formatBDT(c.total_debit)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h3 className="text-sm font-semibold text-slate-900">Itemized Financial Statement</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="px-4 py-2.5">Date</th>
                      <th className="px-4 py-2.5">Ref #</th>
                      <th className="px-4 py-2.5">Category / Head</th>
                      <th className="px-4 py-2.5">Party / Student</th>
                      <th className="px-4 py-2.5">Method</th>
                      <th className="px-4 py-2.5 text-right">Credit (Income)</th>
                      <th className="px-4 py-2.5 text-right">Debit (Expense)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!reportData?.items.length ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                          No matching records for the selected filters.
                        </td>
                      </tr>
                    ) : (
                      reportData.items.map((item) => (
                        <tr key={item.id}>
                          <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700">{item.entry_date}</td>
                          <td className="px-4 py-2.5 font-mono text-slate-600">{item.reference_number}</td>
                          <td className="px-4 py-2.5 font-medium text-slate-900">{item.head_name}</td>
                          <td className="px-4 py-2.5 text-slate-700">{item.party_name || '—'}</td>
                          <td className="px-4 py-2.5 uppercase text-slate-500">{item.payment_method.replace(/_/g, ' ')}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {Number(item.credit_amount) > 0 ? formatBDT(item.credit_amount) : '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-700 font-medium">
                            {Number(item.debit_amount) > 0 ? formatBDT(item.debit_amount) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Financial Entry Modal */}
      <Modal
        open={entryModalOpen}
        onClose={() => setEntryModalOpen(false)}
        title={
          editingEntry
            ? `Edit ${entryForm.entryType === 'income' ? 'Income' : 'Expense'} Entry`
            : `Record New ${entryForm.entryType === 'income' ? 'Income' : 'Expense'}`
        }
        maxWidth="lg"
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {entryForm.entryType === 'income' ? 'Income Title' : 'Expense Title'}
              </label>
              <input
                type="text"
                required
                value={entryForm.title}
                onChange={(e) => setEntryForm({ ...entryForm, title: e.target.value })}
                placeholder={entryForm.entryType === 'income' ? 'e.g., Library Fine / Donation' : 'e.g., Staff Salary / Electricity Bill'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {entryForm.entryType === 'income' ? 'Income Head / Category' : 'Expense Head / Category'}
              </label>
              <select
                value={entryForm.headId ?? ''}
                onChange={(e) => setEntryForm({ ...entryForm, headId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Uncategorized</option>
                {activeModalHeads.map((h) => (
                  <option key={h.id} value={String(h.id)}>
                    {h.name} ({h.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount (BDT ৳)</label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={entryForm.amount}
                onChange={(e) => setEntryForm({ ...entryForm, amount: e.target.value })}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={entryForm.entryDate}
                onChange={(e) => setEntryForm({ ...entryForm, entryDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
              <select
                value={entryForm.paymentMethod || 'cash'}
                onChange={(e) => setEntryForm({ ...entryForm, paymentMethod: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="cash">Cash</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="bkash">bKash</option>
                <option value="nagad">Nagad</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {entryForm.entryType === 'income' ? 'Received From' : 'Paid To'}
              </label>
              <input
                type="text"
                value={entryForm.partyName}
                onChange={(e) => setEntryForm({ ...entryForm, partyName: e.target.value })}
                placeholder={entryForm.entryType === 'income' ? 'Donor / Vendor / Student' : 'Vendor / Employee / Utility'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reference Number (Optional)</label>
              <input
                type="text"
                value={entryForm.referenceNumber}
                onChange={(e) => setEntryForm({ ...entryForm, referenceNumber: e.target.value })}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description / Notes</label>
            <textarea
              rows={2}
              value={entryForm.description}
              onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
            <div className="text-xs text-slate-600">
              <p className="font-medium text-slate-800">Receipt / Voucher Attachment (Optional)</p>
              <p className="text-[11px] text-slate-500">
                {entryForm.attachmentName ? `Attached: ${entryForm.attachmentName}` : 'PNG, JPG, WebP, or PDF up to 500 KB'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                <span>{entryForm.attachmentUrl ? 'Replace File' : 'Upload File'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={handleAttachmentUpload}
                  className="sr-only"
                />
              </label>
              {entryForm.attachmentUrl && (
                <button
                  type="button"
                  onClick={() => setEntryForm({ ...entryForm, attachmentName: '', attachmentUrl: '' })}
                  className="px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-md"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setEntryModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`px-4 py-2 text-xs font-medium text-white rounded-md disabled:opacity-50 ${
                entryForm.entryType === 'income' ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-rose-700 hover:bg-rose-800'
              }`}
            >
              {saving ? 'Saving...' : editingEntry ? 'Update & Sync Ledger' : 'Save & Post to Ledger'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Financial Head Modal */}
      <Modal
        open={headModalOpen}
        onClose={() => setHeadModalOpen(false)}
        title={editingHead ? 'Edit Financial Head' : `Create ${headForm.type === 'income' ? 'Income' : 'Expense'} Head`}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveHead} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Head Name</label>
            <input
              type="text"
              required
              value={headForm.name}
              onChange={(e) => setHeadForm({ ...headForm, name: e.target.value })}
              placeholder="e.g., Library Fines / Electricity & Water"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          {!editingHead && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Code (Optional)</label>
              <input
                type="text"
                value={headForm.code}
                onChange={(e) => setHeadForm({ ...headForm, code: e.target.value.toUpperCase() })}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={headForm.description}
              onChange={(e) => setHeadForm({ ...headForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          {editingHead && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={headForm.status || 'active'}
                onChange={(e) => setHeadForm({ ...headForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setHeadModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              {saving ? 'Saving...' : 'Save Head'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Attachment Preview Modal */}
      <Modal
        open={Boolean(previewAttachment)}
        onClose={() => setPreviewAttachment(null)}
        title={previewAttachment?.name || 'Voucher Attachment'}
        maxWidth="lg"
      >
        {previewAttachment && (
          <div className="space-y-4">
            {previewAttachment.url.startsWith('data:application/pdf') ? (
              <iframe
                src={previewAttachment.url}
                title={previewAttachment.name}
                className="w-full h-96 border border-slate-200 rounded-md"
              />
            ) : (
              <img
                src={previewAttachment.url}
                alt={previewAttachment.name}
                referrerPolicy="no-referrer"
                className="max-h-96 mx-auto rounded-md border border-slate-200 object-contain"
              />
            )}
            <div className="flex justify-end">
              <a
                href={previewAttachment.url}
                download={previewAttachment.name}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download File</span>
              </a>
            </div>
          </div>
        )}
      </Modal>

      {/* Printable PDF Report Modal */}
      <PrintReportModal
        isOpen={printOpen}
        onClose={() => setPrintOpen(false)}
        title={
          subView === 'reports'
            ? reportType === 'category'
              ? 'Category-Wise Financial Summary'
              : `Financial Report (${reportType.toUpperCase()})`
            : subView === 'income'
              ? 'Income Ledger Report'
              : 'Expense Ledger Report'
        }
        institutionName={organization?.name || user?.organizationName || 'Institution'}
        institutionCode={organization?.code}
        institutionLogoUrl={organization?.logo_url}
        institutionAddress={organization?.address}
        institutionPhone={organization?.phone}
        dateRangeLabel={subView === 'reports' ? reportDateRangeLabel : entryDateRangeLabel}
        generatedBy={user?.fullName}
        summaryItems={
          subView === 'reports' && reportData
            ? [
                { label: 'Total Income', value: formatBDT(reportData.summary.totalIncome) },
                { label: 'Total Expense', value: formatBDT(reportData.summary.totalExpense) },
                { label: 'Net Balance', value: formatBDT(reportData.summary.netBalance) },
                { label: 'Total Entries', value: String(reportData.summary.entryCount) },
              ]
            : [
                {
                  label: subView === 'income' ? 'Total Posted Income' : 'Total Posted Expense',
                  value: formatBDT(
                    entries
                      .filter((r) => r.status === 'posted')
                      .reduce((s, r) => s + Number(r.amount || 0), 0)
                  ),
                },
                { label: 'Records Listed', value: String(entries.length) },
              ]
        }
        columns={
          subView === 'reports'
            ? reportType === 'category'
              ? [
                  { key: 'head', label: 'Category / Head' },
                  { key: 'type', label: 'Type' },
                  { key: 'count', label: 'Entries', align: 'right', mono: true },
                  { key: 'credit', label: 'Income (Credit)', align: 'right', mono: true },
                  { key: 'debit', label: 'Expense (Debit)', align: 'right', mono: true },
                ]
              : [
                  { key: 'date', label: 'Date', mono: true },
                  { key: 'ref', label: 'Reference #', mono: true },
                  { key: 'head', label: 'Category / Head' },
                  { key: 'party', label: 'Party / Student' },
                  { key: 'method', label: 'Method' },
                  { key: 'credit', label: 'Credit', align: 'right', mono: true },
                  { key: 'debit', label: 'Debit', align: 'right', mono: true },
                ]
            : [
                { key: 'date', label: 'Date', mono: true },
                { key: 'ref', label: 'Reference #', mono: true },
                { key: 'title', label: 'Title' },
                { key: 'head', label: 'Category' },
                { key: 'party', label: subView === 'income' ? 'Received From' : 'Paid To' },
                { key: 'amount', label: 'Amount', align: 'right', mono: true },
                { key: 'status', label: 'Status' },
              ]
        }
        rows={
          subView === 'reports' && reportData
            ? reportType === 'category'
              ? reportData.categoryBreakdown.map((c) => ({
                  head: c.head_name,
                  type: c.entry_type.toUpperCase(),
                  count: c.count,
                  credit: formatBDT(c.total_credit),
                  debit: formatBDT(c.total_debit),
                }))
              : reportData.items.map((item) => ({
                  date: item.entry_date,
                  ref: item.reference_number,
                  head: item.head_name,
                  party: item.party_name || '—',
                  method: item.payment_method.replace(/_/g, ' ').toUpperCase(),
                  credit: Number(item.credit_amount) > 0 ? formatBDT(item.credit_amount) : '—',
                  debit: Number(item.debit_amount) > 0 ? formatBDT(item.debit_amount) : '—',
                }))
            : entries.map((r) => ({
                date: r.entry_date,
                ref: r.reference_number,
                title: r.title,
                head: r.head_name || 'Uncategorized',
                party: r.party_name || '—',
                amount: formatBDT(r.amount),
                status: r.status.toUpperCase(),
              }))
        }
      />
    </div>
  );
}
