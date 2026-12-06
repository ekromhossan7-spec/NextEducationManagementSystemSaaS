'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  Eye,
  Globe,
  Layout,
  Menu,
  Palette,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Type,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import {
  BRAND_COLOR_FAMILIES,
  buildThemeCssVariables,
  buildThemeFromPrimaryColor,
  DEFAULT_UI_THEME,
  findBrandColorMatch,
  getContrastRatio,
  getContrastingTextColor,
  mixHexColors,
  THEME_SURFACE_OPTIONS,
  UI_TEXT_REGISTRY,
  type ThemeSurfaceStyle,
  type UiTextCategory,
} from '../../lib/uiRegistry';
import type {
  AcademicAdminUiPermissionRecord,
  OrganizationRecord,
  UiThemeConfig,
} from '../../types/index';

import { LoginPageCustomizationPanel } from './LoginPageCustomizationPanel';

interface UiCustomizationSettingsProps {
  mode: 'super_admin' | 'academic_admin';
  organizations?: OrganizationRecord[];
}

type SettingsSubTab = 'theme' | 'labels' | 'login-page' | 'permissions';

interface ColorFieldDef {
  key: keyof Omit<Required<UiThemeConfig>, 'fontScale' | 'borderRadius'>;
  label: string;
  description: string;
}

const COLOR_FIELDS: ColorFieldDef[] = [
  { key: 'primaryColor', label: 'Primary / Brand Color', description: 'Primary buttons, active indicators, and focus accents' },
  { key: 'primaryHoverColor', label: 'Primary Hover Color', description: 'Hover state for primary action buttons' },
  { key: 'primaryTextColor', label: 'Primary Button Text', description: 'Text/icon color inside primary buttons' },
  { key: 'selectedBgColor', label: 'Selected Menu Background', description: 'Fallback background tint for active items' },
  { key: 'selectedTextColor', label: 'Selected Menu Text', description: 'Fallback text/icon color for selected items' },
  { key: 'hoverBgColor', label: 'Hover Surface Color', description: 'Row, nav item, and list hover highlight' },
  { key: 'backgroundColor', label: 'Workspace Background', description: 'Main dashboard canvas background' },
  { key: 'surfaceColor', label: 'Card & Panel Surface', description: 'Cards, tables, and modal container background' },
  { key: 'textColor', label: 'Primary Text Color', description: 'Headings and main body copy' },
  { key: 'mutedTextColor', label: 'Muted / Secondary Text', description: 'Subtitles, metadata, and helper captions' },
  { key: 'borderColor', label: 'Border & Divider Color', description: 'Card outlines, table dividers, and form inputs' },
  { key: 'buttonSecondaryBg', label: 'Secondary Button BG', description: 'Background for secondary / neutral buttons' },
  { key: 'buttonSecondaryText', label: 'Secondary Button Text', description: 'Text color for secondary buttons' },
];

const SIDEBAR_COLOR_FIELDS: ColorFieldDef[] = [
  { key: 'sidebarBgColor', label: 'Sidebar Background Color', description: 'Left navigation panel background' },
  { key: 'sidebarTextColor', label: 'Sidebar Menu Text Color', description: 'Default text color for navigation links' },
  { key: 'sidebarIconColor', label: 'Sidebar Menu Icon Color', description: 'Icon color for inactive navigation links' },
  { key: 'sidebarActiveBgColor', label: 'Sidebar Active Item BG', description: 'Background of currently active navigation item' },
  { key: 'sidebarActiveTextColor', label: 'Sidebar Active Item Text', description: 'Text and icon color for active navigation item' },
];

const TOPBAR_COLOR_FIELDS: ColorFieldDef[] = [
  { key: 'topbarBgColor', label: 'Topbar Background Color', description: 'Top header navigation bar background' },
  { key: 'topbarTextColor', label: 'Topbar Text Color', description: 'Breadcrumbs and institution title in header' },
  { key: 'topbarIconColor', label: 'Topbar Icon Color', description: 'Mobile menu and header action icons' },
  { key: 'topbarMenuBgColor', label: 'Topbar Menu / Dropdown BG', description: 'Background for topbar menus & popovers' },
  { key: 'topbarMenuTextColor', label: 'Topbar Menu / Dropdown Text', description: 'Text color inside topbar menus & popovers' },
];

const TEXT_CATEGORIES: Array<'All' | UiTextCategory> = [
  'All',
  'Global & Navigation',
  'Sign-In & Profile',
  'Dashboards & Overview',
  'Academic & Users',
  'Examinations & Results',
  'Finance & Counter Cash',
  'Governance & Common UI',
];

