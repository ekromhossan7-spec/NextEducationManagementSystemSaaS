'use client';

import React, { useEffect, useState } from 'react';
import { GraduationCap, KeyRound } from 'lucide-react';
import defaultAcademicCampusImg from '../../assets/images/login_academic_campus_1797075415615.jpg';
import { renderLoginFeatureIcon } from '../../lib/loginPageDefaults';
import type { LoginPageConfig, LoginTextAlignment } from '../../types/index';

export type AuthMode = 'login' | 'setup';
export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

interface LoginPageRendererProps {
  config: LoginPageConfig;
  isPreview?: boolean;
  forceViewport?: PreviewViewport;
  needsSuperAdminSetup?: boolean;
  mode?: AuthMode;
  onSwitchMode?: (next: AuthMode) => void;
  loginEmail?: string;
  onLoginEmailChange?: (val: string) => void;
  loginPassword?: string;
  onLoginPasswordChange?: (val: string) => void;
  rememberSession?: boolean;
  onRememberSessionChange?: (val: boolean) => void;
  onSubmitLogin?: (e: React.FormEvent) => void;
  setupFullName?: string;
  onSetupFullNameChange?: (val: string) => void;
  setupEmail?: string;
  onSetupEmailChange?: (val: string) => void;
  setupPassword?: string;
  onSetupPasswordChange?: (val: string) => void;
  setupConfirmPassword?: string;
  onSetupConfirmPasswordChange?: (val: string) => void;
  onSubmitSetup?: (e: React.FormEvent) => void;
  submitting?: boolean;
  errorMsg?: string;
}

const DEFAULT_ACADEMIC_IMG_SRC =
  typeof defaultAcademicCampusImg === 'string'
    ? defaultAcademicCampusImg
    : defaultAcademicCampusImg.src;

function getJustifyClass(align: LoginTextAlignment): string {
  if (align === 'center') return 'justify-center';
  if (align === 'right') return 'justify-end';
  return 'justify-start';
}

function getTextAlignClass(align: LoginTextAlignment): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  if (!hex || typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return null;
}

