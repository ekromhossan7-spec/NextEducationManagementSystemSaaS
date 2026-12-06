'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, Download, Eye, Printer, RotateCcw } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { PrintReportModal } from '../ui/PrintReportModal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToExcelXls } from '../../lib/excel';
import type { LedgerEntryRecord, OrganizationRecord } from '../../types/index';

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

interface LedgerResponse {
  organization: OrganizationRecord | null;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  entries: LedgerEntryRecord[];
}

export function GeneralLedgerSection() {
  const { user, addToast } = useAuth();
  const [loading, setLoading] = useState(true);
  const [ledger, setLedger] = useState<LedgerResponse>({
    organization: null,
    openingBalance: 0,
    totalDebit: 0,
    totalCredit: 0,
    closingBalance: 0,
    entries: [],
  });

  const [specificDate, setSpecificDate] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [preset, setPreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'specific' | 'custom'>('all');
  const [entryType, setEntryType] = useState('all');
  const [paymentMethod, setPaymentMethod] = useState('all');
  const [search, setSearch] = useState('');

  const [detailEntry, setDetailEntry] = useState<LedgerEntryRecord | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (specificDate) qs.set('specificDate', specificDate);
      if (!specificDate && dateFrom) qs.set('dateFrom', dateFrom);
      if (!specificDate && dateTo) qs.set('dateTo', dateTo);
      if (entryType !== 'all') qs.set('entryType', entryType);
      if (paymentMethod !== 'all') qs.set('paymentMethod', paymentMethod);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiFetch<LedgerResponse>(`/api/org/ledger?${qs.toString()}`);
      setLedger(res);
    } catch (err) {
      addToast('error', 'Failed to load General Ledger', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, specificDate, dateFrom, dateTo, entryType, paymentMethod, search]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const applyPreset = (next: 'today' | 'yesterday' | 'week' | 'month') => {
    const r = getPresetRange(next);
    setPreset(next);
    setSpecificDate(r.specificDate);
    setDateFrom(r.dateFrom);
    setDateTo(r.dateTo);
  };

  const resetFilters = () => {
    setPreset('all');
    setSpecificDate('');
    setDateFrom('');
    setDateTo('');
    setEntryType('all');
    setPaymentMethod('all');
    setSearch('');
  };

  const dateRangeLabel = specificDate
    ? `Date: ${specificDate}`
    : dateFrom || dateTo
      ? `Range: ${dateFrom || 'Beginning'} to ${dateTo || 'Today'}`
      : 'All Available Dates';

  const handleExportExcel = () => {
    const orgName = ledger.organization?.name || user?.organizationName || 'Institution';
    exportToExcelXls({
      filename: `general-ledger-${toIsoDate(new Date())}.xls`,
      sheetName: 'General Ledger',
      title: `${orgName} — General Ledger Statement`,
      subtitle: `Period: ${dateRangeLabel} | Opening: ${formatBDT(ledger.openingBalance)} | Closing: ${formatBDT(ledger.closingBalance)}`,
      columns: [
        'Date',
        'Reference #',
        'Entry Type',
        'Category / Head',
        'Party / Student',
        'Description',
        'Method',
        'Debit (Expense)',
        'Credit (Income)',
        'Running Balance',
        'Status',
      ],
      numericColumns: [7, 8, 9],
      rows: ledger.entries.map((r) => [
        r.entry_date,
        r.reference_number,
        r.entry_type.replace(/_/g, ' '),
        r.head_name,
        r.party_name || '—',
        r.description || '',
        r.payment_method.replace(/_/g, ' '),
        Number(r.debit_amount || 0),
        Number(r.credit_amount || 0),
        Number(r.running_balance ?? 0),
        r.status,
      ]),
    });
    addToast('success', 'Excel Export Ready', 'General Ledger statement downloaded.');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Institution General Ledger</h2>
          <p className="text-xs text-slate-500">
            Unified chronological accounting statement automatically synchronized from Fee Collections, Income Entries, and Expense Entries.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>View &amp; Print PDF</span>
          </button>
        </div>
      </div>

      {/* Ledger Accounting Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Opening Balance</p>
          <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {loading ? '—' : formatBDT(ledger.openingBalance)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Prior to selected start date</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Total Credit (Income)</p>
          <p className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
            {loading ? '—' : formatBDT(ledger.totalCredit)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Posted fee collections &amp; income</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Total Debit (Expense)</p>
          <p className="text-xl font-semibold font-mono tabular-nums text-rose-700 mt-1">
            {loading ? '—' : formatBDT(ledger.totalDebit)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Posted expenses &amp; disbursements</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Closing Balance</p>
          <p
            className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
              ledger.closingBalance >= 0 ? 'text-blue-700' : 'text-rose-700'
            }`}
          >
            {loading ? '—' : formatBDT(ledger.closingBalance)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Opening + Credit − Debit</p>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-blue-700" />
            <span>Ledger Period &amp; Entry Filters</span>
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
                onClick={() => applyPreset(p.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap ${
                  preset === p.id
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Specific Date</label>
            <input
              type="date"
              value={specificDate}
              onChange={(e) => {
                setSpecificDate(e.target.value);
                setDateFrom('');
                setDateTo('');
                setPreset(e.target.value ? 'specific' : 'all');
              }}
              className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setSpecificDate('');
                setDateFrom(e.target.value);
                setPreset(e.target.value || dateTo ? 'custom' : 'all');
              }}
              className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setSpecificDate('');
                setDateTo(e.target.value);
                setPreset(dateFrom || e.target.value ? 'custom' : 'all');
              }}
              className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Entry Type</label>
            <select
              value={entryType ?? 'all'}
              onChange={(e) => setEntryType(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
            >
              <option value="all">All Types</option>
              <option value="fee_collection">Fee Collection</option>
              <option value="income">Direct Income</option>
              <option value="expense">Expense</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Payment Method</label>
            <select
              value={paymentMethod ?? 'all'}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
            >
              <option value="all">All Methods</option>
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="bkash">bKash</option>
              <option value="nagad">Nagad</option>
              <option value="rocket">Rocket</option>
              <option value="cheque">Cheque</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Search</label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ref #, party, category..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            />
          </div>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                <th className="px-4 py-2.5">Date &amp; Ref</th>
                <th className="px-4 py-2.5">Type &amp; Category</th>
                <th className="px-4 py-2.5">Party / Description</th>
                <th className="px-4 py-2.5">Method</th>
                <th className="px-4 py-2.5 text-right">Debit</th>
                <th className="px-4 py-2.5 text-right">Credit</th>
                <th className="px-4 py-2.5 text-right">Running Balance</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Loading General Ledger...
                  </td>
                </tr>
              ) : ledger.entries.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                    No ledger entries match the selected filters.
                  </td>
                </tr>
              ) : (
                ledger.entries.map((row) => (
                  <tr key={row.id} className={row.status === 'reversed' ? 'bg-slate-50/70 opacity-75' : 'hover:bg-slate-50/60'}>
                    <td className="px-4 py-2.5">
                      <p className="font-mono font-semibold text-slate-900 tabular-nums">{row.entry_date}</p>
                      <p className="font-mono text-[11px] text-slate-500">{row.reference_number}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-slate-900">{row.head_name}</p>
                      <p className="text-[11px] uppercase text-slate-500">{row.entry_type.replace(/_/g, ' ')}</p>
                    </td>
                    <td className="px-4 py-2.5 max-w-xs">
                      <p className="font-medium text-slate-800 truncate">{row.party_name || '—'}</p>
                      <p className="text-[11px] text-slate-500 truncate">{row.description || '—'}</p>
                    </td>
                    <td className="px-4 py-2.5 uppercase text-slate-600">{row.payment_method.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-700 font-medium">
                      {Number(row.debit_amount) > 0 ? formatBDT(row.debit_amount) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {Number(row.credit_amount) > 0 ? formatBDT(row.credit_amount) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatBDT(row.running_balance ?? 0)}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusText status={row.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setDetailEntry(row)}
                        title="View transaction details"
                        className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ledger Entry Details Modal */}
      <Modal
        open={Boolean(detailEntry)}
        onClose={() => setDetailEntry(null)}
        title={detailEntry ? `Ledger Entry · ${detailEntry.reference_number}` : 'Ledger Entry Details'}
        maxWidth="md"
      >
        {detailEntry && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3.5">
              <div>
                <p className="text-slate-500">Entry Date</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">{detailEntry.entry_date}</p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-0.5">
                  <StatusText status={detailEntry.status} />
                </div>
              </div>
              <div>
                <p className="text-slate-500">Source Module</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {detailEntry.source_type} #{detailEntry.source_id}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Payment Method</p>
                <p className="uppercase font-medium text-slate-900 mt-0.5">{detailEntry.payment_method.replace(/_/g, ' ')}</p>
              </div>
              <div>
                <p className="text-slate-500">Category / Head</p>
                <p className="font-medium text-slate-900 mt-0.5">{detailEntry.head_name}</p>
              </div>
              <div>
                <p className="text-slate-500">Party / Student</p>
                <p className="font-medium text-slate-900 mt-0.5">{detailEntry.party_name || '—'}</p>
              </div>
              <div>
                <p className="text-slate-500">Debit (Expense)</p>
                <p className="font-mono font-semibold text-rose-700 mt-0.5">{formatBDT(detailEntry.debit_amount)}</p>
              </div>
              <div>
                <p className="text-slate-500">Credit (Income)</p>
                <p className="font-mono font-semibold text-emerald-700 mt-0.5">{formatBDT(detailEntry.credit_amount)}</p>
              </div>
            </div>
            <div>
              <p className="text-slate-500 mb-1">Description / Narration</p>
              <p className="text-slate-800 bg-white border border-slate-200 rounded-md p-3">
                {detailEntry.description || 'No description provided.'}
              </p>
            </div>
            <div className="flex items-center justify-between text-slate-500 pt-1">
              <span>Posted by: {detailEntry.created_by_name || 'System'}</span>
              <span className="font-mono">
                Running Balance: <strong className="text-slate-900">{formatBDT(detailEntry.running_balance ?? 0)}</strong>
              </span>
            </div>
          </div>
        )}
      </Modal>

      <PrintReportModal
        isOpen={printOpen}
        onClose={() => setPrintOpen(false)}
        title="General Ledger Statement"
        subtitle={`Entry Type: ${entryType === 'all' ? 'All Entries' : entryType.replace(/_/g, ' ').toUpperCase()}`}
        institutionName={ledger.organization?.name || user?.organizationName || 'Institution'}
        institutionCode={ledger.organization?.code}
        institutionLogoUrl={ledger.organization?.logo_url}
        institutionAddress={ledger.organization?.address}
        institutionPhone={ledger.organization?.phone}
        dateRangeLabel={dateRangeLabel}
        generatedBy={user?.fullName}
        summaryItems={[
          { label: 'Opening Balance', value: formatBDT(ledger.openingBalance) },
          { label: 'Total Credit', value: formatBDT(ledger.totalCredit) },
          { label: 'Total Debit', value: formatBDT(ledger.totalDebit) },
          { label: 'Closing Balance', value: formatBDT(ledger.closingBalance) },
        ]}
        columns={[
          { key: 'date', label: 'Date', mono: true },
          { key: 'ref', label: 'Reference #', mono: true },
          { key: 'head', label: 'Category / Head' },
          { key: 'party', label: 'Party / Student' },
          { key: 'debit', label: 'Debit', align: 'right', mono: true },
          { key: 'credit', label: 'Credit', align: 'right', mono: true },
          { key: 'balance', label: 'Running Balance', align: 'right', mono: true },
          { key: 'status', label: 'Status' },
        ]}
        rows={ledger.entries.map((r) => ({
          date: r.entry_date,
          ref: r.reference_number,
          head: r.head_name,
          party: r.party_name || '—',
          debit: Number(r.debit_amount) > 0 ? formatBDT(r.debit_amount) : '—',
          credit: Number(r.credit_amount) > 0 ? formatBDT(r.credit_amount) : '—',
          balance: formatBDT(r.running_balance ?? 0),
          status: r.status.toUpperCase(),
        }))}
      />
    </div>
  );
}
