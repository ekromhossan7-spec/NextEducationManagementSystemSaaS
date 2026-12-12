import type { NextRouteApp as Express, ApiRequest as Request, ApiResponse as Response } from '../router';
import { base64ToUtf8 } from '../webCrypto';
import { execSql, queryOne } from '../db';
import {
  getClientIp,
  logActivity,
  logAuditEvent,
  requireAuth,
  requireRole,
  type AuthRequest,
} from '../auth';
import { sanitizeHexColor, sanitizeText } from '../helpers';
import { uploadImageToR2 } from '../r2Storage';

const ALLOWED_ICON_NAMES = new Set([
  'shield-check',
  'building-2',
  'graduation-cap',
  'book-open',
  'users',
  'credit-card',
  'bar-chart-3',
  'lock',
  'globe',
  'calendar',
  'award',
  'layers',
  'check-circle-2',
  'sparkles',
  'file-check-2',
  'clock',
]);

const DEFAULT_LOGIN_CONFIG = {
  layout: 'split',
  imageLayoutSide: 'left',
  platformName: 'Institute Manager',
  showPlatformName: true,
  logoUrl: '',
  showLogo: true,
  logoSizePx: 44,
  logoAspect: 'square',
  logoAlignment: 'left',
  faviconUrl: '',
  loginPageTitle: 'Institute Manager — Smarter Institution Management System',
  platformTabTitle: 'Institute Manager — Smarter Institution Management System',
  mainHeading: 'Smarter Institution Management System',
  showMainHeading: true,
  headingAlignment: 'left',
  descriptionText: 'Manage • Monitor • Grow',
  showDescriptionText: true,
  descriptionAlignment: 'left',
  showFeatures: true,
  features: [
    {
      id: 'feat-management',
      title: 'Centralized & Secure Management',
      description:
        'Manage institution, classes, roles, and academic information through a secure, centralized platform.',
      icon: 'building-2',
      iconColor: '#ffffff',
      enabled: true,
    },
    {
      id: 'feat-operations',
      title: 'Complete Academic Operations',
      description:
        'Manage students, teachers, attendance, examinations, results, and more.',
      icon: 'graduation-cap',
      iconColor: '#ffffff',
      enabled: true,
    },
    {
      id: 'feat-insights',
      title: 'Insights & Operational Efficiency',
      description:
        'Access meaningful reports, monitor institutional performance, and make informed decisions.',
      icon: 'bar-chart-3',
      iconColor: '#ffffff',
      enabled: true,
    },
  ],
  customImageUrl: '',
  showCustomImage: false,
  imagePlacement: 'left_panel',
  imageAlignment: 'center',
  imageWidth: '100%',
  imageHeight: '220px',
  imageFit: 'cover',
  imageContainerBg: '#003a8c',
  formTitle: 'Sign in to your account',
  formSubtitle: 'Use the credentials assigned by your Super Admin or institution.',
  emailLabel: 'Email Address or User ID',
  emailPlaceholder: 'name@institution.edu or 10010001',
  passwordLabel: 'Password',
  passwordPlaceholder: 'Enter your password',
  submitButtonText: 'Sign In',
  rememberMeText: 'Remember this session for 30 days',
  footerText:
    'New organizations and user accounts are provisioned by your platform Super Admin or institution administrator.',
  showFooter: true,
  panelFooterText: 'Building a Smarter Education Future',
  colors: {
    panelBgColor: '#003a8c',
    headingColor: '#ffffff',
    descriptionColor: '#e0eeff',
    featureTitleColor: '#ffffff',
    featureDescriptionColor: '#dbeafe',
    featureIconColor: '#ffffff',
    pageBgColor: '#ebf4fe',
    cardBgColor: '#ffffff',
    formHeadingColor: '#0f2744',
    labelColor: '#334155',
    inputBgColor: '#eef5fc',
    inputBorderColor: '#cbd5e1',
    buttonBgColor: '#0077a3',
    buttonTextColor: '#ffffff',
    dividerColor: '#1e4b8f',
    linkColor: '#0077a3',
    borderColor: '#e2e8f0',
  },
};

