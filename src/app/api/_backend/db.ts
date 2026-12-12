import { createClient, type Client, type InArgs, type Transaction } from '@libsql/client';
import { setPersistedEncryptionSeed } from './auth';
import {
  getCloudflareContextObject,
  getRuntimeEnvVar,
  isServerlessRuntimeEnv,
  prefetchCloudflareSecrets,
} from './env';
import { randomHex } from './webCrypto';

const VALID_DB_URL_PROTOCOL_RE = /^(libsql:\/\/|https?:\/\/|file:)/i;

function normalizeTursoUrl(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^TURSO_DATABASE_URL\s*=\s*/i, '')
    .replace(/^["']|["']$/g, '')
    .trim();

  return cleaned
    .replace(/^wss:\/\//i, 'https://')
    .replace(/^ws:\/\//i, 'http://')
    .replace(/^(?!https?:\/\/|libsql:\/\/|file:)([a-z0-9-]+\.turso\.io(?:\/.*)?)$/i, 'https://$1');
}

function normalizeTursoAuthToken(raw: string): string {
  return raw
    .trim()
    .replace(/^TURSO_AUTH_TOKEN\s*=\s*/i, '')
    .replace(/^["']|["']$/g, '')
    .replace(/^Bearer\s+/i, '')
    .replace(/\s+/g, '');
}

function isRemoteTursoUrl(url: string): boolean {
  return Boolean(url) && !url.startsWith('file:');
}

export function isRemoteTursoRuntime(): boolean {
  const url = normalizeTursoUrl(getRuntimeEnvVar('TURSO_DATABASE_URL'));
  return isRemoteTursoUrl(url);
}

function resolveValidatedDatabaseConfig(): { url: string; authToken?: string } {
  const tursoUrl = normalizeTursoUrl(getRuntimeEnvVar('TURSO_DATABASE_URL'));
  const tursoAuthToken = normalizeTursoAuthToken(getRuntimeEnvVar('TURSO_AUTH_TOKEN'));
  const serverless = isServerlessRuntimeEnv();

  let resolvedUrl = tursoUrl;

  if (!resolvedUrl) {
    if (serverless) {
      throw new Error(
        'TURSO_DATABASE_URL is missing for Cloudflare/serverless hosting. Set TURSO_DATABASE_URL (e.g. libsql://<db>-<org>.turso.io) and TURSO_AUTH_TOKEN in your Cloudflare Workers Variables and secrets and redeploy.'
      );
    }
    resolvedUrl = 'file:edumanage.db';
  }

  if (resolvedUrl.startsWith('eyJ')) {
    throw new Error(
      'Invalid TURSO_DATABASE_URL: received a JWT auth token (starting with "eyJ") instead of a database URL. Set TURSO_DATABASE_URL to your database URL (e.g. libsql://<db>-<org>.turso.io) and put the JWT token in TURSO_AUTH_TOKEN.'
    );
  }

  if (!VALID_DB_URL_PROTOCOL_RE.test(resolvedUrl)) {
    throw new Error(
      `Invalid TURSO_DATABASE_URL: expected a URL starting with "libsql://", "https://", "http://", or "file:", but received "${resolvedUrl.slice(0, 32)}${resolvedUrl.length > 32 ? '...' : ''}".`
    );
  }

  if (isRemoteTursoUrl(resolvedUrl)) {
    let parsedHost = '';
    try {
      parsedHost = new URL(resolvedUrl.replace(/^libsql:\/\//i, 'https://')).hostname.toLowerCase();
    } catch {
      throw new Error(
        'Invalid TURSO_DATABASE_URL format. Expected libsql://<db>-<org>.turso.io (run "turso db show <db> --url").'
      );
    }
    if (
      !parsedHost ||
      parsedHost === 'turso.tech' ||
      parsedHost === 'app.turso.tech' ||
      parsedHost === 'api.turso.tech'
    ) {
      throw new Error(
        'Invalid TURSO_DATABASE_URL: use your database URL (libsql://<db>-<org>.turso.io), not app.turso.tech or api.turso.tech.'
      );
    }

    const isLocalHttpDb = parsedHost === 'localhost' || parsedHost === '127.0.0.1';
    if (!tursoAuthToken && (serverless || !isLocalHttpDb)) {
      throw new Error(
        'TURSO_AUTH_TOKEN is missing. Set TURSO_AUTH_TOKEN in your Cloudflare Workers Variables and secrets (or environment variables) and redeploy.'
      );
    }
  }

  return {
    url: resolvedUrl,
    authToken: tursoAuthToken || undefined,
  };
}

const REQUEST_DB_CLIENT_SYMBOL = Symbol.for('__edumanage_request_db_client__');

interface RequestScopedClientEntry {
  key: string;
  client: Client;
}

let localDbInstance: Client | null = null;
let localCachedConfigKey = '';

export function getDb(): Client {
  const config = resolveValidatedDatabaseConfig();
  const nextKey = `${config.url}|${config.authToken ?? ''}`;

  // In Cloudflare Workers / serverless runtimes, never reuse a module-level client
  // across requests or cache a cold-start/build-time client; scope to the active request
  // context when available or create lazily per call.
  if (isServerlessRuntimeEnv()) {
    const cfCtx = getCloudflareContextObject();
    if (cfCtx) {
      const existing = cfCtx[REQUEST_DB_CLIENT_SYMBOL] as RequestScopedClientEntry | undefined;
      if (existing && existing.key === nextKey) {
        return existing.client;
      }
      const client = createClient(config);
      try {
        cfCtx[REQUEST_DB_CLIENT_SYMBOL] = { key: nextKey, client } satisfies RequestScopedClientEntry;
      } catch {
        // If context is frozen/non-extensible, return the fresh client directly
      }
      return client;
    }
    return createClient(config);
  }

  // Local Node.js dev (file:data/edumanage.db): reuse local SQLite handle until config changes
  if (!localDbInstance || localCachedConfigKey !== nextKey) {
    localDbInstance = createClient(config);
    localCachedConfigKey = nextKey;
  }
  return localDbInstance;
}

export const db: Client = new Proxy({} as Client, {
  get(_target, prop) {
    const client = getDb();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

function isTransientTursoGatewayError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /HTTP status (502|503|504)|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
}

async function withTursoStartupRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isRemoteTursoRuntime() || !isTransientTursoGatewayError(err) || i === attempts - 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * (i + 1)));
    }
  }
  throw lastError;
}

export interface SqlExecutor {
  execute: (stmt: { sql: string; args?: InArgs } | string) => Promise<{
    rows: Array<Record<string, unknown>>;
    lastInsertRowid: bigint | undefined;
    rowsAffected: number;
  }>;
}

export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  args: InArgs = [],
  executor: SqlExecutor = db
): Promise<T | undefined> {
  const result = await executor.execute({ sql, args });
  return result.rows[0] as T | undefined;
}

export async function queryAll<T = Record<string, unknown>>(
  sql: string,
  args: InArgs = [],
  executor: SqlExecutor = db
): Promise<T[]> {
  const result = await executor.execute({ sql, args });
  return result.rows as T[];
}

export async function execSql(
  sql: string,
  args: InArgs = [],
  executor: SqlExecutor = db
): Promise<{ lastInsertRowid: number; rowsAffected: number }> {
  const result = await executor.execute({ sql, args });
  return {
    lastInsertRowid: result.lastInsertRowid !== undefined ? Number(result.lastInsertRowid) : 0,
    rowsAffected: result.rowsAffected,
  };
}

export async function withTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const tx = await db.transaction('write');
  try {
    await tx.execute('PRAGMA foreign_keys = ON');
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      // ignore rollback error
    }
    throw err;
  } finally {
    tx.close();
  }
}

export const DEFAULT_GRADING_SCALE = [
  { grade: 'A+', minPercent: 80, maxPercent: 100, gpa: 5.0 },
  { grade: 'A', minPercent: 70, maxPercent: 79.99, gpa: 4.0 },
  { grade: 'A-', minPercent: 60, maxPercent: 69.99, gpa: 3.5 },
  { grade: 'B', minPercent: 50, maxPercent: 59.99, gpa: 3.0 },
  { grade: 'C', minPercent: 40, maxPercent: 49.99, gpa: 2.0 },
  { grade: 'D', minPercent: 33, maxPercent: 39.99, gpa: 1.0 },
  { grade: 'F', minPercent: 0, maxPercent: 32.99, gpa: 0.0 },
];

export const DEFAULT_FIELD_PERMISSIONS = {
  teacherViewGuardianPhone: false,
  teacherViewStudentAddress: true,
  accountantViewGuardianPhone: true,
  accountantViewStudentAddress: false,
  accountantViewServiceBook: false,
};

export const DEFAULT_PROMOTION_RULES = {
  minGpa: 1.0,
  minPercentage: 33,
  allowWithFailedSubjects: false,
  maxFailedSubjects: 0,
  requirePublishedExam: false,
};

async function ensureColumns(table: string, columns: Array<[string, string]>): Promise<void> {
  const cols = await queryAll<{ name: string }>(`PRAGMA table_info(${table})`);
  if (cols.length === 0) return;
  const existing = new Set(cols.map((c) => c.name));
  for (const [column, definition] of columns) {
    if (!existing.has(column)) {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      existing.add(column);
    }
  }
}

async function migrateRolesConstraintIfNeeded(): Promise<void> {
  const tbl = await queryOne<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'roles'"
  );
  if (tbl && tbl.sql && !tbl.sql.includes('org_owner')) {
    await db.execute('PRAGMA foreign_keys = OFF');
    await db.executeMultiple(`
      CREATE TABLE IF NOT EXISTS _backup_user_roles (
        user_id INTEGER NOT NULL,
        role_id INTEGER NOT NULL,
        assigned_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      DELETE FROM _backup_user_roles;
      INSERT INTO _backup_user_roles (user_id, role_id, assigned_at)
      SELECT user_id, role_id, assigned_at FROM user_roles;
      CREATE TABLE IF NOT EXISTS roles_v4 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
      );
      INSERT OR IGNORE INTO roles_v4 (id, name, display_name, description)
      SELECT id, name, display_name, description FROM roles;
      DROP TABLE roles;
      ALTER TABLE roles_v4 RENAME TO roles;
      INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_at)
      SELECT b.user_id, b.role_id, b.assigned_at
      FROM _backup_user_roles b
      WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id)
        AND EXISTS (SELECT 1 FROM roles r WHERE r.id = b.role_id);
      DROP TABLE IF EXISTS _backup_user_roles;
    `);
    await db.execute('PRAGMA foreign_keys = ON');
  }
}

