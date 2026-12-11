'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  Landmark,
  Plus,
  Printer,
  Receipt,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { BulkImportModal, CsvExportButton } from '../ui/BulkCsvTools';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { GeneralLedgerSection } from './GeneralLedgerSection';
import { IncomeExpenseSection } from './IncomeExpenseSection';
import { StaffSalaryManagementModule } from './StaffSalaryManagementModule';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import { downloadFeeInvoicePdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type { CsvColumnDef } from '../../lib/csv';
import type {
  AcademicSessionRecord,
  BankAccountRecord,
  ClassRecord,
  FeePurposeRecord,
  FeeStructureRecord,
  FinanceConfig,
  GatewayProviderType,
  PaymentGatewayConfigRecord,
  PaymentMethodType,
  PaymentTransactionRecord,
  PlatformUserRecord,
  StudentFeeDueRecord,
} from '../../types/index';

export type FinanceTabId =
  | 'overview'
  | 'due-collection'
  | 'dues'
  | 'cash'
  | 'purposes'
  | 'transactions'
  | 'income-expense'
  | 'ledger'
  | 'salary'
  | 'gateways';

interface FinanceModuleProps {
  mode?: 'admin' | 'payer';
  selectedStudentId?: number | null;
  externalTab?: FinanceTabId;
  hideInternalTabs?: boolean;
  salaryOnly?: boolean;
  onRequestTabChange?: (nextTab: FinanceTabId) => void;
}

interface FinanceOverviewStats {
  dailyCollection: number;
  monthlyCollection: number;
  totalPendingDues: number;
  totalWaivedOrDiscount: number;
  paidStudentCount: number;
  dueStudentCount: number;
  cashTotal: number;
  onlineTotal: number;
}

interface InvoicePayload {
  organization: {
    name: string;
    code: string;
    email: string;
    phone: string;
    address: string;
    logo_url?: string;
    brand_color?: string;
    currency: string;
  };
  invoice: {
    id: number;
    internal_txn_id: string;
    gateway_txn_id: string;
    invoice_number: string;
    payment_method: string;
    total_amount: number;
    status: string;
    notes: string;
    created_at: string;
    student_name: string;
    student_email: string;
    student_code: string;
    roll_number: string;
    class_name: string;
    section_name: string;
    collected_by_name?: string;
    bank_name?: string;
    bank_branch_name?: string;
    bank_account_title?: string;
    bank_account_number?: string;
  };
  items: Array<{
    paid_item_amount: number;
    billing_period: string;
    purpose_name: string;
    purpose_code: string;
  }>;
}

const GATEWAY_CATALOG: Array<{ provider: GatewayProviderType; label: string; subtitle: string }> = [
  { provider: 'bkash', label: 'bKash', subtitle: 'Mobile Financial Service' },
  { provider: 'nagad', label: 'Nagad', subtitle: 'Digital Financial Service' },
  { provider: 'rocket', label: 'Rocket', subtitle: 'DBBL Mobile Banking' },
  { provider: 'upay', label: 'Upay', subtitle: 'UCB Fintech Mobile Wallet' },
  { provider: 'sslcommerz', label: 'SSLCommerz', subtitle: 'Cards & Multi-Channel Gateway' },
  { provider: 'other_mfs', label: 'Other Mobile Banking', subtitle: 'Custom MFS / Digital Wallet' },
];

function formatBDT(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  return `৳${num.toLocaleString('en-BD', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getGatewayDisplayName(gw: PaymentGatewayConfigRecord): string {
  if (gw.provider === 'other_mfs' && gw.custom_provider_name) {
    return gw.custom_provider_name;
  }
  const found = GATEWAY_CATALOG.find((g) => g.provider === gw.provider);
  return found ? found.label : gw.provider.toUpperCase();
}

interface CounterCashCartItem {
  lineId: string;
  feePurposeId: number;
  purposeName: string;
  purposeCode: string;
  dueId?: number;
  billingPeriod: string;
  amount: string;
}

export function FinanceModule({
  mode = 'admin',
  selectedStudentId = null,
  externalTab,
  hideInternalTabs = false,
  salaryOnly = false,
  onRequestTabChange,
}: FinanceModuleProps) {
  const { user, addToast } = useAuth();
  const { t } = useUiConfig();
  const isOrgAdmin = user?.primaryRole === 'org_owner' || user?.primaryRole === 'org_admin';
  const isSalaryAdmin =
    user?.primaryRole === 'org_owner' ||
    user?.primaryRole === 'org_admin' ||
    user?.primaryRole === 'academic_admin';
  const canAccessStudentFinance =
    !salaryOnly &&
    ['org_owner', 'org_admin', 'accountant'].includes(user?.primaryRole || '');

  const [tab, setTab] = useState<FinanceTabId>(externalTab || 'overview');

  useEffect(() => {
    if (externalTab) {
      setTab(externalTab);
    }
  }, [externalTab]);

  const handleSwitchTab = useCallback(
    (nextTab: FinanceTabId) => {
      setTab(nextTab);
      if (onRequestTabChange) {
        onRequestTabChange(nextTab);
      }
    },
    [onRequestTabChange]
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Admin data
  const [stats, setStats] = useState<FinanceOverviewStats>({
    dailyCollection: 0,
    monthlyCollection: 0,
    totalPendingDues: 0,
    totalWaivedOrDiscount: 0,
    paidStudentCount: 0,
    dueStudentCount: 0,
    cashTotal: 0,
    onlineTotal: 0,
  });
  const [byClass, setByClass] = useState<Array<{ class_name: string; collected: number; pending: number }>>([]);
  const [byPurpose, setByPurpose] = useState<Array<{ purpose_name: string; collected: number; pending: number }>>([]);

  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [students, setStudents] = useState<PlatformUserRecord[]>([]);
  const [purposes, setPurposes] = useState<FeePurposeRecord[]>([]);
  const [structures, setStructures] = useState<FeeStructureRecord[]>([]);
  const [dues, setDues] = useState<StudentFeeDueRecord[]>([]);
  const [transactions, setTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [gateways, setGateways] = useState<PaymentGatewayConfigRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccountRecord[]>([]);
  const [financeConfig, setFinanceConfig] = useState<FinanceConfig>({
    paymentMode: 'flexible',
    allowOnlinePayments: true,
    allowBankTransfers: true,
    financeNotes: '',
  });

  // Dues filters & bulk modal
  const [dueSearch, setDueSearch] = useState('');
  const [dueStatusFilter, setDueStatusFilter] = useState('all');
  const [dueClassFilter, setDueClassFilter] = useState('all');
  const [bulkDuesOpen, setBulkDuesOpen] = useState(false);

  // Purpose Modal
  const [purposeModalOpen, setPurposeModalOpen] = useState(false);
  const [purposeForm, setPurposeForm] = useState({
    name: '',
    code: '',
    description: '',
    frequency: 'monthly',
    isMandatory: true,
  });

  // Structure Modal
  const [structureModalOpen, setStructureModalOpen] = useState(false);
  const [structureForm, setStructureForm] = useState({
    sessionId: '',
    classId: '',
    feePurposeId: '',
    amount: '1500',
    dueDate: '',
    lateFee: '0',
  });

  // Generate Dues Modal
  const [generateModalOpen, setGenerateModalOpen] = useState(false);
  const [generateForm, setGenerateForm] = useState({
    sessionId: '',
    billingPeriod: new Date().toISOString().slice(0, 7),
    classId: '',
    feePurposeId: '',
  });

  // Adjust Due Modal
  const [adjustTarget, setAdjustTarget] = useState<StudentFeeDueRecord | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    discountAmount: '0',
    lateFee: '0',
    waive: false,
    reason: '',
  });

  // Cash / Manual Counter Payment Form (Two-column structured workflow)
  const [cashStudentId, setCashStudentId] = useState('');
  const [cashStudentSearch, setCashStudentSearch] = useState('');
  const [cashPurposeSelectId, setCashPurposeSelectId] = useState('');
  const [cashPurposeAmountInput, setCashPurposeAmountInput] = useState('');
  const [cashPurposePeriodInput, setCashPurposePeriodInput] = useState(new Date().toISOString().slice(0, 7));
  const [cashPurposeLinkedDueId, setCashPurposeLinkedDueId] = useState<string>('');
  const [cashCart, setCashCart] = useState<CounterCashCartItem[]>([]);
  const [cashReviewMode, setCashReviewMode] = useState(false);
  const [cashNotes, setCashNotes] = useState('');
  const [cashMethod, setCashMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [cashBankAccountId, setCashBankAccountId] = useState('');
  const [cashBankRef, setCashBankRef] = useState('');

  // Payer checkout
  const [selectedPayerDueIds, setSelectedPayerDueIds] = useState<number[]>([]);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('bkash');
  const [selectedBankId, setSelectedBankId] = useState('');
  const [bankTransferRef, setBankTransferRef] = useState('');
  const [bankTransferNotes, setBankTransferNotes] = useState('');
  const [initiatedTxn, setInitiatedTxn] = useState<{
    transactionId: number;
    internalTxnId: string;
    invoiceNumber: string;
    payableAmount: number;
    paymentMethod: string;
    customProviderName?: string;
    gatewayMode: string;
    merchantName: string;
    accountNumber?: string;
    gatewayNotes?: string;
    requiresManualVerification?: boolean;
  } | null>(null);
  const [gatewayRefInput, setGatewayRefInput] = useState('');

  // Printable Invoice Modal
  const [invoiceData, setInvoiceData] = useState<InvoicePayload | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  // Gateway edit modal
  const [gatewayEditOpen, setGatewayEditOpen] = useState(false);
  const [gatewayForm, setGatewayForm] = useState({
    provider: 'bkash' as GatewayProviderType,
    customProviderName: '',
    merchantName: '',
    merchantId: '',
    accountNumber: '',
    mode: 'sandbox' as 'sandbox' | 'live',
    status: 'active' as 'active' | 'inactive',
    notes: '',
    appKey: '',
    appSecret: '',
  });

  // Bank Account Modal
  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccountRecord | null>(null);
  const [bankForm, setBankForm] = useState({
    bankName: '',
    branchName: '',
    accountTitle: '',
    accountNumber: '',
    routingNumber: '',
    swiftCode: '',
    iban: '',
    notes: '',
    status: 'active' as 'active' | 'inactive',
  });

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, sesRes, clsRes, stuRes, purpRes, structRes, duesRes, txnRes, cfgRes] = await Promise.all([
        apiFetch<{
          stats: FinanceOverviewStats;
          byClass: Array<{ class_name: string; collected: number; pending: number }>;
          byPurpose: Array<{ purpose_name: string; collected: number; pending: number }>;
        }>('/api/org/finance/overview'),
        apiFetch<{ sessions: AcademicSessionRecord[] }>('/api/org/sessions'),
        apiFetch<{ classes: ClassRecord[] }>('/api/org/classes'),
        apiFetch<{ users: PlatformUserRecord[] }>('/api/org/users?role=student'),
        apiFetch<{ purposes: FeePurposeRecord[] }>('/api/org/fee-purposes'),
        apiFetch<{ structures: FeeStructureRecord[] }>('/api/org/fee-structures'),
        apiFetch<{ dues: StudentFeeDueRecord[] }>('/api/org/dues'),
        apiFetch<{ transactions: PaymentTransactionRecord[] }>('/api/payments/transactions'),
        apiFetch<{
          config: FinanceConfig;
          gateways: PaymentGatewayConfigRecord[];
          bankAccounts: BankAccountRecord[];
        }>('/api/org/finance-config'),
      ]);
      setStats(overviewRes.stats);
      setByClass(overviewRes.byClass);
      setByPurpose(overviewRes.byPurpose);
      setSessions(sesRes.sessions);
      setClasses(clsRes.classes);
      setStudents(stuRes.users);
      setPurposes(purpRes.purposes);
      setStructures(structRes.structures);
      setDues(duesRes.dues);
      setTransactions(txnRes.transactions);
      setFinanceConfig(cfgRes.config);
      setGateways(cfgRes.gateways);
      setBankAccounts(cfgRes.bankAccounts);

      const activeSes = sesRes.sessions.find((s) => s.status === 'active') || sesRes.sessions[0];
      if (activeSes) {
        setStructureForm((p) => ({ ...p, sessionId: p.sessionId || String(activeSes.id) }));
        setGenerateForm((p) => ({ ...p, sessionId: p.sessionId || String(activeSes.id) }));
      }
    } catch (err) {
      addToast('error', 'Failed to load finance module', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  const loadPayerData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        dues: StudentFeeDueRecord[];
        transactions: PaymentTransactionRecord[];
        gateways: PaymentGatewayConfigRecord[];
        bankAccounts: BankAccountRecord[];
        financeConfig: FinanceConfig;
      }>('/api/payments/my-dues');
      setDues(data.dues);
      setTransactions(data.transactions);
      setGateways(data.gateways || []);
      setBankAccounts(data.bankAccounts || []);
      if (data.financeConfig) setFinanceConfig(data.financeConfig);
    } catch (err) {
      addToast('error', 'Failed to load fee dues', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    if (mode === 'admin') {
      if (canAccessStudentFinance) {
        loadAdminData();
      } else {
        setLoading(false);
      }
    } else {
      loadPayerData();
    }
  }, [mode, canAccessStudentFinance, loadAdminData, loadPayerData]);

  const openInvoice = async (invoiceNumber: string) => {
    try {
      const data = await apiFetch<InvoicePayload>(`/api/payments/invoice/${encodeURIComponent(invoiceNumber)}`);
      setInvoiceData(data);
      setInvoiceOpen(true);
    } catch (err) {
      addToast('error', 'Failed to load invoice', err instanceof ApiError ? err.message : undefined);
    }
  };

  // Active online & bank methods available to payers
  const activePayerGateways = useMemo(() => {
    if (financeConfig.paymentMode === 'manual_cash_only' || !financeConfig.allowOnlinePayments) return [];
    return gateways.filter((g) => g.status === 'active');
  }, [financeConfig, gateways]);

  const activePayerBanks = useMemo(() => {
    if (financeConfig.paymentMode === 'manual_cash_only' || !financeConfig.allowBankTransfers) return [];
    return bankAccounts.filter((b) => b.status === 'active');
  }, [financeConfig, bankAccounts]);

  const hasAutomatedPayerMethods = activePayerGateways.length > 0 || activePayerBanks.length > 0;

  // Filtered dues for admin
  const filteredDues = useMemo(() => {
    return dues.filter((d) => {
      const matchClass = dueClassFilter === 'all' || String(d.class_id) === dueClassFilter;
      const matchStatus = dueStatusFilter === 'all' || d.status === dueStatusFilter;
      const q = dueSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        (d.student_name || '').toLowerCase().includes(q) ||
        (d.student_code || '').toLowerCase().includes(q) ||
        (d.fee_name || '').toLowerCase().includes(q) ||
        d.billing_period.toLowerCase().includes(q);
      return matchClass && matchStatus && matchSearch;
    });
  }, [dues, dueClassFilter, dueStatusFilter, dueSearch]);

  // Unpaid dues queue for Student Due Collection
  const unpaidDueCollectionRows = useMemo(() => {
    return dues.filter((d) => {
      if (d.status !== 'due' && d.status !== 'partial') return false;
      const matchClass = dueClassFilter === 'all' || String(d.class_id) === dueClassFilter;
      const q = dueSearch.trim().toLowerCase();
      const matchSearch =
        !q ||
        (d.student_name || '').toLowerCase().includes(q) ||
        (d.student_code || '').toLowerCase().includes(q) ||
        (d.fee_name || '').toLowerCase().includes(q) ||
        d.billing_period.toLowerCase().includes(q);
      return matchClass && matchSearch;
    });
  }, [dues, dueClassFilter, dueSearch]);

  const dueCollectionSummary = useMemo(() => {
    const uniqueStudents = new Set<number>();
    let totalBalance = 0;
    for (const d of unpaidDueCollectionRows) {
      uniqueStudents.add(d.student_user_id);
      const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
      totalBalance += Math.max(0, net - Number(d.paid_amount));
    }
    return {
      pendingRecords: unpaidDueCollectionRows.length,
      uniqueStudents: uniqueStudents.size,
      totalBalance,
    };
  }, [unpaidDueCollectionRows]);

  // Student dues & computed helpers for Counter Cash Collection
  const selectedCashStudent = useMemo(
    () => students.find((s) => String(s.id) === cashStudentId) || null,
    [students, cashStudentId]
  );

  const filteredCashStudents = useMemo(() => {
    const q = cashStudentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        (s.student_code || '').toLowerCase().includes(q) ||
        s.full_name.toLowerCase().includes(q) ||
        (s.class_name || '').toLowerCase().includes(q)
    );
  }, [students, cashStudentSearch]);

  const cashStudentDues = useMemo(() => {
    if (!cashStudentId) return [];
    return dues.filter(
      (d) => String(d.student_user_id) === cashStudentId && (d.status === 'due' || d.status === 'partial')
    );
  }, [dues, cashStudentId]);

  const activePurposes = useMemo(() => purposes.filter((p) => p.status === 'active'), [purposes]);

  const cashGrandTotal = useMemo(() => {
    return cashCart.reduce((sum, item) => {
      const val = Number(item.amount);
      return sum + (Number.isFinite(val) && val > 0 ? val : 0);
    }, 0);
  }, [cashCart]);

  const hasValidCashItems =
    cashCart.length > 0 && cashCart.every((item) => Number.isFinite(Number(item.amount)) && Number(item.amount) > 0);

  // Payer filtered dues & transactions
  const payerDues = useMemo(() => {
    if (!selectedStudentId) return dues;
    return dues.filter((d) => Number(d.student_user_id) === Number(selectedStudentId));
  }, [dues, selectedStudentId]);

  const payerTransactions = useMemo(() => {
    if (!selectedStudentId) return transactions;
    return transactions.filter((t) => Number(t.student_user_id) === Number(selectedStudentId));
  }, [transactions, selectedStudentId]);

  const payerUnpaidDues = payerDues.filter((d) => d.status === 'due' || d.status === 'partial');
  const payerPendingTotal = payerUnpaidDues.reduce(
    (sum, d) => sum + Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)),
    0
  );
  const payerPaidTotal = payerDues.reduce((sum, d) => sum + Number(d.paid_amount || 0), 0);

  const selectedPayerTotal = payerUnpaidDues
    .filter((d) => selectedPayerDueIds.includes(d.id))
    .reduce((sum, d) => sum + Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)), 0);

  // Admin handlers
  const handleCreatePurpose = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/fee-purposes', {
        method: 'POST',
        body: JSON.stringify(purposeForm),
      });
      addToast('success', 'Fee purpose created');
      setPurposeModalOpen(false);
      setPurposeForm({ name: '', code: '', description: '', frequency: 'monthly', isMandatory: true });
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Failed to create fee purpose', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePurpose = async (p: FeePurposeRecord) => {
    try {
      await apiFetch(`/api/org/fee-purposes/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: p.status === 'active' ? 'inactive' : 'active' }),
      });
      addToast('success', 'Fee purpose updated');
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveStructure = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/fee-structures', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: Number(structureForm.sessionId),
          classId: Number(structureForm.classId),
          feePurposeId: Number(structureForm.feePurposeId),
          amount: Number(structureForm.amount),
          dueDate: structureForm.dueDate,
          lateFee: Number(structureForm.lateFee || 0),
        }),
      });
      addToast('success', 'Class fee structure saved');
      setStructureModalOpen(false);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Failed to save fee structure', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteStructure = async (id: number) => {
    try {
      await apiFetch(`/api/org/fee-structures/${id}`, { method: 'DELETE' });
      addToast('success', 'Fee structure deleted');
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleGenerateDues = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/org/dues/generate', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: Number(generateForm.sessionId),
          billingPeriod: generateForm.billingPeriod,
          classId: generateForm.classId ? Number(generateForm.classId) : null,
          feePurposeId: generateForm.feePurposeId ? Number(generateForm.feePurposeId) : null,
        }),
      });
      addToast('success', 'Fee dues generated', res.message);
      setGenerateModalOpen(false);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Due generation failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/org/dues/${adjustTarget.id}/adjust`, {
        method: 'PATCH',
        body: JSON.stringify({
          discountAmount: Number(adjustForm.discountAmount || 0),
          lateFee: Number(adjustForm.lateFee || 0),
          waive: adjustForm.waive,
          reason: adjustForm.reason,
        }),
      });
      addToast('success', 'Fee due adjusted and audited');
      setAdjustTarget(null);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Adjustment failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSelectCashStudent = (nextId: string) => {
    setCashStudentId(nextId);
    setCashCart([]);
    setCashReviewMode(false);
    setCashPurposeSelectId('');
    setCashPurposeAmountInput('');
    setCashPurposeLinkedDueId('');
  };

  const handleSelectCashPurpose = (purposeIdStr: string) => {
    setCashPurposeSelectId(purposeIdStr);
    setCashPurposeLinkedDueId('');
    if (!purposeIdStr) {
      setCashPurposeAmountInput('');
      return;
    }
    const purposeId = Number(purposeIdStr);
    // Prefer matching pending due balance, else matching class fee structure amount
    const matchingDue = cashStudentDues.find(
      (d) => Number(d.fee_purpose_id) === purposeId && !cashCart.some((c) => c.dueId === d.id)
    );
    if (matchingDue) {
      const remaining = Math.max(
        0,
        Number(matchingDue.amount) - Number(matchingDue.discount_amount) + Number(matchingDue.late_fee) - Number(matchingDue.paid_amount)
      );
      setCashPurposeLinkedDueId(String(matchingDue.id));
      setCashPurposePeriodInput(matchingDue.billing_period);
      setCashPurposeAmountInput(String(remaining));
      return;
    }
    const studentClassId = selectedCashStudent?.class_id;
    const matchedStructure = structures.find(
      (st) =>
        Number(st.fee_purpose_id) === purposeId &&
        (!studentClassId || Number(st.class_id) === Number(studentClassId))
    );
    setCashPurposeAmountInput(matchedStructure ? String(matchedStructure.amount) : '');
  };

  const handleAddPurposeToCart = () => {
    if (!cashStudentId) {
      addToast('error', 'Select Student First', 'Please select a Student ID before adding payment purposes.');
      return;
    }
    const purposeId = Number(cashPurposeSelectId);
    const purpose = purposes.find((p) => Number(p.id) === purposeId);
    if (!purpose) {
      addToast('error', 'Select Payment Purpose', 'Choose a valid payment purpose to add.');
      return;
    }
    const amt = Number(cashPurposeAmountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      addToast('error', 'Invalid Amount', 'Enter a positive payment amount.');
      return;
    }
    const linkedDueId = cashPurposeLinkedDueId ? Number(cashPurposeLinkedDueId) : undefined;
    if (linkedDueId && cashCart.some((c) => c.dueId === linkedDueId)) {
      addToast('info', 'Already Added', 'This pending due is already in the summary panel. Adjust its amount there.');
      return;
    }

    setCashCart((prev) => [
      ...prev,
      {
        lineId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        feePurposeId: purpose.id,
        purposeName: purpose.name,
        purposeCode: purpose.code,
        dueId: linkedDueId,
        billingPeriod: cashPurposePeriodInput.trim() || new Date().toISOString().slice(0, 7),
        amount: String(amt),
      },
    ]);
    setCashReviewMode(false);
    setCashPurposeSelectId('');
    setCashPurposeAmountInput('');
    setCashPurposeLinkedDueId('');
  };

  const handleQuickAddDueToCart = (d: StudentFeeDueRecord) => {
    if (cashCart.some((c) => c.dueId === d.id)) return;
    const remaining = Math.max(
      0,
      Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)
    );
    setCashCart((prev) => [
      ...prev,
      {
        lineId: `due-${d.id}-${Date.now()}`,
        feePurposeId: d.fee_purpose_id,
        purposeName: d.fee_name || 'Fee Due',
        purposeCode: d.fee_code || 'FEE',
        dueId: d.id,
        billingPeriod: d.billing_period,
        amount: String(remaining),
      },
    ]);
    setCashReviewMode(false);
  };

  const handleCashCollect = async () => {
    if (!cashStudentId || !hasValidCashItems) return;
    setSaving(true);
    try {
      const purposeItems = cashCart.map((item) => ({
        feePurposeId: item.feePurposeId,
        dueId: item.dueId,
        amount: Number(item.amount),
        billingPeriod: item.billingPeriod,
      }));
      const res = await apiFetch<{ invoiceNumber: string; message: string }>('/api/org/payments/cash', {
        method: 'POST',
        body: JSON.stringify({
          studentUserId: Number(cashStudentId),
          purposeItems,
          notes: cashNotes,
          paymentMethod: cashMethod,
          bankAccountId: cashMethod === 'bank_transfer' && cashBankAccountId ? Number(cashBankAccountId) : undefined,
          gatewayTxnId: cashMethod === 'bank_transfer' ? cashBankRef : undefined,
        }),
      });
      addToast('success', 'Cash Collection Confirmed', res.message);
      setCashCart([]);
      setCashReviewMode(false);
      setCashNotes('');
      setCashBankRef('');
      await loadAdminData();
      await openInvoice(res.invoiceNumber);
    } catch (err) {
      addToast('error', 'Collection failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFinanceConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/finance-config', {
        method: 'PUT',
        body: JSON.stringify(financeConfig),
      });
      addToast('success', 'Payment mode preferences saved');
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Failed to save preferences', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/payment-gateways', {
        method: 'PUT',
        body: JSON.stringify(gatewayForm),
      });
      addToast('success', `${gatewayForm.customProviderName || gatewayForm.provider.toUpperCase()} configuration saved`);
      setGatewayEditOpen(false);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Failed to save gateway', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveGateway = async (provider: string) => {
    try {
      await apiFetch(`/api/org/payment-gateways/${provider}`, { method: 'DELETE' });
      addToast('success', 'Gateway configuration removed');
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Remove failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const openAddBank = () => {
    setEditingBank(null);
    setBankForm({
      bankName: '',
      branchName: '',
      accountTitle: '',
      accountNumber: '',
      routingNumber: '',
      swiftCode: '',
      iban: '',
      notes: '',
      status: 'active',
    });
    setBankModalOpen(true);
  };

  const openEditBank = (b: BankAccountRecord) => {
    setEditingBank(b);
    setBankForm({
      bankName: b.bank_name,
      branchName: b.branch_name || '',
      accountTitle: b.account_title,
      accountNumber: b.account_number,
      routingNumber: b.routing_number || '',
      swiftCode: b.swift_code || '',
      iban: b.iban || '',
      notes: b.notes || '',
      status: b.status || 'active',
    });
    setBankModalOpen(true);
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingBank) {
        await apiFetch(`/api/org/bank-accounts/${editingBank.id}`, {
          method: 'PATCH',
          body: JSON.stringify(bankForm),
        });
        addToast('success', 'Bank account updated');
      } else {
        await apiFetch('/api/org/bank-accounts', {
          method: 'POST',
          body: JSON.stringify(bankForm),
        });
        addToast('success', 'Bank account connected');
      }
      setBankModalOpen(false);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Failed to save bank account', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBank = async (id: number) => {
    try {
      await apiFetch(`/api/org/bank-accounts/${id}`, { method: 'DELETE' });
      addToast('success', 'Bank account removed');
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Remove failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleVerifyPendingTxn = async (txn: PaymentTransactionRecord) => {
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/org/payments/${txn.id}/verify-bank`, {
        method: 'POST',
        body: JSON.stringify({ gatewayTxnId: txn.gateway_txn_id || undefined }),
      });
      addToast('success', 'Payment verified', res.message);
      await loadAdminData();
    } catch (err) {
      addToast('error', 'Verification failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // Payer online / bank payment initiation
  const openPayerCheckout = () => {
    setInitiatedTxn(null);
    if (activePayerGateways.length > 0) {
      setPaymentMethod(activePayerGateways[0].provider);
    } else if (activePayerBanks.length > 0) {
      setPaymentMethod('bank_transfer');
      setSelectedBankId(String(activePayerBanks[0].id));
    }
    setBankTransferRef('');
    setBankTransferNotes('');
    setCheckoutModalOpen(true);
  };

  const handleInitiateOnlinePayment = async () => {
    if (selectedPayerDueIds.length === 0) return;
    if (paymentMethod === 'bank_transfer' && !selectedBankId) {
      addToast('error', 'Select a bank account');
      return;
    }
    setSaving(true);
    try {
      const firstSelectedDue = payerUnpaidDues.find((d) => selectedPayerDueIds.includes(d.id));
      const res = await apiFetch<NonNullable<typeof initiatedTxn>>('/api/payments/online/initiate', {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod,
          dueIds: selectedPayerDueIds,
          studentUserId: firstSelectedDue?.student_user_id,
          bankAccountId: paymentMethod === 'bank_transfer' ? Number(selectedBankId) : undefined,
          gatewayTxnId: paymentMethod === 'bank_transfer' ? bankTransferRef : undefined,
          notes: paymentMethod === 'bank_transfer' ? bankTransferNotes : undefined,
        }),
      });
      if (res.requiresManualVerification) {
        addToast(
          'success',
          'Bank transfer submitted',
          `Reference recorded on invoice ${res.invoiceNumber}. Your institution accountant will verify the deposit.`
        );
        setCheckoutModalOpen(false);
        setSelectedPayerDueIds([]);
        await loadPayerData();
      } else {
        setInitiatedTxn(res);
        setGatewayRefInput(`${paymentMethod.toUpperCase()}-${Math.floor(100000 + Math.random() * 900000)}`);
      }
    } catch (err) {
      addToast('error', 'Payment initiation failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyOnlinePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!initiatedTxn) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ invoiceNumber: string; message: string }>('/api/payments/online/verify', {
        method: 'POST',
        body: JSON.stringify({
          transactionId: initiatedTxn.transactionId,
          gatewayTxnId: gatewayRefInput,
        }),
      });
      addToast('success', 'Payment verified', res.message);
      setCheckoutModalOpen(false);
      setInitiatedTxn(null);
      setSelectedPayerDueIds([]);
      await loadPayerData();
      await openInvoice(res.invoiceNumber);
    } catch (err) {
      addToast('error', 'Verification failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const dueColumns: ColumnDef<StudentFeeDueRecord>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900">{d.student_name}</p>
          <p className="text-xs font-mono text-slate-500">
            {d.student_code} · Roll {d.roll_number || '—'} · {d.class_name}
          </p>
        </div>
      ),
    },
    {
      key: 'fee',
      header: 'Fee Purpose & Period',
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900">{d.fee_name}</p>
          <p className="text-xs font-mono text-slate-500">
            {d.billing_period} · {d.fee_code}
          </p>
        </div>
      ),
    },
    {
      key: 'net',
      header: 'Payable / Paid',
      align: 'right',
      render: (d) => {
        const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
        return (
          <div className="font-mono tabular-nums text-xs">
            <p className="font-semibold text-slate-900">{formatBDT(net)}</p>
            <p className="text-slate-500">Paid: {formatBDT(d.paid_amount)}</p>
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <StatusText status={d.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              setAdjustTarget(d);
              setAdjustForm({
                discountAmount: String(d.discount_amount || 0),
                lateFee: String(d.late_fee || 0),
                waive: d.status === 'waived',
                reason: '',
              });
            }}
            className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap"
          >
            Adjust / Waive
          </button>
          {(d.status === 'due' || d.status === 'partial') && (
            <button
              type="button"
              onClick={() => {
                const bal = Math.max(
                  0,
                  Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)
                );
                setCashStudentId(String(d.student_user_id));
                setCashReviewMode(false);
                setCashCart([
                  {
                    lineId: `due-${d.id}-${Date.now()}`,
                    feePurposeId: d.fee_purpose_id,
                    purposeName: d.fee_name || 'Fee Due',
                    purposeCode: d.fee_code || 'FEE',
                    dueId: d.id,
                    billingPeriod: d.billing_period,
                    amount: String(bal),
                  },
                ]);
                handleSwitchTab('cash');
              }}
              className="px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap"
            >
              Collect
            </button>
          )}
        </div>
      ),
    },
  ];

  const dueCollectionColumns: ColumnDef<StudentFeeDueRecord>[] = [
    {
      key: 'student',
      header: 'Student',
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900">{d.student_name}</p>
          <p className="text-xs font-mono text-slate-500">
            {d.student_code} · Roll {d.roll_number || '—'} · {d.class_name}
          </p>
        </div>
      ),
    },
    {
      key: 'fee',
      header: 'Fee Purpose & Period',
      render: (d) => (
        <div>
          <p className="font-medium text-slate-900">{d.fee_name}</p>
          <p className="text-xs font-mono text-slate-500">
            {d.billing_period} · {d.fee_code}
          </p>
        </div>
      ),
    },
    {
      key: 'net',
      header: 'Net Payable / Paid',
      align: 'right',
      render: (d) => {
        const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
        return (
          <div className="font-mono tabular-nums text-xs">
            <p className="font-medium text-slate-900">{formatBDT(net)}</p>
            <p className="text-slate-500">Paid: {formatBDT(d.paid_amount)}</p>
          </div>
        );
      },
    },
    {
      key: 'balance',
      header: 'Due Balance',
      align: 'right',
      render: (d) => {
        const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
        const bal = Math.max(0, net - Number(d.paid_amount));
        return (
          <span className="font-mono tabular-nums text-xs font-semibold text-red-700">
            {formatBDT(bal)}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => <StatusText status={d.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (d) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              const bal = Math.max(
                0,
                Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)
              );
              setCashStudentId(String(d.student_user_id));
              setCashReviewMode(false);
              setCashCart([
                {
                  lineId: `due-${d.id}-${Date.now()}`,
                  feePurposeId: d.fee_purpose_id,
                  purposeName: d.fee_name || 'Fee Due',
                  purposeCode: d.fee_code || 'FEE',
                  dueId: d.id,
                  billingPeriod: d.billing_period,
                  amount: String(bal),
                },
              ]);
              handleSwitchTab('cash');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded whitespace-nowrap cursor-pointer"
          >
            <Banknote className="w-3.5 h-3.5" />
            Collect Payment
          </button>
        </div>
      ),
    },
  ];

  const txnColumns: ColumnDef<PaymentTransactionRecord>[] = [
    {
      key: 'invoice',
      header: 'Invoice & Txn ID',
      render: (t) => (
        <div>
          <p className="font-mono text-xs font-semibold text-slate-900">{t.invoice_number}</p>
          <p className="font-mono text-xs text-slate-500">{t.internal_txn_id}</p>
        </div>
      ),
    },
    {
      key: 'student',
      header: 'Student',
      render: (t) => (
        <div>
          <p className="font-medium text-slate-900">{t.student_name}</p>
          <p className="text-xs text-slate-500">
            {t.student_code || '—'} {t.class_name ? `· ${t.class_name}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      render: (t) => (
        <div>
          <p className="text-xs font-semibold uppercase text-slate-800">
            {t.payment_method.replace('_', ' ')}
          </p>
          {t.bank_name && (
            <p className="text-[11px] text-slate-500">{t.bank_name}</p>
          )}
          {t.gateway_txn_id && <p className="font-mono text-xs text-slate-400">{t.gateway_txn_id}</p>}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (t) => <span className="font-mono tabular-nums font-semibold text-slate-900">{formatBDT(t.total_amount)}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <StatusText status={t.status} />,
    },
    {
      key: 'actions',
      header: 'Receipt',
      align: 'right',
      render: (t) => (
        <div className="inline-flex items-center justify-end gap-1.5">
          {mode === 'admin' && t.status === 'pending' && (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleVerifyPendingTxn(t)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded whitespace-nowrap"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Verify</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => openInvoice(t.invoice_number)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Invoice</span>
          </button>
        </div>
      ),
    },
  ];

  // =========================================================================
  // STUDENT / GUARDIAN PAYER VIEW
  // =========================================================================
  if (mode === 'payer') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Fees, Payments &amp; Invoices</h1>
            <p className="text-sm text-slate-500 mt-1">
              Review pending dues, print official receipts, and use any payment option enabled by your institution.
            </p>
          </div>
          {selectedPayerDueIds.length > 0 && hasAutomatedPayerMethods && (
            <button
              type="button"
              onClick={openPayerCheckout}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Pay Selected ({formatBDT(selectedPayerTotal)})</span>
            </button>
          )}
        </div>

        {!loading && (!hasAutomatedPayerMethods || financeConfig.paymentMode === 'manual_cash_only') && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex items-start gap-3 text-xs text-amber-900">
            <Banknote className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Manual Cash Payment Mode</p>
              <p className="mt-0.5 text-amber-800">
                This institution manages fee payments manually at the accounts counter (online gateways and bank transfers are currently skipped/disabled). Please pay at the institution office and download your receipt here once recorded.
              </p>
              {financeConfig.financeNotes && (
                <p className="mt-1.5 font-medium text-amber-950">Note: {financeConfig.financeNotes}</p>
              )}
            </div>
          </div>
        )}

        {!loading && hasAutomatedPayerMethods && financeConfig.financeNotes && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">Institution Finance Note:</span> {financeConfig.financeNotes}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Total Pending Dues</span>
              <Wallet className="w-4 h-4 text-slate-400" />
            </div>
            <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 mt-2">
              {loading ? '—' : formatBDT(payerPendingTotal)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Total Paid</span>
              <CheckCircle2 className="w-4 h-4 text-slate-400" />
            </div>
            <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
              {loading ? '—' : formatBDT(payerPaidTotal)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Transactions &amp; Receipts</span>
              <Receipt className="w-4 h-4 text-slate-400" />
            </div>
            <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
              {loading ? '—' : payerTransactions.length}
            </p>
          </div>
        </div>

        {/* Fee Dues Table */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Fee Ledger &amp; Pending Dues</h2>
            <span className="text-xs text-slate-500">
              {hasAutomatedPayerMethods ? 'Select unpaid items to pay' : 'Payable at accounts counter'}
            </span>
          </div>
          {loading ? (
            <div className="p-6 space-y-2">
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : payerDues.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">No fee records found yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    {hasAutomatedPayerMethods && <th className="px-4 py-2.5 w-10">Pay</th>}
                    <th className="px-4 py-2.5">Fee Purpose</th>
                    <th className="px-4 py-2.5">Period</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                    <th className="px-4 py-2.5 text-right">Paid</th>
                    <th className="px-4 py-2.5 text-right">Balance</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payerDues.map((d) => {
                    const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
                    const bal = Math.max(0, net - Number(d.paid_amount));
                    const payable = d.status === 'due' || d.status === 'partial';
                    const checked = selectedPayerDueIds.includes(d.id);
                    return (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        {hasAutomatedPayerMethods && (
                          <td className="px-4 py-2.5">
                            {payable ? (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedPayerDueIds((prev) =>
                                    e.target.checked ? [...prev, d.id] : prev.filter((id) => id !== d.id)
                                  );
                                }}
                                className="w-4 h-4 rounded border-slate-300 text-blue-700"
                              />
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        )}
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900">{d.fee_name}</p>
                          <p className="text-xs text-slate-500">
                            {d.student_name} · {d.class_name}
                          </p>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{d.billing_period}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatBDT(net)}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {formatBDT(d.paid_amount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatBDT(bal)}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusText status={d.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Transaction History */}
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Payment History &amp; Printable Invoices</h2>
          <DataTable
            data={payerTransactions}
            columns={txnColumns}
            keyExtractor={(t) => t.id}
            loading={loading}
            emptyTitle="No payments recorded yet"
            emptyDescription="Completed cash, bank transfer, or mobile banking payments will appear here with printable invoices."
          />
        </div>

        {/* Dynamic Payment Checkout Modal */}
        <Modal
          open={checkoutModalOpen}
          onClose={() => setCheckoutModalOpen(false)}
          title="Fee Payment Checkout"
          description="Select any payment option enabled by your institution"
          maxWidth="md"
        >
          {!initiatedTxn ? (
            <div className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 flex items-center justify-between">
                <span className="text-sm text-slate-600">Total Selected Payable</span>
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {formatBDT(selectedPayerTotal)}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">Available Payment Options</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activePayerGateways.map((gw) => (
                    <button
                      key={gw.provider}
                      type="button"
                      onClick={() => setPaymentMethod(gw.provider)}
                      className={`p-3 border rounded-md text-left transition-colors ${
                        paymentMethod === gw.provider
                          ? 'border-blue-700 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-sm font-semibold">{getGatewayDisplayName(gw)}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {gw.account_number || gw.merchant_name || 'Mobile Banking'} ({gw.mode})
                      </p>
                    </button>
                  ))}
                  {activePayerBanks.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('bank_transfer');
                        if (!selectedBankId) setSelectedBankId(String(activePayerBanks[0].id));
                      }}
                      className={`p-3 border rounded-md text-left transition-colors ${
                        paymentMethod === 'bank_transfer'
                          ? 'border-blue-700 bg-blue-50 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <p className="text-sm font-semibold">Bank Transfer / Deposit</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {activePayerBanks.length} bank account(s) connected
                      </p>
                    </button>
                  )}
                </div>
              </div>

              {paymentMethod === 'bank_transfer' && activePayerBanks.length > 0 && (
                <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Select Destination Bank</label>
                    <select
                      value={selectedBankId ?? ''}
                      onChange={(e) => setSelectedBankId(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      {activePayerBanks.map((b) => (
                        <option key={b.id} value={String(b.id)}>
                          {b.bank_name} — {b.account_number}
                        </option>
                      ))}
                    </select>
                  </div>
                  {(() => {
                    const bank = activePayerBanks.find((b) => String(b.id) === selectedBankId);
                    if (!bank) return null;
                    return (
                      <div className="space-y-1 text-slate-700 bg-white border border-slate-200 rounded p-2.5">
                        <p><span className="text-slate-500">Account Title:</span> <span className="font-medium text-slate-900">{bank.account_title}</span></p>
                        <p><span className="text-slate-500">Account No:</span> <span className="font-mono font-semibold text-slate-900">{bank.account_number}</span></p>
                        {bank.branch_name && <p><span className="text-slate-500">Branch:</span> {bank.branch_name}</p>}
                        {bank.routing_number && <p><span className="text-slate-500">Routing:</span> <span className="font-mono">{bank.routing_number}</span></p>}
                        {bank.swift_code && <p><span className="text-slate-500">SWIFT:</span> <span className="font-mono">{bank.swift_code}</span></p>}
                        {bank.iban && <p><span className="text-slate-500">IBAN:</span> <span className="font-mono">{bank.iban}</span></p>}
                        {bank.notes && <p className="text-slate-600 pt-1 border-t border-slate-100">{bank.notes}</p>}
                      </div>
                    );
                  })()}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Bank Slip / Reference No.</label>
                      <input
                        type="text"
                        value={bankTransferRef}
                        onChange={(e) => setBankTransferRef(e.target.value)}
                        placeholder="e.g., TRF-99421"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Notes (Optional)</label>
                      <input
                        type="text"
                        value={bankTransferNotes}
                        onChange={(e) => setBankTransferNotes(e.target.value)}
                        placeholder="Depositor name / branch"
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleInitiateOnlinePayment}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
                >
                  {saving
                    ? 'Processing...'
                    : paymentMethod === 'bank_transfer'
                      ? 'Submit Bank Transfer Details'
                      : 'Proceed to Payment'}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleVerifyOnlinePayment} className="space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Merchant</span>
                  <span className="font-medium text-slate-900">{initiatedTxn.merchantName}</span>
                </div>
                {initiatedTxn.accountNumber && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Wallet / Account</span>
                    <span className="font-mono font-medium text-slate-900">{initiatedTxn.accountNumber}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Internal Txn ID</span>
                  <span className="font-mono font-medium text-slate-900">{initiatedTxn.internalTxnId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Invoice Number</span>
                  <span className="font-mono font-medium text-slate-900">{initiatedTxn.invoiceNumber}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
                  <span className="font-medium text-slate-700">Verified Payable Amount</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatBDT(initiatedTxn.payableAmount)}
                  </span>
                </div>
                {initiatedTxn.gatewayNotes && (
                  <p className="text-[11px] text-slate-600 pt-1">{initiatedTxn.gatewayNotes}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {(initiatedTxn.customProviderName || initiatedTxn.paymentMethod).toUpperCase()} Reference / TrxID ({initiatedTxn.gatewayMode})
                </label>
                <input
                  type="text"
                  required
                  value={gatewayRefInput}
                  onChange={(e) => setGatewayRefInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50"
                >
                  {saving ? 'Verifying...' : 'Confirm & Verify Payment'}
                </button>
              </div>
            </form>
          )}
        </Modal>

        <InvoiceModal open={invoiceOpen} onClose={() => setInvoiceOpen(false)} data={invoiceData} />
      </div>
    );
  }

  // =========================================================================
  // ADMIN / ACCOUNTANT VIEW
  // =========================================================================
  const STANDALONE_HEADERS: Partial<Record<FinanceTabId, { title: string; subtitle: string }>> = {
    overview: {
      title: t('finance.tabOverview', 'Collection Overview'),
      subtitle: 'Live fee collection statistics, class-wise breakdown, and fee purpose summary.',
    },
    'due-collection': {
      title: 'Student Due Collection',
      subtitle: 'Select students with pending or partial dues to collect fees immediately at the counter.',
    },
    dues: {
      title: 'Student Fees Due',
      subtitle: 'Manage student fee dues, adjust discounts/late fees, bulk import CSV dues, or generate monthly dues.',
    },
    cash: {
      title: 'Counter Cash Collection',
      subtitle: 'Collect student fees at the accounts counter with multi-purpose breakdown and printable receipts.',
    },
    purposes: {
      title: 'Fee Purpose & Structures',
      subtitle: 'Define fee categories and configure class-wise fee schedules.',
    },
    transactions: {
      title: 'Transaction & Invoice',
      subtitle: 'Review completed or pending payment transactions and print official receipts.',
    },
    salary: {
      title: t('finance.tabSalary', 'Staff & Teacher Salary Management'),
      subtitle: 'Manage staff salary profiles, monthly salary sheets, deductions, payments, and increments.',
    },
    gateways: {
      title: 'Payment & Bank Setup',
      subtitle: 'Configure optional mobile banking wallets, bank accounts, or manual cash-only mode.',
    },
  };

  const standaloneMeta = hideInternalTabs ? STANDALONE_HEADERS[tab] : undefined;

  return (
    <div className="space-y-6">
      {!hideInternalTabs ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">
              {t('finance.title', 'Fee Management & Payment Collection')}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Manage fee purposes, class structures, bulk dues, counter cash/bank collections, and optional payment integrations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setGenerateModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Generate Monthly Dues</span>
            </button>
          </div>
        </div>
      ) : standaloneMeta ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">{standaloneMeta.title}</h1>
            <p className="text-sm text-slate-500 mt-1">{standaloneMeta.subtitle}</p>
          </div>
          {(tab === 'dues' || tab === 'due-collection') && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setGenerateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Generate Monthly Dues</span>
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* Sub-navigation (hidden when driven by sidebar) */}
      {!hideInternalTabs && (
        <div className="flex flex-wrap gap-1 border-b border-slate-200">
          {(
            [
              { id: 'overview', label: t('finance.tabOverview', 'Collection Overview') },
              { id: 'dues', label: t('finance.tabDues', 'Student Fee Dues') },
              { id: 'cash', label: t('finance.tabCash', 'Counter Cash Collection') },
              { id: 'purposes', label: t('finance.tabPurposes', 'Fee Purposes & Structures') },
              { id: 'transactions', label: t('finance.tabTransactions', 'Transactions & Invoices') },
              { id: 'income-expense', label: t('finance.tabIncomeExpense', 'Income & Expense') },
              { id: 'ledger', label: t('finance.tabLedger', 'General Ledger') },
              { id: 'salary', label: t('finance.tabSalary', 'Staff & Teacher Salary') },
              { id: 'gateways', label: t('finance.tabGateways', 'Payment & Bank Setup') },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSwitchTab(item.id)}
              className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'border-blue-700 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Today&apos;s Collection</span>
                <Banknote className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-2">
                {loading ? '—' : formatBDT(stats.dailyCollection)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Monthly Collection</span>
                <Wallet className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-emerald-700 mt-2">
                {loading ? '—' : formatBDT(stats.monthlyCollection)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Pending Dues</span>
                <FileText className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 mt-2">
                {loading ? '—' : formatBDT(stats.totalPendingDues)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {stats.dueStudentCount} students with due · {stats.paidStudentCount} cleared
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Cash vs Digital / Bank</span>
                <CreditCard className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-2">
                Cash: {formatBDT(stats.cashTotal)}
              </p>
              <p className="text-sm font-mono tabular-nums font-semibold text-blue-700 mt-0.5">
                Digital / Bank: {formatBDT(stats.onlineTotal)}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Waived/Disc: {formatBDT(stats.totalWaivedOrDiscount)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-semibold text-slate-900">Class-wise Collection &amp; Dues</h2>
              </div>
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50/40">
                    <th className="px-4 py-2">Class</th>
                    <th className="px-4 py-2 text-right">Collected</th>
                    <th className="px-4 py-2 text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {byClass.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-6 text-center text-xs text-slate-500">
                        No fee dues generated yet.
                      </td>
                    </tr>
                  ) : (
                    byClass.map((row) => (
                      <tr key={row.class_name}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{row.class_name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {formatBDT(row.collected)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                          {formatBDT(row.pending)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-semibold text-slate-900">Purpose-wise Fee Breakdown</h2>
              </div>
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600 bg-slate-50/40">
                    <th className="px-4 py-2">Fee Purpose</th>
                    <th className="px-4 py-2 text-right">Collected</th>
                    <th className="px-4 py-2 text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {byPurpose.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-6 text-center text-xs text-slate-500">
                        No fee breakdown data yet.
                      </td>
                    </tr>
                  ) : (
                    byPurpose.map((row) => (
                      <tr key={row.purpose_name}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{row.purpose_name}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {formatBDT(row.collected)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700">
                          {formatBDT(row.pending)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'due-collection' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Unpaid Fee Records</p>
              <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                {loading ? '—' : dueCollectionSummary.pendingRecords}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Students With Pending Dues</p>
              <p className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                {loading ? '—' : dueCollectionSummary.uniqueStudents}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-500">Total Collectible Balance</p>
              <p className="text-2xl font-semibold font-mono tabular-nums text-red-700 mt-1">
                {loading ? '—' : formatBDT(dueCollectionSummary.totalBalance)}
              </p>
            </div>
          </div>

          <DataTable
            data={unpaidDueCollectionRows}
            columns={dueCollectionColumns}
            keyExtractor={(d) => d.id}
            loading={loading}
            searchValue={dueSearch}
            onSearchChange={setDueSearch}
            searchPlaceholder="Search student, student ID, fee, or period..."
            filters={
              <select
                value={dueClassFilter ?? 'all'}
                onChange={(e) => setDueClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            }
            emptyTitle="No pending student dues"
            emptyDescription="All generated student dues for the selected filters are settled."
          />
        </div>
      )}

      {tab === 'dues' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <CsvExportButton
              label="Export Dues CSV"
              filename="student-fee-dues-export.csv"
              columns={[
                { header: 'student_code', accessor: (d) => d.student_code || '' },
                { header: 'student_name', accessor: (d) => d.student_name || '' },
                { header: 'class_name', accessor: (d) => d.class_name || '' },
                { header: 'fee_code', accessor: (d) => d.fee_code || '' },
                { header: 'fee_name', accessor: (d) => d.fee_name || '' },
                { header: 'billing_period', accessor: (d) => d.billing_period },
                { header: 'amount', accessor: (d) => d.amount },
                { header: 'discount_amount', accessor: (d) => d.discount_amount },
                { header: 'late_fee', accessor: (d) => d.late_fee },
                { header: 'paid_amount', accessor: (d) => d.paid_amount },
                { header: 'status', accessor: (d) => d.status },
                { header: 'due_date', accessor: (d) => d.due_date || '' },
              ] as CsvColumnDef<StudentFeeDueRecord>[]}
              rows={filteredDues}
            />
            <button
              type="button"
              onClick={() => setBulkDuesOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Dues CSV</span>
            </button>
          </div>

          <DataTable
            data={filteredDues}
            columns={dueColumns}
            keyExtractor={(d) => d.id}
            loading={loading}
            searchValue={dueSearch}
            onSearchChange={setDueSearch}
            searchPlaceholder="Search student, student ID, fee, or period..."
            filters={
              <>
                <select
                  value={dueClassFilter ?? 'all'}
                  onChange={(e) => setDueClassFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={dueStatusFilter ?? 'all'}
                  onChange={(e) => setDueStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="due">Due</option>
                  <option value="partial">Partial</option>
                  <option value="paid">Paid</option>
                  <option value="waived">Waived</option>
                </select>
              </>
            }
            emptyTitle="No student fee dues found"
            emptyDescription="Configure class fee structures, import CSV dues, or click Generate Monthly Dues."
          />
        </div>
      )}

      {tab === 'cash' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Step 1 Student ID + Step 2 One-by-one Purpose & Amount Builder */}
          <div className="lg:col-span-7 space-y-5">
            {/* Step 1: Student ID Selection */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {t('finance.cashTitle', 'Counter Cash Payment Collection')}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Step 1: Identify the student by Student ID, then add one or multiple payment purposes and review the summary before confirming.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Filter by Student ID or Name
                  </label>
                  <input
                    type="text"
                    value={cashStudentSearch}
                    onChange={(e) => setCashStudentSearch(e.target.value)}
                    placeholder="Type Student ID (e.g., STU-2026) or name..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('finance.cashStudentLabel', 'Select Student ID')}
                  </label>
                  <select
                    value={cashStudentId ?? ''}
                    onChange={(e) => handleSelectCashStudent(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Choose Student ID...</option>
                    {filteredCashStudents.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.student_code || `ID-${s.id}`} — {s.full_name} ({s.class_name || 'Unassigned'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedCashStudent && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500">Student ID</p>
                    <p className="font-mono font-semibold text-slate-900 mt-0.5">
                      {selectedCashStudent.student_code || `ID-${selectedCashStudent.id}`}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Student Name</p>
                    <p className="font-semibold text-slate-900 mt-0.5">{selectedCashStudent.full_name}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Class / Roll</p>
                    <p className="text-slate-900 mt-0.5">
                      {selectedCashStudent.class_name || 'Unassigned'} · Roll {selectedCashStudent.roll_number || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Guardian Contact</p>
                    <p className="font-mono text-slate-700 mt-0.5">
                      {selectedCashStudent.guardian_phone || selectedCashStudent.email}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Individual Purpose-by-Purpose Builder */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Step 2: Select Payment Purposes &amp; Amounts (One by One)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a payment purpose such as Tuition Fee, Admission Fee, or Examination Fee, enter the collected amount, and click Add Payment Purpose.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Purpose</label>
                  <select
                    disabled={!cashStudentId}
                    value={cashPurposeSelectId ?? ''}
                    onChange={(e) => handleSelectCashPurpose(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                  >
                    <option value="">Select purpose...</option>
                    {activePurposes.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name} ({p.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Period / Term</label>
                  <input
                    type="text"
                    disabled={!cashStudentId}
                    value={cashPurposePeriodInput}
                    onChange={(e) => setCashPurposePeriodInput(e.target.value)}
                    placeholder="2026-12"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount (BDT ৳)</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    disabled={!cashStudentId}
                    value={cashPurposeAmountInput}
                    onChange={(e) => setCashPurposeAmountInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md disabled:bg-slate-50"
                  />
                </div>
              </div>

              {cashPurposeSelectId && cashStudentDues.some((d) => Number(d.fee_purpose_id) === Number(cashPurposeSelectId)) && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Apply to Existing Pending Due (Optional)
                  </label>
                  <select
                    value={cashPurposeLinkedDueId ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCashPurposeLinkedDueId(val);
                      const found = cashStudentDues.find((d) => String(d.id) === val);
                      if (found) {
                        const bal = Math.max(
                          0,
                          Number(found.amount) - Number(found.discount_amount) + Number(found.late_fee) - Number(found.paid_amount)
                        );
                        setCashPurposePeriodInput(found.billing_period);
                        setCashPurposeAmountInput(String(bal));
                      }
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Direct Counter Charge (New Item)</option>
                    {cashStudentDues
                      .filter((d) => Number(d.fee_purpose_id) === Number(cashPurposeSelectId))
                      .map((d) => {
                        const bal = Math.max(
                          0,
                          Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)
                        );
                        return (
                          <option key={d.id} value={String(d.id)}>
                            Pending Due · {d.billing_period} (Remaining {formatBDT(bal)})
                          </option>
                        );
                      })}
                  </select>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!cashStudentId || !cashPurposeSelectId || !cashPurposeAmountInput}
                  onClick={handleAddPurposeToCart}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t('finance.cashAddPurposeButton', 'Add Payment Purpose')}</span>
                </button>
              </div>

              {/* Quick-add list of student's existing pending dues */}
              {cashStudentId && cashStudentDues.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    Outstanding Student Dues (Quick Add)
                  </p>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {cashStudentDues.map((d) => {
                      const bal = Math.max(
                        0,
                        Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount)
                      );
                      const alreadyAdded = cashCart.some((c) => c.dueId === d.id);
                      return (
                        <div key={d.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                          <div>
                            <p className="font-medium text-slate-900">{d.fee_name}</p>
                            <p className="font-mono text-slate-500">
                              Period: {d.billing_period} · Balance: {formatBDT(bal)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={alreadyAdded}
                            onClick={() => handleQuickAddDueToCart(d)}
                            className="px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 whitespace-nowrap"
                          >
                            {alreadyAdded ? 'Added' : 'Add to Summary'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Step 3: Payment Channel & Notes */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Step 3: Counter Channel &amp; Receipt Notes</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Collection Method</label>
                  <select
                    value={cashMethod || 'cash'}
                    onChange={(e) => setCashMethod(e.target.value as 'cash' | 'bank_transfer')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="cash">Manual Cash (Accounts Counter)</option>
                    {bankAccounts.length > 0 && (
                      <option value="bank_transfer">Bank Deposit / Transfer</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Receipt Notes (Optional)</label>
                  <input
                    type="text"
                    value={cashNotes}
                    onChange={(e) => setCashNotes(e.target.value)}
                    placeholder="e.g., Received at accounts counter"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {cashMethod === 'bank_transfer' && bankAccounts.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Bank Account</label>
                    <select
                      value={cashBankAccountId ?? ''}
                      onChange={(e) => setCashBankAccountId(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                    >
                      <option value="">Select bank...</option>
                      {bankAccounts.map((b) => (
                        <option key={b.id} value={String(b.id)}>
                          {b.bank_name} ({b.account_number})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Bank Slip / Ref No.</label>
                    <input
                      type="text"
                      value={cashBankRef}
                      onChange={(e) => setCashBankRef(e.target.value)}
                      placeholder="e.g., SLIP-2026-102"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Live Summary Panel, Grand Total & Review/Confirm */}
          <div className="lg:col-span-5 lg:sticky lg:top-20">
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {t('finance.cashSummaryTitle', 'Payment Collection Summary')}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {cashReviewMode ? 'Verify student & itemized amounts before confirming' : `${cashCart.length} payment purpose(s) selected`}
                  </p>
                </div>
                <Receipt className="w-4 h-4 text-slate-400" />
              </div>

              <div className="p-5 space-y-4">
                {/* Student Snapshot */}
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
                  {selectedCashStudent ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Student ID</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {selectedCashStudent.student_code || `ID-${selectedCashStudent.id}`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Name &amp; Class</span>
                        <span className="font-medium text-slate-900">
                          {selectedCashStudent.full_name} · {selectedCashStudent.class_name || 'Unassigned'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-slate-500 text-center py-1">No Student ID selected yet.</p>
                  )}
                </div>

                {/* Selected Payment Purposes List */}
                {cashCart.length === 0 ? (
                  <div className="border border-dashed border-slate-200 rounded-md p-6 text-center text-xs text-slate-500">
                    Add one or more payment purposes from the left panel to calculate the Grand Total.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                    {cashCart.map((item) => (
                      <div key={item.lineId} className="p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-900 truncate">{item.purposeName}</p>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {item.purposeCode} · {item.billingPeriod} · {item.dueId ? 'Pending Due' : 'Direct Charge'}
                          </p>
                        </div>

                        {cashReviewMode ? (
                          <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 shrink-0">
                            {formatBDT(Number(item.amount))}
                          </span>
                        ) : (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              min="1"
                              step="0.01"
                              value={item.amount}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setCashCart((prev) =>
                                  prev.map((c) => (c.lineId === item.lineId ? { ...c, amount: nextVal } : c))
                                );
                              }}
                              aria-label={`${item.purposeName} amount`}
                              className="w-24 px-2 py-1 text-right text-xs font-mono tabular-nums border border-slate-300 rounded bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setCashCart((prev) => prev.filter((c) => c.lineId !== item.lineId));
                                setCashReviewMode(false);
                              }}
                              title="Remove payment purpose"
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Grand Total */}
                <div className="bg-slate-900 text-white rounded-md px-4 py-3.5 flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                    {t('finance.cashGrandTotalLabel', 'Grand Total')}
                  </span>
                  <span className="text-xl font-bold font-mono tabular-nums">
                    {formatBDT(cashGrandTotal)}
                  </span>
                </div>

                {/* Review Banner or Action Buttons */}
                {!cashReviewMode ? (
                  <button
                    type="button"
                    disabled={!cashStudentId || !hasValidCashItems}
                    onClick={() => setCashReviewMode(true)}
                    className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors disabled:opacity-50"
                  >
                    {t('finance.cashReviewButton', 'Review & Confirm')}
                  </button>
                ) : (
                  <div className="space-y-3 pt-1">
                    <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                      <p className="font-semibold">Ready for Final Confirmation</p>
                      <p>
                        Collecting <span className="font-mono font-bold">{formatBDT(cashGrandTotal)}</span> via{' '}
                        <span className="font-semibold uppercase">{cashMethod.replace('_', ' ')}</span> for{' '}
                        <span className="font-semibold">{selectedCashStudent?.full_name}</span> ({cashCart.length} purpose item(s)).
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setCashReviewMode(false)}
                        className="px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                      >
                        Back to Edit
                      </button>
                      <button
                        type="button"
                        disabled={saving || !cashStudentId || !hasValidCashItems}
                        onClick={handleCashCollect}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {saving
                            ? 'Recording Collection...'
                            : t('finance.cashConfirmButton', 'Confirm & Complete Cash Collection')}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'purposes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Fee Purposes</h2>
              <button
                type="button"
                onClick={() => setPurposeModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Purpose</span>
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {purposes.map((p) => (
                <div key={p.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      {p.name} <span className="font-mono text-xs text-slate-500">({p.code})</span>
                    </p>
                    <p className="text-xs text-slate-500 capitalize">
                      {p.frequency.replace('_', ' ')} · {p.is_mandatory ? 'Mandatory' : 'Optional'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusText status={p.status} />
                    <button
                      type="button"
                      onClick={() => handleTogglePurpose(p)}
                      className="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 rounded"
                    >
                      {p.status === 'active' ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Class Fee Structures</h2>
              <button
                type="button"
                onClick={() => setStructureModalOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Set Class Fee</span>
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {structures.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No class fee structures configured yet. Click Set Class Fee to assign amounts.
                </p>
              ) : (
                structures.map((st) => (
                  <div key={st.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        {st.class_name} — {st.purpose_name}
                      </p>
                      <p className="text-xs text-slate-500">
                        Session {st.session_name} · Late fee {formatBDT(st.late_fee)}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                        {formatBDT(st.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteStructure(st.id)}
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'transactions' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <CsvExportButton
              label="Export Transactions CSV"
              filename="payment-transactions-export.csv"
              columns={[
                { header: 'invoice_number', accessor: (t) => t.invoice_number },
                { header: 'internal_txn_id', accessor: (t) => t.internal_txn_id },
                { header: 'student_code', accessor: (t) => t.student_code || '' },
                { header: 'student_name', accessor: (t) => t.student_name || '' },
                { header: 'class_name', accessor: (t) => t.class_name || '' },
                { header: 'payment_method', accessor: (t) => t.payment_method },
                { header: 'bank_name', accessor: (t) => t.bank_name || '' },
                { header: 'gateway_txn_id', accessor: (t) => t.gateway_txn_id || '' },
                { header: 'total_amount', accessor: (t) => t.total_amount },
                { header: 'status', accessor: (t) => t.status },
                { header: 'notes', accessor: (t) => t.notes || '' },
                { header: 'created_at', accessor: (t) => t.created_at },
              ] as CsvColumnDef<PaymentTransactionRecord>[]}
              rows={transactions}
            />
          </div>

          <DataTable
            data={transactions}
            columns={txnColumns}
            keyExtractor={(t) => t.id}
            loading={loading}
            emptyTitle="No payment transactions yet"
            emptyDescription="Counter cash, bank deposits, and online payments will appear here."
          />
        </div>
      )}

      {tab === 'gateways' && (
        <div className="space-y-6">
          {/* Section 1: Payment Mode Policy (Flexible vs Manual Cash Only) */}
          <form onSubmit={handleSaveFinanceConfig} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Organization Payment Mode (Optional Automation)</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Payment gateway and bank integrations are completely optional. Skip them entirely or run in Manual Cash Only mode.
                </p>
              </div>
              <StatusText status={financeConfig.paymentMode === 'manual_cash_only' ? 'Manual Cash Only' : 'Flexible Mode'} />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label
                className={`p-4 border rounded-md cursor-pointer transition-colors ${
                  financeConfig.paymentMode === 'flexible'
                    ? 'border-blue-700 bg-blue-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="paymentMode"
                    disabled={!isOrgAdmin}
                    checked={financeConfig.paymentMode === 'flexible'}
                    onChange={() => setFinanceConfig((prev) => ({ ...prev, paymentMode: 'flexible' }))}
                  />
                  <span className="text-sm font-semibold text-slate-900">Flexible Mode (Cash + Optional Digital / Bank)</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 pl-5">
                  Accept manual cash at counter plus any mobile banking gateways or bank accounts you choose to connect below.
                </p>
              </label>

              <label
                className={`p-4 border rounded-md cursor-pointer transition-colors ${
                  financeConfig.paymentMode === 'manual_cash_only'
                    ? 'border-blue-700 bg-blue-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="paymentMode"
                    disabled={!isOrgAdmin}
                    checked={financeConfig.paymentMode === 'manual_cash_only'}
                    onChange={() => setFinanceConfig((prev) => ({ ...prev, paymentMode: 'manual_cash_only' }))}
                  />
                  <span className="text-sm font-semibold text-slate-900">Manual Cash Only (Skip All Gateways &amp; Banks)</span>
                </div>
                <p className="text-xs text-slate-500 mt-1 pl-5">
                  Manage all financial transactions manually through office cash collections without any online or bank automation.
                </p>
              </label>
            </div>

            {financeConfig.paymentMode === 'flexible' && (
              <div className="flex flex-wrap gap-6 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!isOrgAdmin}
                    checked={financeConfig.allowOnlinePayments}
                    onChange={(e) => setFinanceConfig((prev) => ({ ...prev, allowOnlinePayments: e.target.checked }))}
                  />
                  <span>Enable configured mobile banking gateways for student/guardian checkout</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!isOrgAdmin}
                    checked={financeConfig.allowBankTransfers}
                    onChange={(e) => setFinanceConfig((prev) => ({ ...prev, allowBankTransfers: e.target.checked }))}
                  />
                  <span>Enable connected bank transfer instructions for student/guardian deposits</span>
                </label>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Optional Finance &amp; Payment Notes</label>
              <textarea
                rows={2}
                disabled={!isOrgAdmin}
                value={financeConfig.financeNotes}
                onChange={(e) => setFinanceConfig((prev) => ({ ...prev, financeNotes: e.target.value }))}
                placeholder="e.g., Office cash counter open Sun–Thu 9:00 AM–3:00 PM, or bank deposit reference instructions..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>

            {isOrgAdmin && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Payment Mode Settings'}
                </button>
              </div>
            )}
          </form>

          {/* Section 2: Optional Mobile Banking Gateways */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Mobile Banking Gateways (Optional)</h2>
                <p className="text-xs text-slate-500">
                  Connect bKash, Nagad, Rocket, Upay, SSLCommerz, or any custom mobile banking service. Leave unconfigured to skip.
                </p>
              </div>
              <div className="inline-flex items-center gap-1.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-md">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>API Keys encrypted via AES-256-GCM</span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {GATEWAY_CATALOG.map((item) => {
                const cfg = gateways.find((g) => g.provider === item.provider);
                return (
                  <div key={item.provider} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {cfg ? getGatewayDisplayName(cfg) : item.label}
                        </h3>
                        <p className="text-[11px] text-slate-500">{item.subtitle}</p>
                      </div>
                      <StatusText status={cfg?.status || 'skipped'} />
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Merchant</span>
                        <span className="font-medium text-slate-900 truncate">{cfg?.merchant_name || 'Skipped / Optional'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Wallet / Account</span>
                        <span className="font-mono text-slate-700">{cfg?.account_number || cfg?.merchant_id || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Environment</span>
                        <span className="capitalize font-medium text-slate-800">{cfg?.mode || '—'}</span>
                      </div>
                      {cfg?.notes && (
                        <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100 line-clamp-2">
                          {cfg.notes}
                        </p>
                      )}
                    </div>
                    {isOrgAdmin && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setGatewayForm({
                              provider: item.provider,
                              customProviderName: cfg?.custom_provider_name || '',
                              merchantName: cfg?.merchant_name || `${item.label} Merchant`,
                              merchantId: cfg?.merchant_id || '',
                              accountNumber: cfg?.account_number || '',
                              mode: cfg?.mode || 'sandbox',
                              status: cfg?.status || 'active',
                              notes: cfg?.notes || '',
                              appKey: '',
                              appSecret: '',
                            });
                            setGatewayEditOpen(true);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          <Settings2 className="w-3.5 h-3.5" />
                          <span>{cfg ? 'Edit' : 'Connect'}</span>
                        </button>
                        {cfg && (
                          <button
                            type="button"
                            onClick={() => handleRemoveGateway(item.provider)}
                            title="Remove / Skip Gateway"
                            className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Optional Bank Connections */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Landmark className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Connected Bank Accounts (Optional)</h2>
                  <p className="text-xs text-slate-500">
                    Connect any bank of your choice with branch, routing/SWIFT/IBAN, and optional notes — or skip if not needed.
                  </p>
                </div>
              </div>
              {isOrgAdmin && (
                <button
                  type="button"
                  onClick={openAddBank}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap self-start"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Bank Account</span>
                </button>
              )}
            </div>

            {bankAccounts.length === 0 ? (
              <div className="p-8 text-center">
                <Building2 className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-800">No bank accounts connected</p>
                <p className="text-xs text-slate-500 mt-1">
                  Bank integration is optional. Add a bank account if your institution accepts bank deposits or transfers.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {bankAccounts.map((bank) => (
                  <div key={bank.id} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900">{bank.bank_name}</p>
                        {bank.branch_name && <span className="text-xs text-slate-500">· {bank.branch_name}</span>}
                        <StatusText status={bank.status} />
                      </div>
                      <p className="text-xs text-slate-700">
                        Account Title: <span className="font-medium">{bank.account_title}</span> · Account No:{' '}
                        <span className="font-mono font-semibold text-slate-900">{bank.account_number}</span>
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {[
                          bank.routing_number ? `Routing: ${bank.routing_number}` : '',
                          bank.swift_code ? `SWIFT: ${bank.swift_code}` : '',
                          bank.iban ? `IBAN: ${bank.iban}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No routing/SWIFT codes entered'}
                      </p>
                      {bank.notes && <p className="text-xs text-slate-600">{bank.notes}</p>}
                    </div>
                    {isOrgAdmin && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditBank(bank)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBank(bank.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'income-expense' && <IncomeExpenseSection onDataChanged={loadAdminData} />}

      {tab === 'ledger' && <GeneralLedgerSection />}

      {tab === 'salary' && (
        <StaffSalaryManagementModule
          mode={isSalaryAdmin ? 'admin' : 'accountant'}
          embedded
        />
      )}

      {/* Modals */}
      <Modal open={purposeModalOpen} onClose={() => setPurposeModalOpen(false)} title="Create Fee Purpose" maxWidth="sm">
        <form onSubmit={handleCreatePurpose} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Fee Name</label>
            <input
              type="text"
              required
              value={purposeForm.name}
              onChange={(e) => setPurposeForm({ ...purposeForm, name: e.target.value })}
              placeholder="e.g. Monthly Tuition Fee"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Code</label>
              <input
                type="text"
                required
                value={purposeForm.code}
                onChange={(e) => setPurposeForm({ ...purposeForm, code: e.target.value.toUpperCase() })}
                placeholder="TUITION"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Frequency</label>
              <select
                value={purposeForm.frequency || 'monthly'}
                onChange={(e) => setPurposeForm({ ...purposeForm, frequency: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="monthly">Monthly</option>
                <option value="term">Term / Exam</option>
                <option value="yearly">Yearly</option>
                <option value="one_time">One-Time</option>
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={purposeForm.isMandatory}
              onChange={(e) => setPurposeForm({ ...purposeForm, isMandatory: e.target.checked })}
            />
            <span>Mandatory fee for assigned classes</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPurposeModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Save Purpose
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={structureModalOpen} onClose={() => setStructureModalOpen(false)} title="Configure Class Fee Structure" maxWidth="md">
        <form onSubmit={handleSaveStructure} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Session</label>
              <select
                required
                value={structureForm.sessionId ?? ''}
                onChange={(e) => setStructureForm({ ...structureForm, sessionId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select session...</option>
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
              <select
                required
                value={structureForm.classId ?? ''}
                onChange={(e) => setStructureForm({ ...structureForm, classId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select class...</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fee Purpose</label>
              <select
                required
                value={structureForm.feePurposeId ?? ''}
                onChange={(e) => setStructureForm({ ...structureForm, feePurposeId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select fee...</option>
                {purposes.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount (BDT ৳)</label>
              <input
                type="number"
                required
                min="0"
                step="0.01"
                value={structureForm.amount}
                onChange={(e) => setStructureForm({ ...structureForm, amount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Late Fee (৳)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={structureForm.lateFee}
                onChange={(e) => setStructureForm({ ...structureForm, lateFee: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
              <input
                type="date"
                value={structureForm.dueDate}
                onChange={(e) => setStructureForm({ ...structureForm, dueDate: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setStructureModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Save Structure
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={generateModalOpen}
        onClose={() => setGenerateModalOpen(false)}
        title="Generate Monthly Fee Dues"
        description="Safely creates dues from class fee structures while preventing duplicate billing for the same period."
        maxWidth="md"
      >
        <form onSubmit={handleGenerateDues} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
              <select
                required
                value={generateForm.sessionId ?? ''}
                onChange={(e) => setGenerateForm({ ...generateForm, sessionId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select session...</option>
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Billing Period</label>
              <input
                type="month"
                required
                value={generateForm.billingPeriod}
                onChange={(e) => setGenerateForm({ ...generateForm, billingPeriod: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Filter by Class (Optional)</label>
              <select
                value={generateForm.classId ?? ''}
                onChange={(e) => setGenerateForm({ ...generateForm, classId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Configured Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Filter by Fee Purpose (Optional)</label>
              <select
                value={generateForm.feePurposeId ?? ''}
                onChange={(e) => setGenerateForm({ ...generateForm, feePurposeId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Fee Purposes</option>
                {purposes.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setGenerateModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              {saving ? 'Generating...' : 'Generate Dues'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title="Adjust Fee / Apply Discount or Waiver"
        description={adjustTarget ? `${adjustTarget.student_name} · ${adjustTarget.fee_name} (${adjustTarget.billing_period})` : undefined}
        maxWidth="sm"
      >
        <form onSubmit={handleAdjustDue} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Discount Amount (৳)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={adjustForm.discountAmount}
                onChange={(e) => setAdjustForm({ ...adjustForm, discountAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Late Fee (৳)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={adjustForm.lateFee}
                onChange={(e) => setAdjustForm({ ...adjustForm, lateFee: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={adjustForm.waive}
              onChange={(e) => setAdjustForm({ ...adjustForm, waive: e.target.checked })}
            />
            <span>Mark entire fee due as Waived</span>
          </label>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Audit Reason</label>
            <input
              type="text"
              required
              value={adjustForm.reason}
              onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
              placeholder="e.g. Merit scholarship / Sibling waiver"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjustTarget(null)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Save &amp; Audit</span>
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={gatewayEditOpen}
        onClose={() => setGatewayEditOpen(false)}
        title={`Configure ${GATEWAY_CATALOG.find((g) => g.provider === gatewayForm.provider)?.label || gatewayForm.provider.toUpperCase()}`}
        maxWidth="md"
      >
        <form onSubmit={handleSaveGateway} className="space-y-3">
          {gatewayForm.provider === 'other_mfs' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Banking Service Name</label>
              <input
                type="text"
                required
                value={gatewayForm.customProviderName}
                onChange={(e) => setGatewayForm({ ...gatewayForm, customProviderName: e.target.value })}
                placeholder="e.g., Tap, SureCash, mCash, OK Wallet"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Merchant / Account Name</label>
              <input
                type="text"
                required
                value={gatewayForm.merchantName}
                onChange={(e) => setGatewayForm({ ...gatewayForm, merchantName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Wallet / Account Number</label>
              <input
                type="text"
                value={gatewayForm.accountNumber}
                onChange={(e) => setGatewayForm({ ...gatewayForm, accountNumber: e.target.value })}
                placeholder="e.g., 017XXXXXXXX"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Merchant ID (Optional)</label>
              <input
                type="text"
                value={gatewayForm.merchantId}
                onChange={(e) => setGatewayForm({ ...gatewayForm, merchantId: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mode</label>
              <select
                value={gatewayForm.mode || 'sandbox'}
                onChange={(e) => setGatewayForm({ ...gatewayForm, mode: e.target.value as 'sandbox' | 'live' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="sandbox">Sandbox</option>
                <option value="live">Live Production</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={gatewayForm.status || 'active'}
                onChange={(e) => setGatewayForm({ ...gatewayForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">API / App Key (Optional)</label>
              <input
                type="password"
                value={gatewayForm.appKey}
                onChange={(e) => setGatewayForm({ ...gatewayForm, appKey: e.target.value })}
                placeholder="Leave blank if manual wallet"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">API / App Secret (Optional)</label>
              <input
                type="password"
                value={gatewayForm.appSecret}
                onChange={(e) => setGatewayForm({ ...gatewayForm, appSecret: e.target.value })}
                placeholder="Leave blank to keep existing"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Optional Payment Instructions / Notes</label>
            <textarea
              rows={2}
              value={gatewayForm.notes}
              onChange={(e) => setGatewayForm({ ...gatewayForm, notes: e.target.value })}
              placeholder="e.g., Use Student ID as payment reference when sending fees."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setGatewayEditOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Save Gateway Config
            </button>
          </div>
        </form>
      </Modal>

      {/* Bank Account Add / Edit Modal */}
      <Modal
        open={bankModalOpen}
        onClose={() => setBankModalOpen(false)}
        title={editingBank ? 'Edit Bank Account' : 'Connect Bank Account'}
        description="Optional — enter details for any bank your institution uses for fee deposits."
        maxWidth="md"
      >
        <form onSubmit={handleSaveBank} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name</label>
              <input
                type="text"
                required
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                placeholder="e.g., Dutch-Bangla Bank PLC"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch Name</label>
              <input
                type="text"
                value={bankForm.branchName}
                onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })}
                placeholder="e.g., Dhanmondi Branch"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Account Title</label>
              <input
                type="text"
                required
                value={bankForm.accountTitle}
                onChange={(e) => setBankForm({ ...bankForm, accountTitle: e.target.value })}
                placeholder="Institution General Fund"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Account Number</label>
              <input
                type="text"
                required
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })}
                placeholder="101.110.0004521"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Routing Number</label>
              <input
                type="text"
                value={bankForm.routingNumber}
                onChange={(e) => setBankForm({ ...bankForm, routingNumber: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SWIFT Code</label>
              <input
                type="text"
                value={bankForm.swiftCode}
                onChange={(e) => setBankForm({ ...bankForm, swiftCode: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={bankForm.status || 'active'}
                onChange={(e) => setBankForm({ ...bankForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">IBAN (Optional)</label>
            <input
              type="text"
              value={bankForm.iban}
              onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value.toUpperCase() })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Optional Notes &amp; Deposit Instructions</label>
            <textarea
              rows={2}
              value={bankForm.notes}
              onChange={(e) => setBankForm({ ...bankForm, notes: e.target.value })}
              placeholder="e.g., Mention Student Code on bank deposit slip."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBankModalOpen(false)}
              className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              {saving ? 'Saving...' : editingBank ? 'Update Bank Account' : 'Save Bank Account'}
            </button>
          </div>
        </form>
      </Modal>

      <BulkImportModal
        open={bulkDuesOpen}
        onClose={() => setBulkDuesOpen(false)}
        title="Bulk Import Student Fee Dues"
        description="Import fee dues for students in bulk using student_code (or email) and fee_code for the active academic session."
        endpoint="/api/org/bulk/import-dues"
        templateFilename="student-dues-import-template.csv"
        templateHeaders={[
          'student_code',
          'fee_code',
          'billing_period',
          'amount',
          'discount_amount',
          'late_fee',
          'due_date',
        ]}
        sampleRow={[
          students[0]?.student_code || 'STU-2026-0001',
          purposes[0]?.code || 'TUITION',
          new Date().toISOString().slice(0, 7),
          '1500',
          '0',
          '0',
          '2026-12-10',
        ]}
        onSuccess={loadAdminData}
      />

      <InvoiceModal open={invoiceOpen} onClose={() => setInvoiceOpen(false)} data={invoiceData} />
    </div>
  );
}

function InvoiceModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: InvoicePayload | null;
}) {
  const [downloading, setDownloading] = useState(false);
  if (!data) return null;
  const { organization, invoice, items } = data;

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadFeeInvoicePdf(data);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Payment Invoice · ${invoice.invoice_number}`} maxWidth="lg">
      <div className="space-y-5">
        <div id="print-report-root" className="border border-slate-200 rounded-lg p-6 bg-white space-y-5 print:border-0">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div className="flex items-center gap-3">
              {organization.logo_url && (
                <img
                  src={organization.logo_url}
                  alt={organization.name}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                />
              )}
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{organization.name}</h3>
                <p className="text-xs text-slate-500">{organization.address || organization.email}</p>
                <p className="text-xs text-slate-500">
                  {organization.email} {organization.phone ? `· ${organization.phone}` : ''}
                </p>
              </div>
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Official Fee Receipt</p>
              <p className="font-mono text-sm font-semibold text-slate-900 mt-0.5">{invoice.invoice_number}</p>
              <p className="font-mono text-xs text-slate-500">{invoice.internal_txn_id}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-slate-500">Student Name</p>
              <p className="font-medium text-slate-900 mt-0.5">{invoice.student_name}</p>
            </div>
            <div>
              <p className="text-slate-500">Student ID &amp; Roll</p>
              <p className="font-mono text-slate-900 mt-0.5">
                {invoice.student_code || '—'} · Roll {invoice.roll_number || '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Class / Section</p>
              <p className="text-slate-900 mt-0.5">
                {invoice.class_name || '—'} {invoice.section_name ? `(${invoice.section_name})` : ''}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Payment Method</p>
              <p className="uppercase font-semibold text-slate-900 mt-0.5">
                {invoice.payment_method.replace('_', ' ')} · <StatusText status={invoice.status} />
              </p>
              {invoice.bank_name && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {invoice.bank_name} ({invoice.bank_account_number})
                </p>
              )}
            </div>
          </div>

          <div className="border border-slate-200 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="px-3 py-2">Fee Purpose</th>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Billing Period</th>
                  <th className="px-3 py-2 text-right">Amount Paid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 font-medium text-slate-900">{item.purpose_name}</td>
                    <td className="px-3 py-2 font-mono text-slate-500">{item.purpose_code}</td>
                    <td className="px-3 py-2 font-mono text-slate-600">{item.billing_period}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-medium text-slate-900">
                      {formatBDT(item.paid_item_amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                  <td colSpan={3} className="px-3 py-2.5 text-right">
                    Total Paid ({organization.currency || 'BDT'})
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-sm">
                    {formatBDT(invoice.total_amount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Date: {invoice.created_at.slice(0, 19).replace('T', ' ')}</span>
            {invoice.gateway_txn_id && <span className="font-mono">Gateway / Ref: {invoice.gateway_txn_id}</span>}
            {invoice.collected_by_name && <span>Collected / Verified By: {invoice.collected_by_name}</span>}
          </div>
        </div>

        <div className="no-print flex justify-end gap-2 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() =>
              printReportContent({
                onFallbackPdf: handleDownloadPdf,
              })
            }
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Generating PDF...' : 'Download PDF'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
