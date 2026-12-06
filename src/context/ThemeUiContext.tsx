'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import { DEFAULT_LOGIN_PAGE_CONFIG, mergeLoginPageConfig } from '../lib/loginPageDefaults';
import {
  buildThemeCssVariables,
  DEFAULT_UI_THEME,
  ensureWcagContrast,
  getContrastingTextColor,
  UI_TEXT_REGISTRY,
} from '../lib/uiRegistry';
import type { LoginPageConfig, UiThemeConfig } from '../types/index';
import { useAuth } from './AuthContext';

interface EffectiveUiConfigResponse {
  scope: 'global' | 'super_admin' | 'institute';
  organizationId?: number;
  brandColor: string;
  logoUrl: string;
  effectiveTheme: UiThemeConfig;
  effectiveTextOverrides: Record<string, string>;
  globalTheme?: UiThemeConfig;
  globalTextOverrides?: Record<string, string>;
  canCustomizeUi: boolean;
}

interface ThemeUiContextValue {
  scope: 'global' | 'super_admin' | 'institute';
  brandColor: string;
  logoUrl: string;
  effectiveTheme: UiThemeConfig;
  effectiveTextOverrides: Record<string, string>;
  globalTheme: UiThemeConfig;
  globalTextOverrides: Record<string, string>;
  isThemedScope: boolean;
  themedStyleVars: React.CSSProperties;
  loginPageConfig: LoginPageConfig;
  previewTheme: UiThemeConfig | null;
  setPreviewTheme: React.Dispatch<React.SetStateAction<UiThemeConfig | null>>;
  t: (key: string, fallback?: string) => string;
  reloadUiConfig: () => Promise<void>;
  reloadLoginConfig: () => Promise<void>;
}

const DEFAULT_MAP = new Map(UI_TEXT_REGISTRY.map((item) => [item.key, item.defaultValue]));
const FALLBACK_DOC_TITLE = 'EduManage SaaS — Multi-Tenant Education Management Platform';

const ThemeUiContext = createContext<ThemeUiContextValue | undefined>(undefined);

