import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  ACADEMIC_ROLES,
  hasRole,
  logActivity,
  requireAuth,
  requireRole,
  type AuthRequest,
  type RoleName,
} from '../auth';
import { getTodayIsoDate, isValidIsoDate, sanitizeText } from '../helpers';

const ATTENDANCE_ROLES: RoleName[] = [...ACADEMIC_ROLES, 'teacher'];
const ATTENDANCE_REPORT_ROLES: RoleName[] = ['super_admin', ...ACADEMIC_ROLES];

function isValidCalendarDate(value: string): boolean {
  if (!isValidIsoDate(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

async function getAuthorizedClassForAttendance(
  req: AuthRequest,
  orgId: number,
  classId: number
): Promise<{ id: number; name: string; code: string; grade_level: string } | null> {
  const isAdmin = hasRole(req.user, ...ACADEMIC_ROLES);
  if (isAdmin) {
    const cls = await queryOne<{ id: number; name: string; code: string; grade_level: string }>(
      `SELECT id, name, code, grade_level
       FROM classes
       WHERE id = ? AND organization_id = ?`,
      [classId, orgId]
    );
    return cls || null;
  }

  const cls = await queryOne<{ id: number; name: string; code: string; grade_level: string }>(
    `SELECT DISTINCT c.id, c.name, c.code, c.grade_level
     FROM classes c
     LEFT JOIN class_subjects cs ON cs.class_id = c.id AND cs.organization_id = c.organization_id
     WHERE c.id = ? AND c.organization_id = ? AND (c.teacher_id = ? OR cs.teacher_id = ?)`,
    [classId, orgId, req.user!.id, req.user!.id]
  );
  return cls || null;
}

interface EnrolledAttendanceStudentRow {
  student_user_id: number;
  full_name: string;
  student_code: string;
  roll_number: string;
  section_id: number | null;
  section_name: string | null;
  gender: string;
  photo_url: string;
  saved_status: 'present' | 'absent' | null;
  saved_updated_at: string | null;
  marked_by_name: string | null;
}

async function loadEnrolledStudentsWithAttendance(
  orgId: number,
  sessionId: number,
  classId: number,
  attendanceDate: string,
  sectionId: number | null
): Promise<EnrolledAttendanceStudentRow[]> {
  return queryAll<EnrolledAttendanceStudentRow>(
    `SELECT
       enrolled.student_user_id,
       enrolled.full_name,
       enrolled.student_code,
       enrolled.roll_number,
       enrolled.section_id,
       sec.name as section_name,
       enrolled.gender,
       enrolled.photo_url,
       att.status as saved_status,
       att.updated_at as saved_updated_at,
       marker.full_name as marked_by_name
     FROM (
       SELECT
         se.student_user_id as student_user_id,
         u.full_name as full_name,
         COALESCE(sp.student_code, '') as student_code,
         COALESCE(NULLIF(se.roll_number, ''), sp.roll_number, '') as roll_number,
         COALESCE(se.section_id, sp.section_id) as section_id,
         COALESCE(sp.gender, '') as gender,
         COALESCE(sp.photo_url, '') as photo_url
       FROM student_enrollments se
       JOIN users u ON u.id = se.student_user_id
       LEFT JOIN student_profiles sp ON sp.user_id = u.id AND sp.organization_id = se.organization_id
       WHERE se.organization_id = ?
         AND se.session_id = ?
         AND se.class_id = ?
         AND se.status NOT IN ('transferred', 'withdrawn')
         AND u.status = 'active'
         AND COALESCE(u.is_deleted, 0) = 0
         AND (? IS NULL OR COALESCE(se.section_id, sp.section_id) = ?)

       UNION

       SELECT
         sp.user_id as student_user_id,
         u.full_name as full_name,
         COALESCE(sp.student_code, '') as student_code,
         COALESCE(sp.roll_number, '') as roll_number,
         sp.section_id as section_id,
         COALESCE(sp.gender, '') as gender,
         COALESCE(sp.photo_url, '') as photo_url
       FROM student_profiles sp
       JOIN users u ON u.id = sp.user_id
       WHERE sp.organization_id = ?
         AND sp.class_id = ?
         AND COALESCE(sp.academic_status, 'active') NOT IN ('transferred', 'withdrawn')
         AND u.status = 'active'
         AND COALESCE(u.is_deleted, 0) = 0
         AND (sp.session_id IS NULL OR sp.session_id = ?)
         AND (? IS NULL OR sp.section_id = ?)
         AND NOT EXISTS (
           SELECT 1 FROM student_enrollments se2
           WHERE se2.organization_id = sp.organization_id
             AND se2.student_user_id = sp.user_id
             AND se2.session_id = ?
         )
     ) enrolled
     LEFT JOIN sections sec ON sec.id = enrolled.section_id AND sec.organization_id = ?
     LEFT JOIN student_attendance att
       ON att.organization_id = ?
      AND att.session_id = ?
      AND att.class_id = ?
      AND att.student_user_id = enrolled.student_user_id
      AND att.attendance_date = ?
     LEFT JOIN users marker ON marker.id = att.marked_by_user_id
     ORDER BY
       CASE WHEN TRIM(enrolled.roll_number) GLOB '[0-9]*' THEN 0 ELSE 1 END ASC,
       CAST(NULLIF(enrolled.roll_number, '') AS INTEGER) ASC,
       enrolled.full_name ASC`,
    [
      orgId,
      sessionId,
      classId,
      sectionId,
      sectionId,
      orgId,
      classId,
      sessionId,
      sectionId,
      sectionId,
      sessionId,
      orgId,
      orgId,
      sessionId,
      classId,
      attendanceDate,
    ]
  );
}

export function registerAttendanceRoutes(app: Express): void {
  app.get(
    '/api/org/attendance/context',
    requireAuth,
    requireRole(ATTENDANCE_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId;
        if (!orgId) {
          res.status(403).json({ error: 'No institution assigned.' });
          return;
        }

        const isAdmin = hasRole(req.user, ...ACADEMIC_ROLES);
        const [sessions, classes, sections] = await Promise.all([
          queryAll(
            `SELECT id, name, start_date, end_date, status
             FROM academic_sessions
             WHERE organization_id = ?
             ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, start_date DESC, id DESC`,
            [orgId]
          ),
          isAdmin
            ? queryAll(
                `SELECT c.id, c.name, c.code, c.grade_level, c.class_order, COALESCE(c.status, 'active') as status
                 FROM classes c
                 WHERE c.organization_id = ? AND COALESCE(c.status, 'active') = 'active'
                 ORDER BY c.class_order ASC, c.id ASC`,
                [orgId]
              )
            : queryAll(
                `SELECT DISTINCT c.id, c.name, c.code, c.grade_level, c.class_order, COALESCE(c.status, 'active') as status
                 FROM classes c
                 LEFT JOIN class_subjects cs ON cs.class_id = c.id AND cs.organization_id = c.organization_id
                 WHERE c.organization_id = ?
                   AND COALESCE(c.status, 'active') = 'active'
                   AND (c.teacher_id = ? OR cs.teacher_id = ?)
                 ORDER BY c.class_order ASC, c.id ASC`,
                [orgId, req.user!.id, req.user!.id]
              ),
          queryAll(
            `SELECT s.id, s.class_id, s.name
             FROM sections s
             WHERE s.organization_id = ?
             ORDER BY s.name ASC`,
            [orgId]
          ),
        ]);

        res.json({
          sessions,
          classes,
          sections,
          today: getTodayIsoDate(),
        });
      } catch (err) {
        console.error('Load attendance context failed:', err);
        res.status(500).json({ error: 'Failed to load attendance options.' });
      }
    }
  );

  app.get(
    '/api/org/attendance',
    requireAuth,
    requireRole(ATTENDANCE_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId;
        if (!orgId) {
          res.status(403).json({ error: 'No institution assigned.' });
          return;
        }

        const sessionId = Number(req.query.sessionId);
        const classId = Number(req.query.classId);
        const rawSectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
        const sectionId = rawSectionId && Number.isInteger(rawSectionId) && rawSectionId > 0 ? rawSectionId : null;
        const dateParam = typeof req.query.date === 'string' && req.query.date.trim()
          ? req.query.date.trim()
          : getTodayIsoDate();

        if (!Number.isInteger(sessionId) || sessionId <= 0 || !Number.isInteger(classId) || classId <= 0) {
          res.status(400).json({ error: 'Please select a valid Academic Session and Class.' });
          return;
        }
        if (!isValidCalendarDate(dateParam)) {
          res.status(400).json({ error: 'Please provide a valid date (YYYY-MM-DD).' });
          return;
        }

        const [session, classInfo] = await Promise.all([
          queryOne<{ id: number; name: string; status: string }>(
            'SELECT id, name, status FROM academic_sessions WHERE id = ? AND organization_id = ?',
            [sessionId, orgId]
          ),
          getAuthorizedClassForAttendance(req, orgId, classId),
        ]);

        if (!session) {
          res.status(404).json({ error: 'Academic session not found in this institution.' });
          return;
        }
        if (!classInfo) {
          res.status(403).json({ error: 'Class not found or not assigned to you in this institution.' });
          return;
        }

        const rows = await loadEnrolledStudentsWithAttendance(orgId, sessionId, classId, dateParam, sectionId);

        let savedCount = 0;
        let presentCount = 0;
        let lastMarkedAt: string | null = null;
        let lastMarkedBy: string | null = null;

        const students = rows.map((row) => {
          const isSaved = row.saved_status === 'present' || row.saved_status === 'absent';
          if (isSaved) {
            savedCount++;
            if (!lastMarkedAt || (row.saved_updated_at && row.saved_updated_at > lastMarkedAt)) {
              lastMarkedAt = row.saved_updated_at;
              lastMarkedBy = row.marked_by_name;
            }
          }
          const status: 'present' | 'absent' = row.saved_status === 'present' ? 'present' : 'absent';
          if (status === 'present') {
            presentCount++;
          }
          return {
            studentUserId: Number(row.student_user_id),
            fullName: row.full_name,
            studentCode: row.student_code,
            rollNumber: row.roll_number,
            sectionId: row.section_id ? Number(row.section_id) : null,
            sectionName: row.section_name || null,
            gender: row.gender || '',
            photoUrl: row.photo_url || '',
            status,
            isSaved,
          };
        });

        res.json({
          session,
          classInfo,
          date: dateParam,
          alreadySaved: savedCount > 0,
          lastMarkedAt,
          lastMarkedBy,
          students,
          summary: {
            total: students.length,
            present: presentCount,
            absent: students.length - presentCount,
          },
        });
      } catch (err) {
        console.error('Load attendance roster failed:', err);
        res.status(500).json({ error: 'Failed to load student attendance roster.' });
      }
    }
  );

  app.post(
    '/api/org/attendance',
    requireAuth,
    requireRole(ATTENDANCE_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId;
        if (!orgId) {
          res.status(403).json({ error: 'No institution assigned.' });
          return;
        }

        const sessionId = Number(req.body?.sessionId);
        const classId = Number(req.body?.classId);
        const rawSectionId = req.body?.sectionId ? Number(req.body.sectionId) : null;
        const sectionId = rawSectionId && Number.isInteger(rawSectionId) && rawSectionId > 0 ? rawSectionId : null;
        const attendanceDate = typeof req.body?.date === 'string' && req.body.date.trim()
          ? req.body.date.trim()
          : getTodayIsoDate();
        const rawRecords = req.body?.records;

        if (!Number.isInteger(sessionId) || sessionId <= 0 || !Number.isInteger(classId) || classId <= 0) {
          res.status(400).json({ error: 'Valid Academic Session and Class are required.' });
          return;
        }
        if (!isValidCalendarDate(attendanceDate)) {
          res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
          return;
        }
        if (!Array.isArray(rawRecords) || rawRecords.length === 0 || rawRecords.length > 1000) {
          res.status(400).json({ error: 'Attendance records array is required.' });
          return;
        }

        const [session, classInfo] = await Promise.all([
          queryOne<{ id: number; name: string }>(
            'SELECT id, name FROM academic_sessions WHERE id = ? AND organization_id = ?',
            [sessionId, orgId]
          ),
          getAuthorizedClassForAttendance(req, orgId, classId),
        ]);

        if (!session) {
          res.status(404).json({ error: 'Academic session not found.' });
          return;
        }
        if (!classInfo) {
          res.status(403).json({ error: 'Class not found or not assigned to you in this institution.' });
          return;
        }

        const enrolledStudents = await loadEnrolledStudentsWithAttendance(
          orgId,
          sessionId,
          classId,
          attendanceDate,
          sectionId
        );
        if (enrolledStudents.length === 0) {
          res.status(400).json({ error: 'No enrolled students found for this session and class.' });
          return;
        }

        const submittedStatusMap = new Map<number, 'present' | 'absent'>();
        for (const item of rawRecords) {
          const studentUserId = Number(item?.studentUserId);
          if (!Number.isInteger(studentUserId) || studentUserId <= 0) continue;
          const status: 'present' | 'absent' = item?.status === 'present' ? 'present' : 'absent';
          submittedStatusMap.set(studentUserId, status);
        }

        let presentCount = 0;
        let absentCount = 0;

        await withTransaction(async (tx) => {
          for (const student of enrolledStudents) {
            const studentUserId = Number(student.student_user_id);
            const finalStatus: 'present' | 'absent' =
              submittedStatusMap.get(studentUserId) === 'present' ? 'present' : 'absent';
            if (finalStatus === 'present') {
              presentCount++;
            } else {
              absentCount++;
            }

            await execSql(
              `INSERT INTO student_attendance (
                 organization_id, session_id, class_id, section_id, student_user_id,
                 attendance_date, status, marked_by_user_id, updated_at
               )
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(organization_id, session_id, class_id, student_user_id, attendance_date)
               DO UPDATE SET
                 section_id = excluded.section_id,
                 status = excluded.status,
                 marked_by_user_id = excluded.marked_by_user_id,
                 updated_at = datetime('now')`,
              [
                orgId,
                sessionId,
                classId,
                student.section_id ? Number(student.section_id) : null,
                studentUserId,
                attendanceDate,
                finalStatus,
                req.user!.id,
              ],
              tx
            );
          }
        });

        await logActivity({
          organizationId: orgId,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: req.user!.primaryRole,
          action: 'Saved Student Attendance',
          module: 'Attendance',
          details: `${session.name} · ${classInfo.name} · ${attendanceDate} (${presentCount} present, ${absentCount} absent)`,
        });

        res.json({
          message: `Attendance saved for ${classInfo.name} (${attendanceDate}).`,
          date: attendanceDate,
          alreadySaved: true,
          summary: {
            total: enrolledStudents.length,
            present: presentCount,
            absent: absentCount,
          },
        });
      } catch (err) {
        console.error('Save attendance failed:', err);
        res.status(500).json({ error: 'Failed to save attendance records.' });
      }
    }
  );

  // =========================================================================
  // STUDENT DASHBOARD ATTENDANCE (SELF-ONLY CALENDAR, FILTERS & SUMMARY)
  // =========================================================================

  app.get(
    '/api/student/attendance',
    requireAuth,
    requireRole(['student']),
    async (req: AuthRequest, res: Response) => {
      try {
        const user = req.user!;
        const orgId = user.organizationId;
        if (!orgId) {
          res.status(403).json({ error: 'No institution assigned to your student account.' });
          return;
        }

        const today = getTodayIsoDate();
        const [todayYear, todayMonth] = today.split('-').map(Number);

        const rawMode = sanitizeText(req.query.mode, 20);
        const mode: 'monthly' | 'yearly' | 'range' =
          rawMode === 'yearly' || rawMode === 'range' ? rawMode : 'monthly';

        const parsedYear = Number(req.query.year);
        const year = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100 ? parsedYear : todayYear;
        const parsedMonth = Number(req.query.month);
        const month = Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : todayMonth;
        const requestedSessionId = req.query.sessionId ? Number(req.query.sessionId) : null;

        const sessions = await queryAll<{
          id: number;
          name: string;
          start_date: string;
          end_date: string;
          status: string;
        }>(
          `SELECT id, name, start_date, end_date, status
           FROM academic_sessions
           WHERE organization_id = ?
           ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, start_date DESC, id DESC`,
          [orgId]
        );

        const selectedSession =
          (requestedSessionId && Number.isInteger(requestedSessionId)
            ? sessions.find((s) => Number(s.id) === requestedSessionId)
            : null) ||
          sessions.find((s) => s.status === 'active') ||
          sessions[0] ||
          null;

        let fromDate = typeof req.query.fromDate === 'string' ? req.query.fromDate.trim() : '';
        let toDate = typeof req.query.toDate === 'string' ? req.query.toDate.trim() : '';

        let whereSql = 'WHERE sa.organization_id = ? AND sa.student_user_id = ?';
        const params: Array<string | number> = [orgId, user.id];

        if (mode === 'monthly') {
          const mm = String(month).padStart(2, '0');
          const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
          fromDate = `${year}-${mm}-01`;
          toDate = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
          whereSql += ' AND sa.attendance_date >= ? AND sa.attendance_date <= ?';
          params.push(fromDate, toDate);
        } else if (mode === 'yearly') {
          if (selectedSession) {
            whereSql += ' AND sa.session_id = ?';
            params.push(Number(selectedSession.id));
            fromDate = selectedSession.start_date;
            toDate = selectedSession.end_date;
          } else {
            fromDate = `${year}-01-01`;
            toDate = `${year}-12-31`;
            whereSql += ' AND sa.attendance_date >= ? AND sa.attendance_date <= ?';
            params.push(fromDate, toDate);
          }
        } else {
          if (!fromDate) fromDate = `${today.slice(0, 7)}-01`;
          if (!toDate) toDate = today;
          if (!isValidCalendarDate(fromDate) || !isValidCalendarDate(toDate)) {
            res.status(400).json({ error: 'Please select valid From Date and To Date values (YYYY-MM-DD).' });
            return;
          }
          if (fromDate > toDate) {
            res.status(400).json({ error: 'From Date must be on or before To Date.' });
            return;
          }
          whereSql += ' AND sa.attendance_date >= ? AND sa.attendance_date <= ?';
          params.push(fromDate, toDate);
        }

        const rows = await queryAll<{
          attendance_date: string;
          status: 'present' | 'absent';
          class_name: string | null;
          session_name: string | null;
        }>(
          `SELECT
             sa.attendance_date,
             CASE WHEN MAX(CASE WHEN sa.status = 'present' THEN 1 ELSE 0 END) = 1 THEN 'present' ELSE 'absent' END as status,
             MAX(c.name) as class_name,
             MAX(ses.name) as session_name
           FROM student_attendance sa
           LEFT JOIN classes c ON c.id = sa.class_id
           LEFT JOIN academic_sessions ses ON ses.id = sa.session_id
           ${whereSql}
           GROUP BY sa.attendance_date
           ORDER BY sa.attendance_date ASC`,
          params
        );

        let totalPresent = 0;
        let totalAbsent = 0;
        const records = rows.map((r) => {
          if (r.status === 'present') totalPresent++;
          else totalAbsent++;
          return {
            date: r.attendance_date,
            status: r.status,
            className: r.class_name || '',
            sessionName: r.session_name || '',
          };
        });

        const totalDays = totalPresent + totalAbsent;
        const attendancePercentage = totalDays > 0 ? Number(((totalPresent / totalDays) * 100).toFixed(1)) : 0;

        res.json({
          mode,
          year,
          month,
          fromDate,
          toDate,
          sessions,
          selectedSession,
          records,
          summary: {
            totalPresent,
            totalAbsent,
            totalDays,
            attendancePercentage,
          },
        });
      } catch (err) {
        console.error('Load student attendance failed:', err);
        res.status(500).json({ error: 'Failed to load your attendance records.' });
      }
    }
  );

  // =========================================================================
  // ADMIN & SUPER ADMIN STUDENT ATTENDANCE SEARCH & REPORT
  // =========================================================================

  app.get(
    '/api/org/attendance/students/search',
    requireAuth,
    requireRole(ATTENDANCE_REPORT_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const isSuperAdmin = hasRole(req.user, 'super_admin');
        const requestedOrgId = req.query.organizationId ? Number(req.query.organizationId) : null;
        const effectiveOrgId = isSuperAdmin
          ? requestedOrgId && Number.isInteger(requestedOrgId) && requestedOrgId > 0
            ? requestedOrgId
            : null
          : req.user!.organizationId;

        if (!isSuperAdmin && !effectiveOrgId) {
          res.status(403).json({ error: 'No institution assigned.' });
          return;
        }

        const rawQ = sanitizeText(req.query.q, 100).toLowerCase();
        const whereParts: string[] = [
          "COALESCE(u.is_deleted, 0) = 0",
          "EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'student')",
        ];
        const params: Array<string | number> = [];

        if (effectiveOrgId) {
          whereParts.push('u.organization_id = ?');
          params.push(effectiveOrgId);
        }

        if (rawQ) {
          const like = `%${rawQ}%`;
          whereParts.push(
            `(LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(sp.student_code, '')) LIKE ? OR LOWER(COALESCE(u.login_user_id, '')) LIKE ? OR LOWER(COALESCE(sp.admission_number, '')) LIKE ?)`
          );
          params.push(like, like, like, like);
        }

        const students = await queryAll<{
          student_user_id: number;
          full_name: string;
          student_code: string;
          login_user_id: string | null;
          admission_number: string;
          roll_number: string;
          status: string;
          organization_id: number;
          organization_name: string | null;
          class_name: string | null;
          section_name: string | null;
        }>(
          `SELECT
             u.id as student_user_id,
             u.full_name,
             COALESCE(sp.student_code, '') as student_code,
             u.login_user_id,
             COALESCE(sp.admission_number, '') as admission_number,
             COALESCE(sp.roll_number, '') as roll_number,
             u.status,
             u.organization_id,
             o.name as organization_name,
             c.name as class_name,
             sec.name as section_name
           FROM users u
           LEFT JOIN student_profiles sp ON sp.user_id = u.id AND sp.organization_id = u.organization_id
           LEFT JOIN organizations o ON o.id = u.organization_id
           LEFT JOIN classes c ON c.id = sp.class_id AND c.organization_id = u.organization_id
           LEFT JOIN sections sec ON sec.id = sp.section_id AND sec.organization_id = u.organization_id
           WHERE ${whereParts.join(' AND ')}
           ORDER BY u.full_name ASC, u.id DESC
           LIMIT 30`,
          params
        );

        res.json({
          students: students.map((s) => ({
            studentUserId: Number(s.student_user_id),
            fullName: s.full_name,
            studentCode: s.student_code || s.login_user_id || '',
            loginUserId: s.login_user_id || '',
            admissionNumber: s.admission_number || '',
            rollNumber: s.roll_number || '',
            status: s.status,
            organizationId: Number(s.organization_id),
            organizationName: s.organization_name || '',
            className: s.class_name || '',
            sectionName: s.section_name || '',
          })),
        });
      } catch (err) {
        console.error('Attendance student search failed:', err);
        res.status(500).json({ error: 'Failed to search students.' });
      }
    }
  );

  app.get(
    '/api/org/attendance/student-report',
    requireAuth,
    requireRole(ATTENDANCE_REPORT_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const isSuperAdmin = hasRole(req.user, 'super_admin');
        const studentUserId = Number(req.query.studentUserId);
        if (!Number.isInteger(studentUserId) || studentUserId <= 0) {
          res.status(400).json({ error: 'Please select a valid student.' });
          return;
        }

        const student = await queryOne<{
          id: number;
          organization_id: number;
          full_name: string;
          student_code: string;
          login_user_id: string | null;
          roll_number: string;
          organization_name: string | null;
          class_name: string | null;
          section_name: string | null;
        }>(
          `SELECT
             u.id,
             u.organization_id,
             u.full_name,
             COALESCE(sp.student_code, '') as student_code,
             u.login_user_id,
             COALESCE(sp.roll_number, '') as roll_number,
             o.name as organization_name,
             c.name as class_name,
             sec.name as section_name
           FROM users u
           LEFT JOIN student_profiles sp ON sp.user_id = u.id AND sp.organization_id = u.organization_id
           LEFT JOIN organizations o ON o.id = u.organization_id
           LEFT JOIN classes c ON c.id = sp.class_id AND c.organization_id = u.organization_id
           LEFT JOIN sections sec ON sec.id = sp.section_id AND sec.organization_id = u.organization_id
           WHERE u.id = ?
             AND COALESCE(u.is_deleted, 0) = 0
             AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'student')`,
          [studentUserId]
        );

        if (!student) {
          res.status(404).json({ error: 'Student not found.' });
          return;
        }

        const studentOrgId = Number(student.organization_id);
        if (!isSuperAdmin && studentOrgId !== Number(req.user!.organizationId)) {
          res.status(403).json({ error: 'Forbidden: You can only view students from your own institution.' });
          return;
        }

        const sessions = await queryAll<{
          id: number;
          name: string;
          start_date: string;
          end_date: string;
          status: string;
        }>(
          `SELECT id, name, start_date, end_date, status
           FROM academic_sessions
           WHERE organization_id = ?
           ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, start_date DESC, id DESC`,
          [studentOrgId]
        );

        const rawSessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
        const selectedSession =
          (rawSessionId && Number.isInteger(rawSessionId)
            ? sessions.find((s) => Number(s.id) === rawSessionId)
            : null) ||
          sessions.find((s) => s.status === 'active') ||
          sessions[0] ||
          null;

        const rawMonth = sanitizeText(req.query.month, 10).toLowerCase();
        const monthNum = rawMonth && rawMonth !== 'all' ? Number(rawMonth) : null;
        const selectedMonth: 'all' | number =
          monthNum && Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12 ? monthNum : 'all';

        const whereParts = ['sa.organization_id = ?', 'sa.student_user_id = ?'];
        const params: Array<string | number> = [studentOrgId, studentUserId];

        if (selectedSession) {
          whereParts.push('sa.session_id = ?');
          params.push(Number(selectedSession.id));
        }

        if (selectedMonth !== 'all') {
          whereParts.push("CAST(strftime('%m', sa.attendance_date) AS INTEGER) = ?");
          params.push(selectedMonth);
        }

        const rows = await queryAll<{
          attendance_date: string;
          status: 'present' | 'absent';
          class_name: string | null;
          session_name: string | null;
        }>(
          `SELECT
             sa.attendance_date,
             CASE WHEN MAX(CASE WHEN sa.status = 'present' THEN 1 ELSE 0 END) = 1 THEN 'present' ELSE 'absent' END as status,
             MAX(c.name) as class_name,
             MAX(ses.name) as session_name
           FROM student_attendance sa
           LEFT JOIN classes c ON c.id = sa.class_id
           LEFT JOIN academic_sessions ses ON ses.id = sa.session_id
           WHERE ${whereParts.join(' AND ')}
           GROUP BY sa.attendance_date
           ORDER BY sa.attendance_date ASC`,
          params
        );

        let totalPresent = 0;
        let totalAbsent = 0;
        const records = rows.map((r) => {
          if (r.status === 'present') totalPresent++;
          else totalAbsent++;
          return {
            date: r.attendance_date,
            status: r.status,
            className: r.class_name || '',
            sessionName: r.session_name || '',
          };
        });

        const totalDays = totalPresent + totalAbsent;
        const attendancePercentage = totalDays > 0 ? Number(((totalPresent / totalDays) * 100).toFixed(1)) : 0;

        res.json({
          student: {
            studentUserId: Number(student.id),
            fullName: student.full_name,
            studentCode: student.student_code || student.login_user_id || '',
            rollNumber: student.roll_number || '',
            organizationId: studentOrgId,
            organizationName: student.organization_name || '',
            className: student.class_name || '',
            sectionName: student.section_name || '',
          },
          sessions,
          selectedSession,
          selectedMonth,
          summary: {
            totalPresent,
            totalAbsent,
            totalDays,
            attendancePercentage,
          },
          records,
        });
      } catch (err) {
        console.error('Load student attendance report failed:', err);
        res.status(500).json({ error: 'Failed to load student attendance report.' });
      }
    }
  );

  // =========================================================================
  // ADMIN & SUPER ADMIN ATTENDANCE OVERVIEW DASHBOARD
  // =========================================================================

  app.get(
    '/api/org/attendance/overview-context',
    requireAuth,
    requireRole(ATTENDANCE_REPORT_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const isSuperAdmin = hasRole(req.user, 'super_admin');
        const requestedOrgId = req.query.organizationId ? Number(req.query.organizationId) : null;

        if (!isSuperAdmin && requestedOrgId && requestedOrgId !== Number(req.user!.organizationId)) {
          res.status(403).json({ error: 'Forbidden: You can only access your own institution.' });
          return;
        }

        let organizationsList: Array<{ id: number; name: string; code: string; status: string }> = [];
        let effectiveOrgId: number | null = isSuperAdmin ? null : req.user!.organizationId;

        if (isSuperAdmin) {
          organizationsList = await queryAll<{ id: number; name: string; code: string; status: string }>(
            `SELECT id, name, code, status
             FROM organizations
             ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, name ASC, id ASC`
          );

          if (requestedOrgId && Number.isInteger(requestedOrgId) && requestedOrgId > 0) {
            const matchedOrg = organizationsList.find((o) => Number(o.id) === requestedOrgId);
            if (!matchedOrg) {
              res.status(404).json({ error: 'Institution not found.' });
              return;
            }
            effectiveOrgId = Number(matchedOrg.id);
          } else if (organizationsList.length > 0) {
            effectiveOrgId = Number(organizationsList[0].id);
          }
        }

        if (!effectiveOrgId) {
          if (isSuperAdmin) {
            res.json({
              organizationId: null,
              organizations: organizationsList,
              sessions: [],
              classes: [],
            });
            return;
          }
          res.status(403).json({ error: 'No institution assigned.' });
          return;
        }

        const [sessions, classes] = await Promise.all([
          queryAll<{ id: number; name: string; start_date: string; end_date: string; status: string }>(
            `SELECT id, name, start_date, end_date, status
             FROM academic_sessions
             WHERE organization_id = ?
             ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END ASC, start_date DESC, id DESC`,
            [effectiveOrgId]
          ),
          queryAll<{ id: number; name: string; code: string; grade_level: string; class_order: number }>(
            `SELECT id, name, code, grade_level, class_order
             FROM classes
             WHERE organization_id = ? AND COALESCE(status, 'active') = 'active'
             ORDER BY class_order ASC, id ASC`,
            [effectiveOrgId]
          ),
        ]);

        res.json({
          organizationId: effectiveOrgId,
          organizations: isSuperAdmin ? organizationsList : undefined,
          sessions,
          classes,
        });
      } catch (err) {
        console.error('Load attendance overview context failed:', err);
        res.status(500).json({ error: 'Failed to load attendance overview filters.' });
      }
    }
  );

  app.get(
    '/api/org/attendance/overview',
    requireAuth,
    requireRole(ATTENDANCE_REPORT_ROLES),
    async (req: AuthRequest, res: Response) => {
      try {
        const isSuperAdmin = hasRole(req.user, 'super_admin');
        const requestedOrgId = req.query.organizationId ? Number(req.query.organizationId) : null;

        if (!isSuperAdmin && requestedOrgId && requestedOrgId !== Number(req.user!.organizationId)) {
          res.status(403).json({ error: 'Forbidden: You can only view attendance for your own institution.' });
          return;
        }

        const effectiveOrgId = isSuperAdmin
          ? requestedOrgId && Number.isInteger(requestedOrgId) && requestedOrgId > 0
            ? requestedOrgId
            : null
          : req.user!.organizationId;

        if (!effectiveOrgId) {
          res.status(400).json({ error: 'Valid institution is required.' });
          return;
        }

        const sessionId = Number(req.query.sessionId);
        const rawClassId = String(req.query.classId || '').trim();
        const isAllClasses = rawClassId.toLowerCase() === 'all';
        const classId = isAllClasses ? null : Number(rawClassId);
        if (!Number.isInteger(sessionId) || sessionId <= 0 || (!isAllClasses && (!Number.isInteger(classId) || (classId ?? 0) <= 0))) {
          res.status(400).json({ error: 'Please select a valid Academic Session and Class.' });
          return;
        }

        const session = await queryOne<{ id: number; name: string; status: string }>(
          'SELECT id, name, status FROM academic_sessions WHERE id = ? AND organization_id = ?',
          [sessionId, effectiveOrgId]
        );
        if (!session) {
          res.status(404).json({ error: 'Academic session not found in this institution.' });
          return;
        }

        const today = getTodayIsoDate();

        if (isAllClasses) {
          const activeClasses = await queryAll<{ id: number; name: string; code: string; grade_level: string }>(
            `SELECT id, name, code, grade_level
             FROM classes
             WHERE organization_id = ? AND COALESCE(status, 'active') = 'active'
             ORDER BY class_order ASC, id ASC`,
            [effectiveOrgId]
          );

          let totalStudents = 0;
          let totalPresent = 0;
          let totalAbsent = 0;
          let latestDate: string | null = null;
          const seenStudentIds = new Set<number>();

          for (const cls of activeClasses) {
            const clsLatestRow = await queryOne<{ attendance_date: string }>(
              `SELECT attendance_date
               FROM student_attendance
               WHERE organization_id = ? AND session_id = ? AND class_id = ?
               ORDER BY CASE WHEN attendance_date = ? THEN 0 ELSE 1 END ASC, attendance_date DESC
               LIMIT 1`,
              [effectiveOrgId, sessionId, Number(cls.id), today]
            );
            const clsLatestDate = clsLatestRow?.attendance_date || null;
            if (clsLatestDate) {
              if (!latestDate || clsLatestDate === today || (latestDate !== today && clsLatestDate > latestDate)) {
                latestDate = clsLatestDate;
              }
            }

            const enrolledRows = await loadEnrolledStudentsWithAttendance(
              effectiveOrgId,
              sessionId,
              Number(cls.id),
              clsLatestDate || today,
              null
            );

            for (const row of enrolledRows) {
              const sid = Number(row.student_user_id);
              if (seenStudentIds.has(sid)) continue;
              seenStudentIds.add(sid);
              totalStudents++;
              if (clsLatestDate) {
                if (row.saved_status === 'present') {
                  totalPresent++;
                } else if (row.saved_status === 'absent') {
                  totalAbsent++;
                }
              }
            }
          }

          const unmarkedCount = Math.max(0, totalStudents - totalPresent - totalAbsent);
          const attendancePercentage =
            totalStudents > 0 ? Number(((totalPresent / totalStudents) * 100).toFixed(1)) : 0;

          res.json({
            organizationId: effectiveOrgId,
            session,
            classInfo: { id: 0, name: 'All Class', code: 'ALL', grade_level: '' },
            latestDate,
            hasRecordedAttendance: Boolean(latestDate),
            summary: {
              totalStudents,
              totalPresent,
              totalAbsent,
              unmarkedCount,
              attendancePercentage,
            },
          });
          return;
        }

        const classInfo = await queryOne<{ id: number; name: string; code: string; grade_level: string }>(
          'SELECT id, name, code, grade_level FROM classes WHERE id = ? AND organization_id = ?',
          [classId!, effectiveOrgId]
        );
        if (!classInfo) {
          res.status(404).json({ error: 'Class not found in this institution.' });
          return;
        }

        const latestRow = await queryOne<{ attendance_date: string }>(
          `SELECT attendance_date
           FROM student_attendance
           WHERE organization_id = ? AND session_id = ? AND class_id = ?
           ORDER BY CASE WHEN attendance_date = ? THEN 0 ELSE 1 END ASC, attendance_date DESC
           LIMIT 1`,
          [effectiveOrgId, sessionId, classId!, today]
        );

        const latestDate = latestRow?.attendance_date || null;
        const enrolledRows = await loadEnrolledStudentsWithAttendance(
          effectiveOrgId,
          sessionId,
          classId!,
          latestDate || today,
          null
        );

        const totalStudents = enrolledRows.length;
        let totalPresent = 0;
        let totalAbsent = 0;

        if (latestDate) {
          for (const row of enrolledRows) {
            if (row.saved_status === 'present') {
              totalPresent++;
            } else if (row.saved_status === 'absent') {
              totalAbsent++;
            }
          }
        }

        const unmarkedCount = Math.max(0, totalStudents - totalPresent - totalAbsent);
        const attendancePercentage =
          totalStudents > 0 ? Number(((totalPresent / totalStudents) * 100).toFixed(1)) : 0;

        res.json({
          organizationId: effectiveOrgId,
          session,
          classInfo,
          latestDate,
          hasRecordedAttendance: Boolean(latestDate),
          summary: {
            totalStudents,
            totalPresent,
            totalAbsent,
            unmarkedCount,
            attendancePercentage,
          },
        });
      } catch (err) {
        console.error('Load attendance overview failed:', err);
        res.status(500).json({ error: 'Failed to load attendance overview statistics.' });
      }
    }
  );
}
