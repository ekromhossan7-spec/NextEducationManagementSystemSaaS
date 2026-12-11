import type { NextRouteApp as Express, ApiRequest as Request, ApiResponse as Response } from './router';
import { randomInt, timingSafeEqualStrings } from './webCrypto';
import { ensureInstitutionDefaults, execSql, queryAll, queryOne, withTransaction } from './db';
import {
  ALL_ROLES,
  clearSessionCookie,
  createSession,
  encryptSecret,
  extractTokenFromRequest,
  getClientIp,
  getEnvSuperAdminConfig,
  hashPassword,
  hashSessionToken,
  hasRole,
  hasSuperAdminInDb,
  loadUserById,
  logActivity,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  revokeSession,
  setSessionCookie,
  verifyPassword,
  type AuthRequest,
  type RoleName,
} from './auth';
import {
  addDaysToIsoDate,
  addUserRole,
  generateOrgCode,
  generateTemporaryPassword,
  generateUniqueLoginUserId,
  generateUniqueNumericOrgCode,
  generateUniqueStudentCode,
  generateUniqueStudentLoginUserId,
  getCurrentSubscriptionForOrg,
  getInstitutionSettings,
  getTodayIsoDate,
  isValidEmail,
  isValidIsoDate,
  removeUserRoles,
  sanitizeHexColor,
  sanitizeLogoUrl,
  sanitizeStudentRecordForRole,
  sanitizeText,
  setUserRole,
} from './helpers';
import { registerAcademicRoutes } from './routes/academic';
import { registerAnnouncementRoutes } from './routes/announcements';
import { registerAttendanceRoutes } from './routes/attendance';
import { registerBulkRoutes } from './routes/bulk';
import { registerExamRoutes } from './routes/exams';
import { registerFinanceRoutes } from './routes/finance';
import { registerIncomeExpenseRoutes } from './routes/incomeExpense';
import { registerLoginPageRoutes } from './routes/loginPage';
import { registerUiCustomizationRoutes } from './routes/uiCustomization';
import { registerStorageRoutes } from './routes/storage';
import { registerSalaryRoutes } from './routes/salary';
import { registerServiceBookRoutes } from './routes/serviceBook';

