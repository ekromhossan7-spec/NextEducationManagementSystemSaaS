import React from 'react';
import {
  Award,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  Globe,
  GraduationCap,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { LoginFeatureIconName, LoginFeatureItem, LoginPageConfig } from '../types/index';

export interface LoginFeatureIconOption {
  name: LoginFeatureIconName;
  label: string;
  icon: LucideIcon;
}

export const LOGIN_FEATURE_ICON_OPTIONS: LoginFeatureIconOption[] = [
  { name: 'shield-check', label: 'Security & Governance', icon: ShieldCheck },
  { name: 'building-2', label: 'Institution / Campus', icon: Building2 },
  { name: 'graduation-cap', label: 'Academics & Degrees', icon: GraduationCap },
  { name: 'book-open', label: 'Curriculum & Courses', icon: BookOpen },
  { name: 'users', label: 'Students & Staff', icon: Users },
  { name: 'credit-card', label: 'Fees & Payments', icon: CreditCard },
  { name: 'bar-chart-3', label: 'Analytics & Reports', icon: BarChart3 },
  { name: 'lock', label: 'Access Control', icon: Lock },
  { name: 'globe', label: 'Unified Portal', icon: Globe },
  { name: 'calendar', label: 'Sessions & Timetable', icon: Calendar },
  { name: 'award', label: 'Examinations & Merit', icon: Award },
  { name: 'layers', label: 'Multi-Tenant Isolation', icon: Layers },
  { name: 'check-circle-2', label: 'Verified Workflow', icon: CheckCircle2 },
  { name: 'sparkles', label: 'Modern Experience', icon: Sparkles },
  { name: 'file-check-2', label: 'Audit & Compliance', icon: FileCheck2 },
  { name: 'clock', label: 'Real-Time Operations', icon: Clock },
];

const ICON_MAP = new Map<LoginFeatureIconName, LucideIcon>(
  LOGIN_FEATURE_ICON_OPTIONS.map((item) => [item.name, item.icon])
);

export function renderLoginFeatureIcon(
  iconName: LoginFeatureIconName | string | undefined,
  color?: string,
  className = 'w-4 h-4 shrink-0'
): React.ReactNode {
  const IconComp = ICON_MAP.get((iconName as LoginFeatureIconName) || 'shield-check') || ShieldCheck;
  return React.createElement(IconComp, {
    className,
    style: color ? { color } : undefined,
  });
}

export const DEFAULT_LOGIN_PAGE_CONFIG: LoginPageConfig = {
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

export function mergeLoginPageConfig(raw?: Partial<LoginPageConfig> | null): LoginPageConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_LOGIN_PAGE_CONFIG,
      features: DEFAULT_LOGIN_PAGE_CONFIG.features.map((f) => ({ ...f })),
      colors: { ...DEFAULT_LOGIN_PAGE_CONFIG.colors },
    };
  }

  return {
    ...DEFAULT_LOGIN_PAGE_CONFIG,
    ...raw,
    layout: raw.layout === 'centered' || raw.layout === 'image' || raw.layout === 'split' ? raw.layout : DEFAULT_LOGIN_PAGE_CONFIG.layout,
    imageLayoutSide: raw.imageLayoutSide === 'right' ? 'right' : 'left',
    platformName: raw.platformName ?? DEFAULT_LOGIN_PAGE_CONFIG.platformName,
    showPlatformName: raw.showPlatformName ?? DEFAULT_LOGIN_PAGE_CONFIG.showPlatformName,
    logoUrl: raw.logoUrl ?? '',
    showLogo: raw.showLogo ?? DEFAULT_LOGIN_PAGE_CONFIG.showLogo,
    logoSizePx: typeof raw.logoSizePx === 'number' && raw.logoSizePx >= 20 && raw.logoSizePx <= 160 ? raw.logoSizePx : DEFAULT_LOGIN_PAGE_CONFIG.logoSizePx,
    logoAspect: raw.logoAspect === 'landscape' || raw.logoAspect === 'auto' || raw.logoAspect === 'square' ? raw.logoAspect : DEFAULT_LOGIN_PAGE_CONFIG.logoAspect,
    logoAlignment: raw.logoAlignment === 'center' || raw.logoAlignment === 'right' || raw.logoAlignment === 'left' ? raw.logoAlignment : DEFAULT_LOGIN_PAGE_CONFIG.logoAlignment,
    faviconUrl: raw.faviconUrl ?? '',
    loginPageTitle: raw.loginPageTitle ?? DEFAULT_LOGIN_PAGE_CONFIG.loginPageTitle,
    platformTabTitle: raw.platformTabTitle ?? DEFAULT_LOGIN_PAGE_CONFIG.platformTabTitle,
    mainHeading: raw.mainHeading ?? DEFAULT_LOGIN_PAGE_CONFIG.mainHeading,
    showMainHeading: raw.showMainHeading ?? DEFAULT_LOGIN_PAGE_CONFIG.showMainHeading,
    headingAlignment: raw.headingAlignment === 'center' || raw.headingAlignment === 'right' || raw.headingAlignment === 'left' ? raw.headingAlignment : DEFAULT_LOGIN_PAGE_CONFIG.headingAlignment,
    descriptionText: raw.descriptionText ?? DEFAULT_LOGIN_PAGE_CONFIG.descriptionText,
    showDescriptionText: raw.showDescriptionText ?? DEFAULT_LOGIN_PAGE_CONFIG.showDescriptionText,
    descriptionAlignment: raw.descriptionAlignment === 'center' || raw.descriptionAlignment === 'right' || raw.descriptionAlignment === 'left' ? raw.descriptionAlignment : DEFAULT_LOGIN_PAGE_CONFIG.descriptionAlignment,
    showFeatures: raw.showFeatures ?? DEFAULT_LOGIN_PAGE_CONFIG.showFeatures,
    features: Array.isArray(raw.features)
      ? raw.features.map((f, idx) => ({
          id: f.id || `feat-${idx + 1}`,
          title: f.title ?? '',
          description: f.description ?? '',
          icon: f.icon || 'shield-check',
          iconColor: f.iconColor || raw.colors?.featureIconColor || DEFAULT_LOGIN_PAGE_CONFIG.colors.featureIconColor,
          enabled: f.enabled !== false,
        }))
      : DEFAULT_LOGIN_PAGE_CONFIG.features.map((f) => ({ ...f })),
    customImageUrl: raw.customImageUrl ?? '',
    showCustomImage: raw.showCustomImage ?? DEFAULT_LOGIN_PAGE_CONFIG.showCustomImage,
    imagePlacement:
      raw.imagePlacement === 'left_panel' ||
      raw.imagePlacement === 'right_panel' ||
      raw.imagePlacement === 'above_form' ||
      raw.imagePlacement === 'background'
        ? raw.imagePlacement
        : DEFAULT_LOGIN_PAGE_CONFIG.imagePlacement,
    imageAlignment: raw.imageAlignment === 'left' || raw.imageAlignment === 'right' || raw.imageAlignment === 'center' ? raw.imageAlignment : DEFAULT_LOGIN_PAGE_CONFIG.imageAlignment,
    imageWidth: raw.imageWidth ?? DEFAULT_LOGIN_PAGE_CONFIG.imageWidth,
    imageHeight: raw.imageHeight ?? DEFAULT_LOGIN_PAGE_CONFIG.imageHeight,
    imageFit:
      raw.imageFit === 'contain' || raw.imageFit === 'cover' || raw.imageFit === 'fill' || raw.imageFit === 'scale-down'
        ? raw.imageFit
        : DEFAULT_LOGIN_PAGE_CONFIG.imageFit,
    imageContainerBg: raw.imageContainerBg ?? DEFAULT_LOGIN_PAGE_CONFIG.imageContainerBg,
    formTitle: raw.formTitle ?? DEFAULT_LOGIN_PAGE_CONFIG.formTitle,
    formSubtitle: raw.formSubtitle ?? DEFAULT_LOGIN_PAGE_CONFIG.formSubtitle,
    emailLabel: raw.emailLabel ?? DEFAULT_LOGIN_PAGE_CONFIG.emailLabel,
    emailPlaceholder: raw.emailPlaceholder ?? DEFAULT_LOGIN_PAGE_CONFIG.emailPlaceholder,
    passwordLabel: raw.passwordLabel ?? DEFAULT_LOGIN_PAGE_CONFIG.passwordLabel,
    passwordPlaceholder: raw.passwordPlaceholder ?? DEFAULT_LOGIN_PAGE_CONFIG.passwordPlaceholder,
    submitButtonText: raw.submitButtonText ?? DEFAULT_LOGIN_PAGE_CONFIG.submitButtonText,
    rememberMeText: raw.rememberMeText ?? DEFAULT_LOGIN_PAGE_CONFIG.rememberMeText,
    footerText: raw.footerText ?? DEFAULT_LOGIN_PAGE_CONFIG.footerText,
    showFooter: raw.showFooter ?? DEFAULT_LOGIN_PAGE_CONFIG.showFooter,
    panelFooterText:
      raw.panelFooterText !== undefined
        ? raw.panelFooterText
        : DEFAULT_LOGIN_PAGE_CONFIG.panelFooterText,
    colors: {
      ...DEFAULT_LOGIN_PAGE_CONFIG.colors,
      ...(raw.colors || {}),
    },
  };
}

