'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  Banknote,
  Briefcase,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  Lock,
  MinusCircle,
  Plus,
  Printer,
  RotateCcw,
  Users,
  Wallet,
} from 'lucide-react';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { PrintReportModal } from '../ui/PrintReportModal';
import { StatusText } from '../ui/StatusText';
import { EmployeeServiceBook } from './EmployeeServiceBook';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToExcelXlsx } from '../../lib/excel';
import { downloadTableReportPdf } from '../../lib/pdf';

export type SalarySubTabId = 'profiles' | 'sheets' | 'distribution' | 'deductions' | 'payments' | 'increments';

interface StaffSalaryProfile {
  user_id: number;
  full_name: string;
  email: string;
  login_user_id?: string;
  mobile?: string;
  user_status: string;
  role: string;
  role_display?: string;
  salary_profile_id?: number;
  designation: string;
  joining_date: string;
  basic_salary: number;
  employment_status: string;
  employee_code?: string;
}

interface SalarySheet {
  id: number;
  salary_month: number;
  salary_year: number;
  status: string;
  total_employees: number;
  total_basic_salary: number;
  total_deduction: number;
  total_net_payable: number;
  prepared_by_name?: string;
  finalized_by_name?: string;
}

interface MonthlySalaryRecord {
  id: number;
  salary_sheet_id: number;
  staff_user_id: number;
  salary_month: number;
  salary_year: number;
  basic_salary: number;
  total_deduction: number;
  net_payable: number;
  payment_status: string;
  payment_date?: string;
  payment_method?: string;
  staff_name: string;
  staff_email: string;
  staff_mobile?: string;
  employee_code?: string;
  department?: string;
  designation: string;
  joining_date: string;
  role: string;
}

interface SalaryDeduction {
  id: number;
  staff_user_id: number;
  staff_name?: string;
  staff_email?: string;
  designation?: string;
  salary_payment_status?: string;
  salary_month: number;
  salary_year: number;
  deduction_amount: number;
  deduction_reason: string;
  applied_by_name?: string;
  applied_by_role?: string;
  applied_at?: string;
}

interface SalaryPaymentHistoryRow {
  id: number;
  salary_record_id: number;
  staff_user_id: number;
  staff_name: string;
  staff_email?: string;
  designation: string;
  salary_month: number;
  salary_year: number;
  basic_salary: number;
  total_deduction: number;
  net_payable: number;
  paid_amount: number;
  payment_date: string;
  payment_method: string;
  processed_by_name?: string;
  status: string;
}

interface SalaryIncrement {
  id: number;
  staff_user_id: number;
  staff_name: string;
  designation: string;
  current_salary: number;
  increment_amount: number;
  proposed_salary: number;
  reason: string;
  effective_date: string;
  status: string;
  rejection_reason?: string;
  prepared_by_name?: string;
  approved_by_name?: string;
}

interface StaffSalaryHistoryPayload {
  profile: {
    user_id: number;
    full_name: string;
    email: string;
    mobile?: string;
    role: string;
    designation: string;
    joining_date?: string;
    basic_salary?: number;
    employment_status?: string;
  };
  salaryHistory: Array<{
    id: number;
    previous_salary: number;
    new_salary: number;
    change_type: string;
    effective_date: string;
    reason: string;
    changed_by_name?: string;
    created_at?: string;
  }>;
  monthlyRecords: Array<{
    id: number;
    salary_month: number;
    salary_year: number;
    basic_salary: number;
    total_deduction: number;
    net_payable: number;
    payment_status: string;
    payment_date?: string;
    payment_method?: string;
    sheet_status: string;
    processed_by_name?: string;
  }>;
  deductions: SalaryDeduction[];
}

