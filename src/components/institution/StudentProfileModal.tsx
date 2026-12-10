'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FileText,
  History,
  KeyRound,
  MapPin,
  Pencil,
  Printer,
  RefreshCw,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { downloadStudentProfilePdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type { PlatformUserRecord, StudentDocumentItem } from '../../types/index';

export interface StudentProfileData {
  organization?: {
    id?: number;
    name?: string;
    code?: string;
    email?: string;
    phone?: string;
    address?: string;
    logo_url?: string;
    currency?: string;
  } | null;
  student: PlatformUserRecord | Record<string, unknown>;
  guardians?: Array<Record<string, unknown>>;
  enrollments?: Array<Record<string, unknown>>;
  promotions?: Array<Record<string, unknown>>;
  results?: Array<Record<string, unknown>>;
  assignments?: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
  dues?: Array<Record<string, unknown>>;
  subjects?: Array<Record<string, unknown>>;
  classSubjects?: Array<Record<string, unknown>>;
  auditHistory?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
}

interface StudentProfileModalProps {
  profile: StudentProfileData | null;
  onClose: () => void;
  institutionName?: string;
  institutionCode?: string;
  institutionLogoUrl?: string;
  institutionAddress?: string;
  institutionPhone?: string;
  canViewAudit?: boolean;
  canManagePassword?: boolean;
  onStudentPasswordUpdated?: (newPassword: string) => void;
  onEditStudent?: (student: PlatformUserRecord) => void;
}

function generateReadableStudentPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const randomByte = (max: number) => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const chars = [
    upper[randomByte(upper.length)],
    lower[randomByte(lower.length)],
    digits[randomByte(digits.length)],
  ];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[randomByte(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomByte(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

type ProfileTab = 'full' | 'academic' | 'family' | 'fees' | 'audit';

function formatField(val: unknown, fallback = '—'): string {
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  return s || fallback;
}

function isSafeImageSrc(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed) ||
    trimmed.startsWith('/')
  );
}

function isSafeDocumentUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed) ||
    /^data:application\/pdf;base64,/i.test(trimmed)
  );
}