export function ThemeUiProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [config, setConfig] = useState<EffectiveUiConfigResponse>({
    scope: 'global',
    brandColor: '#1d4ed8',
    logoUrl: '',
    effectiveTheme: {},
    effectiveTextOverrides: {},
    canCustomizeUi: false,
  });
  const [previewTheme, setPreviewTheme] = useState<UiThemeConfig | null>(null);
  const [loginPageConfig, setLoginPageConfig] = useState<LoginPageConfig>(() =>
    mergeLoginPageConfig(DEFAULT_LOGIN_PAGE_CONFIG)
  );

  const reloadUiConfig = useCallback(async () => {
    try {
      const data = await apiFetch<EffectiveUiConfigResponse>('/api/ui-config/effective');
      if (data && typeof data === 'object') {
        setConfig({
          scope: data.scope || 'global',
          organizationId: data.organizationId,
          brandColor: data.brandColor || '#1d4ed8',
          logoUrl: data.logoUrl || '',
          effectiveTheme: data.effectiveTheme && typeof data.effectiveTheme === 'object' ? data.effectiveTheme : {},
          effectiveTextOverrides:
            data.effectiveTextOverrides && typeof data.effectiveTextOverrides === 'object'
              ? data.effectiveTextOverrides
              : {},
          globalTheme: data.globalTheme && typeof data.globalTheme === 'object' ? data.globalTheme : {},
          globalTextOverrides:
            data.globalTextOverrides && typeof data.globalTextOverrides === 'object'
              ? data.globalTextOverrides
              : {},
          canCustomizeUi: Boolean(data.canCustomizeUi),
        });
      }
    } catch {
      // keep safe defaults
    }
  }, []);

  const reloadLoginConfig = useCallback(async () => {
    try {
      const data = await apiFetch<{ config: Partial<LoginPageConfig> }>('/api/login-config');
      if (data && data.config && typeof data.config === 'object') {
        setLoginPageConfig(mergeLoginPageConfig(data.config));
      }
    } catch {
      // keep safe defaults
    }
  }, []);

  useEffect(() => {
    setPreviewTheme(null);
    reloadUiConfig();
  }, [
    reloadUiConfig,
    user?.id,
    user?.organizationId,
    user?.organizationBrandColor,
    user?.organizationLogoUrl,
    user?.primaryRole,
    user?.canCustomizeUi,
  ]);

  useEffect(() => {
    reloadLoginConfig();
  }, [reloadLoginConfig]);

  // Apply browser title & favicon dynamically from published login/platform branding
  useEffect(() => {
    const nextTitle = !user
      ? loginPageConfig.loginPageTitle?.trim() ||
        loginPageConfig.platformTabTitle?.trim() ||
        FALLBACK_DOC_TITLE
      : loginPageConfig.platformTabTitle?.trim() || FALLBACK_DOC_TITLE;

    document.title = nextTitle;

    const existingFavicon = document.querySelector<HTMLLinkElement>('link[data-dynamic-favicon="true"]');
    if (loginPageConfig.faviconUrl) {
      if (existingFavicon) {
        existingFavicon.href = loginPageConfig.faviconUrl;
      } else {
        const link = document.createElement('link');
        link.rel = 'icon';
        link.setAttribute('data-dynamic-favicon', 'true');
        link.href = loginPageConfig.faviconUrl;
        document.head.appendChild(link);
      }
    } else if (existingFavicon) {
      existingFavicon.remove();
    }
  }, [user, loginPageConfig.loginPageTitle, loginPageConfig.platformTabTitle, loginPageConfig.faviconUrl]);

  const isTextOverrideScope = config.scope !== 'super_admin';
  const isThemedScope = true;

  const safeEffectiveTheme = config.effectiveTheme ?? {};
  const activeTheme = previewTheme ?? safeEffectiveTheme;
  const safeEffectiveTextOverrides = config.effectiveTextOverrides ?? {};

  const effectiveBrandColor =
    activeTheme.primaryColor ||
    (user && user.primaryRole !== 'super_admin' && user.organizationBrandColor && user.organizationBrandColor !== '#1d4ed8'
      ? user.organizationBrandColor
      : config.brandColor) ||
    DEFAULT_UI_THEME.primaryColor;

  const effectiveLogoUrl =
    user && user.primaryRole !== 'super_admin'
      ? user.organizationLogoUrl || config.logoUrl || ''
      : '';

  const themedStyleVars = useMemo(() => {
    return buildThemeCssVariables(activeTheme, effectiveBrandColor) as React.CSSProperties;
  }, [activeTheme, effectiveBrandColor]);

  const effectiveLoginPageConfig = useMemo<LoginPageConfig>(() => {
    const defaultBtn = DEFAULT_LOGIN_PAGE_CONFIG.colors.buttonBgColor.toLowerCase();
    const currentBtn = (loginPageConfig.colors?.buttonBgColor || '').toLowerCase();
    if (currentBtn === defaultBtn && effectiveBrandColor.toLowerCase() !== defaultBtn) {
      const cardBg = loginPageConfig.colors.cardBgColor || '#ffffff';
      return {
        ...loginPageConfig,
        colors: {
          ...loginPageConfig.colors,
          buttonBgColor: effectiveBrandColor,
          buttonTextColor: getContrastingTextColor(effectiveBrandColor),
          linkColor: ensureWcagContrast(effectiveBrandColor, cardBg, 4.5),
          inputFocusBorderColor: ensureWcagContrast(effectiveBrandColor, cardBg, 3.0),
        },
      };
    }
    return loginPageConfig;
  }, [loginPageConfig, effectiveBrandColor]);

  const t = useCallback(
    (key: string, fallback?: string): string => {
      if (isTextOverrideScope) {
        const override = safeEffectiveTextOverrides[key];
        if (override && override.trim()) return override;
      }
      return fallback ?? DEFAULT_MAP.get(key) ?? key;
    },
    [isTextOverrideScope, safeEffectiveTextOverrides]
  );

  return (
    <ThemeUiContext.Provider
      value={{
        scope: config.scope,
        brandColor: effectiveBrandColor,
        logoUrl: effectiveLogoUrl,
        effectiveTheme: safeEffectiveTheme,
        effectiveTextOverrides: safeEffectiveTextOverrides,
        globalTheme: config.globalTheme || {},
        globalTextOverrides: config.globalTextOverrides || {},
        isThemedScope,
        themedStyleVars,
        loginPageConfig: effectiveLoginPageConfig,
        previewTheme,
        setPreviewTheme,
        t,
        reloadUiConfig,
        reloadLoginConfig,
      }}
    >
      {children}
    </ThemeUiContext.Provider>
  );
}

export function useUiConfig(): ThemeUiContextValue {
  const ctx = useContext(ThemeUiContext);
  if (!ctx) {
    throw new Error('useUiConfig must be used within ThemeUiProvider');
  }
  return ctx;
}
