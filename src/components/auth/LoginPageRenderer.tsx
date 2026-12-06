'use client';

import React, { useEffect, useState } from 'react';
import { GraduationCap, KeyRound } from 'lucide-react';
import { renderLoginFeatureIcon } from '../../lib/loginPageDefaults';
import type { LoginPageConfig, LoginTextAlignment } from '../../types/index';

export type AuthMode = 'login' | 'setup';
export type PreviewViewport = 'desktop' | 'tablet' | 'mobile';

interface LoginPageRendererProps {
  config: LoginPageConfig;
  isPreview?: boolean;
  forceViewport?: PreviewViewport;
  // Auth state & handlers (used on live AuthPage; preview uses local interactive demo state if omitted)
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
  // Super Admin first-run setup props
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
  const isStacked = forceViewport === 'mobile' || forceViewport === 'tablet';
  const isMobile = forceViewport === 'mobile';

  const visibleFeatures = config.showFeatures
    ? config.features.filter((f) => f.enabled && (f.title.trim() || f.description.trim()))
    : [];

  const hasCustomImage = Boolean(config.showCustomImage && config.customImageUrl && !customImgLoadError);
  const hasLogoGraphic = Boolean(config.showLogo && config.logoUrl && !logoLoadError);
  // If showLogo is true but no custom logo uploaded, keep the clean default icon badge only when platform name is shown or logo explicitly enabled without image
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

  const hasSplitBrandingPanel = Boolean(
    hasBrandHeader || hasHeading || hasDescription || visibleFeatures.length > 0 || imageInLeftPanel
  );

  const renderBrandHeader = () => {
    if (!hasBrandHeader) return null;

    const logoBoxStyle: React.CSSProperties =
      config.logoAspect === 'landscape'
        ? { height: `${config.logoSizePx}px`, width: `${Math.round(config.logoSizePx * 2.2)}px` }
        : config.logoAspect === 'auto'
          ? { height: `${config.logoSizePx}px`, width: 'auto', maxWidth: '220px' }
          : { height: `${config.logoSizePx}px`, width: `${config.logoSizePx}px` };

    return (
      <div className={`flex items-center gap-2.5 flex-wrap ${getJustifyClass(config.logoAlignment)}`}>
        {hasLogoGraphic ? (
          <img
            src={config.logoUrl}
            alt={config.platformName || 'Platform Logo'}
            onError={() => setLogoLoadError(true)}
            referrerPolicy="no-referrer"
            style={logoBoxStyle}
            className="object-contain rounded shrink-0"
          />
        ) : showDefaultLogoBadge ? (
          <div
            style={{
              backgroundColor: c.buttonBgColor,
              width: `${Math.min(Math.max(config.logoSizePx, 28), 52)}px`,
              height: `${Math.min(Math.max(config.logoSizePx, 28), 52)}px`,
            }}
            className="rounded-md flex items-center justify-center shrink-0"
          >
            <GraduationCap
              className="w-5 h-5"
              style={{ color: c.buttonTextColor }}
            />
          </div>
        ) : null}

        {config.showPlatformName && config.platformName.trim() && (
          <span
            className="text-lg font-bold tracking-tight"
            style={{ color: config.layout === 'centered' ? c.formHeadingColor : c.headingColor }}
          >
            {config.platformName}
          </span>
        )}
      </div>
    );
  };

  const renderCustomImageBlock = (extraClass = '') => {
    if (!hasCustomImage) return null;

    const alignFlex = getJustifyClass(config.imageAlignment);
    return (
      <div
        className={`flex ${alignFlex} overflow-hidden rounded-lg ${extraClass}`}
        style={{ backgroundColor: config.imageContainerBg || 'transparent' }}
      >
        <img
          src={config.customImageUrl}
          alt={config.platformName ? `${config.platformName} illustration` : 'Login illustration'}
          onError={() => setCustomImgLoadError(true)}
          referrerPolicy="no-referrer"
          style={{
            width: config.imageWidth || '100%',
            height: config.imageHeight || '220px',
            objectFit: config.imageFit || 'contain',
          }}
          className="max-w-full block rounded-lg"
        />
      </div>
    );
  };

