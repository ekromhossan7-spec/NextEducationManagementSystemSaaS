import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  getClientIp,
  hasRole,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  STAFF_ROLES,
  type AuthRequest,
  type RoleName,
} from '../auth';
import {
  getInstitutionSettings,
  getTodayIsoDate,
  isValidIsoDate,
  sanitizeAttachmentUrl,
  sanitizeText,
} from '../helpers';

const SERVICE_BOOK_MANAGER_ROLES: RoleName[] = [...ORG_ADMIN_ROLES, 'academic_admin'];
const ALL_EMPLOYEE_ROLES: RoleName[] = [...STAFF_ROLES, 'others'];

const ROLE_LABELS: Record<string, string> = {
  org_owner: 'Institution Owner',
  org_admin: 'Institute Admin',
  academic_admin: 'Academic Admin',
  accountant: 'Accountant',
  teacher: 'Teacher',
  others: 'Others (Support Staff)',
};

const VALID_EVENT_TYPES = [
  'appointment',
  'promotion',
  'salary_increment',
  'designation_change',
  'department_transfer',
  'other',
] as const;

function parseSupportingDocument(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|data:|\/api\/storage\/)/i.test(trimmed)) {
    return sanitizeAttachmentUrl(trimmed);
  }
  return sanitizeText(trimmed, 300);
}

