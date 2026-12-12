import type { ApiRequest, ApiResponse, RouteNext } from './router';
import { execSql, queryAll, queryOne, type SqlExecutor } from './db';
import { getRuntimeEnvVar } from './env';
import {
  aesGcmDecryptHex,
  aesGcmEncryptHex,
  hashPassword as webHashPassword,
  randomBytes,
  randomHex,
  sha256Bytes,
  sha256Hex,
  verifyPassword as webVerifyPassword,
} from './webCrypto';

export type RoleName =
  | 'super_admin'
  | 'org_owner'
  | 'org_admin'
  | 'academic_admin'
  | 'accountant'
  | 'teacher'
  | 'student'
  | 'guardian'
  | 'others';

export const ALL_ROLES: RoleName[] = [
  'super_admin',
  'org_owner',
  'org_admin',
  'academic_admin',
  'accountant',
  'teacher',
  'student',
  'guardian',
  'others',
];

export const ORG_ADMIN_ROLES: RoleName[] = ['org_owner', 'org_admin'];
export const ACADEMIC_ROLES: RoleName[] = ['org_owner', 'org_admin', 'academic_admin'];
export const FINANCE_ROLES: RoleName[] = ['org_owner', 'org_admin', 'accountant'];
export const STAFF_ROLES: RoleName[] = ['org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher'];

export interface AuthSubscriptionSummary {
  planName: string;
  status: string;
  computedStatus: 'active' | 'expiring_soon' | 'expired' | 'suspended';
  startDate: string;
  expiryDate: string;
  daysRemaining: number | null;
}

export interface AuthenticatedUser {
  id: number;
  organizationId: number | null;
  organizationName: string | null;
  organizationCode: string | null;
  organizationStatus: string | null;
  organizationType: string | null;
  organizationLogoUrl: string;
  organizationBrandColor: string;
  currency: string;
  fullName: string;
  email: string;
  loginUserId: string;
  status: string;
  emailVerified: boolean;
  pendingEmail: string | null;
  roles: RoleName[];
  primaryRole: RoleName;
  canCustomizeUi: boolean;
  subscription?: AuthSubscriptionSummary | null;
}

export function hasRole(user: AuthenticatedUser | undefined, ...allowed: RoleName[]): boolean {
  if (!user) return false;
  return allowed.some((r) => user.roles.includes(r));
}

export interface AuthRequest extends ApiRequest {
  user?: AuthenticatedUser;
  sessionToken?: string;
}

export const SESSION_COOKIE_NAME = 'edumanage_session';

// Server-side AES-256-GCM key derivation for payment gateway & student login credentials
let runtimeFallbackKey: Uint8Array | null = null;
let persistedFallbackSeed = '';

function getRuntimeFallbackKey(): Uint8Array {
  if (!runtimeFallbackKey) {
    runtimeFallbackKey = randomBytes(32);
  }
  return runtimeFallbackKey;
}

export function setPersistedEncryptionSeed(seed: string): void {
  persistedFallbackSeed = seed.trim();
}

async function getEncryptionKey(): Promise<Uint8Array> {
  const seed = (
    getRuntimeEnvVar('SESSION_SECRET') ||
    getRuntimeEnvVar('TURSO_AUTH_TOKEN') ||
    persistedFallbackSeed ||
    ''
  ).trim();
  if (!seed) return getRuntimeFallbackKey();
  return sha256Bytes(seed);
}

export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await getEncryptionKey();
  return aesGcmEncryptHex(plaintext, key);
}

export async function decryptSecret(ciphertext: string): Promise<string> {
  if (!ciphertext || typeof ciphertext !== 'string') return '';
  const key = await getEncryptionKey();
  return aesGcmDecryptHex(ciphertext, key);
}

export async function hashPassword(password: string): Promise<string> {
  return webHashPassword(password);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return webVerifyPassword(password, storedHash);
}

export async function hashSessionToken(rawToken: string): Promise<string> {
  return sha256Hex(rawToken);
}

