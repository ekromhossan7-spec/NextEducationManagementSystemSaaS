'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Building2,
  Calendar,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  Edit3,
  Eye,
  EyeOff,
  GraduationCap,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Mail,
  Megaphone,
  Palette,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
  UserCog,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { PlatformAnnouncementsManager } from '../components/customization/PlatformAnnouncementsManager';
import { UiCustomizationSettings } from '../components/customization/UiCustomizationSettings';
import { AttendanceOverviewDashboard } from '../components/institution/AttendanceOverviewDashboard';
import { StudentAttendanceReportView } from '../components/institution/StudentAttendanceReportView';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { BulkImportModal, CsvExportButton } from '../components/ui/BulkCsvTools';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { PrintReportModal } from '../components/ui/PrintReportModal';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiFetch } from '../lib/api';
import type { CsvColumnDef } from '../lib/csv';
import { exportToExcelXls } from '../lib/excel';
import { BRAND_COLOR_PRESETS } from '../lib/uiRegistry';
import type {
  ActivityLogRecord,
  AuditLogRecord,
  InstitutionAdminEmailRecord,
  OrganizationRecord,
  PlatformUserRecord,
  RoleName,
  RoleRecord,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  SuperAdminInstitutionStudentStat,
} from '../types/index';
import { ProfilePage } from './ProfilePage';

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getAuditPresetRange(preset: 'today' | 'yesterday' | 'week' | 'month'): {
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

function createReadablePassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const randomIdx = (max: number) => {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] % max;
  };
  const chars = [upper[randomIdx(upper.length)], lower[randomIdx(lower.length)], digits[randomIdx(digits.length)]];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[randomIdx(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIdx(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Platform Overview', icon: LayoutDashboard },
  { id: 'organizations', label: 'Institutions', icon: Building2 },
  { id: 'users', label: 'Platform Users & Roles', icon: Users },
  { id: 'attendance', label: 'Attendance', icon: CalendarCheck2 },
  { id: 'subscriptions', label: 'Subscriptions & Plans', icon: CreditCard },
  { id: 'announcements', label: 'Institution Notes & Announcements', icon: Megaphone },
  { id: 'ui-customization', label: 'UI Customization', icon: Palette },
  { id: 'activity', label: 'Platform Logs', icon: Activity },
];

export function SuperAdminDashboard() {
  const { user: currentUser, addToast } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);

  const [stats, setStats] = useState({
    totalOrganizations: 0,
    totalUsers: 0,
    activeOrganizations: 0,
    pendingApprovals: 0,
    activeSubscriptions: 0,
    expiredSubscriptions: 0,
  });
  const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
  const [users, setUsers] = useState<PlatformUserRecord[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlanRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [platformLogs, setPlatformLogs] = useState<ActivityLogRecord[]>([]);
  const [platformAuditLogs, setPlatformAuditLogs] = useState<AuditLogRecord[]>([]);
  const [studentStatsByOrg, setStudentStatsByOrg] = useState<SuperAdminInstitutionStudentStat[]>([]);
  const [studentStatTotals, setStudentStatTotals] = useState({
    totalStudents: 0,
    activeStudents: 0,
    inactiveStudents: 0,
    newAdmissions: 0,
    maleStudents: 0,
    femaleStudents: 0,
    transferredStudents: 0,
    graduatedStudents: 0,
  });
  const [studentStatOrgFilter, setStudentStatOrgFilter] = useState('all');
  const [studentStatDateFrom, setStudentStatDateFrom] = useState('');
  const [studentStatDateTo, setStudentStatDateTo] = useState('');
  const [studentStatsLoading, setStudentStatsLoading] = useState(false);

  // Filters
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatusFilter, setOrgStatusFilter] = useState('all');
  const [orgTypeFilter, setOrgTypeFilter] = useState('all');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userOrgFilter, setUserOrgFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userInstSearch, setUserInstSearch] = useState('');
  const [userInstStatus, setUserInstStatus] = useState('all');

  const [subTab, setSubTab] = useState<'orgs' | 'plans'>('orgs');
  const [subSearch, setSubSearch] = useState('');
  const [subDateField, setSubDateField] = useState<'expiry_date' | 'start_date'>('expiry_date');
  const [subSpecificDate, setSubSpecificDate] = useState('');
  const [subDateFrom, setSubDateFrom] = useState('');
  const [subDateTo, setSubDateTo] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState<'all' | 'active' | 'expiring_soon' | 'expired' | 'suspended'>('all');
  const [subPreset, setSubPreset] = useState<'all' | 'today' | 'expiring_soon' | 'expired' | 'active' | 'specific' | 'custom'>('all');

  // Platform Logs / Audit Filters
  const [logMode, setLogMode] = useState<'audit' | 'activity'>('audit');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditOrgFilter, setAuditOrgFilter] = useState('all');
  const [auditModuleFilter, setAuditModuleFilter] = useState('all');
  const [auditActionFilter, setAuditActionFilter] = useState('all');
  const [auditSpecificDate, setAuditSpecificDate] = useState('');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');
  const [auditPreset, setAuditPreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'specific' | 'custom'>('all');
  const [printPlatformLogsOpen, setPrintPlatformLogsOpen] = useState(false);

  // Org Modals
  const [orgModalOpen, setOrgModalOpen] = useState(false);
  const [editingOrg, setEditingOrg] = useState<OrganizationRecord | null>(null);
  const [orgBulkOpen, setOrgBulkOpen] = useState(false);
  const [orgForm, setOrgForm] = useState({
    name: '',
    code: '',
    email: '',
    phone: '',
    address: '',
    institutionType: 'school' as 'school' | 'college' | 'madrasa' | 'other',
    website: '',
    logoUrl: '',
    brandColor: '#1d4ed8',
    status: 'active' as 'active' | 'inactive',
    planId: '',
    ownerName: '',
    ownerEmail: '',
    ownerPassword: '',
  });
  const [orgDetailData, setOrgDetailData] = useState<{
    organization: OrganizationRecord;
    subscription: SubscriptionRecord | null;
    users: Array<{ id: number; full_name: string; email: string; status: string; role_display: string }>;
    totalUsers: number;
  } | null>(null);
  const [deleteOrgTarget, setDeleteOrgTarget] = useState<OrganizationRecord | null>(null);

  // User Modals
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PlatformUserRecord | null>(null);
  const [userForm, setUserForm] = useState({
    fullName: '',
    email: '',
    mobile: '',
    password: '',
    role: 'org_owner' as RoleName,
    organizationId: '',
    status: 'active' as 'active' | 'inactive',
  });
  const [showCreatePassword, setShowCreatePassword] = useState(true);
  const [generatedCredentials, setGeneratedCredentials] = useState<{
    loginUserId: string;
    temporaryPassword: string;
    employeeCode?: string;
    studentCode?: string;
    role?: string;
    email?: string;
    fullName: string;
    organizationName?: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<PlatformUserRecord | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [deleteUserTarget, setDeleteUserTarget] = useState<PlatformUserRecord | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<number[]>([]);
  const [bulkRole, setBulkRole] = useState<RoleName>('teacher');
  const [bulkOrgId, setBulkOrgId] = useState('');
  const [bulkStatus, setBulkStatus] = useState<'' | 'active' | 'inactive'>('');
  const [bulkReason, setBulkReason] = useState('');
  const [bulkRoleSaving, setBulkRoleSaving] = useState(false);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [removeRolesTargetIds, setRemoveRolesTargetIds] = useState<number[]>([]);
  const [removeRoleChoice, setRemoveRoleChoice] = useState<string>('all');
  const [removeRoleReason, setRemoveRoleReason] = useState('');
  const [removeRoleModalOpen, setRemoveRoleModalOpen] = useState(false);
  const [quickRoleTarget, setQuickRoleTarget] = useState<PlatformUserRecord | null>(null);
  const [quickRoleForm, setQuickRoleForm] = useState({
    role: 'teacher' as RoleName,
    organizationId: '',
    status: '' as '' | 'active' | 'inactive',
    reason: '',
  });

  // Institution-Specific Admin Email & Bulk org_admin Assignment
  const [usersSectionView, setUsersSectionView] = useState<'directory' | 'admin_emails'>('directory');
  const [instAdminEmails, setInstAdminEmails] = useState<InstitutionAdminEmailRecord[]>([]);
  const [instEmailDrafts, setInstEmailDrafts] = useState<Record<number, string>>({});
  const [instAdminLoading, setInstAdminLoading] = useState(false);
  const [instAdminSavingOrgId, setInstAdminSavingOrgId] = useState<number | null>(null);
  const [instAdminSearch, setInstAdminSearch] = useState('');
  const [instAdminStatusFilter, setInstAdminStatusFilter] = useState('all');
  const [selectedAdminEmailOrgIds, setSelectedAdminEmailOrgIds] = useState<number[]>([]);
  const [assignAdminConfirmOrgs, setAssignAdminConfirmOrgs] = useState<InstitutionAdminEmailRecord[]>([]);
  const [assignAdminReason, setAssignAdminReason] = useState('');
  const [assignAdminSaving, setAssignAdminSaving] = useState(false);
  const [assignAdminResultSummary, setAssignAdminResultSummary] = useState<{
    message: string;
    assigned: number;
    skippedAlreadyAssigned: number;
    userNotFound: number;
    notConfigured: number;
    results: Array<{ organizationId: number; organizationName: string; email: string; outcome: string; userName?: string }>;
  } | null>(null);

  // Subscription Modals
  const [assignSubTarget, setAssignSubTarget] = useState<SubscriptionRecord | null>(null);
  const [assignSubForm, setAssignSubForm] = useState({
    planId: '',
    status: 'active',
    startDate: '',
    expiryDate: '',
  });

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<SubscriptionPlanRecord | null>(null);
  const [planForm, setPlanForm] = useState({
    name: '',
    description: '',
    monthlyPrice: '1500',
    yearlyPrice: '15000',
    maxUsers: '500',
    maxStudents: '400',
    maxTeachers: '40',
    durationDays: '30',
    status: 'active' as 'active' | 'inactive',
  });

  const [saving, setSaving] = useState(false);

  const loadPlatformAuditLogs = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (auditSearch.trim()) qs.set('search', auditSearch.trim());
      if (auditOrgFilter !== 'all') qs.set('organizationId', auditOrgFilter);
      if (auditModuleFilter !== 'all') qs.set('module', auditModuleFilter);
      if (auditActionFilter !== 'all') qs.set('actionType', auditActionFilter);
      if (auditSpecificDate) qs.set('specificDate', auditSpecificDate);
      if (!auditSpecificDate && auditDateFrom) qs.set('dateFrom', auditDateFrom);
      if (!auditSpecificDate && auditDateTo) qs.set('dateTo', auditDateTo);
      const res = await apiFetch<{ auditLogs: AuditLogRecord[] }>(`/api/super-admin/audit-logs?${qs.toString()}`);
      setPlatformAuditLogs(res.auditLogs || []);
    } catch (err) {
      addToast('error', 'Failed to load platform audit logs', err instanceof ApiError ? err.message : undefined);
    }
  }, [addToast, auditSearch, auditOrgFilter, auditModuleFilter, auditActionFilter, auditSpecificDate, auditDateFrom, auditDateTo]);

  const loadSubscriptionsFiltered = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      qs.set('dateField', subDateField);
      if (subSearch.trim()) qs.set('search', subSearch.trim());
      if (subStatusFilter !== 'all') qs.set('status', subStatusFilter);
      if (subSpecificDate) qs.set('specificDate', subSpecificDate);
      if (!subSpecificDate && subDateFrom) qs.set('dateFrom', subDateFrom);
      if (!subSpecificDate && subDateTo) qs.set('dateTo', subDateTo);
      const res = await apiFetch<{ subscriptions: SubscriptionRecord[] }>(`/api/super-admin/subscriptions?${qs.toString()}`);
      setSubscriptions(res.subscriptions || []);
    } catch (err) {
      addToast('error', 'Failed to load subscriptions', err instanceof ApiError ? err.message : undefined);
    }
  }, [addToast, subDateField, subSearch, subStatusFilter, subSpecificDate, subDateFrom, subDateTo]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, orgsRes, usersRes, rolesRes, plansRes, subsRes, logsRes, auditRes] = await Promise.all([
        apiFetch<{ stats: typeof stats }>('/api/super-admin/overview'),
        apiFetch<{ organizations: OrganizationRecord[] }>('/api/super-admin/organizations'),
        apiFetch<{ users: PlatformUserRecord[] }>('/api/super-admin/users'),
        apiFetch<{ roles: RoleRecord[] }>('/api/super-admin/roles'),
        apiFetch<{ plans: SubscriptionPlanRecord[] }>('/api/super-admin/plans'),
        apiFetch<{ subscriptions: SubscriptionRecord[] }>('/api/super-admin/subscriptions'),
        apiFetch<{ logs: ActivityLogRecord[] }>('/api/super-admin/activity-logs'),
        apiFetch<{ auditLogs: AuditLogRecord[] }>('/api/super-admin/audit-logs'),
      ]);
      setStats(overviewRes.stats);
      setOrganizations(orgsRes.organizations);
      setUsers(usersRes.users);
      setSelectedUserIds((prev) => prev.filter((id) => usersRes.users.some((u) => u.id === id)));
      setRoles(rolesRes.roles);
      setPlans(plansRes.plans);
      setSubscriptions(subsRes.subscriptions);
      setPlatformLogs(logsRes.logs);
      setPlatformAuditLogs(auditRes.auditLogs || []);
    } catch (err) {
      addToast('error', 'Failed to load platform data', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  const loadStudentStatistics = useCallback(async () => {
    setStudentStatsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (studentStatOrgFilter !== 'all') qs.set('organizationId', studentStatOrgFilter);
      if (studentStatDateFrom) qs.set('dateFrom', studentStatDateFrom);
      if (studentStatDateTo) qs.set('dateTo', studentStatDateTo);
      const res = await apiFetch<{
        institutions: SuperAdminInstitutionStudentStat[];
        totals: typeof studentStatTotals;
      }>(`/api/super-admin/student-statistics?${qs.toString()}`);
      setStudentStatsByOrg(res.institutions || []);
      if (res.totals) {
        setStudentStatTotals(res.totals);
      }
    } catch (err) {
      addToast('error', 'Failed to load institution student statistics', err instanceof ApiError ? err.message : undefined);
    } finally {
      setStudentStatsLoading(false);
    }
  }, [addToast, studentStatOrgFilter, studentStatDateFrom, studentStatDateTo]);

  const loadInstAdminEmails = useCallback(async () => {
    setInstAdminLoading(true);
    try {
      const res = await apiFetch<{ items: InstitutionAdminEmailRecord[] }>('/api/super-admin/institution-admin-emails');
      const items = res.items || [];
      setInstAdminEmails(items);
      setInstEmailDrafts((prev) => {
        const next: Record<number, string> = {};
        for (const item of items) {
          next[item.organization_id] = item.designated_admin_email || '';
        }
        return { ...next, ...prev };
      });
      setSelectedAdminEmailOrgIds((prev) =>
        prev.filter((orgId) => items.some((i) => i.organization_id === orgId))
      );
    } catch (err) {
      addToast('error', 'Failed to load institution admin emails', err instanceof ApiError ? err.message : undefined);
    } finally {
      setInstAdminLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (activeTab === 'users') {
      loadInstAdminEmails();
    }
  }, [activeTab, loadInstAdminEmails]);

  useEffect(() => {
    if (activeTab === 'overview') {
      loadStudentStatistics();
    }
  }, [activeTab, loadStudentStatistics]);

  useEffect(() => {
    if (activeTab === 'subscriptions') {
      loadSubscriptionsFiltered();
    }
  }, [activeTab, loadSubscriptionsFiltered]);

  useEffect(() => {
    if (activeTab === 'activity') {
      loadPlatformAuditLogs();
    }
  }, [activeTab, loadPlatformAuditLogs]);

  const filteredOrgs = organizations.filter((o) => {
    const q = orgSearch.toLowerCase().trim();
    const matchesQ =
      !q || o.name.toLowerCase().includes(q) || o.code.toLowerCase().includes(q) || o.email.toLowerCase().includes(q);
    const matchesStatus = orgStatusFilter === 'all' || o.status === orgStatusFilter;
    const matchesType = orgTypeFilter === 'all' || o.institution_type === orgTypeFilter;
    return matchesQ && matchesStatus && matchesType;
  });

  const filteredUserInstitutions = organizations.filter((o) => {
    const q = userInstSearch.toLowerCase().trim();
    const matchesQ =
      !q || o.name.toLowerCase().includes(q) || o.code.toLowerCase().includes(q) || o.email.toLowerCase().includes(q);
    const matchesStatus = userInstStatus === 'all' || o.status === userInstStatus;
    return matchesQ && matchesStatus;
  });

  const selectedUserInstitution =
    userOrgFilter !== 'all' && userOrgFilter !== 'all_users' && userOrgFilter !== 'platform'
      ? organizations.find((o) => String(o.id) === userOrgFilter) || null
      : null;

  const filteredUsers = users.filter((u) => {
    const q = userSearch.toLowerCase().trim();
    const matchesQ =
      !q ||
      u.full_name.toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      (u.login_user_id || '').toLowerCase().includes(q) ||
      (u.mobile || '').toLowerCase().includes(q) ||
      (u.organization_name || '').toLowerCase().includes(q);
    const matchesRole =
      userRoleFilter === 'all' ||
      (u.roles && u.roles.length > 0 ? u.roles.includes(userRoleFilter as RoleName) : u.role === userRoleFilter);
    const matchesOrg =
      userOrgFilter === 'all' ||
      userOrgFilter === 'all_users' ||
      (userOrgFilter === 'platform' ? !u.organization_id : String(u.organization_id) === userOrgFilter);
    const matchesStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
    return matchesQ && matchesRole && matchesOrg && matchesStatus;
  });

  const filteredInstAdminEmails = instAdminEmails.filter((item) => {
    const matchesStatus = instAdminStatusFilter === 'all' || item.assignment_status === instAdminStatusFilter;
    const q = instAdminSearch.toLowerCase().trim();
    const matchesSearch =
      !q ||
      item.organization_name.toLowerCase().includes(q) ||
      item.organization_code.toLowerCase().includes(q) ||
      (item.numeric_code || '').toLowerCase().includes(q) ||
      (item.designated_admin_email || '').toLowerCase().includes(q) ||
      (item.matched_user_name || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const selectableFilteredUsers = filteredUsers.filter((u) => u.id !== currentUser?.id);
  const allFilteredSelected =
    selectableFilteredUsers.length > 0 &&
    selectableFilteredUsers.every((u) => selectedUserIds.includes(u.id));

  const toggleSelectUser = (userId: number) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(selectableFilteredUsers.map((u) => u.id));
      setSelectedUserIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const next = new Set(selectedUserIds);
      selectableFilteredUsers.forEach((u) => next.add(u.id));
      setSelectedUserIds(Array.from(next));
    }
  };

  const filteredSubs = subscriptions;

  const openCreateOrg = () => {
    setEditingOrg(null);
    const trialPlan = plans.find((p) => p.name.toLowerCase() === 'trial') || plans[0];
    setOrgForm({
      name: '',
      code: '',
      email: '',
      phone: '',
      address: '',
      institutionType: 'school',
      website: '',
      logoUrl: '',
      brandColor: '#1d4ed8',
      status: 'active',
      planId: trialPlan ? String(trialPlan.id) : '',
      ownerName: '',
      ownerEmail: '',
      ownerPassword: '',
    });
    setOrgModalOpen(true);
  };

  const openEditOrg = (org: OrganizationRecord) => {
    setEditingOrg(org);
    setOrgForm({
      name: org.name || '',
      code: org.code || '',
      email: org.email || '',
      phone: org.phone || '',
      address: org.address || '',
      institutionType: org.institution_type || 'school',
      website: org.website || '',
      logoUrl: org.logo_url || '',
      brandColor: org.brand_color || '#1d4ed8',
      status: org.status || 'active',
      planId: org.plan_id ? String(org.plan_id) : '',
      ownerName: '',
      ownerEmail: '',
      ownerPassword: '',
    });
    setOrgModalOpen(true);
  };

  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type.toLowerCase())) {
      addToast('error', 'Unsupported Logo Format', 'Please upload a PNG, JPG, WebP, or GIF image.');
      return;
    }
    if (file.size > 500 * 1024) {
      addToast('error', 'Logo File Too Large', 'Please choose an image smaller than 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setOrgForm((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const openOrgDetails = async (org: OrganizationRecord) => {
    try {
      const detail = await apiFetch<typeof orgDetailData>(`/api/super-admin/organizations/${org.id}`);
      setOrgDetailData(detail);
    } catch (err) {
      addToast('error', 'Failed to load details', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanBrandColor = /^#[0-9a-fA-F]{6}$/.test(orgForm.brandColor.trim())
        ? orgForm.brandColor.trim().toLowerCase()
        : '#1d4ed8';

      if (editingOrg) {
        await apiFetch(`/api/super-admin/organizations/${editingOrg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: orgForm.name,
            code: orgForm.code,
            email: orgForm.email,
            phone: orgForm.phone,
            address: orgForm.address,
            institutionType: orgForm.institutionType,
            website: orgForm.website,
            logoUrl: orgForm.logoUrl,
            brandColor: cleanBrandColor,
            status: orgForm.status,
          }),
        });
        addToast('success', 'Institution updated', `${orgForm.name} saved.`);
      } else {
        await apiFetch('/api/super-admin/organizations', {
          method: 'POST',
          body: JSON.stringify({
            name: orgForm.name,
            code: orgForm.code || undefined,
            email: orgForm.email,
            phone: orgForm.phone,
            address: orgForm.address,
            institutionType: orgForm.institutionType,
            website: orgForm.website,
            logoUrl: orgForm.logoUrl,
            brandColor: cleanBrandColor,
            status: orgForm.status,
            planId: orgForm.planId ? Number(orgForm.planId) : undefined,
            ownerName: orgForm.ownerName.trim() || undefined,
            ownerEmail: orgForm.ownerEmail.trim() || undefined,
            ownerPassword: orgForm.ownerPassword || undefined,
          }),
        });
        addToast('success', 'Institution created', `${orgForm.name} is provisioned.`);
      }
      setOrgModalOpen(false);
      await loadAll();
    } catch (err) {
      addToast('error', 'Save failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleOrgStatus = async (org: OrganizationRecord) => {
    const nextStatus = org.status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/super-admin/organizations/${org.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, approvalStatus: 'approved' }),
      });
      addToast('success', 'Institution status updated', `${org.name} is now ${nextStatus}.`);
      await loadAll();
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleDeleteOrg = async () => {
    if (!deleteOrgTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/super-admin/organizations/${deleteOrgTarget.id}`, { method: 'DELETE' });
      addToast('success', 'Institution deleted', `${deleteOrgTarget.name} was removed.`);
      setDeleteOrgTarget(null);
      await loadAll();
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    const isPlatformScope = userOrgFilter === 'platform';
    const preselectedOrgId =
      userOrgFilter !== 'all' && userOrgFilter !== 'platform'
        ? userOrgFilter
        : organizations[0]
          ? String(organizations[0].id)
          : '';
    setUserForm({
      fullName: '',
      email: '',
      mobile: '',
      password: '',
      role: isPlatformScope ? 'super_admin' : 'org_owner',
      organizationId: isPlatformScope ? '' : preselectedOrgId,
      status: 'active',
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: PlatformUserRecord) => {
    setEditingUser(u);
    setUserForm({
      fullName: u.full_name || '',
      email: u.email || '',
      mobile: u.mobile || '',
      password: '',
      role: u.role || 'student',
      organizationId: u.organization_id ? String(u.organization_id) : '',
      status: u.status || 'active',
    });
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingUser) {
        await apiFetch(`/api/super-admin/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: userForm.fullName,
            email: userForm.email,
            mobile: userForm.mobile,
            role: userForm.role,
            organizationId: userForm.role === 'super_admin' ? null : Number(userForm.organizationId),
            status: userForm.status,
          }),
        });
        addToast('success', 'User updated', `${userForm.fullName} updated.`);
      } else {
        const res = await apiFetch<{
          user?: PlatformUserRecord;
          generatedCredentials?: {
            loginUserId: string;
            temporaryPassword: string;
            employeeCode?: string;
            studentCode?: string;
            role?: string;
            email?: string;
            fullName: string;
            organizationName?: string;
          };
        }>('/api/super-admin/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: userForm.fullName,
            email: userForm.email,
            mobile: userForm.mobile,
            password: userForm.password,
            role: userForm.role,
            organizationId: userForm.role === 'super_admin' ? null : Number(userForm.organizationId),
            status: userForm.status,
          }),
        });
        addToast('success', 'User created', `${userForm.fullName} added.`);
        if (res.generatedCredentials) {
          setCopiedCreds(false);
          setGeneratedCredentials(res.generatedCredentials);
        }
      }
      setUserModalOpen(false);
      await loadAll();
    } catch (err) {
      addToast('error', 'Failed to save user', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleUserStatus = async (u: PlatformUserRecord) => {
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/super-admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      addToast('success', 'User status updated', `${u.full_name} is now ${nextStatus}.`);
      await loadAll();
    } catch (err) {
      addToast('error', 'Failed to update status', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/super-admin/users/${resetPasswordTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: resetPasswordVal }),
      });
      addToast('success', 'Password reset', `Password updated for ${resetPasswordTarget.full_name}.`);
      setResetPasswordTarget(null);
      setResetPasswordVal('');
    } catch (err) {
      addToast('error', 'Reset failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ message?: string }>(`/api/super-admin/users/${deleteUserTarget.id}`, {
        method: 'DELETE',
      });
      addToast('success', 'User removed', res.message || `${deleteUserTarget.full_name} removed.`);
      setDeleteUserTarget(null);
      await Promise.all([loadAll(), loadInstAdminEmails()]);
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleBulkDeleteUsers = async () => {
    if (selectedUserIds.length === 0) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/super-admin/users/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ userIds: selectedUserIds }),
      });
      addToast('success', 'Users deleted', res.message);
      setSelectedUserIds([]);
      setBulkDeleteConfirmOpen(false);
      await Promise.all([loadAll(), loadInstAdminEmails()]);
    } catch (err) {
      addToast('error', 'Bulk delete failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openRemoveRolesModal = (targetIds: number[]) => {
    setRemoveRolesTargetIds(targetIds);
    setRemoveRoleChoice('all');
    setRemoveRoleReason('');
    setRemoveRoleModalOpen(true);
  };

  const handleConfirmRemoveRoles = async (e: React.FormEvent) => {
    e.preventDefault();
    if (removeRolesTargetIds.length === 0) return;
    setBulkRoleSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/super-admin/users/remove-roles', {
        method: 'POST',
        body: JSON.stringify({
          userIds: removeRolesTargetIds,
          roleName: removeRoleChoice === 'all' ? undefined : removeRoleChoice,
          reason: removeRoleReason.trim() || undefined,
        }),
      });
      addToast('success', 'Roles updated', res.message);
      setRemoveRoleModalOpen(false);
      setRemoveRolesTargetIds([]);
      setSelectedUserIds([]);
      await Promise.all([loadAll(), loadInstAdminEmails()]);
    } catch (err) {
      addToast('error', 'Role removal failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setBulkRoleSaving(false);
    }
  };

  const handleSaveInstAdminEmail = async (orgId: number) => {
    setInstAdminSavingOrgId(orgId);
    try {
      const res = await apiFetch<{ item: InstitutionAdminEmailRecord | null; message: string }>(
        `/api/super-admin/institution-admin-emails/${orgId}`,
        {
          method: 'PUT',
          body: JSON.stringify({ email: (instEmailDrafts[orgId] || '').trim() }),
        }
      );
      if (res.item) {
        setInstAdminEmails((prev) => prev.map((it) => (it.organization_id === orgId ? res.item! : it)));
        setInstEmailDrafts((prev) => ({ ...prev, [orgId]: res.item!.designated_admin_email || '' }));
      } else {
        await loadInstAdminEmails();
      }
      addToast('success', 'Saved Admin Email', res.message);
    } catch (err) {
      addToast('error', 'Could not save email', err instanceof ApiError ? err.message : undefined);
    } finally {
      setInstAdminSavingOrgId(null);
    }
  };

  const handleOpenAssignInstAdmins = (targets: InstitutionAdminEmailRecord[]) => {
    if (targets.length === 0) {
      addToast('error', 'No institutions selected', 'Select at least one institution first.');
      return;
    }
    setAssignAdminReason('');
    setAssignAdminConfirmOrgs(targets);
  };

  const handleConfirmAssignInstAdmins = async (e: React.FormEvent) => {
    e.preventDefault();
    if (assignAdminConfirmOrgs.length === 0) return;
    setAssignAdminSaving(true);
    try {
      const res = await apiFetch<{
        items: InstitutionAdminEmailRecord[];
        results: Array<{ organizationId: number; organizationName: string; email: string; outcome: string; userName?: string }>;
        summary: { assigned: number; skippedAlreadyAssigned: number; userNotFound: number; notConfigured: number };
        message: string;
      }>('/api/super-admin/institution-admin-emails/bulk-assign', {
        method: 'POST',
        body: JSON.stringify({
          organizationIds: assignAdminConfirmOrgs.map((o) => o.organization_id),
          reason: assignAdminReason.trim() || undefined,
        }),
      });
      setInstAdminEmails(res.items || []);
      setAssignAdminResultSummary({
        message: res.message,
        ...res.summary,
        results: res.results || [],
      });
      setAssignAdminConfirmOrgs([]);
      setSelectedAdminEmailOrgIds([]);
      addToast('success', 'Role Assignment Processed', res.message);
      await loadAll();
    } catch (err) {
      addToast('error', 'Assignment failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setAssignAdminSaving(false);
    }
  };

  const handleBulkRoleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedUserIds.length === 0) {
      addToast('error', 'No users selected', 'Select at least one user checkbox to assign or update roles.');
      return;
    }
    setBulkRoleSaving(true);
    try {
      const res = await apiFetch<{ message: string; updatedCount: number }>('/api/super-admin/users/bulk-role', {
        method: 'POST',
        body: JSON.stringify({
          userIds: selectedUserIds,
          role: bulkRole,
          organizationId: bulkRole === 'super_admin' ? null : (bulkOrgId ? Number(bulkOrgId) : undefined),
          status: bulkStatus || undefined,
          reason: bulkReason.trim() || undefined,
        }),
      });
      addToast('success', 'Roles updated', res.message);
      setSelectedUserIds([]);
      setBulkReason('');
      setBulkStatus('');
      await Promise.all([loadAll(), loadInstAdminEmails()]);
    } catch (err) {
      addToast('error', 'Bulk role update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setBulkRoleSaving(false);
    }
  };

  const openQuickRoleModal = (u: PlatformUserRecord) => {
    setQuickRoleTarget(u);
    setQuickRoleForm({
      role: (u.role || 'student') as RoleName,
      organizationId: u.organization_id ? String(u.organization_id) : (organizations[0] ? String(organizations[0].id) : ''),
      status: u.status || 'active',
      reason: '',
    });
  };

  const handleQuickRoleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickRoleTarget) return;
    setBulkRoleSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/super-admin/users/bulk-role', {
        method: 'POST',
        body: JSON.stringify({
          userIds: [quickRoleTarget.id],
          role: quickRoleForm.role,
          organizationId:
            quickRoleForm.role === 'super_admin'
              ? null
              : (quickRoleForm.organizationId ? Number(quickRoleForm.organizationId) : undefined),
          status: quickRoleForm.status || undefined,
          reason: quickRoleForm.reason.trim() || undefined,
        }),
      });
      addToast('success', 'Role assigned', res.message);
      setQuickRoleTarget(null);
      await Promise.all([loadAll(), loadInstAdminEmails()]);
    } catch (err) {
      addToast('error', 'Role update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setBulkRoleSaving(false);
    }
  };

  const openAssignSub = (s: SubscriptionRecord) => {
    setAssignSubTarget(s);
    const defaultPlanId = s.plan_id ? String(s.plan_id) : plans[0] ? String(plans[0].id) : '';
    const today = new Date().toISOString().slice(0, 10);
    setAssignSubForm({
      planId: defaultPlanId,
      status: s.subscription_status || 'active',
      startDate: s.start_date || today,
      expiryDate: s.expiry_date || '',
    });
  };

  const handleSaveOrgSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignSubTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/super-admin/organizations/${assignSubTarget.organization_id}/subscription`, {
        method: 'PUT',
        body: JSON.stringify({
          planId: Number(assignSubForm.planId),
          status: assignSubForm.status,
          startDate: assignSubForm.startDate,
          expiryDate: assignSubForm.expiryDate || undefined,
        }),
      });
      addToast('success', 'Subscription updated', `Updated subscription for ${assignSubTarget.organization_name}.`);
      setAssignSubTarget(null);
      await loadAll();
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanForm({
      name: '',
      description: '',
      monthlyPrice: '2500',
      yearlyPrice: '25000',
      maxUsers: '600',
      maxStudents: '500',
      maxTeachers: '50',
      durationDays: '30',
      status: 'active',
    });
    setPlanModalOpen(true);
  };

  const openEditPlan = (p: SubscriptionPlanRecord) => {
    setEditingPlan(p);
    setPlanForm({
      name: p.name,
      description: p.description,
      monthlyPrice: String(p.monthly_price),
      yearlyPrice: String(p.yearly_price ?? p.monthly_price * 10),
      maxUsers: String(p.max_users),
      maxStudents: String(p.max_students ?? 300),
      maxTeachers: String(p.max_teachers ?? 40),
      durationDays: String(p.duration_days),
      status: p.status,
    });
    setPlanModalOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: planForm.name,
        description: planForm.description,
        monthlyPrice: Number(planForm.monthlyPrice),
        yearlyPrice: Number(planForm.yearlyPrice),
        maxUsers: Number(planForm.maxUsers),
        maxStudents: Number(planForm.maxStudents),
        maxTeachers: Number(planForm.maxTeachers),
        durationDays: Number(planForm.durationDays),
        status: planForm.status,
      };
      if (editingPlan) {
        await apiFetch(`/api/super-admin/plans/${editingPlan.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Plan updated', `${planForm.name} saved.`);
      } else {
        await apiFetch('/api/super-admin/plans', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Plan created', `${planForm.name} added.`);
      }
      setPlanModalOpen(false);
      await loadAll();
    } catch (err) {
      addToast('error', 'Save failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const orgColumns: ColumnDef<OrganizationRecord>[] = [
    {
      key: 'name',
      header: 'Institution',
      render: (r) => (
        <div className="flex items-center gap-3">
          {r.logo_url ? (
            <img
              src={r.logo_url}
              alt={r.name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-md object-cover border border-slate-200 bg-white shrink-0"
            />
          ) : (
            <div
              className="w-8 h-8 rounded-md text-white flex items-center justify-center text-xs font-bold shrink-0"
              style={{ backgroundColor: r.brand_color || '#1d4ed8' }}
            >
              {r.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="font-medium text-slate-900 truncate">{r.name}</p>
              <span
                title={`Brand color: ${r.brand_color || '#1d4ed8'}`}
                className="w-2.5 h-2.5 rounded-sm border border-black/15 shrink-0"
                style={{ backgroundColor: r.brand_color || '#1d4ed8' }}
              />
            </div>
            <p className="text-xs text-slate-500">
              <span className="font-mono">{r.code}</span> · <span className="capitalize">{r.institution_type || 'school'}</span> · {r.email}
            </p>
          </div>
        </div>
      ),
    },
    {
      key: 'plan',
      header: 'Subscription',
      render: (r) => (
        <div>
          <p className="text-sm font-medium text-slate-800">{r.plan_name || 'Unassigned'}</p>
          <div className="mt-0.5">
            <StatusText status={r.subscription_status || 'inactive'} />
          </div>
        </div>
      ),
    },
    {
      key: 'users',
      header: 'Accounts',
      align: 'right',
      render: (r) => (
        <span className="font-mono tabular-nums text-slate-800">
          {r.user_count ?? 0}
          {r.max_users ? <span className="text-slate-400"> / {r.max_users}</span> : ''}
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
          <button
            type="button"
            onClick={() => openOrgDetails(r)}
            title="View governance details"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openEditOrg(r)}
            title="Edit institution"
            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleToggleOrgStatus(r)}
            className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap"
          >
            {r.status === 'active' ? 'Deactivate' : 'Activate'}
          </button>
          <button
            type="button"
            onClick={() => setDeleteOrgTarget(r)}
            title="Delete institution"
            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ),
    },
  ];

  const userColumns: ColumnDef<PlatformUserRecord>[] = [
    {
      key: 'select',
      header: (
        <input
          type="checkbox"
          aria-label="Select all visible users"
          checked={allFilteredSelected}
          disabled={selectableFilteredUsers.length === 0}
          onChange={toggleSelectAllFiltered}
          className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer disabled:opacity-40"
        />
      ),
      render: (r) => (
        <input
          type="checkbox"
          aria-label={`Select ${r.full_name}`}
          checked={selectedUserIds.includes(r.id)}
          disabled={r.id === currentUser?.id}
          onChange={() => toggleSelectUser(r.id)}
          className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        />
      ),
    },
    {
      key: 'name',
      header: 'User Name & Login',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.full_name}</p>
          <p className="text-xs text-slate-500">
            {r.email || (r.login_user_id ? `Login ID: ${r.login_user_id}` : 'No email linked')}
          </p>
          {r.email && r.login_user_id && (
            <p className="text-[11px] font-mono text-blue-700">Login ID: {r.login_user_id}</p>
          )}
          {userOrgFilter === 'all_users' && (
            <p className="text-[11px] text-slate-400 mt-0.5">
              {r.organization_name ? `${r.organization_name} (${r.organization_code})` : 'Platform Global'}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'mobile',
      header: 'Mobile Number',
      render: (r) => <span className="font-mono text-xs text-slate-600 tabular-nums">{r.mobile || '—'}</span>,
    },
    {
      key: 'role',
      header: 'Assigned Roles',
      render: (r) => {
        const displayRoles =
          r.role_displays && r.role_displays.length > 0
            ? r.role_displays
            : r.role_display && r.role_display !== 'Unassigned'
              ? [r.role_display]
              : [];
        if (displayRoles.length === 0) {
          return (
            <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
              Unassigned
            </span>
          );
        }
        return (
          <div className="flex flex-wrap gap-1">
            {displayRoles.map((label, idx) => (
              <span
                key={`${r.id}-role-${idx}`}
                className="inline-flex px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-800 border border-slate-200 whitespace-nowrap"
              >
                {label}
              </span>
            ))}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Account Status',
      render: (r) => <StatusText status={r.status} />,
    },
    {
      key: 'created',
      header: 'Registered',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-500">
          {r.created_at ? r.created_at.slice(0, 10) : '—'}
        </span>
      ),
    },
    {
      key: 'lastLogin',
      header: 'Last Login',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-500">
          {r.last_login_at ? r.last_login_at.slice(0, 16).replace('T', ' ') : 'Never'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-1">
          {r.id !== currentUser?.id && (
            <>
              <button
                type="button"
                onClick={() => openQuickRoleModal(r)}
                title="Assign / update role"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors whitespace-nowrap"
              >
                <UserCog className="w-3.5 h-3.5" />
                <span>Role</span>
              </button>
              {((r.roles && r.roles.length > 0) || Boolean(r.role)) && (
                <button
                  type="button"
                  onClick={() => openRemoveRolesModal([r.id])}
                  title="Remove role from user"
                  className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded transition-colors"
                >
                  <UserMinus className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => openEditUser(r)}
            title="Edit user"
            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setResetPasswordTarget(r);
              setResetPasswordVal('');
            }}
            title="Reset password"
            className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded transition-colors"
          >
            <KeyRound className="w-3.5 h-3.5" />
          </button>
          {r.id !== currentUser?.id && (
            <>
              <button
                type="button"
                onClick={() => handleToggleUserStatus(r)}
                className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap"
              >
                {r.status === 'active' ? 'Deactivate' : 'Activate'}
              </button>
              <button
                type="button"
                onClick={() => setDeleteUserTarget(r)}
                title="Delete user"
                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  const subColumns: ColumnDef<SubscriptionRecord>[] = [
    {
      key: 'org',
      header: 'Institution',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.organization_name}</p>
          <p className="text-xs font-mono text-slate-500">{r.organization_code}</p>
        </div>
      ),
    },
    {
      key: 'plan',
      header: 'Plan',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-800">{r.plan_name || 'No Plan'}</p>
          {r.monthly_price !== null && (
            <p className="text-xs font-mono tabular-nums text-slate-500">
              ৳{Number(r.monthly_price).toLocaleString()}/mo · Max {r.max_users} users
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'dates',
      header: 'Start → Expiry',
      render: (r) => (
        <div>
          <span className="text-xs font-mono tabular-nums text-slate-700">
            {r.start_date || '—'} → {r.expiry_date || '—'}
          </span>
          {r.days_remaining !== null && r.days_remaining !== undefined && (
            <p
              className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                r.days_remaining < 0
                  ? 'text-red-600 font-semibold'
                  : r.days_remaining <= 7
                    ? 'text-amber-700 font-semibold'
                    : 'text-slate-400'
              }`}
            >
              {r.days_remaining < 0
                ? `${Math.abs(r.days_remaining)} day(s) overdue`
                : r.days_remaining === 0
                  ? 'Expires today'
                  : `${r.days_remaining} day(s) remaining`}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusText status={r.computed_status || r.subscription_status || 'inactive'} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <button
          type="button"
          onClick={() => openAssignSub(r)}
          className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors whitespace-nowrap"
        >
          Manage Subscription
        </button>
      ),
    },
  ];

  const logColumns: ColumnDef<ActivityLogRecord>[] = [
    {
      key: 'time',
      header: 'Timestamp',
      render: (r) => <span className="text-xs font-mono tabular-nums text-slate-500">{r.created_at}</span>,
    },
    {
      key: 'actor',
      header: 'Actor',
      render: (r) => (
        <div>
          <p className="text-sm font-medium text-slate-900">{r.actor_name}</p>
          <p className="text-xs text-slate-500 capitalize">{r.actor_role.replace('_', ' ')}</p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (r) => <span className="text-sm font-medium text-slate-800">{r.action}</span>,
    },
    {
      key: 'details',
      header: 'Details',
      render: (r) => <span className="text-xs text-slate-600">{r.details}</span>,
    },
  ];

  const platformAuditColumns: ColumnDef<AuditLogRecord>[] = [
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
      key: 'org',
      header: 'Institution',
      render: (r) =>
        r.organization_name ? (
          <div>
            <p className="text-xs font-medium text-slate-900">{r.organization_name}</p>
            <p className="text-[11px] font-mono text-slate-400">{r.organization_code}</p>
          </div>
        ) : (
          <span className="text-xs text-slate-500">Platform Global</span>
        ),
    },
    {
      key: 'actor',
      header: 'Actor & IP',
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
      header: 'Field Change',
      render: (r) => (
        <div className="text-xs">
          <p className="font-mono text-slate-700">{r.field_name || '—'}</p>
          <p className="text-slate-500">
            <span className="line-through text-red-600">{r.previous_value || '—'}</span>
            {' → '}
            <span className="text-emerald-700 font-medium">{r.new_value || '—'}</span>
          </p>
        </div>
      ),
    },
  ];

  const applySubPreset = (preset: 'today' | 'expiring_soon' | 'expired' | 'active') => {
    const today = toIsoDate(new Date());
    setSubPreset(preset);
    if (preset === 'today') {
      setSubDateField('expiry_date');
      setSubSpecificDate(today);
      setSubDateFrom('');
      setSubDateTo('');
      setSubStatusFilter('all');
    } else if (preset === 'expiring_soon') {
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      setSubDateField('expiry_date');
      setSubSpecificDate('');
      setSubDateFrom(today);
      setSubDateTo(toIsoDate(nextWeek));
      setSubStatusFilter('expiring_soon');
    } else if (preset === 'expired') {
      setSubSpecificDate('');
      setSubDateFrom('');
      setSubDateTo('');
      setSubStatusFilter('expired');
    } else {
      setSubSpecificDate('');
      setSubDateFrom('');
      setSubDateTo('');
      setSubStatusFilter('active');
    }
  };

  const resetSubFilters = () => {
    setSubPreset('all');
    setSubDateField('expiry_date');
    setSubSpecificDate('');
    setSubDateFrom('');
    setSubDateTo('');
    setSubStatusFilter('all');
    setSubSearch('');
  };

  const applyAuditPreset = (preset: 'today' | 'yesterday' | 'week' | 'month') => {
    const range = getAuditPresetRange(preset);
    setAuditPreset(preset);
    setAuditSpecificDate(range.specificDate);
    setAuditDateFrom(range.dateFrom);
    setAuditDateTo(range.dateTo);
  };

  const resetAuditFilters = () => {
    setAuditPreset('all');
    setAuditSpecificDate('');
    setAuditDateFrom('');
    setAuditDateTo('');
    setAuditOrgFilter('all');
    setAuditModuleFilter('all');
    setAuditActionFilter('all');
    setAuditSearch('');
  };

  const auditDateRangeLabel = auditSpecificDate
    ? `Date: ${auditSpecificDate}`
    : auditDateFrom || auditDateTo
      ? `Range: ${auditDateFrom || 'Start'} to ${auditDateTo || 'Today'}`
      : 'All Available Dates';

  const handleExportPlatformLogsExcel = () => {
    if (logMode === 'audit') {
      exportToExcelXls({
        filename: `platform-audit-logs-${toIsoDate(new Date())}.xls`,
        sheetName: 'Platform Audit Logs',
        title: 'EduManage SaaS — Platform Audit Log Report',
        subtitle: `Filter: ${auditDateRangeLabel} | Generated: ${new Date().toLocaleString()}`,
        columns: [
          'Activity ID',
          'Date & Time',
          'Institution',
          'User Name',
          'Role',
          'IP Address',
          'Module',
          'Action',
          'Entity',
          'Field',
          'Previous Value',
          'New Value',
        ],
        rows: platformAuditLogs.map((r) => [
          `AUD-${r.id}`,
          r.created_at.slice(0, 19).replace('T', ' '),
          r.organization_name || 'Platform Global',
          r.actor_name,
          r.actor_role.replace(/_/g, ' '),
          r.ip_address || '—',
          r.module,
          r.action_type,
          `${r.entity_type} #${r.entity_id}${r.entity_label ? ` (${r.entity_label})` : ''}`,
          r.field_name || '—',
          r.previous_value || '—',
          r.new_value || '—',
        ]),
      });
    } else {
      exportToExcelXls({
        filename: `platform-activity-logs-${toIsoDate(new Date())}.xls`,
        sheetName: 'Platform Activity',
        title: 'EduManage SaaS — Platform Activity Logs',
        subtitle: `Generated: ${new Date().toLocaleString()}`,
        columns: ['ID', 'Timestamp', 'Actor', 'Role', 'Action', 'Details'],
        rows: platformLogs.map((r) => [
          `ACT-${r.id}`,
          r.created_at,
          r.actor_name,
          r.actor_role.replace(/_/g, ' '),
          r.action,
          r.details || '',
        ]),
      });
    }
    addToast('success', 'Excel Export Ready', 'Filtered platform logs downloaded.');
  };

  const breadcrumbCurrent =
    activeTab === 'profile'
      ? 'Personal Profile'
      : NAV_ITEMS.find((i) => i.id === activeTab)?.label || 'Overview';

  const orgExportColumns: CsvColumnDef<OrganizationRecord>[] = [
    { header: 'name', accessor: (r) => r.name },
    { header: 'code', accessor: (r) => r.code },
    { header: 'email', accessor: (r) => r.email },
    { header: 'phone', accessor: (r) => r.phone || '' },
    { header: 'address', accessor: (r) => r.address || '' },
    { header: 'institution_type', accessor: (r) => r.institution_type || 'school' },
    { header: 'website', accessor: (r) => r.website || '' },
    { header: 'status', accessor: (r) => r.status },
    { header: 'plan_name', accessor: (r) => r.plan_name || '' },
    { header: 'user_count', accessor: (r) => r.user_count ?? 0 },
  ];

  const headerAction =
    activeTab === 'organizations' ? (
      <div className="flex flex-wrap items-center gap-2">
        <CsvExportButton
          filename="institutions-export.csv"
          columns={orgExportColumns}
          rows={filteredOrgs}
        />
        <button
          type="button"
          onClick={() => setOrgBulkOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Bulk Import</span>
        </button>
        <button
          type="button"
          onClick={openCreateOrg}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Institution</span>
        </button>
      </div>
    ) : activeTab === 'users' ? (
      <button
        type="button"
        onClick={openCreateUser}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>Create User</span>
      </button>
    ) : activeTab === 'subscriptions' && subTab === 'plans' ? (
      <button
        type="button"
        onClick={openCreatePlan}
        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>Create Plan</span>
      </button>
    ) : null;

  return (
    <DashboardLayout
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection="Super Admin"
      breadcrumbCurrent={breadcrumbCurrent}
      headerAction={headerAction}
    >
      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : activeTab === 'organizations' ? (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Registered Institutions</h1>
            <p className="text-sm text-slate-500 mt-1">
              Provision, inspect, activate, or deactivate Schools, Colleges, and Madrasas while keeping institution student/financial data isolated.
            </p>
          </div>

          <DataTable
            data={filteredOrgs}
            columns={orgColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={orgSearch}
            onSearchChange={setOrgSearch}
            searchPlaceholder="Search institutions by name, code, or email..."
            filters={
              <>
                <select
                  value={orgTypeFilter ?? 'all'}
                  onChange={(e) => setOrgTypeFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Types</option>
                  <option value="school">School</option>
                  <option value="college">College</option>
                  <option value="madrasa">Madrasa</option>
                  <option value="other">Other</option>
                </select>
                <select
                  value={orgStatusFilter ?? 'all'}
                  onChange={(e) => setOrgStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </>
            }
            emptyTitle="No institutions found"
            emptyDescription="Create an educational institution to provision its workspace."
            emptyAction={
              <button
                type="button"
                onClick={openCreateOrg}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Institution</span>
              </button>
            }
          />
        </div>
      ) : activeTab === 'users' ? (
        <div className="space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Platform Users &amp; Role Control</h1>
              <p className="text-sm text-slate-500 mt-1">
                {usersSectionView === 'admin_emails'
                  ? 'Manage institution-specific designated admin emails and bulk assign the Institution Admin role safely within each institution.'
                  : userOrgFilter === 'all'
                    ? 'Select an institution below or browse all academic users to manage directories and bulk role assignments.'
                    : userOrgFilter === 'all_users'
                      ? 'Viewing all platform and institutional academic users. Select one or multiple accounts to assign, remove roles, or delete.'
                      : userOrgFilter === 'platform'
                        ? 'Viewing platform-level Super Admin accounts.'
                        : `Showing users belonging strictly to ${selectedUserInstitution?.name || 'selected institution'}.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
                <button
                  type="button"
                  onClick={() => setUsersSectionView('directory')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    usersSectionView === 'directory'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>User Directory &amp; Roles</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUsersSectionView('admin_emails');
                    loadInstAdminEmails();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    usersSectionView === 'admin_emails'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Institution Admin Emails</span>
                </button>
              </div>
              {usersSectionView === 'directory' && userOrgFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    setUserOrgFilter('all');
                    setUserSearch('');
                    setUserRoleFilter('all');
                    setUserStatusFilter('all');
                    setSelectedUserIds([]);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>All Institutions</span>
                </button>
              )}
              {usersSectionView === 'directory' && (
                <select
                  value={userOrgFilter ?? 'all'}
                  onChange={(e) => {
                    setUserOrgFilter(e.target.value);
                    setUserSearch('');
                    setUserRoleFilter('all');
                    setUserStatusFilter('all');
                    setSelectedUserIds([]);
                  }}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">Institution Directory Cards</option>
                  <option value="all_users">All Academic &amp; Platform Users</option>
                  <option value="platform">Platform Global (Super Admins)</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={String(org.id)}>
                      {org.name} ({org.code})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {usersSectionView === 'admin_emails' ? (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={instAdminSearch}
                    onChange={(e) => setInstAdminSearch(e.target.value)}
                    placeholder="Search institution, code, designated email, or user..."
                    className="w-full sm:w-72 px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                  <select
                    value={instAdminStatusFilter}
                    onChange={(e) => setInstAdminStatusFilter(e.target.value)}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Assignment Statuses</option>
                    <option value="ready_to_assign">Ready to Assign</option>
                    <option value="already_assigned">Already Assigned</option>
                    <option value="user_not_found">User Not Found</option>
                    <option value="not_configured">Not Configured</option>
                  </select>
                  <button
                    type="button"
                    onClick={loadInstAdminEmails}
                    disabled={instAdminLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${instAdminLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh Status</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const readyIds = filteredInstAdminEmails
                        .filter((i) => i.assignment_status === 'ready_to_assign')
                        .map((i) => i.organization_id);
                      setSelectedAdminEmailOrgIds(readyIds);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    Select Ready (
                    {filteredInstAdminEmails.filter((i) => i.assignment_status === 'ready_to_assign').length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedAdminEmailOrgIds.length === 0 || assignAdminSaving}
                    onClick={() => {
                      const targets = instAdminEmails.filter((i) =>
                        selectedAdminEmailOrgIds.includes(i.organization_id)
                      );
                      handleOpenAssignInstAdmins(targets);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Assign Institution Admin Role ({selectedAdminEmailOrgIds.length})</span>
                  </button>
                </div>
              </div>

              {assignAdminResultSummary && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900">{assignAdminResultSummary.message}</p>
                    <button
                      type="button"
                      onClick={() => setAssignAdminResultSummary(null)}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                    <span className="text-emerald-700 font-semibold">
                      Assigned: {assignAdminResultSummary.assigned}
                    </span>
                    <span className="text-slate-600">
                      Skipped (Already Assigned): {assignAdminResultSummary.skippedAlreadyAssigned}
                    </span>
                    <span className="text-red-700">
                      User Not Found: {assignAdminResultSummary.userNotFound}
                    </span>
                    <span className="text-slate-500">
                      Not Configured: {assignAdminResultSummary.notConfigured}
                    </span>
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                        <th className="px-3 py-2.5 w-10 text-center">
                          <input
                            type="checkbox"
                            aria-label="Select all visible institutions"
                            checked={
                              filteredInstAdminEmails.length > 0 &&
                              filteredInstAdminEmails.every((i) =>
                                selectedAdminEmailOrgIds.includes(i.organization_id)
                              )
                            }
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedAdminEmailOrgIds(
                                  filteredInstAdminEmails.map((i) => i.organization_id)
                                );
                              } else {
                                setSelectedAdminEmailOrgIds([]);
                              }
                            }}
                            className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                          />
                        </th>
                        <th className="px-3 py-2.5 font-semibold">Institution Name</th>
                        <th className="px-3 py-2.5 font-semibold">Designated Admin Email (Unique)</th>
                        <th className="px-3 py-2.5 font-semibold">Matched Institution User</th>
                        <th className="px-3 py-2.5 font-semibold">Status</th>
                        <th className="px-3 py-2.5 font-semibold">Target Role</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {instAdminLoading ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                            Loading institution admin email configurations...
                          </td>
                        </tr>
                      ) : filteredInstAdminEmails.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                            No matching institutions found.
                          </td>
                        </tr>
                      ) : (
                        filteredInstAdminEmails.map((item) => {
                          const draftEmail = instEmailDrafts[item.organization_id] ?? item.designated_admin_email ?? '';
                          const isDirty = draftEmail.trim().toLowerCase() !== (item.designated_admin_email || '').toLowerCase();
                          const statusBadge =
                            item.assignment_status === 'ready_to_assign'
                              ? { label: 'Ready to Assign', cls: 'bg-blue-50 text-blue-800 border-blue-200' }
                              : item.assignment_status === 'already_assigned'
                                ? { label: 'Already Assigned', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
                                : item.assignment_status === 'user_not_found'
                                  ? { label: 'User Not Found', cls: 'bg-red-50 text-red-700 border-red-200' }
                                  : { label: 'Not Configured', cls: 'bg-slate-100 text-slate-600 border-slate-200' };

                          return (
                            <tr key={item.organization_id} className="hover:bg-slate-50/70">
                              <td className="px-3 py-3 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${item.organization_name}`}
                                  checked={selectedAdminEmailOrgIds.includes(item.organization_id)}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedAdminEmailOrgIds((prev) => [...prev, item.organization_id]);
                                    } else {
                                      setSelectedAdminEmailOrgIds((prev) =>
                                        prev.filter((id) => id !== item.organization_id)
                                      );
                                    }
                                  }}
                                  className="w-4 h-4 rounded border-slate-300 text-blue-700 cursor-pointer"
                                />
                              </td>
                              <td className="px-3 py-3">
                                <p className="font-medium text-slate-900">{item.organization_name}</p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {item.organization_code}
                                  {item.numeric_code ? ` · ID ${item.numeric_code}` : ''}
                                </p>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex items-center gap-1.5 max-w-xs">
                                  <input
                                    type="email"
                                    value={draftEmail}
                                    onChange={(e) =>
                                      setInstEmailDrafts((prev) => ({
                                        ...prev,
                                        [item.organization_id]: e.target.value,
                                      }))
                                    }
                                    placeholder="admin@institution.edu"
                                    className="flex-1 min-w-[180px] px-2.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                                  />
                                  <button
                                    type="button"
                                    disabled={instAdminSavingOrgId === item.organization_id || (!isDirty && Boolean(item.designated_admin_email))}
                                    onClick={() => handleSaveInstAdminEmail(item.organization_id)}
                                    className="px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {instAdminSavingOrgId === item.organization_id ? 'Saving...' : 'Save'}
                                  </button>
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                {item.matched_user_id ? (
                                  <div>
                                    <p className="font-medium text-slate-900">{item.matched_user_name}</p>
                                    <p className="text-[11px] text-slate-500">
                                      Roles:{' '}
                                      {item.current_role_displays.length > 0
                                        ? item.current_role_displays.join(', ')
                                        : 'Unassigned'}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">
                                    {item.designated_admin_email
                                      ? 'No matching account in this institution'
                                      : 'Enter designated email'}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-3">
                                <span
                                  className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${statusBadge.cls}`}
                                >
                                  {statusBadge.label}
                                </span>
                              </td>
                              <td className="px-3 py-3">
                                <span className="font-mono text-[11px] font-medium text-slate-700">
                                  Institution Admin (org_admin)
                                </span>
                              </td>
                              <td className="px-3 py-3 text-right">
                                <button
                                  type="button"
                                  disabled={item.assignment_status !== 'ready_to_assign'}
                                  onClick={() => handleOpenAssignInstAdmins([item])}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 disabled:opacity-40 whitespace-nowrap"
                                >
                                  <UserPlus className="w-3.5 h-3.5" />
                                  <span>Assign</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : userOrgFilter === 'all' ? (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <input
                  type="text"
                  value={userInstSearch}
                  onChange={(e) => setUserInstSearch(e.target.value)}
                  placeholder="Search registered institutions by name, code, or email..."
                  className="w-full sm:max-w-sm px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={userInstStatus ?? 'all'}
                    onChange={(e) => setUserInstStatus(e.target.value)}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      setUserOrgFilter('all_users');
                      setSelectedUserIds([]);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md whitespace-nowrap"
                  >
                    <UserCog className="w-3.5 h-3.5" />
                    <span>All Users &amp; Bulk Role Control</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserOrgFilter('platform');
                      setSelectedUserIds([]);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    View Platform Global Admins
                  </button>
                </div>
              </div>

              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
                  <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
                  <div className="h-32 bg-white border border-slate-200 rounded-lg animate-pulse" />
                </div>
              ) : filteredUserInstitutions.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
                  <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-900 mt-3">No matching institutions</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Register an institution first or adjust your search filter.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredUserInstitutions.map((org) => (
                    <button
                      key={org.id}
                      type="button"
                      onClick={() => {
                        setUserOrgFilter(String(org.id));
                        setUserSearch('');
                        setUserRoleFilter('all');
                        setUserStatusFilter('all');
                      }}
                      className="bg-white border border-slate-200 hover:border-blue-500 rounded-lg p-5 text-left transition-colors group cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {org.logo_url ? (
                            <img
                              src={org.logo_url}
                              alt={org.name}
                              referrerPolicy="no-referrer"
                              className="w-10 h-10 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded-md text-white flex items-center justify-center text-sm font-bold shrink-0"
                              style={{ backgroundColor: org.brand_color || '#1d4ed8' }}
                            >
                              {org.name.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate group-hover:text-blue-700">
                              {org.name}
                            </p>
                            <p className="text-xs font-mono text-slate-500 mt-0.5">
                              {org.code} · <span className="capitalize font-sans">{org.institution_type || 'school'}</span>
                            </p>
                          </div>
                        </div>
                        <StatusText status={org.status} />
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                        <span className="text-slate-600 font-mono tabular-nums">
                          {org.user_count ?? 0} registered user(s)
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                          <span>Open Directory</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {selectedUserInstitution && (
                <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {selectedUserInstitution.logo_url ? (
                      <img
                        src={selectedUserInstitution.logo_url}
                        alt={selectedUserInstitution.name}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                      />
                    ) : (
                      <div
                        className="w-10 h-10 rounded-md text-white flex items-center justify-center text-sm font-bold shrink-0"
                        style={{ backgroundColor: selectedUserInstitution.brand_color || '#1d4ed8' }}
                      >
                        {selectedUserInstitution.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold text-slate-900">{selectedUserInstitution.name}</h2>
                        <StatusText status={selectedUserInstitution.status} />
                      </div>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono">{selectedUserInstitution.code}</span> · {selectedUserInstitution.email} ·{' '}
                        <span className="font-mono tabular-nums">{filteredUsers.length}</span> user(s)
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {selectedUserIds.length > 0 && (
                <form
                  onSubmit={handleBulkRoleUpdate}
                  className="bg-blue-50/80 border border-blue-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <UserCog className="w-4 h-4 text-blue-700" />
                      <span className="text-xs font-semibold text-slate-900">
                        Bulk &amp; Individual User Control — {selectedUserIds.length} user(s) selected
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openRemoveRolesModal(selectedUserIds)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>Remove Roles ({selectedUserIds.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBulkDeleteConfirmOpen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Selected ({selectedUserIds.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedUserIds([])}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer ml-1"
                      >
                        Clear selection
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Assign / Update Role</label>
                      <select
                        value={bulkRole}
                        onChange={(e) => setBulkRole(e.target.value as RoleName)}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        {roles.map((role) => (
                          <option key={role.id} value={role.name}>
                            {role.display_name}
                          </option>
                        ))}
                      </select>
                    </div>
                    {bulkRole !== 'super_admin' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Target Institution (Optional)
                        </label>
                        <select
                          value={bulkOrgId}
                          onChange={(e) => setBulkOrgId(e.target.value)}
                          className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="">Keep Each User&apos;s Institution</option>
                          {organizations.map((org) => (
                            <option key={org.id} value={String(org.id)}>
                              {org.name} ({org.code})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Account Status</label>
                      <select
                        value={bulkStatus}
                        onChange={(e) => setBulkStatus(e.target.value as '' | 'active' | 'inactive')}
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="">Keep Existing Status</option>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Audit Note (Optional)</label>
                      <input
                        type="text"
                        value={bulkReason}
                        onChange={(e) => setBulkReason(e.target.value)}
                        placeholder="e.g. Academic staff promotion"
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <button
                        type="submit"
                        disabled={bulkRoleSaving}
                        className="w-full px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-60"
                      >
                        {bulkRoleSaving
                          ? 'Updating...'
                          : `Assign Role (${selectedUserIds.length})`}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              <DataTable
                data={filteredUsers}
                columns={userColumns}
                keyExtractor={(r) => r.id}
                loading={loading}
                searchValue={userSearch}
                onSearchChange={setUserSearch}
                searchPlaceholder="Search users by name, email, Login ID, or mobile..."
                filters={
                  <>
                    <select
                      value={userRoleFilter ?? 'all'}
                      onChange={(e) => setUserRoleFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Roles</option>
                      {roles.map((role) => (
                        <option key={role.id} value={role.name}>
                          {role.display_name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={userStatusFilter ?? 'all'}
                      onChange={(e) => setUserStatusFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </>
                }
                emptyTitle="No users found in this scope"
                emptyDescription="Create a user or adjust your role/status filters."
              />
            </div>
          )}
        </div>
      ) : activeTab === 'subscriptions' ? (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Subscriptions &amp; Plans</h1>
              <p className="text-sm text-slate-500 mt-1">
                Configure SaaS tiers in BDT (৳) with student/teacher capacity limits and filter institution subscriptions by date or status.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md self-start">
              <button
                type="button"
                onClick={() => setSubTab('orgs')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  subTab === 'orgs' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Institution Subscriptions
              </button>
              <button
                type="button"
                onClick={() => setSubTab('plans')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  subTab === 'plans' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                SaaS Plans
              </button>
            </div>
          </div>

          {subTab === 'orgs' ? (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <Calendar className="w-3.5 h-3.5 text-blue-700" />
                    <span>Subscription Date &amp; Lifecycle Filters</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'today', label: 'Expiring Today' },
                        { id: 'expiring_soon', label: 'Expiring Soon (7d)' },
                        { id: 'expired', label: 'Expired' },
                        { id: 'active', label: 'Active' },
                      ] as const
                    ).map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applySubPreset(preset.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap transition-colors ${
                          subPreset === preset.id
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={resetSubFilters}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Date Field</label>
                    <select
                      value={subDateField || 'expiry_date'}
                      onChange={(e) => setSubDateField(e.target.value as 'expiry_date' | 'start_date')}
                      className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="expiry_date">Expiry Date</option>
                      <option value="start_date">Start Date</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Specific Date</label>
                    <input
                      type="date"
                      value={subSpecificDate}
                      onChange={(e) => {
                        setSubSpecificDate(e.target.value);
                        setSubDateFrom('');
                        setSubDateTo('');
                        setSubPreset(e.target.value ? 'specific' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                    <input
                      type="date"
                      value={subDateFrom}
                      onChange={(e) => {
                        setSubSpecificDate('');
                        setSubDateFrom(e.target.value);
                        setSubPreset(e.target.value || subDateTo ? 'custom' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                    <input
                      type="date"
                      value={subDateTo}
                      onChange={(e) => {
                        setSubSpecificDate('');
                        setSubDateTo(e.target.value);
                        setSubPreset(subDateFrom || e.target.value ? 'custom' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Subscription Status</label>
                    <select
                      value={subStatusFilter || 'all'}
                      onChange={(e) =>
                        setSubStatusFilter(e.target.value as 'all' | 'active' | 'expiring_soon' | 'expired' | 'suspended')
                      }
                      className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active</option>
                      <option value="expiring_soon">Expiring Soon</option>
                      <option value="expired">Expired</option>
                      <option value="suspended">Suspended / Inactive</option>
                    </select>
                  </div>
                </div>
              </div>

              <DataTable
                data={filteredSubs}
                columns={subColumns}
                keyExtractor={(r) => r.organization_id}
                loading={loading}
                searchValue={subSearch}
                onSearchChange={setSubSearch}
                searchPlaceholder="Search by institution name, code, or plan..."
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {plans.map((p) => (
                <div key={p.id} className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                      <StatusText status={p.status} />
                    </div>
                    <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-3">
                      ৳{Number(p.monthly_price).toLocaleString()}
                      <span className="text-xs font-normal text-slate-500"> / mo</span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1">{p.description || 'Standard SaaS tier'}</p>

                    <div className="mt-4 pt-4 border-t border-slate-100 space-y-1.5 text-xs text-slate-600">
                      <div className="flex justify-between">
                        <span>Max Accounts</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">{p.max_users}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Students / Teachers</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">
                          {p.max_students ?? 300} / {p.max_teachers ?? 40}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Duration</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">{p.duration_days} days</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Active Tenants</span>
                        <span className="font-mono tabular-nums font-medium text-slate-900">{p.active_org_count ?? 0}</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => openEditPlan(p)}
                    className="mt-5 w-full px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                  >
                    Edit Plan
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : activeTab === 'announcements' ? (
        <PlatformAnnouncementsManager organizations={organizations} />
      ) : activeTab === 'attendance' ? (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
              Student Attendance Overview &amp; Reports
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Monitor class-level attendance summaries across institutions or search any student by name or Student ID.
            </p>
          </div>
          <AttendanceOverviewDashboard mode="super_admin" />
          <StudentAttendanceReportView mode="super_admin" organizations={organizations} />
        </div>
      ) : activeTab === 'ui-customization' ? (
        <UiCustomizationSettings mode="super_admin" organizations={organizations} />
      ) : activeTab === 'activity' ? (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Platform Audit &amp; Activity Logs</h1>
              <p className="text-sm text-slate-500 mt-1">
                Filterable SaaS-wide audit trail and platform events with Excel export and printable PDF reports.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setLogMode('audit')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                  logMode === 'audit' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Platform Audit Trail
              </button>
              <button
                type="button"
                onClick={() => setLogMode('activity')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                  logMode === 'activity' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                Platform Activity Feed
              </button>
              <button
                type="button"
                onClick={handleExportPlatformLogsExcel}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setPrintPlatformLogsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>View &amp; Print PDF</span>
              </button>
            </div>
          </div>

          {logMode === 'audit' ? (
            <div className="space-y-4">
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
                        onClick={() => applyAuditPreset(preset.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded border whitespace-nowrap transition-colors ${
                          auditPreset === preset.id
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={resetAuditFilters}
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
                      value={auditSpecificDate}
                      onChange={(e) => {
                        setAuditSpecificDate(e.target.value);
                        setAuditDateFrom('');
                        setAuditDateTo('');
                        setAuditPreset(e.target.value ? 'specific' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">From Date</label>
                    <input
                      type="date"
                      value={auditDateFrom}
                      onChange={(e) => {
                        setAuditSpecificDate('');
                        setAuditDateFrom(e.target.value);
                        setAuditPreset(e.target.value || auditDateTo ? 'custom' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">To Date</label>
                    <input
                      type="date"
                      value={auditDateTo}
                      onChange={(e) => {
                        setAuditSpecificDate('');
                        setAuditDateTo(e.target.value);
                        setAuditPreset(auditDateFrom || e.target.value ? 'custom' : 'all');
                      }}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white"
                    />
                  </div>
                </div>
              </div>

              <DataTable
                data={platformAuditLogs}
                columns={platformAuditColumns}
                keyExtractor={(r) => r.id}
                loading={loading}
                searchValue={auditSearch}
                onSearchChange={setAuditSearch}
                searchPlaceholder="Search institution, user, entity, field, or IP..."
                filters={
                  <>
                    <select
                      value={auditOrgFilter ?? 'all'}
                      onChange={(e) => setAuditOrgFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Institutions</option>
                      {organizations.map((org) => (
                        <option key={org.id} value={String(org.id)}>
                          {org.name} ({org.code})
                        </option>
                      ))}
                    </select>
                    <select
                      value={auditModuleFilter ?? 'all'}
                      onChange={(e) => setAuditModuleFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Modules</option>
                      <option value="Platform">Platform</option>
                      <option value="Subscription">Subscription</option>
                      <option value="Users">Users</option>
                      <option value="Branding">Branding</option>
                      <option value="Finance">Finance</option>
                      <option value="Income">Income</option>
                      <option value="Expense">Expense</option>
                      <option value="Payment">Payment</option>
                      <option value="Academic">Academic</option>
                      <option value="Examination">Examination</option>
                      <option value="Security">Security</option>
                    </select>
                    <select
                      value={auditActionFilter ?? 'all'}
                      onChange={(e) => setAuditActionFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                    >
                      <option value="all">All Actions</option>
                      <option value="CREATE">CREATE</option>
                      <option value="UPDATE">UPDATE</option>
                      <option value="DELETE">DELETE</option>
                      <option value="STATUS_CHANGE">STATUS CHANGE</option>
                      <option value="PAYMENT">PAYMENT</option>
                      <option value="REVERSE">REVERSE</option>
                    </select>
                  </>
                }
                emptyTitle="No audit events match the active filters"
              />
            </div>
          ) : (
            <DataTable
              data={platformLogs}
              columns={logColumns}
              keyExtractor={(r) => r.id}
              loading={loading}
              emptyTitle="No platform events recorded yet"
            />
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Platform Overview</h1>
              <p className="text-sm text-slate-500 mt-1">
                Multi-tenant SaaS control plane across Schools, Colleges, and Madrasas.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={openCreateOrg}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Institution</span>
              </button>
              <button
                type="button"
                onClick={openCreateUser}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New User</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Total Institutions</span>
                <Building2 className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.totalOrganizations}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Platform Accounts</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.totalUsers}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Active Institutions</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.activeOrganizations}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Active Subscriptions</span>
                <CreditCard className="w-4 h-4 text-blue-600" />
              </div>
              <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.activeSubscriptions}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Expired Subscriptions</span>
                <ShieldAlert className="w-4 h-4 text-red-600" />
              </div>
              <p className="text-2xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : stats.expiredSubscriptions}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-blue-700" />
                  <h2 className="text-base font-semibold text-slate-900">Institution-Wise Student Statistics</h2>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Aggregate student counts across institutions calculated directly from the database (privacy-safe totals only).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={studentStatOrgFilter}
                  onChange={(e) => setStudentStatOrgFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
                >
                  <option value="all">All Institutions</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={String(org.id)}>
                      {org.name} ({org.code})
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500">From</span>
                  <input
                    type="date"
                    value={studentStatDateFrom}
                    onChange={(e) => setStudentStatDateFrom(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-700"
                  />
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500">To</span>
                  <input
                    type="date"
                    value={studentStatDateTo}
                    onChange={(e) => setStudentStatDateTo(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-700"
                  />
                </div>
                {(studentStatOrgFilter !== 'all' || studentStatDateFrom || studentStatDateTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStudentStatOrgFilter('all');
                      setStudentStatDateFrom('');
                      setStudentStatDateTo('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md border border-slate-200"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
              {[
                { label: 'Total', value: studentStatTotals.totalStudents, cls: 'text-slate-900' },
                { label: 'Active', value: studentStatTotals.activeStudents, cls: 'text-emerald-700' },
                { label: 'Inactive', value: studentStatTotals.inactiveStudents, cls: 'text-slate-600' },
                { label: 'New Adm.', value: studentStatTotals.newAdmissions, cls: 'text-blue-700' },
                { label: 'Male', value: studentStatTotals.maleStudents, cls: 'text-indigo-700' },
                { label: 'Female', value: studentStatTotals.femaleStudents, cls: 'text-rose-700' },
                { label: 'Transferred', value: studentStatTotals.transferredStudents, cls: 'text-amber-700' },
                { label: 'Graduated', value: studentStatTotals.graduatedStudents, cls: 'text-teal-700' },
              ].map((item) => (
                <div key={item.label} className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
                  <p className="text-[11px] font-medium text-slate-500">{item.label}</p>
                  <p className={`text-lg font-semibold font-mono tabular-nums mt-0.5 ${item.cls}`}>
                    {studentStatsLoading ? '—' : item.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Institution</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                    <th className="px-3 py-2 text-right font-semibold">Active</th>
                    <th className="px-3 py-2 text-right font-semibold">Inactive</th>
                    <th className="px-3 py-2 text-right font-semibold">New Adm.</th>
                    <th className="px-3 py-2 text-right font-semibold">Male</th>
                    <th className="px-3 py-2 text-right font-semibold">Female</th>
                    <th className="px-3 py-2 text-right font-semibold">Transferred</th>
                    <th className="px-3 py-2 text-right font-semibold">Graduated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {studentStatsLoading ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-6 text-center text-slate-500">
                        Loading institution-wise student statistics...
                      </td>
                    </tr>
                  ) : studentStatsByOrg.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-3 py-6 text-center text-slate-500">
                        No matching institution statistics found.
                      </td>
                    </tr>
                  ) : (
                    studentStatsByOrg.map((row) => (
                      <tr key={row.organization_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">{row.organization_name}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {row.organization_code} · <span className="capitalize font-sans">{row.institution_type}</span>
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <StatusText status={row.organization_status} />
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">{row.total_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">{row.active_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">{row.inactive_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-700">{row.new_admissions}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.male_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">{row.female_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700">{row.transferred_students}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-teal-700">{row.graduated_students}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Registered Institutions</h2>
              <button
                type="button"
                onClick={() => setActiveTab('organizations')}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                Manage all institutions
              </button>
            </div>
            <DataTable
              data={organizations.slice(0, 6)}
              columns={orgColumns}
              keyExtractor={(r) => r.id}
              loading={loading}
              emptyTitle="No institutions created yet"
              emptyDescription="Create or register a school, college, or madrasa to begin."
            />
          </div>
        </div>
      )}

      {/* Create / Edit Institution Modal */}
      <Modal
        open={orgModalOpen}
        onClose={() => setOrgModalOpen(false)}
        title={editingOrg ? 'Edit Institution' : 'Create New Institution'}
      >
        <form onSubmit={handleSaveOrg} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Institution Name</label>
              <input
                type="text"
                required
                value={orgForm.name}
                onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                placeholder="e.g., Dhaka Model High School"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Institution Type</label>
              <select
                value={orgForm.institutionType || 'school'}
                onChange={(e) => setOrgForm({ ...orgForm, institutionType: e.target.value as 'school' | 'college' | 'madrasa' | 'other' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="school">School</option>
                <option value="college">College</option>
                <option value="madrasa">Madrasa</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Institution Code</label>
              <input
                type="text"
                value={orgForm.code}
                onChange={(e) => setOrgForm({ ...orgForm, code: e.target.value.toUpperCase() })}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Official Email</label>
              <input
                type="email"
                required
                value={orgForm.email}
                onChange={(e) => setOrgForm({ ...orgForm, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={orgForm.phone}
                onChange={(e) => setOrgForm({ ...orgForm, phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
              <input
                type="text"
                value={orgForm.address}
                onChange={(e) => setOrgForm({ ...orgForm, address: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={orgForm.status || 'active'}
                onChange={(e) => setOrgForm({ ...orgForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            {!editingOrg && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Initial Subscription Plan</label>
                <select
                  value={orgForm.planId ?? ''}
                  onChange={(e) => setOrgForm({ ...orgForm, planId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name} (৳{p.monthly_price}/mo)
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Institute Branding: Logo & Brand Color */}
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div>
              <p className="text-xs font-semibold text-slate-800">Institute Visual Identity (Logo &amp; Brand Color)</p>
              <p className="text-[11px] text-slate-500">
                Automatically styles buttons, active menus, navigation, and headers across this institute&apos;s portal.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">Institute Logo</label>
                <div className="flex items-center gap-3">
                  {orgForm.logoUrl ? (
                    <img
                      src={orgForm.logoUrl}
                      alt="Logo preview"
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                    />
                  ) : (
                    <div
                      className="w-12 h-12 rounded-md flex items-center justify-center text-white shrink-0 border border-slate-200"
                      style={{ backgroundColor: orgForm.brandColor || '#1d4ed8' }}
                    >
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex-1 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Logo</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={handleLogoFileUpload}
                          className="sr-only"
                        />
                      </label>
                      {orgForm.logoUrl && (
                        <button
                          type="button"
                          onClick={() => setOrgForm((prev) => ({ ...prev, logoUrl: '' }))}
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-md"
                        >
                          <X className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      )}
                    </div>
                    <input
                      type="url"
                      value={orgForm.logoUrl.startsWith('data:') ? '' : orgForm.logoUrl}
                      onChange={(e) => setOrgForm((prev) => ({ ...prev, logoUrl: e.target.value }))}
                      placeholder={orgForm.logoUrl.startsWith('data:') ? 'Uploaded image file attached' : 'Or paste https:// logo URL'}
                      className="w-full px-2.5 py-1 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">Institute Brand Color</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(orgForm.brandColor) ? orgForm.brandColor : '#1d4ed8'}
                    onChange={(e) => setOrgForm((prev) => ({ ...prev, brandColor: e.target.value }))}
                    className="w-10 h-9 p-0.5 border border-slate-300 rounded cursor-pointer bg-white shrink-0"
                  />
                  <input
                    type="text"
                    value={orgForm.brandColor}
                    onChange={(e) => setOrgForm((prev) => ({ ...prev, brandColor: e.target.value }))}
                    placeholder="#1d4ed8"
                    className="w-28 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                  <span
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-white rounded-md whitespace-nowrap"
                    style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(orgForm.brandColor) ? orgForm.brandColor : '#1d4ed8' }}
                  >
                    Button Preview
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {BRAND_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.name}
                      onClick={() => setOrgForm((prev) => ({ ...prev, brandColor: preset.hex }))}
                      className={`w-5 h-5 rounded border transition-transform ${
                        orgForm.brandColor.toLowerCase() === preset.hex.toLowerCase()
                          ? 'border-slate-900 scale-110'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {!editingOrg && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div>
                <p className="text-xs font-semibold text-slate-800">Initial Institution Owner Account (Optional)</p>
                <p className="text-[11px] text-slate-500">
                  Provision the primary Institution Owner credentials alongside the organization. Leave blank to add users later.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
                  <input
                    type="text"
                    value={orgForm.ownerName}
                    onChange={(e) => setOrgForm({ ...orgForm, ownerName: e.target.value })}
                    placeholder="Principal Name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Email</label>
                  <input
                    type="email"
                    value={orgForm.ownerEmail}
                    onChange={(e) => setOrgForm({ ...orgForm, ownerEmail: e.target.value })}
                    placeholder="owner@school.edu"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Owner Password</label>
                  <input
                    type="password"
                    minLength={8}
                    value={orgForm.ownerPassword}
                    onChange={(e) => setOrgForm({ ...orgForm, ownerPassword: e.target.value })}
                    placeholder="Min 8 chars"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setOrgModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60">
              {saving ? 'Saving...' : editingOrg ? 'Update Institution' : 'Create Institution'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Institution Governance Details Modal */}
      <Modal
        open={Boolean(orgDetailData)}
        onClose={() => setOrgDetailData(null)}
        title={orgDetailData?.organization.name || 'Institution Details'}
        maxWidth="lg"
      >
        {orgDetailData && (
          <div className="space-y-5">
            <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
              {orgDetailData.organization.logo_url ? (
                <img
                  src={orgDetailData.organization.logo_url}
                  alt={orgDetailData.organization.name}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-md object-cover border border-slate-200 bg-white shrink-0"
                />
              ) : (
                <div
                  className="w-12 h-12 rounded-md text-white flex items-center justify-center text-base font-bold shrink-0"
                  style={{ backgroundColor: orgDetailData.organization.brand_color || '#1d4ed8' }}
                >
                  {orgDetailData.organization.name.charAt(0).toUpperCase()}
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-slate-900">{orgDetailData.organization.name}</p>
                <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                  <span>Brand Color:</span>
                  <span
                    className="inline-block w-3 h-3 rounded-sm border border-black/15"
                    style={{ backgroundColor: orgDetailData.organization.brand_color || '#1d4ed8' }}
                  />
                  <span className="font-mono">{orgDetailData.organization.brand_color || '#1d4ed8'}</span>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
              <div>
                <p className="text-slate-500">Code</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">{orgDetailData.organization.code}</p>
              </div>
              <div>
                <p className="text-slate-500">Type</p>
                <p className="font-medium capitalize text-slate-900 mt-0.5">{orgDetailData.organization.institution_type}</p>
              </div>
              <div>
                <p className="text-slate-500">Total Users</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">{orgDetailData.totalUsers}</p>
              </div>
              <div>
                <p className="text-slate-500">Plan</p>
                <p className="font-medium text-slate-900 mt-0.5">{orgDetailData.subscription?.plan_name || 'None'}</p>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-slate-700 mb-2">Administrative Staff Contacts</h3>
              {orgDetailData.users.length === 0 ? (
                <p className="text-xs text-slate-500">No administrative accounts provisioned yet.</p>
              ) : (
                <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
                  {orgDetailData.users.map((u) => (
                    <div key={u.id} className="px-3 py-2 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-medium text-slate-900">{u.full_name}</p>
                        <p className="text-slate-500">{u.email}</p>
                      </div>
                      <span className="font-medium text-slate-700">{u.role_display}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Create / Edit User Modal */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={editingUser ? 'Edit Platform User' : 'Create Platform User'}
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={userForm.fullName}
              onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role)
                  ? 'Email Address (Optional)'
                  : 'Email Address'}
              </label>
              <input
                type="email"
                required={!['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role)}
                value={userForm.email}
                onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
              <input
                type="text"
                value={userForm.mobile}
                onChange={(e) => setUserForm({ ...userForm, mobile: e.target.value })}
                placeholder="+8801XXXXXXXXX"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          {!editingUser && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  {['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role)
                    ? 'Password (Auto-generated if left blank, min 8 chars)'
                    : 'Password (min 8 chars)'}
                </label>
                {['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role) && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserForm((prev) => ({ ...prev, password: createReadablePassword(10) }));
                      setShowCreatePassword(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Generate Password</span>
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  type={showCreatePassword ? 'text' : 'password'}
                  required={!['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role)}
                  minLength={8}
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  placeholder={
                    ['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(userForm.role)
                      ? 'Auto-generated if blank'
                      : 'Min 8 chars'
                  }
                  className="w-full pl-3 pr-9 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  onClick={() => setShowCreatePassword((p) => !p)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                  aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                >
                  {showCreatePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={userForm.role || 'student'}
                onChange={(e) => {
                  const nextRole = e.target.value as RoleName;
                  const isAuto = ['student', 'teacher', 'accountant', 'academic_admin', 'org_admin'].includes(nextRole);
                  setUserForm((prev) => ({
                    ...prev,
                    role: nextRole,
                    password: !editingUser && isAuto && !prev.password ? createReadablePassword(10) : prev.password,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={userForm.status || 'active'}
                onChange={(e) => setUserForm({ ...userForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          {userForm.role !== 'super_admin' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Institution</label>
              <select
                required
                value={userForm.organizationId ?? ''}
                onChange={(e) => setUserForm({ ...userForm, organizationId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Select institution</option>
                {organizations.map((org) => (
                  <option key={org.id} value={String(org.id)}>
                    {org.name} ({org.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setUserModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60">
              {saving ? 'Saving...' : editingUser ? 'Save Changes' : 'Create User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Assign / Update Role Modal */}
      <Modal
        open={Boolean(quickRoleTarget)}
        onClose={() => setQuickRoleTarget(null)}
        title={quickRoleTarget ? `Assign / Update Role — ${quickRoleTarget.full_name}` : 'Assign Role'}
        maxWidth="sm"
      >
        {quickRoleTarget && (
          <form onSubmit={handleQuickRoleSubmit} className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs text-slate-700">
              <p className="font-medium text-slate-900">{quickRoleTarget.full_name}</p>
              <p className="text-slate-500">
                {quickRoleTarget.email} · Current role: <span className="font-medium">{quickRoleTarget.role_display}</span>
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Role</label>
              <select
                value={quickRoleForm.role}
                onChange={(e) => setQuickRoleForm({ ...quickRoleForm, role: e.target.value as RoleName })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.display_name}
                  </option>
                ))}
              </select>
            </div>
            {quickRoleForm.role !== 'super_admin' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Institution</label>
                <select
                  required
                  value={quickRoleForm.organizationId}
                  onChange={(e) => setQuickRoleForm({ ...quickRoleForm, organizationId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select institution</option>
                  {organizations.map((org) => (
                    <option key={org.id} value={String(org.id)}>
                      {org.name} ({org.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Account Status</label>
              <select
                value={quickRoleForm.status || 'active'}
                onChange={(e) =>
                  setQuickRoleForm({ ...quickRoleForm, status: e.target.value as 'active' | 'inactive' })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason / Audit Note (Optional)</label>
              <input
                type="text"
                value={quickRoleForm.reason}
                onChange={(e) => setQuickRoleForm({ ...quickRoleForm, reason: e.target.value })}
                placeholder="Reason for role update..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setQuickRoleTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bulkRoleSaving}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
              >
                {bulkRoleSaving ? 'Saving...' : 'Update Role'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reset Password Modal */}
      <Modal
        open={Boolean(resetPasswordTarget)}
        onClose={() => setResetPasswordTarget(null)}
        title="Reset User Password"
        maxWidth="sm"
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <p className="text-xs text-slate-600">
            Set a new password for <span className="font-semibold text-slate-900">{resetPasswordTarget?.full_name}</span>.
          </p>
          <input
            type="password"
            required
            minLength={8}
            value={resetPasswordVal}
            onChange={(e) => setResetPasswordVal(e.target.value)}
            placeholder="New password (min 8 chars)"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setResetPasswordTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Resetting...' : 'Reset Password'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Assign Subscription Modal */}
      <Modal
        open={Boolean(assignSubTarget)}
        onClose={() => setAssignSubTarget(null)}
        title={`Subscription: ${assignSubTarget?.organization_name || ''}`}
      >
        <form onSubmit={handleSaveOrgSubscription} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subscription Plan</label>
              <select
                required
                value={assignSubForm.planId ?? ''}
                onChange={(e) => setAssignSubForm({ ...assignSubForm, planId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {plans.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} (৳{p.monthly_price}/mo)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={assignSubForm.status || 'active'}
                onChange={(e) => setAssignSubForm({ ...assignSubForm, status: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="trial">Trial</option>
                <option value="expired">Expired</option>
                <option value="inactive">Inactive</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={assignSubForm.startDate}
                onChange={(e) => setAssignSubForm({ ...assignSubForm, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date</label>
              <input
                type="date"
                value={assignSubForm.expiryDate}
                onChange={(e) => setAssignSubForm({ ...assignSubForm, expiryDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setAssignSubTarget(null)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Saving...' : 'Save Subscription'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Plan Modal */}
      <Modal
        open={planModalOpen}
        onClose={() => setPlanModalOpen(false)}
        title={editingPlan ? 'Edit Subscription Plan' : 'Create Subscription Plan'}
      >
        <form onSubmit={handleSavePlan} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Plan Name</label>
            <input
              type="text"
              required
              value={planForm.name}
              onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={planForm.description}
              onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Monthly (৳ BDT)</label>
              <input
                type="number"
                required
                min="0"
                value={planForm.monthlyPrice}
                onChange={(e) => setPlanForm({ ...planForm, monthlyPrice: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Yearly (৳ BDT)</label>
              <input
                type="number"
                required
                min="0"
                value={planForm.yearlyPrice}
                onChange={(e) => setPlanForm({ ...planForm, yearlyPrice: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Duration (Days)</label>
              <input
                type="number"
                required
                min="1"
                value={planForm.durationDays}
                onChange={(e) => setPlanForm({ ...planForm, durationDays: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Max Users</label>
              <input
                type="number"
                required
                min="1"
                value={planForm.maxUsers}
                onChange={(e) => setPlanForm({ ...planForm, maxUsers: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Max Students</label>
              <input
                type="number"
                required
                min="1"
                value={planForm.maxStudents}
                onChange={(e) => setPlanForm({ ...planForm, maxStudents: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Max Teachers</label>
              <input
                type="number"
                required
                min="1"
                value={planForm.maxTeachers}
                onChange={(e) => setPlanForm({ ...planForm, maxTeachers: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setPlanModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Saving...' : 'Save Plan'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteOrgTarget)}
        onClose={() => setDeleteOrgTarget(null)}
        onConfirm={handleDeleteOrg}
        title="Delete Institution"
        message={`Delete ${deleteOrgTarget?.name}? All classes, students, exams, fees, and records inside this tenant will be permanently removed.`}
        confirmLabel="Delete Institution"
        destructive
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        onConfirm={handleDeleteUser}
        title="Delete User"
        message={`Remove ${deleteUserTarget?.full_name}? Accounts with linked academic, exam, or financial records preserve historical records safely; unlinked accounts are permanently deleted.`}
        confirmLabel="Remove User"
        destructive
        loading={saving}
      />

      <ConfirmDialog
        open={bulkDeleteConfirmOpen}
        onClose={() => setBulkDeleteConfirmOpen(false)}
        onConfirm={handleBulkDeleteUsers}
        title="Delete Selected Users"
        message={`Remove ${selectedUserIds.length} selected user(s)? Accounts with linked student, examination, or financial history preserve academic records cleanly.`}
        confirmLabel={`Remove ${selectedUserIds.length} User(s)`}
        destructive
        loading={saving}
      />

      {/* Remove Roles Modal */}
      <Modal
        open={removeRoleModalOpen}
        onClose={() => setRemoveRoleModalOpen(false)}
        title={`Remove Role(s) — ${removeRolesTargetIds.length} User(s)`}
        maxWidth="sm"
      >
        <form onSubmit={handleConfirmRemoveRoles} className="space-y-4">
          <p className="text-xs text-slate-600">
            Select a specific role to revoke or remove all assigned roles. Users with zero remaining roles are automatically blocked from signing in until reassigned.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role to Remove</label>
            <select
              value={removeRoleChoice}
              onChange={(e) => setRemoveRoleChoice(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="all">Remove All Assigned Roles</option>
              {roles.map((r) => (
                <option key={r.id} value={r.name}>
                  Remove only: {r.display_name} ({r.name})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Audit Reason (Optional)</label>
            <input
              type="text"
              value={removeRoleReason}
              onChange={(e) => setRemoveRoleReason(e.target.value)}
              placeholder="e.g. Role revoked by governance admin"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setRemoveRoleModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={bulkRoleSaving}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md disabled:opacity-60"
            >
              {bulkRoleSaving ? 'Removing...' : 'Confirm Role Removal'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Bulk Assign Institution Admin Role Modal */}
      <Modal
        open={assignAdminConfirmOrgs.length > 0}
        onClose={() => setAssignAdminConfirmOrgs([])}
        title={`Confirm Institution Admin Role Assignment (${assignAdminConfirmOrgs.length})`}
        maxWidth="lg"
      >
        <form onSubmit={handleConfirmAssignInstAdmins} className="space-y-4">
          <p className="text-xs text-slate-600">
            The <strong>Institution Admin (org_admin)</strong> role will be assigned additively to matched users strictly within each selected institution. Existing user roles and Super Admin platform boundaries remain unchanged.
          </p>
          <div className="border border-slate-200 rounded-md max-h-60 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2">Institution</th>
                  <th className="px-3 py-2">Designated Email</th>
                  <th className="px-3 py-2">Matched User</th>
                  <th className="px-3 py-2">Current Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignAdminConfirmOrgs.map((org) => (
                  <tr key={org.organization_id}>
                    <td className="px-3 py-2 font-medium text-slate-900">{org.organization_name}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      {org.designated_admin_email || 'Not configured'}
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {org.matched_user_name ? (
                        <span>
                          {org.matched_user_name}{' '}
                          <span className="text-[11px] text-slate-500">
                            ({org.current_role_displays.join(', ') || 'Unassigned'})
                          </span>
                        </span>
                      ) : (
                        <span className="text-red-600">No match in institution</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px]">{org.assignment_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Audit Note (Optional)</label>
            <input
              type="text"
              value={assignAdminReason}
              onChange={(e) => setAssignAdminReason(e.target.value)}
              placeholder="e.g. Initial institution admin onboarding"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAssignAdminConfirmOrgs([])}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={assignAdminSaving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
            >
              {assignAdminSaving ? 'Assigning...' : 'Confirm & Assign Institution Admin'}
            </button>
          </div>
        </form>
      </Modal>
      <BulkImportModal
        open={orgBulkOpen}
        onClose={() => setOrgBulkOpen(false)}
        title="Bulk Import Educational Institutions"
        description="Register multiple schools, colleges, or madrasas in one CSV upload, with optional primary owner credentials."
        endpoint="/api/super-admin/bulk/import-organizations"
        templateFilename="institutions-import-template.csv"
        templateHeaders={[
          'name',
          'code',
          'email',
          'phone',
          'address',
          'institution_type',
          'website',
          'status',
          'plan_name',
          'owner_name',
          'owner_email',
          'owner_password',
        ]}
        sampleRow={[
          'Greenfield Model School',
          'GFMS',
          'info@greenfield.edu.bd',
          '+8801711000111',
          'Mirpur, Dhaka',
          'school',
          'https://greenfield.edu.bd',
          'active',
          'Trial',
          'Rahim Uddin',
          'owner@greenfield.edu.bd',
          'Pass12345',
        ]}
        onSuccess={loadAll}
      />

      <PrintReportModal
        isOpen={printPlatformLogsOpen}
        onClose={() => setPrintPlatformLogsOpen(false)}
        title={logMode === 'audit' ? 'Platform Audit Log Report' : 'Platform Activity Log Report'}
        subtitle={`Module: ${auditModuleFilter === 'all' ? 'All Modules' : auditModuleFilter} · Action: ${auditActionFilter === 'all' ? 'All Actions' : auditActionFilter}`}
        institutionName="EduManage SaaS Control Plane"
        dateRangeLabel={logMode === 'audit' ? auditDateRangeLabel : 'All Platform Events'}
        generatedBy={currentUser?.fullName}
        columns={
          logMode === 'audit'
            ? [
                { key: 'id', label: 'Activity ID', mono: true },
                { key: 'timestamp', label: 'Date & Time', mono: true },
                { key: 'org', label: 'Institution' },
                { key: 'actor', label: 'Actor & IP' },
                { key: 'moduleAction', label: 'Module · Action' },
                { key: 'change', label: 'Previous → New' },
              ]
            : [
                { key: 'id', label: 'ID', mono: true },
                { key: 'timestamp', label: 'Timestamp', mono: true },
                { key: 'actor', label: 'Actor' },
                { key: 'action', label: 'Action' },
                { key: 'details', label: 'Details' },
              ]
        }
        rows={
          logMode === 'audit'
            ? platformAuditLogs.map((r) => ({
                id: `AUD-${r.id}`,
                timestamp: r.created_at.slice(0, 19).replace('T', ' '),
                org: r.organization_name || 'Platform Global',
                actor: `${r.actor_name} (${r.actor_role.replace(/_/g, ' ')})${r.ip_address ? ` · ${r.ip_address}` : ''}`,
                moduleAction: `${r.module} · ${r.action_type} (${r.entity_type} #${r.entity_id})`,
                change: `${r.field_name || '—'}: ${r.previous_value || '—'} → ${r.new_value || '—'}`,
              }))
            : platformLogs.map((r) => ({
                id: `ACT-${r.id}`,
                timestamp: r.created_at.slice(0, 19).replace('T', ' '),
                actor: `${r.actor_name} (${r.actor_role.replace(/_/g, ' ')})`,
                action: r.action,
                details: r.details || '—',
              }))
        }
        footerNote="EduManage SaaS — Multi-Tenant Governance Report"
      />

      <Modal
        open={Boolean(generatedCredentials)}
        onClose={() => setGeneratedCredentials(null)}
        title="Generated Account Login Credentials"
        maxWidth="md"
      >
        {generatedCredentials && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600">
              Unique User ID and Password generated for <strong>{generatedCredentials.fullName}</strong>. Copy and share these details securely.
            </p>
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-4">
              <div>
                <span className="text-[11px] text-slate-500 block">Institution</span>
                <span className="font-semibold text-slate-900">{generatedCredentials.organizationName || 'Assigned'}</span>
              </div>
              <div>
                <span className="text-[11px] text-slate-500 block">Role</span>
                <span className="font-semibold text-slate-900 capitalize">
                  {(generatedCredentials.role || '').replace(/_/g, ' ')}
                </span>
              </div>
              <div className="col-span-2 pt-2 border-t border-slate-200">
                <span className="text-[11px] text-slate-500 block">Login User ID</span>
                <span className="text-base font-mono font-bold text-blue-700">{generatedCredentials.loginUserId}</span>
              </div>
              <div className="col-span-2">
                <span className="text-[11px] text-slate-500 block">Generated Password</span>
                <span className="text-base font-mono font-bold text-slate-900">{generatedCredentials.temporaryPassword}</span>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  const text = [
                    `${generatedCredentials.organizationName || 'EduManage'} — Login Credentials`,
                    `Name: ${generatedCredentials.fullName}`,
                    `Role: ${(generatedCredentials.role || '').replace(/_/g, ' ')}`,
                    `User ID: ${generatedCredentials.loginUserId}`,
                    `Password: ${generatedCredentials.temporaryPassword}`,
                  ].join('\n');
                  try {
                    await navigator.clipboard.writeText(text);
                    setCopiedCreds(true);
                    addToast('success', 'Credentials copied to clipboard');
                  } catch {
                    addToast('error', 'Clipboard unavailable');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                {copiedCreds ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCreds ? 'Copied' : 'Copy Credentials'}</span>
              </button>
              <button
                type="button"
                onClick={() => setGeneratedCredentials(null)}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
}
