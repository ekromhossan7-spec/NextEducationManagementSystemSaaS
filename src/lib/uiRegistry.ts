import type { UiThemeConfig } from '../types/index';

export type UiTextCategory =
  | 'Global & Navigation'
  | 'Sign-In & Profile'
  | 'Dashboards & Overview'
  | 'Academic & Users'
  | 'Examinations & Results'
  | 'Finance & Counter Cash'
  | 'Governance & Common UI';

export interface UiTextRegistryItem {
  key: string;
  category: UiTextCategory;
  label: string;
  defaultValue: string;
  elementType: 'Menu' | 'Tab' | 'Heading' | 'Button' | 'Label' | 'Dialog' | 'Option';
}

export const DEFAULT_UI_THEME: Required<UiThemeConfig> = {
  primaryColor: '#1d4ed8',
  primaryHoverColor: '#1e40af',
  primaryTextColor: '#ffffff',
  selectedBgColor: '#eff6ff',
  selectedTextColor: '#1e40af',
  hoverBgColor: '#f1f5f9',
  backgroundColor: '#f8fafc',
  surfaceColor: '#ffffff',
  textColor: '#0f172a',
  mutedTextColor: '#64748b',
  borderColor: '#e2e8f0',
  buttonSecondaryBg: '#f1f5f9',
  buttonSecondaryText: '#334155',
  sidebarBgColor: '#ffffff',
  sidebarTextColor: '#334155',
  sidebarActiveBgColor: '#eff6ff',
  sidebarActiveTextColor: '#1e40af',
  sidebarIconColor: '#64748b',
  topbarBgColor: '#ffffff',
  topbarTextColor: '#0f172a',
  topbarIconColor: '#475569',
  topbarMenuBgColor: '#ffffff',
  topbarMenuTextColor: '#1e293b',
  fontScale: 'standard',
  borderRadius: 'standard',
};

export type BrandShadeKey = 'light' | 'standard' | 'dark';

export interface BrandColorShade {
  key: BrandShadeKey;
  label: string;
  hex: string;
}

export interface BrandColorFamily {
  id: string;
  name: string;
  description: string;
  shades: [BrandColorShade, BrandColorShade, BrandColorShade];
}

export const BRAND_COLOR_FAMILIES: BrandColorFamily[] = [
  {
    id: 'blue',
    name: 'Royal Blue',
    description: 'Classic institutional navy & crisp cobalt accents',
    shades: [
      { key: 'light', label: 'Light Blue', hex: '#2563eb' },
      { key: 'standard', label: 'Royal Blue', hex: '#1d4ed8' },
      { key: 'dark', label: 'Deep Navy', hex: '#1e3a8a' },
    ],
  },
  {
    id: 'green',
    name: 'Emerald Green',
    description: 'Fresh academic forest & balanced emerald highlights',
    shades: [
      { key: 'light', label: 'Light Emerald', hex: '#10b981' },
      { key: 'standard', label: 'Forest Emerald', hex: '#047857' },
      { key: 'dark', label: 'Deep Pine', hex: '#064e3b' },
    ],
  },
  {
    id: 'red',
    name: 'Crimson Red',
    description: 'Authoritative collegiate crimson & warm scarlet',
    shades: [
      { key: 'light', label: 'Bright Crimson', hex: '#ef4444' },
      { key: 'standard', label: 'Crimson Red', hex: '#b91c1c' },
      { key: 'dark', label: 'Burgundy Dark', hex: '#7f1d1d' },
    ],
  },
  {
    id: 'purple',
    name: 'Royal Purple',
    description: 'Refined plum & rich academic violet',
    shades: [
      { key: 'light', label: 'Light Purple', hex: '#a855f7' },
      { key: 'standard', label: 'Plum Purple', hex: '#7e22ce' },
      { key: 'dark', label: 'Deep Plum', hex: '#581c87' },
    ],
  },
  {
    id: 'orange',
    name: 'Sunset Orange',
    description: 'Energetic burnt orange & warm terracotta',
    shades: [
      { key: 'light', label: 'Bright Orange', hex: '#f97316' },
      { key: 'standard', label: 'Burnt Orange', hex: '#c2410c' },
      { key: 'dark', label: 'Deep Rust', hex: '#7c2d12' },
    ],
  },
  {
    id: 'teal',
    name: 'Deep Teal',
    description: 'Modern campus teal with crisp cyan-slate balance',
    shades: [
      { key: 'light', label: 'Bright Teal', hex: '#14b8a6' },
      { key: 'standard', label: 'Deep Teal', hex: '#0f766e' },
      { key: 'dark', label: 'Dark Spruce', hex: '#134e4a' },
    ],
  },
  {
    id: 'pink',
    name: 'Rose Pink',
    description: 'Contemporary magenta rose & deep berry',
    shades: [
      { key: 'light', label: 'Bright Rose', hex: '#ec4899' },
      { key: 'standard', label: 'Rose Crimson', hex: '#be185d' },
      { key: 'dark', label: 'Deep Berry', hex: '#831843' },
    ],
  },
  {
    id: 'indigo',
    name: 'Imperial Indigo',
    description: 'Executive indigo with cool slate contrast',
    shades: [
      { key: 'light', label: 'Bright Indigo', hex: '#4f46e5' },
      { key: 'standard', label: 'Imperial Indigo', hex: '#4338ca' },
      { key: 'dark', label: 'Midnight Indigo', hex: '#312e81' },
    ],
  },
  {
    id: 'amber',
    name: 'Warm Amber',
    description: 'Heritage gold ochre & deep bronze accents',
    shades: [
      { key: 'light', label: 'Golden Amber', hex: '#f59e0b' },
      { key: 'standard', label: 'Amber Ochre', hex: '#b45309' },
      { key: 'dark', label: 'Deep Bronze', hex: '#78350f' },
    ],
  },
  {
    id: 'cyan',
    name: 'Ocean Cyan',
    description: 'Clean cerulean cyan for STEM & digital portals',
    shades: [
      { key: 'light', label: 'Bright Cyan', hex: '#06b6d4' },
      { key: 'standard', label: 'Ocean Cyan', hex: '#0e7490' },
      { key: 'dark', label: 'Deep Marine', hex: '#164e63' },
    ],
  },
  {
    id: 'violet',
    name: 'Amethyst Violet',
    description: 'Modern editorial violet & deep iris',
    shades: [
      { key: 'light', label: 'Bright Violet', hex: '#7c3aed' },
      { key: 'standard', label: 'Royal Violet', hex: '#6d28d9' },
      { key: 'dark', label: 'Deep Iris', hex: '#4c1d95' },
    ],
  },
  {
    id: 'slate',
    name: 'Charcoal Slate',
    description: 'Minimalist monochrome graphite & ink slate',
    shades: [
      { key: 'light', label: 'Steel Slate', hex: '#475569' },
      { key: 'standard', label: 'Charcoal Slate', hex: '#334155' },
      { key: 'dark', label: 'Obsidian Ink', hex: '#0f172a' },
    ],
  },
];