export async function createSession(
  userId: number,
  remember: boolean
): Promise<{ token: string; expiresAt: Date }> {
  const rawToken = randomHex(32);
  const tokenHash = await hashSessionToken(rawToken);
  const ttlMs = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  await execSql('DELETE FROM sessions WHERE expires_at < ?', [new Date().toISOString()]);
  await execSql(
    `INSERT INTO sessions (token_hash, user_id, remember, expires_at)
     VALUES (?, ?, ?, ?)`,
    [tokenHash, userId, remember ? 1 : 0, expiresAt.toISOString()]
  );

  return { token: rawToken, expiresAt };
}

export async function revokeSession(rawToken: string): Promise<void> {
  const tokenHash = await hashSessionToken(rawToken);
  await execSql('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
}

export function getEnvSuperAdminConfig(): { email: string; password: string } | null {
  const envPassword = getRuntimeEnvVar('SUPER_ADMIN_PASSWORD').trim();
  if (!envPassword) return null;
  const envEmail = (getRuntimeEnvVar('SUPER_ADMIN_EMAIL') || 'superadmin@edumanage.local').trim().toLowerCase();
  return { email: envEmail, password: envPassword };
}

export async function hasSuperAdminInDb(executor?: SqlExecutor): Promise<boolean> {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*) as count
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     JOIN users u ON u.id = ur.user_id
     WHERE r.name = 'super_admin' AND COALESCE(u.is_deleted, 0) = 0`,
    [],
    executor
  );
  return Number(row?.count ?? 0) > 0;
}

export async function loadUserById(userId: number): Promise<AuthenticatedUser | null> {
  const userRow = await queryOne<{
    id: number;
    organization_id: number | null;
    full_name: string;
    email: string | null;
    login_user_id: string | null;
    status: string;
    is_deleted: number;
    email_verified: number;
    pending_email: string | null;
    persistent_role: string | null;
    persistent_roles_json: string | null;
    org_name: string | null;
    org_code: string | null;
    org_status: string | null;
    org_type: string | null;
    org_logo_url: string | null;
    org_brand_color: string | null;
    currency: string | null;
  }>(
    `SELECT
       u.id,
       u.organization_id,
       u.full_name,
       COALESCE(u.email, '') as email,
       COALESCE(u.login_user_id, '') as login_user_id,
       u.status,
       COALESCE(u.is_deleted, 0) as is_deleted,
       u.email_verified,
       u.pending_email,
       COALESCE(u.persistent_role, '') as persistent_role,
       COALESCE(u.persistent_roles_json, '[]') as persistent_roles_json,
       o.name as org_name,
       o.code as org_code,
       o.status as org_status,
       o.institution_type as org_type,
       o.logo_url as org_logo_url,
       o.brand_color as org_brand_color,
       o.currency
     FROM users u
     LEFT JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = ?`,
    [userId]
  );

  if (!userRow || Number(userRow.is_deleted) === 1) return null;

  const [roleRows, permRow] = await Promise.all([
    queryAll<{ name: RoleName }>(
      `SELECT r.name
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = ?`,
      [userId]
    ),
    queryOne<{ can_customize_ui: number; organization_id: number }>(
      'SELECT can_customize_ui, organization_id FROM ui_customization_permissions WHERE user_id = ?',
      [userId]
    ),
  ]);

  let roles = roleRows.map((r) => r.name);
  if (roles.length === 0) {
    const recovered: RoleName[] = [];
    if (userRow.persistent_roles_json) {
      try {
        const parsed = JSON.parse(userRow.persistent_roles_json);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && ALL_ROLES.includes(item as RoleName) && !recovered.includes(item as RoleName)) {
              recovered.push(item as RoleName);
            }
          }
        }
      } catch {
        // ignore invalid JSON
      }
    }
    if (
      userRow.persistent_role &&
      ALL_ROLES.includes(userRow.persistent_role as RoleName) &&
      !recovered.includes(userRow.persistent_role as RoleName)
    ) {
      recovered.push(userRow.persistent_role as RoleName);
    }
    if (recovered.length > 0) {
      roles = recovered;
      try {
        for (const rName of recovered) {
          await execSql(
            `INSERT OR IGNORE INTO user_roles (user_id, role_id)
             SELECT ?, r.id FROM roles r WHERE r.name = ?`,
            [userId, rName]
          );
        }
      } catch {
        // non-blocking self-heal
      }
    }
  }
  const primaryRole = (ALL_ROLES.find((r) => roles.includes(r)) || 'unassigned') as RoleName;
  const canCustomizeUi =
    roles.includes('super_admin') ||
    (roles.includes('academic_admin') &&
      userRow.organization_id !== null &&
      permRow !== undefined &&
      Number(permRow.organization_id) === Number(userRow.organization_id) &&
      Number(permRow.can_customize_ui) === 1);

  let subscription: AuthSubscriptionSummary | null = null;
  if (
    userRow.organization_id !== null &&
    roles.some((r) => ['org_owner', 'org_admin', 'academic_admin'].includes(r))
  ) {
    const subRow = await queryOne<{
      plan_name: string;
      status: string;
      start_date: string;
      expiry_date: string;
    }>(
      `SELECT s.status, s.start_date, s.expiry_date, p.name as plan_name
       FROM subscriptions s
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE s.organization_id = ? AND s.is_current = 1
       ORDER BY s.id DESC
       LIMIT 1`,
      [Number(userRow.organization_id)]
    );

    if (subRow) {
      const todayIso = new Date().toISOString().slice(0, 10);
      let daysRemaining: number | null = null;
      if (subRow.expiry_date) {
        const expMs = new Date(`${subRow.expiry_date}T00:00:00Z`).getTime();
        const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
        if (Number.isFinite(expMs) && Number.isFinite(todayMs)) {
          daysRemaining = Math.ceil((expMs - todayMs) / (24 * 60 * 60 * 1000));
        }
      }
      let computedStatus: AuthSubscriptionSummary['computedStatus'] = 'active';
      if (userRow.org_status !== 'active' || ['inactive', 'cancelled'].includes(subRow.status)) {
        computedStatus = 'suspended';
      } else if (subRow.status === 'expired' || (daysRemaining !== null && daysRemaining < 0)) {
        computedStatus = 'expired';
      } else if (daysRemaining !== null && daysRemaining <= 7) {
        computedStatus = 'expiring_soon';
      }
      subscription = {
        planName: subRow.plan_name,
        status: subRow.status,
        computedStatus,
        startDate: subRow.start_date,
        expiryDate: subRow.expiry_date,
        daysRemaining,
      };
    }
  }

  return {
    id: Number(userRow.id),
    organizationId: userRow.organization_id !== null ? Number(userRow.organization_id) : null,
    organizationName: userRow.org_name,
    organizationCode: userRow.org_code,
    organizationStatus: userRow.org_status,
    organizationType: userRow.org_type,
    organizationLogoUrl: userRow.org_logo_url || '',
    organizationBrandColor: userRow.org_brand_color || '#1d4ed8',
    currency: userRow.currency || 'BDT',
    fullName: userRow.full_name,
    email: userRow.email || '',
    loginUserId: userRow.login_user_id || '',
    status: userRow.status,
    emailVerified: Number(userRow.email_verified) === 1,
    pendingEmail: userRow.pending_email,
    roles,
    primaryRole,
    canCustomizeUi,
    subscription,
  };
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(value);
    }
  }
  return result;
}

export function extractTokenFromRequest(req: ApiRequest): { token: string | null; fromCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, fromCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], fromCookie: true };
  }
  return { token: null, fromCookie: false };
}

function isMutatingMethod(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

function verifyCsrfForCookieAuth(req: ApiRequest): boolean {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      return originHost === host;
    } catch {
      return false;
    }
  }
  return false;
}

export async function requireAuth(req: AuthRequest, res: ApiResponse, next: RouteNext): Promise<void> {
  try {
    const extracted = extractTokenFromRequest(req);
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || null;

    if (!extracted.token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const candidates: Array<{ token: string; fromCookie: boolean }> = [
      { token: extracted.token, fromCookie: extracted.fromCookie },
    ];
    if (!extracted.fromCookie && cookieToken && cookieToken !== extracted.token) {
      candidates.push({ token: cookieToken, fromCookie: true });
    }

    let validToken: string | null = null;
    let validUserId: number | null = null;
    let sawExpired = false;

    for (const candidate of candidates) {
      if (candidate.fromCookie && isMutatingMethod(req.method) && !verifyCsrfForCookieAuth(req)) {
        res.status(403).json({ error: 'Cross-site request blocked' });
        return;
      }

      const tokenHash = await hashSessionToken(candidate.token);
      const sessionRow = await queryOne<{ user_id: number; expires_at: string }>(
        `SELECT user_id, expires_at
         FROM sessions
         WHERE token_hash = ?`,
        [tokenHash]
      );

      if (!sessionRow) {
        continue;
      }

      if (new Date(sessionRow.expires_at).getTime() < Date.now()) {
        await execSql('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
        sawExpired = true;
        continue;
      }

      validToken = candidate.token;
      validUserId = Number(sessionRow.user_id);
      break;
    }

    if (!validToken || validUserId === null) {
      if (cookieToken) {
        clearSessionCookie(res, req);
      }
      res.status(401).json({ error: sawExpired ? 'Session expired' : 'Session invalid or expired' });
      return;
    }

    const user = await loadUserById(validUserId);
    if (!user) {
      if (cookieToken) {
        clearSessionCookie(res, req);
      }
      res.status(401).json({ error: 'User account not found' });
      return;
    }

    if (user.status !== 'active') {
      res.status(403).json({ error: 'Your account is currently inactive. Contact an administrator.' });
      return;
    }

    if (!user.roles.includes('super_admin') && user.organizationId !== null && user.organizationStatus !== 'active') {
      res.status(403).json({ error: 'Your institution account is currently inactive. Contact support.' });
      return;
    }

    req.user = user;
    req.sessionToken = validToken;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Authentication verification failed.' });
  }
}

export function requireRole(allowedRoles: RoleName[]) {
  return (req: AuthRequest, res: ApiResponse, next: RouteNext): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const hasAccess = req.user.roles.some((r) => allowedRoles.includes(r));
    if (!hasAccess) {
      res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
      return;
    }
    next();
  };
}

export function setSessionCookie(
  res: ApiResponse,
  req: ApiRequest,
  token: string,
  expiresAt: Date,
  remember = true
): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (remember) {
    parts.push(`Max-Age=${maxAgeSeconds}`);
  }
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: ApiResponse, req: ApiRequest): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function logActivity(params: {
  organizationId: number | null;
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  action: string;
  module: string;
  details?: string;
}, executor?: SqlExecutor): Promise<void> {
  await execSql(
    `INSERT INTO activity_logs (organization_id, actor_user_id, actor_name, actor_role, action, module, details)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      params.organizationId,
      params.actorUserId,
      params.actorName,
      params.actorRole,
      params.action,
      params.module,
      params.details || '',
    ],
    executor
  );
}