async function migrateFlexiblePaymentsIfNeeded(): Promise<void> {
  const gwTbl = await queryOne<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_gateway_configs'"
  );
  if (gwTbl && gwTbl.sql && !gwTbl.sql.includes('other_mfs')) {
    await db.execute('PRAGMA foreign_keys = OFF');
    await db.executeMultiple(`
      CREATE TABLE IF NOT EXISTS payment_gateway_configs_v5 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'other_mfs')),
        custom_provider_name TEXT DEFAULT '',
        merchant_name TEXT DEFAULT '',
        merchant_id TEXT DEFAULT '',
        account_number TEXT DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'live')),
        status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
        notes TEXT DEFAULT '',
        has_credentials INTEGER NOT NULL DEFAULT 0,
        encrypted_credentials TEXT DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, provider)
      );
      INSERT OR IGNORE INTO payment_gateway_configs_v5 (
        id, organization_id, provider, merchant_name, merchant_id, mode, status, has_credentials, encrypted_credentials, updated_at
      )
      SELECT id, organization_id, provider, merchant_name, merchant_id, mode, status, has_credentials, encrypted_credentials, updated_at
      FROM payment_gateway_configs;
      DROP TABLE payment_gateway_configs;
      ALTER TABLE payment_gateway_configs_v5 RENAME TO payment_gateway_configs;
    `);
    await db.execute('PRAGMA foreign_keys = ON');
  }

  const txnTbl = await queryOne<{ sql: string }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payment_transactions'"
  );
  if (txnTbl && txnTbl.sql && !txnTbl.sql.includes('bank_transfer')) {
    await db.execute('PRAGMA foreign_keys = OFF');
    await db.executeMultiple(`
      CREATE TABLE IF NOT EXISTS payment_transactions_v5 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        internal_txn_id TEXT NOT NULL UNIQUE,
        gateway_txn_id TEXT DEFAULT '',
        invoice_number TEXT NOT NULL UNIQUE,
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'bank_transfer', 'other_mfs')),
        bank_account_id INTEGER DEFAULT NULL,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid', 'failed', 'verified', 'refunded')),
        collected_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO payment_transactions_v5 (
        id, organization_id, student_user_id, internal_txn_id, gateway_txn_id, invoice_number,
        payment_method, total_amount, status, collected_by_user_id, notes, created_at
      )
      SELECT id, organization_id, student_user_id, internal_txn_id, gateway_txn_id, invoice_number,
             payment_method, total_amount, status, collected_by_user_id, notes, created_at
      FROM payment_transactions;
      DROP TABLE payment_transactions;
      ALTER TABLE payment_transactions_v5 RENAME TO payment_transactions;
      CREATE INDEX IF NOT EXISTS idx_txns_org_student ON payment_transactions(organization_id, student_user_id);
    `);
    await db.execute('PRAGMA foreign_keys = ON');
  }
}

const SCHEMA_VERSION = 'v20_2026_12_11_employee_service_book';

async function loadOrCreatePersistedCipherKey(): Promise<void> {
  if ((getRuntimeEnvVar('SESSION_SECRET') || getRuntimeEnvVar('TURSO_AUTH_TOKEN') || '').trim()) return;
  try {
    const existing = await queryOne<{ value: string }>(
      "SELECT value FROM system_meta WHERE key = 'credential_cipher_key'"
    );
    if (existing?.value) {
      setPersistedEncryptionSeed(existing.value);
      return;
    }
    const generated = randomHex(32);
    await execSql(
      "INSERT OR IGNORE INTO system_meta (key, value) VALUES ('credential_cipher_key', ?)",
      [generated]
    );
    const saved = await queryOne<{ value: string }>(
      "SELECT value FROM system_meta WHERE key = 'credential_cipher_key'"
    );
    if (saved?.value) {
      setPersistedEncryptionSeed(saved.value);
    }
  } catch {
    // system_meta does not exist yet on first initialization
  }
}

let initPromise: Promise<void> | null = null;
let schemaInitialized = false;