export function UiCustomizationSettings({ mode, organizations = [] }: UiCustomizationSettingsProps) {
  const { user, addToast } = useAuth();
  const { reloadUiConfig, setPreviewTheme } = useUiConfig();

  const [subTab, setSubTab] = useState<SettingsSubTab>('theme');
  const [scope, setScope] = useState<'global' | 'institute'>(mode === 'academic_admin' ? 'institute' : 'global');
  const [selectedOrgId, setSelectedOrgId] = useState<number | ''>(
    mode === 'academic_admin' && user?.organizationId
      ? user.organizationId
      : organizations[0]?.id ?? ''
  );

  const [draftTheme, setDraftTheme] = useState<UiThemeConfig>({});
  const [savedThemeSnapshot, setSavedThemeSnapshot] = useState<UiThemeConfig>({});
  const [surfaceStyle, setSurfaceStyle] = useState<ThemeSurfaceStyle>('crisp_light');
  const [liveWorkspacePreview, setLiveWorkspacePreview] = useState<boolean>(true);
  const [draftTextOverrides, setDraftTextOverrides] = useState<Record<string, string>>({});
  const [orgMeta, setOrgMeta] = useState<{ name: string; code: string; brand_color?: string; logo_url?: string } | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [accessError, setAccessError] = useState('');

  // Text registry filters
  const [textSearch, setTextSearch] = useState('');
  const [textCategory, setTextCategory] = useState<'All' | UiTextCategory>('All');

  // Academic Admin RBAC state (Super Admin only)
  const [academicAdmins, setAcademicAdmins] = useState<AcademicAdminUiPermissionRecord[]>([]);
  const [loadingAdmins, setLoadingAdmins] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [updatingAdminId, setUpdatingAdminId] = useState<number | null>(null);

  useEffect(() => {
    if (mode === 'super_admin' && scope === 'institute' && !selectedOrgId && organizations.length > 0) {
      setSelectedOrgId(organizations[0].id);
    }
  }, [mode, scope, selectedOrgId, organizations]);

  const inferSurfaceStyle = useCallback((theme: UiThemeConfig): ThemeSurfaceStyle => {
    if (theme.sidebarBgColor && getContrastRatio(theme.sidebarBgColor, '#ffffff') >= 3.0) {
      return 'deep_sidebar';
    }
    if (theme.topbarBgColor && theme.topbarBgColor.toLowerCase() !== '#ffffff') {
      return 'tinted_header';
    }
    return 'crisp_light';
  }, []);

  const loadCurrentCustomization = useCallback(async () => {
    if (mode === 'super_admin' && scope === 'institute' && !selectedOrgId) {
      setDraftTheme({});
      setSavedThemeSnapshot({});
      setSurfaceStyle('crisp_light');
      setDraftTextOverrides({});
      setOrgMeta(null);
      setUpdatedAt(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setAccessError('');
    try {
      const endpoint =
        mode === 'academic_admin'
          ? '/api/org/ui-customization'
          : scope === 'institute'
            ? `/api/super-admin/ui-customization?scope=institute&organizationId=${selectedOrgId}`
            : '/api/super-admin/ui-customization?scope=global';

      const data = await apiFetch<{
        scope: 'global' | 'institute';
        organizationId: number | null;
        organization?: { id: number; name: string; code: string; brand_color?: string; logo_url?: string } | null;
        theme: UiThemeConfig;
        textOverrides: Record<string, string>;
        updatedAt: string | null;
      }>(endpoint);

      const loadedTheme = data.theme || {};
      setDraftTheme(loadedTheme);
      setSavedThemeSnapshot(loadedTheme);
      setSurfaceStyle(inferSurfaceStyle(loadedTheme));
      setDraftTextOverrides(data.textOverrides || {});
      setOrgMeta(data.organization || null);
      setUpdatedAt(data.updatedAt || null);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to load UI customization.';
      setAccessError(msg);
      addToast('error', 'Failed to load UI settings', msg);
    } finally {
      setLoading(false);
    }
  }, [mode, scope, selectedOrgId, addToast, inferSurfaceStyle]);

  const loadAcademicAdminPermissions = useCallback(async () => {
    if (mode !== 'super_admin') return;
    setLoadingAdmins(true);
    try {
      const data = await apiFetch<{ academicAdmins: AcademicAdminUiPermissionRecord[] }>(
        '/api/super-admin/ui-customization/permissions'
      );
      setAcademicAdmins(data.academicAdmins || []);
    } catch (err) {
      addToast('error', 'Load Failed', err instanceof ApiError ? err.message : 'Unable to load Academic Admin permissions.');
    } finally {
      setLoadingAdmins(false);
    }
  }, [mode, addToast]);

  useEffect(() => {
    loadCurrentCustomization();
  }, [loadCurrentCustomization]);

  useEffect(() => {
    if (mode === 'super_admin' && subTab === 'permissions') {
      loadAcademicAdminPermissions();
    }
  }, [mode, subTab, loadAcademicAdminPermissions]);

  const activeFallbackBrand = useMemo(() => {
    if (scope === 'institute') {
      const matchedOrg = organizations.find((o) => o.id === Number(selectedOrgId));
      return orgMeta?.brand_color || matchedOrg?.brand_color || user?.organizationBrandColor || '#1d4ed8';
    }
    return '#1d4ed8';
  }, [scope, organizations, selectedOrgId, orgMeta, user?.organizationBrandColor]);

  const resolvedTheme = useMemo<Required<UiThemeConfig>>(() => {
    const cleanDraft = Object.fromEntries(
      Object.entries(draftTheme || {}).filter(([, v]) => v !== null && v !== undefined && v !== '')
    ) as UiThemeConfig;
    const basePrimary = cleanDraft.primaryColor || activeFallbackBrand || DEFAULT_UI_THEME.primaryColor;
    return {
      ...DEFAULT_UI_THEME,
      primaryColor: basePrimary,
      primaryHoverColor: cleanDraft.primaryHoverColor || mixHexColors(basePrimary, '#0f172a', 0.82),
      primaryTextColor: cleanDraft.primaryTextColor || getContrastingTextColor(basePrimary),
      selectedBgColor: cleanDraft.selectedBgColor || mixHexColors(basePrimary, '#ffffff', 0.1),
      selectedTextColor: cleanDraft.selectedTextColor || mixHexColors(basePrimary, '#0f172a', 0.85),
      ...cleanDraft,
    };
  }, [draftTheme, activeFallbackBrand]);

  const canLivePreviewWorkspace = mode === 'academic_admin' || scope === 'global';

  useEffect(() => {
    if (liveWorkspacePreview && canLivePreviewWorkspace && subTab === 'theme' && !loading && !accessError) {
      setPreviewTheme(draftTheme);
    } else {
      setPreviewTheme(null);
    }
  }, [liveWorkspacePreview, canLivePreviewWorkspace, subTab, loading, accessError, draftTheme, setPreviewTheme]);

  useEffect(() => {
    return () => {
      setPreviewTheme(null);
    };
  }, [setPreviewTheme]);

  const rawPreviewVars = useMemo(
    () => buildThemeCssVariables(draftTheme, activeFallbackBrand),
    [draftTheme, activeFallbackBrand]
  );

  const previewVars = rawPreviewVars as React.CSSProperties;

  const selectedPaletteMatch = useMemo(
    () => findBrandColorMatch(resolvedTheme.primaryColor),
    [resolvedTheme.primaryColor]
  );

  const hasUnsavedThemeChanges = useMemo(
    () => JSON.stringify(draftTheme) !== JSON.stringify(savedThemeSnapshot),
    [draftTheme, savedThemeSnapshot]
  );

  const buttonContrastRatio = useMemo(
    () => getContrastRatio(resolvedTheme.primaryColor, resolvedTheme.primaryTextColor),
    [resolvedTheme.primaryColor, resolvedTheme.primaryTextColor]
  );

  const linkContrastRatio = useMemo(
    () => getContrastRatio(rawPreviewVars['--ui-link-color'] || resolvedTheme.primaryColor, resolvedTheme.surfaceColor),
    [rawPreviewVars, resolvedTheme.primaryColor, resolvedTheme.surfaceColor]
  );

  const handleApplyBrandPreset = (hex: string, styleOverride: ThemeSurfaceStyle = surfaceStyle) => {
    setDraftTheme((prev) => buildThemeFromPrimaryColor(hex, styleOverride, prev));
  };

  const handleSurfaceStyleChange = (nextStyle: ThemeSurfaceStyle) => {
    setSurfaceStyle(nextStyle);
    setDraftTheme((prev) =>
      buildThemeFromPrimaryColor(prev.primaryColor || resolvedTheme.primaryColor, nextStyle, prev)
    );
  };

  const handleDiscardThemePreview = () => {
    setDraftTheme(savedThemeSnapshot);
    setSurfaceStyle(inferSurfaceStyle(savedThemeSnapshot));
  };

  const handleSave = async () => {
    if (mode === 'super_admin' && scope === 'institute' && !selectedOrgId) {
      addToast('error', 'Select Institution', 'Please choose an institution before saving.');
      return;
    }

    setSaving(true);
    try {
      const endpoint = mode === 'academic_admin' ? '/api/org/ui-customization' : '/api/super-admin/ui-customization';
      const cleanedOverrides: Record<string, string> = {};
      for (const [k, v] of Object.entries(draftTextOverrides)) {
        if (v && v.trim()) {
          cleanedOverrides[k] = v.trim();
        }
      }

      const payload =
        mode === 'academic_admin'
          ? { scope: 'institute', theme: draftTheme, textOverrides: cleanedOverrides }
          : {
              scope,
              organizationId: scope === 'institute' ? Number(selectedOrgId) : null,
              theme: draftTheme,
              textOverrides: cleanedOverrides,
            };

      const res = await apiFetch<{ message: string }>(endpoint, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setPreviewTheme(null);
      await reloadUiConfig();
      await loadCurrentCustomization();
      addToast('success', 'Changes Saved', res.message || 'UI customization settings applied.');
    } catch (err) {
      addToast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Unable to save UI customization.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = async () => {
    setSaving(true);
    try {
      const endpoint =
        mode === 'academic_admin'
          ? '/api/org/ui-customization'
          : scope === 'institute'
            ? `/api/super-admin/ui-customization?scope=institute&organizationId=${selectedOrgId}`
            : '/api/super-admin/ui-customization?scope=global';

      const res = await apiFetch<{ message: string }>(endpoint, { method: 'DELETE' });
      setDraftTheme({});
      setSavedThemeSnapshot({});
      setSurfaceStyle('crisp_light');
      setDraftTextOverrides({});
      setPreviewTheme(null);
      await reloadUiConfig();
      await loadCurrentCustomization();
      addToast('success', 'Reset to Default', res.message || 'UI customization reset.');
    } catch (err) {
      addToast('error', 'Reset Failed', err instanceof ApiError ? err.message : 'Unable to reset UI customization.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAcademicAdminPermission = async (
    record: AcademicAdminUiPermissionRecord,
    nextAllow: boolean
  ) => {
    setUpdatingAdminId(record.user_id);
    try {
      const res = await apiFetch<{ message: string }>('/api/super-admin/ui-customization/permissions', {
        method: 'PUT',
        body: JSON.stringify({
          userId: record.user_id,
          canCustomizeUi: nextAllow,
        }),
      });
      addToast('success', nextAllow ? 'Permission Granted' : 'Permission Revoked', res.message);
      await loadAcademicAdminPermissions();
    } catch (err) {
      addToast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Unable to update permission.');
    } finally {
      setUpdatingAdminId(null);
    }
  };

  const filteredTextEntries = useMemo(() => {
    const q = textSearch.trim().toLowerCase();
    return UI_TEXT_REGISTRY.filter((item) => {
      if (textCategory !== 'All' && item.category !== textCategory) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q) ||
        item.defaultValue.toLowerCase().includes(q) ||
        (draftTextOverrides[item.key] || '').toLowerCase().includes(q)
      );
    });
  }, [textCategory, textSearch, draftTextOverrides]);

  const filteredAdmins = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    if (!q) return academicAdmins;
    return academicAdmins.filter(
      (a) =>
        a.full_name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        (a.organization_name || '').toLowerCase().includes(q) ||
        (a.organization_code || '').toLowerCase().includes(q)
    );
  }, [academicAdmins, adminSearch]);

  const customizedLabelCount = Object.values(draftTextOverrides).filter((v) => v && v.trim()).length;
  const customizedColorCount = Object.keys(draftTheme).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            UI Customization &amp; Theme Management
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            {mode === 'super_admin'
              ? 'Centralized theme palette, typography scale, and interface text registry for global defaults or individual institutions.'
              : 'Customize colors, navigation labels, headings, and button captions exclusively for your institution.'}
          </p>
        </div>

        {subTab !== 'permissions' && subTab !== 'login-page' && !accessError && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasUnsavedThemeChanges && (
              <button
                type="button"
                onClick={handleDiscardThemePreview}
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
              >
                Discard Unsaved
              </button>
            )}
            <button
              type="button"
              onClick={handleResetAll}
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              Reset to Default
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading || (mode === 'super_admin' && scope === 'institute' && !selectedOrgId)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        )}
      </div>

      {/* Scope Bar (hidden on Login Page & Permissions tabs) */}
      {subTab !== 'permissions' && subTab !== 'login-page' && (
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {mode === 'super_admin' ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 mr-1">
                Target Scope:
              </span>
              <button
                type="button"
                onClick={() => setScope('global')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  scope === 'global'
                    ? 'bg-blue-50 text-blue-800 border-blue-200 font-semibold'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Globe className="w-3.5 h-3.5 shrink-0" />
                Global Defaults (Sign-In &amp; Base)
              </button>
              <button
                type="button"
                onClick={() => setScope('institute')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  scope === 'institute'
                    ? 'bg-blue-50 text-blue-800 border-blue-200 font-semibold'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                Institute-Specific
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {scope === 'institute' ? (
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                    Institution:
                  </label>
                  <select
                    value={selectedOrgId ?? ''}
                    onChange={(e) => setSelectedOrgId(e.target.value ? Number(e.target.value) : '')}
                    className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white min-w-[220px]"
                  >
                    {organizations.length === 0 ? (
                      <option value="">No institutions registered</option>
                    ) : (
                      organizations.map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.name} ({org.code})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Applies to Super Admin, Sign-In portal, and serves as base theme defaults for institutions without custom overrides.
                </p>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between w-full gap-2">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-4 h-4 text-blue-700 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {orgMeta?.name || user?.organizationName || 'Your Institution'}{' '}
                  <span className="font-mono text-xs text-slate-500">
                    ({orgMeta?.code || user?.organizationCode})
                  </span>
                </p>
                <p className="text-xs text-slate-500">
                  Changes apply strictly to your institution portal and do not affect global settings or other tenants.
                </p>
              </div>
            </div>
            {updatedAt && (
              <span className="text-xs text-slate-500 font-mono whitespace-nowrap">
                Last saved: {new Date(updatedAt).toLocaleString()}
              </span>
            )}
          </div>
        )}
      </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto">
        <button
          type="button"
          onClick={() => setSubTab('theme')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            subTab === 'theme'
              ? 'border-blue-700 text-blue-700 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Palette className="w-4 h-4 shrink-0" />
          Theme &amp; Colors
          {customizedColorCount > 0 && (
            <span className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 rounded">
              {customizedColorCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('labels')}
          className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
            subTab === 'labels'
              ? 'border-blue-700 text-blue-700 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Type className="w-4 h-4 shrink-0" />
          Text, Menus &amp; Labels
          {customizedLabelCount > 0 && (
            <span className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-100 text-slate-700 rounded">
              {customizedLabelCount}
            </span>
          )}
        </button>

        {mode === 'super_admin' && (
          <>
            <button
              type="button"
              onClick={() => setSubTab('login-page')}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                subTab === 'login-page'
                  ? 'border-blue-700 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layout className="w-4 h-4 shrink-0" />
              Login Page
            </button>
            <button
              type="button"
              onClick={() => setSubTab('permissions')}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                subTab === 'permissions'
                  ? 'border-blue-700 text-blue-700 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              Academic Admin Permissions (RBAC)
            </button>
          </>
        )}
      </div>

      {accessError && subTab !== 'login-page' ? (
        <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-sm text-red-800">
          <p className="font-semibold">Access Restricted</p>
          <p className="text-xs mt-1">{accessError}</p>
        </div>
      ) : loading && subTab !== 'permissions' && subTab !== 'login-page' ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
          Loading UI customization configuration...
        </div>
      ) : subTab === 'theme' ? (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left: Controls */}
          <div className="lg:col-span-7 space-y-5">
            {/* Brand Color Preset & Color Palette Selection System */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Brand Color Preset &amp; Color Palette
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select any predefined brand color or shade (Light, Standard, Dark) to dynamically theme navigation, buttons, links, icons, and highlights.
                  </p>
                </div>

                {/* Selected Brand Color Summary */}
                <div className="flex items-center gap-2.5 px-3 py-2 rounded-md border border-slate-200 bg-slate-50 shrink-0">
                  <span
                    className="w-7 h-7 rounded-md border border-black/15 shrink-0 flex items-center justify-center"
                    style={{
                      backgroundColor: resolvedTheme.primaryColor,
                      color: getContrastingTextColor(resolvedTheme.primaryColor),
                    }}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 leading-tight whitespace-nowrap">
                      {selectedPaletteMatch
                        ? `${selectedPaletteMatch.family.name} · ${selectedPaletteMatch.shade.key.charAt(0).toUpperCase() + selectedPaletteMatch.shade.key.slice(1)}`
                        : 'Custom Brand Color'}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 tabular-nums leading-tight mt-0.5 whitespace-nowrap">
                      {resolvedTheme.primaryColor.toUpperCase()} · Btn {buttonContrastRatio.toFixed(1)}:1 · Link {linkContrastRatio.toFixed(1)}:1
                    </p>
                  </div>
                </div>
              </div>

              {/* Surface Theme Style Selector */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Theme Surface Application</p>
                <div className="grid sm:grid-cols-3 gap-2">
                  {THEME_SURFACE_OPTIONS.map((opt) => {
                    const active = surfaceStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSurfaceStyleChange(opt.id)}
                        className={`text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'border-blue-700 bg-blue-50 text-blue-900'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <p className="text-xs font-semibold leading-tight">{opt.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{opt.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 12 Color Families x Light / Standard / Dark Shades */}
              <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {BRAND_COLOR_FAMILIES.map((family) => {
                  const isFamilySelected = family.shades.some(
                    (shade) => shade.hex.toLowerCase() === resolvedTheme.primaryColor.toLowerCase()
                  );
                  return (
                    <div
                      key={family.id}
                      className={`rounded-lg border p-3 transition-colors ${
                        isFamilySelected
                          ? 'border-slate-900 bg-slate-50/70'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {family.name}
                        </span>
                        {isFamilySelected && (
                          <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                            Selected
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {family.shades.map((shade) => {
                          const isSelected =
                            resolvedTheme.primaryColor.toLowerCase() === shade.hex.toLowerCase();
                          const checkColor = getContrastingTextColor(shade.hex);
                          return (
                            <button
                              key={shade.hex}
                              type="button"
                              onClick={() => handleApplyBrandPreset(shade.hex)}
                              title={`${family.name} — ${shade.label} (${shade.hex})`}
                              aria-pressed={isSelected}
                              className={`group flex flex-col items-center gap-1 p-1 rounded-md border transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                                  : 'border-slate-200 bg-white hover:border-slate-400'
                              }`}
                            >
                              <span
                                className="w-full h-7 rounded flex items-center justify-center border border-black/10"
                                style={{ backgroundColor: shade.hex, color: checkColor }}
                              >
                                {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                              </span>
                              <span className="text-[11px] font-medium text-slate-700 capitalize leading-none py-0.5">
                                {shade.key}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Live Workspace Preview Toggle */}
              <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                {canLivePreviewWorkspace ? (
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={liveWorkspacePreview}
                      onChange={(e) => setLiveWorkspacePreview(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-700 cursor-pointer"
                    />
                    <span>Live preview across entire dashboard before saving</span>
                  </label>
                ) : (
                  <span className="text-xs text-slate-500">
                    Institute overrides appear in the Live Interactive Preview panel on the right.
                  </span>
                )}
                <span className="text-[11px] text-slate-500">
                  {hasUnsavedThemeChanges ? 'Unsaved preview active — click Save Changes to persist.' : 'All theme changes saved.'}
                </span>
              </div>
            </div>

            {/* Individual Color Tokens */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Interface Color Palette</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Covers primary actions, selected menus, hover states, surfaces, text, and borders.
                  </p>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                {COLOR_FIELDS.map((field) => {
                  const value = resolvedTheme[field.key];
                  return (
                    <div
                      key={field.key}
                      className="p-3 border border-slate-200 rounded-md bg-slate-50/50 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <label className="block text-xs font-semibold text-slate-800">
                            {field.label}
                          </label>
                          <p className="text-[11px] text-slate-500 mt-0.5">{field.description}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={value}
                          onChange={(e) =>
                            setDraftTheme((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          aria-label={field.label}
                          className="w-9 h-8 p-0.5 border border-slate-300 rounded bg-white cursor-pointer shrink-0"
                        />
                        <input
                          type="text"
                          value={draftTheme[field.key] ?? value}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                              setDraftTheme((prev) => ({ ...prev, [field.key]: val }));
                            }
                          }}
                          placeholder={value}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                        {draftTheme[field.key] && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftTheme((prev) => {
                                const next = { ...prev };
                                delete next[field.key];
                                return next;
                              })
                            }
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Left Sidebar Colors */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Left Sidebar Color Settings</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customize sidebar background, menu text, icon tint, and active menu highlights.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraftTheme((prev) => {
                      const next = { ...prev };
                      for (const f of SIDEBAR_COLOR_FIELDS) delete next[f.key];
                      return next;
                    })
                  }
                  className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 text-slate-600 whitespace-nowrap cursor-pointer"
                >
                  Reset Sidebar Defaults
                </button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3.5">
                {SIDEBAR_COLOR_FIELDS.map((field) => {
                  const value = resolvedTheme[field.key];
                  return (
                    <div
                      key={field.key}
                      className="p-3 border border-slate-200 rounded-md bg-slate-50/50 space-y-2"
                    >
                      <div>
                        <label className="block text-xs font-semibold text-slate-800">{field.label}</label>
                        <p className="text-[11px] text-slate-500 mt-0.5">{field.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={value}
                          onChange={(e) =>
                            setDraftTheme((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          aria-label={field.label}
                          className="w-9 h-8 p-0.5 border border-slate-300 rounded bg-white cursor-pointer shrink-0"
                        />
                        <input
                          type="text"
                          value={draftTheme[field.key] ?? value}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                              setDraftTheme((prev) => ({ ...prev, [field.key]: val }));
                            }
                          }}
                          placeholder={value}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                        {draftTheme[field.key] && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftTheme((prev) => {
                                const next = { ...prev };
                                delete next[field.key];
                                return next;
                              })
                            }
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Top Navigation Bar Colors */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Top Navigation Bar Color Settings</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customize topbar background, text, icon colors, and topbar menu/popover colors.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraftTheme((prev) => {
                      const next = { ...prev };
                      for (const f of TOPBAR_COLOR_FIELDS) delete next[f.key];
                      return next;
                    })
                  }
                  className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50 text-slate-600 whitespace-nowrap cursor-pointer"
                >
                  Reset Topbar Defaults
                </button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3.5">
                {TOPBAR_COLOR_FIELDS.map((field) => {
                  const value = resolvedTheme[field.key];
                  return (
                    <div
                      key={field.key}
                      className="p-3 border border-slate-200 rounded-md bg-slate-50/50 space-y-2"
                    >
                      <div>
                        <label className="block text-xs font-semibold text-slate-800">{field.label}</label>
                        <p className="text-[11px] text-slate-500 mt-0.5">{field.description}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={value}
                          onChange={(e) =>
                            setDraftTheme((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          aria-label={field.label}
                          className="w-9 h-8 p-0.5 border border-slate-300 rounded bg-white cursor-pointer shrink-0"
                        />
                        <input
                          type="text"
                          value={draftTheme[field.key] ?? value}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            if (/^#[0-9a-fA-F]{0,6}$/.test(val)) {
                              setDraftTheme((prev) => ({ ...prev, [field.key]: val }));
                            }
                          }}
                          placeholder={value}
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                        />
                        {draftTheme[field.key] && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftTheme((prev) => {
                                const next = { ...prev };
                                delete next[field.key];
                                return next;
                              })
                            }
                            className="px-2 py-1 text-[11px] text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Density & Geometry */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Typography Scale
                </label>
                <select
                  value={resolvedTheme.fontScale || 'standard'}
                  onChange={(e) =>
                    setDraftTheme((prev) => ({
                      ...prev,
                      fontScale: e.target.value as UiThemeConfig['fontScale'],
                    }))
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="compact">Compact (13.5px base)</option>
                  <option value="standard">Standard (14.5px base)</option>
                  <option value="comfortable">Comfortable (15.5px base)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Corner Radius Style
                </label>
                <select
                  value={resolvedTheme.borderRadius || 'standard'}
                  onChange={(e) =>
                    setDraftTheme((prev) => ({
                      ...prev,
                      borderRadius: e.target.value as UiThemeConfig['borderRadius'],
                    }))
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="sharp">Sharp Institutional (2px / 4px)</option>
                  <option value="standard">Standard Balanced (6px / 8px)</option>
                  <option value="rounded">Soft Rounded (10px / 14px)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Right: Live Isolated Preview */}
          <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-3">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Eye className="w-3.5 h-3.5 text-blue-700" />
                  Live Interactive Preview
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {scope === 'global' ? 'Global Theme' : orgMeta?.code || 'Institute'}
                </span>
              </div>

              <div
                data-ui-themed="true"
                style={previewVars}
                className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50"
              >
                <div className="ui-topbar border-b border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Menu className="w-3.5 h-3.5 shrink-0 ui-topbar-icon" />
                    {orgMeta?.logo_url ? (
                      <img
                        src={orgMeta.logo_url}
                        alt={orgMeta.name}
                        referrerPolicy="no-referrer"
                        className="w-6 h-6 rounded object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-6 h-6 rounded-md bg-blue-700 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                        E
                      </div>
                    )}
                    <span className="text-xs font-bold truncate ui-topbar-text">
                      {scope === 'institute' && orgMeta?.name
                        ? orgMeta.name
                        : draftTextOverrides['app.brandName'] || 'EduManage'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Bell className="w-3.5 h-3.5 ui-topbar-icon" />
                    <button
                      type="button"
                      className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
                    >
                      {draftTextOverrides['common.saveButton'] || 'Save'}
                    </button>
                  </div>
                </div>

                <div className="p-3.5 grid grid-cols-12 gap-3">
                  <div className="col-span-5 ui-sidebar border border-slate-200 rounded-md p-2 space-y-1">
                    <div className="px-2 py-1.5 text-[11px] rounded-md font-semibold truncate flex items-center gap-1.5 ui-sidebar-item-active">
                      <Palette className="w-3 h-3 shrink-0" />
                      <span>{draftTextOverrides['nav.overview'] || 'Overview'}</span>
                    </div>
                    <div className="px-2 py-1.5 text-[11px] rounded-md truncate flex items-center gap-1.5 ui-sidebar-item">
                      <Building2 className="w-3 h-3 shrink-0" />
                      <span>{draftTextOverrides['nav.finance'] || 'Accounts & Fees'}</span>
                    </div>
                    <div className="px-2 py-1.5 text-[11px] rounded-md truncate flex items-center gap-1.5 ui-sidebar-item">
                      <Type className="w-3 h-3 shrink-0" />
                      <span>{draftTextOverrides['nav.exams'] || 'Exams & Promotions'}</span>
                    </div>
                  </div>
                  <div className="col-span-7 space-y-2.5">
                    <div className="flex items-center gap-2 border-b border-slate-200 text-[11px]">
                      <span className="px-2 py-1 font-semibold border-b-2 border-blue-700 text-blue-700">
                        Active Tab
                      </span>
                      <span className="px-2 py-1 text-slate-500">Details</span>
                    </div>
                    <div className="ui-topbar-menu border border-slate-200 rounded-md px-2.5 py-1.5 text-[11px] flex items-center justify-between">
                      <span className="font-medium">Topbar Menu Preview</span>
                      <span className="font-mono opacity-75">Exp: 2026-12-31</span>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-md p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-500">
                          {draftTextOverrides['finance.cashGrandTotalLabel'] || 'Grand Total'}
                        </p>
                        <span className="text-[11px] font-semibold text-blue-700 hover:text-blue-800 cursor-pointer">
                          View Link →
                        </span>
                      </div>
                      <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
                        BDT 12,450.00
                      </p>
                      <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-medium">
                        <input type="checkbox" readOnly checked className="w-3 h-3 accent-blue-700" />
                        <span>Highlighted Selection State</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="flex-1 py-1.5 px-2.5 text-[11px] font-semibold bg-blue-700 hover:bg-blue-800 rounded-md transition-colors"
                      >
                        {draftTextOverrides['finance.cashConfirmButton'] || 'Confirm Collection'}
                      </button>
                      <button
                        type="button"
                        className="py-1.5 px-2.5 text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 rounded-md"
                      >
                        {draftTextOverrides['common.cancelButton'] || 'Cancel'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : subTab === 'labels' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={textSearch}
                  onChange={(e) => setTextSearch(e.target.value)}
                  placeholder="Search menu item, heading, tab, button, or key..."
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                Showing {filteredTextEntries.length} of {UI_TEXT_REGISTRY.length} registry items ({customizedLabelCount} customized)
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TEXT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setTextCategory(cat)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap ${
                    textCategory === cat
                      ? 'bg-blue-50 text-blue-800 border-blue-200 font-semibold'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">UI Element &amp; Key</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">Type</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">Default Caption</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-slate-600 min-w-[260px]">Custom Override Text</th>
                  <th className="py-2.5 px-4 text-xs font-semibold text-slate-600 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTextEntries.map((entry) => {
                  const customVal = draftTextOverrides[entry.key] ?? '';
                  const isChanged = customVal.trim().length > 0 && customVal.trim() !== entry.defaultValue;
                  return (
                    <tr key={entry.key} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <p className="text-xs font-medium text-slate-900">{entry.label}</p>
                        <p className="text-[11px] font-mono text-slate-400">{entry.key}</p>
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="inline-block px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-700 rounded">
                          {entry.elementType}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600">{entry.defaultValue}</td>
                      <td className="py-2.5 px-4">
                        <input
                          type="text"
                          value={customVal}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setDraftTextOverrides((prev) => {
                              const next = { ...prev };
                              if (!nextVal) {
                                delete next[entry.key];
                              } else {
                                next[entry.key] = nextVal;
                              }
                              return next;
                            });
                          }}
                          placeholder={entry.defaultValue}
                          className={`w-full px-2.5 py-1.5 text-xs border rounded-md ${
                            isChanged ? 'border-blue-400 bg-blue-50/30 font-medium' : 'border-slate-300 bg-white'
                          }`}
                        />
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          disabled={!customVal}
                          onClick={() =>
                            setDraftTextOverrides((prev) => {
                              const next = { ...prev };
                              delete next[entry.key];
                              return next;
                            })
                          }
                          className="px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white disabled:opacity-40"
                        >
                          Clear
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : subTab === 'permissions' && mode === 'super_admin' ? (
        /* Academic Admin RBAC Permissions Panel (Super Admin only) */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Academic Admin UI Customization Access Control
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Grant or revoke institute-scoped UI Customization permission for individual Academic Admin accounts.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={adminSearch}
                onChange={(e) => setAdminSearch(e.target.value)}
                placeholder="Search Academic Admin or institution..."
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {loadingAdmins ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Loading Academic Admin accounts...
            </div>
          ) : filteredAdmins.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No Academic Admin accounts found. Create an Academic Admin user under Users &amp; Roles first.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">Academic Admin</th>
                    <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">Institution</th>
                    <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">Account Status</th>
                    <th className="py-2.5 px-4 text-xs font-semibold text-slate-600">UI Customization Access</th>
                    <th className="py-2.5 px-4 text-xs font-semibold text-slate-600 text-right">Permission Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAdmins.map((admin) => {
                    const granted = Number(admin.can_customize_ui) === 1;
                    const busy = updatingAdminId === admin.user_id;
                    return (
                      <tr key={admin.user_id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <p className="text-sm font-medium text-slate-900">{admin.full_name}</p>
                          <p className="text-xs text-slate-500">{admin.email}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="text-xs font-medium text-slate-800">{admin.organization_name || 'Unassigned'}</p>
                          <p className="text-[11px] font-mono text-slate-500">{admin.organization_code || '-'}</p>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-xs font-medium rounded ${
                              admin.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {admin.status}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {granted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-blue-50 text-blue-800 rounded">
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              Granted (Institute Scope)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-slate-100 text-slate-600 rounded">
                              <ShieldOff className="w-3.5 h-3.5 shrink-0" />
                              Revoked / Not Granted
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {granted ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleToggleAcademicAdminPermission(admin, false)}
                              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md whitespace-nowrap disabled:opacity-50"
                            >
                              {busy ? 'Updating...' : 'Revoke Access'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy || !admin.organization_id}
                              onClick={() => handleToggleAcademicAdminPermission(admin, true)}
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-50"
                            >
                              {busy ? 'Updating...' : 'Grant Access'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {subTab === 'login-page' && mode === 'super_admin' && <LoginPageCustomizationPanel />}
    </div>
  );
}