function isSafeSvgContent(dataUri: string): boolean {
  const commaIdx = dataUri.indexOf(',');
  if (commaIdx === -1) return false;
  const meta = dataUri.slice(0, commaIdx).toLowerCase();
  const payload = dataUri.slice(commaIdx + 1);

  let decoded = '';
  try {
    decoded = meta.includes(';base64')
      ? base64ToUtf8(payload)
      : decodeURIComponent(payload);
  } catch {
    return false;
  }

  const lower = decoded.toLowerCase();
  if (
    lower.includes('<script') ||
    lower.includes('<foreignobject') ||
    lower.includes('<iframe') ||
    lower.includes('<object') ||
    lower.includes('<embed') ||
    lower.includes('javascript:') ||
    /\bon[a-z]+\s*=/.test(lower)
  ) {
    return false;
  }
  return lower.includes('<svg');
}

function sanitizeImageAsset(
  value: unknown,
  kind: 'logo' | 'illustration' | 'favicon'
): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') {
    throw new Error(`Invalid ${kind} format.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return '';

  if (
    /^\/api\/storage\/[a-zA-Z0-9/_.-]+$/.test(trimmed) ||
    /^https:\/\/[^\s]+$/i.test(trimmed)
  ) {
    return trimmed;
  }

  const maxChars = kind === 'illustration' ? 2_200_000 : kind === 'logo' ? 1_000_000 : 350_000;
  const maxLabel = kind === 'illustration' ? '1.5 MB' : kind === 'logo' ? '650 KB' : '200 KB';
  if (trimmed.length > maxChars) {
    throw new Error(`${kind} exceeds maximum allowed size (${maxLabel}).`);
  }

  if (kind === 'illustration') {
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    throw new Error('Custom illustration must be a PNG, JPG/JPEG, or WebP image.');
  }

  if (kind === 'logo') {
    if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    if (/^data:image\/svg\+xml(;charset=[^;,]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      if (!isSafeSvgContent(trimmed)) {
        throw new Error('Uploaded SVG logo contains disallowed or invalid markup.');
      }
      return trimmed;
    }
    throw new Error('Platform logo must be a PNG, JPG/JPEG, SVG, or WebP image.');
  }

  // favicon
  if (
    /^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  if (/^data:image\/svg\+xml(;charset=[^;,]+)?;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    if (!isSafeSvgContent(trimmed)) {
      throw new Error('Uploaded SVG favicon contains disallowed or invalid markup.');
    }
    return trimmed;
  }
  throw new Error('Favicon must be a PNG, JPG/JPEG, SVG, WebP, or ICO image.');
}

function sanitizeCssDimension(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().toLowerCase();
  if (!trimmed || trimmed === 'auto') return 'auto';
  if (/^\d{1,4}(\.\d{1,2})?(px|%|rem|vh|vw)$/.test(trimmed)) {
    return trimmed;
  }
  if (/^\d{2,4}$/.test(trimmed)) {
    return `${trimmed}px`;
  }
  return fallback;
}

async function sanitizeLoginConfigPayload(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid login page configuration payload.');
  }
  const obj = raw as Record<string, unknown>;

  const layout =
    obj.layout === 'centered' || obj.layout === 'image' || obj.layout === 'split'
      ? obj.layout
      : 'split';
  const imageLayoutSide = obj.imageLayoutSide === 'right' ? 'right' : 'left';

  const logoSizeNum = Number(obj.logoSizePx);
  const logoSizePx =
    Number.isFinite(logoSizeNum) && logoSizeNum >= 20 && logoSizeNum <= 160
      ? Math.round(logoSizeNum)
      : DEFAULT_LOGIN_CONFIG.logoSizePx;

  const logoAspect =
    obj.logoAspect === 'landscape' || obj.logoAspect === 'auto' || obj.logoAspect === 'square'
      ? obj.logoAspect
      : 'square';
  const logoAlignment =
    obj.logoAlignment === 'center' || obj.logoAlignment === 'right' || obj.logoAlignment === 'left'
      ? obj.logoAlignment
      : 'left';

  const headingAlignment =
    obj.headingAlignment === 'center' || obj.headingAlignment === 'right' || obj.headingAlignment === 'left'
      ? obj.headingAlignment
      : 'left';
  const descriptionAlignment =
    obj.descriptionAlignment === 'center' ||
    obj.descriptionAlignment === 'right' ||
    obj.descriptionAlignment === 'left'
      ? obj.descriptionAlignment
      : 'left';

  const imagePlacement =
    obj.imagePlacement === 'left_panel' ||
    obj.imagePlacement === 'right_panel' ||
    obj.imagePlacement === 'above_form' ||
    obj.imagePlacement === 'background'
      ? obj.imagePlacement
      : 'left_panel';
  const imageAlignment =
    obj.imageAlignment === 'left' || obj.imageAlignment === 'right' || obj.imageAlignment === 'center'
      ? obj.imageAlignment
      : 'center';
  const imageFit =
    obj.imageFit === 'contain' ||
    obj.imageFit === 'cover' ||
    obj.imageFit === 'fill' ||
    obj.imageFit === 'scale-down'
      ? obj.imageFit
      : 'contain';

  const rawLogo = sanitizeImageAsset(obj.logoUrl, 'logo');
  const rawIllustration = sanitizeImageAsset(obj.customImageUrl, 'illustration');
  const rawFavicon = sanitizeImageAsset(obj.faviconUrl, 'favicon');

  const [logoUrl, customImageUrl, faviconUrl] = await Promise.all([
    rawLogo ? uploadImageToR2(rawLogo, 'login-logos') : Promise.resolve(''),
    rawIllustration ? uploadImageToR2(rawIllustration, 'login-illustrations') : Promise.resolve(''),
    rawFavicon ? uploadImageToR2(rawFavicon, 'login-favicons') : Promise.resolve(''),
  ]);

  const rawColors =
    obj.colors && typeof obj.colors === 'object' && !Array.isArray(obj.colors)
      ? (obj.colors as Record<string, unknown>)
      : {};

  const colors = {
    panelBgColor: sanitizeHexColor(rawColors.panelBgColor, DEFAULT_LOGIN_CONFIG.colors.panelBgColor),
    headingColor: sanitizeHexColor(rawColors.headingColor, DEFAULT_LOGIN_CONFIG.colors.headingColor),
    descriptionColor: sanitizeHexColor(rawColors.descriptionColor, DEFAULT_LOGIN_CONFIG.colors.descriptionColor),
    featureTitleColor: sanitizeHexColor(rawColors.featureTitleColor, DEFAULT_LOGIN_CONFIG.colors.featureTitleColor),
    featureDescriptionColor: sanitizeHexColor(rawColors.featureDescriptionColor, DEFAULT_LOGIN_CONFIG.colors.featureDescriptionColor),
    featureIconColor: sanitizeHexColor(rawColors.featureIconColor, DEFAULT_LOGIN_CONFIG.colors.featureIconColor),
    pageBgColor: sanitizeHexColor(rawColors.pageBgColor, DEFAULT_LOGIN_CONFIG.colors.pageBgColor),
    cardBgColor: sanitizeHexColor(rawColors.cardBgColor, DEFAULT_LOGIN_CONFIG.colors.cardBgColor),
    formHeadingColor: sanitizeHexColor(rawColors.formHeadingColor, DEFAULT_LOGIN_CONFIG.colors.formHeadingColor),
    labelColor: sanitizeHexColor(rawColors.labelColor, DEFAULT_LOGIN_CONFIG.colors.labelColor),
    inputBgColor: sanitizeHexColor(rawColors.inputBgColor, DEFAULT_LOGIN_CONFIG.colors.inputBgColor),
    inputBorderColor: sanitizeHexColor(rawColors.inputBorderColor, DEFAULT_LOGIN_CONFIG.colors.inputBorderColor),
    buttonBgColor: sanitizeHexColor(rawColors.buttonBgColor, DEFAULT_LOGIN_CONFIG.colors.buttonBgColor),
    buttonTextColor: sanitizeHexColor(rawColors.buttonTextColor, DEFAULT_LOGIN_CONFIG.colors.buttonTextColor),
    dividerColor: sanitizeHexColor(rawColors.dividerColor, DEFAULT_LOGIN_CONFIG.colors.dividerColor),
    linkColor: sanitizeHexColor(rawColors.linkColor, DEFAULT_LOGIN_CONFIG.colors.linkColor),
    borderColor: sanitizeHexColor(rawColors.borderColor, DEFAULT_LOGIN_CONFIG.colors.borderColor),
  };

  const rawFeatures = Array.isArray(obj.features) ? obj.features : [];
  if (rawFeatures.length > 20) {
    throw new Error('Maximum of 20 feature highlights allowed.');
  }

  const features = rawFeatures
    .filter((item) => item && typeof item === 'object')
    .map((item, idx) => {
      const f = item as Record<string, unknown>;
      const iconStr = typeof f.icon === 'string' && ALLOWED_ICON_NAMES.has(f.icon) ? f.icon : 'shield-check';
      return {
        id: sanitizeText(f.id, 60) || `feat-${idx + 1}`,
        title: sanitizeText(f.title, 120),
        description: sanitizeText(f.description, 400),
        icon: iconStr,
        iconColor: sanitizeHexColor(f.iconColor, colors.featureIconColor),
        enabled: f.enabled !== false,
      };
    });

  return {
    layout,
    imageLayoutSide,
    platformName: sanitizeText(obj.platformName, 120),
    showPlatformName: obj.showPlatformName !== false,
    logoUrl,
    showLogo: obj.showLogo !== false,
    logoSizePx,
    logoAspect,
    logoAlignment,
    faviconUrl,
    loginPageTitle: sanitizeText(obj.loginPageTitle, 160),
    platformTabTitle: sanitizeText(obj.platformTabTitle, 160),
    mainHeading: sanitizeText(obj.mainHeading, 240),
    showMainHeading: obj.showMainHeading !== false,
    headingAlignment,
    descriptionText: sanitizeText(obj.descriptionText, 800),
    showDescriptionText: obj.showDescriptionText !== false,
    descriptionAlignment,
    showFeatures: obj.showFeatures !== false,
    features,
    customImageUrl,
    showCustomImage: obj.showCustomImage === true,
    imagePlacement,
    imageAlignment,
    imageWidth: sanitizeCssDimension(obj.imageWidth, '100%'),
    imageHeight: sanitizeCssDimension(obj.imageHeight, '220px'),
    imageFit,
    imageContainerBg: sanitizeHexColor(obj.imageContainerBg, colors.panelBgColor),
    formTitle: sanitizeText(obj.formTitle, 140) || DEFAULT_LOGIN_CONFIG.formTitle,
    formSubtitle: sanitizeText(obj.formSubtitle, 300),
    emailLabel: sanitizeText(obj.emailLabel, 80) || DEFAULT_LOGIN_CONFIG.emailLabel,
    emailPlaceholder: sanitizeText(obj.emailPlaceholder, 120) || DEFAULT_LOGIN_CONFIG.emailPlaceholder,
    passwordLabel: sanitizeText(obj.passwordLabel, 80) || DEFAULT_LOGIN_CONFIG.passwordLabel,
    passwordPlaceholder: sanitizeText(obj.passwordPlaceholder, 120) || DEFAULT_LOGIN_CONFIG.passwordPlaceholder,
    submitButtonText: sanitizeText(obj.submitButtonText, 80) || DEFAULT_LOGIN_CONFIG.submitButtonText,
    rememberMeText: sanitizeText(obj.rememberMeText, 120) || DEFAULT_LOGIN_CONFIG.rememberMeText,
    footerText: sanitizeText(obj.footerText, 400),
    showFooter: obj.showFooter !== false,
    panelFooterText:
      obj.panelFooterText !== undefined
        ? sanitizeText(obj.panelFooterText, 160)
        : DEFAULT_LOGIN_CONFIG.panelFooterText,
    colors,
  };
}

function mergeWithDefaults(raw: unknown) {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_LOGIN_CONFIG;
  }
  const obj = raw as Record<string, unknown>;
  return {
    ...DEFAULT_LOGIN_CONFIG,
    ...obj,
    colors: {
      ...DEFAULT_LOGIN_CONFIG.colors,
      ...((obj.colors && typeof obj.colors === 'object' ? obj.colors : {}) as Record<string, unknown>),
    },
    features: Array.isArray(obj.features) ? obj.features : DEFAULT_LOGIN_CONFIG.features,
  };
}

async function readSavedLoginConfig() {
  const row = await queryOne<{ config_json: string; updated_at: string }>(
    'SELECT config_json, updated_at FROM login_page_configs WHERE id = 1'
  );
  if (!row) {
    return {
      config: DEFAULT_LOGIN_CONFIG,
      updatedAt: null as string | null,
      isCustomized: false,
    };
  }
  try {
    const parsed = JSON.parse(row.config_json);
    return {
      config: mergeWithDefaults(parsed),
      updatedAt: row.updated_at,
      isCustomized: true,
    };
  } catch {
    return {
      config: DEFAULT_LOGIN_CONFIG,
      updatedAt: row.updated_at,
      isCustomized: false,
    };
  }
}

export function registerLoginPageRoutes(app: Express): void {
  // Public endpoint for login page branding & layout
  app.get('/api/login-config', async (_req: Request, res: Response) => {
    try {
      const saved = await readSavedLoginConfig();
      res.json({
        config: saved.config,
        updatedAt: saved.updatedAt,
      });
    } catch (err) {
      console.error('Load public login config failed:', err);
      res.json({
        config: DEFAULT_LOGIN_CONFIG,
        updatedAt: null,
      });
    }
  });

  // Super Admin read
  app.get(
    '/api/super-admin/login-page-config',
    requireAuth,
    requireRole(['super_admin']),
    async (_req: AuthRequest, res: Response) => {
      try {
        const saved = await readSavedLoginConfig();
        res.json(saved);
      } catch (err) {
        console.error('Super Admin read login config failed:', err);
        res.status(500).json({ error: 'Failed to load login page configuration.' });
      }
    }
  );

  // Super Admin save/update
  app.put(
    '/api/super-admin/login-page-config',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const cleaned = await sanitizeLoginConfigPayload(req.body?.config ?? req.body);
        const serialized = JSON.stringify(cleaned);

        await execSql(
          `INSERT INTO login_page_configs (id, config_json, updated_by_user_id, updated_at)
           VALUES (1, ?, ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET
             config_json = excluded.config_json,
             updated_by_user_id = excluded.updated_by_user_id,
             updated_at = datetime('now')`,
          [serialized, req.user!.id]
        );

        const clientIp = getClientIp(req);
        await Promise.all([
          logActivity({
            organizationId: null,
            actorUserId: req.user!.id,
            actorName: req.user!.fullName,
            actorRole: 'super_admin',
            action: 'Updated Login Page Customization',
            module: 'Branding',
            details: `Layout: ${cleaned.layout}, Platform: ${cleaned.platformName || '(hidden)'}, Features: ${cleaned.features.filter((f) => f.enabled).length}`,
          }),
          logAuditEvent({
            organizationId: null,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Branding',
            entityType: 'LoginPageConfig',
            entityId: 1,
            entityLabel: 'Public Login Page',
            fieldName: 'login_page_config',
            previousValue: 'previous',
            newValue: `layout=${cleaned.layout}; showLogo=${cleaned.showLogo}; showFeatures=${cleaned.showFeatures}`,
            reason: 'Super Admin published login page branding customization',
            ipAddress: clientIp,
          }),
        ]);

        const updated = await readSavedLoginConfig();
        res.json({
          ...updated,
          message: 'Login page customization published successfully.',
        });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to save login page customization.',
        });
      }
    }
  );

  // Super Admin reset to factory defaults
  const handleReset = async (req: AuthRequest, res: Response) => {
    try {
      await execSql('DELETE FROM login_page_configs WHERE id = 1');

      const clientIp = getClientIp(req);
      await Promise.all([
        logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Reset Login Page Customization',
          module: 'Branding',
          details: 'Restored default EduManage SaaS login page layout and branding',
        }),
        logAuditEvent({
          organizationId: null,
          actor: req.user!,
          actionType: 'DELETE',
          module: 'Branding',
          entityType: 'LoginPageConfig',
          entityId: 1,
          entityLabel: 'Public Login Page',
          fieldName: 'login_page_config',
          previousValue: 'custom',
          newValue: 'default',
          reason: 'Super Admin reset login page customization to factory defaults',
          ipAddress: clientIp,
        }),
      ]);

      res.json({
        config: DEFAULT_LOGIN_CONFIG,
        updatedAt: null,
        isCustomized: false,
        message: 'Login page restored to factory defaults.',
      });
    } catch (err) {
      console.error('Reset login config failed:', err);
      res.status(500).json({ error: 'Failed to reset login page configuration.' });
    }
  };

  app.post(
    '/api/super-admin/login-page-config/reset',
    requireAuth,
    requireRole(['super_admin']),
    handleReset
  );

  app.delete(
    '/api/super-admin/login-page-config',
    requireAuth,
    requireRole(['super_admin']),
    handleReset
  );
}
