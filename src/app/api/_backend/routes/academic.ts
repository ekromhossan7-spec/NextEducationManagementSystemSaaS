import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  ACADEMIC_ROLES,
  ALL_ROLES,
  decryptSecret,
  encryptSecret,
  getClientIp,
  hashPassword,
  hasRole,
  loadUserById,
  logActivity,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  STAFF_ROLES,
  type AuthRequest,
  type RoleName,
} from '../auth';
import {
  checkOrgUserLimit,
  generateTemporaryPassword,
  generateUniqueLoginUserId,
  generateUniqueStudentCode,
  generateUniqueStudentLoginUserId,
  getInstitutionSettings,
  getTodayIsoDate,
  isValidEmail,
  isValidIsoDate,
  sanitizeLogoUrl,
  sanitizeStudentRecordForRole,
  sanitizeText,
  setUserRole,
} from '../helpers';
import { uploadImageToR2 } from '../r2Storage';
import { buildStudentAcademicHistory } from './exams';

const STAFF_CREDENTIAL_ROLES: RoleName[] = ['teacher', 'accountant', 'academic_admin', 'org_admin', 'others'];
const SALARY_PROFILE_ROLES: RoleName[] = ['org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others'];

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  org_admin: 'Institution Admin',
  academic_admin: 'Academic Admin',
  accountant: 'Accountant',
  teacher: 'Teacher',
  student: 'Student',
  guardian: 'Guardian',
  others: 'Others',
};

async function attachStudentCredentialFields<T extends Record<string, unknown>>(
  row: T,
  canViewCredentials: boolean
): Promise<T> {
  const clone = { ...row } as Record<string, unknown>;
  const enc = typeof clone.encrypted_login_password === 'string' ? clone.encrypted_login_password : '';
  delete clone.encrypted_login_password;
  if (canViewCredentials) {
    clone.portal_password = enc ? await decryptSecret(enc) : '';
    clone.password_changed_by_student = Number(clone.password_changed_by_student ?? 0);
  } else {
    delete clone.portal_password;
    delete clone.password_changed_by_student;
  }
  return clone as T;
}