export async function initializeDatabase(): Promise<void> {
  if (schemaInitialized) return;
  if (isServerlessRuntimeEnv()) {
    await runDatabaseInitialization();
    schemaInitialized = true;
    return;
  }
  if (initPromise) return initPromise;
  initPromise = runDatabaseInitialization().then(() => {
    schemaInitialized = true;
  });

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

async function runDatabaseInitialization(): Promise<void> {
  await prefetchCloudflareSecrets();
  getDb();
    const remoteTurso = isRemoteTursoRuntime();

    await withTursoStartupRetry(() => db.execute('PRAGMA foreign_keys = ON'));
    if (!remoteTurso) {
      await db.execute('PRAGMA journal_mode = WAL');
    }

    // Fast path for warm/cold serverless starts once schema is already initialized
    try {
      const ver = await withTursoStartupRetry(() =>
        queryOne<{ value: string }>(
          "SELECT value FROM system_meta WHERE key = 'schema_version'"
        )
      );
      if (ver?.value === SCHEMA_VERSION) {
        const salaryTablesCheck = await withTursoStartupRetry(() =>
          queryOne<{ cnt: number }>(
            `SELECT COUNT(*) as cnt FROM sqlite_master
             WHERE type = 'table'
               AND name IN (
                 'staff_salary_profiles',
                 'salary_sheets',
                 'monthly_salary_records',
                 'salary_deductions',
                 'salary_increment_proposals',
                 'salary_history',
                 'salary_payment_history',
                 'employee_service_events'
               )`
          )
        );
        if (Number(salaryTablesCheck?.cnt || 0) === 8) {
          await loadOrCreatePersistedCipherKey();
          return;
        }
      }
    } catch (err) {
      if (remoteTurso && isTransientTursoGatewayError(err)) {
        throw err;
      }
      // system_meta does not exist yet on first initialization
    }

    await db.executeMultiple(`
      CREATE TABLE IF NOT EXISTS system_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS organizations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        code TEXT NOT NULL UNIQUE,
        numeric_code TEXT DEFAULT NULL,
        email TEXT NOT NULL,
        phone TEXT DEFAULT '',
        address TEXT DEFAULT '',
        institution_type TEXT NOT NULL DEFAULT 'school',
        logo_url TEXT DEFAULT '',
        brand_color TEXT NOT NULL DEFAULT '#1d4ed8',
        website TEXT DEFAULT '',
        timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
        currency TEXT NOT NULL DEFAULT 'BDT',
        date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
        approval_status TEXT NOT NULL DEFAULT 'approved',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        designated_admin_email TEXT DEFAULT NULL,
        designated_admin_updated_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
        full_name TEXT NOT NULL,
        email TEXT DEFAULT NULL,
        login_user_id TEXT DEFAULT NULL,
        mobile TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        email_verified INTEGER NOT NULL DEFAULT 1,
        pending_email TEXT DEFAULT NULL,
        email_verify_code TEXT DEFAULT NULL,
        email_verify_expires_at TEXT DEFAULT NULL,
        last_login_at TEXT DEFAULT NULL,
        persistent_role TEXT NOT NULL DEFAULT '',
        persistent_roles_json TEXT NOT NULL DEFAULT '[]',
        role_updated_at TEXT DEFAULT NULL,
        created_by_user_id INTEGER DEFAULT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS user_roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (user_id, role_id)
      );

      CREATE TABLE IF NOT EXISTS subscription_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        monthly_price REAL NOT NULL DEFAULT 0,
        yearly_price REAL NOT NULL DEFAULT 0,
        max_users INTEGER NOT NULL DEFAULT 25,
        max_students INTEGER NOT NULL DEFAULT 300,
        max_teachers INTEGER NOT NULL DEFAULT 40,
        duration_days INTEGER NOT NULL DEFAULT 30,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        plan_id INTEGER NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
        status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('active', 'trial', 'expired', 'inactive', 'cancelled')),
        start_date TEXT NOT NULL,
        expiry_date TEXT NOT NULL,
        is_current INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS institution_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
        grading_scale_json TEXT NOT NULL,
        passing_percentage REAL NOT NULL DEFAULT 33,
        enable_merit_rank INTEGER NOT NULL DEFAULT 1,
        field_permissions_json TEXT NOT NULL,
        payment_mode TEXT NOT NULL DEFAULT 'flexible',
        allow_online_payments INTEGER NOT NULL DEFAULT 1,
        allow_bank_transfers INTEGER NOT NULL DEFAULT 1,
        finance_notes TEXT DEFAULT '',
        promotion_rules_json TEXT DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS academic_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'closed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, name)
      );

      CREATE TABLE IF NOT EXISTS classes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        grade_level TEXT NOT NULL DEFAULT '',
        class_order INTEGER NOT NULL DEFAULT 1,
        capacity INTEGER NOT NULL DEFAULT 60,
        teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        schedule TEXT NOT NULL DEFAULT '',
        room TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS sections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        capacity INTEGER NOT NULL DEFAULT 40,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, class_id, name)
      );

      CREATE TABLE IF NOT EXISTS subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        default_full_marks REAL NOT NULL DEFAULT 100,
        default_pass_marks REAL NOT NULL DEFAULT 33,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS class_subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        session_id INTEGER REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        teacher_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        full_marks REAL NOT NULL DEFAULT 100,
        pass_marks REAL NOT NULL DEFAULT 33,
        weightage REAL NOT NULL DEFAULT 100,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, session_id, class_id, subject_id)
      );

      CREATE TABLE IF NOT EXISTS teacher_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        employee_code TEXT NOT NULL DEFAULT '',
        designation TEXT NOT NULL DEFAULT 'Assistant Teacher',
        department TEXT NOT NULL DEFAULT '',
        qualification TEXT NOT NULL DEFAULT '',
        mobile TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        hire_date TEXT NOT NULL DEFAULT (date('now'))
      );

      CREATE TABLE IF NOT EXISTS student_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL,
        section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
        session_id INTEGER REFERENCES academic_sessions(id) ON DELETE SET NULL,
        student_code TEXT NOT NULL DEFAULT '',
        admission_number TEXT NOT NULL DEFAULT '',
        roll_number TEXT NOT NULL DEFAULT '',
        full_name_en TEXT DEFAULT '',
        admission_date TEXT DEFAULT '',
        admission_status TEXT NOT NULL DEFAULT 'approved',
        academic_status TEXT NOT NULL DEFAULT 'active',
        group_name TEXT DEFAULT '',
        shift_name TEXT DEFAULT '',
        photo_url TEXT DEFAULT '',
        documents_json TEXT DEFAULT '[]',
        is_archived INTEGER NOT NULL DEFAULT 0,
        date_of_birth TEXT DEFAULT '',
        gender TEXT DEFAULT '',
        blood_group TEXT DEFAULT '',
        religion TEXT DEFAULT '',
        nationality TEXT DEFAULT 'Bangladeshi',
        birth_reg_no TEXT DEFAULT '',
        father_name TEXT DEFAULT '',
        father_mobile TEXT DEFAULT '',
        mother_name TEXT DEFAULT '',
        mother_mobile TEXT DEFAULT '',
        guardian_name TEXT NOT NULL DEFAULT '',
        guardian_phone TEXT NOT NULL DEFAULT '',
        guardian_email TEXT DEFAULT '',
        guardian_relation TEXT DEFAULT 'Father',
        guardian_address TEXT DEFAULT '',
        present_address TEXT DEFAULT '',
        permanent_address TEXT DEFAULT '',
        district TEXT DEFAULT '',
        upazila TEXT DEFAULT '',
        village_area TEXT DEFAULT '',
        emergency_contact TEXT DEFAULT '',
        previous_institution TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        remarks TEXT DEFAULT '',
        enrollment_date TEXT NOT NULL DEFAULT (date('now'))
      );

      CREATE TABLE IF NOT EXISTS student_enrollments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
        section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
        roll_number TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'promoted', 'repeated', 'completed', 'transferred', 'withdrawn', 'graduated')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, student_user_id, session_id)
      );

      CREATE TABLE IF NOT EXISTS student_subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id INTEGER REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        is_optional INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dropped', 'completed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, student_user_id, session_id, class_id, subject_id)
      );

      CREATE TABLE IF NOT EXISTS student_attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        attendance_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'absent' CHECK (status IN ('present', 'absent')),
        marked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, session_id, class_id, student_user_id, attendance_date)
      );

      CREATE TABLE IF NOT EXISTS guardian_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        guardian_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        relationship TEXT NOT NULL DEFAULT 'Parent',
        can_view_results INTEGER NOT NULL DEFAULT 1,
        can_view_payments INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, guardian_user_id, student_user_id)
      );

      CREATE TABLE IF NOT EXISTS examinations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'final',
        delivery_mode TEXT NOT NULL DEFAULT 'offline' CHECK (delivery_mode IN ('offline', 'online', 'hybrid')),
        online_duration_minutes INTEGER NOT NULL DEFAULT 60,
        online_instructions TEXT DEFAULT '',
        is_online_published INTEGER NOT NULL DEFAULT 0,
        start_date TEXT DEFAULT '',
        end_date TEXT DEFAULT '',
        result_publish_date TEXT DEFAULT '',
        published_at TEXT DEFAULT NULL,
        weightage REAL NOT NULL DEFAULT 100,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
        approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft', 'submitted', 'reviewed', 'approved', 'published')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS examination_subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        full_marks REAL NOT NULL DEFAULT 100,
        pass_marks REAL NOT NULL DEFAULT 33,
        theory_full_marks REAL DEFAULT NULL,
        practical_full_marks REAL NOT NULL DEFAULT 0,
        has_practical INTEGER NOT NULL DEFAULT 0,
        is_optional INTEGER NOT NULL DEFAULT 0,
        exam_date TEXT DEFAULT '',
        UNIQUE (examination_id, subject_id)
      );

      CREATE TABLE IF NOT EXISTS marks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        obtained_marks REAL NOT NULL DEFAULT 0,
        theory_marks REAL DEFAULT NULL,
        practical_marks REAL NOT NULL DEFAULT 0,
        source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'online', 'csv')),
        remarks TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'reviewed', 'approved', 'published')),
        entered_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (examination_id, subject_id, student_user_id)
      );

      CREATE TABLE IF NOT EXISTS online_exam_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        question_text TEXT NOT NULL,
        question_type TEXT NOT NULL DEFAULT 'mcq' CHECK (question_type IN ('mcq', 'true_false', 'short_answer')),
        options_json TEXT NOT NULL DEFAULT '[]',
        correct_option TEXT DEFAULT '',
        marks REAL NOT NULL DEFAULT 1,
        display_order INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS online_exam_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        started_at TEXT NOT NULL DEFAULT (datetime('now')),
        submitted_at TEXT DEFAULT NULL,
        auto_score REAL NOT NULL DEFAULT 0,
        manual_score REAL NOT NULL DEFAULT 0,
        total_score REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'graded', 'transferred')),
        transferred_to_marks_at TEXT DEFAULT NULL,
        graded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        UNIQUE (examination_id, subject_id, student_user_id)
      );

      CREATE TABLE IF NOT EXISTS online_exam_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        attempt_id INTEGER NOT NULL REFERENCES online_exam_attempts(id) ON DELETE CASCADE,
        question_id INTEGER NOT NULL REFERENCES online_exam_questions(id) ON DELETE CASCADE,
        selected_option TEXT DEFAULT '',
        answer_text TEXT DEFAULT '',
        is_correct INTEGER DEFAULT NULL,
        awarded_marks REAL NOT NULL DEFAULT 0,
        UNIQUE (attempt_id, question_id)
      );

      CREATE TABLE IF NOT EXISTS results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
        roll_number_snapshot TEXT DEFAULT '',
        generated_roll_number TEXT DEFAULT '',
        total_obtained REAL NOT NULL DEFAULT 0,
        total_full REAL NOT NULL DEFAULT 0,
        percentage REAL NOT NULL DEFAULT 0,
        gpa REAL NOT NULL DEFAULT 0,
        base_gpa REAL DEFAULT NULL,
        optional_bonus_gpa REAL NOT NULL DEFAULT 0,
        grade TEXT NOT NULL DEFAULT 'F',
        pass_fail TEXT NOT NULL DEFAULT 'Fail',
        failed_subject_count INTEGER NOT NULL DEFAULT 0,
        total_subjects INTEGER NOT NULL DEFAULT 0,
        merit_rank INTEGER DEFAULT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'published')),
        published_at TEXT DEFAULT NULL,
        UNIQUE (examination_id, student_user_id)
      );

      CREATE TABLE IF NOT EXISTS result_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        examination_id INTEGER NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        previous_marks REAL NOT NULL,
        new_marks REAL NOT NULL,
        reason TEXT NOT NULL,
        revised_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS promotion_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        from_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        to_session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        from_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
        to_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
        examination_id INTEGER REFERENCES examinations(id) ON DELETE SET NULL,
        batch_notes TEXT DEFAULT '',
        processed_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        total_promoted INTEGER NOT NULL DEFAULT 0,
        total_repeated INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'reversed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS promotion_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        batch_id INTEGER NOT NULL REFERENCES promotion_batches(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        from_session_id INTEGER DEFAULT NULL,
        to_session_id INTEGER DEFAULT NULL,
        from_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
        to_class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE RESTRICT,
        from_section_id INTEGER DEFAULT NULL,
        to_section_id INTEGER DEFAULT NULL,
        to_roll_number TEXT DEFAULT '',
        examination_id INTEGER DEFAULT NULL,
        total_obtained REAL DEFAULT NULL,
        percentage REAL DEFAULT NULL,
        gpa REAL DEFAULT NULL,
        grade TEXT DEFAULT '',
        pass_fail TEXT DEFAULT '',
        decision TEXT NOT NULL DEFAULT 'promoted',
        is_override INTEGER NOT NULL DEFAULT 0,
        override_reason TEXT DEFAULT '',
        processed_by_user_id INTEGER DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS assignments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
        teacher_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        assignment_date TEXT NOT NULL,
        deadline TEXT NOT NULL,
        total_marks REAL NOT NULL DEFAULT 10,
        attachment_name TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS assignment_submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        submission_text TEXT NOT NULL DEFAULT '',
        attachment_name TEXT DEFAULT '',
        submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
        obtained_marks REAL DEFAULT NULL,
        feedback TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'late', 'reviewed', 'returned')),
        UNIQUE (assignment_id, student_user_id)
      );

      CREATE TABLE IF NOT EXISTS fee_purposes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        description TEXT DEFAULT '',
        frequency TEXT NOT NULL DEFAULT 'monthly',
        is_mandatory INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, code)
      );

      CREATE TABLE IF NOT EXISTS fee_structures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        fee_purpose_id INTEGER NOT NULL REFERENCES fee_purposes(id) ON DELETE CASCADE,
        amount REAL NOT NULL DEFAULT 0,
        due_date TEXT DEFAULT '',
        late_fee REAL NOT NULL DEFAULT 0,
        UNIQUE (organization_id, session_id, class_id, fee_purpose_id)
      );

      CREATE TABLE IF NOT EXISTS student_fee_dues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id INTEGER NOT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE,
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        fee_purpose_id INTEGER NOT NULL REFERENCES fee_purposes(id) ON DELETE CASCADE,
        billing_period TEXT NOT NULL,
        amount REAL NOT NULL DEFAULT 0,
        discount_amount REAL NOT NULL DEFAULT 0,
        late_fee REAL NOT NULL DEFAULT 0,
        paid_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'partial', 'paid', 'waived')),
        due_date TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, student_user_id, fee_purpose_id, billing_period)
      );

      CREATE TABLE IF NOT EXISTS payment_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        student_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        internal_txn_id TEXT NOT NULL UNIQUE,
        gateway_txn_id TEXT DEFAULT '',
        invoice_number TEXT NOT NULL UNIQUE,
        payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'bank_transfer', 'other_mfs')),
        bank_account_id INTEGER DEFAULT NULL,
        total_amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid', 'failed', 'verified', 'refunded')),
        collected_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        notes TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS payment_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id INTEGER NOT NULL REFERENCES payment_transactions(id) ON DELETE CASCADE,
        fee_due_id INTEGER NOT NULL REFERENCES student_fee_dues(id) ON DELETE CASCADE,
        amount REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_gateway_configs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        provider TEXT NOT NULL CHECK (provider IN ('bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'other_mfs')),
        custom_provider_name TEXT DEFAULT '',
        merchant_name TEXT DEFAULT '',
        merchant_id TEXT DEFAULT '',
        account_number TEXT DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'live')),
        status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive')),
        notes TEXT DEFAULT '',
        has_credentials INTEGER NOT NULL DEFAULT 0,
        encrypted_credentials TEXT DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, provider)
      );

      CREATE TABLE IF NOT EXISTS bank_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        bank_name TEXT NOT NULL,
        branch_name TEXT DEFAULT '',
        account_title TEXT NOT NULL,
        account_number TEXT NOT NULL,
        routing_number TEXT DEFAULT '',
        swift_code TEXT DEFAULT '',
        iban TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS notices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        notice_type TEXT NOT NULL DEFAULT 'general',
        target_audience TEXT NOT NULL DEFAULT 'all',
        target_class_id INTEGER REFERENCES classes(id) ON DELETE SET NULL,
        published_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        module TEXT NOT NULL,
        details TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
        actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action_type TEXT NOT NULL,
        module TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        entity_label TEXT DEFAULT '',
        field_name TEXT NOT NULL,
        previous_value TEXT DEFAULT '',
        new_value TEXT DEFAULT '',
        reason TEXT DEFAULT '',
        correlation_id TEXT DEFAULT '',
        ip_address TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS role_permissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        role_name TEXT NOT NULL,
        permissions_json TEXT NOT NULL,
        UNIQUE (organization_id, role_name)
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token_hash TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        remember INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS ui_customizations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL CHECK (scope IN ('global', 'institute')),
        organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
        scope_key TEXT NOT NULL UNIQUE,
        theme_json TEXT NOT NULL DEFAULT '{}',
        text_overrides_json TEXT NOT NULL DEFAULT '{}',
        updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS ui_customization_permissions (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        can_customize_ui INTEGER NOT NULL DEFAULT 0,
        granted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS financial_heads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        description TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, type, code)
      );

      CREATE TABLE IF NOT EXISTS financial_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('income', 'expense')),
        head_id INTEGER REFERENCES financial_heads(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        amount REAL NOT NULL,
        entry_date TEXT NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'cash',
        party_name TEXT DEFAULT '',
        reference_number TEXT DEFAULT '',
        description TEXT DEFAULT '',
        attachment_name TEXT DEFAULT '',
        attachment_url TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'cancelled')),
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK (source_type IN ('fee_payment', 'income_entry', 'expense_entry', 'fee_refund')),
        source_id INTEGER NOT NULL,
        entry_date TEXT NOT NULL,
        reference_number TEXT NOT NULL,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('income', 'expense', 'fee_payment', 'reversal')),
        head_name TEXT NOT NULL,
        party_name TEXT DEFAULT '',
        description TEXT DEFAULT '',
        payment_method TEXT NOT NULL DEFAULT 'cash',
        debit_amount REAL NOT NULL DEFAULT 0,
        credit_amount REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, source_type, source_id)
      );

      CREATE TABLE IF NOT EXISTS platform_announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
        display_category TEXT NOT NULL DEFAULT 'general' CHECK (display_category IN ('pinned', 'normal', 'important', 'warning', 'general')),
        is_pinned INTEGER NOT NULL DEFAULT 0,
        is_published INTEGER NOT NULL DEFAULT 1,
        target_all INTEGER NOT NULL DEFAULT 1,
        publish_date TEXT DEFAULT '',
        expiry_date TEXT DEFAULT '',
        created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS platform_announcement_targets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        announcement_id INTEGER NOT NULL REFERENCES platform_announcements(id) ON DELETE CASCADE,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        UNIQUE (announcement_id, organization_id)
      );

      CREATE TABLE IF NOT EXISTS login_page_configs (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        config_json TEXT NOT NULL,
        updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS staff_salary_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        designation TEXT NOT NULL DEFAULT 'Assistant Teacher',
        joining_date TEXT NOT NULL DEFAULT (date('now')),
        basic_salary REAL NOT NULL DEFAULT 0,
        employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'inactive', 'terminated', 'resigned')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS salary_sheets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        salary_month INTEGER NOT NULL CHECK (salary_month BETWEEN 1 AND 12),
        salary_year INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'prepared', 'finalized', 'partially_paid', 'fully_paid')),
        total_employees INTEGER NOT NULL DEFAULT 0,
        total_basic_salary REAL NOT NULL DEFAULT 0,
        total_deduction REAL NOT NULL DEFAULT 0,
        total_net_payable REAL NOT NULL DEFAULT 0,
        prepared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        finalized_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        finalized_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, salary_month, salary_year)
      );

      CREATE TABLE IF NOT EXISTS monthly_salary_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        salary_sheet_id INTEGER NOT NULL REFERENCES salary_sheets(id) ON DELETE CASCADE,
        staff_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        salary_month INTEGER NOT NULL CHECK (salary_month BETWEEN 1 AND 12),
        salary_year INTEGER NOT NULL,
        basic_salary REAL NOT NULL DEFAULT 0,
        total_deduction REAL NOT NULL DEFAULT 0,
        net_payable REAL NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
        payment_date TEXT DEFAULT NULL,
        payment_method TEXT DEFAULT 'cash',
        processed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (organization_id, staff_user_id, salary_month, salary_year)
      );

      CREATE TABLE IF NOT EXISTS salary_deductions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        staff_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        salary_record_id INTEGER REFERENCES monthly_salary_records(id) ON DELETE CASCADE,
        salary_month INTEGER NOT NULL CHECK (salary_month BETWEEN 1 AND 12),
        salary_year INTEGER NOT NULL,
        deduction_amount REAL NOT NULL DEFAULT 0,
        deduction_reason TEXT NOT NULL,
        applied_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        applied_by_role TEXT NOT NULL DEFAULT 'admin',
        applied_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS salary_increment_proposals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        staff_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        current_salary REAL NOT NULL DEFAULT 0,
        increment_amount REAL NOT NULL DEFAULT 0,
        proposed_salary REAL NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        supporting_document TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected')),
        prepared_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_at TEXT DEFAULT NULL,
        rejection_reason TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS salary_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        staff_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        previous_salary REAL NOT NULL DEFAULT 0,
        new_salary REAL NOT NULL DEFAULT 0,
        change_type TEXT NOT NULL DEFAULT 'adjustment' CHECK (change_type IN ('initial', 'increment', 'adjustment', 'revision')),
        effective_date TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        reference_increment_id INTEGER REFERENCES salary_increment_proposals(id) ON DELETE SET NULL,
        changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS salary_payment_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        salary_record_id INTEGER NOT NULL REFERENCES monthly_salary_records(id) ON DELETE CASCADE,
        staff_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        paid_amount REAL NOT NULL DEFAULT 0,
        payment_date TEXT NOT NULL DEFAULT (date('now')),
        payment_method TEXT NOT NULL DEFAULT 'cash',
        processed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'reversed')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS employee_service_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        employee_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL CHECK (event_type IN ('appointment', 'promotion', 'salary_increment', 'designation_change', 'department_transfer', 'other')),
        previous_designation TEXT NOT NULL DEFAULT '',
        new_designation TEXT NOT NULL DEFAULT '',
        previous_department TEXT NOT NULL DEFAULT '',
        new_department TEXT NOT NULL DEFAULT '',
        previous_salary REAL DEFAULT NULL,
        new_salary REAL DEFAULT NULL,
        effective_date TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        comments TEXT NOT NULL DEFAULT '',
        supporting_document TEXT NOT NULL DEFAULT '',
        record_source TEXT NOT NULL DEFAULT 'system' CHECK (record_source IN ('system', 'manual')),
        approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('approved', 'recorded')),
        salary_increment_id INTEGER REFERENCES salary_increment_proposals(id) ON DELETE SET NULL,
        salary_history_id INTEGER REFERENCES salary_history(id) ON DELETE SET NULL,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    // Safe additive column migrations for pre-existing Phase 1 / legacy tables in Turso
    await migrateRolesConstraintIfNeeded();
    await migrateFlexiblePaymentsIfNeeded();

    await Promise.all([
      ensureColumns('staff_salary_profiles', [
        ['employee_code', "TEXT NOT NULL DEFAULT ''"],
        ['department', "TEXT NOT NULL DEFAULT ''"],
        ['photo_url', "TEXT NOT NULL DEFAULT ''"],
        ['initial_salary', 'REAL DEFAULT NULL'],
      ]),
      ensureColumns('institution_settings', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['payment_mode', "TEXT NOT NULL DEFAULT 'flexible'"],
        ['allow_online_payments', 'INTEGER NOT NULL DEFAULT 1'],
        ['allow_bank_transfers', 'INTEGER NOT NULL DEFAULT 1'],
        ['finance_notes', "TEXT DEFAULT ''"],
        ['student_config_json', "TEXT DEFAULT '{}'"],
        ['promotion_rules_json', "TEXT DEFAULT '{}'"],
      ]),
      ensureColumns('payment_gateway_configs', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['custom_provider_name', "TEXT DEFAULT ''"],
        ['account_number', "TEXT DEFAULT ''"],
        ['notes', "TEXT DEFAULT ''"],
      ]),
      ensureColumns('payment_transactions', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['student_user_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE CASCADE'],
        ['bank_account_id', 'INTEGER DEFAULT NULL'],
      ]),
      ensureColumns('organizations', [
        ['institution_type', "TEXT NOT NULL DEFAULT 'school'"],
        ['logo_url', "TEXT DEFAULT ''"],
        ['brand_color', "TEXT NOT NULL DEFAULT '#1d4ed8'"],
        ['website', "TEXT DEFAULT ''"],
        ['timezone', "TEXT NOT NULL DEFAULT 'Asia/Dhaka'"],
        ['currency', "TEXT NOT NULL DEFAULT 'BDT'"],
        ['date_format', "TEXT NOT NULL DEFAULT 'YYYY-MM-DD'"],
        ['approval_status', "TEXT NOT NULL DEFAULT 'approved'"],
      ]),
      ensureColumns('subscription_plans', [
        ['yearly_price', 'REAL NOT NULL DEFAULT 0'],
        ['max_students', 'INTEGER NOT NULL DEFAULT 300'],
        ['max_teachers', 'INTEGER NOT NULL DEFAULT 40'],
      ]),
      ensureColumns('subscriptions', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['status', "TEXT NOT NULL DEFAULT 'trial'"],
      ]),
      ensureColumns('academic_sessions', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('classes', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['teacher_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL'],
        ['class_order', 'INTEGER NOT NULL DEFAULT 1'],
        ['capacity', 'INTEGER NOT NULL DEFAULT 60'],
        ['status', "TEXT NOT NULL DEFAULT 'active'"],
      ]),
      ensureColumns('subjects', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['subject_type', "TEXT NOT NULL DEFAULT 'compulsory'"],
        ['class_id', 'INTEGER REFERENCES classes(id) ON DELETE SET NULL'],
        ['status', "TEXT NOT NULL DEFAULT 'active'"],
      ]),
      ensureColumns('class_subjects', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['teacher_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL'],
        ['section_id', 'INTEGER REFERENCES sections(id) ON DELETE SET NULL'],
      ]),
      ensureColumns('teacher_profiles', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['designation', "TEXT NOT NULL DEFAULT 'Assistant Teacher'"],
        ['mobile', "TEXT NOT NULL DEFAULT ''"],
        ['address', "TEXT NOT NULL DEFAULT ''"],
      ]),
      ensureColumns('student_profiles', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['class_id', 'INTEGER REFERENCES classes(id) ON DELETE SET NULL'],
        ['section_id', 'INTEGER REFERENCES sections(id) ON DELETE SET NULL'],
        ['session_id', 'INTEGER REFERENCES academic_sessions(id) ON DELETE SET NULL'],
        ['student_code', "TEXT NOT NULL DEFAULT ''"],
        ['admission_number', "TEXT NOT NULL DEFAULT ''"],
        ['roll_number', "TEXT NOT NULL DEFAULT ''"],
        ['admission_date', "TEXT DEFAULT ''"],
        ['admission_status', "TEXT NOT NULL DEFAULT 'approved'"],
        ['photo_url', "TEXT DEFAULT ''"],
        ['documents_json', "TEXT DEFAULT '[]'"],
        ['is_archived', 'INTEGER NOT NULL DEFAULT 0'],
        ['date_of_birth', "TEXT DEFAULT ''"],
        ['gender', "TEXT DEFAULT ''"],
        ['blood_group', "TEXT DEFAULT ''"],
        ['birth_reg_no', "TEXT DEFAULT ''"],
        ['father_name', "TEXT DEFAULT ''"],
        ['father_mobile', "TEXT DEFAULT ''"],
        ['mother_name', "TEXT DEFAULT ''"],
        ['mother_mobile', "TEXT DEFAULT ''"],
        ['guardian_email', "TEXT DEFAULT ''"],
        ['guardian_relation', "TEXT DEFAULT 'Father'"],
        ['present_address', "TEXT DEFAULT ''"],
        ['permanent_address', "TEXT DEFAULT ''"],
        ['emergency_contact', "TEXT DEFAULT ''"],
        ['previous_institution', "TEXT DEFAULT ''"],
        ['full_name_en', "TEXT DEFAULT ''"],
        ['religion', "TEXT DEFAULT ''"],
        ['nationality', "TEXT DEFAULT 'Bangladeshi'"],
        ['academic_status', "TEXT NOT NULL DEFAULT 'active'"],
        ['group_name', "TEXT DEFAULT ''"],
        ['shift_name', "TEXT DEFAULT ''"],
        ['guardian_address', "TEXT DEFAULT ''"],
        ['district', "TEXT DEFAULT ''"],
        ['upazila', "TEXT DEFAULT ''"],
        ['village_area', "TEXT DEFAULT ''"],
        ['notes', "TEXT DEFAULT ''"],
        ['remarks', "TEXT DEFAULT ''"],
        ['encrypted_login_password', "TEXT DEFAULT ''"],
        ['password_changed_by_student', 'INTEGER NOT NULL DEFAULT 0'],
      ]),
      ensureColumns('student_enrollments', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['session_id', 'INTEGER DEFAULT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('examinations', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['session_id', 'INTEGER DEFAULT NULL REFERENCES academic_sessions(id) ON DELETE CASCADE'],
        ['section_id', 'INTEGER DEFAULT NULL'],
        ['delivery_mode', "TEXT NOT NULL DEFAULT 'offline'"],
        ['online_duration_minutes', 'INTEGER NOT NULL DEFAULT 60'],
        ['online_instructions', "TEXT DEFAULT ''"],
        ['is_online_published', 'INTEGER NOT NULL DEFAULT 0'],
        ['published_at', 'TEXT DEFAULT NULL'],
      ]),
      ensureColumns('student_subjects', [
        ['is_optional', 'INTEGER NOT NULL DEFAULT 0'],
      ]),
      ensureColumns('examination_subjects', [
        ['theory_full_marks', 'REAL DEFAULT NULL'],
        ['practical_full_marks', 'REAL NOT NULL DEFAULT 0'],
        ['has_practical', 'INTEGER NOT NULL DEFAULT 0'],
        ['is_optional', 'INTEGER NOT NULL DEFAULT 0'],
      ]),
      ensureColumns('marks', [
        ['theory_marks', 'REAL DEFAULT NULL'],
        ['practical_marks', 'REAL NOT NULL DEFAULT 0'],
        ['source_type', "TEXT NOT NULL DEFAULT 'manual'"],
        ['remarks', "TEXT DEFAULT ''"],
        ['reviewed_by_user_id', 'INTEGER DEFAULT NULL'],
        ['approved_by_user_id', 'INTEGER DEFAULT NULL'],
      ]),
      ensureColumns('results', [
        ['section_id', 'INTEGER DEFAULT NULL'],
        ['roll_number_snapshot', "TEXT DEFAULT ''"],
        ['generated_roll_number', "TEXT DEFAULT ''"],
        ['base_gpa', 'REAL DEFAULT NULL'],
        ['optional_bonus_gpa', 'REAL NOT NULL DEFAULT 0'],
        ['failed_subject_count', 'INTEGER NOT NULL DEFAULT 0'],
        ['total_subjects', 'INTEGER NOT NULL DEFAULT 0'],
      ]),
      ensureColumns('promotion_batches', [
        ['examination_id', 'INTEGER DEFAULT NULL'],
        ['batch_notes', "TEXT DEFAULT ''"],
      ]),
      ensureColumns('promotion_records', [
        ['from_session_id', 'INTEGER DEFAULT NULL'],
        ['to_session_id', 'INTEGER DEFAULT NULL'],
        ['from_section_id', 'INTEGER DEFAULT NULL'],
        ['to_section_id', 'INTEGER DEFAULT NULL'],
        ['to_roll_number', "TEXT DEFAULT ''"],
        ['examination_id', 'INTEGER DEFAULT NULL'],
        ['total_obtained', 'REAL DEFAULT NULL'],
        ['percentage', 'REAL DEFAULT NULL'],
        ['gpa', 'REAL DEFAULT NULL'],
        ['grade', "TEXT DEFAULT ''"],
        ['pass_fail', "TEXT DEFAULT ''"],
        ['is_override', 'INTEGER NOT NULL DEFAULT 0'],
        ['override_reason', "TEXT DEFAULT ''"],
        ['processed_by_user_id', 'INTEGER DEFAULT NULL'],
        ['updated_at', "TEXT DEFAULT ''"],
      ]),
      ensureColumns('student_fee_dues', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['student_user_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('bank_accounts', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('organizations', [
        ['numeric_code', 'TEXT DEFAULT NULL'],
        ['designated_admin_email', 'TEXT DEFAULT NULL'],
        ['designated_admin_updated_at', 'TEXT DEFAULT NULL'],
      ]),
      ensureColumns('users', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['last_login_at', 'TEXT DEFAULT NULL'],
        ['mobile', "TEXT NOT NULL DEFAULT ''"],
        ['login_user_id', 'TEXT DEFAULT NULL'],
        ['persistent_role', "TEXT NOT NULL DEFAULT ''"],
        ['persistent_roles_json', "TEXT NOT NULL DEFAULT '[]'"],
        ['role_updated_at', 'TEXT DEFAULT NULL'],
        ['created_by_user_id', 'INTEGER DEFAULT NULL'],
        ['is_deleted', 'INTEGER NOT NULL DEFAULT 0'],
        ['deleted_at', 'TEXT DEFAULT NULL'],
      ]),
      ensureColumns('activity_logs', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['actor_user_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL'],
        ['actor_name', "TEXT NOT NULL DEFAULT ''"],
        ['actor_role', "TEXT NOT NULL DEFAULT ''"],
        ['action', "TEXT NOT NULL DEFAULT ''"],
        ['module', "TEXT NOT NULL DEFAULT ''"],
        ['details', "TEXT DEFAULT ''"],
      ]),
      ensureColumns('audit_logs', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['actor_user_id', 'INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE SET NULL'],
        ['entity_id', "TEXT NOT NULL DEFAULT ''"],
        ['ip_address', "TEXT DEFAULT ''"],
      ]),
      ensureColumns('ui_customizations', [
        ['scope', "TEXT NOT NULL DEFAULT 'global'"],
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('ui_customization_permissions', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
      ]),
      ensureColumns('financial_heads', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['type', "TEXT NOT NULL DEFAULT 'income'"],
      ]),
      ensureColumns('financial_entries', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['entry_type', "TEXT NOT NULL DEFAULT 'income'"],
        ['entry_date', "TEXT NOT NULL DEFAULT ''"],
      ]),
      ensureColumns('ledger_entries', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
        ['entry_date', "TEXT NOT NULL DEFAULT ''"],
      ]),
      ensureColumns('platform_announcement_targets', [
        ['organization_id', 'INTEGER DEFAULT NULL REFERENCES organizations(id) ON DELETE CASCADE'],
      ]),
    ]);

    // Migrate audit_logs.organization_id to nullable for platform-level audit entries if still NOT NULL
    const auditTbl = await queryOne<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'audit_logs'"
    );
    if (auditTbl && auditTbl.sql && /organization_id\s+INTEGER\s+NOT\s+NULL/i.test(auditTbl.sql)) {
      await db.execute('PRAGMA foreign_keys = OFF');
      await db.executeMultiple(`
        CREATE TABLE IF NOT EXISTS audit_logs_v6 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
          actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          actor_name TEXT NOT NULL,
          actor_role TEXT NOT NULL,
          action_type TEXT NOT NULL,
          module TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          entity_label TEXT DEFAULT '',
          field_name TEXT NOT NULL,
          previous_value TEXT DEFAULT '',
          new_value TEXT DEFAULT '',
          reason TEXT DEFAULT '',
          correlation_id TEXT DEFAULT '',
          ip_address TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO audit_logs_v6 (
          id, organization_id, actor_user_id, actor_name, actor_role, action_type, module,
          entity_type, entity_id, entity_label, field_name, previous_value, new_value,
          reason, correlation_id, ip_address, created_at
        )
        SELECT id, organization_id, actor_user_id, actor_name, actor_role, action_type, module,
               entity_type, entity_id, entity_label, field_name, previous_value, new_value,
               reason, correlation_id, COALESCE(ip_address, ''), created_at
        FROM audit_logs;
        DROP TABLE audit_logs;
        ALTER TABLE audit_logs_v6 RENAME TO audit_logs;
      `);
      await db.execute('PRAGMA foreign_keys = ON');
    }

    // Migrate users table so email can be NULL for students and login_user_id / soft-delete columns work cleanly
    const usersTbl = await queryOne<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
    );
    if (usersTbl && usersTbl.sql && /email\s+TEXT\s+NOT\s+NULL/i.test(usersTbl.sql)) {
      await db.execute('PRAGMA foreign_keys = OFF');
      await db.executeMultiple(`
        CREATE TABLE IF NOT EXISTS _backup_user_roles (
          user_id INTEGER NOT NULL,
          role_id INTEGER NOT NULL,
          assigned_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        DELETE FROM _backup_user_roles;
        INSERT INTO _backup_user_roles (user_id, role_id, assigned_at)
        SELECT user_id, role_id, assigned_at FROM user_roles;
        CREATE TABLE IF NOT EXISTS users_v11 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
          full_name TEXT NOT NULL,
          email TEXT DEFAULT NULL,
          login_user_id TEXT DEFAULT NULL,
          mobile TEXT NOT NULL DEFAULT '',
          password_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
          email_verified INTEGER NOT NULL DEFAULT 1,
          pending_email TEXT DEFAULT NULL,
          email_verify_code TEXT DEFAULT NULL,
          email_verify_expires_at TEXT DEFAULT NULL,
          last_login_at TEXT DEFAULT NULL,
          persistent_role TEXT NOT NULL DEFAULT '',
          persistent_roles_json TEXT NOT NULL DEFAULT '[]',
          role_updated_at TEXT DEFAULT NULL,
          created_by_user_id INTEGER DEFAULT NULL,
          is_deleted INTEGER NOT NULL DEFAULT 0,
          deleted_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT OR IGNORE INTO users_v11 (
          id, organization_id, full_name, email, login_user_id, mobile, password_hash, status,
          email_verified, pending_email, email_verify_code, email_verify_expires_at,
          last_login_at, persistent_role, persistent_roles_json, role_updated_at, created_by_user_id,
          is_deleted, deleted_at, created_at, updated_at
        )
        SELECT id, organization_id, full_name,
               CASE WHEN TRIM(COALESCE(email, '')) = '' THEN NULL ELSE email END,
               login_user_id, COALESCE(mobile, ''), password_hash, status,
               email_verified, pending_email, email_verify_code, email_verify_expires_at,
               last_login_at, COALESCE(persistent_role, ''), COALESCE(persistent_roles_json, '[]'),
               role_updated_at, created_by_user_id,
               COALESCE(is_deleted, 0), deleted_at, created_at, updated_at
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_v11 RENAME TO users;
        INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_at)
        SELECT b.user_id, b.role_id, b.assigned_at
        FROM _backup_user_roles b
        WHERE EXISTS (SELECT 1 FROM users u WHERE u.id = b.user_id)
          AND EXISTS (SELECT 1 FROM roles r WHERE r.id = b.role_id);
        DROP TABLE IF EXISTS _backup_user_roles;
      `);
      await db.execute('PRAGMA foreign_keys = ON');
    }

    await db.executeMultiple(`
      CREATE INDEX IF NOT EXISTS idx_organizations_code ON organizations(code);
      CREATE INDEX IF NOT EXISTS idx_organizations_status ON organizations(status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_numeric_code ON organizations(numeric_code) WHERE numeric_code IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(LOWER(email)) WHERE email IS NOT NULL AND TRIM(email) != '' AND COALESCE(is_deleted, 0) = 0;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_login_user_id_unique ON users(login_user_id) WHERE login_user_id IS NOT NULL AND TRIM(login_user_id) != '' AND COALESCE(is_deleted, 0) = 0;
      CREATE INDEX IF NOT EXISTS idx_users_org_id ON users(organization_id);
      CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles(user_id);
      CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON user_roles(role_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_org_id ON subscriptions(organization_id);
      CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);
      CREATE INDEX IF NOT EXISTS idx_sessions_org ON academic_sessions(organization_id);
      CREATE INDEX IF NOT EXISTS idx_classes_org_id ON classes(organization_id);
      CREATE INDEX IF NOT EXISTS idx_classes_teacher_id ON classes(teacher_id);
      CREATE INDEX IF NOT EXISTS idx_class_subjects_teacher ON class_subjects(teacher_id);
      CREATE INDEX IF NOT EXISTS idx_teacher_profiles_org_id ON teacher_profiles(organization_id);
      CREATE INDEX IF NOT EXISTS idx_student_profiles_org_id ON student_profiles(organization_id);
      CREATE INDEX IF NOT EXISTS idx_student_profiles_class_id ON student_profiles(class_id);
      CREATE INDEX IF NOT EXISTS idx_student_profiles_code ON student_profiles(student_code);
      CREATE INDEX IF NOT EXISTS idx_enrollments_org_session ON student_enrollments(organization_id, session_id);
      CREATE INDEX IF NOT EXISTS idx_student_subjects_lookup ON student_subjects(organization_id, student_user_id, session_id, class_id);
      CREATE INDEX IF NOT EXISTS idx_attendance_org_session_class_date ON student_attendance(organization_id, session_id, class_id, attendance_date);
      CREATE INDEX IF NOT EXISTS idx_attendance_org_student_date ON student_attendance(organization_id, student_user_id, attendance_date);
      CREATE INDEX IF NOT EXISTS idx_exams_org_session ON examinations(organization_id, session_id);
      CREATE INDEX IF NOT EXISTS idx_marks_exam_subj ON marks(examination_id, subject_id);
      CREATE INDEX IF NOT EXISTS idx_results_exam_student ON results(examination_id, student_user_id);
      CREATE INDEX IF NOT EXISTS idx_online_questions_exam_subj ON online_exam_questions(examination_id, subject_id);
      CREATE INDEX IF NOT EXISTS idx_online_attempts_exam_stu ON online_exam_attempts(examination_id, student_user_id);
      CREATE INDEX IF NOT EXISTS idx_promo_records_student ON promotion_records(organization_id, student_user_id);
      CREATE INDEX IF NOT EXISTS idx_dues_org_student ON student_fee_dues(organization_id, student_user_id);
      CREATE INDEX IF NOT EXISTS idx_txns_org_student ON payment_transactions(organization_id, student_user_id);
      CREATE INDEX IF NOT EXISTS idx_bank_accounts_org ON bank_accounts(organization_id);
      CREATE INDEX IF NOT EXISTS idx_activity_org ON activity_logs(organization_id);
      CREATE INDEX IF NOT EXISTS idx_audit_org_entity ON audit_logs(organization_id, entity_id);
      CREATE INDEX IF NOT EXISTS idx_audit_org_actor ON audit_logs(organization_id, actor_user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_ui_custom_scope_org ON ui_customizations(scope, organization_id);
      CREATE INDEX IF NOT EXISTS idx_ui_perm_org ON ui_customization_permissions(organization_id);
      CREATE INDEX IF NOT EXISTS idx_financial_heads_org_type ON financial_heads(organization_id, type);
      CREATE INDEX IF NOT EXISTS idx_financial_entries_org_date ON financial_entries(organization_id, entry_type, entry_date);
      CREATE INDEX IF NOT EXISTS idx_ledger_org_date ON ledger_entries(organization_id, entry_date);
      CREATE INDEX IF NOT EXISTS idx_platform_ann_targets_org ON platform_announcement_targets(organization_id);
      CREATE INDEX IF NOT EXISTS idx_staff_salary_profiles_org ON staff_salary_profiles(organization_id, user_id);
      CREATE INDEX IF NOT EXISTS idx_salary_sheets_org_period ON salary_sheets(organization_id, salary_year, salary_month);
      CREATE INDEX IF NOT EXISTS idx_monthly_salary_records_sheet ON monthly_salary_records(salary_sheet_id, staff_user_id);
      CREATE INDEX IF NOT EXISTS idx_salary_deductions_org_period ON salary_deductions(organization_id, salary_year, salary_month);
      CREATE INDEX IF NOT EXISTS idx_salary_increments_org ON salary_increment_proposals(organization_id, staff_user_id);
      CREATE INDEX IF NOT EXISTS idx_salary_history_org_staff ON salary_history(organization_id, staff_user_id);
      CREATE INDEX IF NOT EXISTS idx_salary_payment_history_org ON salary_payment_history(organization_id, staff_user_id);
      CREATE INDEX IF NOT EXISTS idx_service_events_org_emp ON employee_service_events(organization_id, employee_user_id, effective_date DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_service_events_increment_unique ON employee_service_events(salary_increment_id) WHERE salary_increment_id IS NOT NULL;
    `);

    await db.executeMultiple(`
      UPDATE promotion_records
      SET
        from_session_id = COALESCE(
          from_session_id,
          (SELECT pb.from_session_id FROM promotion_batches pb WHERE pb.id = promotion_records.batch_id)
        ),
        to_session_id = COALESCE(
          to_session_id,
          (SELECT pb.to_session_id FROM promotion_batches pb WHERE pb.id = promotion_records.batch_id)
        )
      WHERE from_session_id IS NULL OR to_session_id IS NULL;

      DELETE FROM promotion_records
      WHERE id NOT IN (
        SELECT MAX(id)
        FROM promotion_records
        GROUP BY organization_id, student_user_id, from_session_id, to_session_id
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_records_unique_transition
        ON promotion_records(organization_id, student_user_id, from_session_id, to_session_id);
    `);

    await seedReferenceData();
    await backfillLegacyPaymentsAndHeads();
    await backfillNumericIdsAndStudentRoles();
    await backfillEmployeeServiceBook();
    await loadOrCreatePersistedCipherKey();

    await execSql(
      "INSERT OR REPLACE INTO system_meta (key, value) VALUES ('schema_version', ?)",
      [SCHEMA_VERSION]
    );
}

async function seedReferenceData(): Promise<void> {
  await db.batch(
    [
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['super_admin', 'Super Admin', 'Full platform-wide administration across all institutions and plans.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['org_owner', 'Institution Owner', 'Institution ownership and overall administration.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['org_admin', 'Administrator', 'General institution management across academics, users, and governance.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['academic_admin', 'Academic Admin', 'Manages academic sessions, classes, subjects, exams, results, and promotions.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['accountant', 'Accountant', 'Manages fees, monthly dues, cash/online payments, invoices, and reports.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['teacher', 'Teacher', 'Manages assigned classes, subjects, marks entry, and assignments.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['student', 'Student', 'Views academic profile, published results, assignments, and fee payments.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['guardian', 'Guardian', 'Monitors linked children academic progress, results, and fee payments.'],
      },
      {
        sql: 'INSERT OR IGNORE INTO roles (name, display_name, description) VALUES (?, ?, ?)',
        args: ['others', 'Others', 'Non-academic staff role with limited personal dashboard and salary access.'],
      },
    ],
    'write'
  );

  const planCountRow = await queryOne<{ count: number }>('SELECT COUNT(*) as count FROM subscription_plans');
  if (!planCountRow || Number(planCountRow.count) === 0) {
    await db.batch(
      [
        {
          sql: 'INSERT INTO subscription_plans (name, description, monthly_price, yearly_price, max_users, max_students, max_teachers, duration_days, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: ['Trial', '14-day evaluation plan for newly registered schools, colleges & madrasas', 0, 0, 150, 120, 20, 14, 'active'],
        },
        {
          sql: 'INSERT INTO subscription_plans (name, description, monthly_price, yearly_price, max_users, max_students, max_teachers, duration_days, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: ['Basic', 'Core plan for schools & madrasas up to 400 students', 1500, 15000, 500, 400, 40, 30, 'active'],
        },
        {
          sql: 'INSERT INTO subscription_plans (name, description, monthly_price, yearly_price, max_users, max_students, max_teachers, duration_days, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: ['Standard', 'Full academic, examination & payment workflows up to 1,000 students', 3500, 35000, 1200, 1000, 80, 30, 'active'],
        },
        {
          sql: 'INSERT INTO subscription_plans (name, description, monthly_price, yearly_price, max_users, max_students, max_teachers, duration_days, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: ['Premium', 'Unlimited multi-department capacity with annual billing', 6500, 65000, 5000, 4000, 300, 365, 'active'],
        },
      ],
      'write'
    );
  }
}

const DEFAULT_FINANCIAL_HEADS: Array<{ type: 'income' | 'expense'; code: string; name: string; description: string }> = [
  { type: 'income', code: 'INC-TUITION', name: 'Tuition & Student Fees', description: 'Student tuition and regular academic fee collections' },
  { type: 'income', code: 'INC-ADMISSION', name: 'Admission & Registration', description: 'New admission and enrollment form fees' },
  { type: 'income', code: 'INC-EXAM', name: 'Examination & Certificates', description: 'Exam registration, marksheet, and certificate fees' },
  { type: 'income', code: 'INC-GRANT', name: 'Donations & Grants', description: 'Institutional grants, sponsorship, and donations' },
  { type: 'income', code: 'INC-OTHER', name: 'Other Income', description: 'Miscellaneous institutional income' },
  { type: 'expense', code: 'EXP-SALARY', name: 'Staff Salaries & Allowances', description: 'Teacher and staff monthly payroll' },
  { type: 'expense', code: 'EXP-UTILITY', name: 'Utilities & Electricity', description: 'Electricity, water, internet, and telecom bills' },
  { type: 'expense', code: 'EXP-RENT', name: 'Rent & Campus Maintenance', description: 'Campus rent, repairs, and facility upkeep' },
  { type: 'expense', code: 'EXP-SUPPLY', name: 'Stationery & Academic Supplies', description: 'Books, lab materials, printing, and office stationery' },
  { type: 'expense', code: 'EXP-EVENT', name: 'Events & Co-Curricular', description: 'Annual sports, cultural events, and prizes' },
  { type: 'expense', code: 'EXP-OTHER', name: 'Miscellaneous Expense', description: 'General institutional expenses' },
];

export async function ensureDefaultFinancialHeads(organizationId: number, executor?: SqlExecutor): Promise<void> {
  const existing = await queryOne<{ count: number }>(
    'SELECT COUNT(*) as count FROM financial_heads WHERE organization_id = ?',
    [organizationId],
    executor
  );
  if (existing && Number(existing.count) > 0) return;

  for (const h of DEFAULT_FINANCIAL_HEADS) {
    await execSql(
      `INSERT OR IGNORE INTO financial_heads (organization_id, type, code, name, description, status)
       VALUES (?, ?, ?, ?, ?, 'active')`,
      [organizationId, h.type, h.code, h.name, h.description],
      executor
    );
  }
}

async function backfillLegacyPaymentsAndHeads(): Promise<void> {
  const orgs = await queryAll<{ id: number }>('SELECT id FROM organizations');
  for (const org of orgs) {
    await ensureDefaultFinancialHeads(Number(org.id));
  }

  const paidTxns = await queryAll<{
    id: number;
    organization_id: number;
    student_user_id: number;
    invoice_number: string;
    payment_method: string;
    total_amount: number;
    status: string;
    collected_by_user_id: number | null;
    notes: string;
    created_at: string;
    student_name: string | null;
  }>(
    `SELECT pt.id, pt.organization_id, pt.student_user_id, pt.invoice_number, pt.payment_method,
            pt.total_amount, pt.status, pt.collected_by_user_id, pt.notes, pt.created_at,
            u.full_name as student_name
     FROM payment_transactions pt
     LEFT JOIN users u ON u.id = pt.student_user_id
     WHERE pt.status IN ('paid', 'verified', 'refunded')`
  );

  for (const pt of paidTxns) {
    const entryDate = String(pt.created_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const ledgerStatus = pt.status === 'refunded' ? 'reversed' : 'posted';
    await execSql(
      `INSERT OR IGNORE INTO ledger_entries (
         organization_id, source_type, source_id, entry_date, reference_number, entry_type,
         head_name, party_name, description, payment_method, debit_amount, credit_amount, status, created_by_user_id, created_at
       ) VALUES (?, 'fee_payment', ?, ?, ?, 'fee_payment', 'Student Fee Collection', ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        pt.organization_id,
        pt.id,
        entryDate,
        pt.invoice_number,
        pt.student_name || `Student #${pt.student_user_id}`,
        pt.notes || `Fee collection invoice ${pt.invoice_number}`,
        pt.payment_method,
        Number(pt.total_amount || 0),
        ledgerStatus,
        pt.collected_by_user_id,
        pt.created_at,
      ]
    );
  }
}

export async function ensureInstitutionDefaults(organizationId: number, executor?: SqlExecutor): Promise<void> {
  await execSql(
    `INSERT OR IGNORE INTO institution_settings (organization_id, grading_scale_json, passing_percentage, enable_merit_rank, field_permissions_json, promotion_rules_json)
     VALUES (?, ?, 33, 1, ?, ?)`,
    [
      organizationId,
      JSON.stringify(DEFAULT_GRADING_SCALE),
      JSON.stringify(DEFAULT_FIELD_PERMISSIONS),
      JSON.stringify(DEFAULT_PROMOTION_RULES),
    ],
    executor
  );
  await ensureDefaultFinancialHeads(organizationId, executor);
}

async function backfillNumericIdsAndStudentRoles(): Promise<void> {
  // 1. Ensure every organization has a unique 4-digit numeric_code (1001..9999)
  const existingCodeRows = await queryAll<{ numeric_code: string | null }>(
    'SELECT numeric_code FROM organizations WHERE numeric_code IS NOT NULL'
  );
  const usedOrgCodes = new Set(existingCodeRows.map((r) => String(r.numeric_code)));
  let nextOrgNum = 1001;
  while (usedOrgCodes.has(String(nextOrgNum))) {
    nextOrgNum++;
  }

  const orgsMissingCode = await queryAll<{ id: number }>(
    "SELECT id FROM organizations WHERE numeric_code IS NULL OR TRIM(numeric_code) = '' ORDER BY id ASC"
  );
  for (const org of orgsMissingCode) {
    while (usedOrgCodes.has(String(nextOrgNum))) {
      nextOrgNum++;
    }
    const candidate = String(nextOrgNum);
    usedOrgCodes.add(candidate);
    await execSql('UPDATE organizations SET numeric_code = ? WHERE id = ?', [candidate, org.id]);
  }

  // 2. Restore missing user_roles from durable persistent role snapshots across ALL roles,
  //    then sync durable snapshots from user_roles for existing users, and only fall back to
  //    student_profiles / teacher_profiles when a user has neither user_roles nor a persistent snapshot.
  const allRoleRows = await queryAll<{ id: number; name: string }>('SELECT id, name FROM roles');
  const roleIdByName = new Map(allRoleRows.map((r) => [String(r.name), Number(r.id)]));

  const usersMissingRolesButWithSnapshot = await queryAll<{
    id: number;
    persistent_role: string | null;
    persistent_roles_json: string | null;
  }>(
    `SELECT u.id, u.persistent_role, u.persistent_roles_json
     FROM users u
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id)
       AND (
         TRIM(COALESCE(u.persistent_role, '')) != ''
         OR (TRIM(COALESCE(u.persistent_roles_json, '')) != '' AND TRIM(COALESCE(u.persistent_roles_json, '')) != '[]')
       )`
  );

  for (const row of usersMissingRolesButWithSnapshot) {
    const restoredNames: string[] = [];
    if (row.persistent_roles_json) {
      try {
        const parsed = JSON.parse(row.persistent_roles_json);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string' && roleIdByName.has(item) && !restoredNames.includes(item)) {
              restoredNames.push(item);
            }
          }
        }
      } catch {
        // ignore malformed JSON
      }
    }
    if (row.persistent_role && roleIdByName.has(row.persistent_role) && !restoredNames.includes(row.persistent_role)) {
      restoredNames.push(row.persistent_role);
    }
    for (const rName of restoredNames) {
      const rId = roleIdByName.get(rName);
      if (rId) {
        await execSql('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [row.id, rId]);
      }
    }
  }

  // Backfill persistent_role / persistent_roles_json for non-deleted users who have user_roles
  // but do not yet have a populated persistent snapshot (never overwriting an existing snapshot).
  const usersNeedingSnapshot = await queryAll<{ id: number; roles_csv: string | null }>(
    `SELECT u.id, GROUP_CONCAT(r.name) as roles_csv
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND (
         TRIM(COALESCE(u.persistent_roles_json, '')) IN ('', '[]')
         OR TRIM(COALESCE(u.persistent_role, '')) = ''
       )
     GROUP BY u.id`
  );

  const rolePriorityOrder = ['super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others', 'guardian', 'student'];
  for (const uRow of usersNeedingSnapshot) {
    const rawNames = String(uRow.roles_csv || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && roleIdByName.has(s));
    const uniqueOrdered = rolePriorityOrder.filter((r) => rawNames.includes(r));
    if (uniqueOrdered.length > 0) {
      await execSql(
        `UPDATE users
         SET persistent_role = ?,
             persistent_roles_json = ?,
             role_updated_at = COALESCE(role_updated_at, datetime('now'))
         WHERE id = ?`,
        [uniqueOrdered[0], JSON.stringify(uniqueOrdered), uRow.id]
      );
    }
  }

  // Repair users.organization_id if somehow null while profile has organization_id
  await execSql(
    `UPDATE users
     SET organization_id = (
       SELECT sp.organization_id FROM student_profiles sp WHERE sp.user_id = users.id LIMIT 1
     )
     WHERE COALESCE(is_deleted, 0) = 0
       AND organization_id IS NULL
       AND EXISTS (SELECT 1 FROM student_profiles sp WHERE sp.user_id = users.id AND sp.organization_id IS NOT NULL)`
  );
  await execSql(
    `UPDATE users
     SET organization_id = (
       SELECT tp.organization_id FROM teacher_profiles tp WHERE tp.user_id = users.id LIMIT 1
     )
     WHERE COALESCE(is_deleted, 0) = 0
       AND organization_id IS NULL
       AND EXISTS (SELECT 1 FROM teacher_profiles tp WHERE tp.user_id = users.id AND tp.organization_id IS NOT NULL)`
  );

  // Fallback for profile rows missing user_roles (handles empty, 'unassigned', or stale snapshot values
  // without ever overriding legitimate non-student/non-teacher roles)
  await execSql(
    `INSERT OR IGNORE INTO user_roles (user_id, role_id)
     SELECT sp.user_id, r.id
     FROM student_profiles sp
     JOIN users u ON u.id = sp.user_id
     JOIN roles r ON r.name = 'student'
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND LOWER(TRIM(COALESCE(u.persistent_role, ''))) NOT IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others', 'guardian')
       AND NOT EXISTS (
         SELECT 1 FROM user_roles ur2
         JOIN roles r2 ON r2.id = ur2.role_id
         WHERE ur2.user_id = sp.user_id
           AND r2.name IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others', 'guardian')
       )`
  );
  await execSql(
    `INSERT OR IGNORE INTO user_roles (user_id, role_id)
     SELECT tp.user_id, r.id
     FROM teacher_profiles tp
     JOIN users u ON u.id = tp.user_id
     JOIN roles r ON r.name = 'teacher'
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND LOWER(TRIM(COALESCE(u.persistent_role, ''))) NOT IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'student', 'others', 'guardian')
       AND NOT EXISTS (
         SELECT 1 FROM user_roles ur2
         JOIN roles r2 ON r2.id = ur2.role_id
         WHERE ur2.user_id = tp.user_id
           AND r2.name IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'student', 'others', 'guardian')
       )`
  );
  await execSql(
    `UPDATE users
     SET persistent_role = 'student',
         persistent_roles_json = '["student"]',
         role_updated_at = COALESCE(role_updated_at, datetime('now'))
     WHERE COALESCE(is_deleted, 0) = 0
       AND LOWER(TRIM(COALESCE(persistent_role, ''))) IN ('', 'unassigned')
       AND EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = users.id AND r.name = 'student'
       )`
  );
  await execSql(
    `UPDATE users
     SET persistent_role = 'teacher',
         persistent_roles_json = '["teacher"]',
         role_updated_at = COALESCE(role_updated_at, datetime('now'))
     WHERE COALESCE(is_deleted, 0) = 0
       AND LOWER(TRIM(COALESCE(persistent_role, ''))) IN ('', 'unassigned')
       AND EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = users.id AND r.name = 'teacher'
       )`
  );

  // 3. Reconcile student_enrollments & promotion placement non-destructively so
  //    admitted, attended, and promoted students are consistently tracked across sessions.
  await execSql(
    `INSERT OR IGNORE INTO student_enrollments (
       organization_id, student_user_id, session_id, class_id, section_id, roll_number, status
     )
     SELECT
       sp.organization_id,
       sp.user_id,
       sp.session_id,
       sp.class_id,
       sp.section_id,
       COALESCE(sp.roll_number, ''),
       CASE
         WHEN LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) IN ('inactive', 'transferred', 'withdrawn', 'graduated', 'promoted', 'repeated')
           THEN LOWER(TRIM(sp.academic_status))
         ELSE 'active'
       END
     FROM student_profiles sp
     JOIN users u ON u.id = sp.user_id
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND sp.session_id IS NOT NULL
       AND sp.class_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM academic_sessions ses WHERE ses.id = sp.session_id AND ses.organization_id = sp.organization_id)
       AND EXISTS (SELECT 1 FROM classes c WHERE c.id = sp.class_id AND c.organization_id = sp.organization_id)`
  );

  // Backfill historical session enrollments from student_attendance where enrollment rows were never created
  const attSessions = await queryAll<{
    organization_id: number;
    student_user_id: number;
    session_id: number;
    class_id: number;
    section_id: number | null;
    roll_number: string | null;
    current_session_id: number | null;
  }>(
    `SELECT
       sa.organization_id,
       sa.student_user_id,
       sa.session_id,
       sa.class_id,
       sa.section_id,
       sp.roll_number,
       sp.session_id as current_session_id
     FROM student_attendance sa
     JOIN (
       SELECT organization_id, student_user_id, session_id, MAX(id) as max_id
       FROM student_attendance
       GROUP BY organization_id, student_user_id, session_id
     ) latest ON latest.max_id = sa.id
     JOIN users u ON u.id = sa.student_user_id AND COALESCE(u.is_deleted, 0) = 0
     LEFT JOIN student_profiles sp ON sp.user_id = sa.student_user_id
     WHERE NOT EXISTS (
       SELECT 1 FROM student_enrollments se
       WHERE se.organization_id = sa.organization_id
         AND se.student_user_id = sa.student_user_id
         AND se.session_id = sa.session_id
     )`
  );
  for (const row of attSessions) {
    const enrollStatus =
      row.current_session_id && Number(row.current_session_id) !== Number(row.session_id)
        ? 'completed'
        : 'active';
    await execSql(
      `INSERT OR IGNORE INTO student_enrollments (
         organization_id, student_user_id, session_id, class_id, section_id, roll_number, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        row.organization_id,
        row.student_user_id,
        row.session_id,
        row.class_id,
        row.section_id ?? null,
        row.roll_number || '',
        enrollStatus,
      ]
    );
  }

  // Reconcile non-reversed promotion records so promoted students appear in their new session & class
  const activePromotions = await queryAll<{
    id: number;
    organization_id: number;
    student_user_id: number;
    from_session_id: number | null;
    to_session_id: number | null;
    from_class_id: number;
    to_class_id: number;
    from_section_id: number | null;
    to_section_id: number | null;
    to_roll_number: string;
    sp_session_id: number | null;
    sp_class_id: number | null;
    sp_academic_status: string | null;
  }>(
    `SELECT pr.id, pr.organization_id, pr.student_user_id,
            COALESCE(pr.from_session_id, pb.from_session_id) as from_session_id,
            COALESCE(pr.to_session_id, pb.to_session_id) as to_session_id,
            pr.from_class_id, pr.to_class_id, pr.from_section_id, pr.to_section_id, pr.to_roll_number,
            sp.session_id as sp_session_id, sp.class_id as sp_class_id, sp.academic_status as sp_academic_status
     FROM promotion_records pr
     JOIN promotion_batches pb ON pb.id = pr.batch_id
     JOIN users u ON u.id = pr.student_user_id AND COALESCE(u.is_deleted, 0) = 0
     LEFT JOIN student_profiles sp ON sp.user_id = pr.student_user_id
     WHERE COALESCE(pb.status, 'completed') != 'reversed'
       AND pr.decision = 'promoted'
     ORDER BY pr.id ASC`
  );
  const latestPromoByStudent = new Map<string, (typeof activePromotions)[number]>();
  for (const pr of activePromotions) {
    if (pr.from_session_id && pr.from_class_id) {
      await execSql(
        `INSERT OR IGNORE INTO student_enrollments (
           organization_id, student_user_id, session_id, class_id, section_id, roll_number, status
         ) VALUES (?, ?, ?, ?, ?, '', 'promoted')`,
        [pr.organization_id, pr.student_user_id, pr.from_session_id, pr.from_class_id, pr.from_section_id ?? null]
      );
      if (pr.to_session_id && Number(pr.from_session_id) !== Number(pr.to_session_id)) {
        await execSql(
          `UPDATE student_enrollments
           SET status = 'promoted'
           WHERE organization_id = ? AND student_user_id = ? AND session_id = ? AND status IN ('active', 'completed')`,
          [pr.organization_id, pr.student_user_id, pr.from_session_id]
        );
      }
    }
    if (pr.to_session_id && pr.to_class_id) {
      await execSql(
        `INSERT OR IGNORE INTO student_enrollments (
           organization_id, student_user_id, session_id, class_id, section_id, roll_number, status
         ) VALUES (?, ?, ?, ?, ?, ?, 'active')`,
        [
          pr.organization_id,
          pr.student_user_id,
          pr.to_session_id,
          pr.to_class_id,
          pr.to_section_id ?? null,
          pr.to_roll_number || '',
        ]
      );
    }
    latestPromoByStudent.set(`${pr.organization_id}:${pr.student_user_id}`, pr);
  }
  for (const pr of latestPromoByStudent.values()) {
    if (!pr.to_session_id || !pr.to_class_id) continue;
    const spStatus = String(pr.sp_academic_status || 'active').trim().toLowerCase();
    const isTerminalStatus = ['transferred', 'graduated', 'withdrawn', 'inactive'].includes(spStatus);
    const spNeedsPlacementFix =
      pr.sp_session_id === null ||
      pr.sp_class_id === null ||
      (pr.from_session_id && Number(pr.sp_session_id) === Number(pr.from_session_id) && Number(pr.sp_class_id) === Number(pr.from_class_id));
    if (spNeedsPlacementFix) {
      await execSql(
        `UPDATE student_profiles
         SET session_id = ?,
             class_id = ?,
             section_id = COALESCE(?, section_id),
             roll_number = CASE WHEN TRIM(COALESCE(?, '')) != '' THEN ? ELSE roll_number END,
             academic_status = ?
         WHERE user_id = ? AND organization_id = ?`,
        [
          pr.to_session_id,
          pr.to_class_id,
          pr.to_section_id ?? null,
          pr.to_roll_number || '',
          pr.to_roll_number || '',
          isTerminalStatus ? spStatus : 'active',
          pr.student_user_id,
          pr.organization_id,
        ]
      );
    } else if (
      Number(pr.sp_session_id) === Number(pr.to_session_id) &&
      Number(pr.sp_class_id) === Number(pr.to_class_id) &&
      spStatus === 'promoted'
    ) {
      await execSql(
        `UPDATE student_profiles SET academic_status = 'active' WHERE user_id = ? AND organization_id = ?`,
        [pr.student_user_id, pr.organization_id]
      );
    }
  }

  // 4. Backfill permanent 8-10 digit numeric login_user_id for existing students lacking one
  const orgRows = await queryAll<{ id: number; numeric_code: string | null }>(
    'SELECT id, numeric_code FROM organizations'
  );
  const orgCodeById = new Map<number, string>();
  for (const o of orgRows) {
    orgCodeById.set(Number(o.id), o.numeric_code && /^\d{4}$/.test(o.numeric_code) ? o.numeric_code : '1000');
  }

  const existingLoginRows = await queryAll<{ login_user_id: string }>(
    'SELECT login_user_id FROM users WHERE login_user_id IS NOT NULL'
  );
  const usedLoginIds = new Set(existingLoginRows.map((r) => String(r.login_user_id)));

  const studentsMissingLogin = await queryAll<{ id: number; organization_id: number | null }>(
    `SELECT u.id, COALESCE(u.organization_id, sp.organization_id) as organization_id
     FROM users u
     JOIN student_profiles sp ON sp.user_id = u.id
     WHERE COALESCE(u.is_deleted, 0) = 0
       AND (u.login_user_id IS NULL OR TRIM(u.login_user_id) = '')
     ORDER BY u.id ASC`
  );

  const serialByOrg = new Map<number, number>();
  for (const st of studentsMissingLogin) {
    const orgId = Number(st.organization_id || 0);
    const orgPrefix = orgCodeById.get(orgId) || '1000';
    let serial = serialByOrg.get(orgId) || 1;
    let candidate = `${orgPrefix}${String(serial).padStart(4, '0')}`;
    while (usedLoginIds.has(candidate)) {
      serial++;
      candidate = `${orgPrefix}${String(serial).padStart(4, '0')}`;
    }
    usedLoginIds.add(candidate);
    serialByOrg.set(orgId, serial + 1);
    await execSql('UPDATE users SET login_user_id = ? WHERE id = ?', [candidate, st.id]);
  }
}

async function backfillEmployeeServiceBook(): Promise<void> {
  // 1. Backfill employee_code and department on staff_salary_profiles from teacher_profiles where empty
  await execSql(
    `UPDATE staff_salary_profiles
     SET employee_code = COALESCE(
           NULLIF(TRIM(employee_code), ''),
           (SELECT NULLIF(TRIM(tp.employee_code), '') FROM teacher_profiles tp WHERE tp.user_id = staff_salary_profiles.user_id LIMIT 1),
           'EMP-' || printf('%03d', user_id)
         ),
         department = COALESCE(
           NULLIF(TRIM(department), ''),
           (SELECT COALESCE(tp.department, '') FROM teacher_profiles tp WHERE tp.user_id = staff_salary_profiles.user_id LIMIT 1),
           ''
         )
     WHERE TRIM(COALESCE(employee_code, '')) = '' OR TRIM(COALESCE(department, '')) = ''`
  );

  // 2. Backfill initial_salary where NULL using earliest salary_history entry or current basic_salary
  const profilesNeedingInit = await queryAll<{
    id: number;
    organization_id: number;
    user_id: number;
    designation: string;
    department: string;
    joining_date: string;
    basic_salary: number;
  }>(
    `SELECT id, organization_id, user_id, designation, department, joining_date, basic_salary
     FROM staff_salary_profiles
     WHERE initial_salary IS NULL`
  );

  for (const prof of profilesNeedingInit) {
    const earliest = await queryOne<{ previous_salary: number; new_salary: number }>(
      `SELECT previous_salary, new_salary
       FROM salary_history
       WHERE staff_user_id = ? AND organization_id = ?
       ORDER BY id ASC
       LIMIT 1`,
      [prof.user_id, prof.organization_id]
    );
    const computedInitial = earliest
      ? (Number(earliest.previous_salary || 0) > 0 ? Number(earliest.previous_salary) : Number(earliest.new_salary || 0))
      : Number(prof.basic_salary || 0);

    await execSql(
      `UPDATE staff_salary_profiles SET initial_salary = ? WHERE id = ? AND initial_salary IS NULL`,
      [computedInitial, prof.id]
    );
  }

  // 3. Backfill initial 'appointment' Service Book event for existing staff profiles missing one
  await execSql(
    `INSERT INTO employee_service_events (
       organization_id, employee_user_id, event_type,
       previous_designation, new_designation,
       previous_department, new_department,
       previous_salary, new_salary,
       effective_date, reason, comments, record_source, approval_status, created_at
     )
     SELECT
       ssp.organization_id,
       ssp.user_id,
       'appointment',
       '',
       COALESCE(NULLIF(TRIM(ssp.designation), ''), 'Staff'),
       '',
       COALESCE(ssp.department, ''),
       NULL,
       COALESCE(ssp.initial_salary, ssp.basic_salary, 0),
       COALESCE(NULLIF(TRIM(ssp.joining_date), ''), date('now')),
       'Initial appointment',
       'Automatically recorded from employee joining profile',
       'system',
       'approved',
       COALESCE(ssp.created_at, datetime('now'))
     FROM staff_salary_profiles ssp
     JOIN users u ON u.id = ssp.user_id AND COALESCE(u.is_deleted, 0) = 0
     WHERE NOT EXISTS (
       SELECT 1 FROM employee_service_events ese
       WHERE ese.organization_id = ssp.organization_id
         AND ese.employee_user_id = ssp.user_id
         AND ese.event_type = 'appointment'
     )`
  );

  // 4. Backfill already-approved salary increments into employee_service_events
  await execSql(
    `INSERT OR IGNORE INTO employee_service_events (
       organization_id, employee_user_id, event_type,
       previous_salary, new_salary,
       effective_date, reason, comments, supporting_document,
       record_source, approval_status,
       salary_increment_id, salary_history_id,
       created_by, approved_by, approved_at, created_at
     )
     SELECT
       sip.organization_id,
       sip.staff_user_id,
       'salary_increment',
       sip.current_salary,
       sip.proposed_salary,
       sip.effective_date,
       COALESCE(NULLIF(TRIM(sip.reason), ''), 'Approved salary increment'),
       '',
       COALESCE(sip.supporting_document, ''),
       'system',
       'approved',
       sip.id,
       (SELECT sh.id FROM salary_history sh WHERE sh.reference_increment_id = sip.id ORDER BY sh.id DESC LIMIT 1),
       sip.prepared_by,
       sip.approved_by,
       sip.approved_at,
       COALESCE(sip.approved_at, sip.created_at, datetime('now'))
     FROM salary_increment_proposals sip
     WHERE sip.status = 'approved'
       AND NOT EXISTS (
         SELECT 1 FROM employee_service_events ese
         WHERE ese.salary_increment_id = sip.id
       )`
  );
}