function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return `rgba(0, 58, 140, ${alpha})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function shiftHexColor(hex: string, delta: number): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return hex;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const r = clamp(rgb.r + delta);
  const g = clamp(rgb.g + delta);
  const b = clamp(rgb.b + delta);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function mixHexColor(hex: string, targetHex: string, weight: number): string {
  const a = parseHexColor(hex);
  const b = parseHexColor(targetHex);
  if (!a || !b) return hex;
  const w = Math.max(0, Math.min(1, weight));
  const r = Math.round(a.r * (1 - w) + b.r * w);
  const g = Math.round(a.g * (1 - w) + b.g * w);
  const bl = Math.round(a.b * (1 - w) + b.b * w);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function getPanelPalette(panelBgColor: string) {
  const base = parseHexColor(panelBgColor) ? panelBgColor.trim() : '#003a8c';
  return {
    dark: mixHexColor(base, '#000000', 0.28),
    mid: base,
    bright: mixHexColor(base, '#ffffff', 0.14),
    waveDeep: mixHexColor(base, '#000000', 0.18),
    waveMid: mixHexColor(base, '#ffffff', 0.1),
  };
}

function getRightPanelBackground(pageBgColor: string): {
  cssBackground: string;
  curveTopColor: string;
  curveBottomColor: string;
} {
  const normalized = (pageBgColor || '').trim().toLowerCase();
  const isDefaultLight =
    !normalized ||
    normalized === '#f8fafc' ||
    normalized === '#ebf4fe' ||
    normalized === '#eef6ff';

  if (isDefaultLight) {
    return {
      cssBackground: 'linear-gradient(145deg, #eef6ff 0%, #e4f1fe 52%, #d3e9fd 100%)',
      curveTopColor: '#edf5ff',
      curveBottomColor: '#e2f0fe',
    };
  }

  return {
    cssBackground: `linear-gradient(145deg, ${pageBgColor} 0%, ${shiftHexColor(pageBgColor, -8)} 100%)`,
    curveTopColor: pageBgColor,
    curveBottomColor: shiftHexColor(pageBgColor, -5),
  };
}

export function LoginPageRenderer({
  config,
  isPreview = false,
  forceViewport,
  needsSuperAdminSetup = false,
  mode = 'login',
  onSwitchMode,
  loginEmail,
  onLoginEmailChange,
  loginPassword,
  onLoginPasswordChange,
  rememberSession,
  onRememberSessionChange,
  onSubmitLogin,
  setupFullName = '',
  onSetupFullNameChange,
  setupEmail = '',
  onSetupEmailChange,
  setupPassword = '',
  onSetupPasswordChange,
  setupConfirmPassword = '',
  onSetupConfirmPasswordChange,
  onSubmitSetup,
  submitting = false,
  errorMsg = '',
}: LoginPageRendererProps) {
  const [previewEmail, setPreviewEmail] = useState('admin@institution.edu');
  const [previewPassword, setPreviewPassword] = useState('••••••••');
  const [previewRemember, setPreviewRemember] = useState(true);
  const [previewNotice, setPreviewNotice] = useState('');

  const [logoLoadError, setLogoLoadError] = useState(false);
  const [customImgLoadError, setCustomImgLoadError] = useState(false);

  useEffect(() => {
    setLogoLoadError(false);
  }, [config.logoUrl]);

  useEffect(() => {
    setCustomImgLoadError(false);
  }, [config.customImageUrl]);

  const emailValue = isPreview ? previewEmail : (loginEmail ?? '');
  const passwordValue = isPreview ? previewPassword : (loginPassword ?? '');
  const rememberValue = isPreview ? previewRemember : (rememberSession ?? true);

  const handleFormSubmit = (e: React.FormEvent) => {
    if (isPreview) {
      e.preventDefault();
      setPreviewNotice('Preview mode active — click "Save Changes" to publish this login experience.');
      setTimeout(() => setPreviewNotice(''), 3500);
      return;
    }
    onSubmitLogin?.(e);
  };

  const c = config.colors;
  const palette = getPanelPalette(c.panelBgColor);
  const rightBackdrop = getRightPanelBackground(c.pageBgColor);

  const isStacked = forceViewport === 'mobile' || forceViewport === 'tablet';
  const isMobile = forceViewport === 'mobile';

  const visibleFeatures = config.showFeatures
    ? config.features.filter((f) => f.enabled && (f.title.trim() || f.description.trim()))
    : [];

  const hasCustomImage = Boolean(config.showCustomImage && config.customImageUrl && !customImgLoadError);
  const hasLogoGraphic = Boolean(config.showLogo && config.logoUrl && !logoLoadError);
  const showDefaultLogoBadge = Boolean(config.showLogo && (!config.logoUrl || logoLoadError));
  const hasBrandHeader = Boolean(
    showDefaultLogoBadge || hasLogoGraphic || (config.showPlatformName && config.platformName.trim())
  );
  const hasHeading = Boolean(config.showMainHeading && config.mainHeading.trim());
  const hasDescription = Boolean(config.showDescriptionText && config.descriptionText.trim());

  const imageInLeftPanel = hasCustomImage && config.imagePlacement === 'left_panel';
  const imageInRightPanel = hasCustomImage && config.imagePlacement === 'right_panel';
  const imageAboveForm = hasCustomImage && config.imagePlacement === 'above_form';
  const imageAsBackground = hasCustomImage && config.imagePlacement === 'background';

  const heroImageSrc = hasCustomImage && config.imagePlacement === 'left_panel'
    ? config.customImageUrl
    : DEFAULT_ACADEMIC_IMG_SRC;

  const hasSplitBrandingPanel = Boolean(
    hasBrandHeader || hasHeading || hasDescription || visibleFeatures.length > 0 || imageInLeftPanel
  );

  const renderBrandHeader = (onDarkPanel = true) => {
    if (!hasBrandHeader) return null;

    const badgeHeight = Math.min(Math.max(config.logoSizePx || 44, 34), 60);
    const hasLogoVisual = hasLogoGraphic || showDefaultLogoBadge;
    const hasNameText = Boolean(config.showPlatformName && config.platformName.trim());

    const logoImgStyle: React.CSSProperties =
      config.logoAspect === 'landscape'
        ? { height: `${Math.round(badgeHeight * 0.72)}px`, width: 'auto', maxWidth: `${Math.round(badgeHeight * 2)}px` }
        : config.logoAspect === 'auto'
          ? { height: `${Math.round(badgeHeight * 0.74)}px`, width: 'auto', maxWidth: '180px' }
          : { height: `${Math.round(badgeHeight * 0.72)}px`, width: `${Math.round(badgeHeight * 0.72)}px` };

    if (!onDarkPanel) {
      return (
        <div className={`flex items-center gap-3 flex-wrap ${getJustifyClass(config.logoAlignment)}`}>
          {hasLogoVisual && (
            <div className="bg-white rounded-xl p-1.5 shadow-sm border border-slate-200/80 flex items-center justify-center shrink-0">
              {hasLogoGraphic ? (
                <img
                  src={config.logoUrl}
                  alt={config.platformName || 'Institute Manager'}
                  onError={() => setLogoLoadError(true)}
                  referrerPolicy="no-referrer"
                  style={logoImgStyle}
                  className="object-contain rounded shrink-0"
                />
              ) : (
                <div
                  style={{ width: `${Math.round(badgeHeight * 0.76)}px`, height: `${Math.round(badgeHeight * 0.76)}px` }}
                  className="flex items-center justify-center rounded-lg"
                >
                  <GraduationCap className="w-6 h-6" style={{ color: palette.mid }} />
                </div>
              )}
            </div>
          )}

          {hasLogoVisual && hasNameText && (
            <span className="h-7 w-px bg-slate-300 shrink-0" aria-hidden="true" />
          )}

          {hasNameText && (
            <span
              className="text-xl font-bold tracking-tight"
              style={{ color: c.formHeadingColor }}
            >
              {config.platformName}
            </span>
          )}
        </div>
      );
    }

    return (
      <div className={`flex items-center gap-4 flex-wrap ${getJustifyClass(config.logoAlignment)}`}>
        {hasLogoVisual && (
          <div
            className="bg-white rounded-xl shadow-[0_6px_18px_rgba(0,22,60,0.22)] flex items-center justify-center shrink-0 px-2 py-1.5"
            style={{ minWidth: `${badgeHeight + 4}px`, minHeight: `${badgeHeight + 4}px` }}
          >
            {hasLogoGraphic ? (
              <img
                src={config.logoUrl}
                alt={config.platformName || 'Institute Manager'}
                onError={() => setLogoLoadError(true)}
                referrerPolicy="no-referrer"
                style={logoImgStyle}
                className="object-contain rounded-sm shrink-0"
              />
            ) : (
              <div
                style={{ width: `${Math.round(badgeHeight * 0.76)}px`, height: `${Math.round(badgeHeight * 0.76)}px` }}
                className="flex items-center justify-center"
              >
                <GraduationCap className="w-6 h-6" style={{ color: palette.mid }} />
              </div>
            )}
          </div>
        )}

        {hasLogoVisual && hasNameText && (
          <span className="h-9 w-px bg-white/45 shrink-0" aria-hidden="true" />
        )}

        {hasNameText && (
          <span
            className="text-xl sm:text-[22px] font-bold tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          >
            {config.platformName}
          </span>
        )}
      </div>
    );
  };

  const renderDescriptionText = (centered = false) => {
    if (!hasDescription) return null;
    const raw = config.descriptionText.trim();
    const parts = raw.includes('•') ? raw.split('•').map((p) => p.trim()).filter(Boolean) : null;

    return (
      <p
        className={`leading-relaxed ${
          centered ? 'text-sm opacity-80' : 'text-[15px] sm:text-base font-medium tracking-wide'
        } ${getTextAlignClass(config.descriptionAlignment)}`}
        style={{ color: centered ? c.labelColor : c.descriptionColor }}
      >
        {parts && parts.length > 1 && parts.length <= 5 ? (
          parts.map((part, idx) => (
            <React.Fragment key={idx}>
              <span>{part}</span>
              {idx < parts.length - 1 && (
                <span className="mx-2.5 text-[#7ee236]" aria-hidden="true">
                  •
                </span>
              )}
            </React.Fragment>
          ))
        ) : (
          config.descriptionText
        )}
      </p>
    );
  };

  const renderCustomImageBlock = (extraClass = '', applyAutoGradient = false) => {
    if (!hasCustomImage) return null;

    const alignFlex = getJustifyClass(config.imageAlignment);
    return (
      <div
        className={`relative flex ${alignFlex} overflow-hidden rounded-xl ${extraClass}`}
        style={{
          background: applyAutoGradient
            ? `linear-gradient(135deg, ${palette.dark} 0%, ${palette.mid} 100%)`
            : config.imageContainerBg || 'transparent',
        }}
      >
        <img
          src={config.customImageUrl}
          alt={config.platformName ? `${config.platformName} illustration` : 'Login illustration'}
          onError={() => setCustomImgLoadError(true)}
          referrerPolicy="no-referrer"
          style={{
            width: config.imageWidth || '100%',
            height: config.imageHeight || '220px',
            objectFit: applyAutoGradient && config.imageFit === 'contain' ? 'cover' : config.imageFit || 'cover',
            ...(applyAutoGradient
              ? {
                  maskImage:
                    'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.28) 18%, rgba(0,0,0,0.85) 45%, #000000 72%)',
                  WebkitMaskImage:
                    'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.28) 18%, rgba(0,0,0,0.85) 45%, #000000 72%)',
                }
              : {}),
          }}
          className="max-w-full block rounded-xl"
        />
        {applyAutoGradient && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: `linear-gradient(90deg, ${hexToRgba(palette.dark, 0.7)} 0%, ${hexToRgba(palette.mid, 0.28)} 42%, transparent 82%)`,
            }}
          />
        )}
      </div>
    );
  };

  const renderFeaturesList = (compact = false) => {
    if (visibleFeatures.length === 0) return null;
    return (
      <div
        className={compact ? 'grid sm:grid-cols-2 gap-4 mt-6' : 'mt-8 space-y-5 max-w-md'}
      >
        {visibleFeatures.map((feat) => (
          <div
            key={feat.id}
            className={`flex items-start gap-3.5 ${
              compact ? 'p-3.5 rounded-xl border' : ''
            }`}
            style={
              compact
                ? {
                    backgroundColor: palette.mid,
                    borderColor: hexToRgba('#ffffff', 0.16),
                  }
                : undefined
            }
          >
            <div
              className="mt-0.5 w-10 h-10 rounded-full border border-white/40 bg-white/10 flex items-center justify-center shrink-0 backdrop-blur-[2px]"
            >
              {renderLoginFeatureIcon(feat.icon, feat.iconColor || '#ffffff', 'w-[18px] h-[18px]')}
            </div>
            <div className="min-w-0">
              {feat.title.trim() && (
                <p
                  className="text-[14.5px] font-semibold leading-snug drop-shadow-[0_1px_2px_rgba(0,0,0,0.16)]"
                  style={{ color: c.featureTitleColor }}
                >
                  {feat.title}
                </p>
              )}
              {feat.description.trim() && (
                <p
                  className="text-xs mt-1 leading-relaxed"
                  style={{ color: c.featureDescriptionColor }}
                >
                  {feat.description}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderBlendedHeroBackdrop = (stackedView: boolean) => {
    const useCustomFit =
      imageInLeftPanel && config.imageFit && config.imageFit !== 'contain'
        ? config.imageFit
        : 'cover';

    const imagePosition = imageInLeftPanel
      ? config.imageAlignment === 'left'
        ? 'left center'
        : config.imageAlignment === 'right'
          ? 'right center'
          : 'center 58%'
      : 'center 62%';

    const horizontalFadeMask = stackedView
      ? 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.06) 20%, rgba(0,0,0,0.28) 50%, rgba(0,0,0,0.58) 82%, rgba(0,0,0,0.75) 100%)'
      : 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.03) 14%, rgba(0,0,0,0.14) 26%, rgba(0,0,0,0.4) 42%, rgba(0,0,0,0.74) 58%, rgba(0,0,0,0.94) 74%, #000000 88%)';

    const verticalFadeMask =
      'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.6) 8%, #000000 20%, #000000 82%, rgba(0,0,0,0.3) 100%)';

    return (
      <>
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-y-0 right-0 overflow-hidden ${
            stackedView ? 'w-full' : 'w-[84%] lg:w-[80%]'
          }`}
          style={{
            maskImage: verticalFadeMask,
            WebkitMaskImage: verticalFadeMask,
          }}
        >
          <div
            className="w-full h-full"
            style={{
              maskImage: horizontalFadeMask,
              WebkitMaskImage: horizontalFadeMask,
            }}
          >
            <img
              src={heroImageSrc}
              alt=""
              onError={() => {
                if (imageInLeftPanel) setCustomImgLoadError(true);
              }}
              referrerPolicy="no-referrer"
              className="w-full h-full block select-none"
              style={{
                objectFit: useCustomFit,
                objectPosition: imagePosition,
              }}
            />
          </div>
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: stackedView
              ? `linear-gradient(110deg, ${hexToRgba(palette.dark, 0.86)} 0%, ${hexToRgba(palette.mid, 0.56)} 50%, ${hexToRgba(palette.mid, 0.22)} 100%)`
              : `linear-gradient(90deg, ${hexToRgba(palette.dark, 0.88)} 0%, ${hexToRgba(palette.dark, 0.68)} 24%, ${hexToRgba(palette.mid, 0.36)} 46%, ${hexToRgba(palette.mid, 0.12)} 68%, transparent 92%)`,
          }}
        />

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background: `linear-gradient(180deg, ${hexToRgba(palette.dark, 0.36)} 0%, transparent 18%, transparent 74%, ${hexToRgba(palette.dark, 0.54)} 100%)`,
          }}
        />
      </>
    );
  };

  const renderBottomWaveAccent = () => {
    const tagline = (config.panelFooterText ?? 'Building a Smarter Education Future').trim();

    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 overflow-hidden leading-none"
      >
        <svg
          viewBox="0 0 900 130"
          preserveAspectRatio="none"
          className="w-full h-[88px] sm:h-[104px] block"
        >
          <path
            d="M0,40 C130,68 250,96 420,90 C570,85 720,62 900,88 L900,130 L0,130 Z"
            fill="#7ee236"
            fillOpacity="0.92"
          />
          <path
            d="M0,62 C170,84 310,60 480,78 C640,95 770,118 900,104 L900,130 L0,130 Z"
            fill={palette.waveMid}
          />
          <path
            d="M0,78 C160,92 310,56 490,82 C650,105 785,122 900,126 L900,130 L0,130 Z"
            fill={palette.waveDeep}
          />
        </svg>

        {tagline && (
          <div className="absolute left-6 sm:left-10 bottom-3.5 sm:bottom-4 z-20 max-w-[85%]">
            <p className="text-[13px] sm:text-[15px] italic font-medium text-white/95 tracking-wide drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)] truncate">
              {tagline}
            </p>
            <svg
              viewBox="0 0 210 8"
              className="w-36 sm:w-44 h-1.5 mt-0.5 block"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2 6 C55 1.5, 130 1.5, 208 4.5"
                stroke="#7ee236"
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </div>
    );
  };

  const renderCurvedPanelDivider = () => {
    const gradId = 'login-curve-divider-fill';
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 110 1000"
        preserveAspectRatio="none"
        className="pointer-events-none absolute top-0 bottom-0 -right-px z-20 h-full w-16 xl:w-24 block"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={rightBackdrop.curveTopColor} />
            <stop offset="100%" stopColor={rightBackdrop.curveBottomColor} />
          </linearGradient>
        </defs>
        <path
          d="M110,0 L76,0 C22,190 22,420 56,640 C78,790 52,910 20,1000 L110,1000 Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    );
  };

  const renderRightBackdropArcs = () => (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 900"
      preserveAspectRatio="xMidYMid slice"
      className="pointer-events-none absolute inset-0 w-full h-full opacity-70"
    >
      <path
        d="M-40,260 C160,60 400,-20 650,-10 L650,90 C420,90 190,180 -40,420 Z"
        fill="#ffffff"
        fillOpacity="0.45"
      />
      <path
        d="M220,940 C380,680 510,560 660,510 L660,940 Z"
        fill="#bae0fd"
        fillOpacity="0.32"
      />
      <circle cx="520" cy="80" r="190" fill="#ffffff" fillOpacity="0.22" />
    </svg>
  );

  const renderLoginCard = () => (
    <div
      className={`relative z-10 w-full max-w-md rounded-2xl shadow-[0_22px_58px_-18px_rgba(0,56,136,0.18)] ${
        isMobile ? 'p-5' : 'p-6 sm:p-8'
      }`}
      style={{
        backgroundColor: c.cardBgColor,
        border: `1px solid ${c.borderColor === '#e2e8f0' ? 'rgba(255,255,255,0.9)' : c.borderColor}`,
      }}
    >
      {imageAboveForm && (
        <div className="mb-5">
          {renderCustomImageBlock('', true)}
        </div>
      )}

      {needsSuperAdminSetup && !isPreview && (
        <div
          className="flex items-center gap-1 p-1 rounded-md mb-6"
          style={{ backgroundColor: c.pageBgColor, border: `1px solid ${c.borderColor}` }}
        >
          <button
            type="button"
            onClick={() => onSwitchMode?.('setup')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'setup' ? 'shadow-sm font-semibold' : 'opacity-70 hover:opacity-100'
            }`}
            style={{
              backgroundColor: mode === 'setup' ? c.cardBgColor : 'transparent',
              color: c.formHeadingColor,
            }}
          >
            Platform Setup
          </button>
          <button
            type="button"
            onClick={() => onSwitchMode?.('login')}
            className={`flex-1 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'login' ? 'shadow-sm font-semibold' : 'opacity-70 hover:opacity-100'
            }`}
            style={{
              backgroundColor: mode === 'login' ? c.cardBgColor : 'transparent',
              color: c.formHeadingColor,
            }}
          >
            Sign In
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="mb-4 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {previewNotice && (
        <div className="mb-4 p-3 rounded-md bg-blue-50 border border-blue-200 text-xs text-blue-800">
          {previewNotice}
        </div>
      )}

      {mode === 'setup' && needsSuperAdminSetup && !isPreview ? (
        <form onSubmit={onSubmitSetup} className="space-y-4">
          <div>
            <div className="flex items-center gap-2 mb-1" style={{ color: c.linkColor }}>
              <KeyRound className="w-4 h-4 shrink-0" />
              <span className="text-xs font-semibold">First-Run Platform Claim</span>
            </div>
            <h2 className="text-xl font-semibold" style={{ color: c.formHeadingColor }}>
              Create Super Admin Account
            </h2>
            <p className="text-xs mt-1 opacity-75" style={{ color: c.labelColor }}>
              Claim the initial platform administrator account to register institutions and manage plans.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
              Full Name
            </label>
            <input
              type="text"
              required
              value={setupFullName}
              onChange={(e) => onSetupFullNameChange?.(e.target.value)}
              style={{
                backgroundColor: c.inputBgColor,
                borderColor: c.inputBorderColor,
                color: c.formHeadingColor,
              }}
              className="w-full px-3 py-2 text-sm border rounded-md"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
              Admin Email
            </label>
            <input
              type="email"
              required
              value={setupEmail}
              onChange={(e) => onSetupEmailChange?.(e.target.value)}
              placeholder="superadmin@edumanage.io"
              style={{
                backgroundColor: c.inputBgColor,
                borderColor: c.inputBorderColor,
                color: c.formHeadingColor,
              }}
              className="w-full px-3 py-2 text-sm border rounded-md"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
                Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={setupPassword}
                onChange={(e) => onSetupPasswordChange?.(e.target.value)}
                placeholder="Min 8 chars"
                style={{
                  backgroundColor: c.inputBgColor,
                  borderColor: c.inputBorderColor,
                  color: c.formHeadingColor,
                }}
                className="w-full px-3 py-2 text-sm border rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
                Confirm Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={setupConfirmPassword}
                onChange={(e) => onSetupConfirmPasswordChange?.(e.target.value)}
                style={{
                  backgroundColor: c.inputBgColor,
                  borderColor: c.inputBorderColor,
                  color: c.formHeadingColor,
                }}
                className="w-full px-3 py-2 text-sm border rounded-md"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            style={{
              backgroundColor: c.buttonBgColor,
              color: c.buttonTextColor,
            }}
            className="w-full py-2.5 px-4 text-sm font-medium rounded-md transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Claiming Super Admin...' : 'Initialize Super Admin'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div>
            <h2 className="text-xl font-semibold" style={{ color: c.formHeadingColor }}>
              {config.formTitle || 'Sign in to your account'}
            </h2>
            {config.formSubtitle && (
              <p className="text-xs mt-1 opacity-75" style={{ color: c.labelColor }}>
                {config.formSubtitle}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
              {config.emailLabel === 'Email Address'
                ? 'Email Address or User ID'
                : config.emailLabel || 'Email Address or User ID'}
            </label>
            <input
              type="text"
              autoComplete="username"
              required={!isPreview}
              value={emailValue}
              onChange={(e) =>
                isPreview ? setPreviewEmail(e.target.value) : onLoginEmailChange?.(e.target.value)
              }
              placeholder={
                config.emailPlaceholder === 'name@institution.edu'
                  ? 'name@institution.edu or User ID'
                  : config.emailPlaceholder || 'name@institution.edu or User ID'
              }
              style={{
                backgroundColor: c.inputBgColor,
                borderColor: c.inputBorderColor,
                color: c.formHeadingColor,
              }}
              className="w-full px-3 py-2 text-sm border rounded-md focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1" style={{ color: c.labelColor }}>
              {config.passwordLabel || 'Password'}
            </label>
            <input
              type="password"
              required={!isPreview}
              value={passwordValue}
              onChange={(e) =>
                isPreview
                  ? setPreviewPassword(e.target.value)
                  : onLoginPasswordChange?.(e.target.value)
              }
              placeholder={config.passwordPlaceholder || 'Enter your password'}
              style={{
                backgroundColor: c.inputBgColor,
                borderColor: c.inputBorderColor,
                color: c.formHeadingColor,
              }}
              className="w-full px-3 py-2 text-sm border rounded-md focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between">
            <label
              className="inline-flex items-center gap-2 text-xs cursor-pointer"
              style={{ color: c.labelColor }}
            >
              <input
                type="checkbox"
                checked={rememberValue}
                onChange={(e) =>
                  isPreview
                    ? setPreviewRemember(e.target.checked)
                    : onRememberSessionChange?.(e.target.checked)
                }
                style={{ accentColor: c.linkColor }}
                className="rounded border-slate-300"
              />
              <span>{config.rememberMeText || 'Remember this session for 30 days'}</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={submitting}
            style={{
              backgroundColor: c.buttonBgColor,
              color: c.buttonTextColor,
            }}
            className="w-full py-2.5 px-4 text-sm font-medium rounded-md transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Signing in...' : config.submitButtonText || 'Sign In'}
          </button>

          {config.showFooter && config.footerText.trim() && (
            <div className="pt-3" style={{ borderTop: `1px solid ${c.borderColor}` }}>
              <p className="text-[11px] leading-relaxed opacity-75" style={{ color: c.labelColor }}>
                {config.footerText}
              </p>
            </div>
          )}
        </form>
      )}
    </div>
  );

  const pageContainerStyle: React.CSSProperties = {
    background: imageAsBackground
      ? `linear-gradient(135deg, ${hexToRgba(palette.dark, 0.72)} 0%, ${hexToRgba(palette.mid, 0.56)} 55%, ${hexToRgba(palette.dark, 0.68)} 100%), url("${config.customImageUrl}")`
      : rightBackdrop.cssBackground,
    ...(imageAsBackground
      ? {
          backgroundSize: config.imageFit === 'contain' ? 'contain' : 'cover',
          backgroundPosition:
            config.imageAlignment === 'left'
              ? 'left center'
              : config.imageAlignment === 'right'
                ? 'right center'
                : 'center',
          backgroundRepeat: 'no-repeat',
        }
      : {}),
  };

  if (config.layout === 'centered') {
    return (
      <div
        style={pageContainerStyle}
        className={`relative overflow-hidden ${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex flex-col items-center justify-center p-5 sm:p-10`}
      >
        {!imageAsBackground && renderRightBackdropArcs()}
        <div className="relative z-10 w-full max-w-2xl flex flex-col items-center">
          {(hasBrandHeader || hasHeading || hasDescription) && (
            <div className="w-full max-w-lg mb-6 space-y-3">
              {renderBrandHeader(imageAsBackground)}
              {hasHeading && (
                <h1
                  className={`text-2xl sm:text-3xl font-bold tracking-tight leading-tight [text-wrap:balance] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: imageAsBackground ? c.headingColor : c.formHeadingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {hasDescription && renderDescriptionText(!imageAsBackground)}
            </div>
          )}

          {(imageInLeftPanel || imageInRightPanel) && (
            <div className="w-full max-w-md mb-6">{renderCustomImageBlock('', true)}</div>
          )}

          {renderLoginCard()}

          {visibleFeatures.length > 0 && (
            <div className="w-full max-w-2xl">{renderFeaturesList(true)}</div>
          )}
        </div>
      </div>
    );
  }

  if (config.layout === 'image') {
    const showVisualColumn = Boolean(
      hasCustomImage || hasBrandHeader || hasHeading || hasDescription || visibleFeatures.length > 0
    );
    const imageFirst = config.imageLayoutSide !== 'right';

    if (!showVisualColumn) {
      return (
        <div
          style={pageContainerStyle}
          className={`relative overflow-hidden ${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex items-center justify-center p-5 sm:p-10`}
        >
          {!imageAsBackground && renderRightBackdropArcs()}
          {renderLoginCard()}
        </div>
      );
    }

    const visualPanel = (
      <div
        style={{
          background: `linear-gradient(135deg, ${palette.dark} 0%, ${palette.mid} 55%, ${palette.bright} 100%)`,
        }}
        className={`relative overflow-hidden ${
          isStacked ? 'p-6 pb-24' : 'lg:col-span-7 p-8 sm:p-12 pb-28'
        } flex flex-col justify-between`}
      >
        {renderBlendedHeroBackdrop(isStacked)}
        <div className="relative z-20 space-y-6">
          {renderBrandHeader(true)}

          {(hasHeading || hasDescription) && (
            <div className="max-w-lg space-y-3 pt-2">
              {hasHeading && (
                <h1
                  className={`text-3xl sm:text-[38px] font-bold tracking-tight leading-[1.15] [text-wrap:balance] drop-shadow-[0_1px_4px_rgba(0,0,0,0.2)] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: c.headingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {renderDescriptionText(false)}
            </div>
          )}

          <div className="max-w-md">{renderFeaturesList(false)}</div>
        </div>

        {renderBottomWaveAccent()}
        {!isStacked && imageFirst && renderCurvedPanelDivider()}
      </div>
    );

    const formColumn = (
      <div
        style={imageAsBackground ? undefined : { background: rightBackdrop.cssBackground }}
        className={`relative overflow-hidden ${
          isStacked ? 'p-5 sm:p-8' : 'lg:col-span-5 p-6 sm:p-10'
        } flex flex-col items-center justify-center gap-6`}
      >
        {!imageAsBackground && renderRightBackdropArcs()}
        {renderLoginCard()}
      </div>
    );

    return (
      <div
        style={pageContainerStyle}
        className={`${isPreview ? 'min-h-[620px]' : 'min-h-screen'} grid ${
          isStacked ? 'grid-cols-1' : 'lg:grid-cols-12'
        }`}
      >
        {imageFirst ? (
          <>
            {visualPanel}
            {formColumn}
          </>
        ) : (
          <>
            {formColumn}
            {visualPanel}
          </>
        )}
      </div>
    );
  }

  if (!hasSplitBrandingPanel) {
    return (
      <div
        style={pageContainerStyle}
        className={`relative overflow-hidden ${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex flex-col items-center justify-center p-5 sm:p-10 gap-6`}
      >
        {!imageAsBackground && renderRightBackdropArcs()}
        {renderLoginCard()}
        {imageInRightPanel && <div className="w-full max-w-md">{renderCustomImageBlock('', true)}</div>}
      </div>
    );
  }

  return (
    <div
      style={pageContainerStyle}
      className={`${isPreview ? 'min-h-[620px]' : 'min-h-screen'} grid ${
        isStacked ? 'grid-cols-1' : 'lg:grid-cols-12'
      }`}
    >
      <div
        style={{
          background: `linear-gradient(135deg, ${palette.dark} 0%, ${palette.mid} 55%, ${palette.bright} 100%)`,
        }}
        className={`relative overflow-hidden ${
          isStacked ? 'p-6 sm:p-8 pb-24' : 'lg:col-span-7 px-8 sm:px-12 lg:px-14 pt-8 sm:pt-11 pb-28'
        } flex flex-col justify-between`}
      >
        {renderBlendedHeroBackdrop(isStacked)}

        <div className="relative z-20 max-w-xl">
          {renderBrandHeader(true)}

          {(hasHeading || hasDescription) && (
            <div className={`${hasBrandHeader ? 'mt-9 sm:mt-11' : ''} max-w-[490px] space-y-3`}>
              {hasHeading && (
                <h1
                  className={`text-3xl sm:text-[38px] xl:text-[42px] font-bold tracking-tight leading-[1.14] [text-wrap:balance] drop-shadow-[0_1px_4px_rgba(0,0,0,0.2)] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: c.headingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {renderDescriptionText(false)}
            </div>
          )}

          {renderFeaturesList(false)}
        </div>

        {renderBottomWaveAccent()}
        {!isStacked && renderCurvedPanelDivider()}
      </div>

      <div
        style={imageAsBackground ? undefined : { background: rightBackdrop.cssBackground }}
        className={`relative overflow-hidden ${
          isStacked ? 'p-5 sm:p-8' : 'lg:col-span-5 px-6 sm:px-10 py-10'
        } flex flex-col items-center justify-center gap-6`}
      >
        {!imageAsBackground && renderRightBackdropArcs()}
        {renderLoginCard()}
        {imageInRightPanel && (
          <div className="relative z-10 w-full max-w-md">{renderCustomImageBlock('', true)}</div>
        )}
      </div>
    </div>
  );
}