export const BRAND_COLOR_PRESETS: Array<{ name: string; hex: string }> = BRAND_COLOR_FAMILIES.map(
  (family) => ({
    name: family.name,
    hex: family.shades[1].hex,
  })
);

export type ThemeSurfaceStyle = 'crisp_light' | 'tinted_header' | 'deep_sidebar';

export interface ThemeSurfaceOption {
  id: ThemeSurfaceStyle;
  label: string;
  description: string;
}

export const THEME_SURFACE_OPTIONS: ThemeSurfaceOption[] = [
  {
    id: 'crisp_light',
    label: 'Clean Light Surfaces',
    description: 'White sidebar & topbar with tinted active highlights',
  },
  {
    id: 'tinted_header',
    label: 'Branded Top Bar',
    description: 'Full brand-colored top navigation bar with accessible contrast',
  },
  {
    id: 'deep_sidebar',
    label: 'Branded Sidebar & Header',
    description: 'Deep brand-tinted navigation rail with crisp white active items',
  },
];

export const UI_TEXT_REGISTRY: UiTextRegistryItem[] = [
  // Global & Navigation
  { key: 'app.brandName', category: 'Global & Navigation', label: 'Platform / App Brand Title', defaultValue: 'EduManage', elementType: 'Heading' },
  { key: 'nav.overview', category: 'Global & Navigation', label: 'Menu: Overview', defaultValue: 'Overview', elementType: 'Menu' },
  { key: 'nav.ledger', category: 'Global & Navigation', label: 'Menu: Ledger', defaultValue: 'Ledger', elementType: 'Menu' },
  { key: 'nav.userRoles', category: 'Global & Navigation', label: 'Menu: User & Roles', defaultValue: 'User & Roles', elementType: 'Menu' },
  { key: 'nav.userManagement', category: 'Global & Navigation', label: 'Menu: User Management', defaultValue: 'User Management', elementType: 'Menu' },
  { key: 'nav.addTeacherStaff', category: 'Global & Navigation', label: 'Menu: Add Teacher & Staff', defaultValue: 'Add Teacher & Staff', elementType: 'Menu' },
  { key: 'nav.serviceBook', category: 'Global & Navigation', label: 'Menu: Service Book', defaultValue: 'Service Book', elementType: 'Menu' },
  { key: 'nav.studentManagement', category: 'Global & Navigation', label: 'Menu: Student Management', defaultValue: 'Student Management', elementType: 'Menu' },
  { key: 'nav.studentAcademicHistory', category: 'Global & Navigation', label: 'Menu: Student Academic History', defaultValue: 'Student Academic History', elementType: 'Menu' },
  { key: 'nav.sessions', category: 'Global & Navigation', label: 'Menu: Academic Sessions', defaultValue: 'Academic Sessions', elementType: 'Menu' },
  { key: 'nav.classManagement', category: 'Global & Navigation', label: 'Menu: Class Management', defaultValue: 'Class Management', elementType: 'Menu' },
  { key: 'nav.sectionManagement', category: 'Global & Navigation', label: 'Menu: Section Management', defaultValue: 'Section Management', elementType: 'Menu' },
  { key: 'nav.subjectManagement', category: 'Global & Navigation', label: 'Menu: Subject Management', defaultValue: 'Subject Management', elementType: 'Menu' },
  { key: 'nav.teacherAssignment', category: 'Global & Navigation', label: 'Menu: Teacher Assignment', defaultValue: 'Teacher Assignment', elementType: 'Menu' },
  { key: 'nav.attendance', category: 'Global & Navigation', label: 'Menu: Attendance', defaultValue: 'Attendance', elementType: 'Menu' },
  { key: 'nav.classes', category: 'Global & Navigation', label: 'Menu: Classes & Sections', defaultValue: 'Classes & Sections', elementType: 'Menu' },
  { key: 'nav.subjects', category: 'Global & Navigation', label: 'Menu: Subjects & Teachers', defaultValue: 'Subjects & Teachers', elementType: 'Menu' },
  { key: 'nav.users', category: 'Global & Navigation', label: 'Menu: Admissions & Staff', defaultValue: 'Admissions & Staff', elementType: 'Menu' },
  { key: 'nav.guardians', category: 'Global & Navigation', label: 'Menu: Guardian Links', defaultValue: 'Guardian Links', elementType: 'Menu' },
  { key: 'nav.exams', category: 'Global & Navigation', label: 'Menu: Exams & Promotions', defaultValue: 'Exams & Promotions', elementType: 'Menu' },
  { key: 'nav.examGrading', category: 'Global & Navigation', label: 'Menu Group: Examination & Grading', defaultValue: 'Examination & Grading', elementType: 'Menu' },
  { key: 'nav.examManagement', category: 'Global & Navigation', label: 'Menu: Examination', defaultValue: 'Examination', elementType: 'Menu' },
  { key: 'nav.markEntry', category: 'Global & Navigation', label: 'Menu: Mark Entry', defaultValue: 'Mark Entry', elementType: 'Menu' },
  { key: 'nav.examResult', category: 'Global & Navigation', label: 'Menu: Result', defaultValue: 'Result', elementType: 'Menu' },
  { key: 'nav.tabulation', category: 'Global & Navigation', label: 'Menu: Tabulation', defaultValue: 'Tabulation', elementType: 'Menu' },
  { key: 'nav.studentPromotion', category: 'Global & Navigation', label: 'Menu: Student Promotion', defaultValue: 'Student Promotion', elementType: 'Menu' },
  { key: 'nav.assignments', category: 'Global & Navigation', label: 'Menu: Assignments', defaultValue: 'Assignments', elementType: 'Menu' },
  { key: 'nav.finance', category: 'Global & Navigation', label: 'Menu: Accounts & Fees', defaultValue: 'Accounts & Fees', elementType: 'Menu' },
  { key: 'nav.feePurposes', category: 'Global & Navigation', label: 'Menu: Fee Purpose & Structures', defaultValue: 'Fee Purpose & Structures', elementType: 'Menu' },
  { key: 'nav.incomeExpense', category: 'Global & Navigation', label: 'Menu: Income & Expense', defaultValue: 'Income & Expense', elementType: 'Menu' },
  { key: 'nav.paymentSetup', category: 'Global & Navigation', label: 'Menu: Payment & Bank Setup', defaultValue: 'Payment & Bank Setup', elementType: 'Menu' },
  { key: 'nav.governance', category: 'Global & Navigation', label: 'Menu: Notices & Audit', defaultValue: 'Notices & Audit', elementType: 'Menu' },
  { key: 'nav.noticesOnly', category: 'Global & Navigation', label: 'Menu: Notices (Accountant)', defaultValue: 'Notices', elementType: 'Menu' },
  { key: 'nav.subscription', category: 'Global & Navigation', label: 'Menu: Subscription', defaultValue: 'Subscription', elementType: 'Menu' },
  { key: 'nav.uiCustomization', category: 'Global & Navigation', label: 'Menu: UI Customization', defaultValue: 'UI Customization', elementType: 'Menu' },
  { key: 'nav.profile', category: 'Global & Navigation', label: 'Menu: Personal Profile', defaultValue: 'Personal Profile', elementType: 'Menu' },
  { key: 'nav.signOut', category: 'Global & Navigation', label: 'Button: Sign Out', defaultValue: 'Sign Out', elementType: 'Button' },

  // Role Portal Menus
  { key: 'nav.teacherOverview', category: 'Global & Navigation', label: 'Teacher Menu: Overview', defaultValue: 'Teacher Overview', elementType: 'Menu' },
  { key: 'nav.teacherClasses', category: 'Global & Navigation', label: 'Teacher Menu: Assigned Classes', defaultValue: 'Assigned Classes', elementType: 'Menu' },
  { key: 'nav.teacherMarks', category: 'Global & Navigation', label: 'Teacher Menu: Marks Entry', defaultValue: 'Marks Entry', elementType: 'Menu' },
  { key: 'nav.teacherResults', category: 'Global & Navigation', label: 'Teacher Menu: Class Results', defaultValue: 'Class Results', elementType: 'Menu' },
  { key: 'nav.teacherNotices', category: 'Global & Navigation', label: 'Portal Menu: Notice Board', defaultValue: 'Notice Board', elementType: 'Menu' },
  { key: 'nav.studentOverview', category: 'Global & Navigation', label: 'Student Menu: Overview', defaultValue: 'Student Overview', elementType: 'Menu' },
  { key: 'nav.studentAttendance', category: 'Global & Navigation', label: 'Student Menu: Attendance', defaultValue: 'Attendance', elementType: 'Menu' },
  { key: 'nav.studentMarksheet', category: 'Global & Navigation', label: 'Student Menu: My Results / Marksheet', defaultValue: 'My Results / Marksheet', elementType: 'Menu' },
  { key: 'nav.academicHistory', category: 'Global & Navigation', label: 'Student Menu: Academic History', defaultValue: 'Academic History', elementType: 'Menu' },
  { key: 'nav.studentOnlineExams', category: 'Global & Navigation', label: 'Student Menu: Online Exams', defaultValue: 'Online Exams', elementType: 'Menu' },
  { key: 'nav.studentResults', category: 'Global & Navigation', label: 'Student Menu: Published Results', defaultValue: 'Published Results', elementType: 'Menu' },
  { key: 'nav.studentFees', category: 'Global & Navigation', label: 'Student Menu: Fees & Invoices', defaultValue: 'Fees & Invoices', elementType: 'Menu' },
  { key: 'nav.studentClass', category: 'Global & Navigation', label: 'Student Menu: Class & Enrollment', defaultValue: 'Class & Enrollment', elementType: 'Menu' },
  { key: 'nav.guardianOverview', category: 'Global & Navigation', label: 'Guardian Menu: Overview', defaultValue: 'Guardian Overview', elementType: 'Menu' },
  { key: 'nav.guardianResults', category: 'Global & Navigation', label: 'Guardian Menu: Child Results', defaultValue: 'Child Results', elementType: 'Menu' },
  { key: 'nav.guardianFees', category: 'Global & Navigation', label: 'Guardian Menu: Fees & Online Pay', defaultValue: 'Fees & Online Pay', elementType: 'Menu' },

  // Sign-In & Profile
  { key: 'auth.heading', category: 'Sign-In & Profile', label: 'Sign-In Form Heading', defaultValue: 'Sign in to your account', elementType: 'Heading' },
  { key: 'auth.subheading', category: 'Sign-In & Profile', label: 'Sign-In Subtitle', defaultValue: 'Use the credentials assigned by your Super Admin or institution.', elementType: 'Label' },
  { key: 'auth.emailLabel', category: 'Sign-In & Profile', label: 'Sign-In Email Field Label', defaultValue: 'Email Address', elementType: 'Label' },
  { key: 'auth.passwordLabel', category: 'Sign-In & Profile', label: 'Sign-In Password Field Label', defaultValue: 'Password', elementType: 'Label' },
  { key: 'auth.rememberLabel', category: 'Sign-In & Profile', label: 'Sign-In Remember Checkbox', defaultValue: 'Remember this session for 30 days', elementType: 'Option' },
  { key: 'auth.submitButton', category: 'Sign-In & Profile', label: 'Sign-In Submit Button', defaultValue: 'Sign In', elementType: 'Button' },
  { key: 'profile.heading', category: 'Sign-In & Profile', label: 'Personal Profile Heading', defaultValue: 'Personal Profile & Security', elementType: 'Heading' },
  { key: 'profile.saveButton', category: 'Sign-In & Profile', label: 'Profile Save Button', defaultValue: 'Save Changes', elementType: 'Button' },

  // Dashboards & Overview
  { key: 'dashboard.statStudents', category: 'Dashboards & Overview', label: 'Overview Metric: Students & Guardians', defaultValue: 'Students & Guardians', elementType: 'Label' },
  { key: 'dashboard.statFaculty', category: 'Dashboards & Overview', label: 'Overview Metric: Faculty & Classes', defaultValue: 'Faculty & Classes', elementType: 'Label' },
  { key: 'dashboard.statPendingResults', category: 'Dashboards & Overview', label: 'Overview Metric: Pending Result Approvals', defaultValue: 'Pending Result Approvals', elementType: 'Label' },
  { key: 'dashboard.statPendingDues', category: 'Dashboards & Overview', label: 'Overview Metric: Pending Fee Dues', defaultValue: 'Pending Fee Dues', elementType: 'Label' },
  { key: 'dashboard.quickWorkflowsTitle', category: 'Dashboards & Overview', label: 'Quick Workflows Card Title', defaultValue: 'Quick Workflows', elementType: 'Heading' },
  { key: 'dashboard.recentAccountsTitle', category: 'Dashboards & Overview', label: 'Recent Accounts Table Title', defaultValue: 'Recent Institution Accounts', elementType: 'Heading' },
  { key: 'dashboard.settingsShortcut', category: 'Dashboards & Overview', label: 'Button: Institution Settings & Privacy', defaultValue: 'Institution Settings & Privacy', elementType: 'Button' },

  // Academic & Users
  { key: 'academic.sessionsTitle', category: 'Academic & Users', label: 'Sessions Heading', defaultValue: 'Academic Sessions', elementType: 'Heading' },
  { key: 'academic.classesTitle', category: 'Academic & Users', label: 'Classes & Sections Heading', defaultValue: 'Classes & Sections', elementType: 'Heading' },
  { key: 'academic.subjectsTitle', category: 'Academic & Users', label: 'Subjects & Teachers Heading', defaultValue: 'Subjects & Teacher Assignment', elementType: 'Heading' },
  { key: 'academic.usersTitle', category: 'Academic & Users', label: 'Admissions & Staff Heading', defaultValue: 'Admissions, Students & Staff Directory', elementType: 'Heading' },
  { key: 'academic.guardiansTitle', category: 'Academic & Users', label: 'Guardian Links Heading', defaultValue: 'Parent & Guardian Portal Linking', elementType: 'Heading' },
  { key: 'academic.importCsvButton', category: 'Academic & Users', label: 'Button: Import CSV', defaultValue: 'Import CSV', elementType: 'Button' },
  { key: 'academic.exportCsvButton', category: 'Academic & Users', label: 'Button: Export CSV', defaultValue: 'Export CSV', elementType: 'Button' },

  // Examinations & Results
  { key: 'exams.title', category: 'Examinations & Results', label: 'Examinations Heading', defaultValue: 'Examinations, Grading & Promotions', elementType: 'Heading' },
  { key: 'exams.tabExams', category: 'Examinations & Results', label: 'Tab: Examinations', defaultValue: 'Examinations', elementType: 'Tab' },
  { key: 'exams.tabMarks', category: 'Examinations & Results', label: 'Tab: Mark Entry', defaultValue: 'Mark Entry', elementType: 'Tab' },
  { key: 'exams.tabResults', category: 'Examinations & Results', label: 'Tab: Result', defaultValue: 'Result', elementType: 'Tab' },
  { key: 'exams.tabTabulation', category: 'Examinations & Results', label: 'Tab: Tabulation', defaultValue: 'Tabulation', elementType: 'Tab' },
  { key: 'exams.tabPromotions', category: 'Examinations & Results', label: 'Tab: Student Promotion', defaultValue: 'Student Promotion', elementType: 'Tab' },
  { key: 'exams.saveMarksButton', category: 'Examinations & Results', label: 'Button: Save Marks', defaultValue: 'Save Draft Marks', elementType: 'Button' },

  // Finance & Counter Cash
  { key: 'finance.title', category: 'Finance & Counter Cash', label: 'Finance Module Heading', defaultValue: 'Fee Management & Payment Collection', elementType: 'Heading' },
  { key: 'finance.tabOverview', category: 'Finance & Counter Cash', label: 'Tab: Collection Overview', defaultValue: 'Collection Overview', elementType: 'Tab' },
  { key: 'finance.tabDues', category: 'Finance & Counter Cash', label: 'Tab: Student Fee Dues', defaultValue: 'Student Fee Dues', elementType: 'Tab' },
  { key: 'finance.tabCash', category: 'Finance & Counter Cash', label: 'Tab: Counter Cash Collection', defaultValue: 'Counter Cash Collection', elementType: 'Tab' },
  { key: 'finance.tabPurposes', category: 'Finance & Counter Cash', label: 'Tab: Fee Purposes & Structures', defaultValue: 'Fee Purposes & Structures', elementType: 'Tab' },
  { key: 'finance.tabTransactions', category: 'Finance & Counter Cash', label: 'Tab: Transactions & Invoices', defaultValue: 'Transactions & Invoices', elementType: 'Tab' },
  { key: 'finance.tabGateways', category: 'Finance & Counter Cash', label: 'Tab: Payment & Bank Setup', defaultValue: 'Payment & Bank Setup', elementType: 'Tab' },
  { key: 'finance.cashTitle', category: 'Finance & Counter Cash', label: 'Counter Cash Heading', defaultValue: 'Counter Cash Payment Collection', elementType: 'Heading' },
  { key: 'finance.cashStudentLabel', category: 'Finance & Counter Cash', label: 'Counter Cash: Select Student ID Label', defaultValue: 'Select Student ID', elementType: 'Label' },
  { key: 'finance.cashAddPurposeButton', category: 'Finance & Counter Cash', label: 'Counter Cash: Add Purpose Button', defaultValue: 'Add Payment Purpose', elementType: 'Button' },
  { key: 'finance.cashSummaryTitle', category: 'Finance & Counter Cash', label: 'Counter Cash: Summary Panel Heading', defaultValue: 'Payment Collection Summary', elementType: 'Heading' },
  { key: 'finance.cashGrandTotalLabel', category: 'Finance & Counter Cash', label: 'Counter Cash: Grand Total Label', defaultValue: 'Grand Total', elementType: 'Label' },
  { key: 'finance.cashReviewButton', category: 'Finance & Counter Cash', label: 'Counter Cash: Review Button', defaultValue: 'Review & Confirm', elementType: 'Button' },
  { key: 'finance.cashConfirmButton', category: 'Finance & Counter Cash', label: 'Counter Cash: Complete Collection Button', defaultValue: 'Confirm & Complete Cash Collection', elementType: 'Button' },

  // Governance & Common UI
  { key: 'governance.title', category: 'Governance & Common UI', label: 'Governance Heading', defaultValue: 'Governance, Notices & Audit Logs', elementType: 'Heading' },
  { key: 'governance.tabNotices', category: 'Governance & Common UI', label: 'Tab: Notice Board', defaultValue: 'Notice Board', elementType: 'Tab' },
  { key: 'governance.tabAudit', category: 'Governance & Common UI', label: 'Tab: Audit Logs', defaultValue: 'Audit Logs', elementType: 'Tab' },
  { key: 'governance.tabSettings', category: 'Governance & Common UI', label: 'Tab: Settings & Privacy', defaultValue: 'Settings & Privacy', elementType: 'Tab' },
  { key: 'common.saveButton', category: 'Governance & Common UI', label: 'Dialog/Form Button: Save', defaultValue: 'Save', elementType: 'Button' },
  { key: 'common.cancelButton', category: 'Governance & Common UI', label: 'Dialog Button: Cancel', defaultValue: 'Cancel', elementType: 'Dialog' },
  { key: 'common.confirmButton', category: 'Governance & Common UI', label: 'Dialog Button: Confirm', defaultValue: 'Confirm', elementType: 'Dialog' },
  { key: 'common.closeButton', category: 'Governance & Common UI', label: 'Dialog Button: Close', defaultValue: 'Close', elementType: 'Dialog' },
];

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '1d4ed8';
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g).toString(16).padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`;
}

export function mixHexColors(hexA: string, hexB: string, weightA: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w = Math.max(0, Math.min(1, weightA));
  return rgbToHex(r1 * w + r2 * (1 - w), g1 * w + g2 * (1 - w), b1 * w + b2 * (1 - w));
}

export function getRelativeLuminance(hex: string): number {
  const [r8, g8, b8] = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const l1 = getRelativeLuminance(hexA);
  const l2 = getRelativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

export function getContrastingTextColor(hex: string): string {
  const whiteContrast = getContrastRatio(hex, '#ffffff');
  const darkContrast = getContrastRatio(hex, '#0f172a');
  return darkContrast > whiteContrast && whiteContrast < 4.5 ? '#0f172a' : '#ffffff';
}

export function ensureWcagContrast(
  foregroundHex: string,
  backgroundHex: string,
  minRatio = 4.5
): string {
  if (getContrastRatio(foregroundHex, backgroundHex) >= minRatio) {
    return foregroundHex;
  }
  const bgLum = getRelativeLuminance(backgroundHex);
  const target = bgLum > 0.5 ? '#0f172a' : '#ffffff';
  for (let step = 1; step <= 16; step++) {
    const weight = 1 - step / 16;
    const candidate = mixHexColors(foregroundHex, target, weight);
    if (getContrastRatio(candidate, backgroundHex) >= minRatio) {
      return candidate;
    }
  }
  return target;
}

export function findBrandColorMatch(
  hex?: string
): { family: BrandColorFamily; shade: BrandColorShade } | null {
  if (!hex) return null;
  const normalized = hex.trim().toLowerCase();
  for (const family of BRAND_COLOR_FAMILIES) {
    for (const shade of family.shades) {
      if (shade.hex.toLowerCase() === normalized) {
        return { family, shade };
      }
    }
  }
  return null;
}

export function buildThemeFromPrimaryColor(
  primaryHex: string,
  surfaceStyle: ThemeSurfaceStyle = 'crisp_light',
  baseTheme: UiThemeConfig = {}
): UiThemeConfig {
  const primary = /^#[0-9a-fA-F]{6}$/.test(primaryHex) ? primaryHex.toLowerCase() : DEFAULT_UI_THEME.primaryColor;
  const primaryHover =
    getRelativeLuminance(primary) < 0.05
      ? mixHexColors(primary, '#ffffff', 0.85)
      : mixHexColors(primary, '#0f172a', 0.8);
  const primaryText = getContrastingTextColor(primary);
  const selectedBg = mixHexColors(primary, '#ffffff', 0.11);
  const selectedText = ensureWcagContrast(mixHexColors(primary, '#0f172a', 0.82), selectedBg, 4.5);

  if (surfaceStyle === 'deep_sidebar') {
    const sidebarBg = mixHexColors(primary, '#0f172a', 0.38);
    const sidebarText = '#e2e8f0';
    const sidebarIcon = '#cbd5e1';
    const sidebarActiveBg = mixHexColors(primary, '#ffffff', 0.12);
    const sidebarActiveText = ensureWcagContrast(mixHexColors(primary, '#0f172a', 0.85), sidebarActiveBg, 4.5);

    const topbarBg = primary;
    const topbarText = getContrastingTextColor(topbarBg);
    const topbarIcon = topbarText;

    return {
      ...baseTheme,
      primaryColor: primary,
      primaryHoverColor: primaryHover,
      primaryTextColor: primaryText,
      selectedBgColor: selectedBg,
      selectedTextColor: selectedText,
      sidebarBgColor: sidebarBg,
      sidebarTextColor: sidebarText,
      sidebarIconColor: sidebarIcon,
      sidebarActiveBgColor: sidebarActiveBg,
      sidebarActiveTextColor: sidebarActiveText,
      topbarBgColor: topbarBg,
      topbarTextColor: topbarText,
      topbarIconColor: topbarIcon,
      topbarMenuBgColor: DEFAULT_UI_THEME.topbarMenuBgColor,
      topbarMenuTextColor: DEFAULT_UI_THEME.topbarMenuTextColor,
    };
  }

  if (surfaceStyle === 'tinted_header') {
    const topbarBg = primary;
    const topbarText = getContrastingTextColor(topbarBg);
    return {
      ...baseTheme,
      primaryColor: primary,
      primaryHoverColor: primaryHover,
      primaryTextColor: primaryText,
      selectedBgColor: selectedBg,
      selectedTextColor: selectedText,
      sidebarBgColor: DEFAULT_UI_THEME.sidebarBgColor,
      sidebarTextColor: DEFAULT_UI_THEME.sidebarTextColor,
      sidebarIconColor: ensureWcagContrast(mixHexColors(primary, '#64748b', 0.45), '#ffffff', 3.2),
      sidebarActiveBgColor: selectedBg,
      sidebarActiveTextColor: selectedText,
      topbarBgColor: topbarBg,
      topbarTextColor: topbarText,
      topbarIconColor: topbarText,
      topbarMenuBgColor: DEFAULT_UI_THEME.topbarMenuBgColor,
      topbarMenuTextColor: DEFAULT_UI_THEME.topbarMenuTextColor,
    };
  }

  // crisp_light default
  return {
    ...baseTheme,
    primaryColor: primary,
    primaryHoverColor: primaryHover,
    primaryTextColor: primaryText,
    selectedBgColor: selectedBg,
    selectedTextColor: selectedText,
    sidebarBgColor: DEFAULT_UI_THEME.sidebarBgColor,
    sidebarTextColor: DEFAULT_UI_THEME.sidebarTextColor,
    sidebarIconColor: ensureWcagContrast(mixHexColors(primary, '#64748b', 0.35), '#ffffff', 3.2),
    sidebarActiveBgColor: selectedBg,
    sidebarActiveTextColor: selectedText,
    topbarBgColor: DEFAULT_UI_THEME.topbarBgColor,
    topbarTextColor: DEFAULT_UI_THEME.topbarTextColor,
    topbarIconColor: ensureWcagContrast(mixHexColors(primary, '#475569', 0.4), '#ffffff', 4.5),
    topbarMenuBgColor: DEFAULT_UI_THEME.topbarMenuBgColor,
    topbarMenuTextColor: DEFAULT_UI_THEME.topbarMenuTextColor,
  };
}

export function buildThemeCssVariables(
  themeInput: UiThemeConfig | null | undefined = {},
  fallbackBrandColor = '#1d4ed8'
): Record<string, string> {
  const theme = themeInput ?? {};
  const primary = theme.primaryColor || fallbackBrandColor || DEFAULT_UI_THEME.primaryColor;
  const primaryHover =
    theme.primaryHoverColor ||
    (getRelativeLuminance(primary) < 0.05
      ? mixHexColors(primary, '#ffffff', 0.85)
      : mixHexColors(primary, '#0f172a', 0.8));
  const primaryText = theme.primaryTextColor || getContrastingTextColor(primary);
  const selectedBg = theme.selectedBgColor || mixHexColors(primary, '#ffffff', 0.11);
  const rawSelectedText = theme.selectedTextColor || mixHexColors(primary, '#0f172a', 0.85);
  const selectedText = ensureWcagContrast(rawSelectedText, selectedBg, 4.5);

  const hoverBg = theme.hoverBgColor || DEFAULT_UI_THEME.hoverBgColor;
  const bg = theme.backgroundColor || DEFAULT_UI_THEME.backgroundColor;
  const surface = theme.surfaceColor || DEFAULT_UI_THEME.surfaceColor;
  const text = theme.textColor || DEFAULT_UI_THEME.textColor;
  const muted = theme.mutedTextColor || DEFAULT_UI_THEME.mutedTextColor;
  const border = theme.borderColor || DEFAULT_UI_THEME.borderColor;
  const secBg = theme.buttonSecondaryBg || DEFAULT_UI_THEME.buttonSecondaryBg;
  const secText = theme.buttonSecondaryText || DEFAULT_UI_THEME.buttonSecondaryText;

  const sidebarBg = theme.sidebarBgColor || surface;
  const sidebarText = ensureWcagContrast(theme.sidebarTextColor || DEFAULT_UI_THEME.sidebarTextColor, sidebarBg, 4.5);
  const sidebarActiveBg = theme.sidebarActiveBgColor || selectedBg;
  const sidebarActiveText = ensureWcagContrast(
    theme.sidebarActiveTextColor || selectedText,
    sidebarActiveBg,
    4.5
  );
  const sidebarIcon = ensureWcagContrast(theme.sidebarIconColor || muted, sidebarBg, 3.0);

  const topbarBg = theme.topbarBgColor || surface;
  const topbarText = ensureWcagContrast(theme.topbarTextColor || text, topbarBg, 4.5);
  const topbarIcon = ensureWcagContrast(theme.topbarIconColor || DEFAULT_UI_THEME.topbarIconColor, topbarBg, 3.5);
  const topbarMenuBg = theme.topbarMenuBgColor || surface;
  const topbarMenuText = ensureWcagContrast(theme.topbarMenuTextColor || text, topbarMenuBg, 4.5);

  const linkColor = ensureWcagContrast(primary, surface, 4.5);
  const linkHover = ensureWcagContrast(primaryHover, surface, 4.5);
  const focusRing = ensureWcagContrast(primary, surface, 3.0);
  const sidebarHoverBg =
    getRelativeLuminance(sidebarBg) < 0.35
      ? mixHexColors('#ffffff', sidebarBg, 0.12)
      : hoverBg;

  const radiusMd =
    theme.borderRadius === 'sharp' ? '2px' : theme.borderRadius === 'rounded' ? '10px' : '6px';
  const radiusLg =
    theme.borderRadius === 'sharp' ? '4px' : theme.borderRadius === 'rounded' ? '14px' : '8px';

  const scaleFactor =
    theme.fontScale === 'compact' ? '13.5px' : theme.fontScale === 'comfortable' ? '15.5px' : '14.5px';

  return {
    '--color-blue-50': selectedBg,
    '--color-blue-100': mixHexColors(primary, '#ffffff', 0.18),
    '--color-blue-200': mixHexColors(primary, '#ffffff', 0.34),
    '--color-blue-300': mixHexColors(primary, '#ffffff', 0.52),
    '--color-blue-400': mixHexColors(primary, '#ffffff', 0.68),
    '--color-blue-500': mixHexColors(primary, '#ffffff', 0.82),
    '--color-blue-600': linkColor,
    '--color-blue-700': primary,
    '--color-blue-800': primaryHover,
    '--color-blue-900': mixHexColors(primary, '#0f172a', 0.65),
    '--ui-btn-bg': primary,
    '--ui-btn-hover': primaryHover,
    '--ui-btn-text': primaryText,
    '--ui-selected-bg': selectedBg,
    '--ui-selected-text': selectedText,
    '--ui-link-color': linkColor,
    '--ui-link-hover': linkHover,
    '--ui-focus-ring': focusRing,
    '--ui-hover-bg': hoverBg,
    '--ui-sidebar-hover-bg': sidebarHoverBg,
    '--ui-bg': bg,
    '--ui-surface': surface,
    '--ui-text': text,
    '--ui-muted': muted,
    '--ui-border': border,
    '--ui-btn-sec-bg': secBg,
    '--ui-btn-sec-text': secText,
    '--ui-sidebar-bg': sidebarBg,
    '--ui-sidebar-text': sidebarText,
    '--ui-sidebar-active-bg': sidebarActiveBg,
    '--ui-sidebar-active-text': sidebarActiveText,
    '--ui-sidebar-icon': sidebarIcon,
    '--ui-topbar-bg': topbarBg,
    '--ui-topbar-text': topbarText,
    '--ui-topbar-icon': topbarIcon,
    '--ui-topbar-menu-bg': topbarMenuBg,
    '--ui-topbar-menu-text': topbarMenuText,
    '--ui-radius-md': radiusMd,
    '--ui-radius-lg': radiusLg,
    '--ui-font-base': scaleFactor,
  };
}