export function createNewFeatureItem(defaultIconColor = '#60a5fa'): LoginFeatureItem {
  return {
    id: `feat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Feature Highlight',
    description: 'Describe a key capability of your educational institution platform.',
    icon: 'check-circle-2',
    iconColor: defaultIconColor,
    enabled: true,
  };
}

export async function readValidatedImageFile(
  file: File,
  kind: 'logo' | 'illustration' | 'favicon'
): Promise<string> {
  const maxBytes = kind === 'illustration' ? 1_500_000 : kind === 'logo' ? 650_000 : 200_000;
  const maxLabel = kind === 'illustration' ? '1.5 MB' : kind === 'logo' ? '650 KB' : '200 KB';

  const allowedTypes: Record<typeof kind, string[]> = {
    logo: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'],
    illustration: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'],
    favicon: ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'],
  };

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const allowedExts: Record<typeof kind, string[]> = {
    logo: ['png', 'jpg', 'jpeg', 'webp', 'svg'],
    illustration: ['png', 'jpg', 'jpeg', 'webp'],
    favicon: ['png', 'jpg', 'jpeg', 'webp', 'svg', 'ico'],
  };

  const mimeOk = file.type ? allowedTypes[kind].includes(file.type.toLowerCase()) : false;
  const extOk = allowedExts[kind].includes(ext);

  if (!mimeOk && !extOk) {
    if (kind === 'illustration') {
      throw new Error('Unsupported illustration format. Please upload a PNG, JPG, JPEG, or WebP image.');
    }
    if (kind === 'logo') {
      throw new Error('Unsupported logo format. Please upload a PNG, JPG, SVG, or WebP image.');
    }
    throw new Error('Unsupported favicon format. Please upload a PNG, JPG, SVG, WebP, or ICO image.');
  }

  if (kind === 'illustration' && (file.type === 'image/svg+xml' || ext === 'svg')) {
    throw new Error('Illustrations support PNG, JPG, JPEG, or WebP formats only.');
  }

  if (file.size > maxBytes) {
    throw new Error(`File exceeds maximum allowed size (${maxLabel}).`);
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}
