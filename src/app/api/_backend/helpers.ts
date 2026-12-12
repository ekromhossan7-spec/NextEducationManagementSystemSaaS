import { randomInt } from './webCrypto';
import {
  DEFAULT_FIELD_PERMISSIONS,
  DEFAULT_GRADING_SCALE,
  DEFAULT_PROMOTION_RULES,
  ensureInstitutionDefaults,
  execSql,
  queryAll,
  queryOne,
  type SqlExecutor,
} from './db';
import type { RoleName } from './auth';

export interface FieldPermissions {
  teacherViewGuardianPhone: boolean;
  teacherViewStudentAddress: boolean;
  accountantViewGuardianPhone: boolean;
  accountantViewStudentAddress: boolean;
  accountantViewServiceBook: boolean;
}

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeText(value: unknown, maxLen = 200): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email) && email.length <= 160;
}

export function sanitizeHexColor(value: unknown, fallback = '#1d4ed8'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function sanitizeLogoUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > 900_000) {
    throw new Error('Logo image exceeds maximum allowed size (650 KB).');
  }
  if (/^\/api\/storage\/[A-Za-z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed.slice(0, 500);
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed.slice(0, 500);
    }
  } catch {
    // invalid URL
  }
  throw new Error('Logo must be a valid PNG, JPG, WebP, or GIF image or HTTP(S) image URL.');
}

export function sanitizeAttachmentUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > 900_000) {
    throw new Error('Attachment exceeds maximum allowed size (650 KB).');
  }
  if (/^\/api\/storage\/[A-Za-z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed.slice(0, 500);
  }
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed.slice(0, 500);
    }
  } catch {
    // invalid URL
  }
  throw new Error('Attachment must be a valid PNG, JPG, WebP, GIF, PDF file or HTTP(S) URL.');
}

export function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysToIsoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function generateOrgCode(orgName: string): Promise<string> {
  const base =
    orgName
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6) || 'INST';
  let candidate = `${base}-${randomInt(100, 999)}`;
  let attempts = 0;
  while (attempts < 10) {
    const existing = await queryOne('SELECT id FROM organizations WHERE code = ?', [candidate]);
    if (!existing) return candidate;
    candidate = `${base}-${randomInt(1000, 9999)}`;
    attempts++;
  }
  return `${base}-${Date.now().toString().slice(-4)}`;
}

export async function getCurrentSubscriptionForOrg(orgId: number) {
  return queryOne<{
    id: number;
    organization_id: number;
    plan_id: number;
    status: string;
    start_date: string;
    expiry_date: string;
    updated_at: string;
    plan_name: string;
    plan_description: string;
    monthly_price: number;
    yearly_price: number;
    max_users: number;
    max_students: number;
    max_teachers: number;
    duration_days: number;
  }>(
    `SELECT
       s.id,
       s.organization_id,
       s.plan_id,
       s.status,
       s.start_date,
       s.expiry_date,
       s.updated_at,
       p.name as plan_name,
       p.description as plan_description,
       p.monthly_price,
       p.yearly_price,
       p.max_users,
       p.max_students,
       p.max_teachers,
       p.duration_days
     FROM subscriptions s
     JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.organization_id = ? AND s.is_current = 1
     ORDER BY s.id DESC
     LIMIT 1`,
    [orgId]
  );
}

export async function checkOrgUserLimit(orgId: number): Promise<{ allowed: boolean; reason?: string }> {
  const sub = await getCurrentSubscriptionForOrg(orgId);
  if (!sub) {
    return { allowed: false, reason: 'No active subscription found for this institution.' };
  }
  if (sub.status !== 'active' && sub.status !== 'trial') {
    return {
      allowed: false,
      reason: `Subscription is currently ${sub.status}. Active or trial subscription required to add users.`,
    };
  }
  const countRow = await queryOne<{ count: number }>(
    'SELECT COUNT(*) as count FROM users WHERE organization_id = ? AND COALESCE(is_deleted, 0) = 0',
    [orgId]
  );
  if (Number(countRow?.count ?? 0) >= Number(sub.max_users)) {
    return { allowed: false, reason: `User limit (${sub.max_users}) reached for the ${sub.plan_name} plan.` };
  }
  return { allowed: true };
}

const ROLE_PRIORITY_ORDER: RoleName[] = [
  'super_admin',
  'org_owner',
  'org_admin',
  'academic_admin',
  'accountant',
  'teacher',
  'others',
  'guardian',
  'student',
];

