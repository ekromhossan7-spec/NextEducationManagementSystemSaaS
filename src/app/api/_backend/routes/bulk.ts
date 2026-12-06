import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { ensureInstitutionDefaults, execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  ACADEMIC_ROLES,
  encryptSecret,
  FINANCE_ROLES,
  hasRole,
  hashPassword,
  logActivity,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  type AuthRequest,
  type RoleName,
} from '../auth';
import { parseCsvText } from '../csv';
import {
  addDaysToIsoDate,
  checkOrgUserLimit,
  generateOrgCode,
  generateTemporaryPassword,
  generateUniqueNumericOrgCode,
  generateUniqueStudentCode,
  generateUniqueStudentLoginUserId,
  getTodayIsoDate,
  isValidEmail,
  sanitizeText,
  setUserRole,
} from '../helpers';
import { recalculateExamResults } from './exams';

interface BulkRowError {
  row: number;
  message: string;
}

export function registerBulkRoutes(app: Express): void {
  // =========================================================================
  // BULK IMPORT PREVIEW: STUDENTS
  // =========================================================================
  app.post(
    '/api/org/bulk/preview-students',
    requireAuth,
    requireRole([...ORG_ADMIN_ROLES, 'academic_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 2000);
        const [classes, existingUsers, existingCodes] = await Promise.all([
          queryAll<{ id: number; code: string; name: string }>(
            'SELECT id, code, name FROM classes WHERE organization_id = ?',
            [orgId]
          ),
          queryAll<{ email: string }>(
            'SELECT email FROM users WHERE email IS NOT NULL AND COALESCE(is_deleted, 0) = 0'
          ),
          queryAll<{ student_code: string }>(
            'SELECT sp.student_code FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0',
            [orgId]
          ),
        ]);
        const classByCode = new Map(classes.map((c) => [c.code.toUpperCase(), Number(c.id)]));
        const classByName = new Map(classes.map((c) => [c.name.toLowerCase(), Number(c.id)]));
        const existingEmails = new Set(existingUsers.map((u) => String(u.email).toLowerCase()));
        const existingStudentCodes = new Set(existingCodes.map((s) => String(s.student_code)));

        let validCount = 0;
        let errorCount = 0;
        const rows: Array<{
          rowNum: number;
          fullName: string;
          email: string;
          studentCode: string;
          admissionNumber: string;
          className: string;
          errors: string[];
        }> = [];

        const seenEmails = new Set<string>();
        const seenCodes = new Set<string>();

        for (let idx = 0; idx < parsed.rows.length; idx++) {
          const rowNum = idx + 2;
          const r = parsed.rows[idx];
          const fullName = sanitizeText(r.full_name || r.name, 120);
          const email = sanitizeText(r.email, 160).toLowerCase();
          const studentCode = sanitizeText(r.student_code, 40);
          const admissionNumber = sanitizeText(r.admission_number, 40);
          const clsCode = sanitizeText(r.class_code || r.class || r.class_name, 60);

          const errors: string[] = [];
          if (!fullName || fullName.length < 2) errors.push('Missing/invalid full name');
          if (email) {
            if (!isValidEmail(email)) errors.push('Invalid email');
            else if (existingEmails.has(email) || seenEmails.has(email)) errors.push('Email already exists');
            else seenEmails.add(email);
          }
          if (studentCode) {
            if (!/^\d+$/.test(studentCode)) errors.push('Student ID must be numeric digits only');
            else if (existingStudentCodes.has(studentCode) || seenCodes.has(studentCode)) errors.push('Student ID already exists');
            else seenCodes.add(studentCode);
          }

          let classId: number | null = null;
          if (clsCode) {
            classId = classByCode.get(clsCode.toUpperCase()) ?? classByName.get(clsCode.toLowerCase()) ?? null;
            if (!classId) errors.push(`Class "${clsCode}" not found`);
          }

          if (errors.length > 0) {
            errorCount++;
          } else {
            validCount++;
          }

          rows.push({
            rowNum,
            fullName,
            email,
            studentCode,
            admissionNumber,
            className: clsCode,
            errors,
          });
        }

        res.json({ validCount, errorCount, rows });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'CSV preview failed.' });
      }
    }
  );

  // =========================================================================
  // BULK IMPORT: STUDENTS, TEACHERS & STAFF
  // =========================================================================
  app.post(
    '/api/org/bulk/import-users',
    requireAuth,
    requireRole([...ORG_ADMIN_ROLES, 'academic_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const kind = sanitizeText(req.body?.kind, 20) || 'student';
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        const explicitDefaultPassword =
          typeof req.body?.defaultPassword === 'string' && req.body.defaultPassword.length >= 8
            ? req.body.defaultPassword
            : '';

        if (!['student', 'teacher', 'staff'].includes(kind)) {
          res.status(400).json({ error: 'Invalid import kind. Must be student, teacher, or staff.' });
          return;
        }
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 2000);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No data rows found in CSV.' });
          return;
        }

        const isAdminActor = ORG_ADMIN_ROLES.some((r) => hasRole(req.user, r));
        const [classes, sections, activeSession] = await Promise.all([
          queryAll<{ id: number; code: string; name: string }>(
            'SELECT id, code, name FROM classes WHERE organization_id = ?',
            [orgId]
          ),
          queryAll<{ id: number; class_id: number; name: string }>(
            'SELECT id, class_id, name FROM sections WHERE organization_id = ?',
            [orgId]
          ),
          queryOne<{ id: number }>(
            "SELECT id FROM academic_sessions WHERE organization_id = ? AND status = 'active' LIMIT 1",
            [orgId]
          ),
        ]);

        const classByCode = new Map(classes.map((c) => [c.code.toUpperCase(), Number(c.id)]));
        const classByName = new Map(classes.map((c) => [c.name.toLowerCase(), Number(c.id)]));

        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];
        const generatedCredentials: Array<{
          userId: number;
          fullName: string;
          studentCode: string;
          loginUserId: string;
          temporaryPassword: string;
        }> = [];

        for (let idx = 0; idx < parsed.rows.length; idx++) {
          const rowNum = idx + 2;
          const r = parsed.rows[idx];
          const fullName = sanitizeText(r.full_name || r.name, 120);
          const email = sanitizeText(r.email, 160).toLowerCase();

          let role: RoleName = kind === 'teacher' ? 'teacher' : 'student';
          if (kind === 'staff') {
            const requestedRole = sanitizeText(r.role, 30) as RoleName;
            const allowedStaff: RoleName[] = isAdminActor
              ? ['org_admin', 'academic_admin', 'accountant', 'teacher', 'guardian']
              : ['teacher', 'guardian'];
            role = allowedStaff.includes(requestedRole) ? requestedRole : 'teacher';
          }

          if (!fullName || fullName.length < 2) {
            errors.push({ row: rowNum, message: 'Missing or invalid full_name.' });
            skippedCount++;
            continue;
          }
          if (role !== 'student') {
            if (!isValidEmail(email)) {
              errors.push({ row: rowNum, message: `Invalid email "${r.email || ''}".` });
              skippedCount++;
              continue;
            }
          } else if (email && !isValidEmail(email)) {
            errors.push({ row: rowNum, message: `Invalid email "${r.email || ''}".` });
            skippedCount++;
            continue;
          }

          const providedStudentCode = sanitizeText(r.student_code, 40);
          if (role === 'student' && providedStudentCode && !/^\d+$/.test(providedStudentCode)) {
            errors.push({ row: rowNum, message: `Student ID "${providedStudentCode}" must be numeric digits only.` });
            skippedCount++;
            continue;
          }

          const limitCheck = await checkOrgUserLimit(orgId);
          if (!limitCheck.allowed) {
            errors.push({ row: rowNum, message: limitCheck.reason || 'Plan user limit reached.' });
            skippedCount += parsed.rows.length - idx;
            break;
          }

          if (email) {
            const dup = await queryOne('SELECT id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0', [email]);
            if (dup) {
              errors.push({ row: rowNum, message: `Email "${email}" already exists.` });
              skippedCount++;
              continue;
            }
          }

          let classId: number | null = null;
          let sectionId: number | null = null;
          if (role === 'student') {
            const clsCode = sanitizeText(r.class_code || r.class || r.class_name, 60);
            if (clsCode) {
              classId = classByCode.get(clsCode.toUpperCase()) ?? classByName.get(clsCode.toLowerCase()) ?? null;
              if (!classId) {
                errors.push({ row: rowNum, message: `Class "${clsCode}" not found in this institution.` });
                skippedCount++;
                continue;
              }
            }
            const secName = sanitizeText(r.section_name || r.section, 60).toLowerCase();
            if (classId && secName) {
              const matchedSec = sections.find(
                (s) => Number(s.class_id) === classId && s.name.toLowerCase() === secName
              );
              if (matchedSec) sectionId = Number(matchedSec.id);
            }
            if (providedStudentCode) {
              const dupCode = await queryOne(
                'SELECT sp.user_id FROM student_profiles sp JOIN users u ON u.id = sp.user_id WHERE sp.organization_id = ? AND sp.student_code = ? AND COALESCE(u.is_deleted, 0) = 0',
                [orgId, providedStudentCode]
              );
              if (dupCode) {
                errors.push({ row: rowNum, message: `Student ID "${providedStudentCode}" already exists.` });
                skippedCount++;
                continue;
              }
            }
          }

          const rowPassword =
            r.password && r.password.length >= 8
              ? r.password
              : explicitDefaultPassword || (role === 'student' ? generateTemporaryPassword() : 'EduPass@2026');
          const status = r.status === 'inactive' ? 'inactive' : 'active';
          const passwordHash = await hashPassword(rowPassword);

          const importedStudent = await withTransaction(async (tx) => {
            const loginUserId = role === 'student' ? await generateUniqueStudentLoginUserId(orgId, tx) : null;
            const userRes = await execSql(
              `INSERT INTO users (organization_id, full_name, email, login_user_id, password_hash, status, email_verified)
               VALUES (?, ?, ?, ?, ?, ?, 1)`,
              [orgId, fullName, email || null, loginUserId, passwordHash, status],
              tx
            );
            const createdId = userRes.lastInsertRowid;
            await setUserRole(createdId, role, tx);

            if (role === 'teacher') {
              await execSql(
                `INSERT INTO teacher_profiles (user_id, organization_id, employee_code, designation, department, qualification, mobile, address)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  createdId,
                  orgId,
                  sanitizeText(r.employee_code, 40) || `TCH-${String(createdId).padStart(3, '0')}`,
                  sanitizeText(r.designation, 80) || 'Assistant Teacher',
                  sanitizeText(r.department, 80),
                  sanitizeText(r.qualification, 120),
                  sanitizeText(r.mobile, 40),
                  sanitizeText(r.address, 200),
                ],
                tx
              );
              return null;
            } else if (role === 'student') {
              const studentCode = providedStudentCode || (await generateUniqueStudentCode(orgId, tx));
              const admissionNumber =
                sanitizeText(r.admission_number, 40) || `ADM-${new Date().getFullYear()}-${studentCode}`;
              const rollNumber = sanitizeText(r.roll_number, 20) || String(createdId);
              const admissionDate = sanitizeText(r.admission_date, 20) || getTodayIsoDate();

              await execSql(
                `INSERT INTO student_profiles (
                   user_id, organization_id, class_id, section_id, session_id, student_code, admission_number, roll_number,
                   admission_date, date_of_birth, gender, blood_group, guardian_name, guardian_phone, guardian_email,
                   present_address, emergency_contact, encrypted_login_password, password_changed_by_student
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
                [
                  createdId,
                  orgId,
                  classId,
                  sectionId,
                  activeSession ? Number(activeSession.id) : null,
                  studentCode,
                  admissionNumber,
                  rollNumber,
                  admissionDate,
                  sanitizeText(r.date_of_birth, 20),
                  sanitizeText(r.gender, 20),
                  sanitizeText(r.blood_group, 10),
                  sanitizeText(r.guardian_name || r.father_name, 120),
                  sanitizeText(r.guardian_phone || r.father_mobile, 40),
                  sanitizeText(r.guardian_email, 160),
                  sanitizeText(r.present_address || r.address, 240),
                  sanitizeText(r.emergency_contact, 40),
                  await encryptSecret(rowPassword),
                ],
                tx
              );

              if (activeSession && classId) {
                await execSql(
                  `INSERT OR IGNORE INTO student_enrollments (organization_id, student_user_id, session_id, class_id, section_id, roll_number, status)
                   VALUES (?, ?, ?, ?, ?, ?, 'active')`,
                  [orgId, createdId, Number(activeSession.id), classId, sectionId, rollNumber],
                  tx
                );
              }
              return {
                userId: createdId,
                fullName,
                studentCode,
                loginUserId: loginUserId || '',
                temporaryPassword: rowPassword,
              };
            }
            return null;
          });

          if (importedStudent) {
            generatedCredentials.push(importedStudent);
          }
          importedCount++;
        }

        await logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: `Bulk Imported ${kind}s`,
          module: 'Users',
          details: `${importedCount} imported, ${skippedCount} skipped`,
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          generatedCredentials: generatedCredentials.slice(0, 200),
          message: `Imported ${importedCount} ${kind} record(s) (${skippedCount} skipped).`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Bulk user import failed.';
        res.status(400).json({ error: msg });
      }
    }
  );

  // =========================================================================
  // BULK IMPORT: CLASSES
  // =========================================================================
  app.post(
    '/api/org/bulk/import-classes',
    requireAuth,
    requireRole(ACADEMIC_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 500);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No data rows found in CSV.' });
          return;
        }

        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];

        await withTransaction(async (tx) => {
          for (let idx = 0; idx < parsed.rows.length; idx++) {
            const rowNum = idx + 2;
            const r = parsed.rows[idx];
            const name = sanitizeText(r.name || r.class_name, 100);
            const code = sanitizeText(r.code || r.class_code, 30).toUpperCase();
            if (!name || !code) {
              errors.push({ row: rowNum, message: 'Both name and code are required.' });
              skippedCount++;
              continue;
            }
            const gradeLevel = sanitizeText(r.grade_level, 40);
            const classOrder = Number(r.class_order || idx + 1) || 1;
            const capacity = Number(r.capacity || 60) || 60;
            const schedule = sanitizeText(r.schedule, 120);
            const room = sanitizeText(r.room, 40);

            const info = await execSql(
              `INSERT OR IGNORE INTO classes (organization_id, name, code, grade_level, class_order, capacity, schedule, room)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              [orgId, name, code, gradeLevel, classOrder, capacity, schedule, room],
              tx
            );
            if (info.rowsAffected > 0) importedCount++;
            else {
              errors.push({ row: rowNum, message: `Class code "${code}" already exists.` });
              skippedCount++;
            }
          }
        });

        await logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: 'Bulk Imported Classes',
          module: 'Academic',
          details: `${importedCount} imported, ${skippedCount} skipped`,
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          message: `Imported ${importedCount} class(es) (${skippedCount} skipped).`,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk class import failed.' });
      }
    }
  );

  // =========================================================================
  // BULK IMPORT: SUBJECTS
  // =========================================================================
  app.post(
    '/api/org/bulk/import-subjects',
    requireAuth,
    requireRole(ACADEMIC_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 500);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No data rows found in CSV.' });
          return;
        }

        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];

        await withTransaction(async (tx) => {
          for (let idx = 0; idx < parsed.rows.length; idx++) {
            const rowNum = idx + 2;
            const r = parsed.rows[idx];
            const name = sanitizeText(r.name || r.subject_name, 100);
            const code = sanitizeText(r.code || r.subject_code, 30).toUpperCase();
            if (!name || !code) {
              errors.push({ row: rowNum, message: 'Both name and code are required.' });
              skippedCount++;
              continue;
            }
            const fullMarks = Number(r.default_full_marks || r.full_marks || 100);
            const passMarks = Number(r.default_pass_marks || r.pass_marks || 33);
            if (!Number.isFinite(fullMarks) || fullMarks !== 100 || !Number.isFinite(passMarks) || passMarks < 0 || passMarks > 100) {
              errors.push({ row: rowNum, message: 'Subject Full Marks must be 100 and Pass Marks between 0 and 100.' });
              skippedCount++;
              continue;
            }

            const info = await execSql(
              `INSERT OR IGNORE INTO subjects (organization_id, name, code, default_full_marks, default_pass_marks)
               VALUES (?, ?, ?, ?, ?)`,
              [orgId, name, code, fullMarks, passMarks],
              tx
            );
            if (info.rowsAffected > 0) importedCount++;
            else {
              errors.push({ row: rowNum, message: `Subject code "${code}" already exists.` });
              skippedCount++;
            }
          }
        });

        await logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: 'Bulk Imported Subjects',
          module: 'Academic',
          details: `${importedCount} imported, ${skippedCount} skipped`,
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          message: `Imported ${importedCount} subject(s) (${skippedCount} skipped).`,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk subject import failed.' });
      }
    }
  );

  // =========================================================================
  // BULK IMPORT: EXAMINATION MARKS
  // =========================================================================
  app.post(
    '/api/org/bulk/import-marks',
    requireAuth,
    requireRole([...ACADEMIC_ROLES, 'teacher']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const examinationId = Number(req.body?.examinationId);
        const subjectId = Number(req.body?.subjectId);
        const action = req.body?.action === 'submitted' ? 'submitted' : 'draft';
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';

        if (!examinationId || !subjectId || !csvText.trim()) {
          res.status(400).json({ error: 'Examination, subject, and CSV content are required.' });
          return;
        }

        const exam = await queryOne<{ id: number; session_id: number; class_id: number; approval_status: string; name: string }>(
          'SELECT id, session_id, class_id, approval_status, name FROM examinations WHERE id = ? AND organization_id = ?',
          [examinationId, orgId]
        );
        if (!exam) {
          res.status(404).json({ error: 'Examination not found.' });
          return;
        }
        const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
        const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');

        if (exam.approval_status === 'published' || (isTeacherOnly && exam.approval_status === 'approved')) {
          res.status(409).json({
            error: 'Examination is already approved/published. Use Post-Publication Revision for changes.',
          });
          return;
        }

        if (isTeacherOnly) {
          const isClassTeacher = await queryOne(
            'SELECT id FROM classes WHERE id = ? AND organization_id = ? AND teacher_id = ?',
            [exam.class_id, orgId, req.user!.id]
          );
          const isSubjectTeacher = await queryOne(
            'SELECT id FROM class_subjects WHERE organization_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ?',
            [orgId, exam.class_id, subjectId, req.user!.id]
          );
          if (!isClassTeacher && !isSubjectTeacher) {
            res.status(403).json({ error: 'Forbidden: You are not assigned to this class or subject.' });
            return;
          }
        }

        const examSubject = await queryOne<{
          full_marks: number;
          has_practical: number;
          theory_full_marks: number;
          practical_full_marks: number;
        }>(
          'SELECT full_marks, has_practical, theory_full_marks, practical_full_marks FROM examination_subjects WHERE examination_id = ? AND subject_id = ? AND organization_id = ?',
          [examinationId, subjectId, orgId]
        );
        if (!examSubject) {
          res.status(400).json({ error: 'Subject is not configured for this examination.' });
          return;
        }

        const fullMarks = Number(examSubject.full_marks);
        const parsed = parseCsvText(csvText, 1000);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No marks rows found in CSV.' });
          return;
        }

        const classStudents = await queryAll<{ user_id: number; student_code: string; email: string; login_user_id: string }>(
          `SELECT u.id as user_id, sp.student_code, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id
           FROM student_profiles sp
           JOIN users u ON u.id = sp.user_id
           LEFT JOIN student_enrollments se ON se.student_user_id = u.id AND se.session_id = ? AND se.organization_id = ?
           WHERE sp.organization_id = ? AND u.status = 'active' AND COALESCE(u.is_deleted, 0) = 0
             AND (se.class_id = ? OR (se.id IS NULL AND sp.class_id = ?))`,
          [exam.session_id, orgId, orgId, exam.class_id, exam.class_id]
        );
        const byCode = new Map(classStudents.map((s) => [s.student_code.toUpperCase(), Number(s.user_id)]));
        const byLoginId = new Map(
          classStudents.filter((s) => s.login_user_id).map((s) => [s.login_user_id.trim(), Number(s.user_id)])
        );
        const byEmail = new Map(
          classStudents.filter((s) => s.email).map((s) => [s.email.toLowerCase(), Number(s.user_id)])
        );

        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];
        const corrId = globalThis.crypto.randomUUID().slice(0, 12);

        await withTransaction(async (tx) => {
          for (let idx = 0; idx < parsed.rows.length; idx++) {
            const rowNum = idx + 2;
            const r = parsed.rows[idx];
            const code = sanitizeText(r.student_code || r.student_id, 40).toUpperCase();
            const loginId = sanitizeText(r.login_user_id || r.user_id, 20);
            const email = sanitizeText(r.email || r.student_email, 160).toLowerCase();
            const studentUserId =
              (code ? byCode.get(code) : undefined) ??
              (loginId ? byLoginId.get(loginId) : undefined) ??
              (code ? byLoginId.get(code) : undefined) ??
              (email ? byEmail.get(email) : undefined);

            if (!studentUserId) {
              errors.push({ row: rowNum, message: `Student "${code || loginId || email}" not enrolled in this class.` });
              skippedCount++;
              continue;
            }

            const hasPractical = Boolean(examSubject.has_practical);
            let theoryVal = 0;
            let practicalVal = 0;
            let obtained = 0;

            if (hasPractical && (r.theory_marks !== undefined || r.practical_marks !== undefined)) {
              theoryVal = Number(r.theory_marks ?? 0);
              practicalVal = Number(r.practical_marks ?? 0);
              obtained = Math.round((theoryVal + practicalVal) * 100) / 100;
              if (
                !Number.isFinite(theoryVal) ||
                !Number.isFinite(practicalVal) ||
                theoryVal < 0 ||
                practicalVal < 0 ||
                theoryVal > Number(examSubject.theory_full_marks || fullMarks) ||
                practicalVal > Number(examSubject.practical_full_marks || fullMarks) ||
                obtained > fullMarks
              ) {
                errors.push({ row: rowNum, message: `Invalid theory/practical marks (max ${fullMarks}).` });
                skippedCount++;
                continue;
              }
            } else {
              const rawMarks = r.obtained_marks ?? r.marks ?? r.marks_obtained;
              obtained = Number(rawMarks);
              if (rawMarks === '' || rawMarks === undefined || !Number.isFinite(obtained) || obtained < 0 || obtained > fullMarks) {
                errors.push({ row: rowNum, message: `Invalid marks "${rawMarks}" (must be 0-${fullMarks}).` });
                skippedCount++;
                continue;
              }
              theoryVal = obtained;
            }

            const remarks = sanitizeText(r.remarks, 200);

            const prev = await queryOne<{ obtained_marks: number }>(
              'SELECT obtained_marks FROM marks WHERE examination_id = ? AND subject_id = ? AND student_user_id = ?',
              [examinationId, subjectId, studentUserId],
              tx
            );

            await execSql(
              `INSERT INTO marks (organization_id, examination_id, subject_id, student_user_id, obtained_marks, theory_marks, practical_marks, source_type, remarks, status, entered_by_user_id, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'csv', ?, ?, ?, datetime('now'))
               ON CONFLICT(examination_id, subject_id, student_user_id) DO UPDATE SET
                 obtained_marks = excluded.obtained_marks,
                 theory_marks = excluded.theory_marks,
                 practical_marks = excluded.practical_marks,
                 source_type = 'csv',
                 remarks = CASE WHEN excluded.remarks != '' THEN excluded.remarks ELSE marks.remarks END,
                 status = excluded.status,
                 entered_by_user_id = excluded.entered_by_user_id,
                 updated_at = datetime('now')`,
              [orgId, examinationId, subjectId, studentUserId, obtained, theoryVal, practicalVal, remarks, action, req.user!.id],
              tx
            );

            if (!prev || Number(prev.obtained_marks) !== obtained) {
              await logAuditEvent(
                {
                  organizationId: orgId,
                  actor: req.user!,
                  actionType: prev ? 'UPDATE' : 'CREATE',
                  module: 'Examination',
                  entityType: 'Marks',
                  entityId: `exam:${examinationId}-stu:${studentUserId}-sub:${subjectId}`,
                  entityLabel: exam.name,
                  fieldName: 'obtained_marks',
                  previousValue: prev ? prev.obtained_marks : null,
                  newValue: obtained,
                  reason: 'Bulk CSV marks import',
                  correlationId: corrId,
                },
                tx
              );
            }
            importedCount++;
          }

          if (importedCount > 0) {
            if (action === 'submitted' && exam.approval_status === 'draft') {
              await execSql(
                "UPDATE examinations SET approval_status = 'submitted' WHERE id = ? AND organization_id = ?",
                [examinationId, orgId],
                tx
              );
            }
            await recalculateExamResults(orgId, examinationId, 'draft', tx);
          }
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          message: `Imported marks for ${importedCount} student(s) (${skippedCount} skipped).`,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk marks import failed.' });
      }
    }
  );

  // =========================================================================
  // BULK IMPORT: STUDENT FEE DUES
  // =========================================================================
  app.post(
    '/api/org/bulk/import-dues',
    requireAuth,
    requireRole(FINANCE_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 2000);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No due rows found in CSV.' });
          return;
        }

        const [students, purposes, activeSession] = await Promise.all([
          queryAll<{ user_id: number; student_code: string; class_id: number | null; email: string; login_user_id: string }>(
            `SELECT sp.user_id, sp.student_code, sp.class_id, COALESCE(u.email, '') as email, COALESCE(u.login_user_id, '') as login_user_id
             FROM student_profiles sp
             JOIN users u ON u.id = sp.user_id
             WHERE sp.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0`,
            [orgId]
          ),
          queryAll<{ id: number; code: string; name: string }>(
            'SELECT id, code, name FROM fee_purposes WHERE organization_id = ?',
            [orgId]
          ),
          queryOne<{ id: number }>(
            "SELECT id FROM academic_sessions WHERE organization_id = ? AND status = 'active' LIMIT 1",
            [orgId]
          ),
        ]);

        if (!activeSession) {
          res.status(400).json({ error: 'No active academic session found. Activate a session first.' });
          return;
        }

        const stuByCode = new Map(students.map((s) => [s.student_code.toUpperCase(), s]));
        const stuByLoginId = new Map(students.filter((s) => s.login_user_id).map((s) => [s.login_user_id.trim(), s]));
        const stuByEmail = new Map(students.filter((s) => s.email).map((s) => [s.email.toLowerCase(), s]));
        const purposeByCode = new Map(purposes.map((p) => [p.code.toUpperCase(), p]));
        const purposeByName = new Map(purposes.map((p) => [p.name.toLowerCase(), p]));

        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];

        await withTransaction(async (tx) => {
          for (let idx = 0; idx < parsed.rows.length; idx++) {
            const rowNum = idx + 2;
            const r = parsed.rows[idx];
            const sCode = sanitizeText(r.student_code, 40).toUpperCase();
            const sLoginId = sanitizeText(r.login_user_id || r.user_id, 20);
            const sEmail = sanitizeText(r.email || r.student_email, 160).toLowerCase();
            const student =
              (sCode ? stuByCode.get(sCode) : undefined) ??
              (sLoginId ? stuByLoginId.get(sLoginId) : undefined) ??
              (sCode ? stuByLoginId.get(sCode) : undefined) ??
              (sEmail ? stuByEmail.get(sEmail) : undefined);
            if (!student || !student.class_id) {
              errors.push({ row: rowNum, message: `Student "${sCode || sLoginId || sEmail}" not found or unassigned to a class.` });
              skippedCount++;
              continue;
            }

            const fCode = sanitizeText(r.fee_code || r.fee_purpose, 60);
            const purpose =
              purposeByCode.get(fCode.toUpperCase()) ?? purposeByName.get(fCode.toLowerCase());
            if (!purpose) {
              errors.push({ row: rowNum, message: `Fee purpose "${fCode}" not found.` });
              skippedCount++;
              continue;
            }

            const billingPeriod = sanitizeText(r.billing_period || r.period, 40);
            const amount = Number(r.amount);
            const discountAmount = Number(r.discount_amount || 0);
            const lateFee = Number(r.late_fee || 0);
            const dueDate = sanitizeText(r.due_date, 20);

            if (!billingPeriod || !Number.isFinite(amount) || amount < 0 || discountAmount < 0 || lateFee < 0) {
              errors.push({ row: rowNum, message: 'Invalid billing_period or fee amounts.' });
              skippedCount++;
              continue;
            }

            const info = await execSql(
              `INSERT OR IGNORE INTO student_fee_dues (
                 organization_id, student_user_id, session_id, class_id, fee_purpose_id,
                 billing_period, amount, discount_amount, late_fee, paid_amount, status, due_date
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'due', ?)`,
              [
                orgId,
                Number(student.user_id),
                Number(activeSession.id),
                Number(student.class_id),
                Number(purpose.id),
                billingPeriod,
                amount,
                discountAmount,
                lateFee,
                dueDate,
              ],
              tx
            );

            if (info.rowsAffected > 0) importedCount++;
            else {
              errors.push({ row: rowNum, message: `Duplicate due (${student.student_code}, ${purpose.code}, ${billingPeriod}).` });
              skippedCount++;
            }
          }
        });

        await logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: 'Bulk Imported Fee Dues',
          module: 'Finance',
          details: `${importedCount} created, ${skippedCount} skipped`,
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          message: `Imported ${importedCount} fee due(s) (${skippedCount} skipped).`,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk dues import failed.' });
      }
    }
  );

  // =========================================================================
  // SUPER ADMIN BULK IMPORT: INSTITUTIONS (+ OPTIONAL OWNER ACCOUNT)
  // =========================================================================
  app.post(
    '/api/super-admin/bulk/import-organizations',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const csvText = typeof req.body?.csvText === 'string' ? req.body.csvText : '';
        if (!csvText.trim()) {
          res.status(400).json({ error: 'CSV content is required.' });
          return;
        }

        const parsed = parseCsvText(csvText, 500);
        if (parsed.rows.length === 0) {
          res.status(400).json({ error: 'No institution rows found in CSV.' });
          return;
        }

        const plans = await queryAll<{ id: number; name: string; duration_days: number }>(
          'SELECT id, name, duration_days FROM subscription_plans'
        );
        const planByName = new Map(plans.map((p) => [p.name.toLowerCase(), p]));
        const defaultPlan =
          planByName.get('trial') ||
          plans[0] ||
          null;

        const currentYear = new Date().getFullYear();
        let importedCount = 0;
        let skippedCount = 0;
        const errors: BulkRowError[] = [];

        for (let idx = 0; idx < parsed.rows.length; idx++) {
          const rowNum = idx + 2;
          const r = parsed.rows[idx];
          const name = sanitizeText(r.name || r.institution_name, 140);
          const email = sanitizeText(r.email || r.official_email, 160).toLowerCase();
          if (!name || name.length < 2 || !isValidEmail(email)) {
            errors.push({ row: rowNum, message: 'Valid institution name and email are required.' });
            skippedCount++;
            continue;
          }

          const rawCode = sanitizeText(r.code || r.institution_code, 40).toUpperCase();
          const code = rawCode || (await generateOrgCode(name));
          const dupCode = await queryOne('SELECT id FROM organizations WHERE code = ?', [code]);
          if (dupCode) {
            errors.push({ row: rowNum, message: `Institution code "${code}" already exists.` });
            skippedCount++;
            continue;
          }

          const ownerEmail = sanitizeText(r.owner_email, 160).toLowerCase();
          const ownerName = sanitizeText(r.owner_name, 120);
          const ownerPassword = typeof r.owner_password === 'string' && r.owner_password.length >= 8 ? r.owner_password : '';

          if (ownerEmail) {
            if (!isValidEmail(ownerEmail) || !ownerName || !ownerPassword) {
              errors.push({
                row: rowNum,
                message: 'If owner_email is provided, valid owner_name and 8+ char owner_password are required.',
              });
              skippedCount++;
              continue;
            }
            const dupOwner = await queryOne('SELECT id FROM users WHERE email = ? AND COALESCE(is_deleted, 0) = 0', [ownerEmail]);
            if (dupOwner) {
              errors.push({ row: rowNum, message: `Owner email "${ownerEmail}" already exists.` });
              skippedCount++;
              continue;
            }
          }

          const institutionType = ['school', 'college', 'madrasa', 'other'].includes(
            (r.institution_type || '').toLowerCase()
          )
            ? r.institution_type.toLowerCase()
            : 'school';
          const status = r.status === 'inactive' ? 'inactive' : 'active';
          const plan =
            (r.plan_name ? planByName.get(r.plan_name.toLowerCase()) : undefined) || defaultPlan;

          const orgId = await withTransaction(async (tx) => {
            const numericCode = await generateUniqueNumericOrgCode(tx);
            const orgRes = await execSql(
              `INSERT INTO organizations (name, code, numeric_code, email, phone, address, institution_type, website, approval_status, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?)`,
              [
                name,
                code,
                numericCode,
                email,
                sanitizeText(r.phone, 40),
                sanitizeText(r.address, 250),
                institutionType,
                sanitizeText(r.website, 200),
                status,
              ],
              tx
            );
            const createdOrgId = orgRes.lastInsertRowid;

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
          importedCount++;
        }

        await logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Bulk Imported Institutions',
          module: 'Platform',
          details: `${importedCount} imported, ${skippedCount} skipped`,
        });

        res.json({
          importedCount,
          skippedCount,
          errors: errors.slice(0, 50),
          message: `Imported ${importedCount} institution(s) (${skippedCount} skipped).`,
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk institution import failed.' });
      }
    }
  );
}
