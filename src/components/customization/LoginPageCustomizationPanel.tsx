'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Check,
  Columns,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Image as ImageIcon,
  Layout,
  Maximize2,
  Monitor,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import {
  createNewFeatureItem,
  DEFAULT_LOGIN_PAGE_CONFIG,
  LOGIN_FEATURE_ICON_OPTIONS,
  mergeLoginPageConfig,
  readValidatedImageFile,
  renderLoginFeatureIcon,
} from '../../lib/loginPageDefaults';
import type {
  LoginFeatureIconName,
  LoginFeatureItem,
  LoginImageFit,
  LoginImagePlacement,
  LoginLogoAspect,
  LoginPageColorSettings,
  LoginPageConfig,
  LoginPageLayout,
  LoginTextAlignment,
} from '../../types/index';
import { LoginPageRenderer, type PreviewViewport } from '../auth/LoginPageRenderer';

type EditorSection = 'layout' | 'branding' | 'content' | 'image' | 'colors' | 'form';

interface ColorTokenDef {
  key: keyof LoginPageColorSettings;
  label: string;
  hint: string;
}

const PANEL_COLOR_FIELDS: ColorTokenDef[] = [
  { key: 'panelBgColor', label: 'Panel Background', hint: 'Branding side panel background' },
  { key: 'headingColor', label: 'Heading Color', hint: 'Promotional headline & brand name' },
  { key: 'descriptionColor', label: 'Description Color', hint: 'Promotional paragraph copy' },
  { key: 'featureTitleColor', label: 'Feature Title Color', hint: 'Feature highlight heading' },
  { key: 'featureDescriptionColor', label: 'Feature Description', hint: 'Feature supporting description' },
  { key: 'featureIconColor', label: 'Default Icon Color', hint: 'Feature highlight icon accent' },
];

const FORM_COLOR_FIELDS: ColorTokenDef[] = [
  { key: 'pageBgColor', label: 'Page Background', hint: 'Main canvas behind login card' },
  { key: 'cardBgColor', label: 'Login Card Background', hint: 'Sign-in container surface' },
  { key: 'formHeadingColor', label: 'Form Heading Color', hint: 'Form title & input text' },
  { key: 'labelColor', label: 'Label & Subtitle Color', hint: 'Field labels, remember text, footer' },
  { key: 'inputBgColor', label: 'Input Background', hint: 'Email & password input fill' },
  { key: 'inputBorderColor', label: 'Input Border Color', hint: 'Form input borders' },
  { key: 'buttonBgColor', label: 'Primary Button BG', hint: 'Sign-in submit button fill' },
  { key: 'buttonTextColor', label: 'Primary Button Text', hint: 'Sign-in submit button text' },
];

const EXTRA_COLOR_FIELDS: ColorTokenDef[] = [
  { key: 'dividerColor', label: 'Divider Color', hint: 'Feature separator & panel borders' },
  { key: 'linkColor', label: 'Accent / Check Color', hint: 'Checkbox accent & setup link tint' },
  { key: 'borderColor', label: 'Card Border Color', hint: 'Login card & footer divider outline' },
];