export function registerAcademicRoutes(app: Express): void {
  // =========================================================================
  // INSTITUTION SETTINGS & PERMISSIONS
  // =========================================================================

  app.get('/api/org/settings', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: 'No institution assigned.' });
        return;
      }
      const [organization, settings, rolePermissions] = await Promise.all([
        queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]),
        getInstitutionSettings(orgId),
        queryAll('SELECT role_name, permissions_json FROM role_permissions WHERE organization_id = ?', [orgId]),
      ]);
      res.json({ organization, settings, rolePermissions });
    } catch (err) {
      console.error('Load org settings failed:', err);
      res.status(500).json({ error: 'Failed to load institution settings.' });
    }
  });

  app.patch('/api/org/settings', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: 'No institution assigned.' });
        return;
      }

      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM organizations WHERE id = ?', [orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Institution not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 140) : String(existing.name);
      const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : String(existing.email);
      const phone = req.body?.phone !== undefined ? sanitizeText(req.body.phone, 40) : String(existing.phone || '');
      const address = req.body?.address !== undefined ? sanitizeText(req.body.address, 250) : String(existing.address || '');
      const institutionType = req.body?.institutionType !== undefined ? sanitizeText(req.body.institutionType, 30) : String(existing.institution_type || 'school');
      const website = req.body?.website !== undefined ? sanitizeText(req.body.website, 200) : String(existing.website || '');
      let logoUrl = String(existing.logo_url || '');
      if (req.body?.logoUrl !== undefined) {
        try {
          logoUrl = sanitizeLogoUrl(req.body.logoUrl);
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid logo URL.' });
          return;
        }
      }
      const timezone = req.body?.timezone !== undefined ? sanitizeText(req.body.timezone, 60) : String(existing.timezone || 'Asia/Dhaka');
      const currency = req.body?.currency !== undefined ? sanitizeText(req.body.currency, 10) : String(existing.currency || 'BDT');
      const dateFormat = req.body?.dateFormat !== undefined ? sanitizeText(req.body.dateFormat, 20) : String(existing.date_format || 'YYYY-MM-DD');

      if (!name || name.length < 2 || !isValidEmail(email)) {
        res.status(400).json({ error: 'Valid institution name and email are required.' });
        return;
      }

      await execSql(
        `UPDATE organizations
         SET name = ?, email = ?, phone = ?, address = ?, institution_type = ?, website = ?, logo_url = ?,
             timezone = ?, currency = ?, date_format = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [name, email, phone, address, institutionType, website, logoUrl, timezone, currency, dateFormat, orgId]
      );

      if (
        req.body?.gradingScale ||
        req.body?.fieldPermissions ||
        req.body?.promotionRules ||
        req.body?.passingPercentage !== undefined ||
        req.body?.enableMeritRank !== undefined
      ) {
        const current = await getInstitutionSettings(orgId);
        const gradingScale = Array.isArray(req.body?.gradingScale) ? req.body.gradingScale : current.gradingScale;
        const fieldPermissions = req.body?.fieldPermissions ? { ...current.fieldPermissions, ...req.body.fieldPermissions } : current.fieldPermissions;
        const promotionRules = req.body?.promotionRules
          ? {
              minGpa: Number(req.body.promotionRules.minGpa ?? current.promotionRules.minGpa),
              minPercentage: Number(req.body.promotionRules.minPercentage ?? current.promotionRules.minPercentage),
              allowWithFailedSubjects: Boolean(req.body.promotionRules.allowWithFailedSubjects),
              maxFailedSubjects: Math.max(0, Number(req.body.promotionRules.maxFailedSubjects ?? current.promotionRules.maxFailedSubjects)),
              requirePublishedExam: Boolean(req.body.promotionRules.requirePublishedExam),
            }
          : current.promotionRules;
        const passingPercentage = req.body?.passingPercentage !== undefined ? Number(req.body.passingPercentage) : current.passingPercentage;
        const enableMeritRank = req.body?.enableMeritRank !== undefined ? (req.body.enableMeritRank ? 1 : 0) : (current.enableMeritRank ? 1 : 0);

        await execSql(
          `UPDATE institution_settings
           SET grading_scale_json = ?, passing_percentage = ?, enable_merit_rank = ?, field_permissions_json = ?, promotion_rules_json = ?, updated_at = datetime('now')
           WHERE organization_id = ?`,
          [JSON.stringify(gradingScale), passingPercentage, enableMeritRank, JSON.stringify(fieldPermissions), JSON.stringify(promotionRules), orgId]
        );

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Settings',
          entityType: 'InstitutionSettings',
          entityId: orgId,
          entityLabel: name,
          fieldName: 'grading_and_permissions',
          previousValue: JSON.stringify(current.fieldPermissions),
          newValue: JSON.stringify(fieldPermissions),
          reason: 'Institution configuration updated',
        });
      }

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Updated Institution Settings',
        module: 'Settings',
        details: `Updated configuration for ${name}`,
      });

      const updated = await queryOne('SELECT * FROM organizations WHERE id = ?', [orgId]);
      res.json({ organization: updated, settings: await getInstitutionSettings(orgId), message: 'Institution settings saved.' });
    } catch (err) {
      console.error('Update org settings failed:', err);
      res.status(500).json({ error: 'Failed to save institution settings.' });
    }
  });

  app.patch('/api/org/student-settings', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const rawConfig = req.body?.studentConfig;
      if (!rawConfig || typeof rawConfig !== 'object') {
        res.status(400).json({ error: 'Student configuration object is required.' });
        return;
      }
      const current = (await getInstitutionSettings(orgId)).studentConfig;
      const cleanList = (arr: unknown): string[] =>
        Array.isArray(arr)
          ? Array.from(new Set(arr.map((v) => sanitizeText(v, 60)).filter(Boolean)))
          : [];
      const studentConfig = {
        ...current,
        studentIdPrefix: sanitizeText(rawConfig.studentIdPrefix, 20) || current.studentIdPrefix || 'ST-',
        admissionNumberPrefix: sanitizeText(rawConfig.admissionNumberPrefix, 20) || current.admissionNumberPrefix || 'ADM-',
        defaultAdmissionStatus: ['approved', 'pending', 'rejected'].includes(String(rawConfig.defaultAdmissionStatus))
          ? String(rawConfig.defaultAdmissionStatus)
          : current.defaultAdmissionStatus || 'approved',
        enableGroups: rawConfig.enableGroups !== undefined ? Boolean(rawConfig.enableGroups) : Boolean(current.enableGroups),
        availableGroups: rawConfig.availableGroups !== undefined ? cleanList(rawConfig.availableGroups) : (current.availableGroups || []),
        enableShifts: rawConfig.enableShifts !== undefined ? Boolean(rawConfig.enableShifts) : Boolean(current.enableShifts),
        availableShifts: rawConfig.availableShifts !== undefined ? cleanList(rawConfig.availableShifts) : (current.availableShifts || []),
      };
      await execSql(
        `UPDATE institution_settings SET student_config_json = ?, updated_at = datetime('now') WHERE organization_id = ?`,
        [JSON.stringify(studentConfig), orgId]
      );
      res.json({ settings: await getInstitutionSettings(orgId), message: 'Student settings saved successfully.' });
    } catch (err) {
      console.error('Update student settings failed:', err);
      res.status(500).json({ error: 'Failed to save student settings.' });
    }
  });

  app.put('/api/org/permissions', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const roleName = sanitizeText(req.body?.roleName, 40);
      const permissions = req.body?.permissions;
      if (!roleName || !permissions || typeof permissions !== 'object') {
        res.status(400).json({ error: 'Role name and permissions object are required.' });
        return;
      }

      const prev = await queryOne<{ permissions_json: string }>(
        'SELECT permissions_json FROM role_permissions WHERE organization_id = ? AND role_name = ?',
        [orgId, roleName]
      );

      await execSql(
        `INSERT INTO role_permissions (organization_id, role_name, permissions_json)
         VALUES (?, ?, ?)
         ON CONFLICT(organization_id, role_name) DO UPDATE SET permissions_json = excluded.permissions_json`,
        [orgId, roleName, JSON.stringify(permissions)]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Permissions',
        entityType: 'RolePermissions',
        entityId: roleName,
        entityLabel: roleName,
        fieldName: 'permissions_matrix',
        previousValue: prev?.permissions_json || 'default',
        newValue: JSON.stringify(permissions),
      });

      res.json({ message: 'Role permissions saved.' });
    } catch (err) {
      console.error('Save permissions failed:', err);
      res.status(500).json({ error: 'Failed to save permissions.' });
    }
  });

  // =========================================================================
  // ACADEMIC SESSIONS
  // =========================================================================

  app.get('/api/org/sessions', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessions = await queryAll(
        `SELECT s.*,
           (SELECT COUNT(*) FROM student_enrollments se WHERE se.session_id = s.id AND se.organization_id = s.organization_id) as enrollment_count
         FROM academic_sessions s
         WHERE s.organization_id = ?
         ORDER BY s.start_date DESC, s.id DESC`,
        [orgId]
      );
      res.json({ sessions });
    } catch (err) {
      console.error('List sessions failed:', err);
      res.status(500).json({ error: 'Failed to load academic sessions.' });
    }
  });

  app.post('/api/org/sessions', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const name = sanitizeText(req.body?.name, 80);
      const startDate = sanitizeText(req.body?.startDate, 20);
      const endDate = sanitizeText(req.body?.endDate, 20);
      const status = ['planned', 'active', 'closed'].includes(req.body?.status) ? req.body.status : 'planned';

      if (!name || !startDate || !endDate) {
        res.status(400).json({ error: 'Session name, start date, and end date are required.' });
        return;
      }

      const dup = await queryOne('SELECT id FROM academic_sessions WHERE organization_id = ? AND name = ?', [orgId, name]);
      if (dup) {
        res.status(409).json({ error: 'An academic session with this name already exists.' });
        return;
      }

      const sessionId = await withTransaction(async (tx) => {
        if (status === 'active') {
          await execSql("UPDATE academic_sessions SET status = 'closed' WHERE organization_id = ? AND status = 'active'", [orgId], tx);
        }
        const info = await execSql(
          `INSERT INTO academic_sessions (organization_id, name, start_date, end_date, status)
           VALUES (?, ?, ?, ?, ?)`,
          [orgId, name, startDate, endDate, status],
          tx
        );
        return info.lastInsertRowid;
      });

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Created Academic Session',
        module: 'Academic',
        details: `${name} (${status})`,
      });

      const created = await queryOne('SELECT * FROM academic_sessions WHERE id = ?', [sessionId]);
      res.status(201).json({ session: created, message: 'Academic session created.' });
    } catch (err) {
      console.error('Create session failed:', err);
      res.status(500).json({ error: 'Failed to create academic session.' });
    }
  });

  app.patch('/api/org/sessions/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<{ name: string; start_date: string; end_date: string; status: string }>(
        'SELECT * FROM academic_sessions WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Academic session not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 80) : existing.name;
      const startDate = req.body?.startDate !== undefined ? sanitizeText(req.body.startDate, 20) : existing.start_date;
      const endDate = req.body?.endDate !== undefined ? sanitizeText(req.body.endDate, 20) : existing.end_date;
      const status = ['planned', 'active', 'closed'].includes(req.body?.status) ? req.body.status : existing.status;

      if (name && name !== existing.name) {
        const dup = await queryOne('SELECT id FROM academic_sessions WHERE organization_id = ? AND name = ? AND id != ?', [orgId, name, id]);
        if (dup) {
          res.status(409).json({ error: 'An academic session with this name already exists.' });
          return;
        }
      }

      await withTransaction(async (tx) => {
        if (status === 'active' && existing.status !== 'active') {
          await execSql("UPDATE academic_sessions SET status = 'closed' WHERE organization_id = ? AND status = 'active' AND id != ?", [orgId, id], tx);
        }
        await execSql(
          'UPDATE academic_sessions SET name = ?, start_date = ?, end_date = ?, status = ? WHERE id = ? AND organization_id = ?',
          [name, startDate, endDate, status, id, orgId],
          tx
        );
      });

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Updated Academic Session',
        module: 'Academic',
        details: `${name} (${status})`,
      });

      res.json({ session: await queryOne('SELECT * FROM academic_sessions WHERE id = ?', [id]), message: 'Academic session updated.' });
    } catch (err) {
      console.error('Update session failed:', err);
      res.status(500).json({ error: 'Failed to update academic session.' });
    }
  });

  app.delete('/api/org/sessions/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<{ id: number; name: string; status: string }>(
        'SELECT id, name, status FROM academic_sessions WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Academic session not found.' });
        return;
      }

      // Check all dependent historical records
      const [enrollments, profiles, exams, attendances, promoFrom, promoTo, feeDues, studentSubjs] = await Promise.all([
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_enrollments WHERE session_id = ? AND organization_id = ?', [id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_profiles WHERE session_id = ? AND organization_id = ?', [id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM examinations WHERE session_id = ? AND organization_id = ?', [id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_attendance WHERE session_id = ? AND organization_id = ?', [id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM promotion_batches WHERE (from_session_id = ? OR to_session_id = ?) AND organization_id = ?', [id, id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM promotion_records WHERE (from_session_id = ? OR to_session_id = ?) AND organization_id = ?', [id, id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_fee_dues WHERE session_id = ? AND organization_id = ?', [id, orgId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_subjects WHERE session_id = ? AND organization_id = ?', [id, orgId]),
      ]);

      const reasons: string[] = [];
      const enrollCount = (enrollments?.c || 0) + (profiles?.c || 0);
      if (enrollCount > 0) reasons.push(`${enrollCount} student enrollment record(s)`);
      if ((exams?.c || 0) > 0) reasons.push(`${exams!.c} examination record(s)`);
      if ((attendances?.c || 0) > 0) reasons.push(`${attendances!.c} student attendance record(s)`);
      const promoCount = (promoFrom?.c || 0) + (promoTo?.c || 0);
      if (promoCount > 0) reasons.push(`${promoCount} student promotion batch/record(s)`);
      if ((feeDues?.c || 0) > 0) reasons.push(`${feeDues!.c} fee due record(s)`);
      if ((studentSubjs?.c || 0) > 0) reasons.push(`${studentSubjs!.c} student subject assignment(s)`);

      if (reasons.length > 0) {
        res.status(409).json({
          error: `Cannot delete academic session "${existing.name}" because it contains associated records: ${reasons.join(', ')}. To preserve academic history and data integrity, you can deactivate or close this session instead.`,
          canArchive: true,
        });
        return;
      }

      await execSql('DELETE FROM academic_sessions WHERE id = ? AND organization_id = ?', [id, orgId]);
      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Deleted Academic Session',
        module: 'Academic',
        details: `${existing.name}`,
      });
      res.json({ message: `Academic session "${existing.name}" has been deleted.` });
    } catch (err) {
      console.error('Delete session failed:', err);
      res.status(500).json({ error: 'Failed to delete academic session.' });
    }
  });

  // =========================================================================
  // CLASSES & SECTIONS
  // =========================================================================

  app.get('/api/org/classes', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const statusFilter = sanitizeText(req.query.status, 20);
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

      let classWhere = 'WHERE c.organization_id = ?';
      const classParams: Array<string | number> = [orgId];
      if (statusFilter === 'active' || statusFilter === 'inactive') {
        classWhere += " AND COALESCE(c.status, 'active') = ?";
        classParams.push(statusFilter);
      }

      let sessionValid = true;
      if (sessionId && Number.isInteger(sessionId)) {
        const ses = await queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [sessionId, orgId]);
        sessionValid = Boolean(ses);
      }

      const classCountSubquery =
        sessionId && Number.isInteger(sessionId)
          ? `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              LEFT JOIN student_enrollments se
                ON se.organization_id = sp.organization_id
               AND se.student_user_id = sp.user_id
               AND se.session_id = ?
              WHERE sp.organization_id = c.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND (
                  (se.id IS NOT NULL AND se.class_id = c.id AND se.status IN ('active', 'repeated'))
                  OR (se.id IS NULL AND sp.class_id = c.id AND sp.session_id = ? AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))
                ))`
          : `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              WHERE sp.class_id = c.id
                AND sp.organization_id = c.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))`;

      const finalClassParams: Array<string | number> =
        sessionId && Number.isInteger(sessionId)
          ? [sessionId, sessionId, ...classParams]
          : classParams;

      const sectionCountSubquery =
        sessionId && Number.isInteger(sessionId)
          ? `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              LEFT JOIN student_enrollments se
                ON se.organization_id = sp.organization_id
               AND se.student_user_id = sp.user_id
               AND se.session_id = ?
              WHERE sp.organization_id = s.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND (
                  (se.id IS NOT NULL AND se.section_id = s.id AND se.status IN ('active', 'repeated'))
                  OR (se.id IS NULL AND sp.section_id = s.id AND sp.session_id = ? AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))
                ))`
          : `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              WHERE sp.section_id = s.id
                AND sp.organization_id = s.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))`;

      const sectionQueryParams: Array<string | number> =
        sessionId && Number.isInteger(sessionId) ? [sessionId, sessionId, orgId] : [orgId];

      const [classes, sections, classSubjectsRows] = await Promise.all([
        sessionValid
          ? queryAll(
              `SELECT
                 c.*,
                 u.full_name as teacher_name,
                 u.email as teacher_email,
                 ${classCountSubquery} as student_count
               FROM classes c
               LEFT JOIN users u ON u.id = c.teacher_id AND u.organization_id = c.organization_id
               ${classWhere}
               ORDER BY c.class_order ASC, c.id ASC`,
              finalClassParams
            )
          : Promise.resolve([]),
        queryAll(
          `SELECT s.*, c.name as class_name, c.code as class_code,
                  ${sectionCountSubquery} as student_count
           FROM sections s
           JOIN classes c ON c.id = s.class_id AND c.organization_id = s.organization_id
           WHERE s.organization_id = ?
           ORDER BY c.class_order ASC, s.name ASC`,
          sectionQueryParams
        ),
        queryAll<{ class_id: number; subject_id: number }>(
          'SELECT DISTINCT class_id, subject_id FROM class_subjects WHERE organization_id = ?',
          [orgId]
        ),
      ]);

      const classSubjMap = new Map<number, number[]>();
      for (const row of classSubjectsRows) {
        if (!classSubjMap.has(row.class_id)) classSubjMap.set(row.class_id, []);
        classSubjMap.get(row.class_id)!.push(row.subject_id);
      }
      const enrichedClasses = (classes as Array<Record<string, unknown>>).map((c) => ({
        ...c,
        subject_ids: classSubjMap.get(Number(c.id)) || [],
      }));

      res.json({ classes: enrichedClasses, sections });
    } catch (err) {
      console.error('List classes failed:', err);
      res.status(500).json({ error: 'Failed to load classes.' });
    }
  });

  app.get('/api/org/sections', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = req.query.classId ? Number(req.query.classId) : null;

      let whereClause = 'WHERE s.organization_id = ?';
      const params: Array<string | number> = [orgId];
      if (classId && Number.isInteger(classId)) {
        whereClause += ' AND s.class_id = ?';
        params.push(classId);
      }

      const sections = await queryAll(
        `SELECT s.*, c.name as class_name, c.code as class_code,
                (SELECT COUNT(*)
                 FROM student_profiles sp
                 JOIN users su ON su.id = sp.user_id
                 WHERE sp.section_id = s.id
                   AND sp.organization_id = s.organization_id
                   AND COALESCE(su.is_deleted, 0) = 0
                   AND COALESCE(sp.is_archived, 0) = 0
                   AND su.status = 'active'
                   AND LOWER(COALESCE(sp.academic_status, 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn')) as student_count
         FROM sections s
         JOIN classes c ON c.id = s.class_id AND c.organization_id = s.organization_id
         ${whereClause}
         ORDER BY c.class_order ASC, s.name ASC`,
        params
      );
      res.json({ sections });
    } catch (err) {
      console.error('List sections failed:', err);
      res.status(500).json({ error: 'Failed to load sections.' });
    }
  });

  app.post('/api/org/classes', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const name = sanitizeText(req.body?.name, 120);
      const code = sanitizeText(req.body?.code, 40).toUpperCase();
      const gradeLevel = sanitizeText(req.body?.gradeLevel, 60);
      const classOrder = Number(req.body?.classOrder ?? 1);
      const capacity = Number(req.body?.capacity ?? 60);
      const schedule = sanitizeText(req.body?.schedule, 120);
      const room = sanitizeText(req.body?.room, 60);
      const teacherId = req.body?.teacherId ? Number(req.body.teacherId) : null;
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';

      if (!name || !code) {
        res.status(400).json({ error: 'Class name and code are required.' });
        return;
      }

      if (teacherId !== null) {
        const teacher = await queryOne(
          `SELECT u.id FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.id = ? AND u.organization_id = ? AND r.name = 'teacher'`,
          [teacherId, orgId]
        );
        if (!teacher) {
          res.status(403).json({ error: 'Assigned teacher must belong to your institution.' });
          return;
        }
      }

      const dup = await queryOne('SELECT id FROM classes WHERE organization_id = ? AND code = ?', [orgId, code]);
      if (dup) {
        res.status(409).json({ error: 'A class with this code already exists.' });
        return;
      }

      const result = await execSql(
        `INSERT INTO classes (organization_id, name, code, grade_level, class_order, capacity, teacher_id, schedule, room, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, name, code, gradeLevel, classOrder, capacity, teacherId, schedule, room, status]
      );
      const newClassId = Number(result.lastInsertRowid);

      // Save class-wise subject assignments
      if (Array.isArray(req.body?.subjectIds)) {
        const chosenIds: number[] = req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
        for (const sId of chosenIds) {
          const sExists = await queryOne('SELECT id FROM subjects WHERE id = ? AND organization_id = ?', [sId, orgId]);
          if (sExists) {
            await execSql(
              `INSERT OR IGNORE INTO class_subjects (organization_id, session_id, class_id, subject_id, full_marks, pass_marks, weightage)
               VALUES (?, NULL, ?, ?, 100, 33, 100)`,
              [orgId, newClassId, sId]
            );
          }
        }
      }

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Created Class',
        module: 'Academic',
        details: `${name} (${code})`,
      });

      const created = await queryOne<Record<string, unknown>>('SELECT * FROM classes WHERE id = ?', [newClassId]);
      const assignedRows = await queryAll<{ subject_id: number }>('SELECT subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?', [newClassId, orgId]);

      res.status(201).json({
        classItem: {
          ...created,
          subject_ids: assignedRows.map((r) => r.subject_id),
        },
        message: 'Class created.',
      });
    } catch (err) {
      console.error('Create class failed:', err);
      res.status(500).json({ error: 'Failed to create class.' });
    }
  });

  app.patch('/api/org/classes/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : String(existing.name);
      const code = req.body?.code !== undefined ? sanitizeText(req.body.code, 40).toUpperCase() : String(existing.code);
      const gradeLevel = req.body?.gradeLevel !== undefined ? sanitizeText(req.body.gradeLevel, 60) : String(existing.grade_level || '');
      const classOrder = req.body?.classOrder !== undefined ? Number(req.body.classOrder) : Number(existing.class_order ?? 1);
      const capacity = req.body?.capacity !== undefined ? Number(req.body.capacity) : Number(existing.capacity ?? 60);
      const schedule = req.body?.schedule !== undefined ? sanitizeText(req.body.schedule, 120) : String(existing.schedule || '');
      const room = req.body?.room !== undefined ? sanitizeText(req.body.room, 60) : String(existing.room || '');
      const teacherId = req.body?.teacherId !== undefined ? (req.body.teacherId ? Number(req.body.teacherId) : null) : (existing.teacher_id ? Number(existing.teacher_id) : null);
      const status =
        req.body?.status === 'active' || req.body?.status === 'inactive'
          ? req.body.status
          : String(existing.status || 'active');

      if (!name || !code) {
        res.status(400).json({ error: 'Class name and code are required.' });
        return;
      }

      const dup = await queryOne('SELECT id FROM classes WHERE organization_id = ? AND code = ? AND id != ?', [orgId, code, classId]);
      if (dup) {
        res.status(409).json({ error: 'Class code already used.' });
        return;
      }

      await execSql(
        `UPDATE classes SET name = ?, code = ?, grade_level = ?, class_order = ?, capacity = ?, teacher_id = ?, schedule = ?, room = ?, status = ?
         WHERE id = ? AND organization_id = ?`,
        [name, code, gradeLevel, classOrder, capacity, teacherId, schedule, room, status, classId, orgId]
      );

      // Update class-wise subject assignments if provided
      if (Array.isArray(req.body?.subjectIds)) {
        const chosenIds: number[] = req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
        const existingRows = await queryAll<{ id: number; subject_id: number }>(
          'SELECT id, subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?',
          [classId, orgId]
        );
        const existingSubjIds = new Set(existingRows.map((r) => r.subject_id));
        const newSubjIds = new Set(chosenIds);

        // Add newly selected subjects
        for (const sId of chosenIds) {
          if (!existingSubjIds.has(sId)) {
            const sExists = await queryOne('SELECT id FROM subjects WHERE id = ? AND organization_id = ?', [sId, orgId]);
            if (sExists) {
              await execSql(
                `INSERT OR IGNORE INTO class_subjects (organization_id, session_id, class_id, subject_id, full_marks, pass_marks, weightage)
                 VALUES (?, NULL, ?, ?, 100, 33, 100)`,
                [orgId, classId, sId]
              );
            }
          }
        }

        // Remove unselected subjects
        for (const row of existingRows) {
          if (!newSubjIds.has(row.subject_id)) {
            await execSql('DELETE FROM class_subjects WHERE id = ? AND organization_id = ?', [row.id, orgId]);
          }
        }
      }

      const updated = await queryOne<Record<string, unknown>>('SELECT * FROM classes WHERE id = ?', [classId]);
      const assignedRows = await queryAll<{ subject_id: number }>('SELECT subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?', [classId, orgId]);

      res.json({
        classItem: {
          ...updated,
          subject_ids: assignedRows.map((r) => r.subject_id),
        },
        message: 'Class updated.',
      });
    } catch (err) {
      console.error('Update class failed:', err);
      res.status(500).json({ error: 'Failed to update class.' });
    }
  });

  app.get('/api/org/classes/:id/subjects', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = Number(req.params.id);
      const subjects = await queryAll(
        `SELECT DISTINCT s.id, s.name, s.code, s.subject_type, s.default_full_marks, s.default_pass_marks,
                cs.teacher_id, u.full_name as teacher_name
         FROM class_subjects cs
         JOIN subjects s ON s.id = cs.subject_id AND s.organization_id = cs.organization_id
         LEFT JOIN users u ON u.id = cs.teacher_id
         WHERE cs.class_id = ? AND cs.organization_id = ?
         ORDER BY s.name ASC`,
        [classId, orgId]
      );
      res.json({ subjects });
    } catch (err) {
      console.error('Get class subjects failed:', err);
      res.status(500).json({ error: 'Failed to load class subjects.' });
    }
  });

  app.delete('/api/org/classes/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = Number(req.params.id);
      const hasEnrollments = await queryOne('SELECT id FROM student_enrollments WHERE class_id = ? AND organization_id = ? LIMIT 1', [classId, orgId]);
      if (hasEnrollments) {
        res.status(409).json({ error: 'Cannot delete class with historical enrollment records.' });
        return;
      }
      const result = await execSql('DELETE FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      if (result.rowsAffected === 0) {
        res.status(404).json({ error: 'Class not found.' });
        return;
      }
      res.json({ message: 'Class deleted.' });
    } catch (err) {
      console.error('Delete class failed:', err);
      res.status(500).json({ error: 'Failed to delete class.' });
    }
  });

  app.post('/api/org/sections', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = Number(req.body?.classId);
      const name = sanitizeText(req.body?.name, 40);
      const capacity = Number(req.body?.capacity ?? 40);

      const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      if (!cls || !name) {
        res.status(400).json({ error: 'Valid class and section name required.' });
        return;
      }

      const dup = await queryOne('SELECT id FROM sections WHERE organization_id = ? AND class_id = ? AND name = ?', [orgId, classId, name]);
      if (dup) {
        res.status(409).json({ error: 'Section already exists for this class.' });
        return;
      }

      const info = await execSql(
        'INSERT INTO sections (organization_id, class_id, name, capacity) VALUES (?, ?, ?, ?)',
        [orgId, classId, name, capacity]
      );
      res.status(201).json({ section: await queryOne('SELECT * FROM sections WHERE id = ?', [info.lastInsertRowid]), message: 'Section created.' });
    } catch (err) {
      console.error('Create section failed:', err);
      res.status(500).json({ error: 'Failed to create section.' });
    }
  });

  app.patch('/api/org/sections/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>(
        'SELECT * FROM sections WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Section not found.' });
        return;
      }

      const classId = req.body?.classId !== undefined ? Number(req.body.classId) : Number(existing.class_id);
      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 40) : String(existing.name);
      const capacity = req.body?.capacity !== undefined ? Number(req.body.capacity) : Number(existing.capacity ?? 40);

      const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      if (!cls || !name) {
        res.status(400).json({ error: 'Valid class and section name required.' });
        return;
      }

      const dup = await queryOne(
        'SELECT id FROM sections WHERE organization_id = ? AND class_id = ? AND name = ? AND id != ?',
        [orgId, classId, name, id]
      );
      if (dup) {
        res.status(409).json({ error: 'Section already exists for this class.' });
        return;
      }

      await execSql(
        'UPDATE sections SET class_id = ?, name = ?, capacity = ? WHERE id = ? AND organization_id = ?',
        [classId, name, capacity, id, orgId]
      );

      res.json({ section: await queryOne('SELECT * FROM sections WHERE id = ?', [id]), message: 'Section updated.' });
    } catch (err) {
      console.error('Update section failed:', err);
      res.status(500).json({ error: 'Failed to update section.' });
    }
  });

  app.delete('/api/org/sections/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const result = await execSql('DELETE FROM sections WHERE id = ? AND organization_id = ?', [id, orgId]);
      if (result.rowsAffected === 0) {
        res.status(404).json({ error: 'Section not found.' });
        return;
      }
      res.json({ message: 'Section deleted.' });
    } catch (err) {
      console.error('Delete section failed:', err);
      res.status(500).json({ error: 'Failed to delete section.' });
    }
  });

  // =========================================================================
  // SUBJECTS & TEACHER ASSIGNMENTS
  // =========================================================================

  app.get('/api/org/subjects', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

      const [subjects, assignments] = await Promise.all([
        queryAll(
          `SELECT s.*, c.name as class_name, c.code as class_code
           FROM subjects s
           LEFT JOIN classes c ON c.id = s.class_id AND c.organization_id = s.organization_id
           WHERE s.organization_id = ?
           ORDER BY s.name ASC`,
          [orgId]
        ),
        queryAll(
          `SELECT
             cs.*,
             c.name as class_name, c.code as class_code,
             sec.name as section_name,
             s.name as subject_name, s.code as subject_code,
             u.full_name as teacher_name, u.email as teacher_email,
             ases.name as session_name
           FROM class_subjects cs
           JOIN classes c ON c.id = cs.class_id
           LEFT JOIN sections sec ON sec.id = cs.section_id AND sec.organization_id = cs.organization_id
           JOIN subjects s ON s.id = cs.subject_id
           LEFT JOIN users u ON u.id = cs.teacher_id
           LEFT JOIN academic_sessions ases ON ases.id = cs.session_id
           WHERE cs.organization_id = ? ${sessionId ? 'AND cs.session_id = ?' : ''}
           ORDER BY c.class_order ASC, s.name ASC`,
          sessionId ? [orgId, sessionId] : [orgId]
        ),
      ]);
      res.json({ subjects, assignments });
    } catch (err) {
      console.error('List subjects failed:', err);
      res.status(500).json({ error: 'Failed to load subjects.' });
    }
  });

  app.post('/api/org/subjects', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const name = sanitizeText(req.body?.name, 100);
      const code = sanitizeText(req.body?.code, 30).toUpperCase();
      const subjectType = sanitizeText(req.body?.subjectType, 30).toLowerCase() || 'compulsory';
      const classId = req.body?.classId ? Number(req.body.classId) : null;
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';
      const rawFullMarks = req.body?.defaultFullMarks !== undefined ? Number(req.body.defaultFullMarks) : 100;
      const defaultPassMarks = Number(req.body?.defaultPassMarks ?? 33);

      if (!name || !code) {
        res.status(400).json({ error: 'Subject name and code are required.' });
        return;
      }
      if (rawFullMarks !== 100) {
        res.status(400).json({ error: 'Each subject must have Full Marks of 100.' });
        return;
      }
      if (!Number.isFinite(defaultPassMarks) || defaultPassMarks < 0 || defaultPassMarks > 100) {
        res.status(400).json({ error: 'Pass marks must be between 0 and 100.' });
        return;
      }
      const defaultFullMarks = 100;

      if (classId !== null) {
        const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
        if (!cls) {
          res.status(403).json({ error: 'Selected class does not belong to your institution.' });
          return;
        }
      }

      const dup = await queryOne('SELECT id FROM subjects WHERE organization_id = ? AND code = ?', [orgId, code]);
      if (dup) {
        res.status(409).json({ error: 'Subject code already exists.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO subjects (organization_id, name, code, subject_type, class_id, status, default_full_marks, default_pass_marks)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, name, code, subjectType, classId, status, defaultFullMarks, defaultPassMarks]
      );
      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Created Subject',
        module: 'Academic',
        details: `${name} (${code})`,
      });
      res.status(201).json({ subject: await queryOne('SELECT * FROM subjects WHERE id = ?', [info.lastInsertRowid]), message: 'Subject created.' });
    } catch (err) {
      console.error('Create subject failed:', err);
      res.status(500).json({ error: 'Failed to create subject.' });
    }
  });

  app.patch('/api/org/subjects/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM subjects WHERE id = ? AND organization_id = ?', [id, orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Subject not found.' });
        return;
      }
      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 100) : String(existing.name);
      const code = req.body?.code !== undefined ? sanitizeText(req.body.code, 30).toUpperCase() : String(existing.code);
      const subjectType =
        req.body?.subjectType !== undefined
          ? sanitizeText(req.body.subjectType, 30).toLowerCase() || 'compulsory'
          : String(existing.subject_type || 'compulsory');
      const classId =
        req.body?.classId !== undefined
          ? req.body.classId
            ? Number(req.body.classId)
            : null
          : existing.class_id
            ? Number(existing.class_id)
            : null;
      const status =
        req.body?.status === 'active' || req.body?.status === 'inactive'
          ? req.body.status
          : String(existing.status || 'active');
      const rawFullMarks = req.body?.defaultFullMarks !== undefined ? Number(req.body.defaultFullMarks) : 100;
      const defaultPassMarks = req.body?.defaultPassMarks !== undefined ? Number(req.body.defaultPassMarks) : Number(existing.default_pass_marks);

      if (!name || !code) {
        res.status(400).json({ error: 'Subject name and code are required.' });
        return;
      }
      if (rawFullMarks !== 100) {
        res.status(400).json({ error: 'Each subject must have Full Marks of 100.' });
        return;
      }
      if (!Number.isFinite(defaultPassMarks) || defaultPassMarks < 0 || defaultPassMarks > 100) {
        res.status(400).json({ error: 'Pass marks must be between 0 and 100.' });
        return;
      }
      const defaultFullMarks = 100;

      if (classId !== null) {
        const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
        if (!cls) {
          res.status(403).json({ error: 'Selected class does not belong to your institution.' });
          return;
        }
      }

      const dup = await queryOne('SELECT id FROM subjects WHERE organization_id = ? AND code = ? AND id != ?', [orgId, code, id]);
      if (dup) {
        res.status(409).json({ error: 'Subject code already used by another subject.' });
        return;
      }

      await execSql(
        `UPDATE subjects
         SET name = ?, code = ?, subject_type = ?, class_id = ?, status = ?, default_full_marks = ?, default_pass_marks = ?
         WHERE id = ? AND organization_id = ?`,
        [name, code, subjectType, classId, status, defaultFullMarks, defaultPassMarks, id, orgId]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Academic',
        entityType: 'Subject',
        entityId: id,
        entityLabel: `${name} (${code})`,
        fieldName: 'subject_details',
        previousValue: `${existing.name} (${existing.code}, ${existing.status || 'active'})`,
        newValue: `${name} (${code}, ${status})`,
        ipAddress: getClientIp(req),
      });

      res.json({ subject: await queryOne('SELECT * FROM subjects WHERE id = ?', [id]), message: 'Subject updated.' });
    } catch (err) {
      console.error('Update subject failed:', err);
      res.status(500).json({ error: 'Failed to update subject.' });
    }
  });

  app.delete('/api/org/subjects/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      await execSql('DELETE FROM subjects WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Subject deleted.' });
    } catch (err) {
      console.error('Delete subject failed:', err);
      res.status(500).json({ error: 'Failed to delete subject.' });
    }
  });

  app.post('/api/org/class-subjects', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = req.body?.sessionId ? Number(req.body.sessionId) : null;
      const classId = Number(req.body?.classId);
      const sectionId = req.body?.sectionId ? Number(req.body.sectionId) : null;
      const subjectId = Number(req.body?.subjectId);
      const teacherId = req.body?.teacherId ? Number(req.body.teacherId) : null;
      const rawFullMarks = req.body?.fullMarks !== undefined ? Number(req.body.fullMarks) : 100;
      const passMarks = Number(req.body?.passMarks ?? 33);
      const weightage = Number(req.body?.weightage ?? 100);

      if (rawFullMarks !== 100) {
        res.status(400).json({ error: 'Each subject must have Full Marks of 100.' });
        return;
      }
      if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > 100) {
        res.status(400).json({ error: 'Pass marks must be between 0 and 100.' });
        return;
      }
      const fullMarks = 100;

      const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      const subj = await queryOne('SELECT id FROM subjects WHERE id = ? AND organization_id = ?', [subjectId, orgId]);
      if (!cls || !subj) {
        res.status(400).json({ error: 'Valid class and subject in your institution are required.' });
        return;
      }

      if (sectionId !== null) {
        const sec = await queryOne('SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?', [sectionId, classId, orgId]);
        if (!sec) {
          res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
          return;
        }
      }

      if (teacherId !== null) {
        const teacher = await queryOne('SELECT id FROM users WHERE id = ? AND organization_id = ?', [teacherId, orgId]);
        if (!teacher) {
          res.status(403).json({ error: 'Teacher must belong to your institution.' });
          return;
        }
      }

      const prev = await queryOne<{ teacher_id: number | null; full_marks: number; pass_marks: number }>(
        'SELECT teacher_id, full_marks, pass_marks FROM class_subjects WHERE organization_id = ? AND session_id IS ? AND class_id = ? AND subject_id = ?',
        [orgId, sessionId, classId, subjectId]
      );

      if (prev) {
        await execSql(
          `UPDATE class_subjects SET section_id = ?, teacher_id = ?, full_marks = ?, pass_marks = ?, weightage = ?
           WHERE organization_id = ? AND session_id IS ? AND class_id = ? AND subject_id = ?`,
          [sectionId, teacherId, fullMarks, passMarks, weightage, orgId, sessionId, classId, subjectId]
        );
        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Academic',
          entityType: 'ClassSubject',
          entityId: `${classId}-${subjectId}`,
          fieldName: 'teacher_or_marks',
          previousValue: `teacher:${prev.teacher_id},full:${prev.full_marks},pass:${prev.pass_marks}`,
          newValue: `teacher:${teacherId},full:${fullMarks},pass:${passMarks}`,
        });
      } else {
        await execSql(
          `INSERT INTO class_subjects (organization_id, session_id, class_id, section_id, subject_id, teacher_id, full_marks, pass_marks, weightage)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [orgId, sessionId, classId, sectionId, subjectId, teacherId, fullMarks, passMarks, weightage]
        );
      }

      res.status(201).json({ message: 'Class subject and teacher assignment saved.' });
    } catch (err) {
      console.error('Assign class subject failed:', err);
      res.status(500).json({ error: 'Failed to assign subject.' });
    }
  });

  app.patch('/api/org/class-subjects/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>(
        'SELECT * FROM class_subjects WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Teacher assignment not found.' });
        return;
      }

      const sessionId = req.body?.sessionId !== undefined ? (req.body.sessionId ? Number(req.body.sessionId) : null) : (existing.session_id ? Number(existing.session_id) : null);
      const classId = req.body?.classId !== undefined ? Number(req.body.classId) : Number(existing.class_id);
      const sectionId = req.body?.sectionId !== undefined ? (req.body.sectionId ? Number(req.body.sectionId) : null) : (existing.section_id ? Number(existing.section_id) : null);
      const subjectId = req.body?.subjectId !== undefined ? Number(req.body.subjectId) : Number(existing.subject_id);
      const teacherId = req.body?.teacherId !== undefined ? (req.body.teacherId ? Number(req.body.teacherId) : null) : (existing.teacher_id ? Number(existing.teacher_id) : null);
      const rawFullMarks = req.body?.fullMarks !== undefined ? Number(req.body.fullMarks) : 100;
      const passMarks = req.body?.passMarks !== undefined ? Number(req.body.passMarks) : Number(existing.pass_marks);
      const weightage = req.body?.weightage !== undefined ? Number(req.body.weightage) : Number(existing.weightage);

      if (rawFullMarks !== 100) {
        res.status(400).json({ error: 'Each subject must have Full Marks of 100.' });
        return;
      }
      if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > 100) {
        res.status(400).json({ error: 'Pass marks must be between 0 and 100.' });
        return;
      }
      const fullMarks = 100;

      const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
      const subj = await queryOne('SELECT id FROM subjects WHERE id = ? AND organization_id = ?', [subjectId, orgId]);
      if (!cls || !subj) {
        res.status(400).json({ error: 'Valid class and subject in your institution are required.' });
        return;
      }
      if (sectionId !== null) {
        const sec = await queryOne('SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?', [sectionId, classId, orgId]);
        if (!sec) {
          res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
          return;
        }
      }
      if (teacherId !== null) {
        const teacher = await queryOne('SELECT id FROM users WHERE id = ? AND organization_id = ?', [teacherId, orgId]);
        if (!teacher) {
          res.status(403).json({ error: 'Teacher must belong to your institution.' });
          return;
        }
      }

      const conflict = await queryOne(
        'SELECT id FROM class_subjects WHERE organization_id = ? AND session_id IS ? AND class_id = ? AND subject_id = ? AND id != ?',
        [orgId, sessionId, classId, subjectId, id]
      );
      if (conflict) {
        res.status(409).json({ error: 'Another assignment already exists for this session, class, and subject.' });
        return;
      }

      await execSql(
        `UPDATE class_subjects
         SET session_id = ?, class_id = ?, section_id = ?, subject_id = ?, teacher_id = ?, full_marks = ?, pass_marks = ?, weightage = ?
         WHERE id = ? AND organization_id = ?`,
        [sessionId, classId, sectionId, subjectId, teacherId, fullMarks, passMarks, weightage, id, orgId]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Academic',
        entityType: 'ClassSubject',
        entityId: id,
        fieldName: 'assignment',
        previousValue: `class:${existing.class_id},subject:${existing.subject_id},teacher:${existing.teacher_id}`,
        newValue: `class:${classId},subject:${subjectId},teacher:${teacherId}`,
        ipAddress: getClientIp(req),
      });

      res.json({ message: 'Teacher assignment updated.' });
    } catch (err) {
      console.error('Update class-subject failed:', err);
      res.status(500).json({ error: 'Failed to update assignment.' });
    }
  });

  app.delete('/api/org/class-subjects/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      await execSql('DELETE FROM class_subjects WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Assignment removed.' });
    } catch (err) {
      console.error('Delete class-subject failed:', err);
      res.status(500).json({ error: 'Failed to remove assignment.' });
    }
  });

  // =========================================================================
  // INSTITUTION STAFF / USER CREATION (8-ROLE READY)
  // =========================================================================

  app.get('/api/org/users', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const role = sanitizeText(req.query.role, 30);
      const search = sanitizeText(req.query.search, 120).toLowerCase();
      const status = sanitizeText(req.query.status, 20);
      const classId = req.query.classId ? Number(req.query.classId) : null;

      let whereClause = 'WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0';
      const params: Array<string | number> = [orgId];

      if (role && role !== 'super_admin') {
        if (role === 'unassigned') {
          whereClause +=
            " AND NOT EXISTS (SELECT 1 FROM user_roles ur2 WHERE ur2.user_id = u.id) AND LOWER(TRIM(COALESCE(u.persistent_role, ''))) IN ('', 'unassigned')";
        } else {
          whereClause +=
            ` AND (
                EXISTS (SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id WHERE ur2.user_id = u.id AND r2.name = ?)
                OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = ?
              )`;
          params.push(role, role);
        }
      }
      if (search) {
        whereClause +=
          " AND (LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(u.email, '')) LIKE ? OR LOWER(COALESCE(u.login_user_id, '')) LIKE ? OR LOWER(COALESCE(sp.student_code, '')) LIKE ? OR LOWER(COALESCE(sp.admission_number, '')) LIKE ? OR LOWER(COALESCE(sp.roll_number, '')) LIKE ?)";
        const like = `%${search}%`;
        params.push(like, like, like, like, like, like);
      }
      if (status === 'active' || status === 'inactive') {
        whereClause += ' AND u.status = ?';
        params.push(status);
      }
      if (classId && Number.isInteger(classId)) {
        whereClause += ' AND sp.class_id = ?';
        params.push(classId);
      }

      const [rawUsers, settings] = await Promise.all([
        queryAll<Record<string, unknown>>(
          `SELECT
             u.id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id, u.status, u.created_at,
             COALESCE(NULLIF(u.mobile, ''), NULLIF(tp.mobile, ''), NULLIF(sp.guardian_phone, ''), '') as mobile,
             COALESCE(NULLIF(ssp.employee_code, ''), tp.employee_code, '') as employee_code,
             COALESCE(NULLIF(tp.designation, ''), NULLIF(ssp.designation, ''), '') as designation,
             COALESCE(NULLIF(ssp.department, ''), tp.department, '') as department,
             tp.qualification, tp.mobile as teacher_mobile, tp.address as teacher_address, tp.hire_date,
             ssp.id as salary_profile_id, ssp.basic_salary, ssp.initial_salary, ssp.joining_date, ssp.employment_status,
             sp.student_code, sp.admission_number, sp.roll_number, sp.full_name_en,
             sp.class_id, sp.section_id, sp.session_id,
             sp.group_name, sp.shift_name, sp.academic_status,
             sp.admission_date, sp.admission_status,
             COALESCE(NULLIF(sp.photo_url, ''), NULLIF(ssp.photo_url, ''), '') as photo_url,
             sp.documents_json, sp.is_archived,
             sp.date_of_birth, sp.gender, sp.blood_group, sp.religion, sp.nationality, sp.birth_reg_no,
             sp.father_name, sp.father_mobile, sp.mother_name, sp.mother_mobile,
             sp.guardian_name, sp.guardian_phone, sp.guardian_email, sp.guardian_relation, sp.guardian_address,
             sp.present_address, sp.permanent_address, sp.district, sp.upazila, sp.village_area,
             sp.emergency_contact, sp.previous_institution, sp.notes, sp.remarks, sp.enrollment_date,
             sp.encrypted_login_password, sp.password_changed_by_student,
             c.name as class_name, c.code as class_code,
             sec.name as section_name,
             ses.name as session_name
           FROM users u
           LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = u.organization_id
           LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = u.organization_id
           LEFT JOIN student_profiles sp ON sp.user_id = u.id AND sp.organization_id = u.organization_id
           LEFT JOIN classes c ON c.id = sp.class_id AND c.organization_id = u.organization_id
           LEFT JOIN sections sec ON sec.id = sp.section_id AND sec.organization_id = u.organization_id
           LEFT JOIN academic_sessions ses ON ses.id = sp.session_id AND ses.organization_id = u.organization_id
           ${whereClause}
           ORDER BY u.id DESC`,
          params
        ),
        getInstitutionSettings(orgId),
      ]);

      const userIds = rawUsers.map((u) => Number(u.id)).filter((id) => Number.isInteger(id) && id > 0);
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
          if (!bucket.roles.includes(rr.name)) {
            bucket.roles.push(rr.name);
            bucket.displays.push(rr.display_name);
          }
        }
      }

      const canViewStudentCredentials = hasRole(req.user, 'super_admin', ...ORG_ADMIN_ROLES, 'academic_admin');
      const users = await Promise.all(
        rawUsers.map(async (u) => {
          const bucket = rolesByUser.get(Number(u.id)) || { roles: [], displays: [] };
          const primaryRole = ALL_ROLES.find((r) => bucket.roles.includes(r)) || 'unassigned';
          const isStudent = primaryRole === 'student' || bucket.roles.includes('student');
          const withRoles = {
            ...u,
            role: primaryRole,
            role_display: bucket.displays.length > 0 ? bucket.displays.join(', ') : 'Unassigned',
            roles: bucket.roles,
            role_displays: bucket.displays,
          };
          const sanitized = isStudent
            ? sanitizeStudentRecordForRole(withRoles, req.user!.primaryRole, settings.fieldPermissions)
            : withRoles;
          return attachStudentCredentialFields(sanitized, isStudent && canViewStudentCredentials);
        })
      );

      res.json({ users });
    } catch (err) {
      console.error('Org list users failed:', err);
      res.status(500).json({ error: 'Failed to load institution users.' });
    }
  });

  app.get('/api/org/students/dropdown-options', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;

      let classWhere = "WHERE c.organization_id = ? AND COALESCE(c.status, 'active') = 'active'";
      const classParams: Array<string | number> = [orgId];
      if (sessionId && Number.isInteger(sessionId)) {
        const sesExists = await queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [sessionId, orgId]);
        if (!sesExists) {
          classWhere += ' AND 1 = 0';
        }
      }

      let sectionWhere = 'WHERE s.organization_id = ?';
      const sectionParams: Array<string | number> = [orgId];
      if (classId && Number.isInteger(classId)) {
        sectionWhere += ' AND s.class_id = ?';
        sectionParams.push(classId);
      }

      const dropdownClassCountSubquery =
        sessionId && Number.isInteger(sessionId)
          ? `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              LEFT JOIN student_enrollments se
                ON se.organization_id = sp.organization_id
               AND se.student_user_id = sp.user_id
               AND se.session_id = ?
              WHERE sp.organization_id = c.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND (
                  (se.id IS NOT NULL AND se.class_id = c.id AND se.status IN ('active', 'repeated'))
                  OR (se.id IS NULL AND sp.class_id = c.id AND sp.session_id = ? AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))
                ))`
          : `(SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              WHERE sp.class_id = c.id
                AND sp.organization_id = c.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND COALESCE(sp.is_archived, 0) = 0
                AND su.status = 'active'
                AND LOWER(COALESCE(NULLIF(TRIM(sp.academic_status), ''), 'active')) NOT IN ('inactive', 'transferred', 'graduated', 'withdrawn'))`;

      const finalClassParams: Array<string | number> =
        sessionId && Number.isInteger(sessionId) ? [sessionId, sessionId, ...classParams] : classParams;

      const [sessions, classes, sections, settings, existingGroups, existingShifts] = await Promise.all([
        queryAll(
          `SELECT s.*,
             (SELECT COUNT(DISTINCT sp.user_id)
              FROM student_profiles sp
              JOIN users su ON su.id = sp.user_id
              LEFT JOIN student_enrollments se
                ON se.organization_id = sp.organization_id AND se.student_user_id = sp.user_id AND se.session_id = s.id
              WHERE sp.organization_id = s.organization_id
                AND COALESCE(su.is_deleted, 0) = 0
                AND (
                  se.id IS NOT NULL
                  OR sp.session_id = s.id
                  OR EXISTS (
                    SELECT 1 FROM student_attendance sa
                    WHERE sa.organization_id = s.organization_id
                      AND sa.student_user_id = sp.user_id
                      AND sa.session_id = s.id
                  )
                )) as enrollment_count
           FROM academic_sessions s
           WHERE s.organization_id = ?
           ORDER BY CASE WHEN s.status = 'active' THEN 0 WHEN s.status = 'planned' THEN 1 ELSE 2 END, s.start_date DESC, s.id DESC`,
          [orgId]
        ),
        queryAll(
          `SELECT c.*,
             ${dropdownClassCountSubquery} as student_count
           FROM classes c
           ${classWhere}
           ORDER BY c.class_order ASC, c.id ASC`,
          finalClassParams
        ),
        queryAll(
          `SELECT s.*, c.name as class_name, c.code as class_code
           FROM sections s
           JOIN classes c ON c.id = s.class_id AND c.organization_id = s.organization_id
           ${sectionWhere}
           ORDER BY c.class_order ASC, s.name ASC`,
          sectionParams
        ),
        getInstitutionSettings(orgId),
        queryAll<{ group_name: string }>(
          "SELECT DISTINCT TRIM(group_name) as group_name FROM student_profiles WHERE organization_id = ? AND TRIM(COALESCE(group_name, '')) != ''",
          [orgId]
        ),
        queryAll<{ shift_name: string }>(
          "SELECT DISTINCT TRIM(shift_name) as shift_name FROM student_profiles WHERE organization_id = ? AND TRIM(COALESCE(shift_name, '')) != ''",
          [orgId]
        ),
      ]);

      const configuredGroups = Array.isArray(settings.studentConfig.availableGroups)
        ? settings.studentConfig.availableGroups
        : [];
      const configuredShifts = Array.isArray(settings.studentConfig.availableShifts)
        ? settings.studentConfig.availableShifts
        : [];

      const groups = Array.from(
        new Set([...configuredGroups, ...existingGroups.map((g) => g.group_name)].filter(Boolean))
      );
      const shifts = Array.from(
        new Set([...configuredShifts, ...existingShifts.map((s) => s.shift_name)].filter(Boolean))
      );

      res.json({
        sessions,
        classes,
        sections,
        groups,
        shifts,
        enableGroups: Boolean(settings.studentConfig.enableGroups || groups.length > 0),
        enableShifts: Boolean(settings.studentConfig.enableShifts || shifts.length > 0),
        genders: ['Male', 'Female', 'Other'],
        bloodGroups: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
        studentStatuses: [
          { value: 'active', label: 'Active' },
          { value: 'inactive', label: 'Inactive' },
          { value: 'transferred', label: 'Transferred' },
          { value: 'graduated', label: 'Graduated' },
        ],
        admissionStatuses: [
          { value: 'approved', label: 'Approved' },
          { value: 'pending', label: 'Pending' },
          { value: 'rejected', label: 'Rejected' },
        ],
        studentConfig: settings.studentConfig,
      });
    } catch (err) {
      console.error('Load student dropdown options failed:', err);
      res.status(500).json({ error: 'Failed to load student dropdown options.' });
    }
  });

  app.get('/api/org/students/next-codes', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const [settings, countRow, studentCode, loginUserId] = await Promise.all([
        getInstitutionSettings(orgId),
        queryOne<{ cnt: number; max_id: number }>(
          `SELECT COUNT(*) as cnt, COALESCE(MAX(id), 0) as max_id FROM student_profiles WHERE organization_id = ?`,
          [orgId]
        ),
        generateUniqueStudentCode(orgId),
        generateUniqueStudentLoginUserId(orgId),
      ]);
      const seq = Number(countRow?.cnt ?? 0) + 1;
      const year = new Date().getFullYear();
      const admPrefix = settings.studentConfig.admissionNumberPrefix || 'ADM-';
      let admissionNumber = `${admPrefix}${year}-${String(seq).padStart(4, '0')}`;

      let attempts = 0;
      while (attempts < 15) {
        const exists = await queryOne(
          'SELECT id FROM student_profiles WHERE organization_id = ? AND admission_number = ?',
          [orgId, admissionNumber]
        );
        if (!exists) break;
        const bump = seq + attempts + 1 + Number(countRow?.max_id ?? 0);
        admissionNumber = `${admPrefix}${year}-${String(bump).padStart(4, '0')}`;
        attempts++;
      }

      const temporaryPassword = generateTemporaryPassword(10);
      res.json({ studentCode, admissionNumber, loginUserId, temporaryPassword });
    } catch (err) {
      console.error('Generate next student codes failed:', err);
      res.status(500).json({ error: 'Failed to generate student ID.' });
    }
  });

  app.get('/api/org/staff/next-credentials', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const [loginUserId, countRow] = await Promise.all([
        generateUniqueLoginUserId(orgId),
        queryOne<{ cnt: number; max_id: number }>(
          'SELECT COUNT(*) as cnt, COALESCE(MAX(id), 0) as max_id FROM teacher_profiles WHERE organization_id = ?',
          [orgId]
        ),
      ]);
      const seq = Number(countRow?.cnt ?? 0) + 1;
      const employeeCode = `TCH-${String(seq).padStart(3, '0')}`;
      const temporaryPassword = generateTemporaryPassword(10);
      res.json({ loginUserId, temporaryPassword, employeeCode });
    } catch (err) {
      console.error('Generate next staff credentials failed:', err);
      res.status(500).json({ error: 'Failed to generate staff login credentials.' });
    }
  });

  app.get('/api/org/students/dashboard', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const dateFrom = isValidIsoDate(req.query.dateFrom) ? String(req.query.dateFrom).trim() : '';
      const dateTo = isValidIsoDate(req.query.dateTo) ? String(req.query.dateTo).trim() : '';
      const sessionId = req.query.sessionId && req.query.sessionId !== 'all' ? Number(req.query.sessionId) : null;
      const classId = req.query.classId && req.query.classId !== 'all' ? Number(req.query.classId) : null;
      const sectionId = req.query.sectionId && req.query.sectionId !== 'all' ? Number(req.query.sectionId) : null;
      const gender = sanitizeText(req.query.gender, 20);
      const status = sanitizeText(req.query.status, 30).toLowerCase();
      const admissionStatus = sanitizeText(req.query.admissionStatus, 30).toLowerCase();
      const search = sanitizeText(req.query.search, 120).toLowerCase();

      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const hasSessionFilter = Boolean(sessionId && Number.isInteger(sessionId));
      const hasClassFilter = Boolean(classId && Number.isInteger(classId));
      const hasSectionFilter = Boolean(sectionId && Number.isInteger(sectionId));

      const resilientStudentPredicate = `(
        EXISTS (
          SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
          WHERE ur.user_id = u.id AND r.name = 'student'
        )
        OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'student'
        OR LOWER(COALESCE(u.persistent_roles_json, '')) LIKE '%"student"%'
        OR (
          sp.id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
            WHERE ur2.user_id = u.id
              AND r2.name IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian')
          )
          AND LOWER(TRIM(COALESCE(u.persistent_role, ''))) NOT IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian')
        )
      )`;

      const [
        rawStudentUsers,
        enrollmentRows,
        attendanceSessionRows,
        classRows,
        sectionRows,
        sessionRows,
        guardianLinkRows,
        guardianUserRows,
        settings,
      ] = await Promise.all([
        queryAll<Record<string, unknown>>(
          `SELECT
             u.id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id, u.status, u.created_at,
             COALESCE(NULLIF(u.mobile, ''), NULLIF(sp.guardian_phone, ''), NULLIF(sp.father_mobile, ''), '') as mobile,
             'student' as role, 'Student' as role_display,
             sp.student_code, sp.admission_number,
             COALESCE(sp.roll_number, '') as sp_roll_number,
             sp.full_name_en,
             sp.class_id as sp_class_id,
             sp.section_id as sp_section_id,
             sp.session_id as sp_session_id,
             sp.academic_status as sp_academic_status,
             sp.group_name, sp.shift_name,
             sp.admission_date, sp.admission_status, sp.photo_url, sp.documents_json, sp.is_archived,
             sp.date_of_birth, sp.gender, sp.blood_group, sp.religion, sp.nationality, sp.birth_reg_no,
             sp.father_name, sp.father_mobile, sp.mother_name, sp.mother_mobile,
             sp.guardian_name, sp.guardian_phone, sp.guardian_email, sp.guardian_relation, sp.guardian_address,
             sp.present_address, sp.permanent_address, sp.district, sp.upazila, sp.village_area,
             sp.emergency_contact, sp.previous_institution, sp.notes, sp.remarks, sp.enrollment_date,
             sp.encrypted_login_password, sp.password_changed_by_student
           FROM users u
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           WHERE (u.organization_id = ? OR sp.organization_id = ?)
             AND COALESCE(u.is_deleted, 0) = 0
             AND ${resilientStudentPredicate}
           ORDER BY u.id DESC`,
          [orgId, orgId]
        ),
        queryAll<{
          id: number;
          student_user_id: number;
          session_id: number;
          class_id: number;
          section_id: number | null;
          roll_number: string;
          status: string;
        }>(
          `SELECT id, student_user_id, session_id, class_id, section_id, roll_number, status
           FROM student_enrollments
           WHERE organization_id = ?
           ORDER BY id DESC`,
          [orgId]
        ),
        queryAll<{
          student_user_id: number;
          session_id: number;
          class_id: number;
          section_id: number | null;
        }>(
          `SELECT sa.student_user_id, sa.session_id, sa.class_id, sa.section_id
           FROM student_attendance sa
           JOIN (
             SELECT student_user_id, session_id, MAX(id) as max_id
             FROM student_attendance
             WHERE organization_id = ?
             GROUP BY student_user_id, session_id
           ) latest ON latest.max_id = sa.id
           WHERE sa.organization_id = ?`,
          [orgId, orgId]
        ),
        queryAll<{ id: number; name: string; code: string }>(
          'SELECT id, name, code FROM classes WHERE organization_id = ?',
          [orgId]
        ),
        queryAll<{ id: number; class_id: number; name: string }>(
          'SELECT id, class_id, name FROM sections WHERE organization_id = ?',
          [orgId]
        ),
        queryAll<{ id: number; name: string; start_date: string }>(
          'SELECT id, name, start_date FROM academic_sessions WHERE organization_id = ?',
          [orgId]
        ),
        queryAll<{
          guardian_user_id: number;
          student_user_id: number;
          guardian_email: string;
          guardian_mobile: string;
        }>(
          `SELECT gl.guardian_user_id, gl.student_user_id, COALESCE(gu.email, '') as guardian_email, COALESCE(gu.mobile, '') as guardian_mobile
           FROM guardian_links gl
           JOIN users gu ON gu.id = gl.guardian_user_id
           WHERE gl.organization_id = ? AND COALESCE(gu.is_deleted, 0) = 0`,
          [orgId]
        ),
        queryAll<{ id: number; email: string; mobile: string }>(
          `SELECT u.id, COALESCE(u.email, '') as email, COALESCE(u.mobile, '') as mobile
           FROM users u
           WHERE u.organization_id = ?
             AND COALESCE(u.is_deleted, 0) = 0
             AND (
               EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'guardian')
               OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'guardian'
               OR LOWER(COALESCE(u.persistent_roles_json, '')) LIKE '%"guardian"%'
             )`,
          [orgId]
        ),
        getInstitutionSettings(orgId),
      ]);

      const classById = new Map(classRows.map((c) => [Number(c.id), c]));
      const sectionById = new Map(sectionRows.map((s) => [Number(s.id), s]));
      const sessionById = new Map(sessionRows.map((s) => [Number(s.id), s]));

      const enrollmentsByStudent = new Map<number, typeof enrollmentRows>();
      for (const enr of enrollmentRows) {
        const uid = Number(enr.student_user_id);
        if (!enrollmentsByStudent.has(uid)) enrollmentsByStudent.set(uid, []);
        enrollmentsByStudent.get(uid)!.push(enr);
      }
      for (const list of enrollmentsByStudent.values()) {
        list.sort((a, b) => {
          const sa = sessionById.get(Number(a.session_id))?.start_date || '';
          const sb = sessionById.get(Number(b.session_id))?.start_date || '';
          if (sa !== sb) return sb.localeCompare(sa);
          if (Number(b.session_id) !== Number(a.session_id)) return Number(b.session_id) - Number(a.session_id);
          return Number(b.id) - Number(a.id);
        });
      }

      const attByStudent = new Map<number, typeof attendanceSessionRows>();
      for (const att of attendanceSessionRows) {
        const uid = Number(att.student_user_id);
        if (!attByStudent.has(uid)) attByStudent.set(uid, []);
        attByStudent.get(uid)!.push(att);
      }
      for (const list of attByStudent.values()) {
        list.sort((a, b) => {
          const sa = sessionById.get(Number(a.session_id))?.start_date || '';
          const sb = sessionById.get(Number(b.session_id))?.start_date || '';
          if (sa !== sb) return sb.localeCompare(sa);
          return Number(b.session_id) - Number(a.session_id);
        });
      }

      const totalStudentsOrgWide = rawStudentUsers.length;

      interface ResolvedStudentEntry {
        raw: Record<string, unknown>;
        userId: number;
        effSessionId: number | null;
        effClassId: number | null;
        effSectionId: number | null;
        effRoll: string;
        effStatus: string;
        spAcademicStatus: string;
        effAdmissionStatus: string;
        effGender: string;
        effDate: string;
        isArchived: boolean;
        isActive: boolean;
        isInactive: boolean;
        isTransferred: boolean;
        isGraduated: boolean;
        isPendingAdmission: boolean;
      }

      const resolvedForSession: ResolvedStudentEntry[] = [];

      for (const row of rawStudentUsers) {
        const userId = Number(row.id);
        const enrollments = enrollmentsByStudent.get(userId) || [];
        const attRows = attByStudent.get(userId) || [];

        const spSessionId = row.sp_session_id !== null && row.sp_session_id !== undefined ? Number(row.sp_session_id) : null;
        const spClassId = row.sp_class_id !== null && row.sp_class_id !== undefined ? Number(row.sp_class_id) : null;
        const spSectionId = row.sp_section_id !== null && row.sp_section_id !== undefined ? Number(row.sp_section_id) : null;
        const spRoll = String(row.sp_roll_number || '').trim();
        const rawSpStatus = String(row.sp_academic_status || '').trim().toLowerCase();
        const spAcademicStatus = rawSpStatus || 'active';

        let effSessionId: number | null = null;
        let effClassId: number | null = null;
        let effSectionId: number | null = null;
        let effRoll = spRoll;
        let effStatus = spAcademicStatus;

        if (hasSessionFilter) {
          const enrInSession = enrollments.find((e) => Number(e.session_id) === sessionId);
          const attInSession = attRows.find((a) => Number(a.session_id) === sessionId);
          const matchesProfileSession = spSessionId === sessionId;

          if (!enrInSession && !attInSession && !matchesProfileSession) {
            continue;
          }

          effSessionId = sessionId;
          if (enrInSession) {
            effClassId = Number(enrInSession.class_id);
            effSectionId = enrInSession.section_id !== null ? Number(enrInSession.section_id) : null;
            effRoll = String(enrInSession.roll_number || '').trim() || (matchesProfileSession ? spRoll : '');
            effStatus = String(enrInSession.status || '').trim().toLowerCase() || 'active';
          } else if (matchesProfileSession) {
            effClassId = spClassId ?? (attInSession ? Number(attInSession.class_id) : null);
            effSectionId = spSectionId ?? (attInSession?.section_id !== null && attInSession?.section_id !== undefined ? Number(attInSession.section_id) : null);
            effRoll = spRoll;
            effStatus = spAcademicStatus;
          } else if (attInSession) {
            effClassId = Number(attInSession.class_id);
            effSectionId = attInSession.section_id !== null ? Number(attInSession.section_id) : null;
            effRoll = '';
            effStatus =
              spSessionId && spSessionId !== sessionId
                ? (['transferred', 'graduated', 'withdrawn'].includes(spAcademicStatus) ? spAcademicStatus : 'completed')
                : spAcademicStatus;
          }
        } else {
          // All Academic Years: resolve each student's current active/latest placement across sessions
          const spSessionEnroll = spSessionId !== null ? enrollments.find((e) => Number(e.session_id) === spSessionId) : undefined;
          const activeOrRepeatedEnroll = enrollments.find((e) => ['active', 'repeated'].includes(String(e.status || '').toLowerCase()));
          const latestEnroll = enrollments[0];
          const latestAtt = attRows[0];

          const chosenEnroll =
            spSessionEnroll && !['promoted', 'completed'].includes(String(spSessionEnroll.status || '').toLowerCase())
              ? spSessionEnroll
              : activeOrRepeatedEnroll || (spClassId === null || spSessionId === null ? latestEnroll : undefined);

          if (chosenEnroll) {
            effSessionId = Number(chosenEnroll.session_id);
            effClassId = Number(chosenEnroll.class_id);
            effSectionId = chosenEnroll.section_id !== null ? Number(chosenEnroll.section_id) : null;
            effRoll = String(chosenEnroll.roll_number || '').trim() || spRoll;
            const enrStat = String(chosenEnroll.status || '').trim().toLowerCase();
            if (['inactive', 'transferred', 'graduated', 'withdrawn', 'repeated'].includes(enrStat)) {
              effStatus = enrStat;
            } else if (['inactive', 'transferred', 'graduated', 'withdrawn'].includes(spAcademicStatus)) {
              effStatus = spAcademicStatus;
            } else {
              effStatus = 'active';
            }
          } else if (spClassId !== null || spSessionId !== null) {
            effSessionId = spSessionId ?? (latestAtt ? Number(latestAtt.session_id) : null);
            effClassId = spClassId ?? (latestAtt ? Number(latestAtt.class_id) : null);
            effSectionId = spSectionId ?? (latestAtt?.section_id !== null && latestAtt?.section_id !== undefined ? Number(latestAtt.section_id) : null);
            effRoll = spRoll;
            effStatus = spAcademicStatus === 'promoted' ? 'active' : spAcademicStatus;
          } else if (latestAtt) {
            effSessionId = Number(latestAtt.session_id);
            effClassId = Number(latestAtt.class_id);
            effSectionId = latestAtt.section_id !== null ? Number(latestAtt.section_id) : null;
            effRoll = spRoll;
            effStatus = spAcademicStatus === 'promoted' ? 'active' : spAcademicStatus;
          } else {
            effStatus = spAcademicStatus === 'promoted' ? 'active' : spAcademicStatus;
          }
        }

        const userStatus = String(row.status || 'active').trim().toLowerCase();
        const isArchived = Number(row.is_archived || 0) === 1;
        const isInactive = userStatus === 'inactive' || isArchived || effStatus === 'inactive';
        const isTransferred = effStatus === 'transferred';
        const isGraduated = effStatus === 'graduated';
        const isActive = hasSessionFilter
          ? userStatus === 'active' && !isArchived && !['inactive', 'transferred', 'graduated', 'withdrawn', 'promoted'].includes(effStatus)
          : userStatus === 'active' && !isArchived && !['inactive', 'transferred', 'graduated', 'withdrawn'].includes(effStatus);

        const effDate = String(row.admission_date || '').trim() || String(row.created_at || '').slice(0, 10);
        const effAdmissionStatus = String(row.admission_status || '').trim().toLowerCase() || 'approved';
        const effGender = String(row.gender || '').trim().toLowerCase();
        const isPendingAdmission = effAdmissionStatus === 'pending';

        resolvedForSession.push({
          raw: row,
          userId,
          effSessionId,
          effClassId,
          effSectionId,
          effRoll,
          effStatus,
          spAcademicStatus,
          effAdmissionStatus,
          effGender,
          effDate,
          isArchived,
          isActive,
          isInactive,
          isTransferred,
          isGraduated,
          isPendingAdmission,
        });
      }

      // Structural scope (sessionId + classId + sectionId + dateFrom + dateTo) drives the 7 scoped KPIs & student list
      const scopedStudents = resolvedForSession.filter((item) => {
        if (dateFrom && item.effDate < dateFrom) return false;
        if (dateTo && item.effDate > dateTo) return false;
        if (hasClassFilter && item.effClassId !== classId) return false;
        if (hasSectionFilter && item.effSectionId !== sectionId) return false;
        return true;
      });

      // Compute Total Guardians dynamically for the active student scope (portal guardian accounts + unlinked student profile guardians, deduped)
      const scopedStudentIds = new Set(scopedStudents.map((s) => s.userId));
      const hasScopeFilters = Boolean(hasSessionFilter || hasClassFilter || hasSectionFilter || dateFrom || dateTo);
      const normalizeGuardianPhone = (val: unknown) => String(val || '').replace(/[^0-9+]/g, '').trim();

      const guardianAccountMap = new Map(guardianUserRows.map((g) => [Number(g.id), g]));
      const countedGuardianUserIds = new Set<number>();
      const linkedStudentIds = new Set<number>();
      const knownGuardianPhones = new Set<string>();
      const knownGuardianEmails = new Set<string>();

      for (const gl of guardianLinkRows) {
        if (scopedStudentIds.has(Number(gl.student_user_id))) {
          const gId = Number(gl.guardian_user_id);
          countedGuardianUserIds.add(gId);
          linkedStudentIds.add(Number(gl.student_user_id));
          const phone = normalizeGuardianPhone(gl.guardian_mobile);
          const gEmail = String(gl.guardian_email || '').trim().toLowerCase();
          if (phone) knownGuardianPhones.add(phone);
          if (gEmail) knownGuardianEmails.add(gEmail);
        }
      }
      if (!hasScopeFilters) {
        for (const gu of guardianAccountMap.values()) {
          countedGuardianUserIds.add(Number(gu.id));
          const phone = normalizeGuardianPhone(gu.mobile);
          const gEmail = String(gu.email || '').trim().toLowerCase();
          if (phone) knownGuardianPhones.add(phone);
          if (gEmail) knownGuardianEmails.add(gEmail);
        }
      }

      const unlinkedProfileGuardianKeys = new Set<string>();
      for (const item of scopedStudents) {
        if (linkedStudentIds.has(item.userId)) continue;
        const phone =
          normalizeGuardianPhone(item.raw.guardian_phone) ||
          normalizeGuardianPhone(item.raw.father_mobile) ||
          normalizeGuardianPhone(item.raw.mother_mobile);
        const gEmail = String(item.raw.guardian_email || '').trim().toLowerCase();
        const gName = String(item.raw.guardian_name || item.raw.father_name || '').trim().toLowerCase();

        if (phone) {
          if (!knownGuardianPhones.has(phone)) {
            knownGuardianPhones.add(phone);
            unlinkedProfileGuardianKeys.add(`phone:${phone}`);
          }
        } else if (gEmail) {
          if (!knownGuardianEmails.has(gEmail)) {
            knownGuardianEmails.add(gEmail);
            unlinkedProfileGuardianKeys.add(`email:${gEmail}`);
          }
        } else if (gName) {
          unlinkedProfileGuardianKeys.add(`student:${item.userId}:${gName}`);
        }
      }
      const totalGuardiansCount = countedGuardianUserIds.size + unlinkedProfileGuardianKeys.size;

      let activeStudentsCount = 0;
      let inactiveStudentsCount = 0;
      let newAdmissionsCount = 0;
      let maleStudentsCount = 0;
      let femaleStudentsCount = 0;
      let transferredStudentsCount = 0;
      let graduatedStudentsCount = 0;
      let pendingAdmissionsCount = 0;

      for (const item of scopedStudents) {
        if (item.isActive) activeStudentsCount++;
        if (item.isInactive) inactiveStudentsCount++;
        if (dateFrom || dateTo || item.effDate >= thirtyDaysAgo) newAdmissionsCount++;
        if (item.effGender === 'male') maleStudentsCount++;
        if (item.effGender === 'female') femaleStudentsCount++;
        if (item.isTransferred) transferredStudentsCount++;
        if (item.isGraduated) graduatedStudentsCount++;
        if (item.isPendingAdmission) pendingAdmissionsCount++;
      }

      // List-specific refinements (never distort the KPI summary counts)
      const listFiltered = scopedStudents.filter((item) => {
        if (gender && gender.toLowerCase() !== 'all' && item.effGender !== gender.toLowerCase()) {
          return false;
        }
        if (admissionStatus && admissionStatus !== 'all' && item.effAdmissionStatus !== admissionStatus) {
          return false;
        }
        if (status && status !== 'all') {
          if (status === 'archived') {
            if (!item.isArchived) return false;
          } else if (status === 'active') {
            if (!item.isActive) return false;
          } else if (status === 'inactive') {
            if (!item.isInactive) return false;
          } else if (['transferred', 'graduated', 'withdrawn', 'promoted', 'repeated'].includes(status)) {
            if (item.effStatus !== status) return false;
          }
        }
        if (search) {
          const haystacks = [
            item.raw.full_name,
            item.raw.full_name_en,
            item.raw.email,
            item.raw.login_user_id,
            item.raw.student_code,
            item.raw.admission_number,
            item.effRoll,
            item.raw.guardian_phone,
            item.raw.father_mobile,
            item.raw.father_name,
            item.raw.guardian_name,
          ];
          if (!haystacks.some((val) => String(val || '').toLowerCase().includes(search))) {
            return false;
          }
        }
        return true;
      });

      const formattedStudents = listFiltered.map((item) => {
        const cls = item.effClassId ? classById.get(item.effClassId) : undefined;
        const sec = item.effSectionId ? sectionById.get(item.effSectionId) : undefined;
        const ses = item.effSessionId ? sessionById.get(item.effSessionId) : undefined;
        const currentClassId = item.raw.sp_class_id !== null && item.raw.sp_class_id !== undefined ? Number(item.raw.sp_class_id) : item.effClassId;
        const currentSectionId = item.raw.sp_section_id !== null && item.raw.sp_section_id !== undefined ? Number(item.raw.sp_section_id) : item.effSectionId;
        const currentSessionId = item.raw.sp_session_id !== null && item.raw.sp_session_id !== undefined ? Number(item.raw.sp_session_id) : item.effSessionId;

        return {
          ...item.raw,
          roll_number: item.effRoll,
          class_id: item.effClassId,
          section_id: item.effSectionId,
          session_id: item.effSessionId,
          current_class_id: currentClassId,
          current_section_id: currentSectionId,
          current_session_id: currentSessionId,
          current_roll_number: String(item.raw.sp_roll_number || item.effRoll || ''),
          current_academic_status: item.spAcademicStatus === 'promoted' ? 'active' : item.spAcademicStatus,
          enrollment_status: item.effStatus,
          academic_status: item.effStatus,
          admission_status: item.effAdmissionStatus,
          class_name: cls?.name || null,
          class_code: cls?.code || null,
          section_name: sec?.name || null,
          session_name: ses?.name || null,
        };
      });

      const canViewStudentCredentials = hasRole(req.user, 'super_admin', ...ORG_ADMIN_ROLES, 'academic_admin');
      const students = await Promise.all(
        formattedStudents.map((s) =>
          attachStudentCredentialFields(
            sanitizeStudentRecordForRole(s, req.user!.primaryRole, settings.fieldPermissions),
            canViewStudentCredentials
          )
        )
      );

      res.json({
        stats: {
          totalStudents: totalStudentsOrgWide,
          activeStudents: activeStudentsCount,
          inactiveStudents: inactiveStudentsCount,
          newAdmissions: newAdmissionsCount,
          maleStudents: maleStudentsCount,
          femaleStudents: femaleStudentsCount,
          transferredStudents: transferredStudentsCount,
          totalGuardians: totalGuardiansCount,
          graduatedStudents: graduatedStudentsCount,
          pendingAdmissions: pendingAdmissionsCount,
        },
        students,
      });
    } catch (err) {
      console.error('Load student dashboard failed:', err);
      res.status(500).json({ error: 'Failed to load student dashboard.' });
    }
  });

  app.post('/api/org/users', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const limitCheck = await checkOrgUserLimit(orgId);
      if (!limitCheck.allowed) {
        res.status(403).json({ error: limitCheck.reason });
        return;
      }

      const fullName = sanitizeText(req.body?.fullName, 120);
      const email = sanitizeText(req.body?.email, 160).toLowerCase();
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
      const role = sanitizeText(req.body?.role, 30) as RoleName;
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';

      const isOrgAdminActor = ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r));
      const allowedCreatableRoles: RoleName[] = isOrgAdminActor
        ? ['org_admin', 'academic_admin', 'accountant', 'teacher', 'student', 'guardian', 'others']
        : ['teacher', 'student', 'guardian', 'others'];

      if (!allowedCreatableRoles.includes(role)) {
        res.status(403).json({ error: 'You do not have permission to create an account with this role.' });
        return;
      }
      if (!fullName || fullName.length < 2) {
        res.status(400).json({ error: 'Full name must be at least 2 characters.' });
        return;
      }

      const isSalaryStaffRole = SALARY_PROFILE_ROLES.includes(role);
      const customOrStaffDesignation = sanitizeText(req.body?.designation, 120);
      if (role === 'others' && (!customOrStaffDesignation || customOrStaffDesignation.length < 2)) {
        res.status(400).json({ error: 'Custom Designation / Position Name is required when role is Others.' });
        return;
      }
      const rawBasicSalary =
        req.body?.basicSalary !== undefined && req.body?.basicSalary !== '' && req.body?.basicSalary !== null
          ? Number(req.body.basicSalary)
          : 0;
      if (isSalaryStaffRole && (!Number.isFinite(rawBasicSalary) || rawBasicSalary < 0)) {
        res.status(400).json({ error: 'Monthly Basic Salary (BDT) must be 0 or greater.' });
        return;
      }
      const staffJoiningDate = isValidIsoDate(req.body?.joiningDate)
        ? String(req.body.joiningDate).trim()
        : getTodayIsoDate();
      const rawEmpStatus = sanitizeText(req.body?.employmentStatus, 20).toLowerCase();
      const staffEmploymentStatus = ['active', 'inactive', 'terminated', 'resigned'].includes(rawEmpStatus)
        ? rawEmpStatus
        : status;

      const isStaffCredRole = STAFF_CREDENTIAL_ROLES.includes(role);
      const isAutoCredRole = role === 'student' || isStaffCredRole;

      if (!isAutoCredRole) {
        if (!isValidEmail(email)) {
          res.status(400).json({ error: 'Valid email address is required.' });
          return;
        }
        if (rawPassword.length < 8) {
          res.status(400).json({ error: 'Password must be at least 8 characters.' });
          return;
        }
      } else {
        if (email && !isValidEmail(email)) {
          res.status(400).json({ error: 'Please enter a valid email address or leave it blank.' });
          return;
        }
        if (rawPassword && rawPassword.length < 8) {
          res.status(400).json({ error: 'Password must be at least 8 characters if specified.' });
          return;
        }
      }

      if (email) {
        const dup = await queryOne('SELECT id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0', [email]);
        if (dup) {
          res.status(409).json({ error: 'An account with this email already exists.' });
          return;
        }
      }

      const requestedStudentCode = role === 'student' ? sanitizeText(req.body?.studentCode, 40) : '';
      if (role === 'student' && requestedStudentCode) {
        if (!/^\d+$/.test(requestedStudentCode)) {
          res.status(400).json({ error: 'Student ID must contain digits only.' });
          return;
        }
        const dupCode = await queryOne(
          'SELECT id FROM student_profiles WHERE organization_id = ? AND student_code = ?',
          [orgId, requestedStudentCode]
        );
        if (dupCode) {
          res.status(409).json({ error: `Student ID "${requestedStudentCode}" is already assigned in this institution.` });
          return;
        }
      }

      let classId: number | null = req.body?.classId ? Number(req.body.classId) : null;
      let sectionId: number | null = req.body?.sectionId ? Number(req.body.sectionId) : null;
      let sessionId: number | null = req.body?.sessionId ? Number(req.body.sessionId) : null;
      let className = '';

      if (role === 'student' && classId) {
        const cls = await queryOne<{ id: number; name: string }>('SELECT id, name FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]);
        if (!cls) {
          res.status(403).json({ error: 'Selected class does not belong to your institution.' });
          return;
        }
        className = cls.name;
        if (sectionId) {
          const sec = await queryOne('SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?', [sectionId, classId, orgId]);
          if (!sec) {
            res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
            return;
          }
        }
      } else {
        classId = null;
        sectionId = null;
      }

      if (role === 'student' && sessionId) {
        const ses = await queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [sessionId, orgId]);
        if (!ses) {
          res.status(400).json({ error: 'Selected academic year does not belong to your institution.' });
          return;
        }
      }

      if (role === 'student' && !sessionId) {
        const activeSession = await queryOne<{ id: number }>(
          "SELECT id FROM academic_sessions WHERE organization_id = ? AND status = 'active' LIMIT 1",
          [orgId]
        );
        if (activeSession) sessionId = Number(activeSession.id);
      }

      let safePhotoUrl = '';
      if ((role === 'student' || isSalaryStaffRole) && req.body?.photoUrl) {
        try {
          safePhotoUrl = sanitizeLogoUrl(req.body.photoUrl);
          if (safePhotoUrl) {
            safePhotoUrl = await uploadImageToR2(safePhotoUrl, role === 'student' ? 'student-photos' : 'staff-photos');
          }
        } catch (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid profile photo.' });
          return;
        }
      }

      const academicStatusRaw = sanitizeText(req.body?.academicStatus, 30).toLowerCase();
      const academicStatus = ['active', 'inactive', 'transferred', 'graduated', 'promoted', 'repeated', 'withdrawn'].includes(academicStatusRaw)
        ? academicStatusRaw
        : 'active';
      const effectiveUserStatus = academicStatus === 'inactive' ? 'inactive' : status;

      const effectivePassword = isAutoCredRole && !rawPassword ? generateTemporaryPassword(10) : rawPassword;
      const passwordHash = await hashPassword(effectivePassword);
      const mobileInput = sanitizeText(req.body?.mobile || req.body?.guardianPhone, 40);

      const createdOutcome = await withTransaction(async (tx) => {
        const loginUserId = isAutoCredRole ? await generateUniqueLoginUserId(orgId, tx) : null;
        const result = await execSql(
          `INSERT INTO users (organization_id, full_name, email, login_user_id, mobile, password_hash, status, email_verified, created_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          [orgId, fullName, email || null, loginUserId, mobileInput, passwordHash, effectiveUserStatus, req.user!.id],
          tx
        );
        const createdId = result.lastInsertRowid;
        await setUserRole(createdId, role, tx);

        let createdStudentCode = '';
        let createdAdmissionNumber = '';
        let createdEmployeeCode = '';

        if (role === 'teacher') {
          createdEmployeeCode = sanitizeText(req.body?.employeeCode, 40) || `TCH-${String(createdId).padStart(3, '0')}`;
          await execSql(
            `INSERT INTO teacher_profiles (user_id, organization_id, employee_code, designation, department, qualification, mobile, address, hire_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              createdId,
              orgId,
              createdEmployeeCode,
              customOrStaffDesignation || 'Assistant Teacher',
              sanitizeText(req.body?.department, 80),
              sanitizeText(req.body?.qualification, 120),
              sanitizeText(req.body?.mobile, 40),
              sanitizeText(req.body?.address, 200),
              staffJoiningDate,
            ],
            tx
          );
        }

        if (isSalaryStaffRole) {
          const staffDesig =
            customOrStaffDesignation ||
            (role === 'teacher' ? 'Assistant Teacher' : ROLE_DISPLAY_NAMES[role] || 'Staff');
          const staffDept = sanitizeText(req.body?.department, 80);
          const staffEmpCode =
            createdEmployeeCode ||
            sanitizeText(req.body?.employeeCode, 40) ||
            `EMP-${String(createdId).padStart(3, '0')}`;
          await execSql(
            `INSERT INTO staff_salary_profiles (
               organization_id, user_id, employee_code, designation, department, photo_url, joining_date, basic_salary, initial_salary, employment_status
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orgId,
              createdId,
              staffEmpCode,
              staffDesig,
              staffDept,
              safePhotoUrl,
              staffJoiningDate,
              rawBasicSalary,
              rawBasicSalary,
              staffEmploymentStatus,
            ],
            tx
          );
          await execSql(
            `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, changed_by)
             VALUES (?, ?, 0, ?, 'initial', ?, ?, ?)`,
            [orgId, createdId, rawBasicSalary, staffJoiningDate, 'Initial salary assignment on account creation', req.user!.id],
            tx
          );
          await execSql(
            `INSERT INTO employee_service_events (
               organization_id, employee_user_id, event_type,
               previous_designation, new_designation,
               previous_department, new_department,
               previous_salary, new_salary,
               effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
             ) VALUES (?, ?, 'appointment', '', ?, '', ?, NULL, ?, ?, 'Initial appointment', 'Recorded on employee onboarding', 'system', 'approved', ?, ?, datetime('now'))`,
            [orgId, createdId, staffDesig, staffDept, rawBasicSalary, staffJoiningDate, req.user!.id, req.user!.id],
            tx
          );
        }

        if (role === 'student') {
          const settings = await getInstitutionSettings(orgId, tx);
          const admPrefix = settings.studentConfig.admissionNumberPrefix || 'ADM-';
          createdStudentCode = requestedStudentCode || (await generateUniqueStudentCode(orgId, tx));
          createdAdmissionNumber =
            sanitizeText(req.body?.admissionNumber, 40) ||
            `${admPrefix}${new Date().getFullYear()}-${String(createdId).padStart(4, '0')}`;
          let rollNumber = sanitizeText(req.body?.rollNumber, 20);
          if (!rollNumber && classId) {
            const existingRolls = await queryAll<{ roll_number: string }>(
              'SELECT roll_number FROM student_profiles WHERE organization_id = ? AND class_id = ?',
              [orgId, classId],
              tx
            );
            let maxNum = 0;
            for (const r of existingRolls) {
              const num = parseInt(r.roll_number, 10);
              if (!isNaN(num) && num > maxNum) {
                maxNum = num;
              }
            }
            rollNumber = String(maxNum + 1);
          } else if (!rollNumber) {
            rollNumber = String(createdId);
          }
          const admissionDate = isValidIsoDate(req.body?.admissionDate) ? String(req.body.admissionDate).trim() : getTodayIsoDate();
          const admStatusRaw = sanitizeText(req.body?.admissionStatus, 20).toLowerCase();
          const admissionStatus = ['approved', 'pending', 'rejected'].includes(admStatusRaw)
            ? admStatusRaw
            : (settings.studentConfig.defaultAdmissionStatus || 'approved');
          const documentsJson = typeof req.body?.documentsJson === 'string' && req.body.documentsJson.trim()
            ? req.body.documentsJson.slice(0, 800_000)
            : '[]';

          await execSql(
            `INSERT INTO student_profiles (
               user_id, organization_id, class_id, section_id, session_id, student_code, admission_number, roll_number,
               full_name_en, admission_date, admission_status, academic_status, group_name, shift_name,
               photo_url, documents_json, is_archived,
               date_of_birth, gender, blood_group, religion, nationality, birth_reg_no,
               father_name, father_mobile, mother_name, mother_mobile,
               guardian_name, guardian_phone, guardian_email, guardian_relation, guardian_address,
               present_address, permanent_address, district, upazila, village_area,
               emergency_contact, previous_institution, notes, remarks,
               encrypted_login_password, password_changed_by_student
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
            [
              createdId,
              orgId,
              classId,
              sectionId,
              sessionId,
              createdStudentCode,
              createdAdmissionNumber,
              rollNumber,
              sanitizeText(req.body?.fullNameEn, 120),
              admissionDate,
              admissionStatus,
              academicStatus,
              sanitizeText(req.body?.groupName, 60),
              sanitizeText(req.body?.shiftName, 60),
              safePhotoUrl,
              documentsJson,
              sanitizeText(req.body?.dateOfBirth, 20),
              sanitizeText(req.body?.gender, 20),
              sanitizeText(req.body?.bloodGroup, 10),
              sanitizeText(req.body?.religion, 40),
              sanitizeText(req.body?.nationality, 60) || 'Bangladeshi',
              sanitizeText(req.body?.birthRegNo, 40),
              sanitizeText(req.body?.fatherName, 120),
              sanitizeText(req.body?.fatherMobile, 40),
              sanitizeText(req.body?.motherName, 120),
              sanitizeText(req.body?.motherMobile, 40),
              sanitizeText(req.body?.guardianName, 120) || sanitizeText(req.body?.fatherName, 120),
              sanitizeText(req.body?.guardianPhone, 40) || sanitizeText(req.body?.fatherMobile, 40),
              sanitizeText(req.body?.guardianEmail, 160),
              sanitizeText(req.body?.guardianRelation, 40) || 'Father',
              sanitizeText(req.body?.guardianAddress, 240),
              sanitizeText(req.body?.presentAddress, 240),
              sanitizeText(req.body?.permanentAddress, 240),
              sanitizeText(req.body?.district, 80),
              sanitizeText(req.body?.upazila, 80),
              sanitizeText(req.body?.villageArea, 120),
              sanitizeText(req.body?.emergencyContact, 40),
              sanitizeText(req.body?.previousInstitution, 160),
              sanitizeText(req.body?.notes, 500),
              sanitizeText(req.body?.remarks, 500),
              await encryptSecret(effectivePassword),
            ],
            tx
          );

          if (sessionId && classId) {
            const enrollStatus = ['transferred', 'graduated', 'withdrawn'].includes(academicStatus) ? academicStatus : 'active';
            await execSql(
              `INSERT OR IGNORE INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [orgId, createdId, sessionId, classId, sectionId, rollNumber, enrollStatus],
              tx
            );

            // Populate student_subjects
            if (Array.isArray(req.body?.subjectIds) && req.body.subjectIds.length > 0) {
              const chosenIds: number[] = req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
              for (const sId of chosenIds) {
                await execSql(
                  `INSERT OR IGNORE INTO student_subjects (organization_id, student_user_id, session_id, class_id, subject_id, status)
                   VALUES (?, ?, ?, ?, ?, 'enrolled')`,
                  [orgId, createdId, sessionId, classId, sId],
                  tx
                );
              }
            } else {
              const defaultClassSubjs = await queryAll<{ subject_id: number }>(
                'SELECT subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?',
                [classId, orgId],
                tx
              );
              for (const row of defaultClassSubjs) {
                await execSql(
                  `INSERT OR IGNORE INTO student_subjects (organization_id, student_user_id, session_id, class_id, subject_id, status)
                   VALUES (?, ?, ?, ?, ?, 'enrolled')`,
                  [orgId, createdId, sessionId, classId, row.subject_id],
                  tx
                );
              }
            }
          }
        } else if (role === 'guardian' && Array.isArray(req.body?.studentUserIds)) {
          for (const sid of req.body.studentUserIds) {
            const studentUserId = Number(sid);
            if (!Number.isInteger(studentUserId)) continue;
            const st = await queryOne('SELECT id FROM users WHERE id = ? AND organization_id = ?', [studentUserId, orgId], tx);
            if (st) {
              await execSql(
                `INSERT OR IGNORE INTO guardian_links (organization_id, guardian_user_id, student_user_id, relationship)
                 VALUES (?, ?, ?, ?)`,
                [orgId, createdId, studentUserId, sanitizeText(req.body?.relationship, 40) || 'Parent'],
                tx
              );
            }
          }
        }

        return {
          createdId,
          loginUserId: loginUserId || '',
          studentCode: createdStudentCode,
          admissionNumber: createdAdmissionNumber,
          employeeCode: createdEmployeeCode,
        };
      });

      const userId = createdOutcome.createdId;
      const orgRow = isAutoCredRole ? await queryOne<{ name: string }>('SELECT name FROM organizations WHERE id = ?', [orgId]) : null;
      const clientIp = getClientIp(req);
      await Promise.all([
        logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: `Created ${role} account`,
          module: 'Users',
          details: `${fullName} (${email || createdOutcome.loginUserId})`,
        }),
        logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'CREATE',
          module: role === 'student' ? 'Student' : 'Users',
          entityType: role,
          entityId: userId,
          entityLabel: `${fullName} (${email || createdOutcome.loginUserId})`,
          fieldName: 'account',
          previousValue: '',
          newValue: `${role}:${status}`,
          reason: 'Created institution user account',
          ipAddress: clientIp,
        }),
      ]);

      res.status(201).json({
        user: await loadUserById(userId),
        ...(role === 'student'
          ? {
              generatedCredentials: {
                loginUserId: createdOutcome.loginUserId,
                temporaryPassword: effectivePassword,
                studentCode: createdOutcome.studentCode,
                admissionNumber: createdOutcome.admissionNumber,
                fullName,
                organizationName: orgRow?.name || '',
                className,
              },
            }
          : isStaffCredRole
            ? {
                generatedCredentials: {
                  loginUserId: createdOutcome.loginUserId,
                  temporaryPassword: effectivePassword,
                  employeeCode: createdOutcome.employeeCode,
                  role,
                  roleDisplay: ROLE_DISPLAY_NAMES[role] || role,
                  email: email || '',
                  fullName,
                  organizationName: orgRow?.name || '',
                },
              }
            : {}),
        message:
          role === 'student'
            ? 'Student admitted and login credentials generated.'
            : isStaffCredRole
              ? 'Staff account created and login credentials generated.'
              : 'Account created successfully.',
      });
    } catch (err) {
      console.error('Org create user failed:', err);
      res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.patch('/api/org/users/:id', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const targetId = Number(req.params.id);
      const target = await loadUserById(targetId);
      if (!target || target.organizationId !== orgId) {
        res.status(404).json({ error: 'User not found in your institution.' });
        return;
      }
      if (hasRole(target, 'super_admin') || (hasRole(target, 'org_owner') && !hasRole(req.user, 'org_owner'))) {
        res.status(403).json({ error: 'Cannot modify this administrator account.' });
        return;
      }

      const callerIsOrgAdmin = ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r));
      const allowedManagedRoles: RoleName[] = callerIsOrgAdmin
        ? ['org_admin', 'academic_admin', 'accountant', 'teacher', 'student', 'guardian', 'others']
        : ['teacher', 'student', 'guardian', 'others'];

      if (!callerIsOrgAdmin && !target.roles.some((r) => allowedManagedRoles.includes(r))) {
        res.status(403).json({ error: 'Academic Admins cannot modify institution-level admin or accountant accounts.' });
        return;
      }

      const requestedRoleRaw = req.body?.role !== undefined ? sanitizeText(req.body.role, 30) : '';
      const hasExplicitRoleChange = Boolean(requestedRoleRaw);
      if (hasExplicitRoleChange && !ALL_ROLES.includes(requestedRoleRaw as RoleName)) {
        res.status(400).json({ error: 'Invalid role selected.' });
        return;
      }
      const requestedRole: RoleName = hasExplicitRoleChange ? (requestedRoleRaw as RoleName) : target.primaryRole;
      const nextRole: RoleName = hasRole(target, 'org_owner') ? 'org_owner' : requestedRole;
      if (hasExplicitRoleChange && nextRole !== target.primaryRole && !allowedManagedRoles.includes(nextRole)) {
        res.status(403).json({ error: 'You do not have permission to assign this role.' });
        return;
      }

      const fullName = req.body?.fullName !== undefined ? sanitizeText(req.body.fullName, 120) : target.fullName;
      const email = req.body?.email !== undefined ? sanitizeText(req.body.email, 160).toLowerCase() : (target.email || '');
      const status = req.body?.status === 'active' || req.body?.status === 'inactive' ? req.body.status : target.status;
      const userMobile = req.body?.mobile !== undefined ? sanitizeText(req.body.mobile, 40) : undefined;
      const targetIsStudent = target.roles.includes('student') || nextRole === 'student';
      const targetIsSalaryStaff = SALARY_PROFILE_ROLES.includes(nextRole);
      const targetAllowsOptionalEmail = targetIsStudent || STAFF_CREDENTIAL_ROLES.includes(nextRole);

      if (!fullName) {
        res.status(400).json({ error: 'Valid name is required.' });
        return;
      }
      if (!targetAllowsOptionalEmail && !isValidEmail(email)) {
        res.status(400).json({ error: 'Valid email is required.' });
        return;
      }
      if (email && !isValidEmail(email)) {
        res.status(400).json({ error: 'Invalid email format.' });
        return;
      }
      if (nextRole === 'others' && req.body?.designation !== undefined) {
        const desigCheck = sanitizeText(req.body.designation, 120);
        if (!desigCheck || desigCheck.length < 2) {
          res.status(400).json({ error: 'Custom Designation / Position Name is required for Others role.' });
          return;
        }
      }
      if (targetIsSalaryStaff && req.body?.basicSalary !== undefined && req.body?.basicSalary !== '') {
        const parsedSal = Number(req.body.basicSalary);
        if (!Number.isFinite(parsedSal) || parsedSal < 0) {
          res.status(400).json({ error: 'Monthly Basic Salary (BDT) must be 0 or greater.' });
          return;
        }
      }

      if (email) {
        const dup = await queryOne('SELECT id FROM users WHERE email = ? AND id != ? AND COALESCE(is_deleted, 0) = 0', [email, targetId]);
        if (dup) {
          res.status(409).json({ error: 'Email already used.' });
          return;
        }
      }

      const rawNewPassword =
        typeof req.body?.password === 'string' && req.body.password.length > 0
          ? req.body.password
          : '';
      if (rawNewPassword && rawNewPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const corrId = globalThis.crypto.randomUUID().slice(0, 12);
      const clientIp = getClientIp(req);

      await withTransaction(async (tx) => {
        if (fullName !== target.fullName) {
          await logAuditEvent({
            organizationId: orgId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: targetIsStudent ? 'Student' : 'Users',
            entityType: target.primaryRole,
            entityId: targetId,
            entityLabel: target.fullName,
            fieldName: 'full_name',
            previousValue: target.fullName,
            newValue: fullName,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if ((email || '') !== (target.email || '')) {
          await logAuditEvent({
            organizationId: orgId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: target.primaryRole,
            entityId: targetId,
            entityLabel: fullName,
            fieldName: 'email',
            previousValue: target.email || '',
            newValue: email || '',
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if (status !== target.status) {
          await logAuditEvent({
            organizationId: orgId,
            actor: req.user!,
            actionType: 'STATUS_CHANGE',
            module: 'Security',
            entityType: 'User',
            entityId: targetId,
            entityLabel: fullName,
            fieldName: 'status',
            previousValue: target.status,
            newValue: status,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }
        if (hasExplicitRoleChange && nextRole !== target.primaryRole) {
          await setUserRole(targetId, nextRole, tx);
          await logAuditEvent({
            organizationId: orgId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Users',
            entityType: 'User',
            entityId: targetId,
            entityLabel: fullName,
            fieldName: 'role',
            previousValue: target.primaryRole,
            newValue: nextRole,
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
          if (nextRole === 'teacher') {
            await execSql(
              `INSERT OR IGNORE INTO teacher_profiles (user_id, organization_id, employee_code, designation, mobile)
               VALUES (?, ?, ?, 'Assistant Teacher', ?)`,
              [targetId, orgId, `TCH-${String(targetId).padStart(3, '0')}`, userMobile || ''],
              tx
            );
          }
        }

        if (rawNewPassword) {
          await execSql(
            "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
            [await hashPassword(rawNewPassword), targetId, orgId],
            tx
          );
          if (targetIsStudent) {
            await execSql(
              'UPDATE student_profiles SET encrypted_login_password = ?, password_changed_by_student = 0 WHERE user_id = ? AND organization_id = ?',
              [await encryptSecret(rawNewPassword), targetId, orgId],
              tx
            );
          }
          await execSql('DELETE FROM sessions WHERE user_id = ?', [targetId], tx);
          await logAuditEvent({
            organizationId: orgId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Security',
            entityType: targetIsStudent ? 'Student' : 'User',
            entityId: targetId,
            entityLabel: fullName,
            fieldName: 'password_reset',
            previousValue: '***',
            newValue: 'admin_updated',
            correlationId: corrId,
            ipAddress: clientIp,
          }, tx);
        }

        if (userMobile !== undefined) {
          await execSql(
            "UPDATE users SET full_name = ?, email = ?, mobile = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
            [fullName, email || null, userMobile, status, targetId, orgId],
            tx
          );
        } else {
          await execSql(
            "UPDATE users SET full_name = ?, email = ?, status = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
            [fullName, email || null, status, targetId, orgId],
            tx
          );
        }

        const shouldUpdateTeacherProfile =
          nextRole === 'teacher' ||
          (target.roles.includes('teacher') &&
            (req.body?.employeeCode !== undefined ||
              req.body?.designation !== undefined ||
              req.body?.department !== undefined ||
              req.body?.qualification !== undefined ||
              req.body?.address !== undefined));

        if (shouldUpdateTeacherProfile) {
          const prev = await queryOne<Record<string, unknown>>('SELECT * FROM teacher_profiles WHERE user_id = ?', [targetId], tx);
          const nextEmpCode = req.body?.employeeCode !== undefined ? sanitizeText(req.body.employeeCode, 40) : String(prev?.employee_code || '');
          const nextDesig = req.body?.designation !== undefined ? sanitizeText(req.body.designation, 80) : String(prev?.designation || '');
          const nextDept = req.body?.department !== undefined ? sanitizeText(req.body.department, 80) : String(prev?.department || '');
          const nextQual = req.body?.qualification !== undefined ? sanitizeText(req.body.qualification, 120) : String(prev?.qualification || '');
          const nextMobile = req.body?.mobile !== undefined ? sanitizeText(req.body.mobile, 40) : String(prev?.mobile || '');
          const nextAddress = req.body?.address !== undefined ? sanitizeText(req.body.address, 200) : String(prev?.address || '');

          if (prev && nextMobile !== String(prev.mobile || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Users',
              entityType: 'Teacher',
              entityId: String(prev.employee_code || targetId),
              entityLabel: fullName,
              fieldName: 'mobile',
              previousValue: String(prev.mobile || ''),
              newValue: nextMobile,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextDesig !== String(prev.designation || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Users',
              entityType: 'Teacher',
              entityId: String(prev.employee_code || targetId),
              entityLabel: fullName,
              fieldName: 'designation',
              previousValue: String(prev.designation || ''),
              newValue: nextDesig,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }

          await execSql(
            `UPDATE teacher_profiles SET employee_code = ?, designation = ?, department = ?, qualification = ?, mobile = ?, address = ?
             WHERE user_id = ? AND organization_id = ?`,
            [nextEmpCode, nextDesig, nextDept, nextQual, nextMobile, nextAddress, targetId, orgId],
            tx
          );
        }

        if (
          targetIsSalaryStaff &&
          (req.body?.basicSalary !== undefined ||
            req.body?.joiningDate !== undefined ||
            req.body?.designation !== undefined ||
            req.body?.department !== undefined ||
            req.body?.employeeCode !== undefined ||
            req.body?.photoUrl !== undefined ||
            req.body?.employmentStatus !== undefined ||
            hasExplicitRoleChange)
        ) {
          const existingSal = await queryOne<{
            id: number;
            employee_code: string;
            designation: string;
            department: string;
            photo_url: string;
            joining_date: string;
            basic_salary: number;
            initial_salary: number | null;
            employment_status: string;
          }>('SELECT * FROM staff_salary_profiles WHERE user_id = ? AND organization_id = ?', [targetId, orgId], tx);

          const defaultDesig =
            nextRole === 'teacher' ? 'Assistant Teacher' : ROLE_DISPLAY_NAMES[nextRole] || 'Staff';
          const nextSalDesig =
            req.body?.designation !== undefined
              ? sanitizeText(req.body.designation, 120) || existingSal?.designation || defaultDesig
              : existingSal?.designation || defaultDesig;
          const nextSalDept =
            req.body?.department !== undefined
              ? sanitizeText(req.body.department, 80)
              : existingSal?.department || '';
          const nextSalEmpCode =
            req.body?.employeeCode !== undefined
              ? sanitizeText(req.body.employeeCode, 40) || existingSal?.employee_code || `EMP-${String(targetId).padStart(3, '0')}`
              : existingSal?.employee_code || `EMP-${String(targetId).padStart(3, '0')}`;
          let nextSalPhoto = existingSal?.photo_url || '';
          if (req.body?.photoUrl !== undefined) {
            const cleanedPhoto = sanitizeLogoUrl(req.body.photoUrl);
            nextSalPhoto = cleanedPhoto ? await uploadImageToR2(cleanedPhoto, 'staff-photos') : '';
          }
          const nextJoining =
            req.body?.joiningDate !== undefined && isValidIsoDate(req.body.joiningDate)
              ? String(req.body.joiningDate).trim()
              : existingSal?.joining_date || getTodayIsoDate();
          const nextBasic =
            req.body?.basicSalary !== undefined && req.body?.basicSalary !== ''
              ? Number(req.body.basicSalary)
              : Number(existingSal?.basic_salary ?? 0);
          const rawNextEmpStatus =
            req.body?.employmentStatus !== undefined
              ? sanitizeText(req.body.employmentStatus, 20).toLowerCase()
              : existingSal?.employment_status || status;
          const nextEmpStatus = ['active', 'inactive', 'terminated', 'resigned'].includes(rawNextEmpStatus)
            ? rawNextEmpStatus
            : 'active';
          const effectiveDate = isValidIsoDate(req.body?.salaryEffectiveDate)
            ? String(req.body.salaryEffectiveDate).trim()
            : getTodayIsoDate();
          const salaryReason =
            sanitizeText(req.body?.salaryChangeReason, 240) || 'Salary updated from staff profile';

          if (existingSal) {
            const prevBasic = Number(existingSal.basic_salary ?? 0);
            const prevSalDesig = String(existingSal.designation || '');
            const prevSalDept = String(existingSal.department || '');
            await execSql(
              `UPDATE staff_salary_profiles
               SET employee_code = ?, designation = ?, department = ?, photo_url = ?, joining_date = ?, basic_salary = ?, employment_status = ?, updated_at = datetime('now')
               WHERE user_id = ? AND organization_id = ?`,
              [nextSalEmpCode, nextSalDesig, nextSalDept, nextSalPhoto, nextJoining, nextBasic, nextEmpStatus, targetId, orgId],
              tx
            );

            if (prevSalDesig && nextSalDesig && prevSalDesig !== nextSalDesig) {
              await execSql(
                `INSERT INTO employee_service_events (
                   organization_id, employee_user_id, event_type,
                   previous_designation, new_designation,
                   previous_department, new_department,
                   effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
                 ) VALUES (?, ?, 'designation_change', ?, ?, ?, ?, ?, 'Designation updated from staff profile', '', 'system', 'approved', ?, ?, datetime('now'))`,
                [orgId, targetId, prevSalDesig, nextSalDesig, prevSalDept, nextSalDept, getTodayIsoDate(), req.user!.id, req.user!.id],
                tx
              );
            }

            if (prevSalDept !== nextSalDept && (prevSalDept || nextSalDept)) {
              await execSql(
                `INSERT INTO employee_service_events (
                   organization_id, employee_user_id, event_type,
                   previous_designation, new_designation,
                   previous_department, new_department,
                   effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
                 ) VALUES (?, ?, 'department_transfer', ?, ?, ?, ?, ?, 'Department updated from staff profile', '', 'system', 'approved', ?, ?, datetime('now'))`,
                [orgId, targetId, prevSalDesig || nextSalDesig, nextSalDesig, prevSalDept, nextSalDept, getTodayIsoDate(), req.user!.id, req.user!.id],
                tx
              );
            }

            if (req.body?.basicSalary !== undefined && req.body?.basicSalary !== '' && prevBasic !== nextBasic) {
              await execSql(
                `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, changed_by)
                 VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?)`,
                [orgId, targetId, prevBasic, nextBasic, effectiveDate, salaryReason, req.user!.id],
                tx
              );
              await execSql(
                `INSERT INTO employee_service_events (
                   organization_id, employee_user_id, event_type,
                   previous_designation, new_designation,
                   previous_salary, new_salary,
                   effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
                 ) VALUES (?, ?, 'other', ?, ?, ?, ?, ?, ?, 'Direct monthly salary profile adjustment by administrator', 'system', 'approved', ?, ?, datetime('now'))`,
                [orgId, targetId, prevSalDesig || nextSalDesig, nextSalDesig, prevBasic, nextBasic, effectiveDate, salaryReason, req.user!.id, req.user!.id],
                tx
              );
              await logAuditEvent({
                organizationId: orgId,
                actor: req.user!,
                actionType: 'UPDATE',
                module: 'SalaryManagement',
                entityType: 'StaffSalaryProfile',
                entityId: targetId,
                entityLabel: fullName,
                fieldName: 'basic_salary',
                previousValue: String(prevBasic),
                newValue: String(nextBasic),
                reason: `${salaryReason} (Effective: ${effectiveDate})`,
                correlationId: corrId,
                ipAddress: clientIp,
              }, tx);
            }
          } else {
            await execSql(
              `INSERT INTO staff_salary_profiles (
                 organization_id, user_id, employee_code, designation, department, photo_url, joining_date, basic_salary, initial_salary, employment_status
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [orgId, targetId, nextSalEmpCode, nextSalDesig, nextSalDept, nextSalPhoto, nextJoining, nextBasic, nextBasic, nextEmpStatus],
              tx
            );
            await execSql(
              `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, changed_by)
               VALUES (?, ?, 0, ?, 'initial', ?, ?, ?)`,
              [orgId, targetId, nextBasic, effectiveDate, salaryReason, req.user!.id],
              tx
            );
            await execSql(
              `INSERT INTO employee_service_events (
                 organization_id, employee_user_id, event_type,
                 previous_designation, new_designation,
                 previous_department, new_department,
                 previous_salary, new_salary,
                 effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
               ) VALUES (?, ?, 'appointment', '', ?, '', ?, NULL, ?, ?, 'Initial appointment', 'Recorded when staff profile was initialized', 'system', 'approved', ?, ?, datetime('now'))`,
              [orgId, targetId, nextSalDesig, nextSalDept, nextBasic, nextJoining, req.user!.id, req.user!.id],
              tx
            );
          }
        }

        if (targetIsStudent) {
          const prev = await queryOne<Record<string, unknown>>('SELECT * FROM student_profiles WHERE user_id = ?', [targetId], tx);
          const parsePositiveIntOrNull = (val: unknown): number | null => {
            if (val === null || val === undefined || val === '') return null;
            const n = Number(val);
            return Number.isInteger(n) && n > 0 ? n : null;
          };
          const nextClassId = req.body?.classId !== undefined ? parsePositiveIntOrNull(req.body.classId) : parsePositiveIntOrNull(prev?.class_id);
          const rawSectionId = req.body?.sectionId !== undefined ? parsePositiveIntOrNull(req.body.sectionId) : parsePositiveIntOrNull(prev?.section_id);
          const nextSectionId = nextClassId ? rawSectionId : null;
          const nextSessionId = req.body?.sessionId !== undefined ? parsePositiveIntOrNull(req.body.sessionId) : parsePositiveIntOrNull(prev?.session_id);
          const requestedEditCode = req.body?.studentCode !== undefined ? sanitizeText(req.body.studentCode, 40) : '';
          if (requestedEditCode && !/^\d+$/.test(requestedEditCode)) {
            throw new Error('Student ID must contain digits only.');
          }
          if (requestedEditCode) {
            const dupCode = await queryOne<{ id: number }>(
              'SELECT id FROM student_profiles WHERE organization_id = ? AND student_code = ? AND user_id != ?',
              [orgId, requestedEditCode, targetId],
              tx
            );
            if (dupCode) {
              throw new Error(`Student ID "${requestedEditCode}" is already assigned in this institution.`);
            }
          }
          const nextStudentCode = requestedEditCode || String(prev?.student_code || '') || (await generateUniqueStudentCode(orgId, tx));
          const nextAdmissionNumber = req.body?.admissionNumber !== undefined ? (sanitizeText(req.body.admissionNumber, 40) || String(prev?.admission_number || '')) : String(prev?.admission_number || '');
          const nextRoll = req.body?.rollNumber !== undefined ? sanitizeText(req.body.rollNumber, 20) : String(prev?.roll_number || '');
          const nextGuardianPhone = req.body?.guardianPhone !== undefined ? sanitizeText(req.body.guardianPhone, 40) : String(prev?.guardian_phone || '');
          const nextGuardianName = req.body?.guardianName !== undefined ? sanitizeText(req.body.guardianName, 120) : String(prev?.guardian_name || '');
          const nextPresentAddr = req.body?.presentAddress !== undefined ? sanitizeText(req.body.presentAddress, 240) : String(prev?.present_address || '');
          const nextFatherMobile = req.body?.fatherMobile !== undefined ? sanitizeText(req.body.fatherMobile, 40) : String(prev?.father_mobile || '');
          const nextMotherMobile = req.body?.motherMobile !== undefined ? sanitizeText(req.body.motherMobile, 40) : String(prev?.mother_mobile || '');

          const nextAcademicStatusRaw = req.body?.academicStatus !== undefined ? sanitizeText(req.body.academicStatus, 30).toLowerCase() : String(prev?.academic_status || 'active');
          const nextAcademicStatus = ['active', 'inactive', 'transferred', 'graduated', 'promoted', 'repeated', 'withdrawn'].includes(nextAcademicStatusRaw)
            ? nextAcademicStatusRaw
            : String(prev?.academic_status || 'active');
          const nextAdmissionStatusRaw = req.body?.admissionStatus !== undefined ? sanitizeText(req.body.admissionStatus, 20).toLowerCase() : String(prev?.admission_status || 'approved');
          const nextAdmissionStatus = ['approved', 'pending', 'rejected'].includes(nextAdmissionStatusRaw)
            ? nextAdmissionStatusRaw
            : String(prev?.admission_status || 'approved');
          const nextIsArchived = req.body?.isArchived !== undefined ? (req.body.isArchived ? 1 : 0) : Number(prev?.is_archived ?? 0);

          let nextPhotoUrl = String(prev?.photo_url || '');
          if (req.body?.photoUrl !== undefined) {
            nextPhotoUrl = req.body.photoUrl ? sanitizeLogoUrl(req.body.photoUrl) : '';
            if (nextPhotoUrl && nextPhotoUrl.startsWith('data:image/')) {
              nextPhotoUrl = await uploadImageToR2(nextPhotoUrl, 'student-photos');
            }
          }

          if (nextSessionId) {
            const ses = await queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [nextSessionId, orgId], tx);
            if (!ses) {
              throw new Error('Selected academic year does not belong to your institution.');
            }
          }
          if (nextClassId) {
            const cls = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [nextClassId, orgId], tx);
            if (!cls) {
              throw new Error('Selected class does not belong to your institution.');
            }
          }
          if (nextSectionId && nextClassId) {
            const sec = await queryOne('SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?', [nextSectionId, nextClassId, orgId], tx);
            if (!sec) {
              throw new Error('Selected section does not belong to the chosen class.');
            }
          }

          const studentLabel = `${fullName} (${String(prev?.student_code || targetId)})`;
          const reasonText = sanitizeText(req.body?.reason, 160) || 'Profile update';

          if (prev && nextGuardianPhone !== String(prev.guardian_phone || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'guardian_phone',
              previousValue: String(prev.guardian_phone || ''),
              newValue: nextGuardianPhone,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextFatherMobile !== String(prev.father_mobile || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'father_mobile',
              previousValue: String(prev.father_mobile || ''),
              newValue: nextFatherMobile,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextMotherMobile !== String(prev.mother_mobile || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'mother_mobile',
              previousValue: String(prev.mother_mobile || ''),
              newValue: nextMotherMobile,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextGuardianName !== String(prev.guardian_name || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'guardian_name',
              previousValue: String(prev.guardian_name || ''),
              newValue: nextGuardianName,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextPresentAddr !== String(prev.present_address || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'present_address',
              previousValue: String(prev.present_address || ''),
              newValue: nextPresentAddr,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && String(nextClassId ?? '') !== String(prev.class_id ?? '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'class_id',
              previousValue: String(prev.class_id ?? ''),
              newValue: String(nextClassId ?? ''),
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextRoll !== String(prev.roll_number || '')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'roll_number',
              previousValue: String(prev.roll_number || ''),
              newValue: nextRoll,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }
          if (prev && nextAcademicStatus !== String(prev.academic_status || 'active')) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'STATUS_CHANGE',
              module: 'Student',
              entityType: 'Student',
              entityId: String(prev.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'academic_status',
              previousValue: String(prev.academic_status || 'active'),
              newValue: nextAcademicStatus,
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }

          const profileValues = [
            nextClassId,
            nextSectionId,
            nextSessionId,
            nextStudentCode,
            nextAdmissionNumber,
            nextRoll,
            req.body?.fullNameEn !== undefined ? sanitizeText(req.body.fullNameEn, 120) : String(prev?.full_name_en || ''),
            req.body?.admissionDate !== undefined && isValidIsoDate(req.body.admissionDate)
              ? String(req.body.admissionDate).trim()
              : String(prev?.admission_date || ''),
            nextAdmissionStatus,
            nextAcademicStatus,
            req.body?.groupName !== undefined ? sanitizeText(req.body.groupName, 60) : String(prev?.group_name || ''),
            req.body?.shiftName !== undefined ? sanitizeText(req.body.shiftName, 60) : String(prev?.shift_name || ''),
            nextPhotoUrl,
            req.body?.documentsJson !== undefined && typeof req.body.documentsJson === 'string'
              ? req.body.documentsJson.slice(0, 800_000)
              : String(prev?.documents_json || '[]'),
            nextIsArchived,
            nextGuardianName,
            nextGuardianPhone,
            req.body?.guardianEmail !== undefined ? sanitizeText(req.body.guardianEmail, 160) : String(prev?.guardian_email || ''),
            req.body?.guardianRelation !== undefined ? sanitizeText(req.body.guardianRelation, 40) : String(prev?.guardian_relation || 'Father'),
            req.body?.guardianAddress !== undefined ? sanitizeText(req.body.guardianAddress, 240) : String(prev?.guardian_address || ''),
            nextPresentAddr,
            req.body?.permanentAddress !== undefined ? sanitizeText(req.body.permanentAddress, 240) : String(prev?.permanent_address || ''),
            req.body?.district !== undefined ? sanitizeText(req.body.district, 80) : String(prev?.district || ''),
            req.body?.upazila !== undefined ? sanitizeText(req.body.upazila, 80) : String(prev?.upazila || ''),
            req.body?.villageArea !== undefined ? sanitizeText(req.body.villageArea, 120) : String(prev?.village_area || ''),
            req.body?.fatherName !== undefined ? sanitizeText(req.body.fatherName, 120) : String(prev?.father_name || ''),
            nextFatherMobile,
            req.body?.motherName !== undefined ? sanitizeText(req.body.motherName, 120) : String(prev?.mother_name || ''),
            nextMotherMobile,
            req.body?.dateOfBirth !== undefined ? sanitizeText(req.body.dateOfBirth, 20) : String(prev?.date_of_birth || ''),
            req.body?.gender !== undefined ? sanitizeText(req.body.gender, 20) : String(prev?.gender || ''),
            req.body?.bloodGroup !== undefined ? sanitizeText(req.body.bloodGroup, 10) : String(prev?.blood_group || ''),
            req.body?.religion !== undefined ? sanitizeText(req.body.religion, 40) : String(prev?.religion || ''),
            req.body?.nationality !== undefined ? sanitizeText(req.body.nationality, 60) : String(prev?.nationality || 'Bangladeshi'),
            req.body?.birthRegNo !== undefined ? sanitizeText(req.body.birthRegNo, 40) : String(prev?.birth_reg_no || ''),
            req.body?.previousInstitution !== undefined ? sanitizeText(req.body.previousInstitution, 160) : String(prev?.previous_institution || ''),
            req.body?.emergencyContact !== undefined ? sanitizeText(req.body.emergencyContact, 40) : String(prev?.emergency_contact || ''),
            req.body?.notes !== undefined ? sanitizeText(req.body.notes, 500) : String(prev?.notes || ''),
            req.body?.remarks !== undefined ? sanitizeText(req.body.remarks, 500) : String(prev?.remarks || ''),
          ];

          if (prev) {
            await execSql(
              `UPDATE student_profiles
               SET class_id = ?, section_id = ?, session_id = ?, student_code = ?, admission_number = ?, roll_number = ?,
                   full_name_en = ?, admission_date = ?, admission_status = ?, academic_status = ?,
                   group_name = ?, shift_name = ?, photo_url = ?, documents_json = ?, is_archived = ?,
                   guardian_name = ?, guardian_phone = ?, guardian_email = ?, guardian_relation = ?, guardian_address = ?,
                   present_address = ?, permanent_address = ?, district = ?, upazila = ?, village_area = ?,
                   father_name = ?, father_mobile = ?, mother_name = ?, mother_mobile = ?,
                   date_of_birth = ?, gender = ?, blood_group = ?, religion = ?, nationality = ?,
                   birth_reg_no = ?, previous_institution = ?, emergency_contact = ?, notes = ?, remarks = ?
               WHERE user_id = ? AND organization_id = ?`,
              [...profileValues, targetId, orgId],
              tx
            );
          } else {
            await execSql(
              `INSERT INTO student_profiles (
                 user_id, organization_id,
                 class_id, section_id, session_id, student_code, admission_number, roll_number,
                 full_name_en, admission_date, admission_status, academic_status,
                 group_name, shift_name, photo_url, documents_json, is_archived,
                 guardian_name, guardian_phone, guardian_email, guardian_relation, guardian_address,
                 present_address, permanent_address, district, upazila, village_area,
                 father_name, father_mobile, mother_name, mother_mobile,
                 date_of_birth, gender, blood_group, religion, nationality,
                 birth_reg_no, previous_institution, emergency_contact, notes, remarks
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [targetId, orgId, ...profileValues],
              tx
            );
          }

          if (rawNewPassword) {
            await execSql(
              "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
              [await hashPassword(rawNewPassword), targetId, orgId],
              tx
            );
            await execSql(
              'UPDATE student_profiles SET encrypted_login_password = ?, password_changed_by_student = 0 WHERE user_id = ? AND organization_id = ?',
              [await encryptSecret(rawNewPassword), targetId, orgId],
              tx
            );
            await execSql('DELETE FROM sessions WHERE user_id = ?', [targetId], tx);
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Security',
              entityType: 'Student',
              entityId: String(prev?.student_code || targetId),
              entityLabel: studentLabel,
              fieldName: 'password_reset',
              previousValue: '***',
              newValue: 'admin_updated',
              reason: reasonText,
              correlationId: corrId,
              ipAddress: clientIp,
            }, tx);
          }

          if (req.body?.academicStatus !== undefined) {
            const derivedUserStatus = nextAcademicStatus === 'inactive' ? 'inactive' : 'active';
            await execSql(
              "UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
              [derivedUserStatus, targetId, orgId],
              tx
            );
          }

          if (nextSessionId && nextClassId) {
            const enrollStatus = ['transferred', 'graduated', 'withdrawn', 'promoted', 'repeated'].includes(nextAcademicStatus)
              ? nextAcademicStatus
              : 'active';
            await execSql(
              `INSERT INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(organization_id, student_user_id, session_id)
               DO UPDATE SET class_id = excluded.class_id, section_id = excluded.section_id, roll_number = excluded.roll_number, status = excluded.status`,
              [orgId, targetId, nextSessionId, nextClassId, nextSectionId, nextRoll, enrollStatus],
              tx
            );

            // Sync student subjects if provided
            if (Array.isArray(req.body?.subjectIds)) {
              const chosenIds: number[] = req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0);
              await execSql(
                'DELETE FROM student_subjects WHERE student_user_id = ? AND session_id = ? AND class_id = ? AND organization_id = ?',
                [targetId, nextSessionId, nextClassId, orgId],
                tx
              );
              for (const sId of chosenIds) {
                await execSql(
                  `INSERT INTO student_subjects (organization_id, student_user_id, session_id, class_id, subject_id, status)
                   VALUES (?, ?, ?, ?, ?, 'enrolled')`,
                  [orgId, targetId, nextSessionId, nextClassId, sId],
                  tx
                );
              }
            }
          }
        }

        if (status === 'inactive') {
          await execSql('DELETE FROM sessions WHERE user_id = ?', [targetId], tx);
        }
      });

      res.json({ user: await loadUserById(targetId), message: 'User updated successfully.' });
    } catch (err) {
      console.error('Org update user failed:', err);
      const message =
        err instanceof Error &&
        (err.message.includes('does not belong') ||
          err.message.includes('digits only') ||
          err.message.includes('already assigned') ||
          err.message.includes('Logo') ||
          err.message.includes('Attachment'))
          ? err.message
          : 'Failed to update user.';
      res.status(message === 'Failed to update user.' ? 500 : 400).json({ error: message });
    }
  });

  app.post('/api/org/users/:id/reset-password', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const targetId = Number(req.params.id);
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }

      const target = await loadUserById(targetId);
      if (!target || target.organizationId !== orgId || hasRole(target, 'super_admin')) {
        res.status(404).json({ error: 'User not found in your institution.' });
        return;
      }

      const callerIsOrgAdmin = ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r));
      const targetIsStudent = target.roles.includes('student');
      if (!callerIsOrgAdmin && !targetIsStudent) {
        res.status(403).json({ error: 'Academic Admins can only reset student passwords.' });
        return;
      }

      await withTransaction(async (tx) => {
        await execSql(
          "UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ? AND organization_id = ?",
          [await hashPassword(newPassword), targetId, orgId],
          tx
        );
        if (targetIsStudent) {
          await execSql(
            'UPDATE student_profiles SET encrypted_login_password = ?, password_changed_by_student = 0 WHERE user_id = ? AND organization_id = ?',
            [await encryptSecret(newPassword), targetId, orgId],
            tx
          );
        }
        await execSql('DELETE FROM sessions WHERE user_id = ?', [targetId], tx);
      });

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Security',
        entityType: targetIsStudent ? 'Student' : 'User',
        entityId: targetId,
        entityLabel: target.fullName,
        fieldName: 'password_reset',
        previousValue: '***',
        newValue: 'reset_completed',
        ipAddress: getClientIp(req),
      });

      res.json({
        message: 'Password reset successfully.',
        ...(targetIsStudent ? { portalPassword: newPassword } : {}),
      });
    } catch (err) {
      console.error('Reset password failed:', err);
      res.status(500).json({ error: 'Failed to reset password.' });
    }
  });

  app.delete('/api/org/users/:id', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const targetId = Number(req.params.id);
      const target = await loadUserById(targetId);
      if (!target || target.organizationId !== orgId || hasRole(target, 'org_owner') || target.id === req.user!.id) {
        res.status(403).json({ error: 'Cannot delete this account.' });
        return;
      }
      const callerIsOrgAdmin = ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r));
      if (!callerIsOrgAdmin && !target.roles.every((r) => ['student', 'guardian'].includes(r))) {
        res.status(403).json({ error: 'Academic Admins can only remove student or guardian records.' });
        return;
      }
      const linkedChecks = await Promise.all([
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_profiles WHERE user_id = ?', [targetId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM student_enrollments WHERE student_user_id = ?', [targetId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM marks WHERE student_user_id = ? OR entered_by_user_id = ?', [targetId, targetId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM results WHERE student_user_id = ?', [targetId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM promotion_records WHERE student_user_id = ?', [targetId]),
        queryOne<{ c: number }>('SELECT COUNT(*) as c FROM payment_transactions WHERE student_user_id = ? OR collected_by_user_id = ?', [targetId, targetId]),
      ]);
      const hasLinked = linkedChecks.some((r) => Number(r?.c ?? 0) > 0);
      const isStudentAccount = hasRole(target, 'student');
      await withTransaction(async (tx) => {
        if (isStudentAccount) {
          await execSql('DELETE FROM payment_transactions WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM student_fee_dues WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM assignment_submissions WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM online_exam_attempts WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM marks WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM results WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM student_attendance WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM promotion_records WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM student_subjects WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM student_enrollments WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM guardian_links WHERE student_user_id = ?', [targetId], tx);
          await execSql('DELETE FROM student_profiles WHERE user_id = ?', [targetId], tx);
        }
        await execSql('DELETE FROM sessions WHERE user_id = ?', [targetId], tx);
        await execSql('DELETE FROM user_roles WHERE user_id = ?', [targetId], tx);
        await execSql('DELETE FROM ui_customization_permissions WHERE user_id = ?', [targetId], tx);
        if (hasLinked && !isStudentAccount) {
          await execSql(
            `UPDATE users SET is_deleted = 1, deleted_at = datetime('now'), status = 'inactive', email = NULL, login_user_id = NULL, password_hash = '!DELETED!', updated_at = datetime('now') WHERE id = ? AND organization_id = ?`,
            [targetId, orgId],
            tx
          );
        } else {
          await execSql('DELETE FROM users WHERE id = ? AND organization_id = ?', [targetId, orgId], tx);
        }
      });
      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'DELETE',
        module: 'Users',
        entityType: target.primaryRole,
        entityId: targetId,
        entityLabel: `${target.fullName} (${target.email || target.loginUserId || targetId})`,
        fieldName: 'account',
        previousValue: `${target.roles.join(',')}:${target.status}`,
        newValue: hasLinked ? 'soft_deleted_preserved' : 'deleted',
        ipAddress: getClientIp(req),
      });
      res.json({ message: 'User removed.' });
    } catch (err) {
      console.error('Delete user failed:', err);
      res.status(500).json({ error: 'Failed to remove user.' });
    }
  });

  // =========================================================================
  // STUDENT 360 PROFILE & GUARDIAN LINKING
  // =========================================================================

  app.get('/api/org/students/:id/full-profile', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const studentUserId = Number(req.params.id);
      if (!Number.isFinite(studentUserId) || studentUserId <= 0) {
        res.status(400).json({ error: 'Invalid student ID.' });
        return;
      }

      const settings = await getInstitutionSettings(orgId);

      const rawStudent = await queryOne<Record<string, unknown>>(
        `SELECT u.id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id,
                COALESCE(NULLIF(u.mobile, ''), NULLIF(sp.guardian_phone, ''), NULLIF(sp.father_mobile, ''), '') as mobile,
                u.status, u.created_at,
                sp.*, c.name as class_name, c.code as class_code, sec.name as section_name,
                ses.name as session_name
         FROM users u
         JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN classes c ON c.id = sp.class_id
         LEFT JOIN sections sec ON sec.id = sp.section_id
         LEFT JOIN academic_sessions ses ON ses.id = sp.session_id
         WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0`,
        [studentUserId, orgId]
      );

      if (!rawStudent) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }

      const canViewStudentAudit = hasRole(req.user, 'super_admin', ...ORG_ADMIN_ROLES, 'academic_admin');
      const student = await attachStudentCredentialFields(
        sanitizeStudentRecordForRole(rawStudent, req.user!.primaryRole, settings.fieldPermissions),
        canViewStudentAudit
      );

      const studentClassId = Number(rawStudent.class_id || 0);
      const studentSessionId = Number(rawStudent.session_id || 0);

      const [
        organization,
        guardians,
        enrollments,
        promotions,
        results,
        assignments,
        payments,
        dues,
        auditHistory,
        classSubjectsRows,
        studentSubjectsRows,
      ] = await Promise.all([
        queryOne<Record<string, unknown>>(
          `SELECT id, name, code, email, phone, address, logo_url, currency
           FROM organizations
           WHERE id = ?`,
          [orgId]
        ),
        queryAll(
          `SELECT gl.id, gl.relationship, gl.can_view_results, gl.can_view_payments,
                  g.id as guardian_user_id, g.full_name, g.email,
                  COALESCE(NULLIF(g.mobile, ''), '') as mobile, g.status
           FROM guardian_links gl
           JOIN users g ON g.id = gl.guardian_user_id
           WHERE gl.student_user_id = ? AND gl.organization_id = ?
           ORDER BY gl.id DESC`,
          [studentUserId, orgId]
        ),
        queryAll(
          `SELECT se.*, s.name as session_name, c.name as class_name, sec.name as section_name
           FROM student_enrollments se
           JOIN academic_sessions s ON s.id = se.session_id
           JOIN classes c ON c.id = se.class_id
           LEFT JOIN sections sec ON sec.id = se.section_id
           WHERE se.student_user_id = ? AND se.organization_id = ?
           ORDER BY s.start_date DESC`,
          [studentUserId, orgId]
        ),
        queryAll(
          `SELECT pr.*, fc.name as from_class_name, tc.name as to_class_name, pb.status as batch_status, s.name as session_name
           FROM promotion_records pr
           JOIN promotion_batches pb ON pb.id = pr.batch_id
           JOIN classes fc ON fc.id = pr.from_class_id
           JOIN classes tc ON tc.id = pr.to_class_id
           JOIN academic_sessions s ON s.id = pb.to_session_id
           WHERE pr.student_user_id = ? AND pr.organization_id = ?
           ORDER BY pr.id DESC`,
          [studentUserId, orgId]
        ),
        queryAll(
          `SELECT r.*, e.name as examination_name, e.category, s.name as session_name
           FROM results r
           JOIN examinations e ON e.id = r.examination_id
           JOIN academic_sessions s ON s.id = e.session_id
           WHERE r.student_user_id = ? AND r.organization_id = ?
           ORDER BY r.id DESC`,
          [studentUserId, orgId]
        ),
        queryAll(
          `SELECT a.id, a.title, a.deadline, a.total_marks, sub.name as subject_name,
                  asub.status as submission_status, asub.obtained_marks, asub.feedback, asub.submitted_at
           FROM assignments a
           JOIN subjects sub ON sub.id = a.subject_id
           LEFT JOIN assignment_submissions asub ON asub.assignment_id = a.id AND asub.student_user_id = ?
           WHERE a.organization_id = ? AND a.class_id = ?
           ORDER BY a.id DESC`,
          [studentUserId, orgId, studentClassId]
        ),
        queryAll(
          `SELECT * FROM payment_transactions
           WHERE student_user_id = ? AND organization_id = ?
           ORDER BY id DESC`,
          [studentUserId, orgId]
        ),
        queryAll(
          `SELECT d.*, fp.name as fee_name
           FROM student_fee_dues d
           JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
           WHERE d.student_user_id = ? AND d.organization_id = ?
           ORDER BY d.id DESC`,
          [studentUserId, orgId]
        ),
        canViewStudentAudit
          ? queryAll(
              `SELECT * FROM audit_logs
               WHERE organization_id = ? AND (entity_id = ? OR entity_id = ?)
               ORDER BY id DESC LIMIT 30`,
              [orgId, String(rawStudent.student_code || ''), String(studentUserId)]
            )
          : Promise.resolve([]),
        studentClassId > 0
          ? queryAll<Record<string, unknown>>(
              `SELECT DISTINCT s.id, s.name, s.code, s.subject_type, s.default_full_marks, s.default_pass_marks,
                      cs.full_marks, cs.pass_marks, cs.weightage, cs.teacher_id, u.full_name as teacher_name
               FROM class_subjects cs
               JOIN subjects s ON s.id = cs.subject_id AND s.organization_id = cs.organization_id
               LEFT JOIN users u ON u.id = cs.teacher_id
               WHERE cs.class_id = ? AND cs.organization_id = ?
               ORDER BY s.name ASC`,
              [studentClassId, orgId]
            )
          : Promise.resolve([]),
        queryAll<Record<string, unknown>>(
          `SELECT ss.*, s.name as subject_name, s.code as subject_code, s.subject_type
           FROM student_subjects ss
           JOIN subjects s ON s.id = ss.subject_id AND s.organization_id = ss.organization_id
           WHERE ss.student_user_id = ? AND ss.organization_id = ?
           ORDER BY s.name ASC`,
          [studentUserId, orgId]
        ),
      ]);

      const enrolledSubjSet = new Set(
        studentSubjectsRows
          .filter((ss) => !studentSessionId || !Number(ss.session_id) || Number(ss.session_id) === studentSessionId)
          .filter((ss) => !studentClassId || !Number(ss.class_id) || Number(ss.class_id) === studentClassId)
          .filter((ss) => String(ss.status) === 'enrolled')
          .map((ss) => Number(ss.subject_id))
      );
      const hasSpecificRecords = studentSubjectsRows.some(
        (ss) =>
          (!studentSessionId || !Number(ss.session_id) || Number(ss.session_id) === studentSessionId) &&
          (!studentClassId || !Number(ss.class_id) || Number(ss.class_id) === studentClassId)
      );

      const subjects = classSubjectsRows.map((cs) => ({
        ...cs,
        enrolled: hasSpecificRecords ? enrolledSubjSet.has(Number(cs.id)) : true,
      }));

      const hideFinancials = hasRole(req.user, 'teacher') && !hasRole(req.user, 'org_owner', 'org_admin', 'academic_admin', 'accountant');

      res.json({
        organization: organization || null,
        student,
        guardians: guardians || [],
        enrollments,
        promotions,
        results,
        assignments,
        subjects,
        classSubjects: classSubjectsRows,
        studentSubjects: studentSubjectsRows,
        payments: hideFinancials ? [] : payments,
        dues: hideFinancials ? [] : dues,
        auditHistory: canViewStudentAudit ? auditHistory : [],
      });
    } catch (err) {
      console.error('Student 360 failed:', err);
      res.status(500).json({ error: 'Failed to load student profile.' });
    }
  });

  app.get('/api/org/students/:id/subjects', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const studentUserId = Number(req.params.id);
      const studentProfile = await queryOne<{ class_id: number | null; session_id: number | null }>(
        'SELECT class_id, session_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
        [studentUserId, orgId]
      );
      if (!studentProfile) {
        res.status(404).json({ error: 'Student not found.' });
        return;
      }
      const classId = req.query.classId ? Number(req.query.classId) : studentProfile.class_id;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : studentProfile.session_id;

      let classSubjects: Array<Record<string, unknown>> = [];
      if (classId) {
        classSubjects = await queryAll(
          `SELECT DISTINCT s.id, s.name, s.code, s.subject_type, s.default_full_marks, s.default_pass_marks,
                  cs.full_marks, cs.pass_marks, cs.weightage, cs.teacher_id, u.full_name as teacher_name
           FROM class_subjects cs
           JOIN subjects s ON s.id = cs.subject_id AND s.organization_id = cs.organization_id
           LEFT JOIN users u ON u.id = cs.teacher_id
           WHERE cs.class_id = ? AND cs.organization_id = ?
           ORDER BY s.name ASC`,
          [classId, orgId]
        );
      }

      let studentSubjects: Array<Record<string, unknown>> = [];
      if (sessionId && classId) {
        studentSubjects = await queryAll(
          `SELECT ss.*, s.name as subject_name, s.code as subject_code, s.subject_type
           FROM student_subjects ss
           JOIN subjects s ON s.id = ss.subject_id AND s.organization_id = ss.organization_id
           WHERE ss.student_user_id = ? AND ss.session_id = ? AND ss.class_id = ? AND ss.organization_id = ?
           ORDER BY s.name ASC`,
          [studentUserId, sessionId, classId, orgId]
        );
      }

      const enrolledIds = new Set(
        studentSubjects
          .filter((s) => String(s.status) !== 'dropped')
          .map((s) => Number(s.subject_id))
      );
      const optionalIds = new Set(
        studentSubjects
          .filter((s) => Number(s.is_optional || 0) === 1 && String(s.status) !== 'dropped')
          .map((s) => Number(s.subject_id))
      );
      const hasSpecificRecords = studentSubjects.length > 0;

      const subjects = classSubjects.map((cs) => {
        const subId = Number(cs.id);
        const isOptional =
          optionalIds.size > 0
            ? optionalIds.has(subId)
            : String(cs.subject_type || 'compulsory').toLowerCase() === 'optional';
        return {
          ...cs,
          enrolled: hasSpecificRecords ? enrolledIds.has(subId) : true,
          is_optional: isOptional,
        };
      });

      res.json({
        classId,
        sessionId,
        classSubjects,
        enrolledSubjectIds: hasSpecificRecords ? Array.from(enrolledIds) : classSubjects.map((cs) => Number(cs.id)),
        optionalSubjectIds: Array.from(optionalIds),
        subjects,
      });
    } catch (err) {
      console.error('Get student subjects failed:', err);
      res.status(500).json({ error: 'Failed to load student subjects.' });
    }
  });

  app.put('/api/org/students/:id/subjects', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const studentUserId = Number(req.params.id);
      const profile = await queryOne<{ class_id: number | null; session_id: number | null }>(
        'SELECT class_id, session_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
        [studentUserId, orgId]
      );
      if (!profile) {
        res.status(404).json({ error: 'Student profile not found.' });
        return;
      }

      const classId = req.body?.classId ? Number(req.body.classId) : profile.class_id;
      const sessionId = req.body?.sessionId ? Number(req.body.sessionId) : profile.session_id;

      if (!classId || !sessionId) {
        res.status(400).json({ error: 'Student must have an assigned class and academic session.' });
        return;
      }

      const subjectIds: number[] = Array.isArray(req.body?.subjectIds)
        ? req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
        : [];
      const optionalSubjectIds = new Set<number>(
        Array.isArray(req.body?.optionalSubjectIds)
          ? req.body.optionalSubjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
          : req.body?.optionalSubjectId
            ? [Number(req.body.optionalSubjectId)].filter((n) => Number.isInteger(n) && n > 0)
            : []
      );
      for (const optId of optionalSubjectIds) {
        if (!subjectIds.includes(optId)) subjectIds.push(optId);
      }

      // Validate subjects belong to the class
      const validClassSubjects = await queryAll<{ subject_id: number }>(
        'SELECT subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?',
        [classId, orgId]
      );
      const allowedSubjectIds = new Set(validClassSubjects.map((r) => r.subject_id));

      await withTransaction(async (tx) => {
        await execSql(
          'DELETE FROM student_subjects WHERE student_user_id = ? AND session_id = ? AND class_id = ? AND organization_id = ?',
          [studentUserId, sessionId, classId, orgId],
          tx
        );

        for (const sId of subjectIds) {
          if (allowedSubjectIds.has(sId)) {
            const isOpt = optionalSubjectIds.has(sId) ? 1 : 0;
            await execSql(
              `INSERT INTO student_subjects (organization_id, student_user_id, session_id, class_id, subject_id, is_optional, status)
               VALUES (?, ?, ?, ?, ?, ?, 'enrolled')`,
              [orgId, studentUserId, sessionId, classId, sId, isOpt],
              tx
            );
          }
        }
      });

      res.json({
        message: 'Student subjects updated successfully.',
        enrolledSubjectIds: subjectIds,
        optionalSubjectIds: Array.from(optionalSubjectIds),
      });
    } catch (err) {
      console.error('Update student subjects failed:', err);
      res.status(500).json({ error: 'Failed to update student subjects.' });
    }
  });

  app.get('/api/org/guardians', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const guardians = await queryAll(
        `SELECT u.id, u.full_name, u.email, u.status, u.created_at
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.organization_id = ? AND r.name = 'guardian'
         ORDER BY u.id DESC`,
        [orgId]
      );
      const links = await queryAll(
        `SELECT gl.*, stu.full_name as student_name, sp.student_code, c.name as class_name
         FROM guardian_links gl
         JOIN users stu ON stu.id = gl.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = stu.id
         LEFT JOIN classes c ON c.id = sp.class_id
         WHERE gl.organization_id = ?`,
        [orgId]
      );
      res.json({ guardians, links });
    } catch (err) {
      console.error('List guardians failed:', err);
      res.status(500).json({ error: 'Failed to load guardians.' });
    }
  });

  app.post('/api/org/guardian-links', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const guardianUserId = Number(req.body?.guardianUserId);
      const studentUserId = Number(req.body?.studentUserId);
      const relationship = sanitizeText(req.body?.relationship, 40) || 'Parent';
      const canViewResults = req.body?.canViewResults === false ? 0 : 1;
      const canViewPayments = req.body?.canViewPayments === false ? 0 : 1;

      const g = await queryOne('SELECT id FROM users WHERE id = ? AND organization_id = ?', [guardianUserId, orgId]);
      const s = await queryOne('SELECT id FROM users WHERE id = ? AND organization_id = ?', [studentUserId, orgId]);
      if (!g || !s) {
        res.status(400).json({ error: 'Guardian and student must belong to your institution.' });
        return;
      }

      await execSql(
        `INSERT INTO guardian_links (organization_id, guardian_user_id, student_user_id, relationship, can_view_results, can_view_payments)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(organization_id, guardian_user_id, student_user_id) DO UPDATE SET
           relationship = excluded.relationship,
           can_view_results = excluded.can_view_results,
           can_view_payments = excluded.can_view_payments`,
        [orgId, guardianUserId, studentUserId, relationship, canViewResults, canViewPayments]
      );

      res.status(201).json({ message: 'Guardian linked to student.' });
    } catch (err) {
      console.error('Guardian link failed:', err);
      res.status(500).json({ error: 'Failed to link guardian.' });
    }
  });

  // =========================================================================
  // STUDENT PROMOTION & PROGRESSION
  // =========================================================================

  app.get('/api/org/promotions', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;
      const studentUserId = req.query.studentUserId ? Number(req.query.studentUserId) : null;

      const batches = await queryAll(
        `SELECT pb.*,
                fs.name as from_session_name, ts.name as to_session_name,
                fc.name as from_class_name, tc.name as to_class_name,
                ex.name as examination_name,
                u.full_name as processed_by_name
         FROM promotion_batches pb
         JOIN academic_sessions fs ON fs.id = pb.from_session_id
         JOIN academic_sessions ts ON ts.id = pb.to_session_id
         JOIN classes fc ON fc.id = pb.from_class_id
         JOIN classes tc ON tc.id = pb.to_class_id
         LEFT JOIN examinations ex ON ex.id = pb.examination_id
         JOIN users u ON u.id = pb.processed_by_user_id
         WHERE pb.organization_id = ?
         ORDER BY pb.id DESC`,
        [orgId]
      );

      let recordSql = `
        SELECT pr.*,
               COALESCE(pr.from_session_id, pb.from_session_id) as from_session_id,
               COALESCE(pr.to_session_id, pb.to_session_id) as to_session_id,
               pb.status as batch_status,
               stu.full_name as student_name,
               sp.student_code,
               COALESCE(fs.name, bfs.name) as from_session_name,
               COALESCE(ts.name, bts.name) as to_session_name,
               fc.name as from_class_name,
               tc.name as to_class_name,
               fsec.name as from_section_name,
               tsec.name as to_section_name,
               COALESCE(ex.name, bex.name) as examination_name,
               COALESCE(proc.full_name, bproc.full_name) as processed_by_name
        FROM promotion_records pr
        JOIN promotion_batches pb ON pb.id = pr.batch_id
        JOIN users stu ON stu.id = pr.student_user_id
        LEFT JOIN student_profiles sp ON sp.user_id = pr.student_user_id AND sp.organization_id = pr.organization_id
        LEFT JOIN academic_sessions fs ON fs.id = pr.from_session_id
        LEFT JOIN academic_sessions bfs ON bfs.id = pb.from_session_id
        LEFT JOIN academic_sessions ts ON ts.id = pr.to_session_id
        LEFT JOIN academic_sessions bts ON bts.id = pb.to_session_id
        JOIN classes fc ON fc.id = pr.from_class_id
        JOIN classes tc ON tc.id = pr.to_class_id
        LEFT JOIN sections fsec ON fsec.id = pr.from_section_id
        LEFT JOIN sections tsec ON tsec.id = pr.to_section_id
        LEFT JOIN examinations ex ON ex.id = pr.examination_id
        LEFT JOIN examinations bex ON bex.id = pb.examination_id
        LEFT JOIN users proc ON proc.id = pr.processed_by_user_id
        LEFT JOIN users bproc ON bproc.id = pb.processed_by_user_id
        WHERE pr.organization_id = ? AND pb.status != 'reversed'
      `;
      const params: (string | number | null)[] = [orgId];
      if (sessionId) {
        recordSql += ' AND (pr.from_session_id = ? OR pr.to_session_id = ? OR pb.from_session_id = ? OR pb.to_session_id = ?)';
        params.push(sessionId, sessionId, sessionId, sessionId);
      }
      if (classId) {
        recordSql += ' AND (pr.from_class_id = ? OR pr.to_class_id = ?)';
        params.push(classId, classId);
      }
      if (studentUserId) {
        recordSql += ' AND pr.student_user_id = ?';
        params.push(studentUserId);
      }
      recordSql += ' ORDER BY pr.id DESC LIMIT 500';

      const records = await queryAll(recordSql, params);
      res.json({ batches, records });
    } catch (err) {
      console.error('List promotion batches failed:', err);
      res.status(500).json({ error: 'Failed to load promotion history.' });
    }
  });

  app.get('/api/org/promotions/promoted-list', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;
      const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

      if (req.query.sessionId && (!Number.isInteger(sessionId) || sessionId! <= 0)) {
        res.status(400).json({ error: 'Invalid sessionId parameter.' });
        return;
      }
      if (req.query.classId && (!Number.isInteger(classId) || classId! <= 0)) {
        res.status(400).json({ error: 'Invalid classId parameter.' });
        return;
      }
      if (req.query.sectionId && (!Number.isInteger(sectionId) || sectionId! <= 0)) {
        res.status(400).json({ error: 'Invalid sectionId parameter.' });
        return;
      }

      let sql = `
        SELECT pr.id,
               pr.student_user_id,
               stu.full_name as student_name,
               COALESCE(sp.student_code, '') as student_code,
               COALESCE(pr.from_session_id, pb.from_session_id) as from_session_id,
               COALESCE(pr.to_session_id, pb.to_session_id) as to_session_id,
               COALESCE(fs.name, bfs.name, '') as from_session_name,
               COALESCE(ts.name, bts.name, '') as to_session_name,
               pr.from_class_id,
               fc.name as from_class_name,
               pr.to_class_id,
               tc.name as to_class_name,
               pr.from_section_id,
               fsec.name as from_section_name,
               pr.to_section_id,
               tsec.name as to_section_name,
               COALESCE(pr.to_roll_number, '') as to_roll_number,
               pr.decision,
               pr.gpa,
               pr.grade,
               pr.percentage,
               pr.pass_fail,
               pr.is_override,
               pr.override_reason,
               COALESCE(proc.full_name, bproc.full_name, '') as processed_by_name,
               pr.created_at,
               pr.updated_at
        FROM promotion_records pr
        JOIN promotion_batches pb ON pb.id = pr.batch_id
        JOIN users stu ON stu.id = pr.student_user_id
        LEFT JOIN student_profiles sp ON sp.user_id = pr.student_user_id AND sp.organization_id = pr.organization_id
        LEFT JOIN academic_sessions fs ON fs.id = pr.from_session_id
        LEFT JOIN academic_sessions bfs ON bfs.id = pb.from_session_id
        LEFT JOIN academic_sessions ts ON ts.id = pr.to_session_id
        LEFT JOIN academic_sessions bts ON bts.id = pb.to_session_id
        JOIN classes fc ON fc.id = pr.from_class_id
        JOIN classes tc ON tc.id = pr.to_class_id
        LEFT JOIN sections fsec ON fsec.id = pr.from_section_id
        LEFT JOIN sections tsec ON tsec.id = pr.to_section_id
        LEFT JOIN users proc ON proc.id = pr.processed_by_user_id
        LEFT JOIN users bproc ON bproc.id = pb.processed_by_user_id
        WHERE pr.organization_id = ?
          AND pb.status != 'reversed'
          AND pr.decision = 'promoted'
      `;
      const params: Array<string | number | null> = [orgId];

      if (sessionId) {
        sql += ' AND COALESCE(pr.to_session_id, pb.to_session_id) = ?';
        params.push(sessionId);
      }
      if (classId) {
        sql += ' AND pr.to_class_id = ?';
        params.push(classId);
      }
      if (sectionId) {
        sql += ' AND pr.to_section_id = ?';
        params.push(sectionId);
      }

      sql += `
        ORDER BY COALESCE(ts.start_date, bts.start_date, '') DESC,
                 tc.class_order ASC,
                 tc.name ASC,
                 COALESCE(tsec.name, '') ASC,
                 CAST(COALESCE(NULLIF(pr.to_roll_number, ''), '999999') AS INTEGER) ASC,
                 stu.full_name ASC
      `;

      const [records, organization] = await Promise.all([
        queryAll(sql, params),
        queryOne('SELECT id, name, code, email, phone, address, logo_url FROM organizations WHERE id = ?', [orgId]),
      ]);

      res.json({ records, organization });
    } catch (err) {
      console.error('Load yearly promoted students list failed:', err);
      res.status(500).json({ error: 'Failed to load yearly promoted students list.' });
    }
  });

  app.get('/api/org/promotions/preview', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const fromSessionId = Number(req.query.fromSessionId);
      const toSessionId = req.query.toSessionId ? Number(req.query.toSessionId) : null;
      const fromClassId = Number(req.query.fromClassId);
      const examIdRaw = req.query.examId ?? req.query.examinationId;
      const examId = examIdRaw ? Number(examIdRaw) : null;
      const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

      if (!fromSessionId || !fromClassId) {
        res.status(400).json({ error: 'fromSessionId and fromClassId are required.' });
        return;
      }

      const [settings, sections, exams] = await Promise.all([
        getInstitutionSettings(orgId),
        queryAll<{ id: number; name: string }>(
          'SELECT id, name FROM sections WHERE organization_id = ? AND class_id = ? ORDER BY name ASC',
          [orgId, fromClassId]
        ),
        queryAll<{
          id: number;
          name: string;
          category: string;
          delivery_mode: string;
          approval_status: string;
          section_id: number | null;
        }>(
          `SELECT id, name, category, delivery_mode, approval_status, section_id
           FROM examinations
           WHERE organization_id = ? AND session_id = ? AND class_id = ?
           ORDER BY id DESC`,
          [orgId, fromSessionId, fromClassId]
        ),
      ]);

      const selectedExam = examId
        ? exams.find((ex) => Number(ex.id) === examId) || null
        : exams[0] || null;

      let rosterSql = `
        SELECT u.id as user_id,
               u.full_name,
               sp.student_code,
               sp.admission_number,
               COALESCE(se.roll_number, sp.roll_number) as roll_number,
               COALESCE(se.section_id, sp.section_id) as section_id,
               sec.name as section_name,
               sp.academic_status
        FROM users u
        JOIN student_profiles sp ON sp.user_id = u.id
        LEFT JOIN student_enrollments se
          ON se.student_user_id = u.id AND se.session_id = ? AND se.organization_id = ?
        LEFT JOIN sections sec
          ON sec.id = COALESCE(se.section_id, sp.section_id) AND sec.organization_id = u.organization_id
        WHERE u.organization_id = ?
          AND COALESCE(u.is_deleted, 0) = 0
          AND COALESCE(sp.is_archived, 0) = 0
          AND u.status = 'active'
          AND (
            se.class_id = ?
            OR (se.id IS NULL AND sp.class_id = ? AND (sp.session_id IS NULL OR sp.session_id = ?))
          )
      `;
      const rosterParams: (string | number | null)[] = [
        fromSessionId,
        orgId,
        orgId,
        fromClassId,
        fromClassId,
        fromSessionId,
      ];
      if (sectionId) {
        rosterSql += ' AND COALESCE(se.section_id, sp.section_id) = ?';
        rosterParams.push(sectionId);
      }
      rosterSql += ' ORDER BY CAST(COALESCE(se.roll_number, sp.roll_number) AS INTEGER) ASC, u.full_name ASC';

      const students = await queryAll<{
        user_id: number;
        full_name: string;
        student_code: string;
        admission_number: string;
        roll_number: string;
        section_id: number | null;
        section_name: string | null;
        academic_status: string;
      }>(rosterSql, rosterParams);

      const targetExamId = selectedExam ? Number(selectedExam.id) : null;
      const results = targetExamId
        ? await queryAll<{
            student_user_id: number;
            total_obtained: number;
            total_full: number;
            percentage: number;
            gpa: number;
            grade: string;
            pass_fail: string;
            failed_subject_count: number;
            merit_rank: number | null;
            generated_roll_number: string;
            status: string;
          }>(
            `SELECT student_user_id, total_obtained, total_full, percentage, gpa, grade, pass_fail, failed_subject_count, merit_rank, generated_roll_number, status
             FROM results
             WHERE examination_id = ? AND organization_id = ?`,
            [targetExamId, orgId]
          )
        : [];

      const resultMap = new Map(results.map((r) => [Number(r.student_user_id), r]));
      const rules = settings.promotionRules;

      // Compute rank-based roll order for passed students when exam is selected/published
      const passedSorted = [...results]
        .filter((r) => r.pass_fail === 'Pass')
        .sort(
          (a, b) =>
            Number(a.merit_rank ?? 999999) - Number(b.merit_rank ?? 999999) ||
            Number(b.total_obtained) - Number(a.total_obtained) ||
            Number(b.gpa) - Number(a.gpa)
        );
      const passedRankRollMap = new Map<number, string>();
      passedSorted.forEach((r, idx) => {
        const gen = String(r.generated_roll_number || '').trim();
        passedRankRollMap.set(Number(r.student_user_id), gen || String(idx + 1));
      });

      const existingPromotions = toSessionId
        ? await queryAll<{
            id: number;
            student_user_id: number;
            decision: string;
            to_class_id: number;
            to_class_name: string;
            to_section_id: number | null;
            to_roll_number: string;
          }>(
            `SELECT pr.id, pr.student_user_id, pr.decision, pr.to_class_id, tc.name as to_class_name, pr.to_section_id, pr.to_roll_number
             FROM promotion_records pr
             JOIN promotion_batches pb ON pb.id = pr.batch_id
             JOIN classes tc ON tc.id = pr.to_class_id
             WHERE pr.organization_id = ?
               AND COALESCE(pr.from_session_id, pb.from_session_id) = ?
               AND COALESCE(pr.to_session_id, pb.to_session_id) = ?
               AND pb.status != 'reversed'`,
            [orgId, fromSessionId, toSessionId]
          )
        : [];
      const existingPromoMap = new Map(existingPromotions.map((p) => [Number(p.student_user_id), p]));

      const preview = students.map((s) => {
        const resRow = resultMap.get(Number(s.user_id));
        const existingPromotion = existingPromoMap.get(Number(s.user_id)) || null;
        let eligible = false;
        let eligibilityReason = 'No examination result recorded';

        if (!selectedExam) {
          eligible = true;
          eligibilityReason = 'No examination selected for rule validation';
        } else if (!resRow) {
          eligible = false;
          eligibilityReason = 'Result not recorded for selected examination';
        } else if (rules.requirePublishedExam && selectedExam.approval_status !== 'published') {
          eligible = false;
          eligibilityReason = 'Examination results must be published first';
        } else {
          const pct = Number(resRow.percentage || 0);
          const gpa = Number(resRow.gpa || 0);
          const failedCount = Number(resRow.failed_subject_count || 0);
          const passFailOk = resRow.pass_fail === 'Pass' || (rules.allowWithFailedSubjects && failedCount <= rules.maxFailedSubjects);

          if (!passFailOk) {
            eligible = false;
            eligibilityReason = `Failed ${failedCount > 0 ? `${failedCount} subject(s)` : 'examination'}`;
          } else if (gpa < rules.minGpa) {
            eligible = false;
            eligibilityReason = `GPA ${gpa.toFixed(2)} below minimum ${rules.minGpa.toFixed(2)}`;
          } else if (pct < rules.minPercentage) {
            eligible = false;
            eligibilityReason = `${pct.toFixed(1)}% below minimum ${rules.minPercentage}%`;
          } else {
            eligible = true;
            eligibilityReason = 'Meets exam promotion criteria';
          }
        }

        const suggestedDecision = selectedExam
          ? (eligible ? 'promoted' : 'repeated')
          : 'promoted';

        const generatedRoll = String(resRow?.generated_roll_number || '').trim();
        const suggestedRoll =
          generatedRoll ||
          (selectedExam?.approval_status === 'published' && resRow?.pass_fail === 'Pass'
            ? passedRankRollMap.get(Number(s.user_id)) || s.roll_number || ''
            : s.roll_number || '');

        return {
          ...s,
          student_user_id: Number(s.user_id),
          total_obtained: resRow ? Number(resRow.total_obtained) : null,
          total_full: resRow ? Number(resRow.total_full) : null,
          percentage: resRow ? Number(resRow.percentage) : null,
          gpa: resRow ? Number(resRow.gpa) : null,
          grade: resRow?.grade || '—',
          passFail: resRow?.pass_fail || 'No Result',
          failedSubjectCount: resRow ? Number(resRow.failed_subject_count || 0) : 0,
          resultStatus: resRow?.status || 'none',
          merit_rank: resRow?.merit_rank ?? null,
          generated_roll_number: generatedRoll,
          suggested_roll_number: suggestedRoll,
          eligible,
          eligibilityReason,
          suggestedDecision,
          existingPromotion,
        };
      });

      res.json({
        students: preview,
        exams,
        sections,
        promotionRules: rules,
        selectedExam,
      });
    } catch (err) {
      console.error('Promotion preview failed:', err);
      res.status(500).json({ error: 'Failed to preview promotion list.' });
    }
  });

  app.post('/api/org/promotions/execute', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const fromSessionId = Number(req.body?.fromSessionId);
      const toSessionId = Number(req.body?.toSessionId);
      const fromClassId = Number(req.body?.fromClassId);
      const toClassId = Number(req.body?.toClassId);
      const examinationId = req.body?.examinationId ? Number(req.body.examinationId) : null;
      const batchNotes = sanitizeText(req.body?.batchNotes, 300);
      const decisions = Array.isArray(req.body?.decisions) ? req.body.decisions : [];

      if (!fromSessionId || !toSessionId || !fromClassId || !toClassId || fromSessionId === toSessionId || decisions.length === 0) {
        res.status(400).json({ error: 'Valid source/target sessions, classes, and student decisions are required.' });
        return;
      }

      const [fs, ts, fc, tc] = await Promise.all([
        queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [fromSessionId, orgId]),
        queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [toSessionId, orgId]),
        queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [fromClassId, orgId]),
        queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [toClassId, orgId]),
      ]);
      if (!fs || !ts || !fc || !tc) {
        res.status(403).json({ error: 'Sessions and classes must belong to your institution.' });
        return;
      }

      let selectedExam: { id: number; approval_status: string } | null = null;
      if (examinationId) {
        selectedExam =
          (await queryOne<{ id: number; approval_status: string }>(
            'SELECT id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
            [examinationId, orgId]
          )) ?? null;
        if (!selectedExam) {
          res.status(404).json({ error: 'Selected examination not found.' });
          return;
        }
      }

      const settings = await getInstitutionSettings(orgId);
      const rules = settings.promotionRules;

      const allOrgClasses = await queryAll<{ id: number }>('SELECT id FROM classes WHERE organization_id = ?', [orgId]);
      const validClassIds = new Set(allOrgClasses.map((c) => Number(c.id)));
      const allOrgSections = await queryAll<{ id: number; class_id: number }>(
        'SELECT id, class_id FROM sections WHERE organization_id = ?',
        [orgId]
      );
      const sectionClassMap = new Map(allOrgSections.map((s) => [Number(s.id), Number(s.class_id)]));

      const examResults = selectedExam
        ? await queryAll<{
            student_user_id: number;
            total_obtained: number;
            percentage: number;
            gpa: number;
            grade: string;
            pass_fail: string;
            failed_subject_count: number;
          }>(
            `SELECT student_user_id, total_obtained, percentage, gpa, grade, pass_fail, failed_subject_count
             FROM results
             WHERE examination_id = ? AND organization_id = ?`,
            [selectedExam.id, orgId]
          )
        : [];
      const resultMap = new Map(examResults.map((r) => [Number(r.student_user_id), r]));

      const seenIds = new Set<number>();
      const uniqueDecisions: typeof decisions = [];
      for (const item of decisions) {
        const sid = Number(item?.studentUserId);
        if (!sid || seenIds.has(sid)) continue;
        seenIds.add(sid);
        uniqueDecisions.push(item);
      }

      const existingActiveRows = await queryAll<{ student_user_id: number }>(
        `SELECT pr.student_user_id
         FROM promotion_records pr
         JOIN promotion_batches pb ON pb.id = pr.batch_id
         WHERE pr.organization_id = ?
           AND COALESCE(pr.from_session_id, pb.from_session_id) = ?
           AND COALESCE(pr.to_session_id, pb.to_session_id) = ?
           AND pb.status != 'reversed'`,
        [orgId, fromSessionId, toSessionId]
      );
      const alreadyPromotedSet = new Set(existingActiveRows.map((r) => Number(r.student_user_id)));

      const pendingDecisions = uniqueDecisions.filter(
        (item: Record<string, unknown>) => !alreadyPromotedSet.has(Number(item.studentUserId))
      );
      const skippedCount = uniqueDecisions.length - pendingDecisions.length;

      if (pendingDecisions.length === 0) {
        res.status(409).json({
          error:
            'Selected students already have a promotion record for this session transition. Use the Edit button in Promotion History to update an existing decision.',
        });
        return;
      }

      // Validate overrides before running transaction
      for (const item of pendingDecisions) {
        const studentUserId = Number(item.studentUserId);
        const decision = ['promoted', 'repeated', 'graduated', 'transferred', 'withdrawn'].includes(item.decision)
          ? String(item.decision)
          : 'promoted';
        const overrideReason = sanitizeText(item.overrideReason, 240);
        const targetClassId =
          decision === 'promoted'
            ? (item.toClassId ? Number(item.toClassId) : toClassId)
            : fromClassId;
        if (!validClassIds.has(targetClassId)) {
          res.status(400).json({ error: 'Target promotion class does not belong to your institution.' });
          return;
        }
        if (item.toSectionId) {
          const secClassId = sectionClassMap.get(Number(item.toSectionId));
          if (!secClassId || secClassId !== targetClassId) {
            res.status(400).json({ error: 'Selected target section does not belong to the target class.' });
            return;
          }
        }
        if (selectedExam && decision === 'promoted') {
          const resRow = resultMap.get(studentUserId);
          let eligible = false;
          if (resRow) {
            const pct = Number(resRow.percentage || 0);
            const gpa = Number(resRow.gpa || 0);
            const failedCount = Number(resRow.failed_subject_count || 0);
            const passFailOk = resRow.pass_fail === 'Pass' || (rules.allowWithFailedSubjects && failedCount <= rules.maxFailedSubjects);
            eligible = passFailOk && gpa >= rules.minGpa && pct >= rules.minPercentage && (!rules.requirePublishedExam || selectedExam.approval_status === 'published');
          }
          if (!eligible && overrideReason.length < 3) {
            res.status(400).json({
              error: 'Promoting an ineligible or failed student requires an authorization override reason (minimum 3 characters).',
            });
            return;
          }
        }
      }

      const summary = await withTransaction(async (tx) => {
        let promoted = 0;
        let repeated = 0;

        const batchRes = await execSql(
          `INSERT INTO promotion_batches (organization_id, from_session_id, to_session_id, from_class_id, to_class_id, examination_id, batch_notes, processed_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [orgId, fromSessionId, toSessionId, fromClassId, toClassId, selectedExam?.id ?? null, batchNotes, req.user!.id],
          tx
        );
        const batchId = batchRes.lastInsertRowid;

        for (const item of pendingDecisions) {
          const studentUserId = Number(item.studentUserId);
          const decision = ['promoted', 'repeated', 'graduated', 'transferred', 'withdrawn'].includes(item.decision)
            ? String(item.decision)
            : 'promoted';
          const customToClassId = decision === 'promoted' && item.toClassId ? Number(item.toClassId) : null;
          const targetClassId = decision === 'promoted' ? (customToClassId || toClassId) : fromClassId;
          const targetSectionId = item.toSectionId ? Number(item.toSectionId) : null;
          const overrideReason = sanitizeText(item.overrideReason, 240);

          if (decision === 'promoted') promoted++;
          else repeated++;

          const sp = await queryOne<{ roll_number: string; section_id: number | null }>(
            'SELECT roll_number, section_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
            [studentUserId, orgId],
            tx
          );
          if (!sp) continue;

          const fromEnroll = await queryOne<{ section_id: number | null; roll_number: string }>(
            'SELECT section_id, roll_number FROM student_enrollments WHERE organization_id = ? AND student_user_id = ? AND session_id = ?',
            [orgId, studentUserId, fromSessionId],
            tx
          );

          const fromSectionId = fromEnroll?.section_id ?? sp.section_id ?? null;
          const prevRoll = fromEnroll?.roll_number || sp.roll_number || '';
          const nextRoll = sanitizeText(item.toRollNumber, 20) || prevRoll;

          const resRow = resultMap.get(studentUserId);
          let isOverride = 0;
          if (selectedExam && decision === 'promoted') {
            let eligible = false;
            if (resRow) {
              const pct = Number(resRow.percentage || 0);
              const gpa = Number(resRow.gpa || 0);
              const failedCount = Number(resRow.failed_subject_count || 0);
              const passFailOk = resRow.pass_fail === 'Pass' || (rules.allowWithFailedSubjects && failedCount <= rules.maxFailedSubjects);
              eligible = passFailOk && gpa >= rules.minGpa && pct >= rules.minPercentage && (!rules.requirePublishedExam || selectedExam.approval_status === 'published');
            }
            if (!eligible) isOverride = 1;
          }

          // Mark previous session enrollment status WITHOUT altering historical marks/results
          await execSql(
            `INSERT INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(organization_id, student_user_id, session_id) DO UPDATE SET status = excluded.status`,
            [orgId, studentUserId, fromSessionId, fromClassId, fromSectionId, prevRoll, decision],
            tx
          );

          // ONLY promoted students move to toSessionId/targetClassId;
          // repeated (failed) students MUST remain in their previous class and academic session.
          const finalSectionForRecord =
            decision === 'promoted'
              ? targetSectionId
              : decision === 'repeated'
                ? fromSectionId
                : (targetSectionId ?? fromSectionId);
          const finalRollForRecord = decision === 'promoted' ? nextRoll : prevRoll;

          if (decision === 'promoted') {
            await execSql(
              `INSERT INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
               VALUES (?, ?, ?, ?, ?, ?, 'active')
               ON CONFLICT(organization_id, student_user_id, session_id) DO UPDATE SET
                 class_id = excluded.class_id,
                 section_id = excluded.section_id,
                 roll_number = excluded.roll_number,
                 status = 'active'`,
              [orgId, studentUserId, toSessionId, targetClassId, finalSectionForRecord, finalRollForRecord],
              tx
            );
            await execSql(
              `UPDATE student_profiles
               SET session_id = ?, class_id = ?, section_id = ?, roll_number = ?, academic_status = 'active'
               WHERE user_id = ? AND organization_id = ?`,
              [toSessionId, targetClassId, finalSectionForRecord, finalRollForRecord, studentUserId, orgId],
              tx
            );

            // Assign target class subjects under new session and class, preserving previous history
            const targetSubjectsToAssign: number[] = Array.isArray(item.subjectIds) && item.subjectIds.length > 0
              ? item.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
              : (Array.isArray(req.body?.toClassSubjectIds) && req.body.toClassSubjectIds.length > 0
                  ? req.body.toClassSubjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
                  : []);

            let finalTargetSubjIds = targetSubjectsToAssign;
            if (finalTargetSubjIds.length === 0) {
              const defaultTargetSubjs = await queryAll<{ subject_id: number }>(
                'SELECT subject_id FROM class_subjects WHERE class_id = ? AND organization_id = ?',
                [targetClassId, orgId],
                tx
              );
              finalTargetSubjIds = defaultTargetSubjs.map((r) => r.subject_id);
            }

            for (const sId of finalTargetSubjIds) {
              await execSql(
                `INSERT OR IGNORE INTO student_subjects (organization_id, student_user_id, session_id, class_id, subject_id, status)
                 VALUES (?, ?, ?, ?, ?, 'enrolled')`,
                [orgId, studentUserId, toSessionId, targetClassId, sId],
                tx
              );
            }
          } else if (decision === 'repeated') {
            await execSql(
              `UPDATE student_profiles
               SET session_id = ?, class_id = ?, section_id = ?, roll_number = ?, academic_status = 'active'
               WHERE user_id = ? AND organization_id = ?`,
              [fromSessionId, fromClassId, fromSectionId, prevRoll, studentUserId, orgId],
              tx
            );
          } else {
            await execSql(
              `UPDATE student_profiles
               SET session_id = ?, class_id = ?, section_id = ?, academic_status = ?
               WHERE user_id = ? AND organization_id = ?`,
              [fromSessionId, fromClassId, fromSectionId, decision, studentUserId, orgId],
              tx
            );
          }

          await execSql(
            `INSERT INTO promotion_records (
               organization_id, batch_id, student_user_id, from_session_id, to_session_id,
               from_class_id, to_class_id, from_section_id, to_section_id, to_roll_number,
               examination_id, total_obtained, percentage, gpa, grade, pass_fail,
               decision, is_override, override_reason, processed_by_user_id, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(organization_id, student_user_id, from_session_id, to_session_id) DO UPDATE SET
               batch_id = excluded.batch_id,
               from_class_id = excluded.from_class_id,
               to_class_id = excluded.to_class_id,
               from_section_id = excluded.from_section_id,
               to_section_id = excluded.to_section_id,
               to_roll_number = excluded.to_roll_number,
               examination_id = excluded.examination_id,
               total_obtained = excluded.total_obtained,
               percentage = excluded.percentage,
               gpa = excluded.gpa,
               grade = excluded.grade,
               pass_fail = excluded.pass_fail,
               decision = excluded.decision,
               is_override = excluded.is_override,
               override_reason = excluded.override_reason,
               processed_by_user_id = excluded.processed_by_user_id,
               updated_at = datetime('now')`,
            [
              orgId,
              batchId,
              studentUserId,
              fromSessionId,
              toSessionId,
              fromClassId,
              targetClassId,
              fromSectionId,
              finalSectionForRecord,
              finalRollForRecord,
              selectedExam?.id ?? null,
              resRow ? Number(resRow.total_obtained) : null,
              resRow ? Number(resRow.percentage) : null,
              resRow ? Number(resRow.gpa) : null,
              resRow?.grade || '',
              resRow?.pass_fail || '',
              decision,
              isOverride,
              overrideReason,
              req.user!.id,
            ],
            tx
          );
        }

        await execSql(
          'UPDATE promotion_batches SET total_promoted = ?, total_repeated = ? WHERE id = ?',
          [promoted, repeated, batchId],
          tx
        );

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'CREATE',
          module: 'Promotion',
          entityType: 'PromotionBatch',
          entityId: batchId,
          fieldName: 'batch_execution',
          previousValue: '',
          newValue: `promoted:${promoted},repeated:${repeated},skipped:${skippedCount},exam:${selectedExam?.id ?? 'none'}`,
          reason: batchNotes || 'Exam-based session promotion batch',
        }, tx);

        return { batchId, promoted, repeated, skippedCount };
      });

      const skippedSuffix = summary.skippedCount > 0
        ? ` (${summary.skippedCount} already processed student(s) skipped — use Edit to modify existing decisions.)`
        : '';
      res.status(201).json({
        ...summary,
        message: `Promotion processed: ${summary.promoted} promoted, ${summary.repeated} repeated/retained.${skippedSuffix}`,
      });
    } catch (err) {
      console.error('Promotion failed:', err);
      res.status(500).json({ error: 'Failed to process promotion batch.' });
    }
  });

  app.put('/api/org/promotions/records/:recordId', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const recordId = Number(req.params.recordId);
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid promotion record ID.' });
        return;
      }

      const existing = await queryOne<{
        id: number;
        batch_id: number;
        student_user_id: number;
        from_session_id: number;
        to_session_id: number;
        from_class_id: number;
        to_class_id: number;
        from_section_id: number | null;
        to_section_id: number | null;
        to_roll_number: string;
        examination_id: number | null;
        percentage: number | null;
        gpa: number | null;
        pass_fail: string;
        decision: string;
        override_reason: string;
        batch_status: string;
        student_name: string;
      }>(
        `SELECT pr.*,
                COALESCE(pr.from_session_id, pb.from_session_id) as from_session_id,
                COALESCE(pr.to_session_id, pb.to_session_id) as to_session_id,
                COALESCE(pr.examination_id, pb.examination_id) as examination_id,
                pb.status as batch_status,
                u.full_name as student_name
         FROM promotion_records pr
         JOIN promotion_batches pb ON pb.id = pr.batch_id
         JOIN users u ON u.id = pr.student_user_id
         WHERE pr.id = ? AND pr.organization_id = ?`,
        [recordId, orgId]
      );

      if (!existing) {
        res.status(404).json({ error: 'Promotion record not found.' });
        return;
      }
      if (existing.batch_status === 'reversed') {
        res.status(400).json({ error: 'Cannot edit a promotion record from a reversed batch.' });
        return;
      }

      const nextDecision = ['promoted', 'repeated', 'graduated', 'transferred', 'withdrawn'].includes(req.body?.decision)
        ? String(req.body.decision)
        : '';
      if (!nextDecision) {
        res.status(400).json({ error: 'Valid promotion decision is required.' });
        return;
      }

      const requestedToClassId = req.body?.toClassId ? Number(req.body.toClassId) : existing.to_class_id;
      const targetClassId = nextDecision === 'promoted' ? requestedToClassId : existing.from_class_id;
      const targetSectionId =
        req.body?.toSectionId !== undefined && req.body?.toSectionId !== '' && req.body?.toSectionId !== null
          ? Number(req.body.toSectionId)
          : null;
      const nextRoll = sanitizeText(req.body?.toRollNumber, 20) || existing.to_roll_number || '';
      const overrideReason = sanitizeText(req.body?.overrideReason ?? existing.override_reason, 240);

      const clsCheck = await queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [targetClassId, orgId]);
      if (!clsCheck) {
        res.status(400).json({ error: 'Target class does not belong to your institution.' });
        return;
      }

      if (targetSectionId) {
        const secCheck = await queryOne(
          'SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?',
          [targetSectionId, targetClassId, orgId]
        );
        if (!secCheck) {
          res.status(400).json({ error: 'Selected section does not belong to the target class.' });
          return;
        }
      }

      let isOverride = 0;
      if (existing.examination_id && nextDecision === 'promoted') {
        const [settings, examRow, resRow] = await Promise.all([
          getInstitutionSettings(orgId),
          queryOne<{ approval_status: string }>('SELECT approval_status FROM examinations WHERE id = ?', [existing.examination_id]),
          queryOne<{ percentage: number; gpa: number; pass_fail: string; failed_subject_count: number }>(
            'SELECT percentage, gpa, pass_fail, failed_subject_count FROM results WHERE examination_id = ? AND student_user_id = ? AND organization_id = ?',
            [existing.examination_id, existing.student_user_id, orgId]
          ),
        ]);
        const rules = settings.promotionRules;
        let eligible = false;
        if (resRow) {
          const pct = Number(resRow.percentage || 0);
          const gpa = Number(resRow.gpa || 0);
          const failedCount = Number(resRow.failed_subject_count || 0);
          const passFailOk =
            resRow.pass_fail === 'Pass' ||
            (rules.allowWithFailedSubjects && failedCount <= rules.maxFailedSubjects);
          eligible =
            passFailOk &&
            gpa >= rules.minGpa &&
            pct >= rules.minPercentage &&
            (!rules.requirePublishedExam || examRow?.approval_status === 'published');
        }
        if (!eligible) {
          if (overrideReason.length < 3) {
            res.status(400).json({
              error: 'Promoting an ineligible or failed student requires an authorization override reason (minimum 3 characters).',
            });
            return;
          }
          isOverride = 1;
        }
      }

      await withTransaction(async (tx) => {
        const fromEnroll = await queryOne<{ section_id: number | null; roll_number: string }>(
          'SELECT section_id, roll_number FROM student_enrollments WHERE organization_id = ? AND student_user_id = ? AND session_id = ?',
          [orgId, existing.student_user_id, existing.from_session_id],
          tx
        );

        const finalSectionForNew =
          nextDecision === 'promoted'
            ? targetSectionId
            : nextDecision === 'repeated'
              ? (fromEnroll?.section_id ?? existing.from_section_id ?? null)
              : (targetSectionId ?? existing.from_section_id);
        const finalRollForRecord =
          nextDecision === 'promoted'
            ? nextRoll
            : nextDecision === 'repeated'
              ? (fromEnroll?.roll_number || nextRoll)
              : nextRoll;

        await execSql(
          `UPDATE promotion_records
           SET decision = ?,
               to_class_id = ?,
               to_section_id = ?,
               to_roll_number = ?,
               is_override = ?,
               override_reason = ?,
               processed_by_user_id = ?,
               updated_at = datetime('now')
           WHERE id = ? AND organization_id = ?`,
          [
            nextDecision,
            targetClassId,
            finalSectionForNew,
            finalRollForRecord,
            isOverride,
            nextDecision === 'promoted' ? overrideReason : '',
            req.user!.id,
            recordId,
            orgId,
          ],
          tx
        );

        await execSql(
          `INSERT INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(organization_id, student_user_id, session_id) DO UPDATE SET status = excluded.status`,
          [
            orgId,
            existing.student_user_id,
            existing.from_session_id,
            existing.from_class_id,
            fromEnroll?.section_id ?? existing.from_section_id ?? null,
            fromEnroll?.roll_number || finalRollForRecord,
            nextDecision,
          ],
          tx
        );

        if (nextDecision === 'promoted') {
          await execSql(
            `INSERT INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
             VALUES (?, ?, ?, ?, ?, ?, 'active')
             ON CONFLICT(organization_id, student_user_id, session_id) DO UPDATE SET
               class_id = excluded.class_id,
               section_id = excluded.section_id,
               roll_number = excluded.roll_number,
               status = 'active'`,
            [orgId, existing.student_user_id, existing.to_session_id, targetClassId, finalSectionForNew, finalRollForRecord],
            tx
          );
          await execSql(
            `UPDATE student_profiles
             SET session_id = ?, class_id = ?, section_id = ?, roll_number = ?, academic_status = 'active'
             WHERE user_id = ? AND organization_id = ?`,
            [existing.to_session_id, targetClassId, finalSectionForNew, finalRollForRecord, existing.student_user_id, orgId],
            tx
          );
        } else if (nextDecision === 'repeated') {
          await execSql(
            'DELETE FROM student_enrollments WHERE organization_id = ? AND student_user_id = ? AND session_id = ?',
            [orgId, existing.student_user_id, existing.to_session_id],
            tx
          );
          await execSql(
            `UPDATE student_profiles
             SET session_id = ?, class_id = ?, section_id = ?, roll_number = ?, academic_status = 'active'
             WHERE user_id = ? AND organization_id = ?`,
            [
              existing.from_session_id,
              existing.from_class_id,
              fromEnroll?.section_id ?? existing.from_section_id ?? null,
              finalRollForRecord,
              existing.student_user_id,
              orgId,
            ],
            tx
          );
        } else {
          await execSql(
            'DELETE FROM student_enrollments WHERE organization_id = ? AND student_user_id = ? AND session_id = ?',
            [orgId, existing.student_user_id, existing.to_session_id],
            tx
          );
          await execSql(
            `UPDATE student_profiles
             SET session_id = ?, class_id = ?, section_id = ?, academic_status = ?
             WHERE user_id = ? AND organization_id = ?`,
            [existing.from_session_id, existing.from_class_id, existing.from_section_id ?? null, nextDecision, existing.student_user_id, orgId],
            tx
          );
        }

        const counts = await queryOne<{ promoted_cnt: number; repeated_cnt: number }>(
          `SELECT
             SUM(CASE WHEN decision = 'promoted' THEN 1 ELSE 0 END) as promoted_cnt,
             SUM(CASE WHEN decision != 'promoted' THEN 1 ELSE 0 END) as repeated_cnt
           FROM promotion_records
           WHERE batch_id = ? AND organization_id = ?`,
          [existing.batch_id, orgId],
          tx
        );
        await execSql(
          'UPDATE promotion_batches SET total_promoted = ?, total_repeated = ? WHERE id = ?',
          [Number(counts?.promoted_cnt || 0), Number(counts?.repeated_cnt || 0), existing.batch_id],
          tx
        );

        await logAuditEvent(
          {
            organizationId: orgId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Promotion',
            entityType: 'PromotionRecord',
            entityId: recordId,
            entityLabel: existing.student_name,
            fieldName: 'decision',
            previousValue: `${existing.decision} (class:${existing.to_class_id})`,
            newValue: `${nextDecision} (class:${targetClassId})`,
            reason: overrideReason || 'Admin edited promotion decision',
            ipAddress: getClientIp(req),
          },
          tx
        );
      });

      res.json({ message: `Updated promotion decision for ${existing.student_name} to ${nextDecision}.` });
    } catch (err) {
      console.error('Update promotion record failed:', err);
      res.status(500).json({ error: 'Failed to update promotion record.' });
    }
  });

  app.post('/api/org/promotions/:batchId/reverse', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const batchId = Number(req.params.batchId);
      const batch = await queryOne<{
        id: number;
        from_session_id: number;
        to_session_id: number;
        from_class_id: number;
        status: string;
      }>('SELECT * FROM promotion_batches WHERE id = ? AND organization_id = ?', [batchId, orgId]);
      if (!batch || batch.status === 'reversed') {
        res.status(400).json({ error: 'Promotion batch not found or already reversed.' });
        return;
      }

      const records = await queryAll<{ student_user_id: number; from_class_id: number; from_section_id: number | null }>(
        'SELECT student_user_id, from_class_id, from_section_id FROM promotion_records WHERE batch_id = ? AND organization_id = ?',
        [batchId, orgId]
      );

      await withTransaction(async (tx) => {
        for (const r of records) {
          await execSql(
            'DELETE FROM student_enrollments WHERE organization_id = ? AND student_user_id = ? AND session_id = ?',
            [orgId, r.student_user_id, batch.to_session_id],
            tx
          );
          await execSql(
            "UPDATE student_enrollments SET status = 'active' WHERE organization_id = ? AND student_user_id = ? AND session_id = ?",
            [orgId, r.student_user_id, batch.from_session_id],
            tx
          );
          await execSql(
            `UPDATE student_profiles
             SET session_id = ?, class_id = ?, section_id = ?, academic_status = 'active'
             WHERE user_id = ? AND organization_id = ?`,
            [batch.from_session_id, r.from_class_id, r.from_section_id ?? null, r.student_user_id, orgId],
            tx
          );
        }
        await execSql("UPDATE promotion_batches SET status = 'reversed' WHERE id = ?", [batchId], tx);
        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'REVERSE',
          module: 'Promotion',
          entityType: 'PromotionBatch',
          entityId: batchId,
          fieldName: 'status',
          previousValue: 'completed',
          newValue: 'reversed',
          reason: sanitizeText(req.body?.reason, 160) || 'Admin reversal',
        }, tx);
      });

      res.json({ message: 'Promotion batch reversed with audit trail.' });
    } catch (err) {
      console.error('Reverse promotion failed:', err);
      res.status(500).json({ error: 'Failed to reverse promotion batch.' });
    }
  });

  // =========================================================================
  // NOTICES, ACTIVITY LOGS & APPEND-ONLY AUDIT LOGS
  // =========================================================================

  app.get('/api/org/notices', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.json({ notices: [] });
        return;
      }
      const isAdminOrAccountant = hasRole(req.user, 'org_owner', 'org_admin', 'academic_admin', 'accountant');
      const isTeacher = hasRole(req.user, 'teacher');
      const isStudent = hasRole(req.user, 'student');
      const isGuardian = hasRole(req.user, 'guardian');
      const notices = await queryAll(
        `SELECT n.*, u.full_name as author_name, c.name as class_name
         FROM notices n
         LEFT JOIN users u ON u.id = n.published_by_user_id
         LEFT JOIN classes c ON c.id = n.target_class_id
         WHERE n.organization_id = ?
           AND (
             ? = 1
             OR n.target_audience = 'all'
             OR (? = 1 AND n.target_audience = 'teachers')
             OR (? = 1 AND n.target_audience IN ('students', 'class'))
             OR (? = 1 AND n.target_audience = 'guardians')
           )
         ORDER BY n.id DESC`,
        [orgId, isAdminOrAccountant ? 1 : 0, isTeacher ? 1 : 0, isStudent ? 1 : 0, isGuardian ? 1 : 0]
      );
      res.json({ notices });
    } catch (err) {
      console.error('List notices failed:', err);
      res.status(500).json({ error: 'Failed to load notices.' });
    }
  });

  app.post('/api/org/notices', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const title = sanitizeText(req.body?.title, 160);
      const content = sanitizeText(req.body?.content, 2000);
      const noticeType = sanitizeText(req.body?.noticeType, 30) || 'general';
      const targetAudience = sanitizeText(req.body?.targetAudience, 30) || 'all';
      const targetClassId = req.body?.targetClassId ? Number(req.body.targetClassId) : null;

      if (!title || !content) {
        res.status(400).json({ error: 'Notice title and content are required.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO notices (organization_id, title, content, notice_type, target_audience, target_class_id, published_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [orgId, title, content, noticeType, targetAudience, targetClassId, req.user!.id]
      );
      res.status(201).json({ notice: await queryOne('SELECT * FROM notices WHERE id = ?', [info.lastInsertRowid]), message: 'Notice published.' });
    } catch (err) {
      console.error('Create notice failed:', err);
      res.status(500).json({ error: 'Failed to publish notice.' });
    }
  });

  app.delete('/api/org/notices/:id', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      await execSql('DELETE FROM notices WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Notice deleted.' });
    } catch (err) {
      console.error('Delete notice failed:', err);
      res.status(500).json({ error: 'Failed to delete notice.' });
    }
  });

  app.get('/api/org/logs', requireAuth, requireRole([...ORG_ADMIN_ROLES, 'academic_admin']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const search = sanitizeText(req.query.search, 120).toLowerCase();
      const moduleFilter = sanitizeText(req.query.module, 40);
      const actionFilter = sanitizeText(req.query.actionType, 30);
      const specificDate = sanitizeText(req.query.specificDate, 20);
      const dateFrom = sanitizeText(req.query.dateFrom, 20);
      const dateTo = sanitizeText(req.query.dateTo, 20);

      let auditWhere = 'WHERE organization_id = ?';
      const auditParams: Array<string | number> = [orgId];
      let actWhere = 'WHERE organization_id = ?';
      const actParams: Array<string | number> = [orgId];

      if (!ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'academic_admin')) {
        auditWhere += " AND module IN ('Academic', 'Examination', 'Result', 'Promotion', 'Student', 'Branding')";
      }

      if (search) {
        auditWhere +=
          " AND (LOWER(entity_id) LIKE ? OR LOWER(entity_label) LIKE ? OR LOWER(actor_name) LIKE ? OR LOWER(CAST(actor_user_id AS TEXT)) LIKE ? OR LOWER(field_name) LIKE ? OR LOWER(COALESCE(ip_address, '')) LIKE ? OR LOWER(previous_value) LIKE ? OR LOWER(new_value) LIKE ?)";
        const like = `%${search}%`;
        auditParams.push(like, like, like, like, like, like, like, like);
        actWhere += ' AND (LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(details) LIKE ?)';
        actParams.push(like, like, like);
      }
      if (moduleFilter && moduleFilter !== 'all') {
        auditWhere += ' AND module = ?';
        auditParams.push(moduleFilter);
        actWhere += ' AND module = ?';
        actParams.push(moduleFilter);
      }
      if (actionFilter && actionFilter !== 'all') {
        auditWhere += ' AND action_type = ?';
        auditParams.push(actionFilter);
      }
      if (isValidIsoDate(specificDate)) {
        auditWhere += ' AND date(created_at) = ?';
        auditParams.push(specificDate);
        actWhere += ' AND date(created_at) = ?';
        actParams.push(specificDate);
      } else {
        if (isValidIsoDate(dateFrom)) {
          auditWhere += ' AND date(created_at) >= ?';
          auditParams.push(dateFrom);
          actWhere += ' AND date(created_at) >= ?';
          actParams.push(dateFrom);
        }
        if (isValidIsoDate(dateTo)) {
          auditWhere += ' AND date(created_at) <= ?';
          auditParams.push(dateTo);
          actWhere += ' AND date(created_at) <= ?';
          actParams.push(dateTo);
        }
      }

      const [organization, auditLogs, activityLogs] = await Promise.all([
        queryOne('SELECT id, name, code, logo_url, brand_color, address, phone FROM organizations WHERE id = ?', [orgId]),
        queryAll(`SELECT * FROM audit_logs ${auditWhere} ORDER BY id DESC LIMIT 500`, auditParams),
        queryAll(`SELECT * FROM activity_logs ${actWhere} ORDER BY id DESC LIMIT 300`, actParams),
      ]);

      res.json({ organization, auditLogs, activityLogs });
    } catch (err) {
      console.error('Load logs failed:', err);
      res.status(500).json({ error: 'Failed to load audit logs.' });
    }
  });

  // =========================================================================
  // GUARDIAN PORTAL ROUTE (STRICTLY LINKED CHILDREN ONLY)
  // =========================================================================

  app.get('/api/guardian/dashboard', requireAuth, requireRole(['guardian']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const guardianId = req.user!.id;

      const children = await queryAll<{
        student_user_id: number;
        full_name: string;
        email: string;
        student_code: string;
        roll_number: string;
        class_id: number | null;
        class_name: string | null;
        section_name: string | null;
        relationship: string;
        can_view_results: number;
        can_view_payments: number;
      }>(
        `SELECT gl.student_user_id, gl.relationship, gl.can_view_results, gl.can_view_payments,
                u.full_name, u.email, sp.student_code, sp.roll_number, sp.class_id,
                c.name as class_name, sec.name as section_name
         FROM guardian_links gl
         JOIN users u ON u.id = gl.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN classes c ON c.id = sp.class_id
         LEFT JOIN sections sec ON sec.id = sp.section_id
         WHERE gl.guardian_user_id = ? AND gl.organization_id = ?`,
        [guardianId, orgId]
      );

      const childIds = children.map((c) => Number(c.student_user_id));
      let results: Record<string, unknown>[] = [];
      let dues: Record<string, unknown>[] = [];
      let payments: Record<string, unknown>[] = [];
      let assignments: Record<string, unknown>[] = [];

      if (childIds.length > 0) {
        const placeholders = childIds.map(() => '?').join(',');
        [results, dues, payments] = await Promise.all([
          queryAll(
            `SELECT r.*, e.name as examination_name, e.category, s.name as session_name
             FROM results r
             JOIN examinations e ON e.id = r.examination_id
             JOIN academic_sessions s ON s.id = e.session_id
             WHERE r.student_user_id IN (${placeholders}) AND r.organization_id = ? AND r.status = 'published'
             ORDER BY r.id DESC`,
            [...childIds, orgId]
          ),
          queryAll(
            `SELECT d.*, fp.name as fee_name, fp.code as fee_code
             FROM student_fee_dues d
             JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
             WHERE d.student_user_id IN (${placeholders}) AND d.organization_id = ?
             ORDER BY d.id DESC`,
            [...childIds, orgId]
          ),
          queryAll(
            `SELECT * FROM payment_transactions
             WHERE student_user_id IN (${placeholders}) AND organization_id = ?
             ORDER BY id DESC`,
            [...childIds, orgId]
          ),
        ]);

        const classIds = [...new Set(children.map((c) => c.class_id).filter((id): id is number => id !== null))];
        if (classIds.length > 0) {
          const cPlaceholders = classIds.map(() => '?').join(',');
          assignments = await queryAll(
            `SELECT a.*, sub.name as subject_name, c.name as class_name
             FROM assignments a
             JOIN subjects sub ON sub.id = a.subject_id
             JOIN classes c ON c.id = a.class_id
             WHERE a.organization_id = ? AND a.class_id IN (${cPlaceholders}) AND a.status = 'published'
             ORDER BY a.id DESC`,
            [orgId, ...classIds]
          );
        }
      }

      const organization = await queryOne('SELECT id, name, code, email, phone, address, currency FROM organizations WHERE id = ?', [orgId]);

      res.json({ organization, children, results, dues, payments, assignments });
    } catch (err) {
      console.error('Guardian dashboard failed:', err);
      res.status(500).json({ error: 'Failed to load guardian portal.' });
    }
  });

  // =========================================================================
  // ADMIN STUDENT ACADEMIC HISTORY ARCHIVE & SEARCH
  // =========================================================================

  app.get('/api/org/academic-history/search', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const rawQuery = sanitizeText(
        (typeof req.query.studentId === 'string' && req.query.studentId) ||
          (typeof req.query.q === 'string' && req.query.q) ||
          '',
        80
      );
      const requestedStudentUserId = req.query.studentUserId ? Number(req.query.studentUserId) : null;

      const baseSelect = `
        SELECT u.id, u.full_name, COALESCE(u.email, '') as email, u.status,
               sp.student_code, sp.admission_number, sp.roll_number,
               sp.academic_status, sp.is_archived,
               COALESCE(NULLIF(sp.admission_date, ''), sp.enrollment_date) as admission_date,
               c.name as class_name, sec.name as section_name, ses.name as session_name
        FROM users u
        JOIN student_profiles sp ON sp.user_id = u.id
        LEFT JOIN classes c ON c.id = sp.class_id
        LEFT JOIN sections sec ON sec.id = sp.section_id
        LEFT JOIN academic_sessions ses ON ses.id = sp.session_id
        WHERE COALESCE(u.organization_id, sp.organization_id) = ?
          AND COALESCE(u.is_deleted, 0) = 0
          AND (
            EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'student')
            OR LOWER(TRIM(COALESCE(u.persistent_role, ''))) = 'student'
            OR NOT EXISTS (
              SELECT 1 FROM user_roles ur2 JOIN roles r2 ON r2.id = ur2.role_id
              WHERE ur2.user_id = u.id
                AND r2.name IN ('super_admin', 'org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian')
            )
          )
      `;

      let matches: Array<Record<string, unknown>> = [];
      let selectedUserId: number | null = null;

      if (requestedStudentUserId && Number.isInteger(requestedStudentUserId) && requestedStudentUserId > 0) {
        const directRow = await queryOne<Record<string, unknown>>(
          `${baseSelect} AND u.id = ?`,
          [orgId, requestedStudentUserId]
        );
        if (!directRow) {
          res.status(404).json({ error: 'Student not found in your institution.' });
          return;
        }
        matches = [directRow];
        selectedUserId = Number(directRow.id);
      } else if (rawQuery) {
        const exactRow = await queryOne<Record<string, unknown>>(
          `${baseSelect} AND (LOWER(sp.student_code) = LOWER(?) OR LOWER(sp.admission_number) = LOWER(?)) LIMIT 1`,
          [orgId, rawQuery, rawQuery]
        );
        const likePattern = `%${rawQuery.toLowerCase()}%`;
        matches = await queryAll<Record<string, unknown>>(
          `${baseSelect}
           AND (
             LOWER(sp.student_code) LIKE ?
             OR LOWER(sp.admission_number) LIKE ?
             OR LOWER(u.full_name) LIKE ?
           )
           ORDER BY
             CASE WHEN LOWER(sp.student_code) = LOWER(?) THEN 0
                  WHEN LOWER(sp.admission_number) = LOWER(?) THEN 1
                  ELSE 2 END,
             u.full_name ASC
           LIMIT 40`,
          [orgId, likePattern, likePattern, likePattern, rawQuery, rawQuery]
        );
        if (exactRow) {
          selectedUserId = Number(exactRow.id);
        } else if (matches.length === 1) {
          selectedUserId = Number(matches[0].id);
        }
      } else {
        matches = await queryAll<Record<string, unknown>>(
          `${baseSelect} ORDER BY u.id DESC LIMIT 40`,
          [orgId]
        );
      }

      const history = selectedUserId
        ? await buildStudentAcademicHistory(orgId, selectedUserId, true)
        : null;

      res.json({
        query: rawQuery,
        matches,
        history,
      });
    } catch (err) {
      console.error('Admin academic history search failed:', err);
      res.status(500).json({ error: 'Failed to search student academic history.' });
    }
  });
}