  const renderFeaturesList = (compact = false) => {
    if (visibleFeatures.length === 0) return null;
    return (
      <div
        className={compact ? 'grid sm:grid-cols-2 gap-4 mt-6' : 'mt-10 pt-7 space-y-5 max-w-md'}
        style={compact ? undefined : { borderTop: `1px solid ${c.dividerColor}` }}
      >
        {visibleFeatures.map((feat) => (
          <div
            key={feat.id}
            className={`flex items-start gap-3 ${
              compact ? 'p-3.5 rounded-lg border' : ''
            }`}
            style={
              compact
                ? {
                    backgroundColor: c.panelBgColor,
                    borderColor: c.dividerColor,
                  }
                : undefined
            }
          >
            <div className="mt-0.5 shrink-0">
              {renderLoginFeatureIcon(feat.icon, feat.iconColor || c.featureIconColor, 'w-4 h-4')}
            </div>
            <div className="min-w-0">
              {feat.title.trim() && (
                <p className="text-sm font-medium leading-snug" style={{ color: c.featureTitleColor }}>
                  {feat.title}
                </p>
              )}
              {feat.description.trim() && (
                <p
                  className="text-xs mt-0.5 leading-relaxed"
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

  const renderLoginCard = () => (
    <div
      className={`w-full max-w-md rounded-lg ${isMobile ? 'p-5' : 'p-6 sm:p-8'}`}
      style={{
        backgroundColor: c.cardBgColor,
        border: `1px solid ${c.borderColor}`,
      }}
    >
      {imageAboveForm && (
        <div className="mb-5">
          {renderCustomImageBlock()}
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

  // Page background style (also handles optional background image placement cleanly)
  const pageContainerStyle: React.CSSProperties = {
    backgroundColor: c.pageBgColor,
    ...(imageAsBackground
      ? {
          backgroundImage: `url("${config.customImageUrl}")`,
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

  // LAYOUT 2: CENTERED LOGIN CARD
  if (config.layout === 'centered') {
    return (
      <div
        style={pageContainerStyle}
        className={`${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex flex-col items-center justify-center p-5 sm:p-10`}
      >
        <div className="w-full max-w-2xl flex flex-col items-center">
          {(hasBrandHeader || hasHeading || hasDescription) && (
            <div className="w-full max-w-lg mb-6 space-y-3">
              {renderBrandHeader()}
              {hasHeading && (
                <h1
                  className={`text-2xl sm:text-3xl font-semibold tracking-tight leading-tight [text-wrap:balance] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: c.formHeadingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {hasDescription && (
                <p
                  className={`text-sm leading-relaxed opacity-80 ${getTextAlignClass(
                    config.descriptionAlignment
                  )}`}
                  style={{ color: c.labelColor }}
                >
                  {config.descriptionText}
                </p>
              )}
            </div>
          )}

          {(imageInLeftPanel || imageInRightPanel) && (
            <div className="w-full max-w-md mb-6">{renderCustomImageBlock()}</div>
          )}

          {renderLoginCard()}

          {visibleFeatures.length > 0 && (
            <div className="w-full max-w-2xl">{renderFeaturesList(true)}</div>
          )}
        </div>
      </div>
    );
  }

  // LAYOUT 3: IMAGE-BASED LAYOUT
  if (config.layout === 'image') {
    const showVisualColumn = Boolean(hasCustomImage || hasBrandHeader || hasHeading || hasDescription || visibleFeatures.length > 0);
    const imageFirst = config.imageLayoutSide !== 'right';

    if (!showVisualColumn) {
      return (
        <div
          style={pageContainerStyle}
          className={`${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex items-center justify-center p-5 sm:p-10`}
        >
          {renderLoginCard()}
        </div>
      );
    }

    const visualPanel = (
      <div
        style={{ backgroundColor: hasCustomImage ? config.imageContainerBg || c.panelBgColor : c.panelBgColor }}
        className={`${isStacked ? 'p-6' : 'lg:col-span-6 p-8 sm:p-12'} flex flex-col justify-between`}
      >
        <div className="space-y-6">
          {renderBrandHeader()}

          {hasCustomImage && !imageAboveForm && !imageAsBackground && (
            <div className="my-4">{renderCustomImageBlock()}</div>
          )}

          {(hasHeading || hasDescription) && (
            <div className="max-w-md space-y-3">
              {hasHeading && (
                <h1
                  className={`text-2xl sm:text-3xl font-semibold tracking-tight leading-tight [text-wrap:balance] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: c.headingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {hasDescription && (
                <p
                  className={`text-sm leading-relaxed ${getTextAlignClass(
                    config.descriptionAlignment
                  )}`}
                  style={{ color: c.descriptionColor }}
                >
                  {config.descriptionText}
                </p>
              )}
            </div>
          )}
        </div>

        {renderFeaturesList(false)}
      </div>
    );

    const formColumn = (
      <div
        className={`${
          isStacked ? 'p-5 sm:p-8' : 'lg:col-span-6 p-6 sm:p-10'
        } flex flex-col items-center justify-center gap-6`}
      >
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

  // LAYOUT 1: SPLIT SCREEN (DEFAULT)
  if (!hasSplitBrandingPanel) {
    return (
      <div
        style={pageContainerStyle}
        className={`${isPreview ? 'min-h-[620px]' : 'min-h-screen'} flex flex-col items-center justify-center p-5 sm:p-10 gap-6`}
      >
        {renderLoginCard()}
        {imageInRightPanel && <div className="w-full max-w-md">{renderCustomImageBlock()}</div>}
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
      {/* Left Institutional Branding Panel */}
      <div
        style={{ backgroundColor: c.panelBgColor }}
        className={`${
          isStacked ? 'p-6 sm:p-8' : 'lg:col-span-5 p-8 sm:p-12'
        } flex flex-col justify-between`}
      >
        <div>
          {renderBrandHeader()}

          {(hasHeading || hasDescription) && (
            <div className={`${hasBrandHeader ? 'mt-10' : ''} max-w-md`}>
              {hasHeading && (
                <h1
                  className={`text-2xl sm:text-3xl font-semibold tracking-tight leading-tight [text-wrap:balance] ${getTextAlignClass(
                    config.headingAlignment
                  )}`}
                  style={{ color: c.headingColor }}
                >
                  {config.mainHeading}
                </h1>
              )}
              {hasDescription && (
                <p
                  className={`mt-4 text-sm leading-relaxed ${getTextAlignClass(
                    config.descriptionAlignment
                  )}`}
                  style={{ color: c.descriptionColor }}
                >
                  {config.descriptionText}
                </p>
              )}
            </div>
          )}

          {imageInLeftPanel && (
            <div className="mt-8 max-w-md">{renderCustomImageBlock()}</div>
          )}
        </div>

        {renderFeaturesList(false)}
      </div>

      {/* Right Login Panel */}
      <div
        className={`${
          isStacked ? 'p-5 sm:p-8' : 'lg:col-span-7 p-6 sm:p-10'
        } flex flex-col items-center justify-center gap-6`}
      >
        {renderLoginCard()}
        {imageInRightPanel && <div className="w-full max-w-md">{renderCustomImageBlock()}</div>}
      </div>
    </div>
  );
}