function parseDocumentsList(raw: unknown): StudentDocumentItem[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const StudentProfileModal: React.FC<StudentProfileModalProps> = ({
  profile,
  onClose,
  institutionName,
  institutionCode,
  institutionLogoUrl,
  institutionAddress,
  institutionPhone,
  canViewAudit = false,
  canManagePassword = false,
  onStudentPasswordUpdated,
  onEditStudent,
}) => {
  const { addToast } = useAuth();
  const [activeTab, setActiveTab] = useState<ProfileTab>('full');
  const [downloading, setDownloading] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [showPortalPassword, setShowPortalPassword] = useState(true);
  const [editingPassword, setEditingPassword] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'loginId' | 'password' | null>(null);

  useEffect(() => {
    setActiveTab('full');
    setLogoFailed(false);
    setPhotoFailed(false);
    setShowPortalPassword(true);
    setEditingPassword(false);
    setPasswordDraft('');
    setCopiedKey(null);
  }, [profile]);

  const student = (profile?.student || {}) as Record<string, unknown>;
  const org = profile?.organization || null;

  const resolvedOrgName = String(org?.name || institutionName || 'Educational Institution');
  const resolvedOrgCode = org?.code ? String(org.code) : institutionCode;
  const resolvedOrgLogo = org?.logo_url ? String(org.logo_url) : institutionLogoUrl;
  const resolvedOrgAddress = org?.address ? String(org.address) : institutionAddress;
  const resolvedOrgPhone = org?.phone ? String(org.phone) : institutionPhone;
  const resolvedOrgEmail = org?.email ? String(org.email) : undefined;
  const resolvedCurrency = org?.currency ? String(org.currency) : 'BDT';

  const guardians = profile?.guardians || [];
  const enrollments = profile?.enrollments || [];
  const promotions = profile?.promotions || [];
  const results = profile?.results || [];
  const assignments = profile?.assignments || [];
  const dues = profile?.dues || [];
  const payments = profile?.payments || [];
  const auditItems = profile?.auditHistory || profile?.auditLogs || [];

  const documents = useMemo(() => parseDocumentsList(student.documents_json), [student.documents_json]);

  if (!profile) return null;

  const fullName = formatField(student.full_name, 'Student');
  const instInitials = resolvedOrgName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();
  const studentInitials = fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const totalDueAmount = dues.reduce((acc, d) => acc + Number(d.amount || 0), 0);
  const totalPaidFromDues = dues.reduce((acc, d) => acc + Number(d.paid_amount || 0), 0);
  const totalOutstanding = Math.max(0, totalDueAmount - totalPaidFromDues);

  const printRootRef = useRef<HTMLDivElement>(null);

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadStudentProfilePdf({
        organization: {
          name: resolvedOrgName,
          code: resolvedOrgCode,
          email: resolvedOrgEmail,
          phone: resolvedOrgPhone,
          address: resolvedOrgAddress,
          logo_url: logoFailed ? undefined : resolvedOrgLogo,
          currency: resolvedCurrency,
        },
        student,
        guardians,
        enrollments,
        results,
        dues,
        payments,
      });
    } finally {
      setDownloading(false);
    }
  };

  const tabs: Array<{ id: ProfileTab; label: string }> = [
    { id: 'full', label: 'Full Details' },
    { id: 'academic', label: `Academic & Results (${enrollments.length + results.length})` },
    { id: 'family', label: `Family & Guardians (${guardians.length})` },
    { id: 'fees', label: `Fees & Payments (${dues.length + payments.length})` },
    ...(canViewAudit ? [{ id: 'audit' as const, label: `Audit Trail (${auditItems.length})` }] : []),
  ];

  const DetailField = ({
    label,
    value,
    mono = false,
    colSpan = 1,
  }: {
    label: string;
    value: unknown;
    mono?: boolean;
    colSpan?: 1 | 2 | 3;
  }) => (
    <div className={colSpan === 2 ? 'sm:col-span-2' : colSpan === 3 ? 'sm:col-span-3' : undefined}>
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p
        className={`text-xs font-medium text-slate-900 mt-0.5 break-words ${
          mono ? 'font-mono tabular-nums' : ''
        }`}
      >
        {formatField(value)}
      </p>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={printRootRef}
        id="print-report-root"
        className="bg-white w-full max-w-5xl rounded-lg border border-slate-200 max-h-[92vh] overflow-y-auto shadow-xl print:shadow-none print:max-h-none print:overflow-visible print:border-0 print:w-full"
      >
        {/* Top Action & Navigation Bar (hidden on print) */}
        <div className="no-print sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-3 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Student Profile: {fullName}
              </h2>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                ID: {formatField(student.student_code)} · Login ID: {formatField(student.login_user_id)} · Admission No:{' '}
                {formatField(student.admission_number)} · Roll: {formatField(student.roll_number)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onEditStudent && (
                <button
                  type="button"
                  onClick={() => onEditStudent(student as unknown as PlatformUserRecord)}
                  className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit Student
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloading}
                className="px-3.5 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {downloading ? 'Generating PDF...' : 'Download PDF'}
              </button>
              <button
                type="button"
                onClick={() =>
                  printReportContent({
                    targetElement: printRootRef.current,
                    onFallbackPdf: handleDownloadPdf,
                  })
                }
                className="px-3.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                aria-label="Close student profile"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-md">
            {tabs.map((tabItem) => (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setActiveTab(tabItem.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                  activeTab === tabItem.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="p-5 sm:p-7 space-y-5 text-slate-900">
          {/* Official Institution Header (Always visible on Full Details & Print) */}
          <div className={activeTab === 'full' ? 'block' : 'hidden print:block'}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-slate-900 pb-4">
              <div className="flex items-center gap-3.5">
                {resolvedOrgLogo && !logoFailed && isSafeImageSrc(resolvedOrgLogo) ? (
                  <img
                    src={resolvedOrgLogo}
                    alt={resolvedOrgName}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="w-12 h-12 rounded-md object-contain border border-slate-200 bg-white p-1 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-md bg-slate-900 text-white font-bold text-sm flex items-center justify-center shrink-0">
                    {instInitials || 'ED'}
                  </div>
                )}
                <div>
                  <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                    {resolvedOrgName}
                    {resolvedOrgCode ? (
                      <span className="ml-2 font-mono text-xs font-medium text-slate-500">
                        ({resolvedOrgCode})
                      </span>
                    ) : null}
                  </h1>
                  {(resolvedOrgAddress || resolvedOrgPhone || resolvedOrgEmail) && (
                    <p className="text-xs text-slate-500 mt-0.5">
                      {[resolvedOrgAddress, resolvedOrgPhone, resolvedOrgEmail].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              </div>
              <div className="sm:text-right">
                <p className="text-sm sm:text-base font-bold uppercase tracking-wide text-slate-900">
                  Official Student Profile
                </p>
                <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                  Generated: {new Date().toLocaleDateString()}
                </p>
              </div>
            </div>
          </div>

          {/* Student Identity Summary Banner (Always visible across tabs & print) */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center gap-4">
            {isSafeImageSrc(student.photo_url) && !photoFailed ? (
              <img
                src={student.photo_url}
                alt={fullName}
                referrerPolicy="no-referrer"
                onError={() => setPhotoFailed(true)}
                className="w-20 h-20 rounded-lg object-cover border border-slate-300 bg-white shrink-0"
              />
            ) : (
              <div className="w-20 h-20 rounded-lg bg-slate-900 text-white text-xl font-bold flex items-center justify-center shrink-0">
                {studentInitials || 'ST'}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">{fullName}</h3>
                  {Boolean(
                    student.full_name_en &&
                      String(student.full_name_en).trim() &&
                      String(student.full_name_en) !== String(student.full_name)
                  ) && <p className="text-xs text-slate-600">{String(student.full_name_en)}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusText status={String(student.academic_status || student.status || 'active')} />
                  <StatusText status={String(student.admission_status || 'approved')} />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3 pt-3 border-t border-slate-200 text-xs">
                <div>
                  <span className="text-[11px] text-slate-500 block">Student ID</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatField(student.student_code)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Login User ID</span>
                  <span className="font-mono font-semibold text-blue-700">
                    {formatField(student.login_user_id)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Admission No</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatField(student.admission_number)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Class &amp; Section</span>
                  <span className="font-semibold text-slate-900">
                    {formatField(student.class_name, 'Unassigned')}
                    {student.section_name ? ` (${String(student.section_name)})` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Session &amp; Roll</span>
                  <span className="font-semibold text-slate-900 font-mono tabular-nums">
                    {formatField(student.session_name, 'Current')} · Roll {formatField(student.roll_number)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* FULL DOSSIER VIEW (Active on 'full' tab AND always rendered during printing) */}
          <div className={activeTab === 'full' ? 'space-y-5' : 'hidden print:block space-y-5'}>
            {/* 1. Personal Information */}
            <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
              <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                <User className="w-3.5 h-3.5 text-slate-700" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  1. Personal Information
                </h4>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
                <DetailField label="Full Name" value={student.full_name} />
                <DetailField label="Name (English)" value={student.full_name_en || student.full_name} />
                <DetailField label="Date of Birth" value={student.date_of_birth} mono />
                <DetailField label="Gender" value={student.gender} />
                <DetailField label="Blood Group" value={student.blood_group} />
                <DetailField label="Religion" value={student.religion} />
                <DetailField label="Nationality" value={student.nationality} />
                <DetailField label="Birth Registration Number" value={student.birth_reg_no} mono />
                <DetailField label="Student Mobile" value={student.mobile || student.guardian_phone} mono />
                <DetailField label="Email Address (Optional)" value={student.email} />
                <DetailField label="Previous Institution" value={student.previous_institution} />
                <DetailField
                  label="Account Created"
                  value={typeof student.created_at === 'string' ? student.created_at.slice(0, 10) : student.created_at}
                  mono
                />
                <div className="sm:col-span-3 pt-3 mt-1 border-t border-slate-200">
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        <KeyRound className="w-3.5 h-3.5 text-blue-700" />
                        <span>Student Portal Login Credentials</span>
                      </span>
                      {canManagePassword && !editingPassword && (
                        <button
                          type="button"
                          onClick={() => {
                            setPasswordDraft(
                              typeof student.portal_password === 'string' ? student.portal_password : ''
                            );
                            setEditingPassword(true);
                          }}
                          className="no-print inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 bg-white hover:bg-blue-50 text-blue-700 text-[11px] font-medium cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Set / Edit Password</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <p className="text-[11px] font-medium text-slate-500">Login User ID (Permanent)</p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-xs font-mono font-bold text-blue-800 tabular-nums">
                            {formatField(student.login_user_id)}
                          </span>
                          {Boolean(student.login_user_id) && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(String(student.login_user_id));
                                  setCopiedKey('loginId');
                                  setTimeout(() => setCopiedKey(null), 1500);
                                } catch {
                                  addToast('error', 'Clipboard unavailable');
                                }
                              }}
                              className="no-print p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                              title="Copy Login User ID"
                              aria-label="Copy Login User ID"
                            >
                              {copiedKey === 'loginId' ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-slate-500">
                          {Number(student.password_changed_by_student) === 1
                            ? 'Initial / Recorded Password'
                            : 'Portal Password'}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          {student.portal_password ? (
                            <>
                              <span className="no-print text-xs font-mono font-bold text-slate-900 tabular-nums">
                                {showPortalPassword ? String(student.portal_password) : '••••••••••'}
                              </span>
                              <span className="hidden print:inline text-xs font-mono font-bold text-slate-900 tabular-nums">
                                {String(student.portal_password)}
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowPortalPassword((prev) => !prev)}
                                className="no-print p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                title={showPortalPassword ? 'Hide password' : 'Show password'}
                                aria-label={showPortalPassword ? 'Hide password' : 'Show password'}
                              >
                                {showPortalPassword ? (
                                  <EyeOff className="w-3 h-3" />
                                ) : (
                                  <Eye className="w-3 h-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(String(student.portal_password));
                                    setCopiedKey('password');
                                    setTimeout(() => setCopiedKey(null), 1500);
                                  } catch {
                                    addToast('error', 'Clipboard unavailable');
                                  }
                                }}
                                className="no-print p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                title="Copy password"
                                aria-label="Copy password"
                              >
                                {copiedKey === 'password' ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-500">
                              {Number(student.password_changed_by_student) === 1
                                ? 'Changed by student (use Set / Edit Password to reset)'
                                : canManagePassword
                                  ? 'Not recorded (use Set / Edit Password to assign)'
                                  : 'Restricted'}
                            </span>
                          )}
                        </div>
                        {Number(student.password_changed_by_student) === 1 && (
                          <p className="text-[11px] text-amber-700 mt-1">
                            Student changed their password after initial login. Set a new password here if forgotten.
                          </p>
                        )}
                      </div>
                    </div>

                    {canManagePassword && editingPassword && (
                      <div className="no-print pt-2.5 border-t border-slate-200 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-[11px] font-semibold text-slate-700">
                            New Student Login Password (Min 8 characters)
                          </label>
                          <button
                            type="button"
                            onClick={() => setPasswordDraft(generateReadableStudentPassword(10))}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Auto Generate</span>
                          </button>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={passwordDraft}
                            onChange={(e) => setPasswordDraft(e.target.value)}
                            placeholder="Enter new 8+ character password"
                            minLength={8}
                            className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900"
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={savingPassword}
                              onClick={async () => {
                                const trimmed = passwordDraft.trim();
                                if (trimmed.length < 8) {
                                  addToast('error', 'Password Too Short', 'Password must be at least 8 characters.');
                                  return;
                                }
                                const targetUserId = Number(student.user_id || student.id);
                                if (!targetUserId) return;
                                setSavingPassword(true);
                                try {
                                  await apiFetch(`/api/org/users/${targetUserId}/reset-password`, {
                                    method: 'POST',
                                    body: JSON.stringify({ newPassword: trimmed }),
                                  });
                                  addToast('success', 'Student Password Updated', 'The student can now sign in with this password.');
                                  setEditingPassword(false);
                                  setShowPortalPassword(true);
                                  onStudentPasswordUpdated?.(trimmed);
                                } catch (err: unknown) {
                                  addToast('error', 'Password Update Failed', err instanceof ApiError ? err.message : undefined);
                                } finally {
                                  setSavingPassword(false);
                                }
                              }}
                              className="px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
                            >
                              {savingPassword ? 'Saving...' : 'Save Password'}
                            </button>
                            <button
                              type="button"
                              disabled={savingPassword}
                              onClick={() => {
                                setEditingPassword(false);
                                setPasswordDraft('');
                              }}
                              className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Academic Information */}
            <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
              <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                <BookOpen className="w-3.5 h-3.5 text-slate-700" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  2. Academic &amp; Enrollment Information
                </h4>
              </div>
              <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
                <DetailField label="Academic Year / Session" value={student.session_name || 'Current Session'} />
                <DetailField label="Class" value={student.class_name || 'Unassigned'} />
                <DetailField label="Section" value={student.section_name} />
                <DetailField label="Group" value={student.group_name} />
                <DetailField label="Shift" value={student.shift_name} />
                <DetailField label="Roll Number" value={student.roll_number} mono />
                <DetailField label="Admission Date" value={student.admission_date || student.enrollment_date} mono />
                <DetailField label="Enrollment Date" value={student.enrollment_date} mono />
                <DetailField
                  label="Academic / Admission Status"
                  value={`${formatField(student.academic_status || student.status, 'active')} / ${formatField(
                    student.admission_status,
                    'approved'
                  )}`}
                />
              </div>
            </section>

            {/* 3. Guardian & Family Information */}
            <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
              <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                <Users className="w-3.5 h-3.5 text-slate-700" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  3. Guardian &amp; Family Information
                </h4>
              </div>
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
                  <DetailField label="Father's Name" value={student.father_name} />
                  <DetailField label="Father's Mobile" value={student.father_mobile} mono />
                  <DetailField label="Mother's Name" value={student.mother_name} />
                  <DetailField label="Mother's Mobile" value={student.mother_mobile} mono />
                  <DetailField label="Primary Guardian Name" value={student.guardian_name} />
                  <DetailField label="Relationship" value={student.guardian_relation} />
                  <DetailField label="Guardian Mobile" value={student.guardian_phone} mono />
                  <DetailField label="Guardian Email" value={student.guardian_email} />
                  <DetailField label="Emergency Contact" value={student.emergency_contact} mono />
                  <DetailField label="Guardian Address" value={student.guardian_address} colSpan={3} />
                </div>

                {guardians.length > 0 && (
                  <div className="pt-3 border-t border-slate-200">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-2">
                      Linked Guardian Portal Accounts ({guardians.length})
                    </p>
                    <div className="grid sm:grid-cols-2 gap-2">
                      {guardians.map((g, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {formatField(g.full_name)} ({formatField(g.relationship, 'Guardian')})
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              {[g.email, g.mobile].filter(Boolean).join(' · ') || '—'}
                            </p>
                          </div>
                          <StatusText status={String(g.status || 'active')} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* 4. Address & Additional Information */}
            <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
              <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                <MapPin className="w-3.5 h-3.5 text-slate-700" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  4. Address, Notes &amp; Attached Documents
                </h4>
              </div>
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3">
                  <DetailField label="Present Address" value={student.present_address} colSpan={2} />
                  <DetailField label="Permanent Address" value={student.permanent_address} />
                  <DetailField label="District" value={student.district} />
                  <DetailField label="Upazila" value={student.upazila} />
                  <DetailField label="Village / Area" value={student.village_area} />
                  <DetailField label="Student Notes" value={student.notes} colSpan={2} />
                  <DetailField label="Remarks" value={student.remarks} />
                </div>

                <div className="pt-3 border-t border-slate-200">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 mb-2">
                    Admission Documents ({documents.length})
                  </p>
                  {documents.length === 0 ? (
                    <p className="text-xs text-slate-500">No admission documents uploaded.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {documents.map((docItem, idx) => (
                        <div
                          key={docItem.id || idx}
                          className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded text-xs"
                        >
                          <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                          <span className="font-medium text-slate-800">{docItem.name}</span>
                          {docItem.uploadDate && (
                            <span className="text-[11px] text-slate-400 font-mono">{docItem.uploadDate}</span>
                          )}
                          {isSafeDocumentUrl(docItem.url) && (
                            <a
                              href={docItem.url}
                              download={docItem.name || 'document'}
                              rel="noopener noreferrer"
                              className="no-print text-[11px] font-medium text-blue-700 hover:underline inline-flex items-center gap-1 ml-1"
                            >
                              <Download className="w-3 h-3" />
                              Save
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* 5. Enrollment History & Examination Results */}
            {(enrollments.length > 0 || promotions.length > 0 || results.length > 0) && (
              <div className="grid lg:grid-cols-2 gap-4">
                <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
                  <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                    <Calendar className="w-3.5 h-3.5 text-slate-700" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Enrollment &amp; Promotion History
                    </h4>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {enrollments.length === 0 ? (
                      <p className="p-3 text-slate-500">No session enrollments recorded.</p>
                    ) : (
                      enrollments.map((en, i) => (
                        <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-slate-900">
                              {formatField(en.session_name)} — {formatField(en.class_name)}
                              {en.section_name ? ` (${String(en.section_name)})` : ''}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono">
                              Roll: {formatField(en.roll_number)}
                            </p>
                          </div>
                          <StatusText status={String(en.status || 'active')} />
                        </div>
                      ))
                    )}
                    {promotions.map((pr, i) => (
                      <div key={`p-${i}`} className="px-4 py-2 bg-slate-50/70 flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-700">
                          Promoted ({formatField(pr.session_name)}): {formatField(pr.from_class_name)} {'->'}{' '}
                          {formatField(pr.to_class_name)}
                        </p>
                        <StatusText status={String(pr.decision || pr.batch_status || 'promoted')} />
                      </div>
                    ))}
                  </div>
                </section>

                <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
                  <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex items-center gap-2">
                    <Award className="w-3.5 h-3.5 text-slate-700" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Examination Results
                    </h4>
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {results.length === 0 ? (
                      <p className="p-3 text-slate-500">No examination results recorded yet.</p>
                    ) : (
                      results.map((r, i) => (
                        <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <p className="font-medium text-slate-900">
                              {formatField(r.examination_name)} ({formatField(r.session_name)})
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {formatField(r.total_obtained)}/{formatField(r.total_full)} ({formatField(r.percentage)}%) · GPA{' '}
                              {formatField(r.gpa)} ({formatField(r.grade)})
                            </p>
                          </div>
                          <StatusText status={String(r.pass_fail || 'pass')} />
                        </div>
                      ))
                    )}
                  </div>
                </section>
              </div>
            )}

            {/* 6. Fee Dues & Payment Transactions Summary (when present) */}
            {(dues.length > 0 || payments.length > 0) && (
              <section className="border border-slate-200 rounded-lg overflow-hidden break-inside-avoid">
                <div className="bg-slate-100 px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-3.5 h-3.5 text-slate-700" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Fee Dues &amp; Payments Summary
                    </h4>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-700 flex items-center gap-3">
                    <span>
                      Billed: {resolvedCurrency} {totalDueAmount.toLocaleString()}
                    </span>
                    <span>
                      Paid: {resolvedCurrency} {totalPaidFromDues.toLocaleString()}
                    </span>
                    <span className="font-semibold text-slate-900">
                      Outstanding: {resolvedCurrency} {totalOutstanding.toLocaleString()}
                    </span>
                  </div>
                </div>
                <div className="divide-y divide-slate-100 text-xs">
                  {dues.map((d, i) => (
                    <div key={`due-${i}`} className="px-4 py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatField(d.fee_name)} ({formatField(d.billing_period)})
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          Amount: {resolvedCurrency} {Number(d.amount || 0).toLocaleString()} · Paid: {resolvedCurrency}{' '}
                          {Number(d.paid_amount || 0).toLocaleString()}
                        </p>
                      </div>
                      <StatusText status={String(d.status || 'pending')} />
                    </div>
                  ))}
                  {payments.map((p, i) => (
                    <div key={`pay-${i}`} className="px-4 py-2 bg-slate-50/50 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900 font-mono">
                          Invoice {formatField(p.invoice_number || p.internal_txn_id)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatField(p.payment_method).replace(/_/g, ' ').toUpperCase()} ·{' '}
                          {typeof p.created_at === 'string' ? p.created_at.slice(0, 10) : formatField(p.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {resolvedCurrency} {Number(p.total_amount || 0).toLocaleString()}
                        </span>
                        <StatusText status={String(p.status || 'paid')} />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Official Footer inside Print Sheet */}
            <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>{resolvedOrgName} — Official Student Profile Record</span>
              <span className="font-mono">Student ID: {formatField(student.student_code)}</span>
            </div>
          </div>

          {/* FOCUSED TAB PANELS (Screen-only when user switches away from Full Details) */}
          {activeTab === 'academic' && (
            <div className="print:hidden space-y-4">
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700">
                  Session Enrollments ({enrollments.length})
                </div>
                {enrollments.length === 0 ? (
                  <p className="p-4 text-slate-500">No session enrollment history recorded yet.</p>
                ) : (
                  enrollments.map((en, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-900">
                          Session {formatField(en.session_name)} — {formatField(en.class_name)}
                          {en.section_name ? ` (${String(en.section_name)})` : ''}
                        </p>
                        <p className="text-slate-500 font-mono">Roll: {formatField(en.roll_number)}</p>
                      </div>
                      <StatusText status={String(en.status || 'active')} />
                    </div>
                  ))
                )}
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700">
                  Examination Results ({results.length})
                </div>
                {results.length === 0 ? (
                  <p className="p-4 text-slate-500">No examination results generated yet.</p>
                ) : (
                  results.map((r, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatField(r.examination_name)} ({formatField(r.session_name)})
                        </p>
                        <p className="text-slate-500 tabular-nums font-mono">
                          Score: {formatField(r.total_obtained)}/{formatField(r.total_full)} ({formatField(r.percentage)}%) · GPA{' '}
                          {formatField(r.gpa)} ({formatField(r.grade)})
                        </p>
                      </div>
                      <StatusText status={String(r.pass_fail || 'pass')} />
                    </div>
                  ))
                )}
              </div>

              {assignments.length > 0 && (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                  <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700">
                    Assignments ({assignments.length})
                  </div>
                  {assignments.map((a, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatField(a.title)} · {formatField(a.subject_name)}
                        </p>
                        <p className="text-slate-500">
                          Deadline: {formatField(a.deadline)} · Marks: {formatField(a.obtained_marks)}/{formatField(a.total_marks)}
                        </p>
                      </div>
                      <StatusText status={String(a.submission_status || 'pending')} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'family' && (
            <div className="print:hidden space-y-4 text-xs">
              <div className="grid sm:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <DetailField label="Father's Name" value={student.father_name} />
                <DetailField label="Father's Mobile" value={student.father_mobile} mono />
                <DetailField label="Mother's Name" value={student.mother_name} />
                <DetailField label="Mother's Mobile" value={student.mother_mobile} mono />
                <DetailField
                  label={`Primary Guardian (${formatField(student.guardian_relation, 'Parent')})`}
                  value={student.guardian_name}
                />
                <DetailField label="Guardian Mobile" value={student.guardian_phone} mono />
                <DetailField label="Guardian Email" value={student.guardian_email} />
                <DetailField label="Emergency Contact" value={student.emergency_contact} mono />
                <DetailField label="Guardian Address" value={student.guardian_address} colSpan={2} />
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-slate-600" />
                  Linked Guardian Accounts ({guardians.length})
                </div>
                {guardians.length === 0 ? (
                  <p className="p-4 text-slate-500">No guardian portal accounts linked to this student yet.</p>
                ) : (
                  guardians.map((g, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatField(g.full_name)} ({formatField(g.relationship, 'Guardian')})
                        </p>
                        <p className="text-slate-500 font-mono">
                          {[g.email, g.mobile].filter(Boolean).join(' · ') || '—'}
                        </p>
                      </div>
                      <StatusText status={String(g.status || 'active')} />
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'fees' && (
            <div className="print:hidden space-y-4 text-xs">
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">Total Billed</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {resolvedCurrency} {totalDueAmount.toLocaleString()}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">Total Paid</p>
                  <p className="text-base font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                    {resolvedCurrency} {totalPaidFromDues.toLocaleString()}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <p className="text-slate-500">Outstanding Due</p>
                  <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {resolvedCurrency} {totalOutstanding.toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700">
                  Fee Dues ({dues.length})
                </div>
                {dues.length === 0 ? (
                  <p className="p-4 text-slate-500">No fee dues recorded.</p>
                ) : (
                  dues.map((d, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-900">
                          {formatField(d.fee_name)} ({formatField(d.billing_period)})
                        </p>
                        <p className="text-slate-500 font-mono tabular-nums">
                          Amount: {resolvedCurrency} {Number(d.amount || 0).toLocaleString()} · Paid: {resolvedCurrency}{' '}
                          {Number(d.paid_amount || 0).toLocaleString()}
                        </p>
                      </div>
                      <StatusText status={String(d.status || 'pending')} />
                    </div>
                  ))
                )}
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700">
                  Payment Transactions ({payments.length})
                </div>
                {payments.length === 0 ? (
                  <p className="p-4 text-slate-500">No payment transactions recorded.</p>
                ) : (
                  payments.map((p, i) => (
                    <div key={i} className="px-4 py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-medium text-slate-900 font-mono">
                          {formatField(p.invoice_number || p.internal_txn_id)}
                        </p>
                        <p className="text-slate-500">
                          {formatField(p.payment_method).replace(/_/g, ' ').toUpperCase()} ·{' '}
                          {typeof p.created_at === 'string' ? p.created_at.slice(0, 19).replace('T', ' ') : formatField(p.created_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {resolvedCurrency} {Number(p.total_amount || 0).toLocaleString()}
                        </span>
                        <StatusText status={String(p.status || 'paid')} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'audit' && canViewAudit && (
            <div className="print:hidden border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
              <div className="bg-slate-50 px-4 py-2 font-semibold text-slate-700 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-600" />
                Audit Trail ({auditItems.length})
              </div>
              {auditItems.length === 0 ? (
                <p className="p-4 text-slate-500">No audit history for this student.</p>
              ) : (
                auditItems.map((l, i) => (
                  <div key={i} className="px-4 py-2.5">
                    <p className="font-medium text-slate-900">
                      {formatField(l.action_type)} · {formatField(l.field_name)} ({formatField(l.actor_name)})
                    </p>
                    <p className="text-slate-500 mt-0.5 font-mono">
                      {formatField(l.previous_value)} {'->'} {formatField(l.new_value)} · {formatField(l.created_at)}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