export function LoginPageCustomizationPanel() {
  const { addToast } = useAuth();
  const { reloadLoginConfig } = useUiConfig();

  const [publishedConfig, setPublishedConfig] = useState<LoginPageConfig>(() =>
    mergeLoginPageConfig(DEFAULT_LOGIN_PAGE_CONFIG)
  );
  const [draftConfig, setDraftConfig] = useState<LoginPageConfig>(() =>
    mergeLoginPageConfig(DEFAULT_LOGIN_PAGE_CONFIG)
  );
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [isCustomized, setIsCustomized] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeSection, setActiveSection] = useState<EditorSection>('layout');
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>('desktop');
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false);
  const [iconPickerFeatureId, setIconPickerFeatureId] = useState<string | null>(null);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const faviconInputRef = useRef<HTMLInputElement>(null);
  const illustrationInputRef = useRef<HTMLInputElement>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        config: Partial<LoginPageConfig>;
        updatedAt: string | null;
        isCustomized: boolean;
      }>('/api/super-admin/login-page-config');
      const merged = mergeLoginPageConfig(data.config);
      setPublishedConfig(merged);
      setDraftConfig(merged);
      setUpdatedAt(data.updatedAt || null);
      setIsCustomized(Boolean(data.isCustomized));
    } catch (err) {
      addToast(
        'error',
        'Load Failed',
        err instanceof ApiError ? err.message : 'Unable to load login page configuration.'
      );
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const isDirty = useMemo(
    () => JSON.stringify(draftConfig) !== JSON.stringify(publishedConfig),
    [draftConfig, publishedConfig]
  );

  const updateDraft = useCallback((patch: Partial<LoginPageConfig>) => {
    setDraftConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const updateColor = useCallback((key: keyof LoginPageColorSettings, value: string) => {
    setDraftConfig((prev) => ({
      ...prev,
      colors: {
        ...prev.colors,
        [key]: value,
      },
    }));
  }, []);

  const handleSaveChanges = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{
        config: Partial<LoginPageConfig>;
        updatedAt: string | null;
        isCustomized: boolean;
        message: string;
      }>('/api/super-admin/login-page-config', {
        method: 'PUT',
        body: JSON.stringify({ config: draftConfig }),
      });
      const merged = mergeLoginPageConfig(res.config);
      setPublishedConfig(merged);
      setDraftConfig(merged);
      setUpdatedAt(res.updatedAt || null);
      setIsCustomized(Boolean(res.isCustomized));
      await reloadLoginConfig();
      addToast('success', 'Published', res.message || 'Login page customization saved and published.');
    } catch (err) {
      addToast(
        'error',
        'Save Failed',
        err instanceof ApiError ? err.message : 'Failed to save login page customization.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{
        config: Partial<LoginPageConfig>;
        updatedAt: string | null;
        isCustomized: boolean;
        message: string;
      }>('/api/super-admin/login-page-config/reset', {
        method: 'POST',
      });
      const merged = mergeLoginPageConfig(res.config);
      setPublishedConfig(merged);
      setDraftConfig(merged);
      setUpdatedAt(null);
      setIsCustomized(false);
      await reloadLoginConfig();
      addToast('success', 'Reset Complete', res.message || 'Login page restored to defaults.');
    } catch (err) {
      addToast(
        'error',
        'Reset Failed',
        err instanceof ApiError ? err.message : 'Failed to reset login page configuration.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUri = await readValidatedImageFile(file, 'logo');
      updateDraft({ logoUrl: dataUri, showLogo: true });
      addToast('success', 'Logo Ready', 'Preview updated. Click "Save Changes" to publish.');
    } catch (err) {
      addToast('error', 'Invalid Logo', err instanceof Error ? err.message : 'Could not load logo.');
    }
  };

  const handleUploadFavicon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUri = await readValidatedImageFile(file, 'favicon');
      updateDraft({ faviconUrl: dataUri });
      addToast('success', 'Favicon Ready', 'Click "Save Changes" to apply browser favicon.');
    } catch (err) {
      addToast('error', 'Invalid Favicon', err instanceof Error ? err.message : 'Could not load favicon.');
    }
  };

  const handleUploadIllustration = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUri = await readValidatedImageFile(file, 'illustration');
      updateDraft({ customImageUrl: dataUri, showCustomImage: true });
      addToast('success', 'Image Ready', 'Preview updated. Click "Save Changes" to publish.');
    } catch (err) {
      addToast('error', 'Unsupported Image', err instanceof Error ? err.message : 'Could not load image.');
    }
  };

  // Feature Highlights Handlers
  const handleAddFeature = () => {
    const item = createNewFeatureItem(draftConfig.colors.featureIconColor);
    updateDraft({ features: [...draftConfig.features, item], showFeatures: true });
  };

  const handleUpdateFeature = (id: string, patch: Partial<LoginFeatureItem>) => {
    updateDraft({
      features: draftConfig.features.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    });
  };

  const handleDeleteFeature = (id: string) => {
    updateDraft({
      features: draftConfig.features.filter((f) => f.id !== id),
    });
  };

  const handleMoveFeature = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= draftConfig.features.length) return;
    const next = [...draftConfig.features];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    updateDraft({ features: next });
  };

  const availableImagePlacements = useMemo<Array<{ value: LoginImagePlacement; label: string; hint: string }>>(() => {
    if (draftConfig.layout === 'centered') {
      return [
        { value: 'above_form', label: 'Above Login Form', hint: 'Inside the top of the login card' },
        { value: 'left_panel', label: 'Centered Above Card', hint: 'Displayed neatly above the login card' },
        { value: 'background', label: 'Full Page Background', hint: 'Behind the centered login card' },
      ];
    }
    if (draftConfig.layout === 'image') {
      return [
        { value: 'left_panel', label: 'Showcase Panel', hint: 'Displayed inside the visual side panel' },
        { value: 'above_form', label: 'Above Login Form', hint: 'Inside the top of the login card' },
        { value: 'background', label: 'Page Background', hint: 'Full-screen background behind panels' },
      ];
    }
    return [
      { value: 'left_panel', label: 'Left Branding Panel', hint: 'Below heading inside dark/brand panel' },
      { value: 'right_panel', label: 'Right Panel (Below Card)', hint: 'Centered beneath the login card' },
      { value: 'above_form', label: 'Above Login Form', hint: 'Header banner inside the login card' },
      { value: 'background', label: 'Page Background', hint: 'Behind the right login container' },
    ];
  }, [draftConfig.layout]);

  const handleLayoutSelect = (nextLayout: LoginPageLayout) => {
    const patch: Partial<LoginPageConfig> = { layout: nextLayout };
    if (nextLayout === 'image' && draftConfig.customImageUrl && !draftConfig.showCustomImage) {
      patch.showCustomImage = true;
    }
    if (nextLayout === 'image' && draftConfig.imagePlacement === 'right_panel') {
      patch.imagePlacement = 'left_panel';
    }
    updateDraft(patch);
  };

  const renderAlignmentSelector = (
    value: LoginTextAlignment,
    onChange: (align: LoginTextAlignment) => void,
    label: string
  ) => (
    <div>
      <label className="block text-[11px] font-semibold text-slate-700 mb-1">{label}</label>
      <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
        {(
          [
            { key: 'left', icon: AlignLeft, title: 'Left' },
            { key: 'center', icon: AlignCenter, title: 'Center' },
            { key: 'right', icon: AlignRight, title: 'Right' },
          ] as const
        ).map((opt) => {
          const Icon = opt.icon;
          const active = value === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => onChange(opt.key)}
              title={opt.title}
              className={`px-2.5 py-1.5 text-xs inline-flex items-center gap-1 transition-colors cursor-pointer ${
                active
                  ? 'bg-blue-700 text-white font-semibold'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderColorInput = (token: ColorTokenDef) => {
    const val = draftConfig.colors[token.key];
    return (
      <div key={token.key} className="p-2.5 border border-slate-200 rounded-md bg-slate-50/60 space-y-1.5">
        <div>
          <label className="block text-xs font-semibold text-slate-800">{token.label}</label>
          <p className="text-[11px] text-slate-500">{token.hint}</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(val) ? val : '#1d4ed8'}
            onChange={(e) => updateColor(token.key, e.target.value)}
            aria-label={token.label}
            className="w-8 h-8 p-0.5 border border-slate-300 rounded bg-white cursor-pointer shrink-0"
          />
          <input
            type="text"
            value={val}
            onChange={(e) => {
              const next = e.target.value.trim();
              if (/^#[0-9a-fA-F]{0,6}$/.test(next)) {
                updateColor(token.key, next);
              }
            }}
            onBlur={() => {
              if (!/^#[0-9a-fA-F]{6}$/.test(val)) {
                updateColor(token.key, DEFAULT_LOGIN_PAGE_CONFIG.colors[token.key]);
              }
            }}
            className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
          />
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-sm text-slate-500">
        Loading login page customization settings...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Action & Status Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-slate-900">
              Public Login Page Customization &amp; Branding
            </h2>
            {isDirty ? (
              <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                Draft Modified (Unpublished)
              </span>
            ) : isCustomized ? (
              <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                Custom Branding Active
              </span>
            ) : (
              <span className="text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                Default Template
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Configure layout, logos, browser title &amp; favicon, optional promotional content, feature highlights, illustrations, and colors. Changes stay in draft preview until you click Save Changes.
            {updatedAt ? ` Last published: ${new Date(updatedAt).toLocaleString()}.` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setFullPreviewOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            Preview Changes
          </button>
          <button
            type="button"
            onClick={handleResetToDefault}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            Reset to Default
          </button>
          <button
            type="button"
            onClick={handleSaveChanges}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5 shrink-0" />
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* Main Split Editor + Live Preview */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* Left: Structured Editor Controls */}
        <div className="xl:col-span-6 space-y-4">
          {/* Editor Section Pills/Tabs */}
          <div className="bg-white border border-slate-200 rounded-lg p-1.5 grid grid-cols-3 sm:grid-cols-6 gap-1">
            {(
              [
                { id: 'layout', label: 'Layout', icon: Layout },
                { id: 'branding', label: 'Branding', icon: Globe },
                { id: 'content', label: 'Content', icon: Sparkles },
                { id: 'image', label: 'Image', icon: ImageIcon },
                { id: 'colors', label: 'Colors', icon: Palette },
                { id: 'form', label: 'Form', icon: FileText },
              ] as const
            ).map((sec) => {
              const Icon = sec.icon;
              const active = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-blue-700 text-white font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{sec.label}</span>
                </button>
              );
            })}
          </div>

          {/* SECTION 1: LAYOUT & ELEMENT VISIBILITY */}
          {activeSection === 'layout' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Login Page Layout Structure</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select how the public sign-in portal is arranged. Changing layout automatically adjusts available image and panel controls.
                  </p>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  {(
                    [
                      {
                        id: 'split',
                        title: 'Split Screen',
                        desc: 'Left branding & features panel, right login card',
                        icon: Columns,
                      },
                      {
                        id: 'centered',
                        title: 'Centered Card',
                        desc: 'Focused centered card with optional header & features',
                        icon: Square,
                      },
                      {
                        id: 'image',
                        title: 'Image-Based',
                        desc: 'Dedicated custom illustration showcase beside login card',
                        icon: ImageIcon,
                      },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const selected = draftConfig.layout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleLayoutSelect(opt.id)}
                        className={`text-left p-3.5 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'border-blue-700 bg-blue-50/70'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <Icon
                            className={`w-4 h-4 ${selected ? 'text-blue-700' : 'text-slate-500'}`}
                          />
                          {selected && <Check className="w-4 h-4 text-blue-700" />}
                        </div>
                        <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                        <p className="text-[11px] text-slate-500 mt-1 leading-snug">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {draftConfig.layout === 'image' && (
                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">Showcase Image Position</p>
                      <p className="text-[11px] text-slate-500">
                        Choose which side displays the custom visual showcase panel.
                      </p>
                    </div>
                    <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
                      <button
                        type="button"
                        onClick={() => updateDraft({ imageLayoutSide: 'left' })}
                        className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          draftConfig.imageLayoutSide === 'left'
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Image Left
                      </button>
                      <button
                        type="button"
                        onClick={() => updateDraft({ imageLayoutSide: 'right' })}
                        className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
                          draftConfig.imageLayoutSide === 'right'
                            ? 'bg-blue-700 text-white'
                            : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        Image Right
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Optional Elements Visibility
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every promotional and branding block is optional. Hidden elements collapse completely without leaving blank space.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-2.5">
                  {(
                    [
                      { key: 'showLogo', label: 'Platform Logo' },
                      { key: 'showPlatformName', label: 'Platform Name' },
                      { key: 'showMainHeading', label: 'Main Heading' },
                      { key: 'showDescriptionText', label: 'Description Text' },
                      { key: 'showFeatures', label: 'Features Section' },
                      { key: 'showCustomImage', label: 'Custom Illustration' },
                      { key: 'showFooter', label: 'Form Footer Notice' },
                    ] as const
                  ).map((item) => {
                    const enabled = Boolean(draftConfig[item.key]);
                    return (
                      <label
                        key={item.key}
                        className={`flex items-center justify-between px-3 py-2.5 rounded-md border text-xs cursor-pointer ${
                          enabled
                            ? 'border-blue-200 bg-blue-50/40 text-slate-900 font-medium'
                            : 'border-slate-200 bg-slate-50 text-slate-500'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          {enabled ? (
                            <Eye className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          {item.label}
                        </span>
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => updateDraft({ [item.key]: e.target.checked })}
                          className="rounded border-slate-300 text-blue-700"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 2: PLATFORM & BROWSER BRANDING */}
          {activeSection === 'branding' && (
            <div className="space-y-4">
              {/* Platform Name */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Platform Name</h3>
                    <p className="text-xs text-slate-500">
                      Text-based brand title shown alongside or instead of a logo.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftConfig.showPlatformName}
                      onChange={(e) => updateDraft({ showPlatformName: e.target.checked })}
                    />
                    Show Name
                  </label>
                </div>

                <input
                  type="text"
                  value={draftConfig.platformName}
                  onChange={(e) => updateDraft({ platformName: e.target.value })}
                  placeholder="e.g., EduManage SaaS"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              {/* Platform Logo */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Platform Logo</h3>
                    <p className="text-xs text-slate-500">
                      Upload PNG, JPG, SVG, or WebP (max 650 KB). Disable to hide logo completely.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftConfig.showLogo}
                      onChange={(e) => updateDraft({ showLogo: e.target.checked })}
                    />
                    Show Logo
                  </label>
                </div>

                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg"
                  onChange={handleUploadLogo}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center gap-4 p-3.5 border border-slate-200 rounded-md bg-slate-50/60">
                  {draftConfig.logoUrl ? (
                    <img
                      src={draftConfig.logoUrl}
                      alt="Uploaded platform logo"
                      className="h-14 w-auto max-w-[160px] object-contain rounded border border-slate-200 bg-white p-1"
                    />
                  ) : (
                    <div className="h-14 w-14 rounded border border-dashed border-slate-300 bg-white flex items-center justify-center text-[11px] text-slate-400 text-center px-1">
                      Default Icon
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {draftConfig.logoUrl ? 'Replace Logo' : 'Upload Logo'}
                    </button>
                    {draftConfig.logoUrl && (
                      <button
                        type="button"
                        onClick={() => updateDraft({ logoUrl: '' })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove Logo
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Logo Height ({draftConfig.logoSizePx}px)
                    </label>
                    <input
                      type="range"
                      min={24}
                      max={120}
                      step={2}
                      value={draftConfig.logoSizePx}
                      onChange={(e) => updateDraft({ logoSizePx: Number(e.target.value) })}
                      className="w-full accent-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Aspect Ratio Mode
                    </label>
                    <select
                      value={draftConfig.logoAspect || 'square'}
                      onChange={(e) => updateDraft({ logoAspect: e.target.value as LoginLogoAspect })}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                    >
                      <option value="square">Square (1:1)</option>
                      <option value="landscape">Wide Banner (2.2:1)</option>
                      <option value="auto">Natural Auto Width</option>
                    </select>
                  </div>
                  {renderAlignmentSelector(
                    draftConfig.logoAlignment,
                    (align) => updateDraft({ logoAlignment: align }),
                    'Header Alignment'
                  )}
                </div>
              </div>

              {/* Browser Tab & Favicon */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Browser Title &amp; Favicon Branding
                  </h3>
                  <p className="text-xs text-slate-500">
                    Customize the browser tab icon and titles shown on the login screen and signed-in portal.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Login Page Browser Title
                    </label>
                    <input
                      type="text"
                      value={draftConfig.loginPageTitle}
                      onChange={(e) => updateDraft({ loginPageTitle: e.target.value })}
                      placeholder="Sign In — EduManage SaaS"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Platform Tab Title (Signed-In)
                    </label>
                    <input
                      type="text"
                      value={draftConfig.platformTabTitle}
                      onChange={(e) => updateDraft({ platformTabTitle: e.target.value })}
                      placeholder="EduManage SaaS"
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <input
                  ref={faviconInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.png,.jpg,.jpeg,.webp,.svg,.ico"
                  onChange={handleUploadFavicon}
                  className="hidden"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 p-3 border border-slate-200 rounded-md bg-slate-50/60">
                  <div className="flex items-center gap-3">
                    {draftConfig.faviconUrl ? (
                      <img
                        src={draftConfig.faviconUrl}
                        alt="Favicon preview"
                        className="w-8 h-8 object-contain rounded border border-slate-200 bg-white p-0.5"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded border border-dashed border-slate-300 bg-white flex items-center justify-center text-[10px] text-slate-400">
                        ICO
                      </div>
                    )}
                    <div>
                      <p className="text-xs font-semibold text-slate-800">Browser Favicon</p>
                      <p className="text-[11px] text-slate-500">
                        PNG, SVG, ICO, JPG, or WebP (max 200 KB)
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => faviconInputRef.current?.click()}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                    >
                      {draftConfig.faviconUrl ? 'Replace Favicon' : 'Upload Favicon'}
                    </button>
                    {draftConfig.faviconUrl && (
                      <button
                        type="button"
                        onClick={() => updateDraft({ faviconUrl: '' })}
                        className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: PROMOTIONAL CONTENT & FEATURE HIGHLIGHTS */}
          {activeSection === 'content' && (
            <div className="space-y-4">
              {/* Heading & Description */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Promotional Heading &amp; Description
                  </h3>
                  <p className="text-xs text-slate-500">
                    Optional headline and sub-copy rendered inside the branding panel (or above the centered card).
                  </p>
                </div>

                {/* Main Heading */}
                <div className="p-3.5 border border-slate-200 rounded-md space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800">Main Heading</label>
                    <div className="flex items-center gap-3">
                      {renderAlignmentSelector(
                        draftConfig.headingAlignment,
                        (align) => updateDraft({ headingAlignment: align }),
                        ''
                      )}
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draftConfig.showMainHeading}
                          onChange={(e) => updateDraft({ showMainHeading: e.target.checked })}
                        />
                        Visible
                      </label>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={draftConfig.mainHeading}
                    onChange={(e) => updateDraft({ mainHeading: e.target.value })}
                    placeholder="Enter promotional headline..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>

                {/* Description Text */}
                <div className="p-3.5 border border-slate-200 rounded-md space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800">Description Text</label>
                    <div className="flex items-center gap-3">
                      {renderAlignmentSelector(
                        draftConfig.descriptionAlignment,
                        (align) => updateDraft({ descriptionAlignment: align }),
                        ''
                      )}
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draftConfig.showDescriptionText}
                          onChange={(e) => updateDraft({ showDescriptionText: e.target.checked })}
                        />
                        Visible
                      </label>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={draftConfig.descriptionText}
                    onChange={(e) => updateDraft({ descriptionText: e.target.value })}
                    placeholder="Describe your education platform portal..."
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>

                {/* Bottom Branding Panel Footer Text */}
                <div className="p-3.5 border border-slate-200 rounded-md space-y-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-800 block">
                      Login Panel Footer Text
                    </label>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Displayed along the bottom wave of the login branding panel. Leave empty to hide.
                    </p>
                  </div>
                  <input
                    type="text"
                    maxLength={160}
                    value={draftConfig.panelFooterText ?? ''}
                    onChange={(e) => updateDraft({ panelFooterText: e.target.value })}
                    placeholder="Building a Smarter Education Future"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Dynamic Feature Highlights */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Feature Highlights ({draftConfig.features.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Add, edit, disable, reorder, or delete feature highlights. Section collapses automatically if empty or hidden.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draftConfig.showFeatures}
                        onChange={(e) => updateDraft({ showFeatures: e.target.checked })}
                      />
                      Show Section
                    </label>
                    <button
                      type="button"
                      onClick={handleAddFeature}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Feature
                    </button>
                  </div>
                </div>

                {draftConfig.features.length === 0 ? (
                  <div className="p-6 border border-dashed border-slate-300 rounded-md text-center text-xs text-slate-500">
                    No feature highlights configured. The features block will be cleanly omitted from the login page.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {draftConfig.features.map((feat, idx) => (
                      <div
                        key={feat.id}
                        className={`p-3.5 rounded-lg border space-y-3 ${
                          feat.enabled
                            ? 'border-slate-200 bg-slate-50/60'
                            : 'border-slate-200 bg-slate-100/70 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setIconPickerFeatureId(
                                  iconPickerFeatureId === feat.id ? null : feat.id
                                )
                              }
                              title="Choose icon"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                            >
                              {renderLoginFeatureIcon(
                                feat.icon,
                                feat.iconColor || draftConfig.colors.featureIconColor,
                                'w-4 h-4'
                              )}
                              <span className="text-[11px] text-slate-700">Icon</span>
                            </button>

                            <input
                              type="color"
                              value={feat.iconColor || draftConfig.colors.featureIconColor}
                              onChange={(e) =>
                                handleUpdateFeature(feat.id, { iconColor: e.target.value })
                              }
                              title="Feature icon color"
                              className="w-7 h-7 p-0.5 border border-slate-300 rounded bg-white cursor-pointer"
                            />

                            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 ml-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={feat.enabled}
                                onChange={(e) =>
                                  handleUpdateFeature(feat.id, { enabled: e.target.checked })
                                }
                              />
                              Enabled
                            </label>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveFeature(idx, -1)}
                              disabled={idx === 0}
                              title="Move Up"
                              className="p-1.5 text-slate-600 hover:bg-white rounded border border-transparent hover:border-slate-200 disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveFeature(idx, 1)}
                              disabled={idx === draftConfig.features.length - 1}
                              title="Move Down"
                              className="p-1.5 text-slate-600 hover:bg-white rounded border border-transparent hover:border-slate-200 disabled:opacity-35 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFeature(feat.id)}
                              title="Delete Feature"
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded border border-transparent hover:border-red-200 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {iconPickerFeatureId === feat.id && (
                          <div className="p-2.5 bg-white border border-slate-200 rounded-md grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                            {LOGIN_FEATURE_ICON_OPTIONS.map((opt) => {
                              const Icon = opt.icon;
                              const isCurrent = feat.icon === opt.name;
                              return (
                                <button
                                  key={opt.name}
                                  type="button"
                                  title={opt.label}
                                  onClick={() => {
                                    handleUpdateFeature(feat.id, {
                                      icon: opt.name as LoginFeatureIconName,
                                    });
                                    setIconPickerFeatureId(null);
                                  }}
                                  className={`p-2 rounded flex items-center justify-center border cursor-pointer ${
                                    isCurrent
                                      ? 'border-blue-700 bg-blue-50 text-blue-700'
                                      : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                                  }`}
                                >
                                  <Icon className="w-4 h-4" />
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div className="space-y-2">
                          <input
                            type="text"
                            value={feat.title}
                            onChange={(e) => handleUpdateFeature(feat.id, { title: e.target.value })}
                            placeholder="Feature title..."
                            className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded bg-white"
                          />
                          <textarea
                            rows={2}
                            value={feat.description}
                            onChange={(e) =>
                              handleUpdateFeature(feat.id, { description: e.target.value })
                            }
                            placeholder="Feature description..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SECTION 4: CUSTOM IMAGE / ILLUSTRATION */}
          {activeSection === 'image' && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Custom Image / Illustration Upload
                  </h3>
                  <p className="text-xs text-slate-500">
                    Upload PNG, JPG/JPEG, or WebP (max 1.5 MB). If hidden or empty, no placeholder container is rendered.
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftConfig.showCustomImage}
                    onChange={(e) => updateDraft({ showCustomImage: e.target.checked })}
                  />
                  Show Image
                </label>
              </div>

              <input
                ref={illustrationInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                onChange={handleUploadIllustration}
                className="hidden"
              />

              <div className="p-4 border border-slate-200 rounded-md bg-slate-50/60 space-y-3">
                {draftConfig.customImageUrl ? (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <img
                      src={draftConfig.customImageUrl}
                      alt="Custom login illustration preview"
                      className="h-24 w-36 object-contain rounded border border-slate-200 bg-white p-1 shrink-0"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => illustrationInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Replace Image
                      </button>
                      <button
                        type="button"
                        onClick={() => updateDraft({ customImageUrl: '', showCustomImage: false })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove Image
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 text-center space-y-2 border border-dashed border-slate-300 rounded-md bg-white">
                    <ImageIcon className="w-7 h-7 text-slate-400" />
                    <p className="text-xs text-slate-600 font-medium">
                      No custom illustration uploaded
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Supports PNG, JPG, JPEG, and WebP up to 1.5 MB
                    </p>
                    <button
                      type="button"
                      onClick={() => illustrationInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Illustration
                    </button>
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Image Placement
                  </label>
                  <select
                    value={draftConfig.imagePlacement || 'left_panel'}
                    onChange={(e) =>
                      updateDraft({ imagePlacement: e.target.value as LoginImagePlacement })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {availableImagePlacements.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label} — {p.hint}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Image Display Mode (Fit)
                  </label>
                  <select
                    value={draftConfig.imageFit || 'contain'}
                    onChange={(e) => updateDraft({ imageFit: e.target.value as LoginImageFit })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="contain">Contain (Full image visible)</option>
                    <option value="cover">Cover (Fill frame cleanly)</option>
                    <option value="scale-down">Scale Down</option>
                    <option value="fill">Stretch Fill</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Image Width (e.g., 100%, 360px, auto)
                  </label>
                  <input
                    type="text"
                    value={draftConfig.imageWidth}
                    onChange={(e) => updateDraft({ imageWidth: e.target.value })}
                    placeholder="100%"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Image Height (e.g., 220px, 340px, auto)
                  </label>
                  <input
                    type="text"
                    value={draftConfig.imageHeight}
                    onChange={(e) => updateDraft({ imageHeight: e.target.value })}
                    placeholder="220px"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  {renderAlignmentSelector(
                    draftConfig.imageAlignment,
                    (align) => updateDraft({ imageAlignment: align }),
                    'Image Alignment'
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Image Container Background
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={
                        /^#[0-9a-fA-F]{6}$/.test(draftConfig.imageContainerBg)
                          ? draftConfig.imageContainerBg
                          : '#0f172a'
                      }
                      onChange={(e) => updateDraft({ imageContainerBg: e.target.value })}
                      className="w-8 h-8 p-0.5 border border-slate-300 rounded bg-white cursor-pointer"
                    />
                    <input
                      type="text"
                      value={draftConfig.imageContainerBg}
                      onChange={(e) => {
                        const v = e.target.value.trim();
                        if (/^#[0-9a-fA-F]{0,6}$/.test(v)) {
                          updateDraft({ imageContainerBg: v });
                        }
                      }}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 5: GRANULAR COLOR & VISUAL STYLING */}
          {activeSection === 'colors' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Left / Branding Panel Colors
                    </h3>
                    <p className="text-xs text-slate-500">
                      Customize background, heading, description, and feature highlight colors.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        colors: {
                          ...prev.colors,
                          panelBgColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.panelBgColor,
                          headingColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.headingColor,
                          descriptionColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.descriptionColor,
                          featureTitleColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.featureTitleColor,
                          featureDescriptionColor:
                            DEFAULT_LOGIN_PAGE_CONFIG.colors.featureDescriptionColor,
                          featureIconColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.featureIconColor,
                        },
                      }))
                    }
                    className="text-xs text-slate-600 hover:text-slate-900 border border-slate-200 px-2.5 py-1 rounded cursor-pointer"
                  >
                    Reset Panel
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  {PANEL_COLOR_FIELDS.map(renderColorInput)}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Login Form &amp; Page Colors
                    </h3>
                    <p className="text-xs text-slate-500">
                      Customize page backdrop, login card surface, labels, inputs, and sign-in button.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftConfig((prev) => ({
                        ...prev,
                        colors: {
                          ...prev.colors,
                          pageBgColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.pageBgColor,
                          cardBgColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.cardBgColor,
                          formHeadingColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.formHeadingColor,
                          labelColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.labelColor,
                          inputBgColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.inputBgColor,
                          inputBorderColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.inputBorderColor,
                          buttonBgColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.buttonBgColor,
                          buttonTextColor: DEFAULT_LOGIN_PAGE_CONFIG.colors.buttonTextColor,
                        },
                      }))
                    }
                    className="text-xs text-slate-600 hover:text-slate-900 border border-slate-200 px-2.5 py-1 rounded cursor-pointer"
                  >
                    Reset Form
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  {FORM_COLOR_FIELDS.map(renderColorInput)}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Additional Element Colors</h3>
                  <p className="text-xs text-slate-500">Dividers, accent checks, and card outlines.</p>
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  {EXTRA_COLOR_FIELDS.map(renderColorInput)}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 6: LOGIN FORM LABELS & FOOTER */}
          {activeSection === 'form' && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Login Form Copy &amp; Footer Configuration
                </h3>
                <p className="text-xs text-slate-500">
                  Customize text labels, placeholders, submit button copy, and footer info. Core authentication inputs and validation remain protected.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Login Form Title
                  </label>
                  <input
                    type="text"
                    value={draftConfig.formTitle}
                    onChange={(e) => updateDraft({ formTitle: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Sign In Button Text
                  </label>
                  <input
                    type="text"
                    value={draftConfig.submitButtonText}
                    onChange={(e) => updateDraft({ submitButtonText: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Login Form Subtitle
                </label>
                <input
                  type="text"
                  value={draftConfig.formSubtitle}
                  onChange={(e) => updateDraft({ formSubtitle: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Field Label
                  </label>
                  <input
                    type="text"
                    value={draftConfig.emailLabel}
                    onChange={(e) => updateDraft({ emailLabel: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Placeholder
                  </label>
                  <input
                    type="text"
                    value={draftConfig.emailPlaceholder}
                    onChange={(e) => updateDraft({ emailPlaceholder: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Field Label
                  </label>
                  <input
                    type="text"
                    value={draftConfig.passwordLabel}
                    onChange={(e) => updateDraft({ passwordLabel: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password Placeholder
                  </label>
                  <input
                    type="text"
                    value={draftConfig.passwordPlaceholder}
                    onChange={(e) => updateDraft({ passwordPlaceholder: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Remember Me Label
                </label>
                <input
                  type="text"
                  value={draftConfig.rememberMeText}
                  onChange={(e) => updateDraft({ rememberMeText: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">
                    Footer Information Notice
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draftConfig.showFooter}
                      onChange={(e) => updateDraft({ showFooter: e.target.checked })}
                    />
                    Show Footer
                  </label>
                </div>
                <textarea
                  rows={2}
                  value={draftConfig.footerText}
                  onChange={(e) => updateDraft({ footerText: e.target.value })}
                  placeholder="Optional footer guidance text..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}
        </div>

        {/* Right: Sticky Real-Time Preview with Desktop / Tablet / Mobile Viewports */}
        <div className="xl:col-span-6 xl:sticky xl:top-20 space-y-3">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-blue-700 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">
                  Real-Time Draft Preview
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
                  {(
                    [
                      { id: 'desktop', label: 'Desktop', icon: Monitor },
                      { id: 'tablet', label: 'Tablet', icon: Tablet },
                      { id: 'mobile', label: 'Mobile', icon: Smartphone },
                    ] as const
                  ).map((vp) => {
                    const Icon = vp.icon;
                    const active = previewViewport === vp.id;
                    return (
                      <button
                        key={vp.id}
                        type="button"
                        onClick={() => setPreviewViewport(vp.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-blue-700 shadow-sm font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        <span>{vp.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Browser Tab Bar Preview */}
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
              {draftConfig.faviconUrl ? (
                <img
                  src={draftConfig.faviconUrl}
                  alt="Tab icon"
                  className="w-3.5 h-3.5 object-contain shrink-0"
                />
              ) : (
                <Globe className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span className="truncate font-medium">
                {draftConfig.loginPageTitle || draftConfig.platformName || 'EduManage SaaS'}
              </span>
            </div>

            {/* Viewport Constrained Preview Container */}
            <div className="bg-slate-200/70 border border-slate-300 rounded-lg p-3 overflow-x-auto flex justify-center">
              <div
                className="rounded-md overflow-hidden border border-slate-300 shadow-sm bg-white transition-all duration-200 w-full"
                style={{
                  maxWidth:
                    previewViewport === 'mobile'
                      ? '375px'
                      : previewViewport === 'tablet'
                        ? '768px'
                        : '100%',
                }}
              >
                <LoginPageRenderer
                  config={draftConfig}
                  isPreview={true}
                  forceViewport={previewViewport}
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-500">
              Draft edits update this preview instantly without affecting live users until you click <strong>Save Changes</strong>.
            </p>
          </div>
        </div>
      </div>

      {/* Full-Screen Interactive Preview Modal */}
      {fullPreviewOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex flex-col">
          <div className="bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold text-slate-900">
                Full Login Page Preview
              </span>
              <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
                {(
                  [
                    { id: 'desktop', label: 'Desktop', icon: Monitor },
                    { id: 'tablet', label: 'Tablet', icon: Tablet },
                    { id: 'mobile', label: 'Mobile', icon: Smartphone },
                  ] as const
                ).map((vp) => {
                  const Icon = vp.icon;
                  const active = previewViewport === vp.id;
                  return (
                    <button
                      key={vp.id}
                      type="button"
                      onClick={() => setPreviewViewport(vp.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                        active ? 'bg-white text-blue-700 shadow-sm font-semibold' : 'text-slate-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {vp.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveChanges}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                onClick={() => setFullPreviewOpen(false)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Close Preview
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-4 sm:p-6 flex justify-center items-start bg-slate-900/40">
            <div
              className="w-full rounded-lg overflow-hidden shadow-2xl border border-slate-700/40 bg-white"
              style={{
                maxWidth:
                  previewViewport === 'mobile'
                    ? '390px'
                    : previewViewport === 'tablet'
                      ? '768px'
                      : '1320px',
              }}
            >
              <LoginPageRenderer
                config={draftConfig}
                isPreview={true}
                forceViewport={previewViewport}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