async function buildServiceBookPayload(params: {
  orgId: number;
  targetUserId: number;
  canManage: boolean;
  isSelf: boolean;
  accountantAuthorized: boolean;
}) {
  const { orgId, targetUserId, canManage, isSelf, accountantAuthorized } = params;

  const targetRow = await queryOne<{
    id: number;
    organization_id: number | null;
    full_name: string;
    email: string | null;
    mobile: string | null;
    login_user_id: string | null;
    status: string;
    created_at: string;
    persistent_role: string | null;
    role_name: string | null;
    role_display: string | null;
    ssp_id: number | null;
    ssp_employee_code: string | null;
    ssp_designation: string | null;
    ssp_department: string | null;
    ssp_photo_url: string | null;
    ssp_joining_date: string | null;
    ssp_initial_salary: number | null;
    ssp_basic_salary: number | null;
    ssp_employment_status: string | null;
    tp_employee_code: string | null;
    tp_designation: string | null;
    tp_department: string | null;
    tp_hire_date: string | null;
    tp_mobile: string | null;
  }>(
    `SELECT
       u.id, u.organization_id, u.full_name, u.email, u.mobile, u.login_user_id, u.status, u.created_at, u.persistent_role,
       r.name as role_name, r.display_name as role_display,
       ssp.id as ssp_id, ssp.employee_code as ssp_employee_code, ssp.designation as ssp_designation,
       ssp.department as ssp_department, ssp.photo_url as ssp_photo_url, ssp.joining_date as ssp_joining_date,
       ssp.initial_salary as ssp_initial_salary, ssp.basic_salary as ssp_basic_salary, ssp.employment_status as ssp_employment_status,
       tp.employee_code as tp_employee_code, tp.designation as tp_designation,
       tp.department as tp_department, tp.hire_date as tp_hire_date, tp.mobile as tp_mobile
     FROM users u
     LEFT JOIN user_roles ur ON ur.user_id = u.id
     LEFT JOIN roles r ON r.id = ur.role_id
     LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = u.organization_id
     LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = u.organization_id
     WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
     LIMIT 1`,
    [targetUserId, orgId]
  );

  if (!targetRow) return null;

  const role = String(targetRow.role_name || targetRow.persistent_role || 'staff');
  if (role === 'student' || role === 'guardian' || role === 'super_admin') {
    return null;
  }

  const employeeCode =
    (targetRow.ssp_employee_code || '').trim() ||
    (targetRow.tp_employee_code || '').trim() ||
    `EMP-${String(targetRow.id).padStart(3, '0')}`;
  const designation =
    (targetRow.ssp_designation || '').trim() ||
    (targetRow.tp_designation || '').trim() ||
    ROLE_LABELS[role] ||
    'Staff Member';
  const department = (targetRow.ssp_department || '').trim() || (targetRow.tp_department || '').trim() || '';
  const joiningDate =
    (targetRow.ssp_joining_date || '').trim() ||
    (targetRow.tp_hire_date || '').trim() ||
    String(targetRow.created_at || '').slice(0, 10) ||
    getTodayIsoDate();
  const currentSalary = Number(targetRow.ssp_basic_salary ?? 0);
  const initialSalary =
    targetRow.ssp_initial_salary !== null && targetRow.ssp_initial_salary !== undefined
      ? Number(targetRow.ssp_initial_salary)
      : currentSalary;
  const employmentStatus = (targetRow.ssp_employment_status || targetRow.status || 'active').trim();

  // Lazily ensure an initial appointment record exists if this staff member has no events yet
  const existingApp = await queryOne<{ id: number }>(
    `SELECT id FROM employee_service_events
     WHERE organization_id = ? AND employee_user_id = ? AND event_type = 'appointment'
     LIMIT 1`,
    [orgId, targetUserId]
  );
  if (!existingApp) {
    await execSql(
      `INSERT INTO employee_service_events (
         organization_id, employee_user_id, event_type,
         previous_designation, new_designation,
         previous_department, new_department,
         previous_salary, new_salary,
         effective_date, reason, comments, record_source, approval_status
       ) VALUES (?, ?, 'appointment', '', ?, '', ?, NULL, ?, ?, 'Initial appointment', 'Recorded from employee profile', 'system', 'approved')`,
      [orgId, targetUserId, designation, department, initialSalary, joiningDate]
    );
  }

  const [organization, timeline] = await Promise.all([
    queryOne<{
      id: number;
      name: string;
      code: string;
      address: string;
      phone: string;
      email: string;
      logo_url: string;
      currency: string;
    }>('SELECT id, name, code, address, phone, email, logo_url, currency FROM organizations WHERE id = ?', [orgId]),
    queryAll(
      `SELECT
         ese.*,
         cu.full_name as created_by_name,
         au.full_name as approved_by_name
       FROM employee_service_events ese
       LEFT JOIN users cu ON cu.id = ese.created_by
       LEFT JOIN users au ON au.id = ese.approved_by
       LEFT JOIN salary_increment_proposals sip ON sip.id = ese.salary_increment_id
       WHERE ese.organization_id = ?
         AND ese.employee_user_id = ?
         AND (ese.salary_increment_id IS NULL OR sip.status = 'approved')
       ORDER BY ese.effective_date DESC, ese.id DESC`,
      [orgId, targetUserId]
    ),
  ]);

  const promotions = timeline.filter((e) => e.event_type === 'promotion');
  const increments = timeline.filter((e) => e.event_type === 'salary_increment');

  return {
    organization: organization || null,
    employee: {
      user_id: Number(targetRow.id),
      full_name: targetRow.full_name,
      email: targetRow.email || '',
      mobile: targetRow.mobile || targetRow.tp_mobile || '',
      login_user_id: targetRow.login_user_id || '',
      role,
      role_display: targetRow.role_display || ROLE_LABELS[role] || 'Staff',
      employee_code: employeeCode,
      photo_url: targetRow.ssp_photo_url || '',
      designation,
      department,
      joining_date: joiningDate,
      initial_salary: initialSalary,
      current_salary: currentSalary,
      employment_status: employmentStatus,
    },
    promotions,
    increments,
    timeline,
    permissions: {
      canManage,
      isReadOnly: !canManage,
      isSelf,
      accountantAuthorized,
    },
  };
}

