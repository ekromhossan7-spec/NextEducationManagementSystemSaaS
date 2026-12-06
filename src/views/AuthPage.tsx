'use client';

import React, { useState } from 'react';
import { LoginPageRenderer, type AuthMode } from '../components/auth/LoginPageRenderer';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError } from '../lib/api';

export function AuthPage() {
  const { needsSuperAdminSetup, configError, login, setupSuperAdmin, addToast } = useAuth();
  const { loginPageConfig } = useUiConfig();
  const [mode, setMode] = useState<AuthMode>(needsSuperAdminSetup ? 'setup' : 'login');

  // Centralized Login state for all roles
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberSession, setRememberSession] = useState(true);

  // First-run Super Admin setup state
  const [setupFullName, setSetupFullName] = useState('Platform Administrator');
  const [setupEmail, setSetupEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const switchMode = (next: AuthMode) => {
    setErrorMsg('');
    setMode(next);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!loginEmail.trim() || !loginPassword) {
      setErrorMsg('Please enter your email or User ID and password.');
      return;
    }
    setSubmitting(true);
    try {
      const signedIn = await login(loginEmail.trim(), loginPassword, rememberSession);
      addToast('success', 'Signed in', `Welcome back, ${signedIn.fullName}.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupSuperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (setupFullName.trim().length < 2) {
      setErrorMsg('Full name must be at least 2 characters.');
      return;
    }
    if (setupPassword.length < 8) {
      setErrorMsg('Password must be at least 8 characters.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await setupSuperAdmin(setupFullName.trim(), setupEmail.trim(), setupPassword);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to initialize Super Admin.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <LoginPageRenderer
      config={loginPageConfig}
      isPreview={false}
      needsSuperAdminSetup={needsSuperAdminSetup}
      mode={mode}
      onSwitchMode={switchMode}
      loginEmail={loginEmail}
      onLoginEmailChange={setLoginEmail}
      loginPassword={loginPassword}
      onLoginPasswordChange={setLoginPassword}
      rememberSession={rememberSession}
      onRememberSessionChange={setRememberSession}
      onSubmitLogin={handleLogin}
      setupFullName={setupFullName}
      onSetupFullNameChange={setSetupFullName}
      setupEmail={setupEmail}
      onSetupEmailChange={setSetupEmail}
      setupPassword={setupPassword}
      onSetupPasswordChange={setSetupPassword}
      setupConfirmPassword={setupConfirmPassword}
      onSetupConfirmPasswordChange={setSetupConfirmPassword}
      onSubmitSetup={handleSetupSuperAdmin}
      submitting={submitting}
      errorMsg={errorMsg || configError}
    />
  );
}
