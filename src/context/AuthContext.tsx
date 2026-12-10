'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from '../lib/api';
import type { AuthUser, ToastItem } from '../types/index';

interface AuthContextValue {
  user: AuthUser | null;
  isBooting: boolean;
  needsSuperAdminSetup: boolean;
  configError: string;
  toasts: ToastItem[];
  addToast: (type: ToastItem['type'], title: string, message?: string) => void;
  removeToast: (id: string) => void;
  login: (identifier: string, password: string, remember: boolean) => Promise<AuthUser>;
  setupSuperAdmin: (fullName: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setUserDirect: (user: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isBooting, setIsBooting] = useState(true);
  const [needsSuperAdminSetup, setNeedsSuperAdminSetup] = useState(false);
  const [configError, setConfigError] = useState('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((type: ToastItem['type'], title: string, message?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await apiFetch<{ needsSuperAdminSetup: boolean }>('/api/auth/bootstrap-status');
      setNeedsSuperAdminSetup(status.needsSuperAdminSetup);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser((prev) => {
        if (prev) {
          addToast('error', 'Session expired', 'Please sign in again.');
        }
        return null;
      });
    });
    const handleAppToast = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: ToastItem['type']; title?: string; message?: string }>).detail;
      if (detail?.title) {
        addToast(detail.type || 'info', detail.title, detail.message);
      }
    };
    window.addEventListener('edumanage:toast', handleAppToast);
    return () => {
      setUnauthorizedHandler(null);
      window.removeEventListener('edumanage:toast', handleAppToast);
    };
  }, [addToast]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const bootstrap = await apiFetch<{ needsSuperAdminSetup: boolean; hasSession?: boolean }>(
          '/api/auth/bootstrap-status'
        ).catch((err) => {
          if (active && err instanceof Error && err.message) {
            setConfigError(err.message);
          }
          return { needsSuperAdminSetup: false, hasSession: false };
        });
        if (!active) return;
        setNeedsSuperAdminSetup(Boolean(bootstrap?.needsSuperAdminSetup));

        if (bootstrap?.hasSession === false) {
          setAuthToken(null);
          setUser(null);
        } else {
          try {
            const me = await apiFetch<{ user: AuthUser; token?: string }>('/api/auth/me');
            if (!active) return;
            if (me && me.user) {
              if (me.token) setAuthToken(me.token);
              setUser(me.user);
            } else {
              setAuthToken(null);
              setUser(null);
            }
          } catch {
            if (!active) return;
            setAuthToken(null);
            setUser(null);
          }
        }
      } finally {
        if (active) setIsBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (identifier: string, password: string, remember: boolean): Promise<AuthUser> => {
    const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, email: identifier, password, remember }),
    });
    setAuthToken(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const setupSuperAdmin = useCallback(
    async (fullName: string, email: string, password: string): Promise<AuthUser> => {
      const data = await apiFetch<{ token: string; user: AuthUser; message: string }>('/api/auth/setup-super-admin', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, password }),
      });
      setAuthToken(data.token);
      setUser(data.user);
      setNeedsSuperAdminSetup(false);
      addToast('success', 'Platform initialized', 'Super Admin account created and signed in.');
      return data.user;
    },
    [addToast]
  );


  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear client state regardless
    }
    setAuthToken(null);
    setUser(null);
    await refreshBootstrapStatus();
    addToast('info', 'Signed out', 'Your session has been closed.');
  }, [addToast, refreshBootstrapStatus]);

  const refreshUser = useCallback(async () => {
    const data = await apiFetch<{ user: AuthUser; token?: string }>('/api/auth/me');
    if (data.token) setAuthToken(data.token);
    setUser(data.user);
  }, []);

  const setUserDirect = useCallback((nextUser: AuthUser) => {
    setUser(nextUser);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isBooting,
        needsSuperAdminSetup,
        configError,
        toasts,
        addToast,
        removeToast,
        login,
        setupSuperAdmin,
        logout,
        refreshUser,
        setUserDirect,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