interface PersonalSalaryData {
  profile: {
    user_id: number;
    full_name: string;
    email: string;
    designation: string;
    joining_date: string;
    basic_salary: number;
    employment_status: string;
  };
  records: Array<{
    id: number;
    salary_month: number;
    salary_year: number;
    basic_salary: number;
    total_deduction: number;
    net_payable: number;
    payment_status: string;
    payment_date?: string;
    payment_method?: string;
    sheet_status: string;
  }>;
  deductions: SalaryDeduction[];
  history: Array<{
    id: number;
    previous_salary: number;
    new_salary: number;
    change_type: string;
    effective_date: string;
    reason: string;
    changed_by_name?: string;
  }>;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatBDT(amount: number | string | null | undefined): string {
  return `৳${Number(amount ?? 0).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface StaffSalaryManagementModuleProps {
  mode?: 'admin' | 'accountant' | 'staff';
  embedded?: boolean;
  externalSubTab?: SalarySubTabId;
  hideSubTabs?: boolean;
}

export function StaffSalaryManagementModule({
  mode = 'admin',
  embedded = false,
  externalSubTab,
  hideSubTabs = false,
}: StaffSalaryManagementModuleProps) {
  const { user, addToast } = useAuth();
  const { logoUrl } = useUiConfig();
  const isAdminOrAcademic = mode === 'admin';
  const isAccountant = mode === 'accountant';
  const isStaffPersonal = mode === 'staff';

  const [subTab, setSubTab] = useState<SalarySubTabId>(externalSubTab || 'profiles');

  useEffect(() => {
    if (externalSubTab) {
      setSubTab(externalSubTab);
    }
  }, [externalSubTab]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [staffList, setStaffList] = useState<StaffSalaryProfile[]>([]);
  const [salarySheets, setSalarySheets] = useState<SalarySheet[]>([]);
  const [deductionsList, setDeductionsList] = useState<SalaryDeduction[]>([]);
  const [paymentHistory, setPaymentHistory] = useState<SalaryPaymentHistoryRow[]>([]);
  const [increments, setIncrements] = useState<SalaryIncrement[]>([]);
  const [personalData, setPersonalData] = useState<PersonalSalaryData | null>(null);
  const [canViewServiceBook, setCanViewServiceBook] = useState(isAdminOrAcademic);
  const [serviceBookTarget, setServiceBookTarget] = useState<StaffSalaryProfile | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [filterMonth, setFilterMonth] = useState<string>('all');
  const [filterStaffId, setFilterStaffId] = useState<string>('all');

  // Selected sheet for records & distribution
  const [activeSheetId, setActiveSheetId] = useState<number | null>(null);
  const activeSheetIdRef = useRef<number | null>(null);
  const [sheetRecords, setSheetRecords] = useState<MonthlySalaryRecord[]>([]);
  const [sheetDeductions, setSheetDeductions] = useState<SalaryDeduction[]>([]);
  const [selectedSheetMeta, setSelectedSheetMeta] = useState<SalarySheet | null>(null);
  const [distributionSearch, setDistributionSearch] = useState('');
  const [distributionDepartment, setDistributionDepartment] = useState('all');
  const [selectedRecordIds, setSelectedRecordIds] = useState<number[]>([]);
  const [paymentMethod, setPaymentMethod] = useState('cash');

  // Print preview modal for salary sheet
  const [printOpen, setPrintOpen] = useState(false);

  // Individual staff history modal
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPayload, setHistoryPayload] = useState<StaffSalaryHistoryPayload | null>(null);

  // Edit profile modal
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffSalaryProfile | null>(null);
  const [formDesignation, setFormDesignation] = useState('');
  const [formIsOthersRole, setFormIsOthersRole] = useState(false);
  const [formCustomDesignation, setFormCustomDesignation] = useState('');
  const [formJoiningDate, setFormJoiningDate] = useState(new Date().toISOString().slice(0, 10));
  const [formBasicSalary, setFormBasicSalary] = useState('15000');
  const [formEmploymentStatus, setFormEmploymentStatus] = useState('active');

  // Prepare sheet modal
  const [prepareModalOpen, setPrepareModalOpen] = useState(false);
  const [prepareMonth, setPrepareMonth] = useState(new Date().getMonth() + 1);
  const [prepareYear, setPrepareYear] = useState(new Date().getFullYear());

  // Apply deduction modal
  const [deductionModalOpen, setDeductionModalOpen] = useState(false);
  const [deductionStaffUserId, setDeductionStaffUserId] = useState<number>(0);
  const [deductionMonth, setDeductionMonth] = useState(new Date().getMonth() + 1);
  const [deductionYear, setDeductionYear] = useState(new Date().getFullYear());
  const [deductionAmount, setDeductionAmount] = useState('');
  const [deductionReason, setDeductionReason] = useState('');

  // Increment modal + reject modal
  const [incrementModalOpen, setIncrementModalOpen] = useState(false);
  const [incrementStaffUserId, setIncrementStaffUserId] = useState<number>(0);
  const [incrementAmount, setIncrementAmount] = useState('');
  const [incrementEffectiveDate, setIncrementEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [incrementReason, setIncrementReason] = useState('');
  const [rejectIncrementTarget, setRejectIncrementTarget] = useState<SalaryIncrement | null>(null);
  const [rejectReasonText, setRejectReasonText] = useState('');

  // Confirm dialogs (no window.confirm)
  const [finalizeConfirmSheetId, setFinalizeConfirmSheetId] = useState<number | null>(null);
  const [markPaidConfirmOpen, setMarkPaidConfirmOpen] = useState(false);

  const loadSheetDetails = useCallback(
    async (sheetId: number): Promise<{ sheet: SalarySheet; records: MonthlySalaryRecord[] } | null> => {
      activeSheetIdRef.current = sheetId;
      setActiveSheetId(sheetId);
      try {
        const res = await apiFetch<{
          sheet: SalarySheet;
          records: MonthlySalaryRecord[];
          deductions: SalaryDeduction[];
        }>(`/api/org/salary-sheets/${sheetId}/records`);
        setSelectedSheetMeta(res.sheet);
        setSheetRecords(res.records || []);
        setSheetDeductions(res.deductions || []);
        setSelectedRecordIds([]);
        return { sheet: res.sheet, records: res.records || [] };
      } catch (err) {
        addToast('error', 'Failed to load salary sheet records', err instanceof ApiError ? err.message : undefined);
        return null;
      }
    },
    [addToast]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (isStaffPersonal) {
        const res = await apiFetch<PersonalSalaryData>('/api/staff/my-salary');
        setPersonalData(res);
      } else {
        const dedQs = new URLSearchParams({ year: String(selectedYear) });
        if (filterMonth !== 'all') dedQs.set('month', filterMonth);
        if (filterStaffId !== 'all') dedQs.set('staffUserId', filterStaffId);

        const [staffRes, sheetsRes, dedRes, payRes, incRes] = await Promise.all([
          apiFetch<{ staff: StaffSalaryProfile[]; permissions?: { canViewServiceBook?: boolean } }>('/api/org/staff-salaries'),
          apiFetch<{ sheets: SalarySheet[] }>(`/api/org/salary-sheets?year=${selectedYear}`),
          apiFetch<{ deductions: SalaryDeduction[] }>(`/api/org/salary-deductions?${dedQs.toString()}`),
          apiFetch<{ payments: SalaryPaymentHistoryRow[] }>(`/api/org/salary-payment-history?${dedQs.toString()}`),
          apiFetch<{ increments: SalaryIncrement[] }>('/api/org/salary-increments'),
        ]);
        const nextSheets = sheetsRes.sheets || [];
        setStaffList(staffRes.staff || []);
        setCanViewServiceBook(
          isAdminOrAcademic || Boolean(staffRes.permissions?.canViewServiceBook)
        );
        setSalarySheets(nextSheets);
        setDeductionsList(dedRes.deductions || []);
        setPaymentHistory(payRes.payments || []);
        setIncrements(incRes.increments || []);

        if (nextSheets.length > 0) {
          const currentActiveId = activeSheetIdRef.current;
          const targetSheetId =
            currentActiveId && nextSheets.some((s) => s.id === currentActiveId) ? currentActiveId : nextSheets[0].id;
          await loadSheetDetails(targetSheetId);
        } else {
          activeSheetIdRef.current = null;
          setActiveSheetId(null);
          setSelectedSheetMeta(null);
          setSheetRecords([]);
          setSheetDeductions([]);
        }
      }
    } catch (err) {
      addToast('error', 'Failed to load salary management data', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [isStaffPersonal, isAdminOrAcademic, selectedYear, filterMonth, filterStaffId, loadSheetDetails, addToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openStaffHistory = async (staffUserId: number) => {
    setHistoryModalOpen(true);
    setHistoryLoading(true);
    setHistoryPayload(null);
    try {
      const res = await apiFetch<StaffSalaryHistoryPayload>(`/api/org/staff-salaries/${staffUserId}/history`);
      setHistoryPayload(res);
    } catch (err) {
      addToast('error', 'Failed to load staff salary history', err instanceof ApiError ? err.message : undefined);
      setHistoryModalOpen(false);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    const finalDesignation =
      formIsOthersRole && formCustomDesignation.trim() ? formCustomDesignation.trim() : formDesignation;
    const finalSalary = editingStaff.salary_profile_id ? Number(editingStaff.basic_salary ?? 0) : Number(formBasicSalary);
    setSaving(true);
    try {
      await apiFetch('/api/org/staff-salaries', {
        method: 'POST',
        body: JSON.stringify({
          userId: editingStaff.user_id,
          designation: finalDesignation,
          joiningDate: formJoiningDate,
          basicSalary: finalSalary,
          employmentStatus: formEmploymentStatus,
        }),
      });
      addToast('success', 'Staff salary profile saved');
      setProfileModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to save salary profile', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handlePrepareSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/salary-sheets/prepare', {
        method: 'POST',
        body: JSON.stringify({ month: prepareMonth, year: prepareYear }),
      });
      addToast('success', 'Monthly salary sheet prepared');
      setPrepareModalOpen(false);
      setSelectedYear(prepareYear);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to prepare salary sheet', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmFinalizeSheet = async () => {
    if (!finalizeConfirmSheetId) return;
    const sheetId = finalizeConfirmSheetId;
    setSaving(true);
    try {
      await apiFetch(`/api/org/salary-sheets/${sheetId}/finalize`, { method: 'POST' });
      addToast('success', 'Salary sheet finalized', 'Now ready for accountant distribution.');
      setFinalizeConfirmSheetId(null);
      await loadData();
      if (activeSheetId === sheetId) await loadSheetDetails(sheetId);
    } catch (err) {
      addToast('error', 'Failed to finalize salary sheet', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyDeduction = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/salary-deductions', {
        method: 'POST',
        body: JSON.stringify({
          staffUserId: deductionStaffUserId,
          month: deductionMonth,
          year: deductionYear,
          deductionAmount: Number(deductionAmount),
          deductionReason,
        }),
      });
      addToast('success', 'Salary deduction applied');
      setDeductionModalOpen(false);
      setDeductionAmount('');
      setDeductionReason('');
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to apply deduction', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateIncrement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/salary-increments', {
        method: 'POST',
        body: JSON.stringify({
          staffUserId: incrementStaffUserId,
          incrementAmount: Number(incrementAmount),
          effectiveDate: incrementEffectiveDate,
          reason: incrementReason,
        }),
      });
      addToast('success', 'Salary increment proposal submitted');
      setIncrementModalOpen(false);
      setIncrementAmount('');
      setIncrementReason('');
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to create increment proposal', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleApproveIncrement = async (incrementId: number, action: 'approve' | 'reject', rejectionReason = '') => {
    setSaving(true);
    try {
      await apiFetch(`/api/org/salary-increments/${incrementId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ action, rejectionReason }),
      });
      addToast('success', action === 'approve' ? 'Increment approved and applied' : 'Increment proposal rejected');
      setRejectIncrementTarget(null);
      setRejectReasonText('');
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to process increment', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmMarkPaid = async () => {
    if (!activeSheetId || selectedRecordIds.length === 0) return;
    setSaving(true);
    try {
      await apiFetch(`/api/org/salary-sheets/${activeSheetId}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify({ recordIds: selectedRecordIds, paymentMethod }),
      });
      addToast('success', 'Selected salary records marked as Paid');
      setMarkPaidConfirmOpen(false);
      await loadSheetDetails(activeSheetId);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to process salary distribution', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const exportSalarySheetPdf = async (sheet: SalarySheet) => {
    let recordsToExport = sheetRecords;
    let sheetToExport = sheet;
    if (activeSheetId !== sheet.id || sheetRecords.length === 0) {
      const loaded = await loadSheetDetails(sheet.id);
      if (loaded) {
        recordsToExport = loaded.records;
        sheetToExport = loaded.sheet;
      }
    }
    const monthLabel = `${MONTH_NAMES[sheetToExport.salary_month - 1]} ${sheetToExport.salary_year}`;
    await downloadTableReportPdf({
      filename: `Salary-Sheet-${sheetToExport.salary_month}-${sheetToExport.salary_year}`,
      title: `Monthly Salary Sheet — ${monthLabel}`,
      subtitle: `Status: ${sheetToExport.status.replace(/_/g, ' ').toUpperCase()} · Distribution & Signature Register`,
      institutionName: user?.organizationName || 'Educational Institution',
      institutionCode: user?.organizationCode || undefined,
      institutionLogoUrl: logoUrl || undefined,
      dateRangePrefix: 'Salary Period',
      dateRangeLabel: monthLabel,
      totalRecordsLabel: 'Total Staff',
      totalCount: recordsToExport.length,
      generatedBy: user?.fullName,
      columns: [
        { key: 'sl', label: 'SL' },
        { key: 'staff_name', label: 'Staff Name' },
        { key: 'designation', label: 'Designation' },
        { key: 'joining_date', label: 'Joining Date' },
        { key: 'basic_salary', label: 'Monthly Salary (BDT)', align: 'right' },
        { key: 'total_deduction', label: 'Deduction (BDT)', align: 'right' },
        { key: 'net_payable', label: 'Net Payable (BDT)', align: 'right' },
        { key: 'payment_status', label: 'Status', align: 'center' },
        { key: 'signature', label: 'Signature', align: 'center' },
      ],
      rows: recordsToExport.map((r, idx) => ({
        sl: String(idx + 1).padStart(2, '0'),
        staff_name: r.staff_name,
        designation: r.designation,
        joining_date: r.joining_date || '—',
        basic_salary: Number(r.basic_salary).toLocaleString('en-BD'),
        total_deduction: Number(r.total_deduction).toLocaleString('en-BD'),
        net_payable: Number(r.net_payable).toLocaleString('en-BD'),
        payment_status: r.payment_status.toUpperCase(),
        signature: r.payment_status === 'paid' ? 'Paid' : '____________',
      })),
      summaryItems: [
        { label: 'Total Staff', value: String(sheetToExport.total_employees) },
        { label: 'Total Monthly Salary', value: formatBDT(sheetToExport.total_basic_salary) },
        { label: 'Total Deduction', value: formatBDT(sheetToExport.total_deduction) },
        { label: 'Total Net Payable', value: formatBDT(sheetToExport.total_net_payable) },
      ],
      footerNote: `Prepared By: ________________    Accounts Officer: ________________    Authorized Signature: ________________`,
    });
  };

  const exportSalarySheetExcel = async (sheet: SalarySheet) => {
    let recordsToExport = sheetRecords;
    let sheetToExport = sheet;
    if (activeSheetId !== sheet.id || sheetRecords.length === 0) {
      const loaded = await loadSheetDetails(sheet.id);
      if (loaded) {
        recordsToExport = loaded.records;
        sheetToExport = loaded.sheet;
      }
    }
    exportToExcelXlsx({
      filename: `Salary-Sheet-${sheetToExport.salary_month}-${sheetToExport.salary_year}`,
      sheetName: `Salary ${MONTH_NAMES[sheetToExport.salary_month - 1]} ${sheetToExport.salary_year}`,
      title: `${user?.organizationName || 'Institution'} — Monthly Salary Sheet (${MONTH_NAMES[sheetToExport.salary_month - 1]} ${sheetToExport.salary_year})`,
      subtitle: `Total Basic: ${formatBDT(sheetToExport.total_basic_salary)} | Total Deduction: ${formatBDT(sheetToExport.total_deduction)} | Net Payable: ${formatBDT(sheetToExport.total_net_payable)}`,
      columns: [
        'SL',
        'Staff Name',
        'Designation',
        'Joining Date',
        'Monthly Salary (BDT)',
        'Deduction (BDT)',
        'Net Payable (BDT)',
        'Payment Status',
        'Payment Date',
        'Payment Method',
      ],
      rows: recordsToExport.map((r, idx) => [
        idx + 1,
        r.staff_name,
        r.designation,
        r.joining_date || '—',
        Number(r.basic_salary),
        Number(r.total_deduction),
        Number(r.net_payable),
        r.payment_status.toUpperCase(),
        r.payment_date || '—',
        r.payment_method || '—',
      ]),
      numericColumns: [4, 5, 6],
    });
    addToast('success', 'Excel Export Ready', 'Monthly salary sheet downloaded.');
  };

  const exportPaymentHistoryExcel = () => {
    exportToExcelXlsx({
      filename: `Salary-Payment-History-${selectedYear}`,
      sheetName: 'Salary Payments',
      title: `${user?.organizationName || 'Institution'} — Salary Payment History (${selectedYear})`,
      subtitle: `Total Payments: ${paymentHistory.length}`,
      columns: [
        'Payment Date',
        'Staff Name',
        'Designation',
        'Salary Period',
        'Monthly Salary (BDT)',
        'Deduction (BDT)',
        'Paid Amount (BDT)',
        'Method',
        'Processed By',
        'Status',
      ],
      rows: paymentHistory.map((p) => [
        p.payment_date,
        p.staff_name,
        p.designation,
        `${MONTH_NAMES[p.salary_month - 1]} ${p.salary_year}`,
        Number(p.basic_salary),
        Number(p.total_deduction),
        Number(p.paid_amount),
        p.payment_method.toUpperCase(),
        p.processed_by_name || '—',
        p.status.toUpperCase(),
      ]),
      numericColumns: [4, 5, 6],
    });
    addToast('success', 'Excel Export Ready', 'Salary payment history downloaded.');
  };

  // =========================================================================
  // STAFF PERSONAL PORTAL VIEW (Teachers & Others role)
  // =========================================================================
  if (isStaffPersonal) {
    if (loading) {
      return (
        <div className="space-y-6">
          <div className="h-40 bg-white border border-slate-200 rounded-lg animate-pulse" />
        </div>
      );
    }
    const prof = personalData?.profile;
    return (
      <div className="space-y-6 max-w-5xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">My Employment &amp; Salary History</h1>
            <p className="text-sm text-slate-500 mt-1">
              Personal designation, monthly salary profile, payment status, and deduction history.
            </p>
          </div>
          <StatusText status={prof?.employment_status || 'active'} />
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 text-sm">
            <div>
              <p className="text-xs text-slate-500">Staff Name</p>
              <p className="font-semibold text-slate-900 mt-0.5">{prof?.full_name}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Designation / Position</p>
              <p className="font-medium text-slate-900 mt-0.5">{prof?.designation}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Joining Date</p>
              <p className="font-mono tabular-nums text-slate-900 mt-0.5">{prof?.joining_date}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Current Monthly Salary</p>
              <p className="font-mono font-semibold text-blue-700 tabular-nums text-lg mt-0.5">
                {formatBDT(prof?.basic_salary ?? 0)}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Monthly Salary History</h2>
          {personalData?.records.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-slate-900">No monthly salary records issued yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Monthly salary records will appear here once prepared by the administration.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-2.5">Salary Month</th>
                    <th className="px-4 py-2.5 text-right">Monthly Salary (BDT)</th>
                    <th className="px-4 py-2.5 text-right">Deduction</th>
                    <th className="px-4 py-2.5 text-right">Net Payable</th>
                    <th className="px-4 py-2.5 text-center">Payment Status</th>
                    <th className="px-4 py-2.5">Payment Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {personalData?.records.map((rec) => (
                    <tr key={rec.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {MONTH_NAMES[rec.salary_month - 1]} {rec.salary_year}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                        {formatBDT(rec.basic_salary)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-700">
                        {rec.total_deduction > 0 ? `-${formatBDT(rec.total_deduction)}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatBDT(rec.net_payable)}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <StatusText status={rec.payment_status} />
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-500">
                        {rec.payment_status === 'paid' ? (
                          <span>
                            Paid via <strong className="capitalize">{rec.payment_method || 'cash'}</strong> on{' '}
                            {rec.payment_date || '—'}
                          </span>
                        ) : (
                          <span className="text-amber-700">Unpaid / Awaiting distribution</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {personalData?.deductions && personalData.deductions.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Deduction Records &amp; Explanations</h2>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5">Mandatory Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {personalData.deductions.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        {MONTH_NAMES[d.salary_month - 1]} {d.salary_year}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-rose-700 font-semibold">
                        -{formatBDT(d.deduction_amount)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{d.deduction_reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {personalData?.history && personalData.history.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Salary Revision History</h2>
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="px-4 py-2.5">Effective Date</th>
                    <th className="px-4 py-2.5">Change Type</th>
                    <th className="px-4 py-2.5 text-right">Previous Salary</th>
                    <th className="px-4 py-2.5 text-right">Updated Salary</th>
                    <th className="px-4 py-2.5">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {personalData.history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{h.effective_date}</td>
                      <td className="px-4 py-2.5 capitalize text-slate-700">{h.change_type}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                        {formatBDT(h.previous_salary)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatBDT(h.new_salary)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{h.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // ADMIN / ACADEMIC ADMIN / ACCOUNTANT VIEW (Matches Accounts & Fees UI)
  // =========================================================================
  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffList.filter((s) => {
      const matchSearch =
        !q ||
        s.full_name.toLowerCase().includes(q) ||
        s.designation.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        (s.login_user_id && s.login_user_id.toLowerCase().includes(q)) ||
        (s.employee_code && s.employee_code.toLowerCase().includes(q));
      const matchRole = roleFilter === 'all' || s.role === roleFilter;
      const effStatus = s.employment_status || s.user_status;
      const matchStatus = statusFilter === 'all' || effStatus === statusFilter;
      return matchSearch && matchRole && matchStatus;
    });
  }, [staffList, search, roleFilter, statusFilter]);

  const kpis = useMemo(() => {
    const activeStaff = staffList.filter((s) => (s.employment_status || s.user_status) === 'active');
    const monthlyPayroll = activeStaff.reduce((sum, s) => sum + Number(s.basic_salary || 0), 0);
    const totalPaidYear = paymentHistory.reduce((sum, p) => sum + Number(p.paid_amount || 0), 0);
    const pendingIncrements = increments.filter((i) => i.status === 'pending_approval').length;
    return {
      totalStaff: staffList.length,
      activeCount: activeStaff.length,
      monthlyPayroll,
      totalPaidYear,
      pendingIncrements,
    };
  }, [staffList, paymentHistory, increments]);

  const staffColumns: ColumnDef<StaffSalaryProfile>[] = [
    {
      key: 'full_name',
      header: 'Staff & Teacher',
      render: (row) => (
        <div>
          <p className="font-medium text-slate-900">{row.full_name}</p>
          <p className="text-xs text-slate-500">
            {row.employee_code ? `${row.employee_code} · ` : ''}
            {row.email || (row.login_user_id ? `ID: ${row.login_user_id}` : '')}
            {row.mobile ? ` · ${row.mobile}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'designation',
      header: 'Role & Designation',
      render: (row) => (
        <div>
          <p className="font-medium text-slate-900">{row.designation}</p>
          <p className="text-xs text-slate-500 capitalize">
            {row.role_display || row.role.replace(/_/g, ' ')}
          </p>
        </div>
      ),
    },
    {
      key: 'joining_date',
      header: 'Joining Date',
      render: (row) => <span className="font-mono text-xs tabular-nums text-slate-700">{row.joining_date || '—'}</span>,
    },
    {
      key: 'basic_salary',
      header: 'Monthly Salary (BDT)',
      align: 'right',
      render: (row) => (
        <span className="font-mono font-semibold tabular-nums text-slate-900">
          {formatBDT(row.basic_salary)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusText status={row.employment_status || row.user_status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => openStaffHistory(row.user_id)}
            title="View Salary History"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>History</span>
          </button>
          {(isAdminOrAcademic || canViewServiceBook) && (
            <button
              type="button"
              onClick={() => setServiceBookTarget(row)}
              title="Open Employee Service Book"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Service Book</span>
            </button>
          )}
          {isAdminOrAcademic && !row.salary_profile_id && (
            <button
              type="button"
              onClick={() => {
                setEditingStaff(row);
                const isOthers = row.role === 'others';
                setFormIsOthersRole(isOthers);
                setFormDesignation(row.designation);
                setFormCustomDesignation(isOthers ? row.designation : '');
                setFormJoiningDate(row.joining_date || new Date().toISOString().slice(0, 10));
                setFormBasicSalary(String(row.basic_salary ?? 0));
                setFormEmploymentStatus(row.employment_status || 'active');
                setProfileModalOpen(true);
              }}
              className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
            >
              Assign Initial Salary
            </button>
          )}
        </div>
      ),
    },
  ];

  const deductionColumns: ColumnDef<SalaryDeduction>[] = [
    {
      key: 'staff',
      header: 'Staff Member',
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900">{d.staff_name || `User #${d.staff_user_id}`}</p>
          <p className="text-xs text-slate-500">{d.designation || 'Staff'}</p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Salary Period',
      render: (d) => (
        <span className="font-medium text-slate-800">
          {MONTH_NAMES[d.salary_month - 1]} {d.salary_year}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Deduction Amount',
      align: 'right',
      render: (d) => (
        <span className="font-mono font-semibold tabular-nums text-rose-700">
          -{formatBDT(d.deduction_amount)}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Mandatory Reason',
      render: (d) => <span className="text-xs text-slate-700">{d.deduction_reason}</span>,
    },
    {
      key: 'applied_by',
      header: 'Applied By',
      render: (d) => (
        <div>
          <p className="text-xs font-medium text-slate-800">{d.applied_by_name || '—'}</p>
          <p className="text-[11px] text-slate-500 capitalize">
            {d.applied_by_role || ''} {d.applied_at ? `· ${d.applied_at.slice(0, 10)}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Record Status',
      render: (d) => <StatusText status={d.salary_payment_status || 'unpaid'} />,
    },
  ];

  const paymentColumns: ColumnDef<SalaryPaymentHistoryRow>[] = [
    {
      key: 'date',
      header: 'Payment Date',
      render: (p) => <span className="font-mono text-xs tabular-nums text-slate-900">{p.payment_date}</span>,
    },
    {
      key: 'staff',
      header: 'Staff Name & Designation',
      render: (p) => (
        <div>
          <p className="font-medium text-slate-900">{p.staff_name}</p>
          <p className="text-xs text-slate-500">{p.designation}</p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'Salary Month',
      render: (p) => (
        <span className="text-xs font-medium text-slate-800">
          {MONTH_NAMES[p.salary_month - 1]} {p.salary_year}
        </span>
      ),
    },
    {
      key: 'basic',
      header: 'Basic / Deduction',
      align: 'right',
      render: (p) => (
        <div className="text-right text-xs font-mono tabular-nums">
          <p className="text-slate-700">{formatBDT(p.basic_salary)}</p>
          {p.total_deduction > 0 && <p className="text-rose-700">-{formatBDT(p.total_deduction)}</p>}
        </div>
      ),
    },
    {
      key: 'paid_amount',
      header: 'Net Paid',
      align: 'right',
      render: (p) => (
        <span className="font-mono font-semibold tabular-nums text-emerald-700">
          {formatBDT(p.paid_amount)}
        </span>
      ),
    },
    {
      key: 'method',
      header: 'Method & Processed By',
      render: (p) => (
        <div>
          <p className="text-xs font-medium text-slate-800 capitalize">{p.payment_method}</p>
          <p className="text-[11px] text-slate-500">{p.processed_by_name || 'Accountant'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) => <StatusText status={p.status} />,
    },
  ];

  const subNavItems = useMemo(() => {
    return [
      { id: 'profiles' as SalarySubTabId, label: 'Staff Salary Records', count: staffList.length, icon: Users },
      { id: 'sheets' as SalarySubTabId, label: 'Monthly Sheet', count: salarySheets.length, icon: FileSpreadsheet },
      { id: 'distribution' as SalarySubTabId, label: 'Distribution', count: sheetRecords.length, icon: Wallet },
      { id: 'deductions' as SalarySubTabId, label: 'Deduction', count: deductionsList.length, icon: MinusCircle },
      { id: 'payments' as SalarySubTabId, label: 'Payment History', count: paymentHistory.length, icon: History },
      { id: 'increments' as SalarySubTabId, label: 'Salary Increment', count: increments.length, icon: ArrowUpRight },
    ];
  }, [
    staffList.length,
    salarySheets.length,
    sheetRecords.length,
    deductionsList.length,
    paymentHistory.length,
    increments.length,
  ]);

  const filteredSheetRecords = useMemo(() => {
    return sheetRecords.filter((rec) => {
      const q = distributionSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        rec.staff_name.toLowerCase().includes(q) ||
        (rec.employee_code && rec.employee_code.toLowerCase().includes(q)) ||
        String(rec.staff_user_id).includes(q);

      const matchDept =
        distributionDepartment === 'all' ||
        (rec.department && rec.department.toLowerCase() === distributionDepartment.toLowerCase());

      return matchSearch && matchDept;
    });
  }, [sheetRecords, distributionSearch, distributionDepartment]);

  const unpaidRecordsInActiveSheet = useMemo(
    () => filteredSheetRecords.filter((r) => r.payment_status !== 'paid'),
    [filteredSheetRecords]
  );

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Staff &amp; Teacher Salary Management</h1>
            <p className="text-sm text-slate-500 mt-1">
              Manage monthly salary records, payroll sheets, deductions, distributions, payment history, and increments.
            </p>
          </div>
        </div>
      )}

      {/* Redesigned Top Navigation Menu (Two Clean Horizontal Rows, No Horizontal Scrolling) */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-3 shadow-xs space-y-3">
        {/* First Row – Staff Salary Records (Aligned from the left side) */}
        {!hideSubTabs ? (
          <div className="flex flex-wrap items-center gap-2">
            {subNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = subTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSubTab(item.id)}
                  className={`inline-flex items-center gap-2 h-9 px-3.5 text-xs font-semibold rounded-lg border whitespace-nowrap transition-all duration-150 shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                      : 'bg-slate-50/80 hover:bg-slate-100/90 text-slate-700 hover:text-slate-900 border-slate-200/90 shadow-2xs hover:border-slate-300'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                  <span>{item.label}</span>
                  <span
                    className={`inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 transition-colors ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center gap-2 px-1">
            <h2 className="text-sm font-bold text-slate-900">
              {subNavItems.find((i) => i.id === subTab)?.label || 'Staff & Teacher Salary'}
            </h2>
          </div>
        )}

        {/* Second Row – Salary Processing (Three Evenly Spaced Menu Items) */}
        <div className="pt-2.5 border-t border-slate-100">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => setPrepareModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 border border-teal-700 hover:border-teal-800 rounded-lg shadow-xs transition-all duration-150 cursor-pointer active:scale-[0.99]"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Prepare Salary Sheet</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDeductionStaffUserId(0);
                setDeductionAmount('');
                setDeductionReason('');
                setDeductionModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 text-xs font-semibold text-rose-800 bg-rose-50/90 hover:bg-rose-100 border border-rose-200/90 hover:border-rose-300 rounded-lg shadow-2xs transition-all duration-150 cursor-pointer active:scale-[0.99]"
            >
              <MinusCircle className="w-4 h-4 text-rose-600 stroke-[2.2]" />
              <span>Apply Deduction</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIncrementStaffUserId(0);
                setIncrementAmount('');
                setIncrementReason('');
                setIncrementModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 text-xs font-semibold text-emerald-800 bg-emerald-50/90 hover:bg-emerald-100 border border-emerald-200/90 hover:border-emerald-300 rounded-lg shadow-2xs transition-all duration-150 cursor-pointer active:scale-[0.99]"
            >
              <ArrowUpRight className="w-4 h-4 text-emerald-700 stroke-[2.5]" />
              <span>Increment Proposal</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Summary Cards (Matching FinanceModule & IncomeExpenseSection) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Staff &amp; Faculty</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {loading ? '—' : kpis.totalStaff}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">{kpis.activeCount} active on payroll</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Monthly Payroll</span>
            <Banknote className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-blue-700 mt-2">
            {loading ? '—' : formatBDT(kpis.monthlyPayroll)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Active monthly salary commitment</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Disbursed ({selectedYear})</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
            {loading ? '—' : formatBDT(kpis.totalPaidYear)}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">{paymentHistory.length} salary payouts recorded</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Pending Increments / Sheets</span>
            <Award className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
            {loading ? '—' : salarySheets.length}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {salarySheets.length} sheets in {selectedYear} · {kpis.pendingIncrements} pending increments
          </p>
        </div>
      </div>

      {/* TAB 1: STAFF SALARY PROFILES */}
      {subTab === 'profiles' && (
        <div className="space-y-4">
          <DataTable
            data={filteredStaff}
            columns={staffColumns}
            keyExtractor={(r) => r.user_id}
            loading={loading}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search staff by name, designation, email, or employee code..."
            filters={
              <>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Roles</option>
                  <option value="teacher">Teacher</option>
                  <option value="accountant">Accountant</option>
                  <option value="academic_admin">Academic Admin</option>
                  <option value="org_admin">Institution Admin</option>
                  <option value="others">Others (Custom Staff)</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="terminated">Terminated</option>
                  <option value="resigned">Resigned</option>
                </select>
              </>
            }
            emptyTitle="No staff salary profiles found"
            emptyDescription="Create staff accounts in User & Roles or assign monthly salaries here."
          />
        </div>
      )}

      {/* TAB 2: MONTHLY SALARY SHEETS & DISTRIBUTION */}
      {subTab === 'sheets' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Monthly Salary Sheets ({selectedYear})
              </h2>
              <p className="text-xs text-slate-500">
                Prepare monthly payroll, review deductions, finalize sheets, export PDF/Excel, and mark salaries Paid.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-slate-600">Year:</label>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {salarySheets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-slate-900">No salary sheets prepared for {selectedYear}</p>
              <p className="text-xs text-slate-500 mt-1">
                {isAdminOrAcademic
                  ? 'Click "Prepare Salary Sheet" above to generate monthly payroll records.'
                  : 'Administrators have not prepared a monthly salary sheet for this year yet.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {salarySheets.map((sh) => {
                const isSelected = activeSheetId === sh.id;
                return (
                  <div
                    key={sh.id}
                    className={`bg-white border rounded-lg p-5 space-y-4 flex flex-col justify-between transition-colors ${
                      isSelected ? 'border-blue-700 ring-1 ring-blue-700/20' : 'border-slate-200'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-base font-semibold text-slate-900">
                          {MONTH_NAMES[sh.salary_month - 1]} {sh.salary_year}
                        </h3>
                        <StatusText status={sh.status} />
                      </div>
                      <p className="text-xs text-slate-500">{sh.total_employees} active staff members included</p>
                    </div>

                    <div className="space-y-1.5 py-2.5 border-t border-b border-slate-100 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Total Monthly Salary:</span>
                        <span className="font-mono font-medium text-slate-900">{formatBDT(sh.total_basic_salary)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Total Deductions:</span>
                        <span className="font-mono font-medium text-rose-700">-{formatBDT(sh.total_deduction)}</span>
                      </div>
                      <div className="flex justify-between font-semibold pt-1">
                        <span className="text-slate-900">Net Payable:</span>
                        <span className="font-mono text-blue-700">{formatBDT(sh.total_net_payable)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await loadSheetDetails(sh.id);
                          setSubTab('distribution');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
                      >
                        View &amp; Distribute
                      </button>
                      {isAdminOrAcademic && sh.status === 'prepared' && (
                        <button
                          type="button"
                          onClick={() => setFinalizeConfirmSheetId(sh.id)}
                          className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded transition-colors cursor-pointer"
                        >
                          Finalize
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => exportSalarySheetPdf(sh)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        title="Export Printable PDF"
                      >
                        <Download className="w-3 h-3" />
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => exportSalarySheetExcel(sh)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        title="Export Excel"
                      >
                        <FileSpreadsheet className="w-3 h-3" />
                        <span>Excel</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB: SALARY DISTRIBUTION */}
      {subTab === 'distribution' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Salary Payout &amp; Distribution
              </h2>
              <p className="text-xs text-slate-500">
                Process monthly salary payouts, apply deductions, and record disbursement methods.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">Year:</label>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900"
                >
                  {[2024, 2025, 2026, 2027, 2028].map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              {salarySheets.length > 0 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-600">Sheet:</label>
                  <select
                    value={activeSheetId || ''}
                    onChange={(e) => {
                      const id = Number(e.target.value);
                      if (id) loadSheetDetails(id);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900"
                  >
                    {salarySheets.map((sh) => (
                      <option key={sh.id} value={sh.id}>
                        {MONTH_NAMES[sh.salary_month - 1]} {sh.salary_year} ({sh.status.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {salarySheets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-slate-900">No salary sheets available for {selectedYear}</p>
              <p className="text-xs text-slate-500 mt-1">
                Please prepare a monthly salary sheet first before managing salary distribution.
              </p>
              <button
                type="button"
                onClick={() => setPrepareModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Prepare Salary Sheet</span>
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto flex-1">
                <input
                  type="text"
                  placeholder="Search by staff name or employee ID..."
                  value={distributionSearch}
                  onChange={(e) => setDistributionSearch(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 w-full sm:w-72"
                />
                <select
                  value={distributionDepartment}
                  onChange={(e) => setDistributionDepartment(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Departments</option>
                  {Array.from(new Set(sheetRecords.map((r) => r.department).filter(Boolean))).map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
                {(distributionSearch || distributionDepartment !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setDistributionSearch('');
                      setDistributionDepartment('all');
                    }}
                    className="text-xs text-blue-700 hover:underline cursor-pointer"
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            </div>
          )}

          {activeSheetId && selectedSheetMeta && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      Distribution Sheet: {MONTH_NAMES[selectedSheetMeta.salary_month - 1]}{' '}
                      {selectedSheetMeta.salary_year}
                    </h3>
                    <StatusText status={selectedSheetMeta.status} />
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select unpaid staff rows to process salary payout, apply deductions, or print the register.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportSalarySheetExcel(selectedSheetMeta)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Excel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => exportSalarySheetPdf(selectedSheetMeta)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Sheet</span>
                  </button>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  >
                    <option value="cash">Cash Payment</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="bKash">bKash / Mobile Wallet</option>
                    <option value="check">Cheque</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setMarkPaidConfirmOpen(true)}
                    disabled={selectedRecordIds.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Selected Paid ({selectedRecordIds.length})</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50/70 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="px-3 py-2.5 w-10 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all unpaid records"
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedRecordIds(unpaidRecordsInActiveSheet.map((r) => r.id));
                            } else {
                              setSelectedRecordIds([]);
                            }
                          }}
                          checked={
                            unpaidRecordsInActiveSheet.length > 0 &&
                            selectedRecordIds.length === unpaidRecordsInActiveSheet.length
                          }
                        />
                      </th>
                      <th className="px-3 py-2.5">SL</th>
                      <th className="px-3 py-2.5">Staff Name &amp; Designation</th>
                      <th className="px-3 py-2.5">Joining Date</th>
                      <th className="px-3 py-2.5 text-right">Monthly Salary (BDT)</th>
                      <th className="px-3 py-2.5 text-right">Deduction</th>
                      <th className="px-3 py-2.5 text-right">Net Payable</th>
                      <th className="px-3 py-2.5 text-center">Status</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSheetRecords.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-xs text-slate-500">
                          No distribution records match the selected search or department filter.
                        </td>
                      </tr>
                    ) : (
                      filteredSheetRecords.map((rec, idx) => (
                      <tr key={rec.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2.5 text-center">
                          {rec.payment_status !== 'paid' && (
                            <input
                              type="checkbox"
                              checked={selectedRecordIds.includes(rec.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedRecordIds([...selectedRecordIds, rec.id]);
                                } else {
                                  setSelectedRecordIds(selectedRecordIds.filter((id) => id !== rec.id));
                                }
                              }}
                            />
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-500">
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">{rec.staff_name}</p>
                          <p className="text-xs text-slate-500">
                            {rec.designation} {rec.employee_code ? `· ID: ${rec.employee_code}` : ''} {rec.department ? `· ${rec.department}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs text-slate-600">{rec.joining_date}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatBDT(rec.basic_salary)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700">
                          {rec.total_deduction > 0 ? `-${formatBDT(rec.total_deduction)}` : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatBDT(rec.net_payable)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <StatusText status={rec.payment_status} />
                          {rec.payment_status === 'paid' && rec.payment_date && (
                            <p className="text-[10px] text-slate-500 mt-0.5 font-mono">
                              {rec.payment_date} ({rec.payment_method})
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {rec.payment_status !== 'paid' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeductionStaffUserId(rec.staff_user_id);
                                  setDeductionMonth(selectedSheetMeta.salary_month);
                                  setDeductionYear(selectedSheetMeta.salary_year);
                                  setDeductionModalOpen(true);
                                }}
                                className="px-2 py-1 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded cursor-pointer"
                              >
                                Deduct
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openStaffHistory(rec.staff_user_id)}
                              className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                              title="View History"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {sheetDeductions.length > 0 && (
                <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/50 space-y-2">
                  <p className="text-xs font-semibold text-slate-800">
                    Deductions Applied for {MONTH_NAMES[selectedSheetMeta.salary_month - 1]} {selectedSheetMeta.salary_year}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                    {sheetDeductions.map((sd) => {
                      const staffMatch = sheetRecords.find((r) => r.staff_user_id === sd.staff_user_id);
                      return (
                        <div
                          key={sd.id}
                          className="bg-white border border-slate-200 rounded px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {staffMatch?.staff_name || `Staff #${sd.staff_user_id}`}
                            </p>
                            <p className="text-slate-500 truncate">{sd.deduction_reason}</p>
                          </div>
                          <span className="font-mono font-semibold text-rose-700 shrink-0">
                            -{formatBDT(sd.deduction_amount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SALARY DEDUCTION MANAGEMENT */}
      {subTab === 'deductions' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Calendar className="w-3.5 h-3.5 text-blue-700" />
              <span>Filter Deductions</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Months</option>
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={String(idx + 1)}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={filterStaffId}
                onChange={(e) => setFilterStaffId(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Staff Members</option>
                {staffList.map((s) => (
                  <option key={s.user_id} value={String(s.user_id)}>
                    {s.full_name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setFilterMonth('all');
                  setFilterStaffId('all');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          <DataTable
            data={deductionsList}
            columns={deductionColumns}
            keyExtractor={(d) => d.id}
            loading={loading}
            emptyTitle="No salary deductions recorded"
            emptyDescription="Click 'Apply Deduction' above to record a deduction with a mandatory explanation."
          />
        </div>
      )}

      {/* TAB 4: SALARY PAYMENT HISTORY */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                value={filterMonth}
                onChange={(e) => setFilterMonth(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Months</option>
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={String(idx + 1)}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={filterStaffId}
                onChange={(e) => setFilterStaffId(e.target.value)}
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Staff Members</option>
                {staffList.map((s) => (
                  <option key={s.user_id} value={String(s.user_id)}>
                    {s.full_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={exportPaymentHistoryExcel}
                disabled={paymentHistory.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                disabled={paymentHistory.length === 0}
                onClick={() =>
                  downloadTableReportPdf({
                    filename: `Salary-Payment-History-${selectedYear}`,
                    title: `Salary Payment History — ${selectedYear}`,
                    institutionName: user?.organizationName || 'Educational Institution',
                    institutionCode: user?.organizationCode || undefined,
                    institutionLogoUrl: logoUrl || undefined,
                    dateRangeLabel: `Year ${selectedYear}`,
                    generatedBy: user?.fullName,
                    columns: [
                      { key: 'date', label: 'Payment Date' },
                      { key: 'staff', label: 'Staff Name' },
                      { key: 'designation', label: 'Designation' },
                      { key: 'period', label: 'Salary Period' },
                      { key: 'paid', label: 'Net Paid (BDT)', align: 'right' },
                      { key: 'method', label: 'Method' },
                      { key: 'processed', label: 'Processed By' },
                    ],
                    rows: paymentHistory.map((p) => ({
                      date: p.payment_date,
                      staff: p.staff_name,
                      designation: p.designation,
                      period: `${MONTH_NAMES[p.salary_month - 1]} ${p.salary_year}`,
                      paid: Number(p.paid_amount).toLocaleString('en-BD'),
                      method: p.payment_method.toUpperCase(),
                      processed: p.processed_by_name || 'Accountant',
                    })),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </button>
            </div>
          </div>

          <DataTable
            data={paymentHistory}
            columns={paymentColumns}
            keyExtractor={(p) => p.id}
            loading={loading}
            emptyTitle="No salary payments recorded yet"
            emptyDescription="Disbursed salary payouts marked as Paid from Monthly Salary Sheets will appear here."
          />
        </div>
      )}

      {/* TAB 5: SALARY INCREMENT PROPOSALS */}
      {subTab === 'increments' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Salary Increment Proposals &amp; Approvals</h2>
                <p className="text-xs text-slate-500">
                  Approving an increment updates the employee&apos;s monthly salary and preserves a historical revision entry.
                </p>
              </div>
              {isAdminOrAcademic && (
                <button
                  type="button"
                  onClick={() => setIncrementModalOpen(true)}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                >
                  New Increment Proposal
                </button>
              )}
            </div>

            {increments.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-900">No salary increment proposals</p>
                <p className="text-xs text-slate-500 mt-1">
                  Create an increment proposal to revise an employee&apos;s monthly salary with an effective date.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="px-4 py-2.5">Staff Member</th>
                      <th className="px-4 py-2.5 text-right">Current Salary</th>
                      <th className="px-4 py-2.5 text-right">Increment</th>
                      <th className="px-4 py-2.5 text-right">Proposed Salary</th>
                      <th className="px-4 py-2.5">Reason &amp; Effective Date</th>
                      <th className="px-4 py-2.5 text-center">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {increments.map((inc) => (
                      <tr key={inc.id} className="hover:bg-slate-50/80">
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900">{inc.staff_name}</p>
                          <p className="text-xs text-slate-500">{inc.designation}</p>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatBDT(inc.current_salary)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                          +{formatBDT(inc.increment_amount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatBDT(inc.proposed_salary)}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <p className="text-slate-800">{inc.reason}</p>
                          <p className="text-slate-500 font-mono mt-0.5">Effective: {inc.effective_date}</p>
                          {inc.rejection_reason && (
                            <p className="text-rose-700 mt-0.5">Rejected: {inc.rejection_reason}</p>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <StatusText status={inc.status} />
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          {isAdminOrAcademic && inc.status === 'pending_approval' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApproveIncrement(inc.id, 'approve')}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectIncrementTarget(inc);
                                  setRejectReasonText('');
                                }}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400 font-mono">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Printable Salary Sheet Preview Modal */}
      {selectedSheetMeta && (
        <PrintReportModal
          isOpen={printOpen}
          onClose={() => setPrintOpen(false)}
          filename={`salary-sheet-${selectedSheetMeta.salary_year}-${String(selectedSheetMeta.salary_month).padStart(2, '0')}.pdf`}
          title={`Monthly Salary Sheet — ${MONTH_NAMES[selectedSheetMeta.salary_month - 1]} ${selectedSheetMeta.salary_year}`}
          subtitle={`Status: ${selectedSheetMeta.status.replace(/_/g, ' ').toUpperCase()} · Total Net Payable: ${formatBDT(selectedSheetMeta.total_net_payable)}`}
          institutionName={user?.organizationName || 'Educational Institution'}
          institutionLogoUrl={logoUrl || undefined}
          dateRangeLabel={`${MONTH_NAMES[selectedSheetMeta.salary_month - 1]} ${selectedSheetMeta.salary_year}`}
          generatedBy={user?.fullName}
          summaryItems={[
            { label: 'Total Staff', value: String(selectedSheetMeta.total_employees) },
            { label: 'Total Monthly Salary', value: formatBDT(selectedSheetMeta.total_basic_salary) },
            { label: 'Total Deduction', value: formatBDT(selectedSheetMeta.total_deduction) },
            { label: 'Total Net Payable', value: formatBDT(selectedSheetMeta.total_net_payable) },
          ]}
          columns={[
            { key: 'sl', label: 'SL', align: 'left', mono: true },
            { key: 'staff_name', label: 'Staff Name' },
            { key: 'designation', label: 'Designation' },
            { key: 'joining_date', label: 'Joining Date', mono: true },
            { key: 'basic_salary', label: 'Monthly Salary (BDT)', align: 'right', mono: true },
            { key: 'total_deduction', label: 'Deduction', align: 'right', mono: true },
            { key: 'net_payable', label: 'Net Payable', align: 'right', mono: true },
            { key: 'payment_status', label: 'Status', align: 'center' },
            { key: 'signature', label: 'Signature', align: 'center' },
          ]}
          rows={[
            ...sheetRecords.map((r, idx) => ({
              sl: String(idx + 1).padStart(2, '0'),
              staff_name: r.staff_name,
              designation: r.designation,
              joining_date: r.joining_date || '—',
              basic_salary: formatBDT(r.basic_salary),
              total_deduction: formatBDT(r.total_deduction),
              net_payable: formatBDT(r.net_payable),
              payment_status: r.payment_status.toUpperCase(),
              signature: r.payment_status === 'paid' ? 'Paid' : '____________',
            })),
            {
              sl: '—',
              staff_name: `TOTAL (${selectedSheetMeta.total_employees} Staff)`,
              designation: '',
              joining_date: '',
              basic_salary: formatBDT(selectedSheetMeta.total_basic_salary),
              total_deduction: formatBDT(selectedSheetMeta.total_deduction),
              net_payable: formatBDT(selectedSheetMeta.total_net_payable),
              payment_status: '',
              signature: '',
            },
          ]}
          footerNote="Prepared By: ________________    Accounts Officer: ________________    Authorized Signature: ________________"
        />
      )}

      {/* Individual Staff Salary History Modal */}
      <Modal
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title={historyPayload ? `Salary History: ${historyPayload.profile.full_name}` : 'Staff Salary History'}
        maxWidth="lg"
      >
        {historyLoading || !historyPayload ? (
          <div className="py-8 space-y-3">
            <div className="h-12 bg-slate-100 rounded animate-pulse" />
            <div className="h-32 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : (
          <div className="space-y-5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3.5">
              <div>
                <p className="text-slate-500">Designation</p>
                <p className="font-semibold text-slate-900 mt-0.5">{historyPayload.profile.designation}</p>
              </div>
              <div>
                <p className="text-slate-500">Joining Date</p>
                <p className="font-mono text-slate-900 mt-0.5">{historyPayload.profile.joining_date || '—'}</p>
              </div>
              <div>
                <p className="text-slate-500">Current Monthly Salary (BDT)</p>
                <p className="font-mono font-semibold text-blue-700 mt-0.5">
                  {formatBDT(historyPayload.profile.basic_salary ?? 0)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-0.5">
                  <StatusText status={historyPayload.profile.employment_status || 'active'} />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
                Salary Revision History
              </h3>
              {historyPayload.salaryHistory.length === 0 ? (
                <p className="text-slate-500 py-2">No salary revisions logged yet.</p>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="px-3 py-2">Effective Date</th>
                        <th className="px-3 py-2">Type</th>
                        <th className="px-3 py-2 text-right">Previous</th>
                        <th className="px-3 py-2 text-right">New Salary</th>
                        <th className="px-3 py-2">Reason &amp; By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {historyPayload.salaryHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="px-3 py-2 font-mono">{h.effective_date}</td>
                          <td className="px-3 py-2 capitalize">{h.change_type}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-500">
                            {formatBDT(h.previous_salary)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                            {formatBDT(h.new_salary)}
                          </td>
                          <td className="px-3 py-2">
                            <p className="text-slate-800">{h.reason || '—'}</p>
                            {h.changed_by_name && <p className="text-slate-400">By {h.changed_by_name}</p>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wider">
                Monthly Payroll &amp; Payment Records
              </h3>
              {historyPayload.monthlyRecords.length === 0 ? (
                <p className="text-slate-500 py-2">No monthly payroll records yet.</p>
              ) : (
                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="px-3 py-2">Period</th>
                        <th className="px-3 py-2 text-right">Monthly Salary</th>
                        <th className="px-3 py-2 text-right">Deduction</th>
                        <th className="px-3 py-2 text-right">Net Payable</th>
                        <th className="px-3 py-2 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {historyPayload.monthlyRecords.map((m) => (
                        <tr key={m.id}>
                          <td className="px-3 py-2 font-medium">
                            {MONTH_NAMES[m.salary_month - 1]} {m.salary_year}
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{formatBDT(m.basic_salary)}</td>
                          <td className="px-3 py-2 text-right font-mono text-rose-700">
                            {m.total_deduction > 0 ? `-${formatBDT(m.total_deduction)}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold">{formatBDT(m.net_payable)}</td>
                          <td className="px-3 py-2 text-center">
                            <StatusText status={m.payment_status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Staff Salary Profile Edit Modal */}
      <Modal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        title={editingStaff ? `Salary Profile: ${editingStaff.full_name}` : 'Staff Salary Profile'}
        description="Assign or update monthly salary (BDT), joining date, and designation. Previous history is preserved."
        maxWidth="md"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          {!formIsOthersRole ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Designation / Position</label>
              <input
                type="text"
                required
                value={formDesignation}
                onChange={(e) => setFormDesignation(e.target.value)}
                placeholder="e.g. Assistant Teacher, Accountant, Academic Admin"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Custom Designation / Position Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Clerk, Peon, Office Assistant, Security Guard, Receptionist"
                value={formCustomDesignation}
                onChange={(e) => setFormCustomDesignation(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Joining / Effective Date</label>
              <input
                type="date"
                required
                value={formJoiningDate}
                onChange={(e) => setFormJoiningDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Monthly Salary (BDT)</label>
                {editingStaff?.salary_profile_id && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                    <Lock className="w-3 h-3" /> Locked
                  </span>
                )}
              </div>
              <input
                type="number"
                min="0"
                step="100"
                required
                disabled={Boolean(editingStaff?.salary_profile_id)}
                readOnly={Boolean(editingStaff?.salary_profile_id)}
                value={formBasicSalary}
                onChange={(e) => setFormBasicSalary(e.target.value)}
                className={`w-full px-3 py-2 text-sm border rounded-md font-mono ${
                  editingStaff?.salary_profile_id
                    ? 'bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              />
              {editingStaff?.salary_profile_id && (
                <div className="mt-2 p-2.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1.5">
                  <p className="font-medium">
                    Staff salary records cannot be edited directly. Salary changes can only be made through the Deduction Process or Increment Proposal Process.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileModalOpen(false);
                        setDeductionStaffUserId(editingStaff.user_id);
                        setDeductionAmount('');
                        setDeductionReason('');
                        setDeductionModalOpen(true);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-rose-800 bg-rose-100 hover:bg-rose-200 rounded border border-rose-300 transition-colors cursor-pointer"
                    >
                      Apply Deduction
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileModalOpen(false);
                        setIncrementStaffUserId(editingStaff.user_id);
                        setIncrementAmount('');
                        setIncrementReason('');
                        setIncrementModalOpen(true);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 rounded border border-emerald-300 transition-colors cursor-pointer"
                    >
                      Propose Increment
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Employment Status</label>
            <select
              value={formEmploymentStatus}
              onChange={(e) => setFormEmploymentStatus(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="terminated">Terminated</option>
              <option value="resigned">Resigned</option>
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setProfileModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Salary Profile'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Prepare Monthly Salary Sheet Modal */}
      <Modal
        open={prepareModalOpen}
        onClose={() => setPrepareModalOpen(false)}
        title="Prepare Monthly Salary Sheet"
        description="Generate or recalculate monthly salary records for all active staff and teachers."
        maxWidth="sm"
      >
        <form onSubmit={handlePrepareSheet} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Salary Month</label>
            <select
              value={prepareMonth}
              onChange={(e) => setPrepareMonth(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              {MONTH_NAMES.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Salary Year</label>
            <select
              value={prepareYear}
              onChange={(e) => setPrepareYear(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              {[2024, 2025, 2026, 2027, 2028].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPrepareModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Generating...' : 'Generate Salary Sheet'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Apply Deduction Modal */}
      <Modal
        open={deductionModalOpen}
        onClose={() => setDeductionModalOpen(false)}
        title="Apply Salary Deduction"
        description="Apply a monthly salary deduction with a mandatory explanation. Monthly salary remains preserved."
        maxWidth="md"
      >
        <form onSubmit={handleApplyDeduction} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Select Staff Member *</label>
            <select
              required
              value={deductionStaffUserId || ''}
              onChange={(e) => setDeductionStaffUserId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              <option value="">Select staff member...</option>
              {staffList.map((st) => (
                <option key={st.user_id} value={st.user_id}>
                  {st.full_name} ({st.designation}) — Basic: {formatBDT(st.basic_salary)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Salary Month</label>
              <select
                value={deductionMonth}
                onChange={(e) => setDeductionMonth(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Salary Year</label>
              <select
                value={deductionYear}
                onChange={(e) => setDeductionYear(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Deduction Amount (BDT) *</label>
            <input
              type="number"
              min="1"
              step="50"
              required
              placeholder="e.g. 500"
              value={deductionAmount}
              onChange={(e) => setDeductionAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Deduction Reason *</label>
            <textarea
              required
              rows={3}
              placeholder="e.g. Advance salary adjustment, leave without pay, late attendance penalty"
              value={deductionReason}
              onChange={(e) => setDeductionReason(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setDeductionModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Applying...' : 'Apply Deduction'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Salary Increment Proposal Modal */}
      <Modal
        open={incrementModalOpen}
        onClose={() => setIncrementModalOpen(false)}
        title="Create Salary Increment Proposal"
        description="Propose a monthly salary increment for a staff member or teacher."
        maxWidth="md"
      >
        <form onSubmit={handleCreateIncrement} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Select Staff Member *</label>
            <select
              required
              value={incrementStaffUserId || ''}
              onChange={(e) => setIncrementStaffUserId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              <option value="">Select staff member...</option>
              {staffList.map((st) => (
                <option key={st.user_id} value={st.user_id}>
                  {st.full_name} ({st.designation}) — Current Basic: {formatBDT(st.basic_salary)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Increment Amount (BDT) *</label>
              <input
                type="number"
                step="100"
                required
                placeholder="e.g. 2000"
                value={incrementAmount}
                onChange={(e) => setIncrementAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Effective Date *</label>
              <input
                type="date"
                required
                value={incrementEffectiveDate}
                onChange={(e) => setIncrementEffectiveDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Reason / Remarks *</label>
            <textarea
              required
              rows={3}
              placeholder="e.g. Annual performance increment, promotion"
              value={incrementReason}
              onChange={(e) => setIncrementReason(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIncrementModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Submitting...' : 'Submit Proposal'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Reject Increment Reason Modal */}
      <Modal
        open={Boolean(rejectIncrementTarget)}
        onClose={() => setRejectIncrementTarget(null)}
        title="Reject Salary Increment Proposal"
        description={
          rejectIncrementTarget
            ? `Provide a rejection reason for ${rejectIncrementTarget.staff_name}.`
            : undefined
        }
        maxWidth="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (rejectIncrementTarget && rejectReasonText.trim()) {
              handleApproveIncrement(rejectIncrementTarget.id, 'reject', rejectReasonText.trim());
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Mandatory Rejection Reason *</label>
            <textarea
              required
              rows={3}
              value={rejectReasonText}
              onChange={(e) => setRejectReasonText(e.target.value)}
              placeholder="Explain why this salary increment proposal is rejected..."
              className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRejectIncrementTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !rejectReasonText.trim()}
              className="px-4 py-2 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md disabled:opacity-50 cursor-pointer"
            >
              Confirm Rejection
            </button>
          </div>
        </form>
      </Modal>

      {/* Finalize Salary Sheet Confirmation */}
      <ConfirmDialog
        open={Boolean(finalizeConfirmSheetId)}
        onClose={() => setFinalizeConfirmSheetId(null)}
        onConfirm={handleConfirmFinalizeSheet}
        title="Finalize Monthly Salary Sheet?"
        message="Once finalized, this salary sheet becomes locked for recalculation and ready for accountant salary distribution."
        confirmLabel="Finalize Sheet"
        loading={saving}
      />

      {/* Mark Selected Paid Confirmation */}
      <ConfirmDialog
        open={markPaidConfirmOpen}
        onClose={() => setMarkPaidConfirmOpen(false)}
        onConfirm={handleConfirmMarkPaid}
        title={`Distribute ${selectedRecordIds.length} Salary Payment(s)?`}
        message={`Selected staff salary records will be marked as Paid via ${paymentMethod.toUpperCase()} and recorded in Salary Payment History.`}
        confirmLabel="Confirm & Mark Paid"
        loading={saving}
      />

      {/* Employee Service Book Modal */}
      <Modal
        open={Boolean(serviceBookTarget)}
        onClose={() => setServiceBookTarget(null)}
        title={serviceBookTarget ? `Service Book — ${serviceBookTarget.full_name}` : 'Employee Service Book'}
        description={
          serviceBookTarget
            ? `${serviceBookTarget.designation}${serviceBookTarget.employee_code ? ` · ${serviceBookTarget.employee_code}` : ''}`
            : undefined
        }
        maxWidth="2xl"
      >
        {serviceBookTarget && (
          <EmployeeServiceBook
            userId={serviceBookTarget.user_id}
            mode={isAdminOrAcademic ? 'admin' : 'read-only'}
            onUpdated={loadData}
          />
        )}
      </Modal>
    </div>
  );
}