export async function syncUserPersistentRoles(userId: number, executor?: SqlExecutor): Promise<RoleName[]> {
  const rows = await queryAll<{ name: RoleName }>(
    `SELECT r.name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     WHERE ur.user_id = ?`,
    [userId],
    executor
  );
  const rawSet = new Set(rows.map((r) => r.name));
  const ordered = ROLE_PRIORITY_ORDER.filter((r) => rawSet.has(r));
  await execSql(
    `UPDATE users
     SET persistent_role = ?,
         persistent_roles_json = ?,
         role_updated_at = datetime('now')
     WHERE id = ?`,
    [ordered[0] || '', JSON.stringify(ordered), userId],
    executor
  );
  return ordered;
}

export async function setUserRole(userId: number, roleName: RoleName, executor?: SqlExecutor): Promise<void> {
  const roleRow = await queryOne<{ id: number }>('SELECT id FROM roles WHERE name = ?', [roleName], executor);
  if (!roleRow) {
    throw new Error(`Invalid role: ${roleName}`);
  }
  await execSql('DELETE FROM user_roles WHERE user_id = ?', [userId], executor);
  await execSql('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roleRow.id], executor);
  await syncUserPersistentRoles(userId, executor);
}

export async function addUserRole(userId: number, roleName: RoleName, executor?: SqlExecutor): Promise<boolean> {
  const roleRow = await queryOne<{ id: number }>('SELECT id FROM roles WHERE name = ?', [roleName], executor);
  if (!roleRow) {
    throw new Error(`Invalid role: ${roleName}`);
  }
  const existing = await queryOne<{ id: number }>(
    'SELECT id FROM user_roles WHERE user_id = ? AND role_id = ?',
    [userId, roleRow.id],
    executor
  );
  if (existing) {
    await syncUserPersistentRoles(userId, executor);
    return false;
  }
  await execSql('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [userId, roleRow.id], executor);
  await syncUserPersistentRoles(userId, executor);
  return true;
}

export async function removeUserRoles(
  userId: number,
  roleNames?: RoleName[],
  executor?: SqlExecutor
): Promise<number> {
  if (roleNames && roleNames.length > 0) {
    const placeholders = roleNames.map(() => '?').join(',');
    const res = await execSql(
      `DELETE FROM user_roles
       WHERE user_id = ?
         AND role_id IN (SELECT id FROM roles WHERE name IN (${placeholders}))`,
      [userId, ...roleNames],
      executor
    );
    await syncUserPersistentRoles(userId, executor);
    return res.rowsAffected;
  }
  const res = await execSql('DELETE FROM user_roles WHERE user_id = ?', [userId], executor);
  await syncUserPersistentRoles(userId, executor);
  return res.rowsAffected;
}

export async function generateUniqueNumericOrgCode(executor?: SqlExecutor): Promise<string> {
  const rows = await queryAll<{ numeric_code: string | null }>(
    'SELECT numeric_code FROM organizations WHERE numeric_code IS NOT NULL',
    [],
    executor
  );
  const used = new Set(rows.map((r) => String(r.numeric_code)));
  let candidateNum = 1001;
  for (const c of used) {
    if (/^\d{4}$/.test(c)) {
      const n = Number(c);
      if (n >= candidateNum && n < 9999) candidateNum = n + 1;
    }
  }
  while (used.has(String(candidateNum)) && candidateNum <= 9999) {
    candidateNum++;
  }
  if (!used.has(String(candidateNum)) && candidateNum <= 9999) {
    return String(candidateNum);
  }
  for (let i = 0; i < 50; i++) {
    const rand = String(randomInt(1001, 9999));
    if (!used.has(rand)) return rand;
  }
  return String(Date.now()).slice(-4);
}

export async function generateUniqueStudentCode(orgId: number, executor?: SqlExecutor): Promise<string> {
  const year = new Date().getFullYear();
  const rows = await queryAll<{ student_code: string | null }>(
    'SELECT student_code FROM student_profiles WHERE organization_id = ?',
    [orgId],
    executor
  );
  const used = new Set(rows.map((r) => String(r.student_code || '').trim()));
  let seq = 1;
  const yearPrefix = String(year);
  for (const code of used) {
    if (code.startsWith(yearPrefix) && /^\d+$/.test(code)) {
      const suffix = Number(code.slice(yearPrefix.length));
      if (Number.isInteger(suffix) && suffix >= seq) {
        seq = suffix + 1;
      }
    }
  }
  let candidate = `${yearPrefix}${String(seq).padStart(4, '0')}`;
  while (used.has(candidate)) {
    seq++;
    candidate = `${yearPrefix}${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

export async function generateUniqueLoginUserId(orgId: number, executor?: SqlExecutor): Promise<string> {
  const orgRow = await queryOne<{ numeric_code: string | null }>(
    'SELECT numeric_code FROM organizations WHERE id = ?',
    [orgId],
    executor
  );
  let orgNumericCode = orgRow?.numeric_code && /^\d{4}$/.test(orgRow.numeric_code) ? orgRow.numeric_code : '';
  if (!orgNumericCode) {
    orgNumericCode = await generateUniqueNumericOrgCode(executor);
    await execSql('UPDATE organizations SET numeric_code = ? WHERE id = ?', [orgNumericCode, orgId], executor);
  }

  const existingRows = await queryAll<{ login_user_id: string }>(
    `SELECT login_user_id FROM users
     WHERE login_user_id IS NOT NULL AND login_user_id LIKE ?`,
    [`${orgNumericCode}%`],
    executor
  );

  let maxSerial = 0;
  for (const r of existingRows) {
    const val = String(r.login_user_id || '').trim();
    if (val.startsWith(orgNumericCode) && /^\d{8,10}$/.test(val)) {
      const suffix = Number(val.slice(orgNumericCode.length));
      if (Number.isInteger(suffix) && suffix > maxSerial) {
        maxSerial = suffix;
      }
    }
  }

  let serial = Math.max(1, maxSerial + 1);
  while (serial <= 999999) {
    const candidate = `${orgNumericCode}${String(serial).padStart(4, '0')}`;
    const conflict = await queryOne<{ id: number }>(
      'SELECT id FROM users WHERE login_user_id = ?',
      [candidate],
      executor
    );
    if (!conflict) {
      return candidate;
    }
    serial++;
  }
  throw new Error('Exhausted Login User ID range for institution.');
}

export async function generateUniqueStudentLoginUserId(orgId: number, executor?: SqlExecutor): Promise<string> {
  return generateUniqueLoginUserId(orgId, executor);
}

export function generateTemporaryPassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const chars = [
    upper[randomInt(0, upper.length)],
    lower[randomInt(0, lower.length)],
    digits[randomInt(0, digits.length)],
  ];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export interface GradingRule {
  grade: string;
  minPercent: number;
  maxPercent: number;
  gpa: number;
}

export interface StudentConfig {
  studentIdPrefix: string;
  admissionNumberPrefix: string;
  defaultAdmissionStatus: string;
  requiredFields: string[];
  requiredDocuments: string[];
  enableGroups?: boolean;
  availableGroups?: string[];
  enableShifts?: boolean;
  availableShifts?: string[];
}

export const DEFAULT_STUDENT_CONFIG: StudentConfig = {
  studentIdPrefix: '',
  admissionNumberPrefix: 'ADM-',
  defaultAdmissionStatus: 'approved',
  requiredFields: ['fullName', 'classId', 'gender'],
  requiredDocuments: ['Birth Certificate', 'Previous Transcripts'],
  enableGroups: false,
  availableGroups: [],
  enableShifts: false,
  availableShifts: [],
};

export interface PromotionRules {
  minGpa: number;
  minPercentage: number;
  allowWithFailedSubjects: boolean;
  maxFailedSubjects: number;
  requirePublishedExam: boolean;
}

export async function getInstitutionSettings(orgId: number, executor?: SqlExecutor): Promise<{
  gradingScale: GradingRule[];
  passingPercentage: number;
  enableMeritRank: boolean;
  fieldPermissions: FieldPermissions;
  studentConfig: StudentConfig;
  promotionRules: PromotionRules;
}> {
  await ensureInstitutionDefaults(orgId, executor);
  const row = await queryOne<{
    grading_scale_json: string;
    passing_percentage: number;
    enable_merit_rank: number;
    field_permissions_json: string;
    student_config_json: string;
    promotion_rules_json?: string;
  }>('SELECT * FROM institution_settings WHERE organization_id = ?', [orgId], executor);

  let gradingScale: GradingRule[] = DEFAULT_GRADING_SCALE;
  let fieldPermissions: FieldPermissions = DEFAULT_FIELD_PERMISSIONS;
  let studentConfig: StudentConfig = DEFAULT_STUDENT_CONFIG;
  let promotionRules: PromotionRules = { ...DEFAULT_PROMOTION_RULES };

  if (row?.grading_scale_json) {
    try {
      gradingScale = JSON.parse(row.grading_scale_json);
    } catch {
      gradingScale = DEFAULT_GRADING_SCALE;
    }
  }
  if (row?.field_permissions_json) {
    try {
      fieldPermissions = { ...DEFAULT_FIELD_PERMISSIONS, ...JSON.parse(row.field_permissions_json) };
    } catch {
      fieldPermissions = DEFAULT_FIELD_PERMISSIONS;
    }
  }
  if (row?.student_config_json) {
    try {
      const parsed = JSON.parse(row.student_config_json) as Partial<StudentConfig>;
      studentConfig = {
        ...DEFAULT_STUDENT_CONFIG,
        ...parsed,
        studentIdPrefix:
          typeof parsed.studentIdPrefix === 'string' && parsed.studentIdPrefix.trim().toUpperCase() === 'ST-'
            ? ''
            : String(parsed.studentIdPrefix || '').replace(/[A-Za-z-]/g, ''),
        requiredFields: Array.isArray(parsed.requiredFields)
          ? parsed.requiredFields.filter((f) => f !== 'email')
          : DEFAULT_STUDENT_CONFIG.requiredFields,
      };
    } catch {
      studentConfig = DEFAULT_STUDENT_CONFIG;
    }
  }
  if (row?.promotion_rules_json) {
    try {
      promotionRules = { ...DEFAULT_PROMOTION_RULES, ...JSON.parse(row.promotion_rules_json) };
    } catch {
      promotionRules = { ...DEFAULT_PROMOTION_RULES };
    }
  }

  return {
    gradingScale,
    passingPercentage: Number(row?.passing_percentage ?? 33),
    enableMeritRank: Number(row?.enable_merit_rank ?? 1) === 1,
    fieldPermissions,
    studentConfig,
    promotionRules,
  };
}

export function sanitizeStudentRecordForRole<T extends Record<string, unknown>>(
  row: T,
  role: RoleName,
  fieldPermissions: FieldPermissions
): T {
  if (role === 'org_owner' || role === 'org_admin' || role === 'academic_admin' || role === 'student' || role === 'guardian') {
    return row;
  }

  const clone = { ...row } as Record<string, unknown>;
  const canViewPhone =
    role === 'teacher'
      ? fieldPermissions.teacherViewGuardianPhone
      : role === 'accountant'
        ? fieldPermissions.accountantViewGuardianPhone
        : false;
  const canViewAddress =
    role === 'teacher'
      ? fieldPermissions.teacherViewStudentAddress
      : role === 'accountant'
        ? fieldPermissions.accountantViewStudentAddress
        : false;

  if (!canViewPhone) {
    if ('guardian_phone' in clone) clone.guardian_phone = 'Restricted';
    if ('father_mobile' in clone) clone.father_mobile = 'Restricted';
    if ('mother_mobile' in clone) clone.mother_mobile = 'Restricted';
    if ('emergency_contact' in clone) clone.emergency_contact = 'Restricted';
  }
  if (!canViewAddress) {
    if ('present_address' in clone) clone.present_address = 'Restricted';
    if ('permanent_address' in clone) clone.permanent_address = 'Restricted';
  }

  return clone as T;
}

export async function generateUniqueEmployeeCode(orgId: number, executor?: SqlExecutor): Promise<string> {
  const rows = await queryAll<{ employee_code: string | null }>(
    'SELECT employee_code FROM teacher_profiles WHERE organization_id = ?',
    [orgId],
    executor
  );
  const sspRows = await queryAll<{ employee_code: string | null }>(
    'SELECT employee_code FROM staff_salary_profiles WHERE organization_id = ?',
    [orgId],
    executor
  );
  const used = new Set<string>();
  for (const r of rows) {
    if (r.employee_code) used.add(String(r.employee_code).trim());
  }
  for (const r of sspRows) {
    if (r.employee_code) used.add(String(r.employee_code).trim());
  }

  let seq = 1;
  for (const code of used) {
    const match = code.match(/^(\d+)$/);
    if (match) {
      const num = Number(match[1]);
      if (Number.isInteger(num) && num >= seq) {
        seq = num + 1;
      }
    }
  }

  let candidate = String(seq);
  while (used.has(candidate)) {
    seq++;
    candidate = String(seq);
  }
  return candidate;
}