export function registerRoutes(app: Express): void {
  // =========================================================================
  // AUTH & BOOTSTRAP ROUTES
  // =========================================================================

  app.get('/api/auth/bootstrap-status', async (req: Request, res: Response) => {
    try {
      const envAdmin = getEnvSuperAdminConfig();
      const needsSuperAdminSetup = !envAdmin && !(await hasSuperAdminInDb());
      const extracted = extractTokenFromRequest(req);
      res.json({
        needsSuperAdminSetup,
        envConfigured: Boolean(envAdmin),
        hasSession: Boolean(extracted.token),
      });
    } catch (err) {
      console.error('Bootstrap status failed:', err);
      res.status(500).json({ error: 'Failed to inspect platform status.' });
    }
  });

  app.post('/api/auth/setup-super-admin', async (req: Request, res: Response) => {
    try {
      const envAdmin = getEnvSuperAdminConfig();
      if (envAdmin || (await hasSuperAdminInDb())) {
        res.status(403).json({ error: 'Super Admin account has already been configured.' });
        return;
      }

      const fullName = sanitizeText(req.body?.fullName, 120);
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!fullName || fullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const existingEmail = await queryOne('SELECT id FROM users WHERE email = ?', [email]);
      if (existingEmail) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const outcome = await withTransaction(async (tx) => {
        if (await hasSuperAdminInDb(tx)) {
          return { conflict: true as const, userId: 0 };
        }
        const info = await execSql(
          `INSERT INTO users (organization_id, full_name, email, password_hash, status, email_verified)
           VALUES (NULL, ?, ?, ?, 'active', 1)`,
          [fullName, email, passwordHash],
          tx
        );
        const userId = info.lastInsertRowid;
        await setUserRole(userId, 'super_admin', tx);
        return { conflict: false as const, userId };
      });

      if (outcome.conflict) {
        res.status(403).json({ error: 'Super Admin account has already been claimed.' });
        return;
      }

      const user = await loadUserById(outcome.userId);
      const { token, expiresAt } = await createSession(outcome.userId, true);
      setSessionCookie(res, req, token, expiresAt);

      res.status(201).json({
        token,
        user,
        message: 'Super Admin account created and signed in.',
      });
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ error: 'Failed to create Super Admin account.' });
    }
  });

  app.post('/api/auth/register', (_req: Request, res: Response) => {
    res.status(403).json({
      error: 'Public organization registration is disabled. Only the Super Admin can register and configure institutions.',
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const rawIdentifier = sanitizeText(req.body?.identifier ?? req.body?.email, 160);
      const isNumericId = /^\d{8,10}$/.test(rawIdentifier);
      const email = rawIdentifier.toLowerCase();
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const remember = Boolean(req.body?.remember);

      if ((!isNumericId && !isValidEmail(email)) || !password) {
        res.status(400).json({ error: 'Valid email or Student User ID and password are required.' });
        return;
      }

      const envAdmin = getEnvSuperAdminConfig();
      if (!isNumericId && envAdmin && email === envAdmin.email) {
        const matches = timingSafeEqualStrings(envAdmin.password, password);
        if (!matches) {
          res.status(401).json({ error: 'Invalid credentials.' });
          return;
        }

        let existingAdmin = await queryOne<{ id: number }>(
          'SELECT id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0',
          [envAdmin.email]
        );
        if (!existingAdmin) {
          const info = await execSql(
            `INSERT INTO users (organization_id, full_name, email, password_hash, status, email_verified)
             VALUES (NULL, 'Platform Super Admin', ?, ?, 'active', 1)`,
            [envAdmin.email, await hashPassword(envAdmin.password)]
          );
          await setUserRole(info.lastInsertRowid, 'super_admin');
          existingAdmin = { id: info.lastInsertRowid };
        } else {
          await setUserRole(Number(existingAdmin.id), 'super_admin');
        }

        await execSql("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", [Number(existingAdmin.id)]);
        const user = await loadUserById(Number(existingAdmin.id));
        const { token, expiresAt } = await createSession(Number(existingAdmin.id), remember);
        setSessionCookie(res, req, token, expiresAt, remember);
        res.json({ token, user });
        return;
      }

      const userRow = await queryOne<{
        id: number;
        password_hash: string;
        status: string;
        organization_id: number | null;
      }>(
        isNumericId
          ? 'SELECT id, password_hash, status, organization_id FROM users WHERE login_user_id = ? AND COALESCE(is_deleted, 0) = 0'
          : 'SELECT id, password_hash, status, organization_id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0',
        [isNumericId ? rawIdentifier : email]
      );

      if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
        res.status(401).json({ error: 'Invalid credentials.' });
        return;
      }

      if (userRow.status !== 'active') {
        res.status(403).json({ error: 'Your user account is inactive. Please contact your administrator.' });
        return;
      }

      const fullUser = await loadUserById(Number(userRow.id));
      if (!fullUser) {
        res.status(401).json({ error: 'Account unavailable.' });
        return;
      }

      if (fullUser.roles.length === 0) {
        res.status(403).json({ error: 'No active role is assigned to your account. Please contact your administrator.' });
        return;
      }

      if (!fullUser.roles.includes('super_admin') && fullUser.organizationId !== null && fullUser.organizationStatus !== 'active') {
        res.status(403).json({ error: 'Your institution is currently inactive. Please contact platform support.' });
        return;
      }

      await execSql("UPDATE users SET last_login_at = datetime('now') WHERE id = ?", [Number(userRow.id)]);
      const { token, expiresAt } = await createSession(Number(userRow.id), remember);
      setSessionCookie(res, req, token, expiresAt, remember);

      res.json({ token, user: fullUser });
    } catch (err) {
      console.error('Login failed:', err);
      res.status(500).json({ error: 'Sign-in failed. Please try again.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
    res.json({
      user: req.user,
      token: req.sessionToken,
    });
  });

  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    try {
      const { token } = extractTokenFromRequest(req);
      if (token) {
        await revokeSession(token);
      }
      clearSessionCookie(res, req);
      res.json({ message: 'Logged out successfully.' });
    } catch (err) {
      console.error('Logout error:', err);
      clearSessionCookie(res, req);
      res.json({ message: 'Logged out.' });
    }
  });

  // =========================================================================
  // PERSONAL PROFILE ROUTES (ALL AUTHENTICATED USERS)
  // =========================================================================

  app.get('/api/profile', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      let roleProfile: Record<string, unknown> | undefined = undefined;

      if (hasRole(user, 'teacher')) {
        roleProfile = await queryOne(
          `SELECT employee_code, designation, department, qualification, mobile, hire_date
           FROM teacher_profiles WHERE user_id = ?`,
          [user.id]
        );
      } else if (hasRole(user, 'student')) {
        roleProfile = await queryOne(
          `SELECT sp.student_code, sp.admission_number, sp.roll_number, sp.enrollment_date,
                  sp.guardian_name, sp.guardian_phone, sp.date_of_birth, sp.gender, sp.blood_group,
                  c.id as class_id, c.name as class_name, c.code as class_code, c.grade_level,
                  sec.name as section_name
           FROM student_profiles sp
           LEFT JOIN classes c ON c.id = sp.class_id
           LEFT JOIN sections sec ON sec.id = sp.section_id
           WHERE sp.user_id = ?`,
          [user.id]
        );
      }

      const envAdmin = getEnvSuperAdminConfig();
      res.json({
        user,
        roleProfile: roleProfile || null,
        passwordManagedByEnv: Boolean(envAdmin && user.email === envAdmin.email),
      });
    } catch (err) {
      console.error('Profile fetch failed:', err);
      res.status(500).json({ error: 'Failed to load profile.' });
    }
  });

  app.patch('/api/profile/name', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const fullName = sanitizeText(req.body?.fullName, 120);
      if (!fullName || fullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }

      const prevName = req.user!.fullName;
      await execSql("UPDATE users SET full_name = ?, updated_at = datetime('now') WHERE id = ?", [
        fullName,
        req.user!.id,
      ]);

      await logAuditEvent({
        organizationId: req.user!.organizationId ?? null,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Profile',
        entityType: 'User',
        entityId: req.user!.id,
        entityLabel: fullName,
        fieldName: 'full_name',
        previousValue: prevName,
        newValue: fullName,
        reason: 'User updated own profile name',
        ipAddress: getClientIp(req),
      });

      const updatedUser = await loadUserById(req.user!.id);
      res.json({ user: updatedUser, message: 'Name updated successfully.' });
    } catch (err) {
      console.error('Profile name update failed:', err);
      res.status(500).json({ error: 'Failed to update name.' });
    }
  });

  app.post('/api/profile/email-request', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const newEmail = sanitizeText(req.body?.newEmail, 160).toLowerCase();
      if (!isValidEmail(newEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (newEmail === req.user!.email) {
        res.status(400).json({ error: 'New email must be different from your current email.' });
        return;
      }

      const conflict = await queryOne('SELECT id FROM users WHERE email = ? AND id != ?', [
        newEmail,
        req.user!.id,
      ]);
      if (conflict) {
        res.status(409).json({ error: 'That email address is already in use.' });
        return;
      }

      const code = String(randomInt(100000, 999999));
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      await execSql(
        `UPDATE users
         SET pending_email = ?, email_verify_code = ?, email_verify_expires_at = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [newEmail, code, expiresAt, req.user!.id]
      );

      const updatedUser = await loadUserById(req.user!.id);
      res.json({
        user: updatedUser,
        verificationCode: code,
        message: 'Verification code generated. Enter the 6-digit code to confirm your new email.',
      });
    } catch (err) {
      console.error('Email request failed:', err);
      res.status(500).json({ error: 'Failed to request email update.' });
    }
  });

  app.post('/api/profile/email-verify', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const code = sanitizeText(req.body?.code, 16);
      if (!code) {
        res.status(400).json({ error: 'Verification code is required.' });
        return;
      }

      const row = await queryOne<{
        pending_email: string | null;
        email_verify_code: string | null;
        email_verify_expires_at: string | null;
      }>('SELECT pending_email, email_verify_code, email_verify_expires_at FROM users WHERE id = ?', [req.user!.id]);

      if (!row || !row.pending_email || !row.email_verify_code) {
        res.status(400).json({ error: 'No pending email verification request found.' });
        return;
      }

      if (row.email_verify_expires_at && new Date(row.email_verify_expires_at).getTime() < Date.now()) {
        res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
        return;
      }

      if (row.email_verify_code !== code) {
        res.status(400).json({ error: 'Incorrect verification code.' });
        return;
      }

      const conflict = await queryOne('SELECT id FROM users WHERE email = ? AND id != ?', [
        row.pending_email,
        req.user!.id,
      ]);
      if (conflict) {
        res.status(409).json({ error: 'That email address is no longer available.' });
        return;
      }

      const prevEmail = req.user!.email;
      await execSql(
        `UPDATE users
         SET email = ?, pending_email = NULL, email_verify_code = NULL, email_verify_expires_at = NULL,
             email_verified = 1, updated_at = datetime('now')
         WHERE id = ?`,
        [row.pending_email, req.user!.id]
      );

      await logAuditEvent({
        organizationId: req.user!.organizationId ?? null,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Profile',
        entityType: 'User',
        entityId: req.user!.id,
        entityLabel: req.user!.fullName,
        fieldName: 'email',
        previousValue: prevEmail,
        newValue: row.pending_email,
        reason: 'User verified new email address',
        ipAddress: getClientIp(req),
      });

      const updatedUser = await loadUserById(req.user!.id);
      res.json({ user: updatedUser, message: 'Email verified and updated successfully.' });
    } catch (err) {
      console.error('Email verify failed:', err);
      res.status(500).json({ error: 'Failed to verify email.' });
    }
  });

  app.patch('/api/profile/password', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const envAdmin = getEnvSuperAdminConfig();
      if (envAdmin && req.user!.email === envAdmin.email) {
        res.status(400).json({
          error:
            'This Super Admin password is managed by the SUPER_ADMIN_PASSWORD environment secret. Update SUPER_ADMIN_PASSWORD in Settings -> Secrets (or clear it to manage your password in-app).',
        });
        return;
      }

      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (!currentPassword || !newPassword) {
        res.status(400).json({ error: 'Current and new passwords are required.' });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }

      const row = await queryOne<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [
        req.user!.id,
      ]);
      if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }

      await execSql("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [
        await hashPassword(newPassword),
        req.user!.id,
      ]);
      await execSql(
        'UPDATE student_profiles SET password_changed_by_student = 1 WHERE user_id = ?',
        [req.user!.id]
      );

      if (req.sessionToken) {
        await execSql('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', [
          req.user!.id,
          await hashSessionToken(req.sessionToken),
        ]);
      }

      await logAuditEvent({
        organizationId: req.user!.organizationId ?? null,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Security',
        entityType: 'User',
        entityId: req.user!.id,
        entityLabel: req.user!.fullName,
        fieldName: 'password',
        previousValue: '***',
        newValue: 'password_changed',
        reason: 'User changed own password',
        ipAddress: getClientIp(req),
      });

      res.json({ message: 'Password updated successfully.' });
    } catch (err) {
      console.error('Password change failed:', err);
      res.status(500).json({ error: 'Failed to update password.' });
    }
  });

  // =========================================================================
  // SUPER ADMIN ROUTES (PLATFORM GOVERNANCE ONLY — NO TENANT ACADEMIC/FINANCIAL DATA)
  // =========================================================================

  app.get('/api/super-admin/overview', requireAuth, requireRole(['super_admin']), async (_req: AuthRequest, res: Response) => {
    try {
      const [totalOrgsRow, activeOrgsRow, pendingOrgsRow, totalUsersRow, activeSubsRow, expiredSubsRow, recentOrganizations] =
        await Promise.all([
          queryOne<{ count: number }>('SELECT COUNT(*) as count FROM organizations'),
          queryOne<{ count: number }>("SELECT COUNT(*) as count FROM organizations WHERE status = 'active'"),
          queryOne<{ count: number }>("SELECT COUNT(*) as count FROM organizations WHERE approval_status = 'pending'"),
          queryOne<{ count: number }>('SELECT COUNT(*) as count FROM users WHERE COALESCE(is_deleted, 0) = 0'),
          queryOne<{ count: number }>(
            "SELECT COUNT(*) as count FROM subscriptions WHERE is_current = 1 AND status IN ('active', 'trial')"
          ),
          queryOne<{ count: number }>(
            "SELECT COUNT(*) as count FROM subscriptions WHERE is_current = 1 AND status IN ('expired', 'inactive', 'cancelled')"
          ),
          queryAll(
            `SELECT
               o.id, o.name, o.code, o.numeric_code, o.email, o.institution_type, o.approval_status, o.status, o.created_at,
               (SELECT COUNT(*) FROM users u WHERE u.organization_id = o.id AND COALESCE(u.is_deleted, 0) = 0) as user_count,
               s.status as subscription_status,
               s.expiry_date as subscription_expiry,
               p.name as plan_name
             FROM organizations o
             LEFT JOIN subscriptions s ON s.organization_id = o.id AND s.is_current = 1
             LEFT JOIN subscription_plans p ON p.id = s.plan_id
             ORDER BY o.id DESC
             LIMIT 6`
          ),
        ]);

      res.json({
        stats: {
          totalOrganizations: Number(totalOrgsRow?.count ?? 0),
          totalUsers: Number(totalUsersRow?.count ?? 0),
          activeOrganizations: Number(activeOrgsRow?.count ?? 0),
          pendingApprovals: Number(pendingOrgsRow?.count ?? 0),
          activeSubscriptions: Number(activeSubsRow?.count ?? 0),
          expiredSubscriptions: Number(expiredSubsRow?.count ?? 0),
        },
        recentOrganizations,
      });
    } catch (err) {
      console.error('Super admin overview failed:', err);
      res.status(500).json({ error: 'Failed to load platform overview.' });
    }
  });

  app.get('/api/super-admin/student-statistics', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const dateFrom = isValidIsoDate(req.query.dateFrom) ? String(req.query.dateFrom).trim() : '';
      const dateTo = isValidIsoDate(req.query.dateTo) ? String(req.query.dateTo).trim() : '';
      const organizationId = req.query.organizationId && req.query.organizationId !== 'all' ? Number(req.query.organizationId) : null;

      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const effDateExpr = "COALESCE(NULLIF(sp.admission_date, ''), substr(u.created_at, 1, 10))";

      const joinFilters: string[] = [];
      const joinParams: Array<string | number> = [];
      if (dateFrom) {
        joinFilters.push(`${effDateExpr} >= ?`);
        joinParams.push(dateFrom);
      }
      if (dateTo) {
        joinFilters.push(`${effDateExpr} <= ?`);
        joinParams.push(dateTo);
      }
      const dateJoinClause = joinFilters.length > 0 ? ` AND ${joinFilters.join(' AND ')}` : '';
      const newAdmissionsCond = dateFrom || dateTo ? '1 = 1' : `${effDateExpr} >= ?`;
      const queryParams: Array<string | number> = dateFrom || dateTo ? [...joinParams] : [thirtyDaysAgo, ...joinParams];

      let orgWhere = 'WHERE 1=1';
      if (organizationId && Number.isInteger(organizationId)) {
        orgWhere += ' AND o.id = ?';
        queryParams.push(organizationId);
      }

      const rows = await queryAll<{
        organization_id: number;
        organization_name: string;
        organization_code: string;
        institution_type: string;
        organization_status: string;
        total_students: number;
        active_students: number;
        inactive_students: number;
        new_admissions: number;
        male_students: number;
        female_students: number;
        transferred_students: number;
        graduated_students: number;
      }>(
        `SELECT
           o.id as organization_id,
           o.name as organization_name,
           o.code as organization_code,
           o.institution_type,
           o.status as organization_status,
           COUNT(u.id) as total_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND u.status = 'active' AND COALESCE(sp.is_archived, 0) = 0 AND LOWER(COALESCE(sp.academic_status, 'active')) NOT IN ('inactive', 'transferred', 'graduated') THEN 1 ELSE 0 END), 0) as active_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND (u.status = 'inactive' OR COALESCE(sp.is_archived, 0) = 1 OR LOWER(COALESCE(sp.academic_status, '')) = 'inactive') THEN 1 ELSE 0 END), 0) as inactive_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND ${newAdmissionsCond} THEN 1 ELSE 0 END), 0) as new_admissions,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND LOWER(COALESCE(sp.gender, '')) = 'male' THEN 1 ELSE 0 END), 0) as male_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND LOWER(COALESCE(sp.gender, '')) = 'female' THEN 1 ELSE 0 END), 0) as female_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND LOWER(COALESCE(sp.academic_status, '')) = 'transferred' THEN 1 ELSE 0 END), 0) as transferred_students,
           COALESCE(SUM(CASE WHEN u.id IS NOT NULL AND LOWER(COALESCE(sp.academic_status, '')) = 'graduated' THEN 1 ELSE 0 END), 0) as graduated_students
         FROM organizations o
         LEFT JOIN (
           users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id AND r.name = 'student'
           LEFT JOIN student_profiles sp ON sp.user_id = u.id AND sp.organization_id = u.organization_id
         ) ON u.organization_id = o.id AND COALESCE(u.is_deleted, 0) = 0${dateJoinClause}
         ${orgWhere}
         GROUP BY o.id, o.name, o.code, o.institution_type, o.status
         ORDER BY total_students DESC, o.id DESC`,
        queryParams
      );

      const totals = rows.reduce(
        (acc, row) => ({
          totalStudents: acc.totalStudents + Number(row.total_students ?? 0),
          activeStudents: acc.activeStudents + Number(row.active_students ?? 0),
          inactiveStudents: acc.inactiveStudents + Number(row.inactive_students ?? 0),
          newAdmissions: acc.newAdmissions + Number(row.new_admissions ?? 0),
          maleStudents: acc.maleStudents + Number(row.male_students ?? 0),
          femaleStudents: acc.femaleStudents + Number(row.female_students ?? 0),
          transferredStudents: acc.transferredStudents + Number(row.transferred_students ?? 0),
          graduatedStudents: acc.graduatedStudents + Number(row.graduated_students ?? 0),
        }),
        {
          totalStudents: 0,
          activeStudents: 0,
          inactiveStudents: 0,
          newAdmissions: 0,
          maleStudents: 0,
          femaleStudents: 0,
          transferredStudents: 0,
          graduatedStudents: 0,
        }
      );

      res.json({
        institutions: rows.map((r) => ({
          organization_id: Number(r.organization_id),
          organization_name: r.organization_name,
          organization_code: r.organization_code,
          institution_type: r.institution_type,
          organization_status: r.organization_status,
          total_students: Number(r.total_students ?? 0),
          active_students: Number(r.active_students ?? 0),
          inactive_students: Number(r.inactive_students ?? 0),
          new_admissions: Number(r.new_admissions ?? 0),
          male_students: Number(r.male_students ?? 0),
          female_students: Number(r.female_students ?? 0),
          transferred_students: Number(r.transferred_students ?? 0),
          graduated_students: Number(r.graduated_students ?? 0),
        })),
        totals,
      });
    } catch (err) {
      console.error('Super admin student statistics failed:', err);
      res.status(500).json({ error: 'Failed to load institution-wise student statistics.' });
    }
  });

  app.get('/api/super-admin/organizations', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const search = sanitizeText(req.query.search, 120).toLowerCase();
      const status = sanitizeText(req.query.status, 20);
      const institutionType = sanitizeText(req.query.institutionType, 30);

      let whereClause = 'WHERE 1=1';
      const params: Array<string | number> = [];

      if (search) {
        whereClause += ' AND (LOWER(o.name) LIKE ? OR LOWER(o.code) LIKE ? OR LOWER(o.email) LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like);
      }
      if (status === 'active' || status === 'inactive') {
        whereClause += ' AND o.status = ?';
        params.push(status);
      }
      if (institutionType && ['school', 'college', 'madrasa', 'other'].includes(institutionType)) {
        whereClause += ' AND o.institution_type = ?';
        params.push(institutionType);
      }

      const rows = await queryAll(
        `SELECT
           o.id, o.name, o.code, o.numeric_code, o.email, o.phone, o.address, o.institution_type, o.logo_url, o.brand_color, o.website, o.approval_status, o.status, o.created_at, o.updated_at,
           (SELECT COUNT(*) FROM users u WHERE u.organization_id = o.id AND COALESCE(u.is_deleted, 0) = 0) as user_count,
           s.id as subscription_id,
           s.plan_id,
           s.status as subscription_status,
           s.start_date as subscription_start,
           s.expiry_date as subscription_expiry,
           p.name as plan_name,
           p.max_users
         FROM organizations o
         LEFT JOIN subscriptions s ON s.organization_id = o.id AND s.is_current = 1
         LEFT JOIN subscription_plans p ON p.id = s.plan_id
         ${whereClause}
         ORDER BY o.id DESC`,
        params
      );

      res.json({ organizations: rows });
    } catch (err) {
      console.error('List organizations failed:', err);
      res.status(500).json({ error: 'Failed to load organizations.' });
    }
  });

  app.get('/api/super-admin/organizations/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.id);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        res.status(400).json({ error: 'Invalid organization ID.' });
        return;
      }

      const org = await queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]);
      if (!org) {
        res.status(404).json({ error: 'Organization not found.' });
        return;
      }

      // Platform-level summary only: no student private details, marks, or payments exposed to Super Admin
      const [subscription, adminUsers, userCountsRow] = await Promise.all([
        getCurrentSubscriptionForOrg(orgId),
        queryAll(
          `SELECT u.id, u.full_name, u.email, u.status, u.created_at, r.name as role, r.display_name as role_display
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0 AND r.name IN ('org_owner', 'org_admin', 'academic_admin', 'accountant')
           ORDER BY u.id DESC`,
          [orgId]
        ),
        queryOne<{ total_users: number }>(
          'SELECT COUNT(*) as total_users FROM users WHERE organization_id = ? AND COALESCE(is_deleted, 0) = 0',
          [orgId]
        ),
      ]);

      res.json({
        organization: org,
        subscription,
        users: adminUsers,
        totalUsers: Number(userCountsRow?.total_users ?? 0),
      });
    } catch (err) {
      console.error('Get organization details failed:', err);
      res.status(500).json({ error: 'Failed to load organization details.' });
    }
  });

  app.post('/api/super-admin/organizations', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const name = sanitizeText(req.body?.name, 140);
      const rawCode = sanitizeText(req.body?.code, 40).toUpperCase();
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const phone = sanitizeText(req.body?.phone, 40);
      const address = sanitizeText(req.body?.address, 250);
      const institutionType = ['school', 'college', 'madrasa', 'other'].includes(req.body?.institutionType)
        ? req.body.institutionType
        : 'school';
      const website = sanitizeText(req.body?.website, 200);
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';
      const planId = req.body?.planId ? Number(req.body.planId) : null;
      const brandColor = sanitizeHexColor(req.body?.brandColor, '#1d4ed8');
      let logoUrl = '';
      try {
        logoUrl = sanitizeLogoUrl(req.body?.logoUrl);
      } catch (logoErr) {
        res.status(400).json({ error: logoErr instanceof Error ? logoErr.message : 'Invalid logo format.' });
        return;
      }

      const ownerName = sanitizeText(req.body?.ownerName, 120);
      const ownerEmail = sanitizeText(req.body?.ownerEmail, 160).toLowerCase();
      const ownerPassword = typeof req.body?.ownerPassword === 'string' ? req.body.ownerPassword : '';

      if (!name || name.length < 2) {
        res.status(400).json({ error: 'Institution name must be at least 2 characters.' });
        return;
      }
      if (!isValidEmail(email)) {
        res.status(400).json({ error: 'Please provide a valid institution email.' });
        return;
      }
      if (ownerEmail || ownerName || ownerPassword) {
        if (!ownerName || ownerName.length < 2 || !isValidEmail(ownerEmail) || ownerPassword.length < 8) {
          res.status(400).json({
            error: 'When creating an initial Owner account, valid owner name, email, and 8+ character password are required.',
          });
          return;
        }
        const dupOwner = await queryOne('SELECT id FROM users WHERE email = ?', [ownerEmail]);
        if (dupOwner) {
          res.status(409).json({ error: 'An account with the specified owner email already exists.' });
          return;
        }
      }

      const code = rawCode || (await generateOrgCode(name));
      const dupCode = await queryOne('SELECT id FROM organizations WHERE code = ?', [code]);
      if (dupCode) {
        res.status(409).json({ error: 'An institution with this code already exists.' });
        return;
      }

      const plan = planId
        ? await queryOne<{ id: number; name: string; duration_days: number }>(
            'SELECT id, name, duration_days FROM subscription_plans WHERE id = ?',
            [planId]
          )
        : await queryOne<{ id: number; name: string; duration_days: number }>(
            "SELECT id, name, duration_days FROM subscription_plans WHERE LOWER(name) = 'trial' LIMIT 1"
          );

      const currentYear = new Date().getFullYear();

      const orgId = await withTransaction(async (tx) => {
        const numericCode = await generateUniqueNumericOrgCode(tx);
        const result = await execSql(
          `INSERT INTO organizations (name, code, numeric_code, email, phone, address, institution_type, logo_url, brand_color, website, approval_status, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?)`,
          [name, code, numericCode, email, phone, address, institutionType, logoUrl, brandColor, website, status],
          tx
        );
        const createdOrgId = result.lastInsertRowid;

        if (plan) {
          const subStatus = plan.name.toLowerCase() === 'trial' ? 'trial' : 'active';
          await execSql(
            `INSERT INTO subscriptions (organization_id, plan_id, status, start_date, expiry_date, is_current)
             VALUES (?, ?, ?, ?, ?, 1)`,
            [createdOrgId, plan.id, subStatus, getTodayIsoDate(), addDaysToIsoDate(Number(plan.duration_days))],
            tx
          );
        }

        await execSql(
          `INSERT INTO academic_sessions (organization_id, name, start_date, end_date, status)
           VALUES (?, ?, ?, ?, 'active')`,
          [createdOrgId, `${currentYear}`, `${currentYear}-01-01`, `${currentYear}-12-31`],
          tx
        );

        if (ownerEmail && ownerName && ownerPassword) {
          const ownerRes = await execSql(
            `INSERT INTO users (organization_id, full_name, email, password_hash, status, email_verified)
             VALUES (?, ?, ?, ?, 'active', 1)`,
            [createdOrgId, ownerName, ownerEmail, await hashPassword(ownerPassword)],
            tx
          );
          await setUserRole(ownerRes.lastInsertRowid, 'org_owner', tx);
        }

        return createdOrgId;
      });

      await ensureInstitutionDefaults(orgId);
      const clientIp = getClientIp(req);
      await Promise.all([
        logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Created Institution',
          module: 'Platform',
          details: `${name} (${code})${ownerEmail ? ` with owner ${ownerEmail}` : ''}`,
        }),
        logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'CREATE',
          module: 'Platform',
          entityType: 'Organization',
          entityId: orgId,
          entityLabel: `${name} (${code})`,
          fieldName: 'organization',
          previousValue: '',
          newValue: `${name} (${status})`,
          reason: 'Super Admin registered institution',
          ipAddress: clientIp,
        }),
      ]);

      const created = await queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]);
      res.status(201).json({
        organization: created,
        message: ownerEmail
          ? 'Institution and primary Owner account created successfully.'
          : 'Institution created successfully.',
      });
    } catch (err) {
      console.error('Create organization failed:', err);
      res.status(500).json({ error: 'Failed to create institution.' });
    }
  });

  app.patch('/api/super-admin/organizations/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM organizations WHERE id = ?', [orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Institution not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : String(existing.name);
      const code = req.body?.code !== undefined ? sanitizeText(req.body.code, 40).toUpperCase() : String(existing.code);
      const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : String(existing.email);
      const phone = req.body?.phone !== undefined ? sanitizeText(req.body.phone, 40) : String(existing.phone || '');
      const address = req.body?.address !== undefined ? sanitizeText(req.body.address, 250) : String(existing.address || '');
      const institutionType = req.body?.institutionType !== undefined ? sanitizeText(req.body.institutionType, 30) : String(existing.institution_type || 'school');
      const website = req.body?.website !== undefined ? sanitizeText(req.body.website, 200) : String(existing.website || '');
      const brandColor =
        req.body?.brandColor !== undefined
          ? sanitizeHexColor(req.body.brandColor, String(existing.brand_color || '#1d4ed8'))
          : sanitizeHexColor(existing.brand_color, '#1d4ed8');
      let logoUrl = String(existing.logo_url || '');
      if (req.body?.logoUrl !== undefined) {
        try {
          logoUrl = sanitizeLogoUrl(req.body.logoUrl);
        } catch (logoErr) {
          res.status(400).json({ error: logoErr instanceof Error ? logoErr.message : 'Invalid logo format.' });
          return;
        }
      }
      const approvalStatus = ['pending', 'approved', 'rejected'].includes(req.body?.approvalStatus) ? req.body.approvalStatus : String(existing.approval_status || 'approved');
      const status = req.body?.status === 'inactive' || req.body?.status === 'active' ? req.body.status : String(existing.status);

      if (!name || !code || !isValidEmail(email)) {
        res.status(400).json({ error: 'Valid name, code, and email are required.' });
        return;
      }

      const dupCode = await queryOne('SELECT id FROM organizations WHERE code = ? AND id != ?', [code, orgId]);
      if (dupCode) {
        res.status(409).json({ error: 'Institution code is already in use.' });
        return;
      }

      await execSql(
        `UPDATE organizations
         SET name = ?, code = ?, email = ?, phone = ?, address = ?, institution_type = ?, logo_url = ?, brand_color = ?, website = ?, approval_status = ?, status = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [name, code, email, phone, address, institutionType, logoUrl, brandColor, website, approvalStatus, status, orgId]
      );

      const clientIp = getClientIp(req);
      await Promise.all([
        logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Updated Institution',
          module: 'Platform',
          details: `${name} (${status}, ${approvalStatus})`,
        }),
        ...(name !== String(existing.name || '')
          ? [
              logAuditEvent({
                organizationId: orgId,
                actor: req.user!,
                actionType: 'UPDATE',
                module: 'Platform',
                entityType: 'Organization',
                entityId: orgId,
                entityLabel: name,
                fieldName: 'name',
                previousValue: String(existing.name || ''),
                newValue: name,
                ipAddress: clientIp,
              }),
            ]
          : []),
        ...(status !== String(existing.status || '')
          ? [
              logAuditEvent({
                organizationId: orgId,
                actor: req.user!,
                actionType: 'STATUS_CHANGE',
                module: 'Platform',
                entityType: 'Organization',
                entityId: orgId,
                entityLabel: name,
                fieldName: 'status',
                previousValue: String(existing.status || ''),
                newValue: status,
                ipAddress: clientIp,
              }),
            ]
          : []),
      ]);

      res.json({ organization: await queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]), message: 'Institution updated.' });
    } catch (err) {
      console.error('Update organization failed:', err);
      res.status(500).json({ error: 'Failed to update institution.' });
    }
  });

  app.delete('/api/super-admin/organizations/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.id);
      const existing = await queryOne<{ name: string }>('SELECT name FROM organizations WHERE id = ?', [orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Institution not found.' });
        return;
      }
      await execSql('DELETE FROM organizations WHERE id = ?', [orgId]);
      await Promise.all([
        logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Deleted Institution',
          module: 'Platform',
          details: existing.name,
        }),
        logAuditEvent({
          organizationId: null,
          actor: req.user!,
          actionType: 'DELETE',
          module: 'Platform',
          entityType: 'Organization',
          entityId: orgId,
          entityLabel: existing.name,
          fieldName: 'organization',
          previousValue: existing.name,
          newValue: 'deleted',
          ipAddress: getClientIp(req),
        }),
      ]);
      res.json({ message: 'Institution deleted.' });
    } catch (err) {
      console.error('Delete organization failed:', err);
      res.status(500).json({ error: 'Failed to delete institution.' });
    }
  });

  app.get('/api/super-admin/roles', requireAuth, requireRole(['super_admin']), async (_req: AuthRequest, res: Response) => {
    try {
      const roles = await queryAll('SELECT * FROM roles ORDER BY id ASC');
      res.json({ roles });
    } catch (err) {
      console.error('List roles failed:', err);
      res.status(500).json({ error: 'Failed to load roles.' });
    }
  });

  app.get('/api/super-admin/users', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const search = sanitizeText(req.query.search, 120).toLowerCase();
      const role = sanitizeText(req.query.role, 30);
      const orgId = req.query.organizationId ? Number(req.query.organizationId) : null;
      const platformOnly = req.query.platformOnly === '1' || req.query.platformOnly === 'true';
      const status = sanitizeText(req.query.status, 20);

      let whereClause = 'WHERE COALESCE(u.is_deleted, 0) = 0';
      const params: Array<string | number> = [];

      if (search) {
        whereClause +=
          " AND (LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(u.login_user_id, '')) LIKE ? OR LOWER(COALESCE(NULLIF(u.mobile, ''), tp.mobile, sp.guardian_phone, '')) LIKE ?)";
        const like = `%${search}%`;
        params.push(like, like, like, like);
      }
      if (role) {
        if (role === 'unassigned') {
          whereClause += ' AND NOT EXISTS (SELECT 1 FROM user_roles ur2 WHERE ur2.user_id = u.id)';
        } else {
          whereClause +=
            ' AND EXISTS (SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id WHERE ur2.user_id = u.id AND r2.name = ?)';
          params.push(role);
        }
      }
      if (platformOnly) {
        whereClause += ' AND u.organization_id IS NULL';
      } else if (orgId && Number.isInteger(orgId)) {
        whereClause += ' AND u.organization_id = ?';
        params.push(orgId);
      }
      if (status === 'active' || status === 'inactive') {
        whereClause += ' AND u.status = ?';
        params.push(status);
      }

      const rawUsers = await queryAll<{
        id: number;
        full_name: string;
        email: string;
        login_user_id: string;
        status: string;
        organization_id: number | null;
        email_verified: number;
        created_at: string;
        last_login_at: string | null;
        organization_name: string | null;
        organization_code: string | null;
        mobile: string;
      }>(
        `SELECT
           u.id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id,
           u.status, u.organization_id, u.email_verified, u.created_at, u.last_login_at,
           o.name as organization_name, o.code as organization_code,
           COALESCE(NULLIF(u.mobile, ''), NULLIF(tp.mobile, ''), NULLIF(sp.guardian_phone, ''), '') as mobile
         FROM users u
         LEFT JOIN organizations o ON o.id = u.organization_id
         LEFT JOIN teacher_profiles tp ON tp.user_id = u.id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         ${whereClause}
         ORDER BY u.id DESC`,
        params
      );

      const userIds = rawUsers.map((u) => Number(u.id));
      const rolesByUser = new Map<number, { roles: RoleName[]; displays: string[] }>();

      if (userIds.length > 0) {
        const pl = userIds.map(() => '?').join(',');
        const roleRows = await queryAll<{ user_id: number; name: RoleName; display_name: string }>(
          `SELECT ur.user_id, r.name, r.display_name
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id IN (${pl})`,
          userIds
        );
        for (const rr of roleRows) {
          const uid = Number(rr.user_id);
          if (!rolesByUser.has(uid)) rolesByUser.set(uid, { roles: [], displays: [] });
          const bucket = rolesByUser.get(uid)!;
          bucket.roles.push(rr.name);
          bucket.displays.push(rr.display_name);
        }
      }

      const users = rawUsers.map((u) => {
        const bucket = rolesByUser.get(Number(u.id)) || { roles: [], displays: [] };
        const primary = ALL_ROLES.find((r) => bucket.roles.includes(r)) || 'unassigned';
        return {
          ...u,
          role: primary,
          role_display: bucket.displays.length > 0 ? bucket.displays.join(', ') : 'Unassigned',
          roles: bucket.roles,
          role_displays: bucket.displays,
        };
      });

      res.json({ users });
    } catch (err) {
      console.error('List users failed:', err);
      res.status(500).json({ error: 'Failed to load users.' });
    }
  });

  app.post('/api/super-admin/users', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const fullName = sanitizeText(req.body?.fullName, 120);
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const mobile = sanitizeText(req.body?.mobile, 40);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const role = sanitizeText(req.body?.role, 30) as RoleName;
      const organizationId = req.body?.organizationId ? Number(req.body.organizationId) : null;
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';

      const staffAutoRoles: RoleName[] = ['teacher', 'accountant', 'academic_admin', 'org_admin'];
      const isAutoCredRole = (role === 'student' || staffAutoRoles.includes(role)) && Boolean(organizationId && Number.isInteger(organizationId));

      if (!fullName || fullName.length < 2) {
        res.status(400).json({ error: 'Valid name (min 2 chars) is required.' });
        return;
      }
      if (!isAutoCredRole && password.length < 8) {
        res.status(400).json({ error: 'Valid 8+ char password is required.' });
        return;
      }
      if (isAutoCredRole && password && password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters if specified.' });
        return;
      }
      if (!isAutoCredRole && !isValidEmail(email)) {
        res.status(400).json({ error: 'Valid email address is required.' });
        return;
      }
      if (isAutoCredRole && email && !isValidEmail(email)) {
        res.status(400).json({ error: 'Please enter a valid email address or leave blank.' });
        return;
      }
      if (!ALL_ROLES.includes(role)) {
        res.status(400).json({ error: 'Invalid role selected.' });
        return;
      }
      if (role !== 'super_admin' && (!organizationId || !Number.isInteger(organizationId))) {
        res.status(400).json({ error: 'An institution must be selected for this role.' });
        return;
      }

      if (email) {
        const dup = await queryOne('SELECT id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0', [email]);
        if (dup) {
          res.status(409).json({ error: 'An account with this email already exists.' });
          return;
        }
      }

      const effectivePassword = isAutoCredRole && !password ? generateTemporaryPassword(10) : password;
      const passwordHash = await hashPassword(effectivePassword);
      const finalOrgId = role === 'super_admin' ? null : organizationId;

      const created = await withTransaction(async (tx) => {
        const loginUserId = isAutoCredRole && finalOrgId ? await generateUniqueLoginUserId(finalOrgId, tx) : null;
        const result = await execSql(
          `INSERT INTO users (organization_id, full_name, email, login_user_id, mobile, password_hash, status, email_verified, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [finalOrgId, fullName, email || null, loginUserId, mobile, passwordHash, status, req.user!.id],
          tx
        );
        const createdUserId = result.lastInsertRowid;
        await setUserRole(createdUserId, role, tx);

        let employeeCode = '';
        let studentCode = '';
        if (role === 'teacher' && finalOrgId) {
          employeeCode = `TCH-${createdUserId}`;
          await execSql(
            `INSERT INTO teacher_profiles (user_id, organization_id, employee_code, mobile) VALUES (?, ?, ?, ?)`,
            [createdUserId, finalOrgId, employeeCode, mobile],
            tx
          );
        } else if (role === 'student' && finalOrgId) {
          studentCode = await generateUniqueStudentCode(finalOrgId, tx);
          await execSql(
            `INSERT INTO student_profiles (user_id, organization_id, student_code, guardian_phone) VALUES (?, ?, ?, ?)`,
            [createdUserId, finalOrgId, studentCode, mobile],
            tx
          );
        }

        return { createdUserId, loginUserId: loginUserId || '', employeeCode, studentCode };
      });

      const userId = created.createdUserId;
      const orgRow = finalOrgId ? await queryOne<{ name: string }>('SELECT name FROM organizations WHERE id = ?', [finalOrgId]) : null;

      await logAuditEvent({
        organizationId: finalOrgId,
        actor: req.user!,
        actionType: 'CREATE',
        module: 'Users',
        entityType: role,
        entityId: userId,
        entityLabel: `${fullName} (${email || created.loginUserId || 'Login ID'})`,
        fieldName: 'account',
        previousValue: '',
        newValue: `${role}:${status}`,
        reason: 'Super Admin created user account',
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        user: await loadUserById(userId),
        ...(isAutoCredRole
          ? {
              generatedCredentials: {
                loginUserId: created.loginUserId,
                temporaryPassword: effectivePassword,
                employeeCode: created.employeeCode,
                studentCode: created.studentCode,
                role,
                email: email || '',
                fullName,
                organizationName: orgRow?.name || '',
              },
            }
          : {}),
        message: isAutoCredRole ? 'User created and login credentials generated.' : 'User created successfully.',
      });
    } catch (err) {
      console.error('Create user failed:', err);
      res.status(500).json({ error: 'Failed to create user.' });
    }
  });

  app.patch('/api/super-admin/users/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const userId = Number(req.params.id);
      const current = await loadUserById(userId);
      if (!current) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const fullName = req.body?.fullName !== undefined ? sanitizeText(req.body.fullName, 120) : current.fullName;
      const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : current.email;
      const existingMobileRow = await queryOne<{ mobile: string }>('SELECT mobile FROM users WHERE id = ?', [userId]);
      const currentMobile = existingMobileRow?.mobile || '';
      const mobile = req.body?.mobile !== undefined ? sanitizeText(req.body.mobile, 40) : currentMobile;
      const requestedRoleRaw = req.body?.role !== undefined ? sanitizeText(req.body.role, 30) : '';
      const hasExplicitRoleChange = Boolean(requestedRoleRaw);
      if (hasExplicitRoleChange && !ALL_ROLES.includes(requestedRoleRaw as RoleName)) {
        res.status(400).json({ error: 'Invalid user role selected.' });
        return;
      }
      const role: RoleName | null = hasExplicitRoleChange
        ? (requestedRoleRaw as RoleName)
        : (current.roles.length > 0 ? current.primaryRole : null);
      const status = req.body?.status === 'active' || req.body?.status === 'inactive' ? req.body.status : current.status;
      let organizationId: number | null =
        req.body?.organizationId !== undefined
          ? req.body.organizationId
            ? Number(req.body.organizationId)
            : null
          : current.organizationId;

      if (!fullName) {
        res.status(400).json({ error: 'Invalid user details.' });
        return;
      }
      const isStudentOnly = (role === 'student') || (!role && current.roles.includes('student'));
      if (!isStudentOnly && email && !isValidEmail(email)) {
        res.status(400).json({ error: 'Invalid email address.' });
        return;
      }
      if (!isStudentOnly && role && !isValidEmail(email)) {
        res.status(400).json({ error: 'Valid email address is required for this role.' });
        return;
      }
      if (email && !isValidEmail(email)) {
        res.status(400).json({ error: 'Invalid email address.' });
        return;
      }
      if (role === 'super_admin') organizationId = null;
      else if (role && !organizationId) {
        res.status(400).json({ error: 'Institution required for non-Super Admin roles.' });
        return;
      }

      if (userId === req.user!.id && (status !== 'active' || role !== 'super_admin')) {
        res.status(400).json({ error: 'Cannot deactivate or demote your own Super Admin account.' });
        return;
      }

      if (email) {
        const dup = await queryOne('SELECT id FROM users WHERE email = ? AND id != ? AND COALESCE(is_deleted, 0) = 0', [email, userId]);
        if (dup) {
          res.status(409).json({ error: 'Email already used by another user.' });
          return;
        }
      }

      const clientIp = getClientIp(req);
      const corrId = globalThis.crypto.randomUUID().slice(0, 12);

      await withTransaction(async (tx) => {
        if (fullName !== current.fullName) {
          await logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: 'User',
            entityId: userId,
            entityLabel: current.fullName,
            fieldName: 'full_name',
            previousValue: current.fullName,
            newValue: fullName,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if ((email || '') !== (current.email || '')) {
          await logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: 'User',
            entityId: userId,
            entityLabel: fullName,
            fieldName: 'email',
            previousValue: current.email || '',
            newValue: email || '',
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if (req.body?.mobile !== undefined && mobile !== currentMobile) {
          await logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: 'User',
            entityId: userId,
            entityLabel: fullName,
            fieldName: 'mobile',
            previousValue: currentMobile,
            newValue: mobile,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if (hasExplicitRoleChange && role && role !== current.primaryRole) {
          await logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: 'User',
            entityId: userId,
            entityLabel: fullName,
            fieldName: 'role',
            previousValue: current.primaryRole,
            newValue: role,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if (status !== current.status) {
          await logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'STATUS_CHANGE',
            module: 'Security',
            entityType: 'User',
            entityId: userId,
            entityLabel: fullName,
            fieldName: 'status',
            previousValue: current.status,
            newValue: status,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }

        await execSql(
          `UPDATE users SET organization_id = ?, full_name = ?, email = ?, mobile = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          [organizationId, fullName, email || null, mobile, status, userId],
          tx
        );
        if (req.body?.mobile !== undefined && (role === 'teacher' || current.roles.includes('teacher'))) {
          await execSql('UPDATE teacher_profiles SET mobile = ? WHERE user_id = ?', [mobile, userId], tx);
        }
        if (hasExplicitRoleChange && role && role !== current.primaryRole) {
          await setUserRole(userId, role, tx);
        }
        if (status === 'inactive') {
          await execSql('DELETE FROM sessions WHERE user_id = ?', [userId], tx);
        }
      });

      res.json({ user: await loadUserById(userId), message: 'User updated successfully.' });
    } catch (err) {
      console.error('Update user failed:', err);
      res.status(500).json({ error: 'Failed to update user.' });
    }
  });

  app.post('/api/super-admin/users/bulk-role', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const rawUserIds: unknown[] = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
      const userIds: number[] = Array.from(
        new Set(
          rawUserIds
            .map((id) => Number(id))
            .filter((id) => Number.isInteger(id) && id > 0)
        )
      );

      if (userIds.length === 0) {
        res.status(400).json({ error: 'Select at least one user to assign or update a role.' });
        return;
      }
      if (userIds.length > 200) {
        res.status(400).json({ error: 'Cannot update more than 200 users in a single batch.' });
        return;
      }

      const role = sanitizeText(req.body?.role, 30) as RoleName;
      if (!ALL_ROLES.includes(role)) {
        res.status(400).json({ error: 'Invalid target role selected.' });
        return;
      }

      const hasExplicitOrgId = req.body?.organizationId !== undefined && req.body?.organizationId !== '' && req.body?.organizationId !== null;
      const requestedOrgId = hasExplicitOrgId ? Number(req.body.organizationId) : null;
      if (hasExplicitOrgId && (!Number.isInteger(requestedOrgId) || requestedOrgId! <= 0)) {
        res.status(400).json({ error: 'Invalid target institution selected.' });
        return;
      }

      if (role !== 'super_admin' && requestedOrgId !== null) {
        const orgExists = await queryOne('SELECT id FROM organizations WHERE id = ?', [requestedOrgId]);
        if (!orgExists) {
          res.status(404).json({ error: 'Selected target institution was not found.' });
          return;
        }
      }

      const nextStatus: 'active' | 'inactive' | null =
        req.body?.status === 'active' || req.body?.status === 'inactive' ? req.body.status : null;
      const reason = sanitizeText(req.body?.reason, 200) || 'Super Admin bulk role control';

      if (userIds.includes(req.user!.id) && (role !== 'super_admin' || nextStatus === 'inactive')) {
        res.status(400).json({ error: 'Cannot deactivate or demote your own Super Admin account.' });
        return;
      }

      const placeholders = userIds.map(() => '?').join(', ');
      const existingRows = await queryAll<{
        id: number;
        full_name: string;
        email: string;
        mobile: string;
        organization_id: number | null;
        status: string;
        prev_roles: string | null;
      }>(
        `SELECT u.id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.mobile, '') as mobile,
                u.organization_id, u.status,
                (SELECT GROUP_CONCAT(r2.name) FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id WHERE ur2.user_id = u.id) as prev_roles
         FROM users u
         WHERE u.id IN (${placeholders}) AND COALESCE(u.is_deleted, 0) = 0`,
        userIds
      );

      if (existingRows.length !== userIds.length) {
        res.status(404).json({ error: 'One or more selected users were not found.' });
        return;
      }

      if (role !== 'super_admin') {
        const missingOrgUser = existingRows.find((u) => !(requestedOrgId ?? u.organization_id));
        if (missingOrgUser) {
          res.status(400).json({
            error: `User "${missingOrgUser.full_name}" has no assigned institution. Select a target institution before assigning an institutional role.`,
          });
          return;
        }
      }

      const clientIp = getClientIp(req);
      const corrId = globalThis.crypto.randomUUID().slice(0, 12);

      await withTransaction(async (tx) => {
        for (const row of existingRows) {
          const targetOrgId = role === 'super_admin' ? null : (requestedOrgId ?? row.organization_id);
          const effectiveStatus = nextStatus ?? row.status;

          await execSql(
            `UPDATE users
             SET organization_id = ?, status = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [targetOrgId, effectiveStatus, row.id],
            tx
          );

          await setUserRole(row.id, role, tx);

          if (role === 'teacher' && targetOrgId) {
            const existingTp = await queryOne('SELECT id FROM teacher_profiles WHERE user_id = ?', [row.id], tx);
            if (!existingTp) {
              await execSql(
                `INSERT INTO teacher_profiles (user_id, organization_id, employee_code, mobile)
                 VALUES (?, ?, ?, ?)`,
                [row.id, targetOrgId, `TCH-${row.id}`, row.mobile || ''],
                tx
              );
            } else {
              await execSql(
                `UPDATE teacher_profiles SET organization_id = ? WHERE user_id = ?`,
                [targetOrgId, row.id],
                tx
              );
            }
          } else if (role === 'student' && targetOrgId) {
            const existingSp = await queryOne('SELECT id FROM student_profiles WHERE user_id = ?', [row.id], tx);
            if (!existingSp) {
              const studentCode = await generateUniqueStudentCode(targetOrgId, tx);
              await execSql(
                `INSERT INTO student_profiles (user_id, organization_id, student_code, guardian_phone)
                 VALUES (?, ?, ?, ?)`,
                [row.id, targetOrgId, studentCode, row.mobile || ''],
                tx
              );
            } else {
              await execSql(
                `UPDATE student_profiles SET organization_id = ? WHERE user_id = ?`,
                [targetOrgId, row.id],
                tx
              );
            }
          }

          if (effectiveStatus === 'inactive') {
            await execSql('DELETE FROM sessions WHERE user_id = ?', [row.id], tx);
          }

          if ((row.prev_roles || '') !== role) {
            await logAuditEvent(
              {
                organizationId: targetOrgId,
                actor: req.user!,
                actionType: 'UPDATE',
                module: 'Users',
                entityType: 'User',
                entityId: row.id,
                entityLabel: `${row.full_name} (${row.email || 'Student Login ID'})`,
                fieldName: 'role',
                previousValue: row.prev_roles || 'none',
                newValue: role,
                reason,
                correlationId: corrId,
                ipAddress: clientIp,
              },
              tx
            );
          }

          if (targetOrgId !== row.organization_id) {
            await logAuditEvent(
              {
                organizationId: targetOrgId,
                actor: req.user!,
                actionType: 'UPDATE',
                module: 'Users',
                entityType: 'User',
                entityId: row.id,
                entityLabel: `${row.full_name} (${row.email || 'Student Login ID'})`,
                fieldName: 'organization_id',
                previousValue: row.organization_id ? String(row.organization_id) : 'platform',
                newValue: targetOrgId ? String(targetOrgId) : 'platform',
                reason,
                correlationId: corrId,
                ipAddress: clientIp,
              },
              tx
            );
          }

          if (effectiveStatus !== row.status) {
            await logAuditEvent(
              {
                organizationId: targetOrgId,
                actor: req.user!,
                actionType: 'STATUS_CHANGE',
                module: 'Security',
                entityType: 'User',
                entityId: row.id,
                entityLabel: `${row.full_name} (${row.email || 'Student Login ID'})`,
                fieldName: 'status',
                previousValue: row.status,
                newValue: effectiveStatus,
                reason,
                correlationId: corrId,
                ipAddress: clientIp,
              },
              tx
            );
          }
        }
      });

      const updatedUsers = await Promise.all(userIds.map((uid) => loadUserById(uid)));
      res.json({
        updatedCount: userIds.length,
        users: updatedUsers.filter(Boolean),
        message: `Updated role to ${role.replace(/_/g, ' ')} for ${userIds.length} user(s).`,
      });
    } catch (err) {
      console.error('Bulk role update failed:', err);
      res.status(500).json({ error: 'Failed to update user roles.' });
    }
  });

  app.post('/api/super-admin/users/:id/reset-password', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const userId = Number(req.params.id);
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (!Number.isInteger(userId) || userId <= 0 || newPassword.length < 8) {
        res.status(400).json({ error: 'Valid user ID and 8+ character password are required.' });
        return;
      }
      const target = await loadUserById(userId);
      const envAdmin = getEnvSuperAdminConfig();
      if (envAdmin && target && target.email === envAdmin.email) {
        res.status(400).json({
          error:
            'This Super Admin password is managed by the SUPER_ADMIN_PASSWORD environment secret. Update SUPER_ADMIN_PASSWORD in Settings -> Secrets.',
        });
        return;
      }
      await execSql("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", [
        await hashPassword(newPassword),
        userId,
      ]);
      if (target && target.roles.includes('student')) {
        await execSql(
          'UPDATE student_profiles SET encrypted_login_password = ?, password_changed_by_student = 0 WHERE user_id = ?',
          [await encryptSecret(newPassword), userId]
        );
      }
      await execSql('DELETE FROM sessions WHERE user_id = ? AND user_id != ?', [userId, req.user!.id]);
      if (target) {
        await logAuditEvent({
          organizationId: target.organizationId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Security',
          entityType: 'User',
          entityId: userId,
          entityLabel: target.fullName,
          fieldName: 'password_reset',
          previousValue: '***',
          newValue: 'reset_by_super_admin',
          ipAddress: getClientIp(req),
        });
      }
      res.json({ message: 'User password reset.' });
    } catch (err) {
      console.error('Reset password failed:', err);
      res.status(500).json({ error: 'Failed to reset user password.' });
    }
  });

  async function validatePlatformUserMutationProtection(
    userIds: number[],
    actorUserId: number,
    options: { action: 'delete' | 'remove_roles'; roleName?: RoleName }
  ): Promise<string | null> {
    if (options.action === 'delete' && userIds.includes(actorUserId)) {
      return 'Cannot delete your own active account.';
    }
    if (options.action === 'remove_roles' && userIds.includes(actorUserId) && (!options.roleName || options.roleName === 'super_admin')) {
      return 'Cannot remove Super Admin role from your own active account.';
    }

    const placeholders = userIds.map(() => '?').join(',');
    const envAdmin = getEnvSuperAdminConfig();
    if (envAdmin) {
      const envMatch = await queryOne<{ id: number }>(
        `SELECT id FROM users WHERE id IN (${placeholders}) AND LOWER(email) = LOWER(?) AND COALESCE(is_deleted, 0) = 0`,
        [...userIds, envAdmin.email]
      );
      if (envMatch && (options.action === 'delete' || !options.roleName || options.roleName === 'super_admin')) {
        return 'Cannot delete or demote the environment-configured Super Admin account.';
      }
    }

    if (options.action === 'delete' || !options.roleName || options.roleName === 'super_admin') {
      const remSuperAdmins = await queryOne<{ cnt: number }>(
        `SELECT COUNT(DISTINCT u.id) as cnt
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE r.name = 'super_admin'
           AND u.status = 'active'
           AND COALESCE(u.is_deleted, 0) = 0
           AND u.id NOT IN (${placeholders})`,
        userIds
      );
      if (Number(remSuperAdmins?.cnt ?? 0) === 0) {
        return 'Platform must retain at least one active Super Admin account.';
      }
    }

    if (options.action === 'delete' || !options.roleName || options.roleName === 'org_owner') {
      const affectedOwners = await queryAll<{ id: number; organization_id: number | null; full_name: string }>(
        `SELECT u.id, u.organization_id, u.full_name
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.id IN (${placeholders}) AND r.name = 'org_owner' AND u.organization_id IS NOT NULL`,
        userIds
      );
      const checkedOrgIds = new Set<number>();
      for (const owner of affectedOwners) {
        const orgId = Number(owner.organization_id);
        if (checkedOrgIds.has(orgId)) continue;
        checkedOrgIds.add(orgId);
        const remOwners = await queryOne<{ cnt: number }>(
          `SELECT COUNT(DISTINCT u.id) as cnt
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.organization_id = ?
             AND r.name = 'org_owner'
             AND u.status = 'active'
             AND COALESCE(u.is_deleted, 0) = 0
             AND u.id NOT IN (${placeholders})`,
          [orgId, ...userIds]
        );
        if (Number(remOwners?.cnt ?? 0) === 0) {
          return 'Cannot delete or remove the last active Institution Owner (org_owner) of an institution.';
        }
      }
    }

    return null;
  }

  async function deletePlatformUsersSafely(
    userIds: number[],
    actor: NonNullable<AuthRequest['user']>,
    reason: string,
    ipAddress: string
  ): Promise<{ softDeletedCount: number; hardDeletedCount: number }> {
    let softDeletedCount = 0;
    let hardDeletedCount = 0;
    const corrId = globalThis.crypto.randomUUID().slice(0, 12);

    await withTransaction(async (tx) => {
      for (const uid of userIds) {
        const userRow = await queryOne<{
          id: number;
          full_name: string;
          email: string | null;
          login_user_id: string | null;
          organization_id: number | null;
          is_deleted: number;
        }>(
          'SELECT id, full_name, email, login_user_id, organization_id, COALESCE(is_deleted, 0) as is_deleted FROM users WHERE id = ?',
          [uid],
          tx
        );
        if (!userRow || Number(userRow.is_deleted) === 1) continue;

        const roleRows = await queryAll<{ name: RoleName }>(
          'SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?',
          [uid],
          tx
        );
        const prevRoles = roleRows.map((r) => r.name).join(', ') || 'unassigned';

        // Check linked academic, student, financial, or promotional records before deciding hard vs non-destructive soft delete
        const linkedChecks = await Promise.all([
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_profiles WHERE user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_enrollments WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM marks WHERE student_user_id = ? OR entered_by_user_id = ?', [uid, uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM online_exam_attempts WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM results WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM result_revisions WHERE student_user_id = ? OR revised_by_user_id = ?', [uid, uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM promotion_records WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM promotion_batches WHERE processed_by_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM assignments WHERE teacher_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM assignment_submissions WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_fee_dues WHERE student_user_id = ?', [uid], tx),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM payment_transactions WHERE student_user_id = ? OR collected_by_user_id = ?', [uid, uid], tx),
        ]);
        const hasLinkedRecords = linkedChecks.some((r) => Number(r?.c ?? 0) > 0);

        await execSql('DELETE FROM sessions WHERE user_id = ?', [uid], tx);
        await execSql('DELETE FROM user_roles WHERE user_id = ?', [uid], tx);
        await execSql('DELETE FROM ui_customization_permissions WHERE user_id = ?', [uid], tx);

        if (hasLinkedRecords) {
          await execSql(
            `UPDATE users
             SET is_deleted = 1,
                 deleted_at = datetime('now'),
                 status = 'inactive',
                 email = NULL,
                 login_user_id = NULL,
                 pending_email = NULL,
                 email_verify_code = NULL,
                 password_hash = '!DELETED!',
                 updated_at = datetime('now')
             WHERE id = ?`,
            [uid],
            tx
          );
          softDeletedCount++;
        } else {
          await execSql('DELETE FROM users WHERE id = ?', [uid], tx);
          hardDeletedCount++;
        }

        await logAuditEvent(
          {
            organizationId: userRow.organization_id,
            actor,
            actionType: 'DELETE',
            module: 'Users',
            entityType: 'User',
            entityId: uid,
            entityLabel: `${userRow.full_name} (${userRow.email || userRow.login_user_id || `ID:${uid}`})`,
            fieldName: 'account',
            previousValue: prevRoles,
            newValue: hasLinkedRecords ? 'soft_deleted_preserved' : 'hard_deleted',
            reason,
            correlationId: corrId,
            ipAddress,
          },
          tx
        );
      }
    });

    return { softDeletedCount, hardDeletedCount };
  }

  app.delete('/api/super-admin/users/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const userId = Number(req.params.id);
      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const target = await loadUserById(userId);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      const protectionError = await validatePlatformUserMutationProtection([userId], req.user!.id, { action: 'delete' });
      if (protectionError) {
        res.status(400).json({ error: protectionError });
        return;
      }

      const reason = sanitizeText(req.body?.reason, 200) || 'Super Admin deleted user';
      const outcome = await deletePlatformUsersSafely([userId], req.user!, reason, getClientIp(req));
      res.json({
        ...outcome,
        message: outcome.softDeletedCount > 0
          ? 'User account removed while preserving linked academic history.'
          : 'User deleted permanently.',
      });
    } catch (err) {
      console.error('Delete user failed:', err);
      res.status(500).json({ error: 'Failed to delete user.' });
    }
  });

  app.post('/api/super-admin/users/bulk-delete', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const rawUserIds: unknown[] = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
      const userIds: number[] = Array.from(
        new Set(rawUserIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
      );

      if (userIds.length === 0) {
        res.status(400).json({ error: 'Select at least one user to delete.' });
        return;
      }
      if (userIds.length > 200) {
        res.status(400).json({ error: 'Cannot delete more than 200 users in a single batch.' });
        return;
      }

      const protectionError = await validatePlatformUserMutationProtection(userIds, req.user!.id, { action: 'delete' });
      if (protectionError) {
        res.status(400).json({ error: protectionError });
        return;
      }

      const reason = sanitizeText(req.body?.reason, 200) || 'Super Admin bulk delete';
      const outcome = await deletePlatformUsersSafely(userIds, req.user!, reason, getClientIp(req));
      const deletedCount = outcome.softDeletedCount + outcome.hardDeletedCount;
      res.json({
        deletedCount,
        ...outcome,
        message: `Removed ${deletedCount} user account(s) cleanly.`,
      });
    } catch (err) {
      console.error('Bulk delete users failed:', err);
      res.status(500).json({ error: 'Failed to bulk delete users.' });
    }
  });

  app.post('/api/super-admin/users/remove-roles', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const rawUserIds: unknown[] = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
      const userIds: number[] = Array.from(
        new Set(rawUserIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
      );
      if (userIds.length === 0) {
        res.status(400).json({ error: 'Select at least one user to remove roles.' });
        return;
      }
      if (userIds.length > 200) {
        res.status(400).json({ error: 'Cannot modify more than 200 users in a single batch.' });
        return;
      }

      const rawRoleName = sanitizeText(req.body?.roleName, 30);
      const specificRole = rawRoleName && rawRoleName !== 'all' ? (rawRoleName as RoleName) : undefined;
      if (specificRole && !ALL_ROLES.includes(specificRole)) {
        res.status(400).json({ error: 'Invalid role specified.' });
        return;
      }

      const protectionError = await validatePlatformUserMutationProtection(userIds, req.user!.id, {
        action: 'remove_roles',
        roleName: specificRole,
      });
      if (protectionError) {
        res.status(400).json({ error: protectionError });
        return;
      }

      const reason = sanitizeText(req.body?.reason, 200) || 'Super Admin role removal';
      const clientIp = getClientIp(req);
      const corrId = globalThis.crypto.randomUUID().slice(0, 12);
      let updatedCount = 0;

      await withTransaction(async (tx) => {
        for (const uid of userIds) {
          const userRow = await queryOne<{ id: number; full_name: string; email: string | null; organization_id: number | null }>(
            'SELECT id, full_name, email, organization_id FROM users WHERE id = ? AND COALESCE(is_deleted, 0) = 0',
            [uid],
            tx
          );
          if (!userRow) continue;

          const beforeRows = await queryAll<{ name: RoleName }>(
            'SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?',
            [uid],
            tx
          );
          const beforeRoles = beforeRows.map((r) => r.name);
          const removed = await removeUserRoles(uid, specificRole ? [specificRole] : undefined, tx);
          if (removed > 0) {
            updatedCount++;
            const afterRows = await queryAll<{ name: RoleName }>(
              'SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?',
              [uid],
              tx
            );
            const afterRoles = afterRows.map((r) => r.name);
            if (afterRoles.length === 0) {
              await execSql('DELETE FROM sessions WHERE user_id = ?', [uid], tx);
            }
            await logAuditEvent(
              {
                organizationId: userRow.organization_id,
                actor: req.user!,
                actionType: 'UPDATE',
                module: 'Users',
                entityType: 'User',
                entityId: uid,
                entityLabel: `${userRow.full_name} (${userRow.email || `ID:${uid}`})`,
                fieldName: 'roles',
                previousValue: beforeRoles.join(', ') || 'none',
                newValue: afterRoles.join(', ') || 'unassigned',
                reason,
                correlationId: corrId,
                ipAddress: clientIp,
              },
              tx
            );
          }
        }
      });

      const updatedUsers = await Promise.all(userIds.map((uid) => loadUserById(uid)));
      res.json({
        updatedCount,
        users: updatedUsers.filter(Boolean),
        message: specificRole
          ? `Removed ${specificRole.replace(/_/g, ' ')} role from ${updatedCount} user(s).`
          : `Removed assigned roles from ${updatedCount} user(s).`,
      });
    } catch (err) {
      console.error('Remove roles failed:', err);
      res.status(500).json({ error: 'Failed to remove user role(s).' });
    }
  });

  // =========================================================================
  // INSTITUTION-SPECIFIC ADMIN EMAIL & BULK ORG_ADMIN ROLE ASSIGNMENT
  // =========================================================================

  async function buildInstitutionAdminEmailRows(filters?: { search?: string; status?: string }) {
    const search = (filters?.search || '').toLowerCase();
    const statusFilter = (filters?.status || '').toLowerCase();

    const orgs = await queryAll<{
      id: number;
      name: string;
      code: string;
      numeric_code: string | null;
      status: string;
      designated_admin_email: string | null;
      designated_admin_updated_at: string | null;
    }>(
      `SELECT id, name, code, numeric_code, status, designated_admin_email, designated_admin_updated_at
       FROM organizations
       ORDER BY id DESC`
    );

    const orgEmails = orgs
      .map((o) => String(o.designated_admin_email || '').trim().toLowerCase())
      .filter(Boolean);

    const userMap = new Map<
      string,
      {
        id: number;
        organization_id: number;
        full_name: string;
        email: string;
        status: string;
        roles: RoleName[];
        role_displays: string[];
      }
    >();

    if (orgEmails.length > 0) {
      const matchedUsers = await queryAll<{
        id: number;
        organization_id: number;
        full_name: string;
        email: string;
        status: string;
      }>(
        `SELECT id, organization_id, full_name, LOWER(email) as email, status
         FROM users
         WHERE organization_id IS NOT NULL
           AND email IS NOT NULL
           AND COALESCE(is_deleted, 0) = 0`,
        []
      );

      const userIds = matchedUsers.map((u) => Number(u.id));
      const rolesMap = new Map<number, { roles: RoleName[]; displays: string[] }>();
      if (userIds.length > 0) {
        const pl = userIds.map(() => '?').join(',');
        const roleRows = await queryAll<{ user_id: number; name: RoleName; display_name: string }>(
          `SELECT ur.user_id, r.name, r.display_name
           FROM user_roles ur
           JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id IN (${pl})`,
          userIds
        );
        for (const rr of roleRows) {
          const uid = Number(rr.user_id);
          if (!rolesMap.has(uid)) rolesMap.set(uid, { roles: [], displays: [] });
          rolesMap.get(uid)!.roles.push(rr.name);
          rolesMap.get(uid)!.displays.push(rr.display_name);
        }
      }

      for (const u of matchedUsers) {
        const r = rolesMap.get(Number(u.id)) || { roles: [], displays: [] };
        userMap.set(`${u.organization_id}:${u.email.toLowerCase()}`, {
          id: Number(u.id),
          organization_id: Number(u.organization_id),
          full_name: u.full_name,
          email: u.email,
          status: u.status,
          roles: r.roles,
          role_displays: r.displays,
        });
      }
    }

    const items = orgs.map((o) => {
      const email = String(o.designated_admin_email || '').trim().toLowerCase();
      const matched = email ? userMap.get(`${o.id}:${email}`) || null : null;
      let assignmentStatus: 'not_configured' | 'user_not_found' | 'already_assigned' | 'ready_to_assign' = 'not_configured';
      if (email) {
        if (!matched) assignmentStatus = 'user_not_found';
        else if (matched.roles.includes('org_admin')) assignmentStatus = 'already_assigned';
        else assignmentStatus = 'ready_to_assign';
      }

      return {
        organization_id: Number(o.id),
        organization_name: o.name,
        organization_code: o.code,
        numeric_code: o.numeric_code || '',
        organization_status: o.status,
        designated_admin_email: email,
        designated_admin_updated_at: o.designated_admin_updated_at || null,
        matched_user_id: matched ? matched.id : null,
        matched_user_name: matched ? matched.full_name : null,
        matched_user_status: matched ? matched.status : null,
        current_roles: matched ? matched.roles : [],
        current_role_displays: matched ? matched.role_displays : [],
        target_role: 'org_admin' as RoleName,
        assignment_status: assignmentStatus,
      };
    });

    return items.filter((item) => {
      if (statusFilter && statusFilter !== 'all' && item.assignment_status !== statusFilter) return false;
      if (search) {
        const hay = `${item.organization_name} ${item.organization_code} ${item.numeric_code} ${item.designated_admin_email} ${item.matched_user_name || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  app.get('/api/super-admin/institution-admin-emails', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const search = sanitizeText(req.query.search, 120);
      const status = sanitizeText(req.query.status, 30);
      const items = await buildInstitutionAdminEmailRows({ search, status });
      res.json({ items });
    } catch (err) {
      console.error('List institution admin emails failed:', err);
      res.status(500).json({ error: 'Failed to load institution admin emails.' });
    }
  });

  app.put('/api/super-admin/institution-admin-emails/:orgId', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.orgId);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        res.status(400).json({ error: 'Invalid institution ID.' });
        return;
      }
      const org = await queryOne<{ id: number; name: string; designated_admin_email: string | null }>(
        'SELECT id, name, designated_admin_email FROM organizations WHERE id = ?',
        [orgId]
      );
      if (!org) {
        res.status(404).json({ error: 'Institution not found.' });
        return;
      }

      const rawEmail = sanitizeText(req.body?.email, 160).toLowerCase();
      if (rawEmail && !isValidEmail(rawEmail)) {
        res.status(400).json({ error: 'Please enter a valid admin email address.' });
        return;
      }

      if (rawEmail) {
        const dup = await queryOne<{ id: number; name: string }>(
          'SELECT id, name FROM organizations WHERE LOWER(designated_admin_email) = LOWER(?) AND id != ?',
          [rawEmail, orgId]
        );
        if (dup) {
          res.status(409).json({
            error: `Email "${rawEmail}" is already configured for institution "${dup.name}". Duplicate admin emails across multiple institutions are not allowed.`,
          });
          return;
        }
      }

      await execSql(
        `UPDATE organizations
         SET designated_admin_email = ?,
             designated_admin_updated_at = CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE NULL END,
             updated_at = datetime('now')
         WHERE id = ?`,
        [rawEmail || null, rawEmail || null, orgId]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Users',
        entityType: 'Organization',
        entityId: orgId,
        entityLabel: org.name,
        fieldName: 'designated_admin_email',
        previousValue: org.designated_admin_email || '',
        newValue: rawEmail || '',
        reason: 'Configured institution designated admin email',
        ipAddress: getClientIp(req),
      });

      const items = await buildInstitutionAdminEmailRows();
      const updated = items.find((i) => i.organization_id === orgId) || null;
      res.json({
        item: updated,
        message: rawEmail ? `Saved designated admin email for ${org.name}.` : `Cleared designated admin email for ${org.name}.`,
      });
    } catch (err) {
      console.error('Save designated admin email failed:', err);
      res.status(500).json({ error: 'Failed to save institution admin email.' });
    }
  });

  app.post('/api/super-admin/institution-admin-emails/bulk-assign', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const rawOrgIds: unknown[] = Array.isArray(req.body?.organizationIds) ? req.body.organizationIds : [];
      const organizationIds: number[] = Array.from(
        new Set(rawOrgIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
      );

      if (organizationIds.length === 0) {
        res.status(400).json({ error: 'Select at least one institution to assign the Institution Admin role.' });
        return;
      }
      if (organizationIds.length > 200) {
        res.status(400).json({ error: 'Cannot process more than 200 institutions in a single batch.' });
        return;
      }

      const reason = sanitizeText(req.body?.reason, 200) || 'Super Admin institution admin role assignment';
      const clientIp = getClientIp(req);
      const corrId = globalThis.crypto.randomUUID().slice(0, 12);

      let assigned = 0;
      let skippedAlreadyAssigned = 0;
      let userNotFound = 0;
      let notConfigured = 0;
      const results: Array<{
        organizationId: number;
        organizationName: string;
        email: string;
        outcome: 'assigned' | 'already_assigned' | 'user_not_found' | 'not_configured';
        userName?: string;
      }> = [];

      await withTransaction(async (tx) => {
        for (const orgId of organizationIds) {
          const org = await queryOne<{ id: number; name: string; designated_admin_email: string | null }>(
            'SELECT id, name, designated_admin_email FROM organizations WHERE id = ?',
            [orgId],
            tx
          );
          if (!org) continue;

          const designatedEmail = String(org.designated_admin_email || '').trim().toLowerCase();
          if (!designatedEmail) {
            notConfigured++;
            results.push({ organizationId: orgId, organizationName: org.name, email: '', outcome: 'not_configured' });
            continue;
          }

          // Strict institution isolation: only match user belonging to THIS organization_id
          const targetUser = await queryOne<{ id: number; full_name: string; email: string }>(
            `SELECT id, full_name, email
             FROM users
             WHERE organization_id = ? AND LOWER(email) = LOWER(?) AND COALESCE(is_deleted, 0) = 0`,
            [orgId, designatedEmail],
            tx
          );

          if (!targetUser) {
            userNotFound++;
            results.push({
              organizationId: orgId,
              organizationName: org.name,
              email: designatedEmail,
              outcome: 'user_not_found',
            });
            continue;
          }

          // Additive org_admin role assignment ONLY — never assigns super_admin and never removes existing roles
          const added = await addUserRole(Number(targetUser.id), 'org_admin', tx);
          if (!added) {
            skippedAlreadyAssigned++;
            results.push({
              organizationId: orgId,
              organizationName: org.name,
              email: designatedEmail,
              outcome: 'already_assigned',
              userName: targetUser.full_name,
            });
            continue;
          }

          assigned++;
          results.push({
            organizationId: orgId,
            organizationName: org.name,
            email: designatedEmail,
            outcome: 'assigned',
            userName: targetUser.full_name,
          });

          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Users',
              entityType: 'User',
              entityId: Number(targetUser.id),
              entityLabel: `${targetUser.full_name} (${designatedEmail})`,
              fieldName: 'role_assignment',
              previousValue: 'existing_roles_preserved',
              newValue: 'org_admin',
              reason,
              correlationId: corrId,
              ipAddress: clientIp,
            },
            tx
          );
        }
      });

      const items = await buildInstitutionAdminEmailRows();
      res.json({
        items,
        results,
        summary: { assigned, skippedAlreadyAssigned, userNotFound, notConfigured },
        message: `Assigned Institution Admin role to ${assigned} user(s).${userNotFound > 0 ? ` ${userNotFound} not found in their institution.` : ''}${skippedAlreadyAssigned > 0 ? ` ${skippedAlreadyAssigned} already assigned.` : ''}`,
      });
    } catch (err) {
      console.error('Bulk assign institution admin role failed:', err);
      res.status(500).json({ error: 'Failed to assign institution admin roles.' });
    }
  });

  app.get('/api/super-admin/plans', requireAuth, requireRole(['super_admin']), async (_req: AuthRequest, res: Response) => {
    try {
      const plans = await queryAll(
        `SELECT p.*,
           (SELECT COUNT(*) FROM subscriptions s WHERE s.plan_id = p.id AND s.is_current = 1) as active_org_count
         FROM subscription_plans p
         ORDER BY p.monthly_price ASC`
      );
      res.json({ plans });
    } catch (err) {
      console.error('List plans failed:', err);
      res.status(500).json({ error: 'Failed to load subscription plans.' });
    }
  });

  app.post('/api/super-admin/plans', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const name = sanitizeText(req.body?.name, 80);
      const description = sanitizeText(req.body?.description, 240);
      const monthlyPrice = Number(req.body?.monthlyPrice ?? 0);
      const yearlyPrice = Number(req.body?.yearlyPrice ?? monthlyPrice * 10);
      const maxUsers = Number(req.body?.maxUsers ?? 100);
      const maxStudents = Number(req.body?.maxStudents ?? Math.max(50, maxUsers - 20));
      const maxTeachers = Number(req.body?.maxTeachers ?? 25);
      const durationDays = Number(req.body?.durationDays ?? 30);
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';

      if (!name || monthlyPrice < 0 || maxUsers < 1 || durationDays < 1) {
        res.status(400).json({ error: 'Valid plan name, price, limits, and duration are required.' });
        return;
      }

      const dup = await queryOne('SELECT id FROM subscription_plans WHERE LOWER(name) = LOWER(?)', [name]);
      if (dup) {
        res.status(409).json({ error: 'A plan with this name already exists.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO subscription_plans (name, description, monthly_price, yearly_price, max_users, max_students, max_teachers, duration_days, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [name, description, monthlyPrice, yearlyPrice, maxUsers, maxStudents, maxTeachers, durationDays, status]
      );

      res.status(201).json({ plan: await queryOne('SELECT * FROM subscription_plans WHERE id = ?', [info.lastInsertRowid]), message: 'Subscription plan created.' });
    } catch (err) {
      console.error('Create plan failed:', err);
      res.status(500).json({ error: 'Failed to create subscription plan.' });
    }
  });

  app.patch('/api/super-admin/plans/:id', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const planId = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM subscription_plans WHERE id = ?', [planId]);
      if (!existing) {
        res.status(404).json({ error: 'Plan not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 80) : String(existing.name);
      const description = req.body?.description !== undefined ? sanitizeText(req.body.description, 240) : String(existing.description);
      const monthlyPrice = req.body?.monthlyPrice !== undefined ? Number(req.body.monthlyPrice) : Number(existing.monthly_price);
      const yearlyPrice = req.body?.yearlyPrice !== undefined ? Number(req.body.yearlyPrice) : Number(existing.yearly_price ?? 0);
      const maxUsers = req.body?.maxUsers !== undefined ? Number(req.body.maxUsers) : Number(existing.max_users);
      const maxStudents = req.body?.maxStudents !== undefined ? Number(req.body.maxStudents) : Number(existing.max_students ?? 300);
      const maxTeachers = req.body?.maxTeachers !== undefined ? Number(req.body.maxTeachers) : Number(existing.max_teachers ?? 40);
      const durationDays = req.body?.durationDays !== undefined ? Number(req.body.durationDays) : Number(existing.duration_days);
      const status = req.body?.status === 'active' || req.body?.status === 'inactive' ? req.body.status : String(existing.status);

      await execSql(
        `UPDATE subscription_plans
         SET name = ?, description = ?, monthly_price = ?, yearly_price = ?, max_users = ?, max_students = ?, max_teachers = ?, duration_days = ?, status = ?
         WHERE id = ?`,
        [name, description, monthlyPrice, yearlyPrice, maxUsers, maxStudents, maxTeachers, durationDays, status, planId]
      );

      res.json({ plan: await queryOne('SELECT * FROM subscription_plans WHERE id = ?', [planId]), message: 'Subscription plan updated.' });
    } catch (err) {
      console.error('Update plan failed:', err);
      res.status(500).json({ error: 'Failed to update subscription plan.' });
    }
  });

  app.get('/api/super-admin/subscriptions', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const dateField = req.query.dateField === 'start_date' ? 's.start_date' : 's.expiry_date';
      const specificDate = sanitizeText(req.query.specificDate, 20);
      const dateFrom = sanitizeText(req.query.dateFrom, 20);
      const dateTo = sanitizeText(req.query.dateTo, 20);
      const statusFilter = sanitizeText(req.query.status, 30).toLowerCase();
      const search = sanitizeText(req.query.search, 120).toLowerCase();

      let whereClause = 'WHERE 1=1';
      const params: Array<string | number> = [];

      if (search) {
        whereClause += ' AND (LOWER(o.name) LIKE ? OR LOWER(o.code) LIKE ? OR LOWER(COALESCE(p.name, \'\')) LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like);
      }
      if (isValidIsoDate(specificDate)) {
        whereClause += ` AND ${dateField} = ?`;
        params.push(specificDate);
      } else {
        if (isValidIsoDate(dateFrom)) {
          whereClause += ` AND ${dateField} >= ?`;
          params.push(dateFrom);
        }
        if (isValidIsoDate(dateTo)) {
          whereClause += ` AND ${dateField} <= ?`;
          params.push(dateTo);
        }
      }

      const rawRows = await queryAll<{
        organization_id: number;
        organization_name: string;
        organization_code: string;
        organization_status: string;
        user_count: number;
        subscription_id: number | null;
        plan_id: number | null;
        subscription_status: string | null;
        start_date: string | null;
        expiry_date: string | null;
        updated_at: string | null;
        plan_name: string | null;
        monthly_price: number | null;
        max_users: number | null;
        duration_days: number | null;
      }>(
        `SELECT
           o.id as organization_id,
           o.name as organization_name,
           o.code as organization_code,
           o.status as organization_status,
           (SELECT COUNT(*) FROM users u WHERE u.organization_id = o.id AND COALESCE(u.is_deleted, 0) = 0) as user_count,
           s.id as subscription_id,
           s.plan_id,
           s.status as subscription_status,
           s.start_date,
           s.expiry_date,
           s.updated_at,
           p.name as plan_name,
           p.monthly_price,
           p.max_users,
           p.duration_days
         FROM organizations o
         LEFT JOIN subscriptions s ON s.organization_id = o.id AND s.is_current = 1
         LEFT JOIN subscription_plans p ON p.id = s.plan_id
         ${whereClause}
         ORDER BY o.id DESC`,
        params
      );

      const todayMs = new Date(`${getTodayIsoDate()}T00:00:00Z`).getTime();
      const enriched = rawRows
        .map((row) => {
          const rawStatus = String(row.subscription_status || 'inactive').toLowerCase();
          let daysRemaining: number | null = null;
          if (row.expiry_date && isValidIsoDate(row.expiry_date)) {
            const expMs = new Date(`${row.expiry_date}T00:00:00Z`).getTime();
            daysRemaining = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
          }
          let computedStatus: 'active' | 'expiring_soon' | 'expired' | 'suspended' = 'active';
          if (row.organization_status !== 'active' || rawStatus === 'inactive' || rawStatus === 'cancelled') {
            computedStatus = 'suspended';
          } else if (rawStatus === 'expired' || (daysRemaining !== null && daysRemaining < 0)) {
            computedStatus = 'expired';
          } else if (daysRemaining !== null && daysRemaining <= 7) {
            computedStatus = 'expiring_soon';
          }
          return {
            ...row,
            computed_status: computedStatus,
            days_remaining: daysRemaining,
          };
        })
        .filter((row) => {
          if (!statusFilter || statusFilter === 'all') return true;
          if (statusFilter === 'active') return row.computed_status === 'active' || row.computed_status === 'expiring_soon';
          return row.computed_status === statusFilter || String(row.subscription_status || '').toLowerCase() === statusFilter;
        });

      res.json({ subscriptions: enriched });
    } catch (err) {
      console.error('List subscriptions failed:', err);
      res.status(500).json({ error: 'Failed to load subscriptions.' });
    }
  });

  app.put('/api/super-admin/organizations/:id/subscription', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = Number(req.params.id);
      const planId = Number(req.body?.planId);
      const status = sanitizeText(req.body?.status, 20);
      const startDate = sanitizeText(req.body?.startDate, 20) || getTodayIsoDate();
      let expiryDate = sanitizeText(req.body?.expiryDate, 20);

      const org = await queryOne<{ id: number; name: string }>('SELECT id, name FROM organizations WHERE id = ?', [orgId]);
      const plan = await queryOne<{ id: number; name: string; duration_days: number }>('SELECT id, name, duration_days FROM subscription_plans WHERE id = ?', [planId]);
      if (!org || !plan || !['active', 'trial', 'expired', 'inactive', 'cancelled'].includes(status)) {
        res.status(400).json({ error: 'Valid institution, plan, and status are required.' });
        return;
      }

      if (!expiryDate) expiryDate = addDaysToIsoDate(Number(plan.duration_days));
      const prevSub = await getCurrentSubscriptionForOrg(orgId);

      await withTransaction(async (tx) => {
        await execSql('UPDATE subscriptions SET is_current = 0 WHERE organization_id = ?', [orgId], tx);
        await execSql(
          `INSERT INTO subscriptions (organization_id, plan_id, status, start_date, expiry_date, is_current)
           VALUES (?, ?, ?, ?, ?, 1)`,
          [orgId, plan.id, status, startDate, expiryDate],
          tx
        );
        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Subscription',
          entityType: 'Subscription',
          entityId: orgId,
          entityLabel: org.name,
          fieldName: 'plan_and_expiry',
          previousValue: prevSub ? `${String(prevSub.plan_name || '')} (${String(prevSub.status || '')} exp ${String(prevSub.expiry_date || '')})` : 'none',
          newValue: `${plan.name} (${status} exp ${expiryDate})`,
          reason: 'Super Admin updated institution subscription',
          ipAddress: getClientIp(req),
        }, tx);
      });

      res.json({ subscription: await getCurrentSubscriptionForOrg(orgId), message: 'Institution subscription updated.' });
    } catch (err) {
      console.error('Update subscription failed:', err);
      res.status(500).json({ error: 'Failed to update subscription.' });
    }
  });

  app.get('/api/super-admin/activity-logs', requireAuth, requireRole(['super_admin']), async (_req: AuthRequest, res: Response) => {
    try {
      const logs = await queryAll(
        `SELECT * FROM activity_logs
         WHERE module = 'Platform' OR organization_id IS NULL
         ORDER BY id DESC LIMIT 100`
      );
      res.json({ logs });
    } catch (err) {
      console.error('Platform logs failed:', err);
      res.status(500).json({ error: 'Failed to load platform activity logs.' });
    }
  });

  app.get('/api/super-admin/audit-logs', requireAuth, requireRole(['super_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const search = sanitizeText(req.query.search, 120).toLowerCase();
      const moduleFilter = sanitizeText(req.query.module, 40);
      const actionFilter = sanitizeText(req.query.actionType, 30);
      const specificDate = sanitizeText(req.query.specificDate, 20);
      const dateFrom = sanitizeText(req.query.dateFrom, 20);
      const dateTo = sanitizeText(req.query.dateTo, 20);
      const orgId = req.query.organizationId ? Number(req.query.organizationId) : null;

      let whereClause = 'WHERE 1=1';
      const params: Array<string | number> = [];

      if (orgId && Number.isInteger(orgId)) {
        whereClause += ' AND al.organization_id = ?';
        params.push(orgId);
      }
      if (search) {
        whereClause +=
          ' AND (LOWER(al.entity_id) LIKE ? OR LOWER(al.entity_label) LIKE ? OR LOWER(al.actor_name) LIKE ? OR LOWER(al.field_name) LIKE ? OR LOWER(COALESCE(al.ip_address, \'\')) LIKE ? OR LOWER(COALESCE(o.name, \'\')) LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like, like, like, like);
      }
      if (moduleFilter && moduleFilter !== 'all') {
        whereClause += ' AND al.module = ?';
        params.push(moduleFilter);
      }
      if (actionFilter && actionFilter !== 'all') {
        whereClause += ' AND al.action_type = ?';
        params.push(actionFilter);
      }
      if (isValidIsoDate(specificDate)) {
        whereClause += ' AND date(al.created_at) = ?';
        params.push(specificDate);
      } else {
        if (isValidIsoDate(dateFrom)) {
          whereClause += ' AND date(al.created_at) >= ?';
          params.push(dateFrom);
        }
        if (isValidIsoDate(dateTo)) {
          whereClause += ' AND date(al.created_at) <= ?';
          params.push(dateTo);
        }
      }

      const auditLogs = await queryAll(
        `SELECT al.*, o.name as organization_name, o.code as organization_code
         FROM audit_logs al
         LEFT JOIN organizations o ON o.id = al.organization_id
         ${whereClause}
         ORDER BY al.id DESC LIMIT 400`,
        params
      );

      res.json({ auditLogs });
    } catch (err) {
      console.error('Platform audit logs failed:', err);
      res.status(500).json({ error: 'Failed to load platform audit logs.' });
    }
  });

  // =========================================================================
  // INSTITUTION OVERVIEW (OWNER, ADMIN, ACADEMIC ADMIN, ACCOUNTANT)
  // =========================================================================

  app.get(
    '/api/org/overview',
    requireAuth,
    requireRole([...ORG_ADMIN_ROLES, 'academic_admin', 'accountant']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const [
          organization,
          subscription,
          activeSession,
          totalUsersRow,
          totalTeachersRow,
          totalStudentsRow,
          totalGuardiansRow,
          totalClassesRow,
          pendingExamsRow,
          pendingDuesRow,
          recentRawUsers,
        ] = await Promise.all([
          queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]),
          getCurrentSubscriptionForOrg(orgId),
          queryOne("SELECT * FROM academic_sessions WHERE organization_id = ? AND status = 'active' LIMIT 1", [orgId]),
          queryOne<{ count: number }>(
            'SELECT COUNT(*) as count FROM users WHERE organization_id = ? AND COALESCE(is_deleted, 0) = 0',
            [orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(DISTINCT u.id) as count FROM users u
             WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
               AND (
                 EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'teacher')
                 OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'teacher'
               )`,
            [orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(DISTINCT u.id) as count FROM users u
             LEFT JOIN student_profiles sp ON sp.user_id = u.id
             WHERE COALESCE(u.organization_id, sp.organization_id) = ? AND COALESCE(u.is_deleted, 0) = 0
               AND (
                 EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'student')
                 OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'student'
                 OR (
                   sp.id IS NOT NULL
                   AND LOWER(TRIM(COALESCE(u.persistent_role, ''))) NOT IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian')
                   AND NOT EXISTS (
                     SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
                     WHERE ur2.user_id = u.id
                       AND r2.name IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian')
                   )
                 )
               )`,
            [orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(DISTINCT u.id) as count FROM users u
             WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
               AND (
                 EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'guardian')
                 OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'guardian'
               )`,
            [orgId]
          ),
          queryOne<{ count: number }>('SELECT COUNT(*) as count FROM classes WHERE organization_id = ?', [orgId]),
          queryOne<{ count: number }>(
            "SELECT COUNT(*) as count FROM examinations WHERE organization_id = ? AND approval_status IN ('submitted', 'reviewed', 'approved')",
            [orgId]
          ),
          queryOne<{ total: number }>(
            "SELECT COALESCE(SUM(MAX(0, amount - discount_amount + late_fee - paid_amount)), 0) as total FROM student_fee_dues WHERE organization_id = ? AND status IN ('due', 'partial')",
            [orgId]
          ),
          queryAll<{
            id: number;
            full_name: string;
            email: string | null;
            status: string;
            created_at: string;
          }>(
            `SELECT u.id, u.full_name, COALESCE(u.email, '') as email, u.status, u.created_at
             FROM users u
             WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
             ORDER BY u.id DESC
             LIMIT 6`,
            [orgId]
          ),
        ]);

        const recentUserIds = recentRawUsers.map((u) => Number(u.id));
        const recentRoleMap = new Map<number, { roles: RoleName[]; displays: string[] }>();
        if (recentUserIds.length > 0) {
          const pl = recentUserIds.map(() => '?').join(',');
          const roleRows = await queryAll<{ user_id: number; name: RoleName; display_name: string }>(
            `SELECT ur.user_id, r.name, r.display_name
             FROM user_roles ur
             JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id IN (${pl})`,
            recentUserIds
          );
          for (const rr of roleRows) {
            const uid = Number(rr.user_id);
            if (!recentRoleMap.has(uid)) recentRoleMap.set(uid, { roles: [], displays: [] });
            const bucket = recentRoleMap.get(uid)!;
            if (!bucket.roles.includes(rr.name)) {
              bucket.roles.push(rr.name);
              bucket.displays.push(rr.display_name);
            }
          }
        }
        const recentUsers = recentRawUsers.map((u) => {
          const bucket = recentRoleMap.get(Number(u.id)) || { roles: [], displays: [] };
          const primary = ALL_ROLES.find((r) => bucket.roles.includes(r)) || 'unassigned';
          return {
            ...u,
            role: primary,
            role_display: bucket.displays.length > 0 ? bucket.displays.join(', ') : 'Unassigned',
          };
        });

        res.json({
          organization,
          subscription,
          activeSession: activeSession || null,
          stats: {
            totalUsers: Number(totalUsersRow?.count ?? 0),
            totalTeachers: Number(totalTeachersRow?.count ?? 0),
            totalStudents: Number(totalStudentsRow?.count ?? 0),
            totalGuardians: Number(totalGuardiansRow?.count ?? 0),
            totalClasses: Number(totalClassesRow?.count ?? 0),
            pendingResultApprovals: Number(pendingExamsRow?.count ?? 0),
            totalPendingDues: Number(pendingDuesRow?.total ?? 0),
          },
          recentUsers,
        });
      } catch (err) {
        console.error('Org overview failed:', err);
        res.status(500).json({ error: 'Failed to load institution overview.' });
      }
    }
  );

  // =========================================================================
  // TEACHER DASHBOARD ROUTES (TENANT-ISOLATED & ASSIGNED CLASSES/SUBJECTS ONLY)
  // =========================================================================

  app.get('/api/teacher/dashboard', requireAuth, requireRole(['teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      const orgId = user.organizationId!;

      const [organization, teacherProfile, classes, subjectAssignments, activeSession, pendingSubmissionsRow] = await Promise.all([
        queryOne('SELECT id, name, code, email, phone, address, institution_type, logo_url, brand_color, status FROM organizations WHERE id = ?', [orgId]),
        queryOne(
          `SELECT employee_code, designation, department, qualification, mobile, hire_date
           FROM teacher_profiles WHERE user_id = ? AND organization_id = ?`,
          [user.id, orgId]
        ),
        queryAll(
          `SELECT DISTINCT
             c.id, c.name, c.code, c.grade_level, c.schedule, c.room,
             (SELECT COUNT(*) FROM student_profiles sp WHERE sp.class_id = c.id AND sp.organization_id = c.organization_id) as student_count
           FROM classes c
           LEFT JOIN class_subjects cs ON cs.class_id = c.id AND cs.organization_id = c.organization_id
           WHERE c.organization_id = ? AND (c.teacher_id = ? OR cs.teacher_id = ?)
           ORDER BY c.class_order ASC, c.name ASC`,
          [orgId, user.id, user.id]
        ),
        queryAll(
          `SELECT cs.*, c.name as class_name, c.code as class_code, s.name as subject_name, s.code as subject_code
           FROM class_subjects cs
           JOIN classes c ON c.id = cs.class_id
           JOIN subjects s ON s.id = cs.subject_id
           WHERE cs.organization_id = ? AND cs.teacher_id = ?
           ORDER BY c.class_order ASC, s.name ASC`,
          [orgId, user.id]
        ),
        queryOne("SELECT * FROM academic_sessions WHERE organization_id = ? AND status = 'active' LIMIT 1", [orgId]),
        queryOne<{ count: number }>(
          `SELECT COUNT(*) as count
           FROM assignment_submissions sub
           JOIN assignments a ON a.id = sub.assignment_id
           WHERE a.organization_id = ? AND a.teacher_user_id = ? AND sub.status IN ('submitted', 'late')`,
          [orgId, user.id]
        ),
      ]);

      res.json({
        organization,
        teacherProfile,
        classes,
        subjectAssignments,
        activeSession: activeSession || null,
        pendingGradingCount: Number(pendingSubmissionsRow?.count ?? 0),
      });
    } catch (err) {
      console.error('Teacher dashboard failed:', err);
      res.status(500).json({ error: 'Failed to load teacher dashboard.' });
    }
  });

  app.get('/api/teacher/classes/:id/students', requireAuth, requireRole(['teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      const orgId = user.organizationId!;
      const classId = Number(req.params.id);

      const cls = await queryOne(
        `SELECT DISTINCT c.id, c.name, c.code
         FROM classes c
         LEFT JOIN class_subjects cs ON cs.class_id = c.id AND cs.organization_id = c.organization_id
         WHERE c.id = ? AND c.organization_id = ? AND (c.teacher_id = ? OR cs.teacher_id = ?)`,
        [classId, orgId, user.id, user.id]
      );
      if (!cls) {
        res.status(403).json({ error: 'Forbidden: Class not assigned to you in this institution.' });
        return;
      }

      const [rawStudents, settings] = await Promise.all([
        queryAll<Record<string, unknown>>(
          `SELECT u.id, u.full_name, u.email, u.status, sp.student_code, sp.roll_number, sp.enrollment_date,
                  sp.guardian_name, sp.guardian_phone, sp.present_address
           FROM student_profiles sp
           JOIN users u ON u.id = sp.user_id
           WHERE sp.class_id = ? AND sp.organization_id = ?
           ORDER BY CAST(NULLIF(sp.roll_number, '') AS INTEGER) ASC, u.full_name ASC`,
          [classId, orgId]
        ),
        getInstitutionSettings(orgId),
      ]);

      const students = rawStudents.map((s) => sanitizeStudentRecordForRole(s, 'teacher', settings.fieldPermissions));
      res.json({ classInfo: cls, students });
    } catch (err) {
      console.error('Teacher roster failed:', err);
      res.status(500).json({ error: 'Failed to load class roster.' });
    }
  });

  app.patch('/api/teacher/classes/:id/schedule', requireAuth, requireRole(['teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      const orgId = user.organizationId!;
      const classId = Number(req.params.id);

      const cls = await queryOne<{ id: number; name: string; code: string; schedule: string; room: string }>(
        `SELECT DISTINCT c.id, c.name, c.code, c.schedule, c.room
         FROM classes c
         LEFT JOIN class_subjects cs ON cs.class_id = c.id AND cs.organization_id = c.organization_id
         WHERE c.id = ? AND c.organization_id = ? AND (c.teacher_id = ? OR cs.teacher_id = ?)`,
        [classId, orgId, user.id, user.id]
      );
      if (!cls) {
        res.status(403).json({ error: 'Forbidden: Class not assigned to you in this institution.' });
        return;
      }

      const schedule = req.body?.schedule !== undefined ? sanitizeText(req.body.schedule, 120) : String(cls.schedule || '');
      const room = req.body?.room !== undefined ? sanitizeText(req.body.room, 60) : String(cls.room || '');

      await execSql(
        'UPDATE classes SET schedule = ?, room = ? WHERE id = ? AND organization_id = ?',
        [schedule, room, classId, orgId]
      );

      await logActivity({
        organizationId: orgId,
        actorUserId: user.id,
        actorName: user.fullName,
        actorRole: user.primaryRole,
        action: 'Updated Class Schedule',
        module: 'Academic',
        details: `${cls.name} (${cls.code}): ${schedule || 'Cleared'}${room ? ` · Room ${room}` : ''}`,
      });

      res.json({
        classItem: await queryOne('SELECT * FROM classes WHERE id = ?', [classId]),
        message: 'Class schedule updated.',
      });
    } catch (err) {
      console.error('Teacher update class schedule failed:', err);
      res.status(500).json({ error: 'Failed to update class schedule.' });
    }
  });

  // =========================================================================
  // STUDENT DASHBOARD ROUTE (TENANT-ISOLATED & OWN DATA ONLY)
  // =========================================================================

  app.get('/api/student/dashboard', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const user = req.user!;
      if (!user.organizationId) {
        res.status(403).json({ error: 'No institution assigned to your student account.' });
        return;
      }
      const orgId = user.organizationId;

      const [organization, studentProfile, enrollments, publishedResultsCount, pendingAssignmentsCount, duesSummary, onlineExamsCount] =
        await Promise.all([
          queryOne('SELECT id, name, code, email, phone, address, institution_type, logo_url, brand_color, currency FROM organizations WHERE id = ?', [orgId]),
          queryOne(
            `SELECT
               sp.*,
               c.name as class_name, c.code as class_code, c.grade_level, c.schedule, c.room,
               sec.name as section_name,
               t.full_name as teacher_name, t.email as teacher_email
             FROM student_profiles sp
             LEFT JOIN classes c ON c.id = sp.class_id AND c.organization_id = sp.organization_id
             LEFT JOIN sections sec ON sec.id = sp.section_id AND sec.organization_id = sp.organization_id
             LEFT JOIN users t ON t.id = c.teacher_id AND t.organization_id = sp.organization_id
             WHERE sp.user_id = ? AND sp.organization_id = ?`,
            [user.id, orgId]
          ),
          queryAll(
            `SELECT se.*, ses.name as session_name, c.name as class_name, sec.name as section_name
             FROM student_enrollments se
             JOIN academic_sessions ses ON ses.id = se.session_id
             JOIN classes c ON c.id = se.class_id
             LEFT JOIN sections sec ON sec.id = se.section_id
             WHERE se.student_user_id = ? AND se.organization_id = ?
             ORDER BY ses.start_date DESC`,
            [user.id, orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(*) as count
             FROM results r
             JOIN examinations e ON e.id = r.examination_id AND e.organization_id = r.organization_id
             WHERE r.student_user_id = ? AND r.organization_id = ? AND r.status = 'published' AND e.approval_status = 'published'`,
            [user.id, orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(*) as count FROM assignments a
             JOIN student_profiles sp ON sp.class_id = a.class_id AND sp.organization_id = a.organization_id
             LEFT JOIN assignment_submissions s ON s.assignment_id = a.id AND s.student_user_id = sp.user_id
             WHERE sp.user_id = ? AND a.organization_id = ? AND a.status = 'published' AND s.id IS NULL`,
            [user.id, orgId]
          ),
          queryOne<{ total_due: number }>(
            `SELECT COALESCE(SUM(MAX(0, amount - discount_amount + late_fee - paid_amount)), 0) as total_due
             FROM student_fee_dues
             WHERE student_user_id = ? AND organization_id = ? AND status IN ('due', 'partial')`,
            [user.id, orgId]
          ),
          queryOne<{ count: number }>(
            `SELECT COUNT(*) as count
             FROM examinations e
             JOIN student_profiles sp ON sp.class_id = e.class_id AND sp.organization_id = e.organization_id
             WHERE sp.user_id = ? AND e.organization_id = ?
               AND e.delivery_mode IN ('online', 'hybrid')
               AND e.is_online_published = 1 AND e.status = 'active'`,
            [user.id, orgId]
          ),
        ]);

      res.json({
        organization,
        studentProfile,
        enrollments,
        stats: {
          publishedResults: Number(publishedResultsCount?.count ?? 0),
          pendingAssignments: Number(pendingAssignmentsCount?.count ?? 0),
          totalDueAmount: Number(duesSummary?.total_due ?? 0),
          onlineExams: Number(onlineExamsCount?.count ?? 0),
        },
      });
    } catch (err) {
      console.error('Student dashboard failed:', err);
      res.status(500).json({ error: 'Failed to load student dashboard.' });
    }
  });

  // Mount modular PRD v4.0 domain routes
  registerAcademicRoutes(app);
  registerAnnouncementRoutes(app);
  registerAttendanceRoutes(app);
  registerBulkRoutes(app);
  registerExamRoutes(app);
  registerFinanceRoutes(app);
  registerIncomeExpenseRoutes(app);
  registerLoginPageRoutes(app);
  registerUiCustomizationRoutes(app);
  registerStorageRoutes(app);
  registerSalaryRoutes(app);
  registerServiceBookRoutes(app);
}
