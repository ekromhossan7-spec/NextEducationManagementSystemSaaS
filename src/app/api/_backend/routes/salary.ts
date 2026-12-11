import type { NextRouteApp as Express, ApiRequest as Request, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  ACADEMIC_ROLES,
  hasRole,
  loadUserById,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  STAFF_ROLES,
  type AuthRequest,
  type RoleName,
} from '../auth';
import { getInstitutionSettings, sanitizeText } from '../helpers';

const SALARY_ADMIN_ROLES: RoleName[] = [...ORG_ADMIN_ROLES, 'academic_admin'];
const FINANCE_AND_ADMIN_ROLES: RoleName[] = [...ORG_ADMIN_ROLES, 'academic_admin', 'accountant'];
const ALL_STAFF_ROLES: RoleName[] = [...STAFF_ROLES, 'others'];

export function registerSalaryRoutes(app: Express): void {
  // 1. List Staff Salary Profiles
  app.get('/api/org/staff-salaries', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const [rows, settings] = await Promise.all([
        queryAll(
          `SELECT
             u.id as user_id, u.full_name, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id, u.mobile, u.status as user_status,
             COALESCE(r.name, NULLIF(u.persistent_role, ''), 'staff') as role,
             r.display_name as role_display,
             ssp.id as salary_profile_id,
             COALESCE(NULLIF(ssp.designation, ''), NULLIF(tp.designation, ''), CASE WHEN r.name = 'teacher' THEN 'Assistant Teacher' ELSE COALESCE(r.display_name, 'Staff') END) as designation,
             COALESCE(NULLIF(ssp.department, ''), tp.department, '') as department,
             COALESCE(NULLIF(ssp.joining_date, ''), tp.hire_date, date(u.created_at)) as joining_date,
             COALESCE(ssp.basic_salary, 0) as basic_salary,
             COALESCE(ssp.initial_salary, ssp.basic_salary, 0) as initial_salary,
             COALESCE(ssp.photo_url, '') as photo_url,
             COALESCE(ssp.employment_status, u.status, 'active') as employment_status,
             COALESCE(NULLIF(ssp.employee_code, ''), tp.employee_code, 'EMP-' || printf('%03d', u.id)) as employee_code
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = u.organization_id
           LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = u.organization_id
           WHERE u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
             AND r.name IN ('org_admin', 'academic_admin', 'accountant', 'teacher', 'others', 'org_owner')
           ORDER BY u.full_name ASC`,
          [orgId]
        ),
        getInstitutionSettings(orgId),
      ]);
      const isManager = SALARY_ADMIN_ROLES.some((r) => hasRole(req.user, r));
      const canViewServiceBook = isManager || Boolean(settings.fieldPermissions.accountantViewServiceBook);
      res.json({ staff: rows, permissions: { canManageSalary: isManager, canViewServiceBook } });
    } catch (err) {
      console.error('List staff salaries failed:', err);
      res.status(500).json({ error: 'Failed to load staff salary records.' });
    }
  });

  // 2. Create or Update Staff Salary Profile
  app.post('/api/org/staff-salaries', requireAuth, requireRole(SALARY_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const userId = Number(req.body?.userId);
      const designation = sanitizeText(req.body?.designation, 120) || 'Staff';
      const joiningDate = sanitizeText(req.body?.joiningDate, 20) || new Date().toISOString().slice(0, 10);
      const basicSalary = Number(req.body?.basicSalary ?? 0);
      const employmentStatus = ['active', 'inactive', 'terminated', 'resigned'].includes(req.body?.employmentStatus)
        ? req.body.employmentStatus
        : 'active';

      if (!Number.isInteger(userId) || userId <= 0) {
        res.status(400).json({ error: 'Valid user ID is required.' });
        return;
      }
      if (!Number.isFinite(basicSalary) || basicSalary < 0) {
        res.status(400).json({ error: 'Valid basic monthly salary in BDT is required.' });
        return;
      }

      const targetUser = await queryOne<{ id: number; organization_id: number; full_name: string }>(
        'SELECT id, organization_id, full_name FROM users WHERE id = ? AND organization_id = ? AND COALESCE(is_deleted, 0) = 0',
        [userId, orgId]
      );
      if (!targetUser) {
        res.status(404).json({ error: 'Staff member not found in your organization.' });
        return;
      }

      const department = sanitizeText(req.body?.department, 80);
      const employeeCode = sanitizeText(req.body?.employeeCode, 40) || `EMP-${String(userId).padStart(3, '0')}`;

      await withTransaction(async (tx) => {
        const existingProfile = await queryOne<{
          id: number;
          basic_salary: number;
          designation: string;
          department: string;
          employee_code: string;
        }>(
          'SELECT id, basic_salary, designation, department, employee_code FROM staff_salary_profiles WHERE user_id = ? AND organization_id = ?',
          [userId, orgId],
          tx
        );

        if (existingProfile) {
          const prevSalary = Number(existingProfile.basic_salary || 0);
          const prevDesig = String(existingProfile.designation || '');
          const prevDept = String(existingProfile.department || '');
          const resolvedDept = req.body?.department !== undefined ? department : prevDept;
          const resolvedCode = req.body?.employeeCode !== undefined ? employeeCode : (existingProfile.employee_code || employeeCode);
          await execSql(
            `UPDATE staff_salary_profiles
             SET employee_code = ?, designation = ?, department = ?, joining_date = ?, basic_salary = ?, employment_status = ?, updated_at = datetime('now')
             WHERE user_id = ? AND organization_id = ?`,
            [resolvedCode, designation, resolvedDept, joiningDate, basicSalary, employmentStatus, userId, orgId],
            tx
          );

          if (prevDesig && designation && prevDesig !== designation) {
            await execSql(
              `INSERT INTO employee_service_events (
                 organization_id, employee_user_id, event_type,
                 previous_designation, new_designation,
                 previous_department, new_department,
                 effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
               ) VALUES (?, ?, 'designation_change', ?, ?, ?, ?, ?, 'Designation updated in salary profile', '', 'system', 'approved', ?, ?, datetime('now'))`,
              [orgId, userId, prevDesig, designation, prevDept, resolvedDept, new Date().toISOString().slice(0, 10), req.user!.id, req.user!.id],
              tx
            );
          }

          if (prevSalary !== basicSalary) {
            await execSql(
              `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, changed_by)
               VALUES (?, ?, ?, ?, 'adjustment', ?, ?, ?)`,
              [orgId, userId, prevSalary, basicSalary, joiningDate, 'Salary profile update by administrator', req.user!.id],
              tx
            );
            await execSql(
              `INSERT INTO employee_service_events (
                 organization_id, employee_user_id, event_type,
                 previous_designation, new_designation,
                 previous_salary, new_salary,
                 effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
               ) VALUES (?, ?, 'other', ?, ?, ?, ?, ?, 'Salary profile updated by administrator', '', 'system', 'approved', ?, ?, datetime('now'))`,
              [orgId, userId, prevDesig || designation, designation, prevSalary, basicSalary, joiningDate, req.user!.id, req.user!.id],
              tx
            );
          }
        } else {
          await execSql(
            `INSERT INTO staff_salary_profiles (organization_id, user_id, employee_code, designation, department, joining_date, basic_salary, initial_salary, employment_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [orgId, userId, employeeCode, designation, department, joiningDate, basicSalary, basicSalary, employmentStatus],
            tx
          );

          await execSql(
            `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, changed_by)
             VALUES (?, ?, 0, ?, 'initial', ?, ?, ?)`,
            [orgId, userId, basicSalary, joiningDate, 'Initial salary assignment', req.user!.id],
            tx
          );
          await execSql(
            `INSERT INTO employee_service_events (
               organization_id, employee_user_id, event_type,
               previous_designation, new_designation,
               previous_department, new_department,
               previous_salary, new_salary,
               effective_date, reason, comments, record_source, approval_status, created_by, approved_by, approved_at
             ) VALUES (?, ?, 'appointment', '', ?, '', ?, NULL, ?, ?, 'Initial appointment', 'Recorded on salary profile setup', 'system', 'approved', ?, ?, datetime('now'))`,
            [orgId, userId, designation, department, basicSalary, joiningDate, req.user!.id, req.user!.id],
            tx
          );
        }
      });

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'SalaryManagement',
        entityType: 'StaffSalaryProfile',
        entityId: userId,
        entityLabel: targetUser.full_name,
        fieldName: 'basic_salary',
        previousValue: '',
        newValue: String(basicSalary),
        reason: 'Administrator updated staff salary profile',
      });

      res.json({ message: 'Staff salary profile saved successfully.' });
    } catch (err) {
      console.error('Save staff salary profile failed:', err);
      res.status(500).json({ error: 'Failed to save staff salary record.' });
    }
  });

  // 3. List Salary Sheets
  app.get('/api/org/salary-sheets', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
      const sheets = await queryAll(
        `SELECT ss.*,
           u1.full_name as prepared_by_name,
           u2.full_name as finalized_by_name
         FROM salary_sheets ss
         LEFT JOIN users u1 ON u1.id = ss.prepared_by
         LEFT JOIN users u2 ON u2.id = ss.finalized_by
         WHERE ss.organization_id = ? AND ss.salary_year = ?
         ORDER BY ss.salary_month DESC`,
        [orgId, year]
      );
      res.json({ sheets });
    } catch (err) {
      console.error('List salary sheets failed:', err);
      res.status(500).json({ error: 'Failed to load salary sheets.' });
    }
  });

  // 4. Prepare / Recalculate Monthly Salary Sheet
  app.post('/api/org/salary-sheets/prepare', requireAuth, requireRole(SALARY_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const month = Number(req.body?.month);
      const year = Number(req.body?.year);

      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2020) {
        res.status(400).json({ error: 'Valid salary month (1-12) and year are required.' });
        return;
      }

      const staffList = await queryAll<{ user_id: number; basic_salary: number; employment_status: string }>(
        `SELECT ssp.user_id, ssp.basic_salary, ssp.employment_status
         FROM staff_salary_profiles ssp
         JOIN users u ON u.id = ssp.user_id AND COALESCE(u.is_deleted, 0) = 0
         WHERE ssp.organization_id = ? AND ssp.employment_status = 'active'`,
        [orgId]
      );

      if (staffList.length === 0) {
        res.status(400).json({ error: 'No active staff members with salary profiles found. Create staff salary profiles first.' });
        return;
      }

      await withTransaction(async (tx) => {
        let sheet = await queryOne<{ id: number; status: string }>(
          'SELECT id, status FROM salary_sheets WHERE organization_id = ? AND salary_month = ? AND salary_year = ?',
          [orgId, month, year],
          tx
        );

        let sheetId: number;
        if (sheet) {
          if (sheet.status === 'finalized' || sheet.status === 'fully_paid') {
            throw new Error('This monthly salary sheet is finalized or fully paid and cannot be overwritten directly.');
          }
          sheetId = Number(sheet.id);
        } else {
          const info = await execSql(
            `INSERT INTO salary_sheets (organization_id, salary_month, salary_year, status, prepared_by)
             VALUES (?, ?, ?, 'prepared', ?)`,
            [orgId, month, year, req.user!.id],
            tx
          );
          sheetId = info.lastInsertRowid;
        }

        let totalBasic = 0;
        let totalDeduction = 0;
        let totalNet = 0;

        for (const st of staffList) {
          const basic = Number(st.basic_salary || 0);

          const dedRow = await queryOne<{ total_ded: number }>(
            `SELECT COALESCE(SUM(deduction_amount), 0) as total_ded
             FROM salary_deductions
             WHERE organization_id = ? AND staff_user_id = ? AND salary_month = ? AND salary_year = ?`,
            [orgId, st.user_id, month, year],
            tx
          );
          const deduction = Number(dedRow?.total_ded ?? 0);
          const net = Math.max(0, basic - deduction);

          totalBasic += basic;
          totalDeduction += deduction;
          totalNet += net;

          const existingRec = await queryOne<{ id: number; payment_status: string }>(
            'SELECT id, payment_status FROM monthly_salary_records WHERE organization_id = ? AND staff_user_id = ? AND salary_month = ? AND salary_year = ?',
            [orgId, st.user_id, month, year],
            tx
          );

          if (existingRec) {
            await execSql(
              `UPDATE monthly_salary_records
               SET salary_sheet_id = ?, basic_salary = ?, total_deduction = ?, net_payable = ?, updated_at = datetime('now')
               WHERE id = ?`,
              [sheetId, basic, deduction, net, existingRec.id],
              tx
            );
          } else {
            await execSql(
              `INSERT INTO monthly_salary_records (organization_id, salary_sheet_id, staff_user_id, salary_month, salary_year, basic_salary, total_deduction, net_payable, payment_status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unpaid')`,
              [orgId, sheetId, st.user_id, month, year, basic, deduction, net],
              tx
            );
          }
        }

        await execSql(
          `UPDATE salary_sheets
           SET total_employees = ?, total_basic_salary = ?, total_deduction = ?, total_net_payable = ?, status = 'prepared', updated_at = datetime('now')
           WHERE id = ?`,
          [staffList.length, totalBasic, totalDeduction, totalNet, sheetId],
          tx
        );
      });

      res.status(201).json({ message: 'Monthly salary sheet prepared successfully.' });
    } catch (err) {
      console.error('Prepare salary sheet failed:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to prepare salary sheet.' });
    }
  });

  // 5. Finalize Salary Sheet
  app.post('/api/org/salary-sheets/:id/finalize', requireAuth, requireRole(SALARY_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sheetId = Number(req.params.id);

      const sheet = await queryOne<{ id: number; status: string; salary_month: number; salary_year: number }>(
        'SELECT id, status, salary_month, salary_year FROM salary_sheets WHERE id = ? AND organization_id = ?',
        [sheetId, orgId]
      );
      if (!sheet) {
        res.status(404).json({ error: 'Salary sheet not found.' });
        return;
      }

      await execSql(
        `UPDATE salary_sheets
         SET status = 'finalized', finalized_by = ?, finalized_at = datetime('now'), updated_at = datetime('now')
         WHERE id = ?`,
        [req.user!.id, sheetId]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'SalaryManagement',
        entityType: 'SalarySheet',
        entityId: sheetId,
        entityLabel: `Salary Sheet ${sheet.salary_month}/${sheet.salary_year}`,
        fieldName: 'status',
        previousValue: sheet.status,
        newValue: 'finalized',
        reason: 'Administrator finalized monthly salary sheet',
      });

      res.json({ message: 'Salary sheet finalized successfully. Now available for accountant distribution.' });
    } catch (err) {
      console.error('Finalize salary sheet failed:', err);
      res.status(500).json({ error: 'Failed to finalize salary sheet.' });
    }
  });

  // 6. Get Salary Sheet Records (For Admins & Accountants)
  app.get('/api/org/salary-sheets/:id/records', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sheetId = Number(req.params.id);

      const sheet = await queryOne('SELECT * FROM salary_sheets WHERE id = ? AND organization_id = ?', [sheetId, orgId]);
      if (!sheet) {
        res.status(404).json({ error: 'Salary sheet not found.' });
        return;
      }

      const records = await queryAll(
        `SELECT
           msr.*,
           u.full_name as staff_name, COALESCE(u.email, '') as staff_email, u.mobile as staff_mobile,
           COALESCE(r.name, NULLIF(u.persistent_role, ''), 'staff') as role,
           COALESCE(NULLIF(ssp.designation, ''), NULLIF(tp.designation, ''), COALESCE(r.display_name, 'Staff')) as designation,
           COALESCE(NULLIF(ssp.joining_date, ''), tp.hire_date, date(u.created_at)) as joining_date
         FROM monthly_salary_records msr
         JOIN users u ON u.id = msr.staff_user_id
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id
         LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = msr.organization_id
         LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = msr.organization_id
         WHERE msr.salary_sheet_id = ? AND msr.organization_id = ?
         ORDER BY u.full_name ASC`,
        [sheetId, orgId]
      );

      const deductions = await queryAll(
        `SELECT sd.*, u.full_name as applied_by_name
         FROM salary_deductions sd
         LEFT JOIN users u ON u.id = sd.applied_by
         WHERE sd.organization_id = ? AND sd.salary_month = ? AND sd.salary_year = ?`,
        [(sheet as any).organization_id, (sheet as any).salary_month, (sheet as any).salary_year]
      );

      res.json({ sheet, records, deductions });
    } catch (err) {
      console.error('Get salary records failed:', err);
      res.status(500).json({ error: 'Failed to load salary sheet records.' });
    }
  });

  // 7. Apply Salary Deduction
  app.post('/api/org/salary-deductions', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const staffUserId = Number(req.body?.staffUserId);
      const month = Number(req.body?.month);
      const year = Number(req.body?.year);
      const deductionAmount = Number(req.body?.deductionAmount);
      const deductionReason = sanitizeText(req.body?.deductionReason, 250);

      if (!Number.isInteger(staffUserId) || staffUserId <= 0) {
        res.status(400).json({ error: 'Valid staff member is required.' });
        return;
      }
      if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
        res.status(400).json({ error: 'Valid salary month and year are required.' });
        return;
      }
      if (!Number.isFinite(deductionAmount) || deductionAmount <= 0) {
        res.status(400).json({ error: 'Valid deduction amount greater than 0 is required.' });
        return;
      }
      if (!deductionReason || deductionReason.length < 3) {
        res.status(400).json({ error: 'A mandatory deduction reason/explanation is required.' });
        return;
      }

      const profile = await queryOne<{ basic_salary: number }>(
        'SELECT basic_salary FROM staff_salary_profiles WHERE user_id = ? AND organization_id = ?',
        [staffUserId, orgId]
      );
      if (!profile) {
        res.status(404).json({ error: 'Staff salary profile not found.' });
        return;
      }

      if (deductionAmount > Number(profile.basic_salary)) {
        res.status(400).json({ error: `Deduction amount (${deductionAmount}) cannot exceed staff basic salary (${profile.basic_salary}).` });
        return;
      }

      await withTransaction(async (tx) => {
        const salaryRecord = await queryOne<{ id: number; salary_sheet_id: number; payment_status: string }>(
          'SELECT id, salary_sheet_id, payment_status FROM monthly_salary_records WHERE organization_id = ? AND staff_user_id = ? AND salary_month = ? AND salary_year = ?',
          [orgId, staffUserId, month, year],
          tx
        );

        if (salaryRecord && salaryRecord.payment_status === 'paid') {
          throw new Error('Cannot apply deductions to an already paid salary record.');
        }

        await execSql(
          `INSERT INTO salary_deductions (organization_id, staff_user_id, salary_record_id, salary_month, salary_year, deduction_amount, deduction_reason, applied_by, applied_by_role)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orgId,
            staffUserId,
            salaryRecord?.id ?? null,
            month,
            year,
            deductionAmount,
            deductionReason,
            req.user!.id,
            hasRole(req.user!, 'accountant') ? 'accountant' : 'admin',
          ],
          tx
        );

        if (salaryRecord) {
          const sumRow = await queryOne<{ total_ded: number }>(
            'SELECT COALESCE(SUM(deduction_amount), 0) as total_ded FROM salary_deductions WHERE organization_id = ? AND staff_user_id = ? AND salary_month = ? AND salary_year = ?',
            [orgId, staffUserId, month, year],
            tx
          );
          const totalDed = Number(sumRow?.total_ded ?? 0);
          const net = Math.max(0, Number(profile.basic_salary) - totalDed);

          await execSql(
            `UPDATE monthly_salary_records
             SET total_deduction = ?, net_payable = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [totalDed, net, salaryRecord.id],
            tx
          );

          const sheetTotals = await queryOne<{ total_ded: number; total_net: number }>(
            `SELECT COALESCE(SUM(total_deduction), 0) as total_ded, COALESCE(SUM(net_payable), 0) as total_net
             FROM monthly_salary_records WHERE salary_sheet_id = ?`,
            [(salaryRecord as any).salary_sheet_id],
            tx
          );
          if (sheetTotals) {
            await execSql(
              `UPDATE salary_sheets
               SET total_deduction = ?, total_net_payable = ?, updated_at = datetime('now')
               WHERE id = ?`,
              [sheetTotals.total_ded, sheetTotals.total_net, (salaryRecord as any).salary_sheet_id],
              tx
            );
          }
        }
      });

      res.status(201).json({ message: 'Salary deduction applied successfully.' });
    } catch (err) {
      console.error('Apply salary deduction failed:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to apply salary deduction.' });
    }
  });

  // 8. Mark Salary Records as Paid (Accountant & Admin)
  app.post('/api/org/salary-sheets/:id/mark-paid', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sheetId = Number(req.params.id);
      const recordIds: number[] = Array.isArray(req.body?.recordIds) ? req.body.recordIds.map(Number) : [];
      const paymentMethod = sanitizeText(req.body?.paymentMethod, 30) || 'cash';

      if (recordIds.length === 0) {
        res.status(400).json({ error: 'Select at least one staff salary record to mark as paid.' });
        return;
      }

      const sheet = await queryOne<{ id: number; status: string }>(
        'SELECT id, status FROM salary_sheets WHERE id = ? AND organization_id = ?',
        [sheetId, orgId]
      );
      if (!sheet) {
        res.status(404).json({ error: 'Salary sheet not found.' });
        return;
      }

      await withTransaction(async (tx) => {
        const todayIso = new Date().toISOString().slice(0, 10);
        for (const recId of recordIds) {
          const rec = await queryOne<{ id: number; staff_user_id: number; net_payable: number; payment_status: string }>(
            'SELECT id, staff_user_id, net_payable, payment_status FROM monthly_salary_records WHERE id = ? AND salary_sheet_id = ? AND organization_id = ?',
            [recId, sheetId, orgId],
            tx
          );
          if (!rec || rec.payment_status === 'paid') continue;

          await execSql(
            `UPDATE monthly_salary_records
             SET payment_status = 'paid', payment_date = ?, payment_method = ?, processed_by = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [todayIso, paymentMethod, req.user!.id, recId],
            tx
          );

          await execSql(
            `INSERT INTO salary_payment_history (organization_id, salary_record_id, staff_user_id, paid_amount, payment_date, payment_method, processed_by, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'paid')`,
            [orgId, recId, rec.staff_user_id, rec.net_payable, todayIso, paymentMethod, req.user!.id],
            tx
          );
        }

        const unp = await queryOne<{ count: number }>(
          "SELECT COUNT(*) as count FROM monthly_salary_records WHERE salary_sheet_id = ? AND payment_status != 'paid'",
          [sheetId],
          tx
        );
        const total = await queryOne<{ count: number }>(
          'SELECT COUNT(*) as count FROM monthly_salary_records WHERE salary_sheet_id = ?',
          [sheetId],
          tx
        );

        const unpCount = Number(unp?.count ?? 0);
        const totalCount = Number(total?.count ?? 0);
        const newSheetStatus = unpCount === 0 ? 'fully_paid' : unpCount < totalCount ? 'partially_paid' : 'finalized';

        await execSql(
          "UPDATE salary_sheets SET status = ?, updated_at = datetime('now') WHERE id = ?",
          [newSheetStatus, sheetId],
          tx
        );
      });

      res.json({ message: 'Selected salary records marked as Paid successfully.' });
    } catch (err) {
      console.error('Mark salary paid failed:', err);
      res.status(500).json({ error: 'Failed to process salary distribution.' });
    }
  });

  // 9. Salary Increment Management (List & Create)
  app.get('/api/org/salary-increments', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const increments = await queryAll(
        `SELECT sip.*,
           u.full_name as staff_name, u.email as staff_email,
           COALESCE(ssp.designation, 'Staff') as designation,
           u1.full_name as prepared_by_name,
           u2.full_name as approved_by_name
         FROM salary_increment_proposals sip
         JOIN users u ON u.id = sip.staff_user_id
         LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id
         LEFT JOIN users u1 ON u1.id = sip.prepared_by
         LEFT JOIN users u2 ON u2.id = sip.approved_by
         WHERE sip.organization_id = ?
         ORDER BY sip.id DESC`,
        [orgId]
      );
      res.json({ increments });
    } catch (err) {
      console.error('List salary increments failed:', err);
      res.status(500).json({ error: 'Failed to load salary increments.' });
    }
  });

  app.post('/api/org/salary-increments', requireAuth, requireRole(SALARY_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const staffUserId = Number(req.body?.staffUserId);
      const incrementAmount = Number(req.body?.incrementAmount);
      const effectiveDate = sanitizeText(req.body?.effectiveDate, 20) || new Date().toISOString().slice(0, 10);
      const reason = sanitizeText(req.body?.reason, 250);

      if (!Number.isInteger(staffUserId) || staffUserId <= 0) {
        res.status(400).json({ error: 'Valid staff member is required.' });
        return;
      }
      if (!Number.isFinite(incrementAmount) || incrementAmount === 0) {
        res.status(400).json({ error: 'Valid increment amount is required.' });
        return;
      }
      if (!reason || reason.length < 3) {
        res.status(400).json({ error: 'Mandatory reason for salary increment is required.' });
        return;
      }

      const profile = await queryOne<{ basic_salary: number }>(
        'SELECT basic_salary FROM staff_salary_profiles WHERE user_id = ? AND organization_id = ?',
        [staffUserId, orgId]
      );
      if (!profile) {
        res.status(404).json({ error: 'Staff salary profile not found.' });
        return;
      }

      const currentSalary = Number(profile.basic_salary);
      const proposedSalary = currentSalary + incrementAmount;

      if (proposedSalary < 0) {
        res.status(400).json({ error: 'Proposed salary cannot be negative.' });
        return;
      }

      await execSql(
        `INSERT INTO salary_increment_proposals (organization_id, staff_user_id, current_salary, increment_amount, proposed_salary, reason, effective_date, status, prepared_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_approval', ?)`,
        [orgId, staffUserId, currentSalary, incrementAmount, proposedSalary, reason, effectiveDate, req.user!.id]
      );

      res.status(201).json({ message: 'Salary increment proposal created successfully.' });
    } catch (err) {
      console.error('Create salary increment failed:', err);
      res.status(500).json({ error: 'Failed to create increment proposal.' });
    }
  });

  // 10. Approve or Reject Increment Proposal
  app.patch('/api/org/salary-increments/:id/status', requireAuth, requireRole(SALARY_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const incrementId = Number(req.params.id);
      const action = sanitizeText(req.body?.action, 20);
      const rejectionReason = sanitizeText(req.body?.rejectionReason, 250);

      if (!['approve', 'reject'].includes(action)) {
        res.status(400).json({ error: 'Valid action (approve or reject) is required.' });
        return;
      }

      const proposal = await queryOne<{
        id: number;
        staff_user_id: number;
        current_salary: number;
        proposed_salary: number;
        effective_date: string;
        status: string;
        reason?: string;
        supporting_document?: string;
        prepared_by?: number;
      }>('SELECT * FROM salary_increment_proposals WHERE id = ? AND organization_id = ?', [incrementId, orgId]);

      if (!proposal) {
        res.status(404).json({ error: 'Increment proposal not found.' });
        return;
      }

      if (proposal.status !== 'pending_approval') {
        res.status(400).json({ error: 'Only pending increment proposals can be approved or rejected.' });
        return;
      }

      if (action === 'reject') {
        if (!rejectionReason) {
          res.status(400).json({ error: 'A rejection reason is required.' });
          return;
        }
        await execSql(
          `UPDATE salary_increment_proposals
           SET status = 'rejected', rejection_reason = ?, approved_by = ?, approved_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
          [rejectionReason, req.user!.id, incrementId]
        );
        res.json({ message: 'Salary increment proposal rejected.' });
        return;
      }

      await withTransaction(async (tx) => {
        await execSql(
          `UPDATE salary_increment_proposals
           SET status = 'approved', approved_by = ?, approved_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
          [req.user!.id, incrementId],
          tx
        );

        await execSql(
          `UPDATE staff_salary_profiles
           SET basic_salary = ?, updated_at = datetime('now')
           WHERE user_id = ? AND organization_id = ?`,
          [proposal.proposed_salary, proposal.staff_user_id, orgId],
          tx
        );

        const salHistRes = await execSql(
          `INSERT INTO salary_history (organization_id, staff_user_id, previous_salary, new_salary, change_type, effective_date, reason, reference_increment_id, changed_by)
           VALUES (?, ?, ?, ?, 'increment', ?, ?, ?, ?)`,
          [
            orgId,
            proposal.staff_user_id,
            proposal.current_salary,
            proposal.proposed_salary,
            proposal.effective_date,
            proposal.reason || 'Approved salary increment proposal',
            incrementId,
            req.user!.id,
          ],
          tx
        );

        await execSql(
          `INSERT OR IGNORE INTO employee_service_events (
             organization_id, employee_user_id, event_type,
             previous_salary, new_salary,
             effective_date, reason, comments, supporting_document,
             record_source, approval_status,
             salary_increment_id, salary_history_id,
             created_by, approved_by, approved_at
           ) VALUES (?, ?, 'salary_increment', ?, ?, ?, ?, '', ?, 'system', 'approved', ?, ?, ?, ?, datetime('now'))`,
          [
            orgId,
            proposal.staff_user_id,
            proposal.current_salary,
            proposal.proposed_salary,
            proposal.effective_date,
            proposal.reason || 'Approved salary increment proposal',
            proposal.supporting_document || '',
            incrementId,
            salHistRes.lastInsertRowid || null,
            proposal.prepared_by || req.user!.id,
            req.user!.id,
          ],
          tx
        );
      });

      res.json({ message: 'Salary increment approved and applied successfully.' });
    } catch (err) {
      console.error('Approve increment failed:', err);
      res.status(500).json({ error: 'Failed to process increment approval.' });
    }
  });

  // 11. Staff Personal Salary API (For teachers, staff, and others)
  app.get('/api/staff/my-salary', requireAuth, requireRole(ALL_STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const orgId = req.user!.organizationId;

      const profile = await queryOne(
        `SELECT ssp.*, u.full_name, u.email, u.mobile, COALESCE(u.persistent_role, 'staff') as role
         FROM staff_salary_profiles ssp
         JOIN users u ON u.id = ssp.user_id
         WHERE ssp.user_id = ? AND (? IS NULL OR ssp.organization_id = ?)`,
        [userId, orgId, orgId]
      );

      const records = await queryAll(
        `SELECT msr.*, ss.status as sheet_status
         FROM monthly_salary_records msr
         JOIN salary_sheets ss ON ss.id = msr.salary_sheet_id
         WHERE msr.staff_user_id = ?
         ORDER BY msr.salary_year DESC, msr.salary_month DESC`,
        [userId]
      );

      const deductions = await queryAll(
        `SELECT * FROM salary_deductions WHERE staff_user_id = ? ORDER BY id DESC`,
        [userId]
      );

      const history = await queryAll(
        `SELECT sh.*, u.full_name as changed_by_name
         FROM salary_history sh
         LEFT JOIN users u ON u.id = sh.changed_by
         WHERE sh.staff_user_id = ?
         ORDER BY sh.id DESC`,
        [userId]
      );

      res.json({
        profile: profile || {
          user_id: userId,
          full_name: req.user!.fullName,
          email: req.user!.email,
          designation: req.user!.roles.includes('teacher') ? 'Teacher' : 'Staff Member',
          joining_date: new Date().toISOString().slice(0, 10),
          basic_salary: 0,
          employment_status: 'active',
        },
        records,
        deductions,
        history,
      });
    } catch (err) {
      console.error('Get my salary failed:', err);
      res.status(500).json({ error: 'Failed to load personal salary history.' });
    }
  });

  // 12. List Salary Deductions (Admins & Accountants)
  app.get('/api/org/salary-deductions', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const year = req.query.year ? Number(req.query.year) : null;
      const month = req.query.month ? Number(req.query.month) : null;
      const staffUserId = req.query.staffUserId ? Number(req.query.staffUserId) : null;

      let whereClause = 'WHERE sd.organization_id = ?';
      const params: Array<number> = [orgId];
      if (year && Number.isInteger(year)) {
        whereClause += ' AND sd.salary_year = ?';
        params.push(year);
      }
      if (month && Number.isInteger(month)) {
        whereClause += ' AND sd.salary_month = ?';
        params.push(month);
      }
      if (staffUserId && Number.isInteger(staffUserId)) {
        whereClause += ' AND sd.staff_user_id = ?';
        params.push(staffUserId);
      }

      const deductions = await queryAll(
        `SELECT sd.*,
           u.full_name as staff_name,
           COALESCE(u.email, '') as staff_email,
           COALESCE(NULLIF(ssp.designation, ''), NULLIF(tp.designation, ''), 'Staff') as designation,
           COALESCE(msr.payment_status, 'unpaid') as salary_payment_status,
           ab.full_name as applied_by_name
         FROM salary_deductions sd
         JOIN users u ON u.id = sd.staff_user_id
         LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = sd.organization_id
         LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = sd.organization_id
         LEFT JOIN monthly_salary_records msr ON msr.id = sd.salary_record_id
         LEFT JOIN users ab ON ab.id = sd.applied_by
         ${whereClause}
         ORDER BY sd.id DESC`,
        params
      );
      res.json({ deductions });
    } catch (err) {
      console.error('List salary deductions failed:', err);
      res.status(500).json({ error: 'Failed to load salary deductions.' });
    }
  });

  // 13. List Salary Payment History (Admins & Accountants)
  app.get('/api/org/salary-payment-history', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const year = req.query.year ? Number(req.query.year) : null;
      const month = req.query.month ? Number(req.query.month) : null;
      const staffUserId = req.query.staffUserId ? Number(req.query.staffUserId) : null;

      let whereClause = 'WHERE sph.organization_id = ?';
      const params: Array<number> = [orgId];
      if (year && Number.isInteger(year)) {
        whereClause += ' AND msr.salary_year = ?';
        params.push(year);
      }
      if (month && Number.isInteger(month)) {
        whereClause += ' AND msr.salary_month = ?';
        params.push(month);
      }
      if (staffUserId && Number.isInteger(staffUserId)) {
        whereClause += ' AND sph.staff_user_id = ?';
        params.push(staffUserId);
      }

      const payments = await queryAll(
        `SELECT sph.*,
           msr.salary_month, msr.salary_year, msr.basic_salary, msr.total_deduction, msr.net_payable,
           u.full_name as staff_name, COALESCE(u.email, '') as staff_email,
           COALESCE(NULLIF(ssp.designation, ''), NULLIF(tp.designation, ''), 'Staff') as designation,
           pb.full_name as processed_by_name
         FROM salary_payment_history sph
         JOIN monthly_salary_records msr ON msr.id = sph.salary_record_id
         JOIN users u ON u.id = sph.staff_user_id
         LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = sph.organization_id
         LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = sph.organization_id
         LEFT JOIN users pb ON pb.id = sph.processed_by
         ${whereClause}
         ORDER BY sph.id DESC`,
        params
      );
      res.json({ payments });
    } catch (err) {
      console.error('List salary payment history failed:', err);
      res.status(500).json({ error: 'Failed to load salary payment history.' });
    }
  });

  // 14. Individual Staff Salary Revision & Payment History (Admins & Accountants)
  app.get('/api/org/staff-salaries/:userId/history', requireAuth, requireRole(FINANCE_AND_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Valid staff user ID is required.' });
        return;
      }

      const [profile, salaryHistory, monthlyRecords, deductions] = await Promise.all([
        queryOne(
          `SELECT ssp.*, u.full_name, COALESCE(u.email, '') as email, u.mobile,
             COALESCE(r.name, NULLIF(u.persistent_role, ''), 'staff') as role,
             COALESCE(NULLIF(ssp.designation, ''), NULLIF(tp.designation, ''), COALESCE(r.display_name, 'Staff')) as designation
           FROM users u
           LEFT JOIN user_roles ur ON ur.user_id = u.id
           LEFT JOIN roles r ON r.id = ur.role_id
           LEFT JOIN staff_salary_profiles ssp ON ssp.user_id = u.id AND ssp.organization_id = u.organization_id
           LEFT JOIN teacher_profiles tp ON tp.user_id = u.id AND tp.organization_id = u.organization_id
           WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0`,
          [targetUserId, orgId]
        ),
        queryAll(
          `SELECT sh.*, cb.full_name as changed_by_name
           FROM salary_history sh
           LEFT JOIN users cb ON cb.id = sh.changed_by
           WHERE sh.organization_id = ? AND sh.staff_user_id = ?
           ORDER BY sh.id DESC`,
          [orgId, targetUserId]
        ),
        queryAll(
          `SELECT msr.*, ss.status as sheet_status, pb.full_name as processed_by_name
           FROM monthly_salary_records msr
           JOIN salary_sheets ss ON ss.id = msr.salary_sheet_id
           LEFT JOIN users pb ON pb.id = msr.processed_by
           WHERE msr.organization_id = ? AND msr.staff_user_id = ?
           ORDER BY msr.salary_year DESC, msr.salary_month DESC`,
          [orgId, targetUserId]
        ),
        queryAll(
          `SELECT sd.*, ab.full_name as applied_by_name
           FROM salary_deductions sd
           LEFT JOIN users ab ON ab.id = sd.applied_by
           WHERE sd.organization_id = ? AND sd.staff_user_id = ?
           ORDER BY sd.id DESC`,
          [orgId, targetUserId]
        ),
      ]);

      if (!profile) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }

      res.json({ profile, salaryHistory, monthlyRecords, deductions });
    } catch (err) {
      console.error('Load individual staff salary history failed:', err);
      res.status(500).json({ error: 'Failed to load staff salary history.' });
    }
  });
}
