'use client';

import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Mail, User } from 'lucide-react';
import { EmployeeServiceBook } from '../components/institution/EmployeeServiceBook';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError, apiFetch } from '../lib/api';
import type { AuthUser } from '../types/index';
import { StatusText } from '../components/ui/StatusText';

export function ProfilePage() {
  const { user, setUserDirect, addToast } = useAuth();
  const { t } = useUiConfig();
  const [roleProfile, setRoleProfile] = useState<Record<string, string | number | null> | null>(null);
  const [loading, setLoading] = useState(true);

  // Edit Name
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [savingName, setSavingName] = useState(false);

  // Email verification update
  const [newEmail, setNewEmail] = useState('');
  const [verificationCodeInput, setVerificationCodeInput] = useState('');
  const [issuedCodeHint, setIssuedCodeHint] = useState<string | null>(null);
  const [requestingEmail, setRequestingEmail] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordManagedByEnv, setPasswordManagedByEnv] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{
          user: AuthUser;
          roleProfile: Record<string, string | number | null> | null;
          passwordManagedByEnv?: boolean;
        }>('/api/profile');
        if (!active) return;
        setUserDirect(res.user);
        setFullName(res.user.fullName);
        setRoleProfile(res.roleProfile);
        setPasswordManagedByEnv(Boolean(res.passwordManagedByEnv));
      } catch (err) {
        addToast('error', 'Failed to load profile', err instanceof ApiError ? err.message : undefined);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [addToast, setUserDirect]);

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      addToast('error', 'Invalid name', 'Full name must be at least 2 characters.');
      return;
    }
    setSavingName(true);
    try {
      const res = await apiFetch<{ user: AuthUser; message: string }>('/api/profile/name', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: fullName.trim() }),
      });
      setUserDirect(res.user);
      addToast('success', 'Profile updated', res.message);
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSavingName(false);
    }
  };

  const handleRequestEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequestingEmail(true);
    try {
      const res = await apiFetch<{ user: AuthUser; verificationCode: string; message: string }>('/api/profile/email-request', {
        method: 'POST',
        body: JSON.stringify({ newEmail: newEmail.trim() }),
      });
      setUserDirect(res.user);
      setIssuedCodeHint(res.verificationCode);
      addToast('info', 'Verification required', res.message);
    } catch (err) {
      addToast('error', 'Request failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setRequestingEmail(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyingEmail(true);
    try {
      const res = await apiFetch<{ user: AuthUser; message: string }>('/api/profile/email-verify', {
        method: 'POST',
        body: JSON.stringify({ code: verificationCodeInput.trim() }),
      });
      setUserDirect(res.user);
      setNewEmail('');
      setVerificationCodeInput('');
      setIssuedCodeHint(null);
      addToast('success', 'Email updated', res.message);
    } catch (err) {
      addToast('error', 'Verification failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setVerifyingEmail(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      addToast('error', 'Invalid password', 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      addToast('error', 'Mismatch', 'New passwords do not match.');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/profile/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      addToast('success', 'Password changed', res.message);
    } catch (err) {
      addToast('error', 'Password update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
        <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          {t('profile.heading', 'Personal Profile & Security')}
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage your identity, verified email address, and account password.
        </p>
      </div>

      {/* Account Overview */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{user?.fullName}</h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>{user?.email || 'No email linked'}</span>
              {user?.loginUserId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">User ID: {user.loginUserId}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="capitalize">{user?.primaryRole.replace('_', ' ')}</span>
              {user?.organizationName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{user.organizationName} ({user.organizationCode})</span>
                </>
              )}
            </div>
          </div>
          <StatusText status={user?.status} />
        </div>

        {roleProfile && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 text-sm">
            {user?.primaryRole === 'teacher' && (
              <>
                <div>
                  <p className="text-xs text-slate-500">Employee Code</p>
                  <p className="font-mono text-slate-900 mt-0.5">{roleProfile.employee_code || '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Department</p>
                  <p className="text-slate-900 mt-0.5">{roleProfile.department || 'General'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Qualification</p>
                  <p className="text-slate-900 mt-0.5">{roleProfile.qualification || '—'}</p>
                </div>
              </>
            )}
            {(user?.primaryRole === 'student' || user?.roles?.includes('student')) && (
              <>
                <div>
                  <p className="text-xs text-slate-500">Student ID / Login User ID</p>
                  <p className="font-mono text-slate-900 mt-0.5">
                    {roleProfile.student_code || '—'}
                    {user?.loginUserId ? ` · User ID: ${user.loginUserId}` : ''}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Enrolled Class</p>
                  <p className="text-slate-900 mt-0.5">
                    {roleProfile.class_name ? `${roleProfile.class_name} (${roleProfile.class_code})` : 'Unassigned'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Enrollment Date</p>
                  <p className="tabular-nums text-slate-900 mt-0.5">{roleProfile.enrollment_date || '—'}</p>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Edit Name */}
      <form onSubmit={handleSaveName} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-slate-500" />
          <h2 className="text-base font-semibold text-slate-900">Display Name</h2>
        </div>
        <div className="grid sm:grid-cols-3 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={savingName}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {savingName ? 'Saving...' : t('profile.saveButton', 'Save Changes')}
          </button>
        </div>
      </form>

      {/* Update Email with Verification */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-slate-500" />
            <h2 className="text-base font-semibold text-slate-900">Email Address</h2>
          </div>
          {user?.emailVerified && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Verified</span>
            </span>
          )}
        </div>

        <form onSubmit={handleRequestEmailChange} className="grid sm:grid-cols-3 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              New Email Address (current: {user?.email || 'Not set'})
            </label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="newemail@institution.edu"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={requestingEmail}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {requestingEmail ? 'Sending...' : 'Request Verification'}
          </button>
        </form>

        {user?.pendingEmail && (
          <form onSubmit={handleVerifyEmail} className="pt-4 border-t border-slate-100 space-y-3">
            <p className="text-xs text-slate-600">
              Pending change to <span className="font-medium text-slate-900">{user.pendingEmail}</span>.
              {issuedCodeHint && (
                <span className="ml-1.5 font-mono text-blue-700">
                  Verification code: {issuedCodeHint}
                </span>
              )}
            </p>
            <div className="grid sm:grid-cols-3 gap-4 items-end">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">6-Digit Verification Code</label>
                <input
                  type="text"
                  required
                  value={verificationCodeInput}
                  onChange={(e) => setVerificationCodeInput(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={verifyingEmail}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {verifyingEmail ? 'Verifying...' : 'Confirm Email'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Change Password */}
      <form onSubmit={handleChangePassword} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-slate-500" />
          <h2 className="text-base font-semibold text-slate-900">Change Password</h2>
        </div>

        {passwordManagedByEnv ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-1">
            <p className="font-medium">Managed by environment secret</p>
            <p className="text-xs text-amber-800">
              Sign-in for this Super Admin account is currently controlled by the{' '}
              <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">SUPER_ADMIN_PASSWORD</code> secret.
              Update <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">SUPER_ADMIN_PASSWORD</code> in{' '}
              <span className="font-medium">Settings → Secrets</span> (or remove it to manage your password here).
            </p>
          </div>
        ) : (
          <>
            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Current Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPassword}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {savingPassword ? 'Updating...' : 'Update Password'}
              </button>
            </div>
          </>
        )}
      </form>

      {['org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others'].includes(
        user?.primaryRole || ''
      ) && (
        <div className="pt-2">
          <EmployeeServiceBook mode="self" />
        </div>
      )}
    </div>
  );
}