export function registerServiceBookRoutes(app: Express): void {
  // 1. Personal Employee Service Book (Read-Only for Any Staff/Teacher/Others)
  app.get('/api/staff/my-service-book', requireAuth, requireRole(ALL_EMPLOYEE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(400).json({ error: 'No institution context found for your account.' });
        return;
      }

      const payload = await buildServiceBookPayload({
        orgId,
        targetUserId: req.user!.id,
        canManage: false,
        isSelf: true,
        accountantAuthorized: false,
      });

      if (!payload) {
        res.status(404).json({ error: 'Employee service book record not found.' });
        return;
      }

      res.json(payload);
    } catch (err) {
      console.error('Load personal service book failed:', err);
      res.status(500).json({ error: 'Failed to load your Employee Service Book.' });
    }
  });

  // 1b. Staff & Teacher Service Book Directory with Search Filtering (Admin / Academic Admin)
  app.get(
    '/api/org/service-book/directory',
    requireAuth,
    requireRole(SERVICE_BOOK_MANAGER_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const q = sanitizeText(req.query.q, 120).toLowerCase();
        const staffIdFilter = sanitizeText(req.query.staffId, 80).toLowerCase();
        const nameFilter = sanitizeText(req.query.name, 120).toLowerCase();
        const designationFilter = sanitizeText(req.query.designation, 120).toLowerCase();
        const roleFilter = sanitizeText(req.query.role, 40).toLowerCase();

        const rows = await queryAll<{
          user_id: number;
          full_name: string;
          email: string;
          login_user_id: string;
          mobile: string;
          role: string;
          role_display: string;
          employee_code: string;
          designation: string;
          department: string;
          photo_url: string;
          joining_date: string;
          initial_salary: number;
          current_salary: number;
          employment_status: string;
          events_count: number;
          promotions_count: number;
        }>(
          `SELECT
             u.id as user_id,
             u.full_name,
             COALESCE(u.email, '') as email,
             COALESCE(u.login_user_id, '') as login_user_id,
             COALESCE(u.mobile, tp.mobile, '') as mobile,
             COALESCE(r.name, NULLIF(u.persistent_role, ''), 'staff') as role,
             COALESCE(r.display_name, u.persistent_role, 'Staff') as role_display,
             COALESCE(NULLIF(ssp.employee_code, ''), NULLIF(tp.employee_code, ''), 'EMP-' || printf('%03d', u.id)) as employee_code,
             COALESCE(
               NULLIF(ssp.designation, ''),
               NULLIF(tp.designation, ''),
               CASE
                 WHEN COALESCE(r.name, NULLIF(u.persistent_role, '')) = 'teacher' THEN 'Assistant Teacher'
                 ELSE COALESCE(r.display_name, 'Staff Member')
               END
             ) as designation,
             COALESCE(NULLIF(ssp.department, ''), tp.department, '') as department,
             COALESCE(ssp.photo_url, '') as photo_url,
             COALESCE(NULLIF(ssp.joining_date, ''), NULLIF(tp.hire_date, ''), date(u.created_at)) as joining_date,
             COALESCE(ssp.initial_salary, ssp.basic_salary, 0) as initial_salary,
             COALESCE(ssp.basic_salary, 0) as current_salary,
             COALESCE(ssp.employment_status, u.status, 'active') as employment_status,
             (
               SELECT COUNT(*)
               FROM employee_service_events ese
               WHERE ese.organization_id = u.organization_id
                 AND ese.employee_user_id = u.id
             ) as events_count,
             (
               SELECT COUNT(*)
               FROM employee_service_events ese
               WHERE ese.organization_id = u.organization_id
                 AND ese.employee_user_id = u.id
                 AND ese.event_type = 'promotion'
             ) as promotions_count
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           LEFT JOIN roles r ON r.id = ur.role_id
           LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = u.organization_id
           LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = u.organization_id
           WHERE u.organization_id = ?
             AND COALESCE(u.is_deleted, 0) = 0
             AND COALESCE(r.name, NULLIF(u.persistent_role, '')) IN ('org_owner', 'org_admin', 'academic_admin', 'accountant', 'teacher', 'others')
           GROUP BY u.id
           ORDER BY u.full_name ASC`,
          [orgId]
        );

        const filtered = rows.filter((item) => {
          const empCode = String(item.employee_code || '').toLowerCase();
          const loginId = String(item.login_user_id || '').toLowerCase();
          const userIdStr = String(item.user_id || '');
          const fullName = String(item.full_name || '').toLowerCase();
          const desig = String(item.designation || '').toLowerCase();
          const dept = String(item.department || '').toLowerCase();
          const role = String(item.role || '').toLowerCase();

          if (
            q &&
            !empCode.includes(q) &&
            !loginId.includes(q) &&
            !userIdStr.includes(q) &&
            !fullName.includes(q) &&
            !desig.includes(q) &&
            !dept.includes(q)
          ) {
            return false;
          }
          if (staffIdFilter && !empCode.includes(staffIdFilter) && !loginId.includes(staffIdFilter) && !userIdStr.includes(staffIdFilter)) {
            return false;
          }
          if (nameFilter && !fullName.includes(nameFilter)) {
            return false;
          }
          if (designationFilter && !desig.includes(designationFilter)) {
            return false;
          }
          if (roleFilter && roleFilter !== 'all' && role !== roleFilter) {
            return false;
          }
          return true;
        });

        res.json({ staff: filtered });
      } catch (err) {
        console.error('Load service book directory failed:', err);
        res.status(500).json({ error: 'Failed to load staff service book directory.' });
      }
    }
  );

  // 2. View Specific Employee Service Book
  app.get('/api/org/service-book/:userId', requireAuth, requireRole(ALL_EMPLOYEE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid employee user ID.' });
        return;
      }

      const isManager = SERVICE_BOOK_MANAGER_ROLES.some((r) => hasRole(req.user, r));
      const isSelf = req.user!.id === targetUserId;
      const isAccountant = hasRole(req.user, 'accountant');

      let accountantAuthorized = false;
      if (!isManager && !isSelf) {
        if (isAccountant) {
          const settings = await getInstitutionSettings(orgId);
          accountantAuthorized = Boolean(settings.fieldPermissions.accountantViewServiceBook);
          if (!accountantAuthorized) {
            res.status(403).json({
              error: 'Accountant access to Employee Service Books is disabled. Ask an administrator to enable it in Institution Settings.',
            });
            return;
          }
        } else {
          res.status(403).json({ error: 'You are only authorized to view your own Employee Service Book.' });
          return;
        }
      }

      const payload = await buildServiceBookPayload({
        orgId,
        targetUserId,
        canManage: isManager,
        isSelf,
        accountantAuthorized,
      });

      if (!payload) {
        res.status(404).json({ error: 'Employee record not found in your institution.' });
        return;
      }

      res.json(payload);
    } catch (err) {
      console.error('Load employee service book failed:', err);
      res.status(500).json({ error: 'Failed to load Employee Service Book.' });
    }
  });

  // 3. Record Employee Promotion (Admin / Academic Admin Only)
  app.post(
    '/api/org/service-book/:userId/promotions',
    requireAuth,
    requireRole(SERVICE_BOOK_MANAGER_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const targetUserId = Number(req.params.userId);
        if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
          res.status(400).json({ error: 'Invalid employee user ID.' });
          return;
        }

        const newDesignation = sanitizeText(req.body?.newDesignation, 120);
        const newDepartment = sanitizeText(req.body?.newDepartment, 80);
        const effectiveDate = sanitizeText(req.body?.effectiveDate, 20);
        const reason = sanitizeText(req.body?.reason, 300);
        const comments = sanitizeText(req.body?.comments, 600);
        let supportingDocument = '';
        try {
          supportingDocument = parseSupportingDocument(req.body?.supportingDocument);
        } catch (docErr) {
          res.status(400).json({ error: docErr instanceof Error ? docErr.message : 'Invalid supporting document.' });
          return;
        }

        if (!newDesignation || newDesignation.length < 2) {
          res.status(400).json({ error: 'New Designation is required.' });
          return;
        }
        if (!isValidIsoDate(effectiveDate)) {
          res.status(400).json({ error: 'Valid Promotion Effective Date (YYYY-MM-DD) is required.' });
          return;
        }
        if (!reason || reason.length < 2) {
          res.status(400).json({ error: 'Promotion Reason is required.' });
          return;
        }

        const targetUser = await queryOne<{
          id: number;
          full_name: string;
          status: string;
          created_at: string;
          role_name: string | null;
        }>(
          `SELECT u.id, u.full_name, u.status, u.created_at,
                  COALESCE(r.name, NULLIF(u.persistent_role, '')) as role_name
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           LEFT JOIN roles r ON r.id = ur.role_id
           WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
           LIMIT 1`,
          [targetUserId, orgId]
        );
        if (!targetUser || !targetUser.role_name || ['student', 'guardian', 'super_admin'].includes(targetUser.role_name)) {
          res.status(404).json({ error: 'Eligible employee not found in your institution.' });
          return;
        }

        const clientIp = getClientIp(req);

        await withTransaction(async (tx) => {
          const existingSalaryProf = await queryOne<{
            id: number;
            designation: string;
            department: string;
            joining_date: string;
            basic_salary: number;
          }>(
            'SELECT id, designation, department, joining_date, basic_salary FROM staff_salary_profiles WHERE user_id = ? AND organization_id = ?',
            [targetUserId, orgId],
            tx
          );
          const existingTeacherProf = await queryOne<{
            id: number;
            designation: string;
            department: string;
          }>(
            'SELECT id, designation, department FROM teacher_profiles WHERE user_id = ? AND organization_id = ?',
            [targetUserId, orgId],
            tx
          );

          const prevDesignation =
            sanitizeText(req.body?.previousDesignation, 120) ||
            existingSalaryProf?.designation ||
            existingTeacherProf?.designation ||
            ROLE_LABELS[targetUser.role_name || ''] ||
            'Staff';

          const prevDepartment =
            sanitizeText(req.body?.previousDepartment, 80) ||
            existingSalaryProf?.department ||
            existingTeacherProf?.department ||
            '';

          const resolvedNewDept = newDepartment || prevDepartment;

          await execSql(
            `INSERT INTO employee_service_events (
               organization_id, employee_user_id, event_type,
               previous_designation, new_designation,
               previous_department, new_department,
               effective_date, reason, comments, supporting_document,
               record_source, approval_status, created_by, approved_by, approved_at
             ) VALUES (?, ?, 'promotion', ?, ?, ?, ?, ?, ?, ?, ?, 'system', 'approved', ?, ?, datetime('now'))`,
            [
              orgId,
              targetUserId,
              prevDesignation,
              newDesignation,
              prevDepartment,
              resolvedNewDept,
              effectiveDate,
              reason,
              comments,
              supportingDocument,
              req.user!.id,
              req.user!.id,
            ],
            tx
          );

          if (existingSalaryProf) {
            await execSql(
              `UPDATE staff_salary_profiles
               SET designation = ?, department = ?, updated_at = datetime('now')
               WHERE user_id = ? AND organization_id = ?`,
              [newDesignation, resolvedNewDept, targetUserId, orgId],
              tx
            );
          } else {
            const joinDate = String(targetUser.created_at || '').slice(0, 10) || getTodayIsoDate();
            await execSql(
              `INSERT INTO staff_salary_profiles (
                 organization_id, user_id, employee_code, designation, department, joining_date, basic_salary, initial_salary, employment_status
               ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
              [orgId, targetUserId, `EMP-${String(targetUserId).padStart(3, '0')}`, newDesignation, resolvedNewDept, joinDate, targetUser.status || 'active'],
              tx
            );
          }

          if (existingTeacherProf) {
            await execSql(
              `UPDATE teacher_profiles SET designation = ?, department = ? WHERE user_id = ? AND organization_id = ?`,
              [newDesignation, resolvedNewDept, targetUserId, orgId],
              tx
            );
          }

          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'CREATE',
              module: 'ServiceBook',
              entityType: 'Promotion',
              entityId: targetUserId,
              entityLabel: targetUser.full_name,
              fieldName: 'designation',
              previousValue: prevDesignation,
              newValue: newDesignation,
              reason: `${reason} (Effective: ${effectiveDate})`,
              ipAddress: clientIp,
            },
            tx
          );
        });

        res.status(201).json({ message: 'Promotion recorded and added to Employee Service Book.' });
      } catch (err) {
        console.error('Create promotion failed:', err);
        res.status(500).json({ error: 'Failed to record promotion.' });
      }
    }
  );

  // 4. Add Manual Historical Service Event (Admin / Academic Admin Only)
  app.post(
    '/api/org/service-book/:userId/manual-events',
    requireAuth,
    requireRole(SERVICE_BOOK_MANAGER_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const targetUserId = Number(req.params.userId);
        if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
          res.status(400).json({ error: 'Invalid employee user ID.' });
          return;
        }

        const eventType = sanitizeText(req.body?.eventType, 40) as (typeof VALID_EVENT_TYPES)[number];
        if (!VALID_EVENT_TYPES.includes(eventType)) {
          res.status(400).json({ error: 'Invalid service event type.' });
          return;
        }

        const effectiveDate = sanitizeText(req.body?.effectiveDate, 20);
        if (!isValidIsoDate(effectiveDate)) {
          res.status(400).json({ error: 'Valid Effective Date (YYYY-MM-DD) is required.' });
          return;
        }

        const reason = sanitizeText(req.body?.reason, 300);
        if (!reason || reason.length < 2) {
          res.status(400).json({ error: 'Reason / Event Summary is required.' });
          return;
        }

        const previousDesignation = sanitizeText(req.body?.previousDesignation, 120);
        const newDesignation = sanitizeText(req.body?.newDesignation, 120);
        const previousDepartment = sanitizeText(req.body?.previousDepartment, 80);
        const newDepartment = sanitizeText(req.body?.newDepartment, 80);
        const comments = sanitizeText(req.body?.comments, 600);

        const parseOptionalMoney = (val: unknown): number | null => {
          if (val === undefined || val === null || val === '') return null;
          const n = Number(val);
          return Number.isFinite(n) && n >= 0 ? n : NaN;
        };

        const previousSalary = parseOptionalMoney(req.body?.previousSalary);
        const newSalary = parseOptionalMoney(req.body?.newSalary);
        if (Number.isNaN(previousSalary) || Number.isNaN(newSalary)) {
          res.status(400).json({ error: 'Salary values must be valid non-negative numbers.' });
          return;
        }

        let supportingDocument = '';
        try {
          supportingDocument = parseSupportingDocument(req.body?.supportingDocument);
        } catch (docErr) {
          res.status(400).json({ error: docErr instanceof Error ? docErr.message : 'Invalid supporting document.' });
          return;
        }

        const targetUser = await queryOne<{ id: number; full_name: string; role_name: string | null }>(
          `SELECT u.id, u.full_name, COALESCE(r.name, NULLIF(u.persistent_role, '')) as role_name
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           LEFT JOIN roles r ON r.id = ur.role_id
           WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
           LIMIT 1`,
          [targetUserId, orgId]
        );
        if (!targetUser || !targetUser.role_name || ['student', 'guardian', 'super_admin'].includes(targetUser.role_name)) {
          res.status(404).json({ error: 'Eligible employee not found in your institution.' });
          return;
        }

        const clientIp = getClientIp(req);
        await withTransaction(async (tx) => {
          await execSql(
            `INSERT INTO employee_service_events (
               organization_id, employee_user_id, event_type,
               previous_designation, new_designation,
               previous_department, new_department,
               previous_salary, new_salary,
               effective_date, reason, comments, supporting_document,
               record_source, approval_status, created_by, approved_by, approved_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'recorded', ?, ?, datetime('now'))`,
            [
              orgId,
              targetUserId,
              eventType,
              previousDesignation,
              newDesignation,
              previousDepartment,
              newDepartment,
              previousSalary,
              newSalary,
              effectiveDate,
              reason,
              comments,
              supportingDocument,
              req.user!.id,
              req.user!.id,
            ],
            tx
          );

          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'CREATE',
              module: 'ServiceBook',
              entityType: 'ManualServiceEvent',
              entityId: targetUserId,
              entityLabel: targetUser.full_name,
              fieldName: eventType,
              previousValue: previousDesignation || (previousSalary !== null ? String(previousSalary) : ''),
              newValue: newDesignation || (newSalary !== null ? String(newSalary) : reason),
              reason: `Manual Service Book entry: ${reason} (Effective: ${effectiveDate})`,
              ipAddress: clientIp,
            },
            tx
          );
        });

        res.status(201).json({ message: 'Historical service record added and audit logged.' });
      } catch (err) {
        console.error('Create manual service event failed:', err);
        res.status(500).json({ error: 'Failed to add manual Service Book record.' });
      }
    }
  );
}