export function getClientIp(req: ApiRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return fwd[0].split(',')[0].trim().slice(0, 64);
  }
  return String(req.ip || '').replace(/^::ffff:/, '').slice(0, 64);
}

export async function logAuditEvent(params: {
  organizationId: number | null;
  actor: AuthenticatedUser;
  actionType: 'CREATE' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'PUBLISH' | 'REVERSE' | 'PAYMENT' | 'STATUS_CHANGE';
  module: string;
  entityType: string;
  entityId: string | number;
  entityLabel?: string;
  fieldName: string;
  previousValue?: string | number | null;
  newValue?: string | number | null;
  reason?: string;
  correlationId?: string;
  ipAddress?: string;
}, executor?: SqlExecutor): Promise<void> {
  const prevStr = params.previousValue === undefined || params.previousValue === null ? '' : String(params.previousValue);
  const nextStr = params.newValue === undefined || params.newValue === null ? '' : String(params.newValue);
  if (params.actionType === 'UPDATE' && prevStr === nextStr) return;

  await execSql(
    `INSERT INTO audit_logs (
       organization_id, actor_user_id, actor_name, actor_role, action_type, module,
       entity_type, entity_id, entity_label, field_name, previous_value, new_value, reason, correlation_id, ip_address
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.organizationId,
      params.actor.id,
      params.actor.fullName,
      params.actor.primaryRole,
      params.actionType,
      params.module,
      params.entityType,
      String(params.entityId),
      params.entityLabel || '',
      params.fieldName,
      prevStr,
      nextStr,
      params.reason || '',
      params.correlationId || globalThis.crypto.randomUUID().slice(0, 12),
      params.ipAddress || '',
    ],
    executor
  );
}
