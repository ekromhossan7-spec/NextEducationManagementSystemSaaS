import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction, type SqlExecutor } from '../db';
import {
  ACADEMIC_ROLES,
  hasRole,
  logActivity,
  logAuditEvent,
  requireAuth,
  requireRole,
  STAFF_ROLES,
  type AuthRequest,
} from '../auth';
import { getInstitutionSettings, sanitizeText, type GradingRule } from '../helpers';

function evaluateGrade(percentage: number, scale: GradingRule[]): { grade: string; gpa: number } {
  const sorted = [...scale].sort((a, b) => Number(b.minPercent) - Number(a.minPercent));
  for (const rule of sorted) {
    if (percentage >= Number(rule.minPercent)) {
      return { grade: rule.grade, gpa: Number(rule.gpa) };
    }
  }
  return { grade: 'F', gpa: 0.0 };
}

function evaluateGradeFromGpa(gpa: number, scale: GradingRule[]): string {
  const sorted = [...scale].sort((a, b) => Number(b.gpa) - Number(a.gpa));
  for (const rule of sorted) {
    if (gpa >= Number(rule.gpa)) {
      return rule.grade;
    }
  }
  return 'F';
}

async function isTeacherAssignedToSubject(
  orgId: number,
  teacherUserId: number,
  classId: number,
  subjectId: number,
  sessionId?: number | null
): Promise<boolean> {
  const subjAssign = await queryOne(
    `SELECT id FROM class_subjects
     WHERE organization_id = ? AND class_id = ? AND subject_id = ? AND teacher_id = ?
       AND (? IS NULL OR session_id IS NULL OR session_id = ?)`,
    [orgId, classId, subjectId, teacherUserId, sessionId ?? null, sessionId ?? null]
  );
  return Boolean(subjAssign);
}

async function isTeacherAssignedToClassOrSubject(
  orgId: number,
  teacherUserId: number,
  classId: number,
  subjectId?: number,
  sessionId?: number | null
): Promise<boolean> {
  if (subjectId) {
    return isTeacherAssignedToSubject(orgId, teacherUserId, classId, subjectId, sessionId);
  }

  const classTeacher = await queryOne(
    'SELECT id FROM classes WHERE id = ? AND organization_id = ? AND teacher_id = ?',
    [classId, orgId, teacherUserId]
  );
  if (classTeacher) return true;

  const anySubj = await queryOne(
    `SELECT id FROM class_subjects
     WHERE organization_id = ? AND class_id = ? AND teacher_id = ?
       AND (? IS NULL OR session_id IS NULL OR session_id = ?)`,
    [orgId, classId, teacherUserId, sessionId ?? null, sessionId ?? null]
  );
  return Boolean(anySubj);
}

export async function recalculateExamResults(
  orgId: number,
  examinationId: number,
  targetStatus: 'draft' | 'approved' | 'published',
  executor?: SqlExecutor
): Promise<void> {
  const exam = await queryOne<{
    id: number;
    class_id: number;
    section_id: number | null;
    session_id: number;
    approval_status: string;
  }>(
    'SELECT id, class_id, section_id, session_id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
    [examinationId, orgId],
    executor
  );
  if (!exam) return;

  const settings = await getInstitutionSettings(orgId, executor);
  const examSubjects = await queryAll<{
    subject_id: number;
    full_marks: number;
    pass_marks: number;
    es_is_optional: number;
    subject_type: string;
  }>(
    `SELECT es.subject_id, es.full_marks, es.pass_marks,
            COALESCE(es.is_optional, 0) as es_is_optional,
            COALESCE(sub.subject_type, 'compulsory') as subject_type
     FROM examination_subjects es
     JOIN subjects sub ON sub.id = es.subject_id
     WHERE es.examination_id = ? AND es.organization_id = ?`,
    [examinationId, orgId],
    executor
  );
  if (examSubjects.length === 0) return;

  const examSectionId = exam.section_id ? Number(exam.section_id) : null;

  // Include both historical session enrollments for (session_id, class_id) AND current active profiles not yet enrolled
  const students = await queryAll<{
    student_user_id: number;
    section_id: number | null;
    roll_number: string;
  }>(
    `SELECT student_user_id, section_id, roll_number
     FROM (
       SELECT se.student_user_id as student_user_id, se.section_id as section_id, se.roll_number as roll_number
       FROM student_enrollments se
       JOIN users u ON u.id = se.student_user_id
       WHERE se.organization_id = ? AND se.session_id = ? AND se.class_id = ?
         AND COALESCE(u.is_deleted, 0) = 0
         AND (? IS NULL OR se.section_id = ?)
       UNION
       SELECT sp.user_id as student_user_id, sp.section_id as section_id, sp.roll_number as roll_number
       FROM student_profiles sp
       JOIN users u ON u.id = sp.user_id
       WHERE sp.organization_id = ? AND sp.class_id = ? AND u.status = 'active' AND COALESCE(u.is_deleted, 0) = 0
         AND (sp.session_id IS NULL OR sp.session_id = ?)
         AND (? IS NULL OR sp.section_id = ?)
         AND NOT EXISTS (
           SELECT 1 FROM student_enrollments se2
           WHERE se2.organization_id = sp.organization_id
             AND se2.student_user_id = sp.user_id
             AND se2.session_id = ?
         )
     )`,
    [
      orgId,
      exam.session_id,
      exam.class_id,
      examSectionId,
      examSectionId,
      orgId,
      exam.class_id,
      exam.session_id,
      examSectionId,
      examSectionId,
      exam.session_id,
    ],
    executor
  );

  const [allMarks, studentSubjectRows] = await Promise.all([
    queryAll<{ student_user_id: number; subject_id: number; obtained_marks: number }>(
      'SELECT student_user_id, subject_id, obtained_marks FROM marks WHERE examination_id = ? AND organization_id = ?',
      [examinationId, orgId],
      executor
    ),
    queryAll<{ student_user_id: number; subject_id: number; is_optional: number; status: string }>(
      `SELECT student_user_id, subject_id, COALESCE(is_optional, 0) as is_optional, status
       FROM student_subjects
       WHERE organization_id = ? AND session_id = ? AND class_id = ?`,
      [orgId, exam.session_id, exam.class_id],
      executor
    ),
  ]);

  const marksMap = new Map<string, number>();
  for (const m of allMarks) {
    marksMap.set(`${m.student_user_id}:${m.subject_id}`, Number(m.obtained_marks));
  }

  const studentOptionalMap = new Map<number, Set<number>>();
  for (const ss of studentSubjectRows) {
    if (Number(ss.is_optional || 0) === 1 && ss.status !== 'dropped') {
      const sid = Number(ss.student_user_id);
      if (!studentOptionalMap.has(sid)) studentOptionalMap.set(sid, new Set());
      studentOptionalMap.get(sid)!.add(Number(ss.subject_id));
    }
  }

  const computed: Array<{
    studentUserId: number;
    sectionId: number | null;
    rollNumber: string;
    totalObtained: number;
    totalFull: number;
    percentage: number;
    gpa: number;
    baseGpa: number;
    optionalBonusGpa: number;
    grade: string;
    passFail: 'Pass' | 'Fail';
    failedSubjectCount: number;
  }> = [];

  for (const st of students) {
    const sid = Number(st.student_user_id);
    const stuOptSet = studentOptionalMap.get(sid);
    const hasPerStudentOptional = Boolean(stuOptSet && stuOptSet.size > 0);

    const compulsorySubs: typeof examSubjects = [];
    const optionalSubs: typeof examSubjects = [];

    for (const sub of examSubjects) {
      const isOptionalForStudent = hasPerStudentOptional
        ? stuOptSet!.has(Number(sub.subject_id))
        : Number(sub.es_is_optional || 0) === 1 ||
          String(sub.subject_type || 'compulsory').toLowerCase() === 'optional';
      if (isOptionalForStudent) {
        optionalSubs.push(sub);
      } else {
        compulsorySubs.push(sub);
      }
    }

    // Fallback safeguard if all subjects were tagged optional so compulsory denominator is never zero
    const effectiveCompulsory = compulsorySubs.length > 0 ? compulsorySubs : examSubjects;
    const effectiveOptional = compulsorySubs.length > 0 ? optionalSubs : [];

    let totalObtained = 0;
    let totalFull = 0;
    let compulsoryObtained = 0;
    let compulsoryFull = 0;
    let compulsoryGpaSum = 0;
    let compulsoryFailedCount = 0;

    for (const sub of effectiveCompulsory) {
      const full = Number(sub.full_marks);
      const pass = Number(sub.pass_marks);
      const obtained = marksMap.get(`${sid}:${sub.subject_id}`) ?? 0;
      totalObtained += obtained;
      totalFull += full;
      compulsoryObtained += obtained;
      compulsoryFull += full;

      const subPercent = full > 0 ? (obtained / full) * 100 : 0;
      if (obtained < pass) {
        compulsoryFailedCount++;
      } else {
        const subGrade = evaluateGrade(subPercent, settings.gradingScale);
        compulsoryGpaSum += subGrade.gpa;
      }
    }

    // 4th (Optional) subject bonus: max(0, 4th_GP - 2.00); failure ('F') awards 0.00 bonus & never fails overall exam
    let optionalBonusPoints = 0;
    for (const sub of effectiveOptional) {
      const full = Number(sub.full_marks);
      const pass = Number(sub.pass_marks);
      const obtained = marksMap.get(`${sid}:${sub.subject_id}`) ?? 0;
      totalObtained += obtained;
      totalFull += full;

      const subPercent = full > 0 ? (obtained / full) * 100 : 0;
      if (obtained >= pass) {
        const subGrade = evaluateGrade(subPercent, settings.gradingScale);
        optionalBonusPoints += Math.max(0, Number((subGrade.gpa - 2.0).toFixed(2)));
      }
    }

    const compulsoryPercent = compulsoryFull > 0 ? Number(((compulsoryObtained / compulsoryFull) * 100).toFixed(2)) : 0;
    const overallPercent = totalFull > 0 ? Number(((totalObtained / totalFull) * 100).toFixed(2)) : 0;
    const passedOverall = compulsoryFailedCount === 0 && compulsoryPercent >= settings.passingPercentage;

    const compulsoryCount = effectiveCompulsory.length;
    const baseGpa =
      passedOverall && compulsoryCount > 0
        ? Math.max(0.0, Math.min(5.0, Number((compulsoryGpaSum / compulsoryCount).toFixed(2))))
        : 0.0;
    const effectiveBonus = passedOverall ? Number(optionalBonusPoints.toFixed(2)) : 0.0;
    const rawFinalGpa =
      passedOverall && compulsoryCount > 0
        ? (compulsoryGpaSum + effectiveBonus) / compulsoryCount
        : 0.0;
    const finalGpa = passedOverall
      ? Math.max(0.0, Math.min(5.0, Number(rawFinalGpa.toFixed(2))))
      : 0.0;
    const finalGrade = passedOverall ? evaluateGradeFromGpa(finalGpa, settings.gradingScale) : 'F';

    computed.push({
      studentUserId: sid,
      sectionId: st.section_id ? Number(st.section_id) : null,
      rollNumber: String(st.roll_number || ''),
      totalObtained: Number(totalObtained.toFixed(2)),
      totalFull: Number(totalFull.toFixed(2)),
      percentage: overallPercent,
      gpa: finalGpa,
      baseGpa,
      optionalBonusGpa: effectiveBonus,
      grade: finalGrade,
      passFail: passedOverall ? 'Pass' : 'Fail',
      failedSubjectCount: compulsoryFailedCount,
    });
  }

  // Merit rank for passing students
  const ranked = [...computed]
    .filter((c) => c.passFail === 'Pass')
    .sort(
      (a, b) =>
        b.totalObtained - a.totalObtained ||
        b.gpa - a.gpa ||
        b.percentage - a.percentage ||
        (Number(a.rollNumber) || 999999) - (Number(b.rollNumber) || 999999) ||
        a.studentUserId - b.studentUserId
    );

  const passRankMap = new Map<number, number>();
  ranked.forEach((item, idx) => {
    passRankMap.set(item.studentUserId, idx + 1);
  });

  const rankMap = new Map<number, number>();
  if (settings.enableMeritRank) {
    ranked.forEach((item, idx) => {
      rankMap.set(item.studentUserId, idx + 1);
    });
  }

  const publishedAt = targetStatus === 'published' ? new Date().toISOString() : null;

  for (const row of computed) {
    const rank = rankMap.get(row.studentUserId) ?? null;
    const passRank = passRankMap.get(row.studentUserId) ?? null;
    const autoGeneratedRoll = targetStatus === 'published' && passRank !== null ? String(passRank) : '';
    await execSql(
      `INSERT INTO results (
         organization_id, examination_id, student_user_id, section_id, roll_number_snapshot, generated_roll_number,
         total_obtained, total_full, percentage, gpa, base_gpa, optional_bonus_gpa, grade, pass_fail,
         failed_subject_count, total_subjects, merit_rank, status, published_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(examination_id, student_user_id) DO UPDATE SET
         section_id = COALESCE(excluded.section_id, results.section_id),
         roll_number_snapshot = CASE WHEN excluded.roll_number_snapshot != '' THEN excluded.roll_number_snapshot ELSE results.roll_number_snapshot END,
         generated_roll_number = CASE
           WHEN excluded.status = 'published' THEN COALESCE(NULLIF(results.generated_roll_number, ''), excluded.generated_roll_number)
           ELSE ''
         END,
         total_obtained = excluded.total_obtained,
         total_full = excluded.total_full,
         percentage = excluded.percentage,
         gpa = excluded.gpa,
         base_gpa = excluded.base_gpa,
         optional_bonus_gpa = excluded.optional_bonus_gpa,
         grade = excluded.grade,
         pass_fail = excluded.pass_fail,
         failed_subject_count = excluded.failed_subject_count,
         total_subjects = excluded.total_subjects,
         merit_rank = excluded.merit_rank,
         status = excluded.status,
         published_at = CASE WHEN excluded.status = 'published' THEN COALESCE(results.published_at, excluded.published_at) ELSE NULL END`,
      [
        orgId,
        examinationId,
        row.studentUserId,
        row.sectionId,
        row.rollNumber,
        autoGeneratedRoll,
        row.totalObtained,
        row.totalFull,
        row.percentage,
        row.gpa,
        row.baseGpa,
        row.optionalBonusGpa,
        row.grade,
        row.passFail,
        row.failedSubjectCount,
        examSubjects.length,
        rank,
        targetStatus,
        publishedAt,
      ],
      executor
    );
  }
}

async function transferAttemptScoreToMarks(
  orgId: number,
  exam: { id: number; approval_status: string },
  subjectId: number,
  studentUserId: number,
  rawScore: number,
  actorUserId: number,
  markStatus: 'draft' | 'submitted',
  executor?: SqlExecutor
): Promise<number> {
  const examSub = await queryOne<{ full_marks: number }>(
    'SELECT full_marks FROM examination_subjects WHERE examination_id = ? AND subject_id = ? AND organization_id = ?',
    [exam.id, subjectId, orgId],
    executor
  );
  const maxMarks = examSub ? Number(examSub.full_marks) : rawScore;
  const clamped = Math.max(0, Math.min(maxMarks, Number(rawScore.toFixed(2))));

  const effectiveStatus = ['approved', 'published'].includes(exam.approval_status)
    ? exam.approval_status
    : markStatus;

  await execSql(
    `INSERT INTO marks (
       organization_id, examination_id, subject_id, student_user_id,
       obtained_marks, theory_marks, practical_marks, source_type, remarks, status, entered_by_user_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, 'online', 'Auto-transferred from Online Exam', ?, ?, datetime('now'))
     ON CONFLICT(examination_id, subject_id, student_user_id) DO UPDATE SET
       obtained_marks = excluded.obtained_marks,
       theory_marks = excluded.theory_marks,
       source_type = 'online',
       remarks = excluded.remarks,
       status = CASE WHEN marks.status IN ('approved', 'published') THEN marks.status ELSE excluded.status END,
       entered_by_user_id = excluded.entered_by_user_id,
       updated_at = datetime('now')`,
    [orgId, exam.id, subjectId, studentUserId, clamped, clamped, effectiveStatus, actorUserId],
    executor
  );

  const resultStage: 'draft' | 'approved' | 'published' =
    exam.approval_status === 'published' ? 'published' : exam.approval_status === 'approved' ? 'approved' : 'draft';
  await recalculateExamResults(orgId, exam.id, resultStage, executor);
  return clamped;
}

export function registerExamRoutes(app: Express): void {
  // =========================================================================
  // EXAMINATIONS & SUBJECT CONFIGURATION
  // =========================================================================

  app.get('/api/org/examinations', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: 'No institution assigned.' });
        return;
      }

      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;

      let whereClause = 'WHERE e.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (sessionId) {
        whereClause += ' AND e.session_id = ?';
        params.push(sessionId);
      }
      if (classId) {
        whereClause += ' AND e.class_id = ?';
        params.push(classId);
      }

      const isStaff = STAFF_ROLES.some((r) => hasRole(req.user, r));
      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      if (!isStaff && hasRole(req.user, 'student')) {
        const sp = await queryOne<{ class_id: number | null }>(
          'SELECT class_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
          [req.user!.id, orgId]
        );
        if (!sp?.class_id) {
          res.json({ examinations: [] });
          return;
        }
        whereClause += " AND e.class_id = ? AND e.status = 'active'";
        params.push(sp.class_id);
      } else if (!isAcademicAdmin && hasRole(req.user, 'teacher')) {
        whereClause += ` AND (
          EXISTS (SELECT 1 FROM classes c2 WHERE c2.id = e.class_id AND c2.teacher_id = ? AND c2.organization_id = e.organization_id)
          OR EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = e.class_id AND cs.teacher_id = ? AND cs.organization_id = e.organization_id)
        )`;
        params.push(req.user!.id, req.user!.id);
      }

      const exams = await queryAll<Record<string, unknown>>(
        `SELECT e.*, c.name as class_name, c.code as class_code, s.name as session_name,
                sec.name as section_name,
                (SELECT COUNT(*) FROM online_exam_questions q WHERE q.examination_id = e.id AND q.organization_id = e.organization_id) as online_question_count,
                (SELECT COUNT(*) FROM online_exam_attempts a WHERE a.examination_id = e.id AND a.organization_id = e.organization_id AND a.status != 'in_progress') as online_attempt_count
         FROM examinations e
         JOIN classes c ON c.id = e.class_id
         JOIN academic_sessions s ON s.id = e.session_id
         LEFT JOIN sections sec ON sec.id = e.section_id
         ${whereClause}
         ORDER BY e.id DESC`,
        params
      );

      const examIds = exams.map((e) => Number(e.id));
      let subjectsByExam: Record<number, Array<Record<string, unknown>>> = {};

      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');

      if (examIds.length > 0) {
        const placeholders = examIds.map(() => '?').join(',');
        const subParams: Array<string | number> = [orgId, ...examIds];
        let teacherSubjectFilter = '';
        if (isTeacherOnly) {
          teacherSubjectFilter = ` AND EXISTS (
            SELECT 1 FROM class_subjects cs
            WHERE cs.organization_id = es.organization_id
              AND cs.class_id = ex.class_id
              AND cs.subject_id = es.subject_id
              AND cs.teacher_id = ?
              AND (cs.session_id IS NULL OR cs.session_id = ex.session_id)
              AND (ex.section_id IS NULL OR cs.section_id IS NULL OR cs.section_id = ex.section_id)
          )`;
          subParams.push(req.user!.id);
        }

        const subRows = await queryAll<Record<string, unknown>>(
          `SELECT es.*, sub.name as subject_name, sub.code as subject_code,
                  COALESCE(sub.subject_type, 'compulsory') as subject_type,
                  CASE WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1 ELSE 0 END as is_optional,
                  (SELECT COUNT(*) FROM online_exam_questions q WHERE q.examination_id = es.examination_id AND q.subject_id = es.subject_id) as question_count
           FROM examination_subjects es
           JOIN examinations ex ON ex.id = es.examination_id
           JOIN subjects sub ON sub.id = es.subject_id
           WHERE es.organization_id = ? AND es.examination_id IN (${placeholders})${teacherSubjectFilter}
           ORDER BY sub.name ASC`,
          subParams
        );
        subjectsByExam = {};
        for (const r of subRows) {
          const eid = Number(r.examination_id);
          if (!subjectsByExam[eid]) subjectsByExam[eid] = [];
          subjectsByExam[eid].push(r);
        }
      }

      res.json({
        examinations: exams.map((e) => ({
          ...e,
          subjects: subjectsByExam[Number(e.id)] || [],
        })),
      });
    } catch (err) {
      console.error('List examinations failed:', err);
      res.status(500).json({ error: 'Failed to load examinations.' });
    }
  });

  app.post('/api/org/examinations', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = Number(req.body?.sessionId);
      const classId = Number(req.body?.classId);
      const sectionId = req.body?.sectionId ? Number(req.body.sectionId) : null;
      const name = sanitizeText(req.body?.name, 120);
      const category = sanitizeText(req.body?.category, 40) || 'final';
      const deliveryModeRaw = sanitizeText(req.body?.deliveryMode, 20).toLowerCase();
      const deliveryMode = ['offline', 'online', 'hybrid'].includes(deliveryModeRaw) ? deliveryModeRaw : 'offline';
      const onlineDurationMinutes = Math.max(5, Math.min(360, Number(req.body?.onlineDurationMinutes ?? 60) || 60));
      const onlineInstructions = sanitizeText(req.body?.onlineInstructions, 1000);
      const isOnlinePublished = deliveryMode !== 'offline' && Boolean(req.body?.isOnlinePublished) ? 1 : 0;
      const startDate = sanitizeText(req.body?.startDate, 20);
      const endDate = sanitizeText(req.body?.endDate, 20);
      const resultPublishDate = sanitizeText(req.body?.resultPublishDate, 20);
      const weightage = Number(req.body?.weightage ?? 100);

      if (!sessionId || !classId || !name) {
        res.status(400).json({ error: 'Session, class, and examination name are required.' });
        return;
      }

      const [sess, cls] = await Promise.all([
        queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [sessionId, orgId]),
        queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]),
      ]);
      if (!sess || !cls) {
        res.status(403).json({ error: 'Session and class must belong to your institution.' });
        return;
      }
      if (sectionId) {
        const sec = await queryOne('SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?', [sectionId, classId, orgId]);
        if (!sec) {
          res.status(400).json({ error: 'Selected section does not belong to the chosen class.' });
          return;
        }
      }

      const inputSubjects = Array.isArray(req.body?.subjects) ? req.body.subjects : [];
      const validatedSubjects: Array<{
        subjectId: number;
        fullMarks: number;
        passMarks: number;
        theoryFull: number;
        practicalFull: number;
        hasPractical: number;
        isOptional: number | null;
        examDate: string;
      }> = [];

      for (const s of inputSubjects) {
        const subjectId = Number(s.subjectId);
        if (!subjectId) continue;
        const hasPractical = s.hasPractical ? 1 : 0;
        const practicalFull = hasPractical ? Math.max(0, Number(s.practicalFullMarks ?? 0)) : 0;
        const theoryFull = hasPractical ? Math.max(0, Number(s.theoryFullMarks ?? 0)) : 100;
        const fullMarks = Number(s.fullMarks ?? (hasPractical ? theoryFull + practicalFull : 100));
        const passMarks = Number(s.passMarks ?? 33);

        if (fullMarks !== 100) {
          res.status(400).json({ error: 'Each subject must have Full Marks equal to 100.' });
          return;
        }
        if (hasPractical && theoryFull + practicalFull !== 100) {
          res.status(400).json({ error: 'Theory Full Marks + Practical Full Marks must equal 100.' });
          return;
        }
        if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > 100) {
          res.status(400).json({ error: 'Pass marks must be between 0 and 100.' });
          return;
        }
        validatedSubjects.push({
          subjectId,
          fullMarks: 100,
          passMarks,
          theoryFull,
          practicalFull,
          hasPractical,
          isOptional: s.isOptional !== undefined ? (s.isOptional ? 1 : 0) : null,
          examDate: sanitizeText(s.examDate, 20),
        });
      }

      const examId = await withTransaction(async (tx) => {
        const info = await execSql(
          `INSERT INTO examinations (
             organization_id, session_id, class_id, section_id, name, category, delivery_mode,
             online_duration_minutes, online_instructions, is_online_published,
             start_date, end_date, result_publish_date, weightage, status, approval_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 'draft')`,
          [
            orgId,
            sessionId,
            classId,
            sectionId,
            name,
            category,
            deliveryMode,
            onlineDurationMinutes,
            onlineInstructions,
            isOnlinePublished,
            startDate,
            endDate,
            resultPublishDate,
            weightage,
          ],
          tx
        );
        const createdExamId = info.lastInsertRowid;

        if (validatedSubjects.length > 0) {
          for (const s of validatedSubjects) {
            let isOpt = s.isOptional;
            if (isOpt === null) {
              const subRow = await queryOne<{ subject_type: string }>(
                'SELECT subject_type FROM subjects WHERE id = ? AND organization_id = ?',
                [s.subjectId, orgId],
                tx
              );
              isOpt = String(subRow?.subject_type || '').toLowerCase() === 'optional' ? 1 : 0;
            }
            await execSql(
              `INSERT OR IGNORE INTO examination_subjects (
                 organization_id, examination_id, subject_id, full_marks, pass_marks,
                 theory_full_marks, practical_full_marks, has_practical, is_optional, exam_date
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                orgId,
                createdExamId,
                s.subjectId,
                100,
                s.passMarks,
                s.theoryFull,
                s.practicalFull,
                s.hasPractical,
                isOpt,
                s.examDate,
              ],
              tx
            );
          }
        } else {
          const assigned = await queryAll<{ subject_id: number; pass_marks: number; subject_type: string }>(
            `SELECT cs.subject_id, cs.pass_marks, COALESCE(sub.subject_type, 'compulsory') as subject_type
             FROM class_subjects cs
             JOIN subjects sub ON sub.id = cs.subject_id
             WHERE cs.organization_id = ? AND cs.class_id = ?`,
            [orgId, classId],
            tx
          );
          for (const a of assigned) {
            const passVal = Math.min(100, Math.max(0, Number(a.pass_marks ?? 33)));
            const isOpt = String(a.subject_type || '').toLowerCase() === 'optional' ? 1 : 0;
            await execSql(
              `INSERT OR IGNORE INTO examination_subjects (
                 organization_id, examination_id, subject_id, full_marks, pass_marks,
                 theory_full_marks, practical_full_marks, has_practical, is_optional
               ) VALUES (?, ?, ?, 100, ?, 100, 0, 0, ?)`,
              [orgId, createdExamId, a.subject_id, passVal, isOpt],
              tx
            );
          }
        }

        return createdExamId;
      });

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Created Examination',
        module: 'Examination',
        details: `${name} (${category} · ${deliveryMode})`,
      });

      res.status(201).json({ examination: await queryOne('SELECT * FROM examinations WHERE id = ?', [examId]), message: 'Examination created.' });
    } catch (err) {
      console.error('Create examination failed:', err);
      res.status(500).json({ error: 'Failed to create examination.' });
    }
  });

  app.patch('/api/org/examinations/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid examination ID.' });
        return;
      }

      const existing = await queryOne<Record<string, unknown>>(
        'SELECT * FROM examinations WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 120) : String(existing.name);
      if (!name) {
        res.status(400).json({ error: 'Examination name is required.' });
        return;
      }
      const category = req.body?.category !== undefined ? sanitizeText(req.body.category, 40) : String(existing.category);
      const deliveryRaw = req.body?.deliveryMode !== undefined ? sanitizeText(req.body.deliveryMode, 20).toLowerCase() : String(existing.delivery_mode || 'offline');
      const deliveryMode = ['offline', 'online', 'hybrid'].includes(deliveryRaw) ? deliveryRaw : String(existing.delivery_mode || 'offline');

      let sessionId = Number(existing.session_id);
      let classId = Number(existing.class_id);
      const requestedSessionId = req.body?.sessionId !== undefined ? Number(req.body.sessionId) : sessionId;
      const requestedClassId = req.body?.classId !== undefined ? Number(req.body.classId) : classId;

      if (requestedSessionId !== sessionId || requestedClassId !== classId) {
        const [marksCnt, resultsCnt, attemptsCnt] = await Promise.all([
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM marks WHERE examination_id = ? AND organization_id = ?', [id, orgId]),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM results WHERE examination_id = ? AND organization_id = ?', [id, orgId]),
          queryOne<{ c: number }>('SELECT COUNT(*) as c FROM online_exam_attempts WHERE examination_id = ? AND organization_id = ?', [id, orgId]),
        ]);
        const hasAcademicData = Number(marksCnt?.c || 0) + Number(resultsCnt?.c || 0) + Number(attemptsCnt?.c || 0) > 0;
        if (hasAcademicData) {
          res.status(409).json({
            error: 'Session and Class cannot be changed after student marks, results, or online attempts exist. Other exam details remain editable.',
          });
          return;
        }
        const [sesOk, clsOk] = await Promise.all([
          queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [requestedSessionId, orgId]),
          queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [requestedClassId, orgId]),
        ]);
        if (!sesOk || !clsOk) {
          res.status(400).json({ error: 'Selected academic session or class does not belong to your institution.' });
          return;
        }
        sessionId = requestedSessionId;
        classId = requestedClassId;
      }

      const sectionId = req.body?.sectionId !== undefined ? (req.body.sectionId ? Number(req.body.sectionId) : null) : (existing.section_id ? Number(existing.section_id) : null);
      if (sectionId !== null) {
        const secOk = await queryOne(
          'SELECT id FROM sections WHERE id = ? AND class_id = ? AND organization_id = ?',
          [sectionId, classId, orgId]
        );
        if (!secOk) {
          res.status(400).json({ error: 'Selected section does not belong to the selected class.' });
          return;
        }
      }

      const onlineDurationMinutes = req.body?.onlineDurationMinutes !== undefined
        ? Math.max(5, Math.min(360, Number(req.body.onlineDurationMinutes) || 60))
        : Number(existing.online_duration_minutes ?? 60);
      const onlineInstructions = req.body?.onlineInstructions !== undefined
        ? sanitizeText(req.body.onlineInstructions, 1000)
        : String(existing.online_instructions || '');
      const isOnlinePublished = req.body?.isOnlinePublished !== undefined
        ? (req.body.isOnlinePublished ? 1 : 0)
        : Number(existing.is_online_published ?? 0);
      const startDate = req.body?.startDate !== undefined ? sanitizeText(req.body.startDate, 20) : String(existing.start_date || '');
      const endDate = req.body?.endDate !== undefined ? sanitizeText(req.body.endDate, 20) : String(existing.end_date || '');
      const resultPublishDate = req.body?.resultPublishDate !== undefined ? sanitizeText(req.body.resultPublishDate, 20) : String(existing.result_publish_date || '');
      const weightage = req.body?.weightage !== undefined ? Number(req.body.weightage) : Number(existing.weightage);
      if (!Number.isFinite(weightage) || weightage <= 0 || weightage > 100) {
        res.status(400).json({ error: 'Weightage must be between 1 and 100.' });
        return;
      }
      const status = req.body?.status === 'disabled' || req.body?.status === 'active' ? req.body.status : String(existing.status);

      await withTransaction(async (tx) => {
        await execSql(
          `UPDATE examinations
           SET session_id = ?, class_id = ?, name = ?, category = ?, delivery_mode = ?, section_id = ?, online_duration_minutes = ?,
               online_instructions = ?, is_online_published = ?,
               start_date = ?, end_date = ?, result_publish_date = ?, weightage = ?, status = ?
           WHERE id = ? AND organization_id = ?`,
          [
            sessionId,
            classId,
            name,
            category,
            deliveryMode,
            sectionId,
            onlineDurationMinutes,
            onlineInstructions,
            isOnlinePublished,
            startDate,
            endDate,
            resultPublishDate,
            weightage,
            status,
            id,
            orgId,
          ],
          tx
        );

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Examination',
          entityType: 'Examination',
          entityId: id,
          entityLabel: name,
          fieldName: 'metadata',
          previousValue: `${String(existing.name)} (${String(existing.approval_status)})`,
          newValue: `${name} (${String(existing.approval_status)}, ${status})`,
          reason: sanitizeText(req.body?.reason, 160) || 'Updated examination configuration',
        }, tx);
      });

      res.json({
        examination: await queryOne('SELECT * FROM examinations WHERE id = ? AND organization_id = ?', [id, orgId]),
        message: 'Examination updated successfully.',
      });
    } catch (err) {
      console.error('Update examination failed:', err);
      res.status(500).json({ error: 'Failed to update examination.' });
    }
  });

  app.delete('/api/org/examinations/:id', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid examination ID.' });
        return;
      }

      const exam = await queryOne<{ id: number; name: string; approval_status: string }>(
        'SELECT id, name, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      await withTransaction(async (tx) => {
        // Preserve promotion snapshot scores/GPAs/decisions while detaching the deleted exam FK/reference
        await execSql(
          'UPDATE promotion_records SET examination_id = NULL WHERE examination_id = ? AND organization_id = ?',
          [id, orgId],
          tx
        );
        await execSql(
          'UPDATE promotion_batches SET examination_id = NULL WHERE examination_id = ? AND organization_id = ?',
          [id, orgId],
          tx
        );

        // Cleanly remove exam-scoped child data so no broken references remain
        await execSql(
          `DELETE FROM online_exam_answers
           WHERE organization_id = ? AND attempt_id IN (
             SELECT id FROM online_exam_attempts WHERE examination_id = ? AND organization_id = ?
           )`,
          [orgId, id, orgId],
          tx
        );
        await execSql('DELETE FROM online_exam_attempts WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM online_exam_questions WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM result_revisions WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM results WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM marks WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM examination_subjects WHERE examination_id = ? AND organization_id = ?', [id, orgId], tx);
        await execSql('DELETE FROM examinations WHERE id = ? AND organization_id = ?', [id, orgId], tx);

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'DELETE',
          module: 'Examination',
          entityType: 'Examination',
          entityId: id,
          entityLabel: exam.name,
          fieldName: 'examination',
          previousValue: `${exam.name} (${exam.approval_status})`,
          newValue: 'deleted',
          reason: sanitizeText(req.body?.reason, 160) || 'Deleted examination record',
        }, tx);
      });

      res.json({ message: `Examination "${exam.name}" deleted cleanly while preserving academic progression records.` });
    } catch (err) {
      console.error('Delete exam failed:', err);
      res.status(500).json({ error: 'Failed to delete examination.' });
    }
  });

  app.post('/api/org/examinations/:id/subjects', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const subjectId = Number(req.body?.subjectId);
      const hasPractical = Boolean(req.body?.hasPractical) ? 1 : 0;
      const practicalFullMarks = hasPractical ? Math.max(0, Number(req.body?.practicalFullMarks ?? 0)) : 0;
      const rawTheory = req.body?.theoryFullMarks !== undefined ? Number(req.body.theoryFullMarks) : undefined;
      const rawFull = req.body?.fullMarks !== undefined ? Number(req.body.fullMarks) : undefined;
      const fullMarks = hasPractical
        ? (rawFull !== undefined ? rawFull : (rawTheory ?? 0) + practicalFullMarks)
        : (rawFull ?? 100);
      const theoryFullMarks = hasPractical
        ? (rawTheory !== undefined ? rawTheory : Math.max(0, 100 - practicalFullMarks))
        : 100;
      const passMarks = Number(req.body?.passMarks ?? 33);
      const examDate = sanitizeText(req.body?.examDate, 20);

      const exam = await queryOne<{ id: number; approval_status: string }>(
        'SELECT id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      const subj = await queryOne<{ id: number; subject_type: string }>(
        'SELECT id, COALESCE(subject_type, \'compulsory\') as subject_type FROM subjects WHERE id = ? AND organization_id = ?',
        [subjectId, orgId]
      );
      if (!exam || !subj) {
        res.status(400).json({ error: 'Valid examination and subject are required.' });
        return;
      }
      if (fullMarks !== 100) {
        res.status(400).json({ error: 'Every subject must have Full Marks equal to 100.' });
        return;
      }
      if (hasPractical && theoryFullMarks + practicalFullMarks !== 100) {
        res.status(400).json({ error: 'Theory Full Marks + Practical Full Marks must equal 100.' });
        return;
      }
      if (!Number.isFinite(passMarks) || passMarks < 0 || passMarks > 100) {
        res.status(400).json({ error: 'Pass Marks must be between 0 and 100.' });
        return;
      }

      const isOptional =
        req.body?.isOptional !== undefined
          ? req.body.isOptional
            ? 1
            : 0
          : String(subj.subject_type || 'compulsory').toLowerCase() === 'optional'
            ? 1
            : 0;

      await execSql(
        `INSERT INTO examination_subjects (
           organization_id, examination_id, subject_id, full_marks, pass_marks,
           theory_full_marks, practical_full_marks, has_practical, is_optional, exam_date
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(examination_id, subject_id) DO UPDATE SET
           full_marks = excluded.full_marks,
           pass_marks = excluded.pass_marks,
           theory_full_marks = excluded.theory_full_marks,
           practical_full_marks = excluded.practical_full_marks,
           has_practical = excluded.has_practical,
           is_optional = excluded.is_optional,
           exam_date = excluded.exam_date`,
        [orgId, examinationId, subjectId, fullMarks, passMarks, theoryFullMarks, practicalFullMarks, hasPractical, isOptional, examDate]
      );

      if (exam.approval_status !== 'published') {
        const resultStage: 'draft' | 'approved' | 'published' =
          exam.approval_status === 'approved' ? 'approved' : 'draft';
        await recalculateExamResults(orgId, examinationId, resultStage);
      }

      res.status(201).json({ message: 'Examination subject saved.' });
    } catch (err) {
      console.error('Exam subject config failed:', err);
      res.status(500).json({ error: 'Failed to configure examination subject.' });
    }
  });

  app.delete('/api/org/examinations/:id/subjects/:subjectId', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const subjectId = Number(req.params.subjectId);
      const exam = await queryOne<{ approval_status: string }>(
        'SELECT approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (exam.approval_status === 'published') {
        res.status(409).json({ error: 'Cannot remove subjects from a published examination.' });
        return;
      }
      await execSql(
        'DELETE FROM examination_subjects WHERE examination_id = ? AND subject_id = ? AND organization_id = ?',
        [examinationId, subjectId, orgId]
      );
      res.json({ message: 'Subject removed from examination.' });
    } catch (err) {
      console.error('Remove exam subject failed:', err);
      res.status(500).json({ error: 'Failed to remove examination subject.' });
    }
  });

  // =========================================================================
  // ONLINE EXAMINATION QUESTIONS, ATTEMPTS & CENTRALIZED MARKS SYNC
  // =========================================================================

  app.get('/api/org/examinations/:id/questions', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

      const exam = await queryOne<{ id: number; class_id: number }>(
        'SELECT id, class_id FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(exam.class_id), subjectId || undefined);
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: Not assigned to this class/subject.' });
          return;
        }
      }

      let where = 'WHERE q.organization_id = ? AND q.examination_id = ?';
      const params: Array<string | number> = [orgId, examinationId];
      if (subjectId) {
        where += ' AND q.subject_id = ?';
        params.push(subjectId);
      }

      const questions = await queryAll(
        `SELECT q.*, sub.name as subject_name
         FROM online_exam_questions q
         JOIN subjects sub ON sub.id = q.subject_id
         ${where}
         ORDER BY q.subject_id ASC, q.display_order ASC, q.id ASC`,
        params
      );
      res.json({
        questions: questions.map((q) => {
          let options: string[] = [];
          try {
            options = JSON.parse(String(q.options_json || '[]'));
          } catch {
            options = [];
          }
          return { ...q, options };
        }),
      });
    } catch (err) {
      console.error('List online questions failed:', err);
      res.status(500).json({ error: 'Failed to load online questions.' });
    }
  });

  app.post('/api/org/examinations/:id/questions', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const subjectId = Number(req.body?.subjectId);
      const questionText = sanitizeText(req.body?.questionText, 1200);
      const qTypeRaw = sanitizeText(req.body?.questionType, 20).toLowerCase();
      const questionType = ['mcq', 'true_false', 'short_answer'].includes(qTypeRaw) ? qTypeRaw : 'mcq';
      const rawOptions = Array.isArray(req.body?.options) ? req.body.options : [];
      const options = questionType === 'true_false'
        ? ['True', 'False']
        : rawOptions.map((o: unknown) => sanitizeText(o, 300)).filter(Boolean);
      const correctOption = sanitizeText(req.body?.correctOption, 300);
      const marks = Math.max(0.5, Number(req.body?.marks ?? 1) || 1);
      const displayOrder = Math.max(1, Number(req.body?.displayOrder ?? 1) || 1);

      const exam = await queryOne<{ id: number; class_id: number; approval_status: string }>(
        'SELECT id, class_id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(exam.class_id), subjectId);
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }
      if (!subjectId || !questionText) {
        res.status(400).json({ error: 'Subject and question text are required.' });
        return;
      }
      if (questionType === 'mcq' && options.length < 2) {
        res.status(400).json({ error: 'MCQ questions require at least 2 options.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO online_exam_questions (
           organization_id, examination_id, subject_id, question_text, question_type,
           options_json, correct_option, marks, display_order
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, examinationId, subjectId, questionText, questionType, JSON.stringify(options), correctOption, marks, displayOrder]
      );

      res.status(201).json({
        question: await queryOne('SELECT * FROM online_exam_questions WHERE id = ?', [info.lastInsertRowid]),
        message: 'Online exam question added.',
      });
    } catch (err) {
      console.error('Create online question failed:', err);
      res.status(500).json({ error: 'Failed to add question.' });
    }
  });

  app.delete('/api/org/examinations/:id/questions/:questionId', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const questionId = Number(req.params.questionId);
      await execSql(
        'DELETE FROM online_exam_questions WHERE id = ? AND examination_id = ? AND organization_id = ?',
        [questionId, examinationId, orgId]
      );
      res.json({ message: 'Question removed.' });
    } catch (err) {
      console.error('Delete question failed:', err);
      res.status(500).json({ error: 'Failed to remove question.' });
    }
  });

  app.get('/api/org/examinations/:id/attempts', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

      let where = 'WHERE a.organization_id = ? AND a.examination_id = ?';
      const params: Array<string | number> = [orgId, examinationId];
      if (subjectId) {
        where += ' AND a.subject_id = ?';
        params.push(subjectId);
      }

      const attempts = await queryAll<Record<string, unknown>>(
        `SELECT a.*, u.full_name as student_name, sp.student_code, sp.roll_number, sub.name as subject_name
         FROM online_exam_attempts a
         JOIN users u ON u.id = a.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         JOIN subjects sub ON sub.id = a.subject_id
         ${where}
         ORDER BY a.submitted_at DESC, a.id DESC`,
        params
      );

      const attemptIds = attempts.map((a) => Number(a.id));
      let answersByAttempt: Record<number, Array<Record<string, unknown>>> = {};
      if (attemptIds.length > 0) {
        const pl = attemptIds.map(() => '?').join(',');
        const ansRows = await queryAll<Record<string, unknown>>(
          `SELECT ans.*, q.question_text, q.question_type, q.marks as max_marks, q.correct_option
           FROM online_exam_answers ans
           JOIN online_exam_questions q ON q.id = ans.question_id
           WHERE ans.organization_id = ? AND ans.attempt_id IN (${pl})
           ORDER BY q.display_order ASC, q.id ASC`,
          [orgId, ...attemptIds]
        );
        answersByAttempt = {};
        for (const r of ansRows) {
          const aid = Number(r.attempt_id);
          if (!answersByAttempt[aid]) answersByAttempt[aid] = [];
          answersByAttempt[aid].push(r);
        }
      }

      res.json({
        attempts: attempts.map((a) => ({
          ...a,
          answers: answersByAttempt[Number(a.id)] || [],
        })),
      });
    } catch (err) {
      console.error('List online attempts failed:', err);
      res.status(500).json({ error: 'Failed to load online exam attempts.' });
    }
  });

  app.post('/api/org/examinations/:id/online-attempts/:attemptId/grade', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const attemptId = Number(req.params.attemptId);
      const grades = Array.isArray(req.body?.answers) ? req.body.answers : [];

      const exam = await queryOne<{ id: number; class_id: number; approval_status: string }>(
        'SELECT id, class_id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      const attempt = await queryOne<{ id: number; subject_id: number; student_user_id: number; auto_score: number }>(
        'SELECT id, subject_id, student_user_id, auto_score FROM online_exam_attempts WHERE id = ? AND examination_id = ? AND organization_id = ?',
        [attemptId, examinationId, orgId]
      );
      if (!exam || !attempt) {
        res.status(404).json({ error: 'Examination attempt not found.' });
        return;
      }

      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(exam.class_id), Number(attempt.subject_id));
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }

      const result = await withTransaction(async (tx) => {
        for (const g of grades) {
          const questionId = Number(g.questionId);
          const q = await queryOne<{ marks: number }>(
            'SELECT marks FROM online_exam_questions WHERE id = ? AND examination_id = ? AND organization_id = ?',
            [questionId, examinationId, orgId],
            tx
          );
          if (!q) continue;
          const awarded = Math.max(0, Math.min(Number(q.marks), Number(g.awardedMarks ?? 0) || 0));
          await execSql(
            'UPDATE online_exam_answers SET awarded_marks = ? WHERE attempt_id = ? AND question_id = ? AND organization_id = ?',
            [awarded, attemptId, questionId, orgId],
            tx
          );
        }

        const sumRow = await queryOne<{ total_awarded: number; subjective_awarded: number }>(
          `SELECT
             COALESCE(SUM(ans.awarded_marks), 0) as total_awarded,
             COALESCE(SUM(CASE WHEN q.question_type = 'short_answer' THEN ans.awarded_marks ELSE 0 END), 0) as subjective_awarded
           FROM online_exam_answers ans
           JOIN online_exam_questions q ON q.id = ans.question_id
           WHERE ans.attempt_id = ? AND ans.organization_id = ?`,
          [attemptId, orgId],
          tx
        );

        const totalScore = Number(sumRow?.total_awarded ?? 0);
        const manualScore = Number(sumRow?.subjective_awarded ?? 0);
        const transferredMarks = await transferAttemptScoreToMarks(
          orgId,
          exam,
          Number(attempt.subject_id),
          Number(attempt.student_user_id),
          totalScore,
          req.user!.id,
          'submitted',
          tx
        );

        await execSql(
          `UPDATE online_exam_attempts
           SET manual_score = ?, total_score = ?, status = 'transferred',
               transferred_to_marks_at = datetime('now'), graded_by_user_id = ?
           WHERE id = ? AND organization_id = ?`,
          [manualScore, transferredMarks, req.user!.id, attemptId, orgId],
          tx
        );

        return { totalScore: transferredMarks };
      });

      res.json({ ...result, message: 'Online exam graded and transferred to centralized examination marks.' });
    } catch (err) {
      console.error('Grade online attempt failed:', err);
      res.status(500).json({ error: 'Failed to grade online exam attempt.' });
    }
  });

  app.post('/api/org/examinations/:id/sync-online-marks', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const exam = await queryOne<{ id: number; approval_status: string }>(
        'SELECT id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const attempts = await queryAll<{ id: number; subject_id: number; student_user_id: number; total_score: number }>(
        `SELECT id, subject_id, student_user_id, total_score
         FROM online_exam_attempts
         WHERE organization_id = ? AND examination_id = ? AND status IN ('submitted', 'graded', 'transferred')`,
        [orgId, examinationId]
      );

      let synced = 0;
      await withTransaction(async (tx) => {
        for (const a of attempts) {
          await transferAttemptScoreToMarks(
            orgId,
            exam,
            Number(a.subject_id),
            Number(a.student_user_id),
            Number(a.total_score),
            req.user!.id,
            'draft',
            tx
          );
          await execSql(
            "UPDATE online_exam_attempts SET status = 'transferred', transferred_to_marks_at = COALESCE(transferred_to_marks_at, datetime('now')) WHERE id = ?",
            [a.id],
            tx
          );
          synced++;
        }
      });

      res.json({ synced, message: `Synced ${synced} online exam attempt(s) into centralized marks.` });
    } catch (err) {
      console.error('Sync online marks failed:', err);
      res.status(500).json({ error: 'Failed to sync online marks.' });
    }
  });

  // Student Online Exam Taking Endpoints
  app.get('/api/student/online-exams', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sp = await queryOne<{ class_id: number | null; section_id: number | null; session_id: number | null }>(
        'SELECT class_id, section_id, session_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
        [req.user!.id, orgId]
      );
      if (!sp?.class_id) {
        res.json({ exams: [] });
        return;
      }

      const exams = await queryAll<Record<string, unknown>>(
        `SELECT e.*, c.name as class_name, s.name as session_name
         FROM examinations e
         JOIN classes c ON c.id = e.class_id
         JOIN academic_sessions s ON s.id = e.session_id
         WHERE e.organization_id = ?
           AND e.class_id = ?
           AND (e.section_id IS NULL OR e.section_id = ?)
           AND e.status = 'active'
           AND e.delivery_mode IN ('online', 'hybrid')
           AND e.is_online_published = 1
         ORDER BY e.id DESC`,
        [orgId, sp.class_id, sp.section_id || 0]
      );

      if (exams.length === 0) {
        res.json({ exams: [] });
        return;
      }

      const examIds = exams.map((e) => Number(e.id));
      const pl = examIds.map(() => '?').join(',');
      const [examSubjects, attempts] = await Promise.all([
        queryAll<Record<string, unknown>>(
          `SELECT es.examination_id, es.subject_id, es.full_marks, es.pass_marks, sub.name as subject_name, sub.code as subject_code,
                  (SELECT COUNT(*) FROM online_exam_questions q WHERE q.examination_id = es.examination_id AND q.subject_id = es.subject_id) as question_count
           FROM examination_subjects es
           JOIN subjects sub ON sub.id = es.subject_id
           WHERE es.organization_id = ? AND es.examination_id IN (${pl})`,
          [orgId, ...examIds]
        ),
        queryAll<Record<string, unknown>>(
          `SELECT * FROM online_exam_attempts
           WHERE organization_id = ? AND student_user_id = ? AND examination_id IN (${pl})`,
          [orgId, req.user!.id, ...examIds]
        ),
      ]);

      const attemptMap = new Map(attempts.map((a) => [`${a.examination_id}:${a.subject_id}`, a]));
      const subByExam: Record<number, Array<Record<string, unknown>>> = {};
      for (const es of examSubjects) {
        if (Number(es.question_count) <= 0) continue;
        const eid = Number(es.examination_id);
        if (!subByExam[eid]) subByExam[eid] = [];
        subByExam[eid].push({
          ...es,
          attempt: attemptMap.get(`${eid}:${es.subject_id}`) || null,
        });
      }

      res.json({
        exams: exams
          .map((e) => ({ ...e, subjects: subByExam[Number(e.id)] || [] }))
          .filter((e) => (e.subjects as unknown[]).length > 0),
      });
    } catch (err) {
      console.error('Student online exams failed:', err);
      res.status(500).json({ error: 'Failed to load online exams.' });
    }
  });

  app.post('/api/student/online-exams/:examId/start', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examId = Number(req.params.examId);
      const subjectId = Number(req.body?.subjectId);

      const sp = await queryOne<{ class_id: number | null; section_id: number | null }>(
        'SELECT class_id, section_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
        [req.user!.id, orgId]
      );
      const exam = await queryOne<Record<string, unknown>>(
        `SELECT * FROM examinations
         WHERE id = ? AND organization_id = ? AND status = 'active' AND delivery_mode IN ('online', 'hybrid') AND is_online_published = 1`,
        [examId, orgId]
      );
      if (!exam || !sp || Number(exam.class_id) !== Number(sp.class_id) || (exam.section_id && Number(exam.section_id) !== Number(sp.section_id))) {
        res.status(403).json({ error: 'Online examination is not available for your class/section.' });
        return;
      }

      const existingAttempt = await queryOne<Record<string, unknown>>(
        'SELECT * FROM online_exam_attempts WHERE examination_id = ? AND subject_id = ? AND student_user_id = ?',
        [examId, subjectId, req.user!.id]
      );

      let attemptId = existingAttempt ? Number(existingAttempt.id) : 0;
      if (!existingAttempt) {
        const ins = await execSql(
          `INSERT INTO online_exam_attempts (organization_id, examination_id, subject_id, student_user_id, status)
           VALUES (?, ?, ?, ?, 'in_progress')`,
          [orgId, examId, subjectId, req.user!.id]
        );
        attemptId = ins.lastInsertRowid;
      }

      const questions = await queryAll<Record<string, unknown>>(
        `SELECT id, question_text, question_type, options_json, marks, display_order
         FROM online_exam_questions
         WHERE organization_id = ? AND examination_id = ? AND subject_id = ?
         ORDER BY display_order ASC, id ASC`,
        [orgId, examId, subjectId]
      );

      res.json({
        attempt: existingAttempt || (await queryOne('SELECT * FROM online_exam_attempts WHERE id = ?', [attemptId])),
        questions: questions.map((q) => {
          let options: string[] = [];
          try {
            options = JSON.parse(String(q.options_json || '[]'));
          } catch {
            options = [];
          }
          return {
            id: q.id,
            question_text: q.question_text,
            question_type: q.question_type,
            options,
            marks: q.marks,
            display_order: q.display_order,
          };
        }),
      });
    } catch (err) {
      console.error('Start online exam failed:', err);
      res.status(500).json({ error: 'Failed to start online exam.' });
    }
  });

  app.post('/api/student/online-exams/:examId/submit', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examId = Number(req.params.examId);
      const subjectId = Number(req.body?.subjectId);
      const answers = Array.isArray(req.body?.answers) ? req.body.answers : [];

      const exam = await queryOne<{ id: number; approval_status: string; class_id: number }>(
        "SELECT id, approval_status, class_id FROM examinations WHERE id = ? AND organization_id = ? AND delivery_mode IN ('online', 'hybrid')",
        [examId, orgId]
      );
      const attempt = await queryOne<{ id: number; status: string }>(
        'SELECT id, status FROM online_exam_attempts WHERE examination_id = ? AND subject_id = ? AND student_user_id = ? AND organization_id = ?',
        [examId, subjectId, req.user!.id, orgId]
      );
      if (!exam || !attempt) {
        res.status(404).json({ error: 'Exam attempt not found.' });
        return;
      }
      if (attempt.status !== 'in_progress') {
        res.status(409).json({ error: 'You have already submitted this online examination.' });
        return;
      }

      const questions = await queryAll<{
        id: number;
        question_type: string;
        correct_option: string;
        marks: number;
      }>(
        'SELECT id, question_type, correct_option, marks FROM online_exam_questions WHERE organization_id = ? AND examination_id = ? AND subject_id = ?',
        [orgId, examId, subjectId]
      );
      const answerByQ = new Map<number, { selectedOption: string; answerText: string }>();
      for (const a of answers) {
        answerByQ.set(Number(a.questionId), {
          selectedOption: sanitizeText(a.selectedOption, 300),
          answerText: sanitizeText(a.answerText, 2000),
        });
      }

      const outcome = await withTransaction(async (tx) => {
        let autoScore = 0;
        let hasShortAnswer = false;

        for (const q of questions) {
          const submitted = answerByQ.get(Number(q.id)) || { selectedOption: '', answerText: '' };
          let isCorrect: number | null = null;
          let awarded = 0;

          if (q.question_type === 'short_answer') {
            hasShortAnswer = true;
          } else {
            const expected = String(q.correct_option || '').trim().toLowerCase();
            const actual = submitted.selectedOption.trim().toLowerCase();
            const matched = Boolean(expected) && actual === expected;
            isCorrect = matched ? 1 : 0;
            awarded = matched ? Number(q.marks) : 0;
            autoScore += awarded;
          }

          await execSql(
            `INSERT INTO online_exam_answers (
               organization_id, attempt_id, question_id, selected_option, answer_text, is_correct, awarded_marks
             ) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(attempt_id, question_id) DO UPDATE SET
               selected_option = excluded.selected_option,
               answer_text = excluded.answer_text,
               is_correct = excluded.is_correct,
               awarded_marks = excluded.awarded_marks`,
            [orgId, attempt.id, q.id, submitted.selectedOption, submitted.answerText, isCorrect, awarded],
            tx
          );
        }

        const transferredMarks = await transferAttemptScoreToMarks(
          orgId,
          exam,
          subjectId,
          req.user!.id,
          autoScore,
          req.user!.id,
          'draft',
          tx
        );

        const nextStatus = hasShortAnswer ? 'submitted' : 'transferred';
        await execSql(
          `UPDATE online_exam_attempts
           SET submitted_at = datetime('now'), auto_score = ?, total_score = ?, status = ?,
               transferred_to_marks_at = CASE WHEN ? = 'transferred' THEN datetime('now') ELSE transferred_to_marks_at END
           WHERE id = ? AND organization_id = ?`,
          [autoScore, transferredMarks, nextStatus, nextStatus, attempt.id, orgId],
          tx
        );

        return { autoScore, totalScore: transferredMarks, status: nextStatus, needsManualGrading: hasShortAnswer };
      });

      res.json({
        ...outcome,
        message: outcome.needsManualGrading
          ? 'Exam submitted. Objective answers scored; short answers await teacher review.'
          : 'Exam submitted and marks automatically recorded for result verification.',
      });
    } catch (err) {
      console.error('Submit online exam failed:', err);
      res.status(500).json({ error: 'Failed to submit online exam.' });
    }
  });

  // =========================================================================
  // MARKS ENTRY & RESULT APPROVAL WORKFLOW (UNIFIED ONLINE + MANUAL/OFFLINE)
  // =========================================================================

  app.get('/api/org/marks', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.query.examinationId);
      const subjectId = Number(req.query.subjectId);
      const sectionIdFilter = req.query.sectionId ? Number(req.query.sectionId) : null;

      if (!examinationId || !subjectId) {
        res.status(400).json({ error: 'Examination and subject are required.' });
        return;
      }

      const exam = await queryOne<{
        id: number;
        class_id: number;
        section_id: number | null;
        session_id: number;
        approval_status: string;
        delivery_mode: string;
        name: string;
      }>(
        'SELECT id, class_id, section_id, session_id, approval_status, delivery_mode, name FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToSubject(
          orgId,
          req.user!.id,
          Number(exam.class_id),
          subjectId,
          Number(exam.session_id)
        );
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: You can only view or enter marks for your assigned subjects.' });
          return;
        }
      }

      const examSubject = await queryOne<{
        full_marks: number;
        pass_marks: number;
        theory_full_marks: number | null;
        practical_full_marks: number;
        has_practical: number;
        exam_date: string;
      }>(
        `SELECT full_marks, pass_marks, theory_full_marks, practical_full_marks, has_practical, exam_date
         FROM examination_subjects
         WHERE examination_id = ? AND subject_id = ? AND organization_id = ?`,
        [examinationId, subjectId, orgId]
      );
      if (!examSubject) {
        res.status(404).json({ error: 'Subject is not configured for this examination.' });
        return;
      }

      const effectiveSectionId = sectionIdFilter || (exam.section_id ? Number(exam.section_id) : null);

      const rows = await queryAll(
        `SELECT
           roster.student_user_id,
           u.full_name,
           sp.student_code,
           COALESCE(u.login_user_id, '') as login_user_id,
           roster.roll_number,
           roster.section_id,
           sec.name as section_name,
           m.id as mark_id,
           m.obtained_marks,
           m.theory_marks,
           m.practical_marks,
           COALESCE(m.source_type, 'manual') as source_type,
           COALESCE(m.remarks, '') as remarks,
           m.status as mark_status,
           m.updated_at,
           oa.status as online_attempt_status,
           oa.total_score as online_score
         FROM (
           SELECT se.student_user_id as student_user_id, se.section_id as section_id, se.roll_number as roll_number
           FROM student_enrollments se
           JOIN users u2 ON u2.id = se.student_user_id
           WHERE se.organization_id = ? AND se.session_id = ? AND se.class_id = ?
             AND COALESCE(u2.is_deleted, 0) = 0
             AND (? IS NULL OR se.section_id = ?)
           UNION
           SELECT sp2.user_id as student_user_id, sp2.section_id as section_id, sp2.roll_number as roll_number
           FROM student_profiles sp2
           JOIN users u2 ON u2.id = sp2.user_id
           WHERE sp2.organization_id = ? AND sp2.class_id = ? AND u2.status = 'active' AND COALESCE(u2.is_deleted, 0) = 0
             AND (? IS NULL OR sp2.section_id = ?)
             AND NOT EXISTS (
               SELECT 1 FROM student_enrollments se2
               WHERE se2.organization_id = sp2.organization_id AND se2.student_user_id = sp2.user_id AND se2.session_id = ?
             )
         ) roster
         JOIN users u ON u.id = roster.student_user_id
         JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN sections sec ON sec.id = roster.section_id
         LEFT JOIN marks m ON m.student_user_id = u.id AND m.examination_id = ? AND m.subject_id = ? AND m.organization_id = ?
         LEFT JOIN online_exam_attempts oa ON oa.student_user_id = u.id AND oa.examination_id = ? AND oa.subject_id = ? AND oa.organization_id = ?
         ORDER BY CAST(NULLIF(roster.roll_number, '') AS INTEGER) ASC, u.full_name ASC`,
        [
          orgId,
          exam.session_id,
          exam.class_id,
          effectiveSectionId,
          effectiveSectionId,
          orgId,
          exam.class_id,
          effectiveSectionId,
          effectiveSectionId,
          exam.session_id,
          examinationId,
          subjectId,
          orgId,
          examinationId,
          subjectId,
          orgId,
        ]
      );

      res.json({ exam, examSubject, entries: rows });
    } catch (err) {
      console.error('Load marks sheet failed:', err);
      res.status(500).json({ error: 'Failed to load marks entry sheet.' });
    }
  });

  app.post('/api/org/marks', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.body?.examinationId);
      const subjectId = Number(req.body?.subjectId);
      const requestedAction = sanitizeText(req.body?.action, 20).toLowerCase();
      const action: 'draft' | 'submitted' | 'reviewed' | 'approved' =
        ['submitted', 'reviewed', 'approved'].includes(requestedAction)
          ? (requestedAction as 'submitted' | 'reviewed' | 'approved')
          : 'draft';
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];

      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');

      if ((action === 'reviewed' || action === 'approved') && !isAcademicAdmin) {
        res.status(403).json({ error: 'Only Academic Admins or Institution Admins can approve marks.' });
        return;
      }

      const exam = await queryOne<{ id: number; class_id: number; session_id: number; approval_status: string; name: string }>(
        'SELECT id, class_id, session_id, approval_status, name FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      if (exam.approval_status === 'published') {
        res.status(409).json({
          error: 'Results are already published. Authorized personnel must use the Post-Publication Revision workflow.',
        });
        return;
      }
      if (exam.approval_status === 'approved' && isTeacherOnly) {
        res.status(409).json({
          error: 'Examination marks are already approved by Admin. Contact your administrator to revise.',
        });
        return;
      }

      if (isTeacherOnly) {
        const assigned = await isTeacherAssignedToSubject(
          orgId,
          req.user!.id,
          Number(exam.class_id),
          subjectId,
          Number(exam.session_id)
        );
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: You are not assigned to teach this subject.' });
          return;
        }
      }

      const examSubject = await queryOne<{
        full_marks: number;
        pass_marks: number;
        theory_full_marks: number | null;
        practical_full_marks: number;
        has_practical: number;
      }>(
        'SELECT full_marks, pass_marks, theory_full_marks, practical_full_marks, has_practical FROM examination_subjects WHERE examination_id = ? AND subject_id = ? AND organization_id = ?',
        [examinationId, subjectId, orgId]
      );
      if (!examSubject) {
        res.status(400).json({ error: 'Subject is not part of this examination.' });
        return;
      }

      const fullMarks = Number(examSubject.full_marks);
      const hasPractical = Number(examSubject.has_practical ?? 0) === 1;
      const theoryMax = examSubject.theory_full_marks !== null && examSubject.theory_full_marks !== undefined
        ? Number(examSubject.theory_full_marks)
        : fullMarks;
      const practicalMax = Number(examSubject.practical_full_marks ?? 0);
      const corrId = globalThis.crypto.randomUUID().slice(0, 12);

      const normalizedEntries: Array<{
        studentUserId: number;
        obtained: number;
        theoryMarks: number;
        practicalMarks: number;
        remarks: string;
      }> = [];

      for (const item of entries) {
        const studentUserId = Number(item.studentUserId);
        const remarks = sanitizeText(item.remarks, 200);
        if (hasPractical && (item.theoryMarks !== undefined || item.practicalMarks !== undefined)) {
          const theory = Number(item.theoryMarks ?? 0);
          const practical = Number(item.practicalMarks ?? 0);
          if (!Number.isFinite(theory) || theory < 0 || theory > theoryMax) {
            res.status(400).json({ error: `Invalid theory marks (${item.theoryMarks}). Must be between 0 and ${theoryMax}.` });
            return;
          }
          if (!Number.isFinite(practical) || practical < 0 || practical > practicalMax) {
            res.status(400).json({ error: `Invalid practical marks (${item.practicalMarks}). Must be between 0 and ${practicalMax}.` });
            return;
          }
          const obtained = Number((theory + practical).toFixed(2));
          if (obtained > fullMarks) {
            res.status(400).json({ error: `Combined marks (${obtained}) cannot exceed full marks (${fullMarks}).` });
            return;
          }
          normalizedEntries.push({ studentUserId, obtained, theoryMarks: theory, practicalMarks: practical, remarks });
        } else {
          const val = Number(item.obtainedMarks);
          if (!Number.isFinite(val) || val < 0 || val > fullMarks) {
            res.status(400).json({ error: `Invalid mark (${item.obtainedMarks}). Marks must be between 0 and ${fullMarks}.` });
            return;
          }
          normalizedEntries.push({ studentUserId, obtained: val, theoryMarks: val, practicalMarks: 0, remarks });
        }
      }

      await withTransaction(async (tx) => {
        for (const item of normalizedEntries) {
          const prev = await queryOne<{ obtained_marks: number; status: string; source_type: string }>(
            'SELECT obtained_marks, status, source_type FROM marks WHERE examination_id = ? AND subject_id = ? AND student_user_id = ?',
            [examinationId, subjectId, item.studentUserId],
            tx
          );

          const sourceType = prev?.source_type === 'online' ? 'online' : 'manual';
          const reviewedBy = action === 'reviewed' || action === 'approved' ? req.user!.id : null;
          const approvedBy = action === 'approved' ? req.user!.id : null;

          await execSql(
            `INSERT INTO marks (
               organization_id, examination_id, subject_id, student_user_id,
               obtained_marks, theory_marks, practical_marks, source_type, remarks,
               status, entered_by_user_id, reviewed_by_user_id, approved_by_user_id, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(examination_id, subject_id, student_user_id) DO UPDATE SET
               obtained_marks = excluded.obtained_marks,
               theory_marks = excluded.theory_marks,
               practical_marks = excluded.practical_marks,
               source_type = CASE WHEN marks.source_type = 'online' AND marks.obtained_marks = excluded.obtained_marks THEN 'online' ELSE 'manual' END,
               remarks = excluded.remarks,
               status = excluded.status,
               entered_by_user_id = excluded.entered_by_user_id,
               reviewed_by_user_id = COALESCE(excluded.reviewed_by_user_id, marks.reviewed_by_user_id),
               approved_by_user_id = COALESCE(excluded.approved_by_user_id, marks.approved_by_user_id),
               updated_at = datetime('now')`,
            [
              orgId,
              examinationId,
              subjectId,
              item.studentUserId,
              item.obtained,
              item.theoryMarks,
              item.practicalMarks,
              sourceType,
              item.remarks,
              action,
              req.user!.id,
              reviewedBy,
              approvedBy,
            ],
            tx
          );

          if (!prev || Number(prev.obtained_marks) !== item.obtained) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: prev ? 'UPDATE' : 'CREATE',
              module: 'Examination',
              entityType: 'Marks',
              entityId: `exam:${examinationId}-stu:${item.studentUserId}-sub:${subjectId}`,
              entityLabel: exam.name,
              fieldName: 'obtained_marks',
              previousValue: prev ? prev.obtained_marks : null,
              newValue: item.obtained,
              reason: action === 'approved' ? 'Admin marks approval' : action === 'submitted' ? 'Teacher marks submission' : 'Draft marks saved',
              correlationId: corrId,
            }, tx);
          }
        }

        if (action === 'submitted' && exam.approval_status === 'draft') {
          await execSql("UPDATE examinations SET approval_status = 'submitted' WHERE id = ? AND organization_id = ?", [examinationId, orgId], tx);
        }

        const resultStage: 'draft' | 'approved' | 'published' =
          action === 'approved' ? 'approved' : exam.approval_status === 'approved' ? 'approved' : 'draft';
        await recalculateExamResults(orgId, examinationId, resultStage, tx);
      });

      res.json({
        message:
          action === 'approved'
            ? 'Marks saved and approved for result generation.'
            : action === 'submitted'
              ? 'Marks submitted for Academic Admin review.'
              : 'Marks saved as draft.',
      });
    } catch (err) {
      console.error('Save marks failed:', err);
      res.status(500).json({ error: 'Failed to save marks.' });
    }
  });

  // =========================================================================
  // STUDENT-BASED MARK ENTRY (ALL SUBJECTS FOR AN INDIVIDUAL STUDENT)
  // =========================================================================

  app.get('/api/org/examinations/:id/students', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const sectionIdFilter = req.query.sectionId ? Number(req.query.sectionId) : null;

      if (!examinationId) {
        res.status(400).json({ error: 'Examination ID is required.' });
        return;
      }

      const exam = await queryOne<{
        id: number;
        class_id: number;
        section_id: number | null;
        session_id: number;
      }>(
        'SELECT id, class_id, section_id, session_id FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      if (!isAcademicAdmin && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(exam.class_id));
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: You are not assigned to this class.' });
          return;
        }
      }

      const effectiveSectionId = sectionIdFilter || (exam.section_id ? Number(exam.section_id) : null);

      const students = await queryAll(
        `SELECT
           roster.student_user_id,
           u.full_name,
           sp.student_code,
           COALESCE(u.login_user_id, '') as login_user_id,
           roster.roll_number,
           roster.section_id,
           sec.name as section_name
         FROM (
           SELECT se.student_user_id as student_user_id, se.section_id as section_id, se.roll_number as roll_number
           FROM student_enrollments se
           JOIN users u2 ON u2.id = se.student_user_id
           WHERE se.organization_id = ? AND se.session_id = ? AND se.class_id = ?
             AND COALESCE(u2.is_deleted, 0) = 0
             AND (? IS NULL OR se.section_id = ?)
           UNION
           SELECT sp2.user_id as student_user_id, sp2.section_id as section_id, sp2.roll_number as roll_number
           FROM student_profiles sp2
           JOIN users u2 ON u2.id = sp2.user_id
           WHERE sp2.organization_id = ? AND sp2.class_id = ? AND u2.status = 'active' AND COALESCE(u2.is_deleted, 0) = 0
             AND (? IS NULL OR sp2.section_id = ?)
             AND NOT EXISTS (
               SELECT 1 FROM student_enrollments se2
               WHERE se2.organization_id = sp2.organization_id AND se2.student_user_id = sp2.user_id AND se2.session_id = ?
             )
         ) roster
         JOIN users u ON u.id = roster.student_user_id
         JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN sections sec ON sec.id = roster.section_id
         ORDER BY CAST(NULLIF(roster.roll_number, '') AS INTEGER) ASC, u.full_name ASC`,
        [
          orgId,
          exam.session_id,
          exam.class_id,
          effectiveSectionId,
          effectiveSectionId,
          orgId,
          exam.class_id,
          effectiveSectionId,
          effectiveSectionId,
          exam.session_id,
        ]
      );

      res.json({ students });
    } catch (err) {
      console.error('Load exam students failed:', err);
      res.status(500).json({ error: 'Failed to load enrolled students.' });
    }
  });

  app.get('/api/org/marks-by-student', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.query.examinationId);
      const studentUserId = Number(req.query.studentUserId);

      if (!examinationId || !studentUserId) {
        res.status(400).json({ error: 'Examination and student are required.' });
        return;
      }

      const exam = await queryOne<{
        id: number;
        class_id: number;
        section_id: number | null;
        session_id: number;
        approval_status: string;
        delivery_mode: string;
        name: string;
      }>(
        'SELECT id, class_id, section_id, session_id, approval_status, delivery_mode, name FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');
      if (isTeacherOnly) {
        const assignedAny = await queryOne(
          `SELECT id FROM class_subjects
           WHERE organization_id = ? AND class_id = ? AND teacher_id = ?
             AND (session_id IS NULL OR session_id = ?)`,
          [orgId, exam.class_id, req.user!.id, exam.session_id]
        );
        if (!assignedAny) {
          res.status(403).json({ error: 'Forbidden: You have no subjects assigned in this class.' });
          return;
        }
      }

      const student = await queryOne<Record<string, unknown>>(
        `SELECT u.id as student_user_id, u.full_name, sp.student_code, COALESCE(u.login_user_id, '') as login_user_id,
                COALESCE(NULLIF(se.roll_number, ''), sp.roll_number) as roll_number,
                sec.name as section_name
         FROM users u
         JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN student_enrollments se ON se.student_user_id = u.id AND se.session_id = ? AND se.organization_id = ?
         LEFT JOIN sections sec ON sec.id = COALESCE(se.section_id, sp.section_id)
         WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
           AND (se.class_id = ? OR (se.id IS NULL AND sp.class_id = ?))`,
        [exam.session_id, orgId, studentUserId, orgId, exam.class_id, exam.class_id]
      );
      if (!student) {
        res.status(404).json({ error: 'Student is not enrolled in this examination class.' });
        return;
      }

      let teacherSubjectClause = '';
      const params: Array<string | number> = [
        studentUserId,
        orgId,
        studentUserId,
        orgId,
        studentUserId,
        studentUserId,
        orgId,
        examinationId,
      ];
      if (isTeacherOnly) {
        teacherSubjectClause = ` AND EXISTS (
          SELECT 1 FROM class_subjects cs
          WHERE cs.organization_id = es.organization_id
            AND cs.class_id = ?
            AND cs.subject_id = es.subject_id
            AND cs.teacher_id = ?
            AND (cs.session_id IS NULL OR cs.session_id = ?)
        )`;
        params.push(exam.class_id, req.user!.id, exam.session_id);
      }

      const subjects = await queryAll(
        `SELECT
           es.subject_id,
           sub.name as subject_name,
           sub.code as subject_code,
           COALESCE(sub.subject_type, 'compulsory') as subject_type,
           CASE
             WHEN EXISTS (
               SELECT 1 FROM student_subjects ss
               WHERE ss.organization_id = es.organization_id
                 AND ss.student_user_id = ?
                 AND ss.session_id = ex.session_id
                 AND ss.class_id = ex.class_id
                 AND COALESCE(ss.is_optional, 0) = 1
                 AND ss.status != 'dropped'
             ) THEN COALESCE((
               SELECT MAX(COALESCE(ss2.is_optional, 0))
               FROM student_subjects ss2
               WHERE ss2.organization_id = es.organization_id
                 AND ss2.student_user_id = ?
                 AND ss2.session_id = ex.session_id
                 AND ss2.class_id = ex.class_id
                 AND ss2.subject_id = es.subject_id
                 AND ss2.status != 'dropped'
             ), 0)
             WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1
             ELSE 0
           END as is_optional,
           es.full_marks,
           es.pass_marks,
           es.theory_full_marks,
           es.practical_full_marks,
           es.has_practical,
           es.exam_date,
           m.id as mark_id,
           m.obtained_marks,
           m.theory_marks,
           m.practical_marks,
           COALESCE(m.source_type, 'manual') as source_type,
           COALESCE(m.remarks, '') as remarks,
           m.status as mark_status,
           m.updated_at,
           oa.status as online_attempt_status,
           oa.total_score as online_score
         FROM examination_subjects es
         JOIN examinations ex ON ex.id = es.examination_id
         JOIN subjects sub ON sub.id = es.subject_id
         LEFT JOIN marks m ON m.examination_id = es.examination_id AND m.subject_id = es.subject_id
           AND m.student_user_id = ? AND m.organization_id = ?
         LEFT JOIN online_exam_attempts oa ON oa.examination_id = es.examination_id AND oa.subject_id = es.subject_id
           AND oa.student_user_id = ? AND oa.organization_id = ?
         WHERE es.organization_id = ? AND es.examination_id = ?${teacherSubjectClause}
         ORDER BY is_optional ASC, sub.name ASC`,
        params
      );

      res.json({ exam, student, subjects });
    } catch (err) {
      console.error('Load student marks failed:', err);
      res.status(500).json({ error: 'Failed to load student marks entry sheet.' });
    }
  });

  app.post('/api/org/marks/student-bulk', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.body?.examinationId);
      const studentUserId = Number(req.body?.studentUserId);
      const requestedAction = sanitizeText(req.body?.action, 20).toLowerCase();
      const action: 'draft' | 'submitted' | 'reviewed' | 'approved' =
        ['submitted', 'reviewed', 'approved'].includes(requestedAction)
          ? (requestedAction as 'submitted' | 'reviewed' | 'approved')
          : 'draft';
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];

      if (!examinationId || !studentUserId) {
        res.status(400).json({ error: 'Examination and student are required.' });
        return;
      }
      if (entries.length === 0) {
        res.status(400).json({ error: 'No subject marks provided to save.' });
        return;
      }

      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');

      if ((action === 'reviewed' || action === 'approved') && !isAcademicAdmin) {
        res.status(403).json({ error: 'Only Academic Admins or Institution Admins can approve marks.' });
        return;
      }

      const exam = await queryOne<{ id: number; class_id: number; session_id: number; approval_status: string; name: string }>(
        'SELECT id, class_id, session_id, approval_status, name FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      if (exam.approval_status === 'published') {
        res.status(409).json({
          error: 'Results are already published. Authorized personnel must use the Post-Publication Revision workflow.',
        });
        return;
      }
      if (exam.approval_status === 'approved' && isTeacherOnly) {
        res.status(409).json({
          error: 'Examination marks are already approved by Admin. Contact your administrator to revise.',
        });
        return;
      }

      const student = await queryOne<{ id: number; full_name: string }>(
        `SELECT u.id, u.full_name
         FROM users u
         JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN student_enrollments se ON se.student_user_id = u.id AND se.session_id = ? AND se.organization_id = ?
         WHERE u.id = ? AND u.organization_id = ? AND COALESCE(u.is_deleted, 0) = 0
           AND (se.class_id = ? OR (se.id IS NULL AND sp.class_id = ?))`,
        [exam.session_id, orgId, studentUserId, orgId, exam.class_id, exam.class_id]
      );
      if (!student) {
        res.status(404).json({ error: 'Student is not enrolled in this examination class.' });
        return;
      }

      const examSubjects = await queryAll<{
        subject_id: number;
        subject_name: string;
        full_marks: number;
        theory_full_marks: number | null;
        practical_full_marks: number;
        has_practical: number;
      }>(
        `SELECT es.subject_id, sub.name as subject_name, es.full_marks, es.theory_full_marks, es.practical_full_marks, es.has_practical
         FROM examination_subjects es
         JOIN subjects sub ON sub.id = es.subject_id
         WHERE es.examination_id = ? AND es.organization_id = ?`,
        [examinationId, orgId]
      );
      const subMap = new Map(examSubjects.map((s) => [Number(s.subject_id), s]));

      const normalized: Array<{
        subjectId: number;
        obtained: number;
        theoryMarks: number;
        practicalMarks: number;
        remarks: string;
      }> = [];

      for (const item of entries) {
        const subjectId = Number(item.subjectId);
        const cfg = subMap.get(subjectId);
        if (!cfg) {
          res.status(400).json({ error: `Subject ID ${subjectId} is not configured for this examination.` });
          return;
        }
        if (isTeacherOnly) {
          const assigned = await isTeacherAssignedToSubject(
            orgId,
            req.user!.id,
            Number(exam.class_id),
            subjectId,
            Number(exam.session_id)
          );
          if (!assigned) {
            res.status(403).json({ error: `Forbidden: You are not assigned to teach ${cfg.subject_name}.` });
            return;
          }
        }

        const fullMarks = Number(cfg.full_marks);
        const hasPractical = Number(cfg.has_practical ?? 0) === 1;
        const theoryMax = cfg.theory_full_marks !== null && cfg.theory_full_marks !== undefined
          ? Number(cfg.theory_full_marks)
          : fullMarks;
        const practicalMax = Number(cfg.practical_full_marks ?? 0);
        const remarks = sanitizeText(item.remarks, 200);

        if (hasPractical && (item.theoryMarks !== undefined || item.practicalMarks !== undefined)) {
          const theory = Number(item.theoryMarks ?? 0);
          const practical = Number(item.practicalMarks ?? 0);
          if (!Number.isFinite(theory) || theory < 0 || theory > theoryMax) {
            res.status(400).json({ error: `Invalid theory marks for ${cfg.subject_name}. Must be between 0 and ${theoryMax}.` });
            return;
          }
          if (!Number.isFinite(practical) || practical < 0 || practical > practicalMax) {
            res.status(400).json({ error: `Invalid practical marks for ${cfg.subject_name}. Must be between 0 and ${practicalMax}.` });
            return;
          }
          const obtained = Number((theory + practical).toFixed(2));
          if (obtained > fullMarks) {
            res.status(400).json({ error: `Combined marks for ${cfg.subject_name} cannot exceed ${fullMarks}.` });
            return;
          }
          normalized.push({ subjectId, obtained, theoryMarks: theory, practicalMarks: practical, remarks });
        } else {
          const val = Number(item.obtainedMarks);
          if (!Number.isFinite(val) || val < 0 || val > fullMarks) {
            res.status(400).json({ error: `Invalid marks for ${cfg.subject_name} (${item.obtainedMarks}). Must be between 0 and ${fullMarks}.` });
            return;
          }
          normalized.push({ subjectId, obtained: val, theoryMarks: val, practicalMarks: 0, remarks });
        }
      }

      const corrId = globalThis.crypto.randomUUID().slice(0, 12);

      await withTransaction(async (tx) => {
        for (const item of normalized) {
          const prev = await queryOne<{ obtained_marks: number; source_type: string }>(
            'SELECT obtained_marks, source_type FROM marks WHERE examination_id = ? AND subject_id = ? AND student_user_id = ?',
            [examinationId, item.subjectId, studentUserId],
            tx
          );

          const sourceType = prev?.source_type === 'online' ? 'online' : 'manual';
          const reviewedBy = action === 'reviewed' || action === 'approved' ? req.user!.id : null;
          const approvedBy = action === 'approved' ? req.user!.id : null;

          await execSql(
            `INSERT INTO marks (
               organization_id, examination_id, subject_id, student_user_id,
               obtained_marks, theory_marks, practical_marks, source_type, remarks,
               status, entered_by_user_id, reviewed_by_user_id, approved_by_user_id, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(examination_id, subject_id, student_user_id) DO UPDATE SET
               obtained_marks = excluded.obtained_marks,
               theory_marks = excluded.theory_marks,
               practical_marks = excluded.practical_marks,
               source_type = CASE WHEN marks.source_type = 'online' AND marks.obtained_marks = excluded.obtained_marks THEN 'online' ELSE 'manual' END,
               remarks = excluded.remarks,
               status = excluded.status,
               entered_by_user_id = excluded.entered_by_user_id,
               reviewed_by_user_id = COALESCE(excluded.reviewed_by_user_id, marks.reviewed_by_user_id),
               approved_by_user_id = COALESCE(excluded.approved_by_user_id, marks.approved_by_user_id),
               updated_at = datetime('now')`,
            [
              orgId,
              examinationId,
              item.subjectId,
              studentUserId,
              item.obtained,
              item.theoryMarks,
              item.practicalMarks,
              sourceType,
              item.remarks,
              action,
              req.user!.id,
              reviewedBy,
              approvedBy,
            ],
            tx
          );

          if (!prev || Number(prev.obtained_marks) !== item.obtained) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: prev ? 'UPDATE' : 'CREATE',
              module: 'Examination',
              entityType: 'Marks',
              entityId: `exam:${examinationId}-stu:${studentUserId}-sub:${item.subjectId}`,
              entityLabel: `${exam.name} · ${student.full_name}`,
              fieldName: 'obtained_marks',
              previousValue: prev ? prev.obtained_marks : null,
              newValue: item.obtained,
              reason: action === 'approved' ? 'Admin student-based marks approval' : action === 'submitted' ? 'Student-based marks submission' : 'Student-based draft marks saved',
              correlationId: corrId,
            }, tx);
          }
        }

        if (action === 'submitted' && exam.approval_status === 'draft') {
          await execSql("UPDATE examinations SET approval_status = 'submitted' WHERE id = ? AND organization_id = ?", [examinationId, orgId], tx);
        }

        const resultStage: 'draft' | 'approved' | 'published' =
          action === 'approved' ? 'approved' : exam.approval_status === 'approved' ? 'approved' : 'draft';
        await recalculateExamResults(orgId, examinationId, resultStage, tx);
      });

      res.json({
        savedCount: normalized.length,
        message:
          action === 'approved'
            ? `Saved and approved ${normalized.length} subject mark(s) for ${student.full_name}.`
            : action === 'submitted'
              ? `Submitted ${normalized.length} subject mark(s) for ${student.full_name} for review.`
              : `Saved ${normalized.length} subject mark(s) as draft for ${student.full_name}.`,
      });
    } catch (err) {
      console.error('Save student bulk marks failed:', err);
      res.status(500).json({ error: 'Failed to save student marks.' });
    }
  });

  app.post('/api/org/examinations/:id/workflow', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const targetStage = sanitizeText(req.body?.stage, 30);

      if (!['draft', 'reviewed', 'approved', 'published'].includes(targetStage)) {
        res.status(400).json({ error: 'Invalid workflow stage.' });
        return;
      }

      const exam = await queryOne<{
        id: number;
        name: string;
        category: string;
        approval_status: string;
        class_id: number;
        session_id: number;
      }>(
        'SELECT id, name, category, approval_status, class_id, session_id FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const resultTargetStatus: 'draft' | 'approved' | 'published' =
        targetStage === 'published' ? 'published' : targetStage === 'approved' ? 'approved' : 'draft';

      await withTransaction(async (tx) => {
        await execSql(
          `UPDATE examinations
           SET approval_status = ?,
               published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, datetime('now')) ELSE NULL END
           WHERE id = ? AND organization_id = ?`,
          [targetStage, targetStage, examinationId, orgId],
          tx
        );
        await execSql('UPDATE marks SET status = ? WHERE examination_id = ? AND organization_id = ?', [targetStage, examinationId, orgId], tx);
        await recalculateExamResults(orgId, examinationId, resultTargetStatus, tx);

        if (targetStage === 'published') {
          const examCategory = String(exam.category || '').toLowerCase();
          const isAnnualOrFinal = examCategory.includes('annual') || examCategory.includes('final');

          if (isAnnualOrFinal) {
            const generatedRows = await queryAll<{ student_user_id: number; generated_roll_number: string }>(
              `SELECT student_user_id, generated_roll_number
               FROM results
               WHERE examination_id = ? AND organization_id = ? AND pass_fail = 'Pass' AND COALESCE(generated_roll_number, '') != ''`,
              [examinationId, orgId],
              tx
            );
            for (const gr of generatedRows) {
              const nextRoll = String(gr.generated_roll_number).trim();
              if (!nextRoll) continue;
              await execSql(
                `UPDATE student_enrollments
                 SET roll_number = ?
                 WHERE organization_id = ? AND student_user_id = ? AND session_id = ? AND class_id = ?`,
                [nextRoll, orgId, Number(gr.student_user_id), Number(exam.session_id), Number(exam.class_id)],
                tx
              );
              await execSql(
                `UPDATE student_profiles
                 SET roll_number = ?
                 WHERE organization_id = ? AND user_id = ? AND class_id = ? AND (session_id IS NULL OR session_id = ?)`,
                [nextRoll, orgId, Number(gr.student_user_id), Number(exam.class_id), Number(exam.session_id)],
                tx
              );
            }
          }
        }

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: targetStage === 'published' ? 'PUBLISH' : 'APPROVE',
          module: 'Result',
          entityType: 'Examination',
          entityId: examinationId,
          entityLabel: exam.name,
          fieldName: 'approval_status',
          previousValue: exam.approval_status,
          newValue: targetStage,
          reason: sanitizeText(req.body?.reason, 160) || `Transitioned to ${targetStage}`,
        }, tx);
      });

      res.json({
        message:
          targetStage === 'published'
            ? 'Examination results published and roll numbers generated by merit rank.'
            : `Examination results transitioned to ${targetStage}.`,
        published: targetStage === 'published',
      });
    } catch (err) {
      console.error('Exam workflow failed:', err);
      res.status(500).json({ error: 'Failed to update examination workflow.' });
    }
  });

  app.get('/api/org/examinations/:id/roll-numbers', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const exam = await queryOne<Record<string, unknown>>(
        `SELECT e.*, c.name as class_name, s.name as session_name, sec.name as section_name
         FROM examinations e
         JOIN classes c ON c.id = e.class_id
         JOIN academic_sessions s ON s.id = e.session_id
         LEFT JOIN sections sec ON sec.id = e.section_id
         WHERE e.id = ? AND e.organization_id = ?`,
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      const rows = await queryAll<Record<string, unknown>>(
        `SELECT r.student_user_id, r.merit_rank, r.total_obtained, r.total_full, r.percentage, r.gpa, r.grade, r.pass_fail,
                r.roll_number_snapshot as previous_roll_number,
                r.generated_roll_number,
                u.full_name as student_name,
                sp.student_code,
                sec.name as section_name
         FROM results r
         JOIN users u ON u.id = r.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = r.student_user_id
         LEFT JOIN student_enrollments se ON se.student_user_id = r.student_user_id AND se.session_id = ? AND se.organization_id = r.organization_id
         LEFT JOIN sections sec ON sec.id = COALESCE(r.section_id, se.section_id, sp.section_id)
         WHERE r.organization_id = ? AND r.examination_id = ?
         ORDER BY CASE WHEN r.pass_fail = 'Pass' THEN 0 ELSE 1 END ASC,
                  COALESCE(r.merit_rank, 999999) ASC,
                  r.total_obtained DESC,
                  r.gpa DESC,
                  u.full_name ASC`,
        [Number(exam.session_id), orgId, examinationId]
      );

      let passRankCounter = 0;
      const students = rows.map((row) => {
        const passed = row.pass_fail === 'Pass';
        if (passed) passRankCounter++;
        const existingGenerated = String(row.generated_roll_number || '').trim();
        const computedRank = row.merit_rank !== null && row.merit_rank !== undefined ? Number(row.merit_rank) : (passed ? passRankCounter : null);
        const effectiveGenerated = existingGenerated || (passed ? String(passRankCounter) : '');
        return {
          student_user_id: Number(row.student_user_id),
          student_name: String(row.student_name || ''),
          student_code: String(row.student_code || ''),
          section_name: row.section_name ? String(row.section_name) : null,
          previous_roll_number: String(row.previous_roll_number || ''),
          generated_roll_number: effectiveGenerated,
          merit_rank: computedRank,
          total_obtained: Number(row.total_obtained || 0),
          total_full: Number(row.total_full || 0),
          percentage: Number(row.percentage || 0),
          gpa: Number(row.gpa || 0),
          grade: String(row.grade || 'F'),
          pass_fail: String(row.pass_fail || 'Fail'),
        };
      });

      res.json({ exam, students });
    } catch (err) {
      console.error('Load exam roll numbers failed:', err);
      res.status(500).json({ error: 'Failed to load generated roll numbers.' });
    }
  });

  app.put('/api/org/examinations/:id/roll-numbers', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.params.id);
      const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      const applyToStudentProfiles = req.body?.applyToStudentProfiles !== false;

      const exam = await queryOne<{
        id: number;
        name: string;
        class_id: number;
        session_id: number;
        approval_status: string;
      }>(
        'SELECT id, name, class_id, session_id, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }
      if (exam.approval_status !== 'published') {
        res.status(400).json({ error: 'Publish the examination results before saving generated roll numbers.' });
        return;
      }

      const normalized: Array<{ studentUserId: number; rollNumber: string }> = [];
      const seen = new Set<number>();
      for (const item of entries) {
        const sid = Number(item?.studentUserId);
        if (!Number.isInteger(sid) || sid <= 0 || seen.has(sid)) continue;
        seen.add(sid);
        normalized.push({
          studentUserId: sid,
          rollNumber: sanitizeText(item?.rollNumber !== undefined ? String(item.rollNumber) : '', 20),
        });
      }

      if (normalized.length === 0) {
        res.status(400).json({ error: 'No student roll number entries provided.' });
        return;
      }

      await withTransaction(async (tx) => {
        for (const entry of normalized) {
          const prevRes = await queryOne<{ generated_roll_number: string }>(
            'SELECT generated_roll_number FROM results WHERE examination_id = ? AND student_user_id = ? AND organization_id = ?',
            [examinationId, entry.studentUserId, orgId],
            tx
          );
          if (!prevRes) continue;

          await execSql(
            `UPDATE results
             SET generated_roll_number = ?
             WHERE examination_id = ? AND student_user_id = ? AND organization_id = ?`,
            [entry.rollNumber, examinationId, entry.studentUserId, orgId],
            tx
          );

          if (applyToStudentProfiles && entry.rollNumber) {
            await execSql(
              `UPDATE student_enrollments
               SET roll_number = ?
               WHERE organization_id = ? AND student_user_id = ? AND session_id = ? AND class_id = ?`,
              [entry.rollNumber, orgId, entry.studentUserId, Number(exam.session_id), Number(exam.class_id)],
              tx
            );
            await execSql(
              `UPDATE student_profiles
               SET roll_number = ?
               WHERE organization_id = ? AND user_id = ? AND class_id = ? AND (session_id IS NULL OR session_id = ?)`,
              [entry.rollNumber, orgId, entry.studentUserId, Number(exam.class_id), Number(exam.session_id)],
              tx
            );
          }

          if (String(prevRes.generated_roll_number || '') !== entry.rollNumber) {
            await logAuditEvent({
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Result',
              entityType: 'StudentRoll',
              entityId: `exam:${examinationId}-stu:${entry.studentUserId}`,
              entityLabel: exam.name,
              fieldName: 'generated_roll_number',
              previousValue: String(prevRes.generated_roll_number || ''),
              newValue: entry.rollNumber,
              reason: 'Updated merit-ranked roll number after result publication',
            }, tx);
          }
        }
      });

      res.json({
        message: applyToStudentProfiles
          ? 'Roll numbers saved and applied to student profiles.'
          : 'Generated roll numbers saved for this examination.',
      });
    } catch (err) {
      console.error('Save exam roll numbers failed:', err);
      res.status(500).json({ error: 'Failed to save roll numbers.' });
    }
  });

  app.post('/api/org/results/revise', requireAuth, requireRole(ACADEMIC_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.body?.examinationId);
      const studentUserId = Number(req.body?.studentUserId);
      const subjectId = Number(req.body?.subjectId);
      const newMarks = Number(req.body?.newMarks);
      const reason = sanitizeText(req.body?.reason, 240);

      if (!examinationId || !studentUserId || !subjectId || !reason || reason.length < 4) {
        res.status(400).json({ error: 'Examination, student, subject, and a valid audit reason are required.' });
        return;
      }

      const exam = await queryOne<{ id: number; name: string; approval_status: string }>(
        'SELECT id, name, approval_status FROM examinations WHERE id = ? AND organization_id = ?',
        [examinationId, orgId]
      );
      const examSub = await queryOne<{ full_marks: number }>(
        'SELECT full_marks FROM examination_subjects WHERE examination_id = ? AND subject_id = ? AND organization_id = ?',
        [examinationId, subjectId, orgId]
      );
      if (!exam || !examSub) {
        res.status(404).json({ error: 'Examination or subject not found.' });
        return;
      }
      if (!Number.isFinite(newMarks) || newMarks < 0 || newMarks > Number(examSub.full_marks)) {
        res.status(400).json({ error: `Marks must be between 0 and ${examSub.full_marks}.` });
        return;
      }

      const prevMark = await queryOne<{ obtained_marks: number }>(
        'SELECT obtained_marks FROM marks WHERE examination_id = ? AND subject_id = ? AND student_user_id = ? AND organization_id = ?',
        [examinationId, subjectId, studentUserId, orgId]
      );
      const previousMarks = Number(prevMark?.obtained_marks ?? 0);

      await withTransaction(async (tx) => {
        await execSql(
          `INSERT INTO marks (organization_id, examination_id, subject_id, student_user_id, obtained_marks, status, entered_by_user_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(examination_id, subject_id, student_user_id) DO UPDATE SET
             obtained_marks = excluded.obtained_marks,
             updated_at = datetime('now')`,
          [orgId, examinationId, subjectId, studentUserId, newMarks, exam.approval_status, req.user!.id],
          tx
        );

        await execSql(
          `INSERT INTO result_revisions (organization_id, examination_id, student_user_id, subject_id, previous_marks, new_marks, reason, revised_by_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [orgId, examinationId, studentUserId, subjectId, previousMarks, newMarks, reason, req.user!.id],
          tx
        );

        const targetResultStatus: 'draft' | 'approved' | 'published' =
          exam.approval_status === 'published' ? 'published' : exam.approval_status === 'approved' ? 'approved' : 'draft';
        await recalculateExamResults(orgId, examinationId, targetResultStatus, tx);

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Result',
          entityType: 'ResultRevision',
          entityId: `exam:${examinationId}-stu:${studentUserId}-sub:${subjectId}`,
          entityLabel: exam.name,
          fieldName: 'obtained_marks',
          previousValue: previousMarks,
          newValue: newMarks,
          reason,
        }, tx);
      });

      res.json({ message: 'Result revised, merit ranks recalculated, and revision logged.' });
    } catch (err) {
      console.error('Revise result failed:', err);
      res.status(500).json({ error: 'Failed to revise result.' });
    }
  });

  app.get('/api/org/results', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.status(403).json({ error: 'No institution assigned.' });
        return;
      }

      const examinationId = req.query.examinationId ? Number(req.query.examinationId) : null;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;
      const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      const isStaffViewer = STAFF_ROLES.some((r) => hasRole(req.user, r));
      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');
      const isGuardianOnly = !isStaffViewer && hasRole(req.user, 'guardian');
      const isStudentOnly = !isStaffViewer && !isGuardianOnly && hasRole(req.user, 'student');

      let whereClause = 'WHERE r.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (examinationId) {
        whereClause += ' AND r.examination_id = ?';
        params.push(examinationId);
      }
      if (sessionId) {
        whereClause += ' AND e.session_id = ?';
        params.push(sessionId);
      }
      if (classId) {
        whereClause += ' AND e.class_id = ?';
        params.push(classId);
      }
      if (sectionId) {
        whereClause += ' AND COALESCE(r.section_id, se.section_id, sp.section_id) = ?';
        params.push(sectionId);
      }

      if (isStudentOnly) {
        whereClause += " AND r.student_user_id = ? AND r.status = 'published' AND e.approval_status = 'published'";
        params.push(req.user!.id);
      } else if (isGuardianOnly) {
        whereClause += ` AND r.status = 'published' AND e.approval_status = 'published' AND r.student_user_id IN (
          SELECT student_user_id FROM guardian_links WHERE guardian_user_id = ? AND organization_id = ? AND can_view_results = 1
        )`;
        params.push(req.user!.id, orgId);
      } else if (isTeacherOnly) {
        whereClause += ` AND (
          EXISTS (SELECT 1 FROM classes c2 WHERE c2.id = e.class_id AND c2.teacher_id = ? AND c2.organization_id = r.organization_id)
          OR EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = e.class_id AND cs.teacher_id = ? AND cs.organization_id = r.organization_id)
        )`;
        params.push(req.user!.id, req.user!.id);
      }

      const [settings, organization, results] = await Promise.all([
        getInstitutionSettings(orgId),
        queryOne('SELECT id, name, code, email, phone, address, logo_url FROM organizations WHERE id = ?', [orgId]),
        queryAll<Record<string, unknown>>(
          `SELECT
             r.*,
             e.name as examination_name,
             e.category as examination_category,
             e.delivery_mode,
             e.weightage as examination_weightage,
             e.class_id,
             e.session_id,
             COALESCE(r.published_at, e.published_at) as published_at,
             c.name as class_name,
             s.name as session_name,
             sec.name as section_name,
             u.full_name as student_name,
             sp.student_code,
             sp.admission_number,
             r.roll_number_snapshot as previous_roll_number,
             COALESCE(NULLIF(r.generated_roll_number, ''), NULLIF(r.roll_number_snapshot, ''), NULLIF(se.roll_number, ''), sp.roll_number) as roll_number
           FROM results r
           JOIN examinations e ON e.id = r.examination_id
           JOIN classes c ON c.id = e.class_id
           JOIN academic_sessions s ON s.id = e.session_id
           JOIN users u ON u.id = r.student_user_id
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           LEFT JOIN student_enrollments se ON se.student_user_id = u.id AND se.session_id = e.session_id AND se.organization_id = r.organization_id
           LEFT JOIN sections sec ON sec.id = COALESCE(r.section_id, se.section_id, sp.section_id)
           ${whereClause}
           ORDER BY e.id DESC, COALESCE(r.merit_rank, 999999) ASC, r.total_obtained DESC`,
          params
        ),
      ]);

      const examIds = [...new Set(results.map((r) => Number(r.examination_id)))];
      const studentIds = [...new Set(results.map((r) => Number(r.student_user_id)))];
      let subjectMarks: Record<string, Array<Record<string, unknown>>> = {};

      if (examIds.length > 0 && studentIds.length > 0) {
        const ePl = examIds.map(() => '?').join(',');
        const sPl = studentIds.map(() => '?').join(',');
        const onlyPublishedMarks = isStudentOnly || isGuardianOnly ? " AND m.status = 'published'" : '';
        const rows = await queryAll<Record<string, unknown>>(
          `SELECT
             m.examination_id, m.student_user_id, m.subject_id, m.obtained_marks,
             m.theory_marks, m.practical_marks, COALESCE(m.source_type, 'manual') as source_type,
             sub.name as subject_name, sub.code as subject_code,
             COALESCE(sub.subject_type, 'compulsory') as subject_type,
             es.full_marks, es.pass_marks, es.theory_full_marks, es.practical_full_marks, es.has_practical,
             CASE
               WHEN EXISTS (
                 SELECT 1 FROM student_subjects ss
                 WHERE ss.organization_id = m.organization_id
                   AND ss.student_user_id = m.student_user_id
                   AND ss.session_id = e.session_id
                   AND ss.class_id = e.class_id
                   AND COALESCE(ss.is_optional, 0) = 1
                   AND ss.status != 'dropped'
               ) THEN COALESCE((
                 SELECT MAX(COALESCE(ss2.is_optional, 0))
                 FROM student_subjects ss2
                 WHERE ss2.organization_id = m.organization_id
                   AND ss2.student_user_id = m.student_user_id
                   AND ss2.session_id = e.session_id
                   AND ss2.class_id = e.class_id
                   AND ss2.subject_id = m.subject_id
                   AND ss2.status != 'dropped'
               ), 0)
               WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1
               ELSE 0
             END as is_optional
           FROM marks m
           JOIN examinations e ON e.id = m.examination_id
           JOIN subjects sub ON sub.id = m.subject_id
           LEFT JOIN examination_subjects es ON es.examination_id = m.examination_id AND es.subject_id = m.subject_id
           WHERE m.organization_id = ? AND m.examination_id IN (${ePl}) AND m.student_user_id IN (${sPl})${onlyPublishedMarks}
           ORDER BY is_optional ASC, sub.name ASC`,
          [orgId, ...examIds, ...studentIds]
        );
        subjectMarks = {};
        for (const row of rows) {
          const full = Number(row.full_marks || 100);
          const pass = Number(row.pass_marks || 33);
          const obtained = Number(row.obtained_marks || 0);
          const pct = full > 0 ? (obtained / full) * 100 : 0;
          const passedSub = obtained >= pass;
          const ev = passedSub ? evaluateGrade(pct, settings.gradingScale) : { grade: 'F', gpa: 0.0 };
          const enriched = {
            ...row,
            is_optional: Number(row.is_optional || 0) === 1,
            subject_grade: ev.grade,
            subject_gpa: ev.gpa,
            subject_pass_fail: passedSub ? 'Pass' : 'Fail',
          };
          const key = `${row.examination_id}:${row.student_user_id}`;
          if (!subjectMarks[key]) subjectMarks[key] = [];
          subjectMarks[key].push(enriched);
        }
      }

      const revisions = isAcademicAdmin
        ? await queryAll(
            `SELECT rr.*, u.full_name as student_name, sub.name as subject_name, rev.full_name as revised_by_name, e.name as examination_name
             FROM result_revisions rr
             JOIN users u ON u.id = rr.student_user_id
             JOIN subjects sub ON sub.id = rr.subject_id
             JOIN users rev ON rev.id = rr.revised_by_user_id
             JOIN examinations e ON e.id = rr.examination_id
             WHERE rr.organization_id = ?
             ORDER BY rr.id DESC LIMIT 40`,
            [orgId]
          )
        : [];

      res.json({
        organization,
        enableMeritRank: settings.enableMeritRank,
        results: results.map((r) => ({
          ...r,
          subject_marks: subjectMarks[`${r.examination_id}:${r.student_user_id}`] || [],
        })),
        revisions,
      });
    } catch (err) {
      console.error('List results failed:', err);
      res.status(500).json({ error: 'Failed to load results.' });
    }
  });

  // =========================================================================
  // CLASS & SECTION TABULATION SHEET (CONSOLIDATED MATRIX)
  // =========================================================================

  app.get('/api/org/tabulation', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const examinationId = Number(req.query.examinationId);
      const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

      if (!examinationId) {
        res.status(400).json({ error: 'Examination is required.' });
        return;
      }

      const exam = await queryOne<Record<string, unknown>>(
        `SELECT e.*, c.name as class_name, c.code as class_code, s.name as session_name, sec.name as section_name
         FROM examinations e
         JOIN classes c ON c.id = e.class_id
         JOIN academic_sessions s ON s.id = e.session_id
         LEFT JOIN sections sec ON sec.id = e.section_id
         WHERE e.id = ? AND e.organization_id = ?`,
        [examinationId, orgId]
      );
      if (!exam) {
        res.status(404).json({ error: 'Examination not found.' });
        return;
      }

      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(exam.class_id));
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: You are not assigned to this class.' });
          return;
        }
      }

      const effectiveSectionId = sectionId || (exam.section_id ? Number(exam.section_id) : null);

      const [organization, settings, subjects, students] = await Promise.all([
        queryOne('SELECT id, name, code, email, phone, address, logo_url FROM organizations WHERE id = ?', [orgId]),
        getInstitutionSettings(orgId),
        queryAll<Record<string, unknown>>(
          `SELECT es.subject_id, es.full_marks, es.pass_marks, es.theory_full_marks, es.practical_full_marks, es.has_practical,
                  COALESCE(sub.subject_type, 'compulsory') as subject_type,
                  CASE WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1 ELSE 0 END as is_optional,
                  sub.name as subject_name, sub.code as subject_code
           FROM examination_subjects es
           JOIN subjects sub ON sub.id = es.subject_id
           WHERE es.organization_id = ? AND es.examination_id = ?
           ORDER BY is_optional ASC, sub.name ASC`,
          [orgId, examinationId]
        ),
        queryAll<Record<string, unknown>>(
          `SELECT r.*, u.full_name as student_name, sp.student_code, sp.admission_number,
                  r.roll_number_snapshot as previous_roll_number,
                  COALESCE(NULLIF(r.generated_roll_number, ''), NULLIF(r.roll_number_snapshot, ''), NULLIF(se.roll_number, ''), sp.roll_number) as roll_number,
                  sec.name as section_name
           FROM results r
           JOIN users u ON u.id = r.student_user_id
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           LEFT JOIN student_enrollments se ON se.student_user_id = u.id AND se.session_id = ? AND se.organization_id = r.organization_id
           LEFT JOIN sections sec ON sec.id = COALESCE(r.section_id, se.section_id, sp.section_id)
           WHERE r.organization_id = ? AND r.examination_id = ?
             AND (? IS NULL OR COALESCE(r.section_id, se.section_id, sp.section_id) = ?)
           ORDER BY COALESCE(r.merit_rank, 999999) ASC, CAST(NULLIF(COALESCE(NULLIF(r.roll_number_snapshot, ''), sp.roll_number), '') AS INTEGER) ASC, u.full_name ASC`,
          [Number(exam.session_id), orgId, examinationId, effectiveSectionId, effectiveSectionId]
        ),
      ]);

      const markRows = await queryAll<Record<string, unknown>>(
        `SELECT m.student_user_id, m.subject_id, m.obtained_marks, m.theory_marks, m.practical_marks, COALESCE(m.source_type, 'manual') as source_type
         FROM marks m
         WHERE m.organization_id = ? AND m.examination_id = ?`,
        [orgId, examinationId]
      );

      const subMeta = new Map(subjects.map((s) => [Number(s.subject_id), s]));
      const markByStudentSubject = new Map<string, Record<string, unknown>>();
      const studentsWithAnyMarks = new Set<number>();

      for (const m of markRows) {
        const sid = Number(m.student_user_id);
        const subId = Number(m.subject_id);
        studentsWithAnyMarks.add(sid);
        const cfg = subMeta.get(subId);
        const full = Number(cfg?.full_marks ?? 100);
        const pass = Number(cfg?.pass_marks ?? 33);
        const obtained = Number(m.obtained_marks ?? 0);
        const pct = full > 0 ? (obtained / full) * 100 : 0;
        const passedSub = obtained >= pass;
        const ev = passedSub ? evaluateGrade(pct, settings.gradingScale) : { grade: 'F', gpa: 0.0 };
        markByStudentSubject.set(`${sid}:${subId}`, {
          obtained_marks: obtained,
          theory_marks: m.theory_marks,
          practical_marks: m.practical_marks,
          source_type: m.source_type,
          grade: ev.grade,
          gpa: ev.gpa,
          pass_fail: passedSub ? 'Pass' : 'Fail',
        });
      }

      const tabulationRows: Array<Record<string, unknown> & { subjectMarks: Record<number, Record<string, unknown>> }> = students.map((st) => {
        const sid = Number(st.student_user_id);
        const subjectCells: Record<number, Record<string, unknown>> = {};
        for (const sub of subjects) {
          const subId = Number(sub.subject_id);
          subjectCells[subId] = markByStudentSubject.get(`${sid}:${subId}`) || {
            obtained_marks: null,
            theory_marks: null,
            practical_marks: null,
            source_type: 'manual',
            grade: '—',
            gpa: 0,
            pass_fail: 'Absent',
          };
        }
        return {
          ...st,
          subjectMarks: subjectCells,
        };
      });

      const passedStudents = tabulationRows.filter((s) => s.pass_fail === 'Pass').length;
      const appearedStudents = tabulationRows.filter((s) => studentsWithAnyMarks.has(Number(s.student_user_id))).length;
      const highestMarks = tabulationRows.reduce((m, s) => Math.max(m, Number(s.total_obtained || 0)), 0);
      const highestGpa = tabulationRows.reduce((m, s) => Math.max(m, Number(s.gpa || 0)), 0);

      res.json({
        organization,
        exam,
        enableMeritRank: settings.enableMeritRank,
        subjects,
        students: tabulationRows,
        summary: {
          totalStudents: tabulationRows.length,
          appearedStudents,
          passedStudents,
          failedStudents: tabulationRows.length - passedStudents,
          passPercentage: tabulationRows.length > 0 ? Number(((passedStudents / tabulationRows.length) * 100).toFixed(1)) : 0,
          highestMarks,
          highestGpa: Number(highestGpa.toFixed(2)),
        },
      });
    } catch (err) {
      console.error('Tabulation failed:', err);
      res.status(500).json({ error: 'Failed to generate tabulation sheet.' });
    }
  });

  // =========================================================================
  // STUDENT MARKSHEET PORTAL ENDPOINT (STRICTLY OWN PUBLISHED RESULTS)
  // =========================================================================

  app.get('/api/student/marksheets', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const studentId = req.user!.id;
      const sessionId = req.query.sessionId ? Number(req.query.sessionId) : null;
      const classId = req.query.classId ? Number(req.query.classId) : null;
      const examinationId = req.query.examinationId ? Number(req.query.examinationId) : null;
      const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

      const [organization, student, settings] = await Promise.all([
        queryOne('SELECT id, name, code, email, phone, address, logo_url FROM organizations WHERE id = ?', [orgId]),
        queryOne<Record<string, unknown>>(
          `SELECT u.id, u.full_name, u.email, sp.full_name_en, sp.student_code, sp.admission_number,
                  sp.roll_number, sp.father_name, sp.mother_name, sp.date_of_birth, sp.photo_url,
                  c.name as current_class_name, sec.name as current_section_name
           FROM users u
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           LEFT JOIN classes c ON c.id = sp.class_id
           LEFT JOIN sections sec ON sec.id = sp.section_id
           WHERE u.id = ? AND u.organization_id = ?`,
          [studentId, orgId]
        ),
        getInstitutionSettings(orgId),
      ]);

      const allPublished = await queryAll<Record<string, unknown>>(
        `SELECT
           r.*,
           e.name as examination_name,
           e.category as examination_category,
           e.delivery_mode,
           e.class_id,
           e.session_id,
           COALESCE(r.published_at, e.published_at) as published_at,
           c.name as class_name,
           s.name as session_name,
           sec.name as section_name,
           r.roll_number_snapshot as previous_roll_number,
           COALESCE(NULLIF(r.generated_roll_number, ''), NULLIF(r.roll_number_snapshot, ''), NULLIF(se.roll_number, ''), sp.roll_number) as roll_number
         FROM results r
         JOIN examinations e ON e.id = r.examination_id
         JOIN classes c ON c.id = e.class_id
         JOIN academic_sessions s ON s.id = e.session_id
         LEFT JOIN student_profiles sp ON sp.user_id = r.student_user_id
         LEFT JOIN student_enrollments se ON se.student_user_id = r.student_user_id AND se.session_id = e.session_id AND se.organization_id = r.organization_id
         LEFT JOIN sections sec ON sec.id = COALESCE(r.section_id, se.section_id, sp.section_id)
         WHERE r.organization_id = ?
           AND r.student_user_id = ?
           AND r.status = 'published'
           AND e.approval_status = 'published'
         ORDER BY s.start_date DESC, e.id DESC`,
        [orgId, studentId]
      );

      const sessionMap = new Map<number, string>();
      const classMap = new Map<number, string>();
      for (const row of allPublished) {
        sessionMap.set(Number(row.session_id), String(row.session_name));
        classMap.set(Number(row.class_id), String(row.class_name));
      }

      const allExamIds = allPublished.map((f) => Number(f.examination_id));
      const availableSubjectsMap = new Map<number, { id: number; name: string; code: string }>();
      const examSubjectSet = new Map<number, Set<number>>();

      if (allExamIds.length > 0) {
        const allPl = allExamIds.map(() => '?').join(',');
        const examSubs = await queryAll<{ examination_id: number; subject_id: number; name: string; code: string }>(
          `SELECT es.examination_id, es.subject_id, sub.name, sub.code
           FROM examination_subjects es
           JOIN subjects sub ON sub.id = es.subject_id
           WHERE es.organization_id = ? AND es.examination_id IN (${allPl})
           ORDER BY sub.name ASC`,
          [orgId, ...allExamIds]
        );
        for (const srow of examSubs) {
          const eid = Number(srow.examination_id);
          const sid = Number(srow.subject_id);
          if (!examSubjectSet.has(eid)) examSubjectSet.set(eid, new Set());
          examSubjectSet.get(eid)!.add(sid);
          if (!availableSubjectsMap.has(sid)) {
            availableSubjectsMap.set(sid, { id: sid, name: String(srow.name), code: String(srow.code) });
          }
        }
      }

      const filtered = allPublished.filter((row) => {
        if (sessionId && Number(row.session_id) !== sessionId) return false;
        if (classId && Number(row.class_id) !== classId) return false;
        if (examinationId && Number(row.examination_id) !== examinationId) return false;
        if (subjectId) {
          const subs = examSubjectSet.get(Number(row.examination_id));
          if (!subs || !subs.has(subjectId)) return false;
        }
        return true;
      });

      let subjectMarksByExam: Record<number, Array<Record<string, unknown>>> = {};
      if (filtered.length > 0) {
        const examIds = filtered.map((f) => Number(f.examination_id));
        const pl = examIds.map(() => '?').join(',');
        const rows = await queryAll<Record<string, unknown>>(
          `SELECT
             es.examination_id, es.subject_id, es.full_marks, es.pass_marks,
             es.theory_full_marks, es.practical_full_marks, es.has_practical,
             sub.name as subject_name, sub.code as subject_code,
             COALESCE(sub.subject_type, 'compulsory') as subject_type,
             CASE
               WHEN EXISTS (
                 SELECT 1 FROM student_subjects ss
                 WHERE ss.organization_id = es.organization_id
                   AND ss.student_user_id = ?
                   AND ss.session_id = e.session_id
                   AND ss.class_id = e.class_id
                   AND COALESCE(ss.is_optional, 0) = 1
                   AND ss.status != 'dropped'
               ) THEN COALESCE((
                 SELECT MAX(COALESCE(ss2.is_optional, 0))
                 FROM student_subjects ss2
                 WHERE ss2.organization_id = es.organization_id
                   AND ss2.student_user_id = ?
                   AND ss2.session_id = e.session_id
                   AND ss2.class_id = e.class_id
                   AND ss2.subject_id = es.subject_id
                   AND ss2.status != 'dropped'
               ), 0)
               WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1
               ELSE 0
             END as is_optional,
             COALESCE(m.obtained_marks, 0) as obtained_marks,
             m.theory_marks, m.practical_marks, COALESCE(m.source_type, 'manual') as source_type
           FROM examination_subjects es
           JOIN examinations e ON e.id = es.examination_id
           JOIN subjects sub ON sub.id = es.subject_id
           LEFT JOIN marks m ON m.examination_id = es.examination_id
             AND m.subject_id = es.subject_id
             AND m.student_user_id = ?
             AND m.organization_id = es.organization_id
             AND m.status = 'published'
           WHERE es.organization_id = ? AND es.examination_id IN (${pl})
           ORDER BY is_optional ASC, sub.name ASC`,
          [studentId, studentId, studentId, orgId, ...examIds]
        );
        subjectMarksByExam = {};
        for (const row of rows) {
          const full = Number(row.full_marks || 100);
          const pass = Number(row.pass_marks || 33);
          const obtained = Number(row.obtained_marks || 0);
          const pct = full > 0 ? (obtained / full) * 100 : 0;
          const passedSub = obtained >= pass;
          const ev = passedSub ? evaluateGrade(pct, settings.gradingScale) : { grade: 'F', gpa: 0.0 };
          const eid = Number(row.examination_id);
          if (!subjectMarksByExam[eid]) subjectMarksByExam[eid] = [];
          subjectMarksByExam[eid].push({
            ...row,
            is_optional: Number(row.is_optional || 0) === 1,
            subject_grade: ev.grade,
            subject_gpa: ev.gpa,
            subject_pass_fail: passedSub ? 'Pass' : 'Fail',
          });
        }
      }

      res.json({
        organization,
        student,
        enableMeritRank: settings.enableMeritRank,
        availableSessions: Array.from(sessionMap.entries()).map(([id, name]) => ({ id, name })),
        availableClasses: Array.from(classMap.entries()).map(([id, name]) => ({ id, name })),
        availableSubjects: Array.from(availableSubjectsMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
        marksheets: filtered.map((m) => ({
          ...m,
          subject_marks: subjectMarksByExam[Number(m.examination_id)] || [],
        })),
      });
    } catch (err) {
      console.error('Student marksheets failed:', err);
      res.status(500).json({ error: 'Failed to load student marksheets.' });
    }
  });

  app.get('/api/student/academic-history', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const history = await buildStudentAcademicHistory(orgId, req.user!.id, false);
      if (!history) {
        res.status(404).json({ error: 'Student academic record not found.' });
        return;
      }
      res.json(history);
    } catch (err) {
      console.error('Student academic history failed:', err);
      res.status(500).json({ error: 'Failed to load academic history.' });
    }
  });

  app.get('/api/org/results/weighted', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = Number(req.query.sessionId);
      const classId = Number(req.query.classId);

      if (!sessionId || !classId) {
        res.status(400).json({ error: 'Session and class are required.' });
        return;
      }

      const isStaffViewer = STAFF_ROLES.some((r) => hasRole(req.user, r));
      const isGuardianOnly = !isStaffViewer && hasRole(req.user, 'guardian');
      const isStudentOnly = !isStaffViewer && !isGuardianOnly && hasRole(req.user, 'student');
      const settings = await getInstitutionSettings(orgId);
      const publishedFilter = isStudentOnly || isGuardianOnly ? "AND r.status = 'published'" : '';

      let studentFilter = '';
      const params: Array<string | number> = [orgId, sessionId, classId];
      if (isStudentOnly) {
        studentFilter = 'AND r.student_user_id = ?';
        params.push(req.user!.id);
      } else if (isGuardianOnly) {
        studentFilter = `AND r.student_user_id IN (
          SELECT student_user_id FROM guardian_links WHERE guardian_user_id = ? AND organization_id = ? AND can_view_results = 1
        )`;
        params.push(req.user!.id, orgId);
      }

      const rows = await queryAll<{
        student_user_id: number;
        student_name: string;
        student_code: string;
        roll_number: string;
        examination_name: string;
        weightage: number;
        percentage: number;
        gpa: number;
        pass_fail: string;
      }>(
        `SELECT r.student_user_id, u.full_name as student_name, sp.student_code, sp.roll_number,
                e.name as examination_name, e.weightage, r.percentage, r.gpa, r.pass_fail
         FROM results r
         JOIN examinations e ON e.id = r.examination_id
         JOIN users u ON u.id = r.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE r.organization_id = ? AND e.session_id = ? AND e.class_id = ? AND e.status = 'active' ${publishedFilter} ${studentFilter}`,
        params
      );

      const byStudent = new Map<
        number,
        {
          student_user_id: number;
          student_name: string;
          student_code: string;
          roll_number: string;
          weightedScoreSum: number;
          weightSum: number;
          weightedGpaSum: number;
          failedAnyExam: boolean;
          exams: Array<{ name: string; weightage: number; percentage: number; gpa: number }>;
        }
      >();

      for (const r of rows) {
        const sid = Number(r.student_user_id);
        if (!byStudent.has(sid)) {
          byStudent.set(sid, {
            student_user_id: sid,
            student_name: r.student_name,
            student_code: r.student_code,
            roll_number: r.roll_number,
            weightedScoreSum: 0,
            weightSum: 0,
            weightedGpaSum: 0,
            failedAnyExam: false,
            exams: [],
          });
        }
        const entry = byStudent.get(sid)!;
        const w = Number(r.weightage || 0);
        entry.weightedScoreSum += Number(r.percentage) * w;
        entry.weightedGpaSum += Number(r.gpa) * w;
        entry.weightSum += w;
        if (r.pass_fail !== 'Pass') entry.failedAnyExam = true;
        entry.exams.push({
          name: r.examination_name,
          weightage: w,
          percentage: Number(r.percentage),
          gpa: Number(r.gpa),
        });
      }

      const summary = Array.from(byStudent.values()).map((s) => {
        const finalPercentage = s.weightSum > 0 ? Number((s.weightedScoreSum / s.weightSum).toFixed(2)) : 0;
        const passed = !s.failedAnyExam && finalPercentage >= settings.passingPercentage;
        const finalGpa =
          passed && s.weightSum > 0
            ? Math.max(0.0, Math.min(5.0, Number((s.weightedGpaSum / s.weightSum).toFixed(2))))
            : 0.0;
        const finalGrade = passed ? evaluateGradeFromGpa(finalGpa, settings.gradingScale) : 'F';
        return {
          student_user_id: s.student_user_id,
          student_name: s.student_name,
          student_code: s.student_code,
          roll_number: s.roll_number,
          final_percentage: finalPercentage,
          final_gpa: finalGpa,
          final_grade: finalGrade,
          pass_fail: passed ? 'Pass' : 'Fail',
          exams: s.exams,
        };
      });

      summary.sort((a, b) => b.final_percentage - a.final_percentage);
      res.json({ weightedResults: summary });
    } catch (err) {
      console.error('Weighted results failed:', err);
      res.status(500).json({ error: 'Failed to calculate weighted results.' });
    }
  });

  // =========================================================================
  // ASSIGNMENTS & SUBMISSIONS
  // =========================================================================

  app.get('/api/org/assignments', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const isAcademicAdmin = ACADEMIC_ROLES.some((r) => hasRole(req.user, r));
      const isStaff = STAFF_ROLES.some((r) => hasRole(req.user, r));
      const isTeacherOnly = !isAcademicAdmin && hasRole(req.user, 'teacher');
      const isStudentOnly = !isStaff && hasRole(req.user, 'student');
      const classId = req.query.classId ? Number(req.query.classId) : null;

      let whereClause = 'WHERE a.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (classId) {
        whereClause += ' AND a.class_id = ?';
        params.push(classId);
      }

      if (isStudentOnly) {
        const sp = await queryOne<{ class_id: number | null }>('SELECT class_id FROM student_profiles WHERE user_id = ? AND organization_id = ?', [req.user!.id, orgId]);
        if (!sp?.class_id) {
          res.json({ assignments: [] });
          return;
        }
        whereClause += " AND a.class_id = ? AND a.status = 'published'";
        params.push(sp.class_id);
      } else if (isTeacherOnly) {
        whereClause += ` AND (a.teacher_user_id = ? OR EXISTS (
          SELECT 1 FROM class_subjects cs WHERE cs.class_id = a.class_id AND cs.subject_id = a.subject_id AND cs.teacher_id = ? AND cs.organization_id = a.organization_id
        ))`;
        params.push(req.user!.id, req.user!.id);
      }

      const assignments = await queryAll<Record<string, unknown>>(
        `SELECT a.*, c.name as class_name, sub.name as subject_name, sub.code as subject_code,
                u.full_name as teacher_name, ses.name as session_name,
                (SELECT COUNT(*) FROM assignment_submissions s WHERE s.assignment_id = a.id) as submission_count
         FROM assignments a
         JOIN classes c ON c.id = a.class_id
         JOIN subjects sub ON sub.id = a.subject_id
         JOIN users u ON u.id = a.teacher_user_id
         JOIN academic_sessions ses ON ses.id = a.session_id
         ${whereClause}
         ORDER BY a.id DESC`,
        params
      );

      if (isStudentOnly && assignments.length > 0) {
        const ids = assignments.map((a) => Number(a.id));
        const pl = ids.map(() => '?').join(',');
        const subs = await queryAll<Record<string, unknown>>(
          `SELECT * FROM assignment_submissions WHERE student_user_id = ? AND assignment_id IN (${pl})`,
          [req.user!.id, ...ids]
        );
        const subMap = new Map<number, Record<string, unknown>>();
        for (const s of subs) subMap.set(Number(s.assignment_id), s);
        for (const a of assignments) {
          a.my_submission = subMap.get(Number(a.id)) || null;
        }
      }

      res.json({ assignments });
    } catch (err) {
      console.error('List assignments failed:', err);
      res.status(500).json({ error: 'Failed to load assignments.' });
    }
  });

  app.post('/api/org/assignments', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = Number(req.body?.sessionId);
      const classId = Number(req.body?.classId);
      const subjectId = Number(req.body?.subjectId);
      const title = sanitizeText(req.body?.title, 160);
      const description = sanitizeText(req.body?.description, 2000);
      const assignmentDate = sanitizeText(req.body?.assignmentDate, 20) || new Date().toISOString().slice(0, 10);
      const deadline = sanitizeText(req.body?.deadline, 20);
      const totalMarks = Number(req.body?.totalMarks ?? 10);
      const attachmentName = sanitizeText(req.body?.attachmentName, 160);
      const status = req.body?.status === 'draft' ? 'draft' : 'published';

      if (!sessionId || !classId || !subjectId || !title || !deadline) {
        res.status(400).json({ error: 'Session, class, subject, title, and deadline are required.' });
        return;
      }

      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, classId, subjectId);
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden: You can only create assignments for your assigned classes and subjects.' });
          return;
        }
      }

      const info = await execSql(
        `INSERT INTO assignments (
           organization_id, session_id, class_id, subject_id, teacher_user_id,
           title, description, assignment_date, deadline, total_marks, attachment_name, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, sessionId, classId, subjectId, req.user!.id, title, description, assignmentDate, deadline, totalMarks, attachmentName, status]
      );

      res.status(201).json({ assignment: await queryOne('SELECT * FROM assignments WHERE id = ?', [info.lastInsertRowid]), message: 'Assignment created.' });
    } catch (err) {
      console.error('Create assignment failed:', err);
      res.status(500).json({ error: 'Failed to create assignment.' });
    }
  });

  app.delete('/api/org/assignments/:id', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<{ teacher_user_id: number }>('SELECT teacher_user_id FROM assignments WHERE id = ? AND organization_id = ?', [id, orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher') && Number(existing.teacher_user_id) !== req.user!.id) {
        res.status(403).json({ error: 'You can only delete your own assignments.' });
        return;
      }
      await execSql('DELETE FROM assignments WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Assignment deleted.' });
    } catch (err) {
      console.error('Delete assignment failed:', err);
      res.status(500).json({ error: 'Failed to delete assignment.' });
    }
  });

  app.post('/api/org/assignments/:id/submit', requireAuth, requireRole(['student']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const assignmentId = Number(req.params.id);
      const submissionText = sanitizeText(req.body?.submissionText, 4000);
      const attachmentName = sanitizeText(req.body?.attachmentName, 160);

      if (!submissionText && !attachmentName) {
        res.status(400).json({ error: 'Please write your submission response or attach a reference file.' });
        return;
      }

      const assignment = await queryOne<{ id: number; class_id: number; deadline: string; status: string }>(
        'SELECT id, class_id, deadline, status FROM assignments WHERE id = ? AND organization_id = ?',
        [assignmentId, orgId]
      );
      if (!assignment || assignment.status !== 'published') {
        res.status(404).json({ error: 'Assignment not available for submission.' });
        return;
      }

      const sp = await queryOne<{ class_id: number | null }>('SELECT class_id FROM student_profiles WHERE user_id = ? AND organization_id = ?', [req.user!.id, orgId]);
      if (!sp || Number(sp.class_id) !== Number(assignment.class_id)) {
        res.status(403).json({ error: 'Assignment does not belong to your class.' });
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const submitStatus = assignment.deadline && today > assignment.deadline ? 'late' : 'submitted';

      await execSql(
        `INSERT INTO assignment_submissions (organization_id, assignment_id, student_user_id, submission_text, attachment_name, status, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(assignment_id, student_user_id) DO UPDATE SET
           submission_text = excluded.submission_text,
           attachment_name = excluded.attachment_name,
           status = excluded.status,
           submitted_at = datetime('now')`,
        [orgId, assignmentId, req.user!.id, submissionText, attachmentName, submitStatus]
      );

      res.status(201).json({ status: submitStatus, message: submitStatus === 'late' ? 'Assignment submitted (marked Late).' : 'Assignment submitted successfully.' });
    } catch (err) {
      console.error('Submit assignment failed:', err);
      res.status(500).json({ error: 'Failed to submit assignment.' });
    }
  });

  app.get('/api/org/assignments/:id/submissions', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const assignmentId = Number(req.params.id);
      const assignment = await queryOne<{ class_id: number; subject_id: number; title: string; total_marks: number }>(
        'SELECT class_id, subject_id, title, total_marks FROM assignments WHERE id = ? AND organization_id = ?',
        [assignmentId, orgId]
      );
      if (!assignment) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(assignment.class_id), Number(assignment.subject_id));
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }

      const submissions = await queryAll(
        `SELECT s.*, u.full_name as student_name, sp.student_code, sp.roll_number
         FROM assignment_submissions s
         JOIN users u ON u.id = s.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         WHERE s.assignment_id = ? AND s.organization_id = ?
         ORDER BY s.submitted_at DESC`,
        [assignmentId, orgId]
      );

      res.json({ assignment, submissions });
    } catch (err) {
      console.error('Load submissions failed:', err);
      res.status(500).json({ error: 'Failed to load submissions.' });
    }
  });

  app.post('/api/org/submissions/:id/evaluate', requireAuth, requireRole([...ACADEMIC_ROLES, 'teacher']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const subId = Number(req.params.id);
      const obtainedMarks = Number(req.body?.obtainedMarks);
      const feedback = sanitizeText(req.body?.feedback, 1000);
      const status = req.body?.status === 'returned' ? 'returned' : 'reviewed';

      const sub = await queryOne<{ id: number; assignment_id: number; class_id: number; subject_id: number; total_marks: number }>(
        `SELECT s.id, s.assignment_id, a.class_id, a.subject_id, a.total_marks
         FROM assignment_submissions s
         JOIN assignments a ON a.id = s.assignment_id
         WHERE s.id = ? AND s.organization_id = ?`,
        [subId, orgId]
      );
      if (!sub) {
        res.status(404).json({ error: 'Submission not found.' });
        return;
      }

      if (!ACADEMIC_ROLES.some((r) => hasRole(req.user, r)) && hasRole(req.user, 'teacher')) {
        const assigned = await isTeacherAssignedToClassOrSubject(orgId, req.user!.id, Number(sub.class_id), Number(sub.subject_id));
        if (!assigned) {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }

      if (!Number.isFinite(obtainedMarks) || obtainedMarks < 0 || obtainedMarks > Number(sub.total_marks)) {
        res.status(400).json({ error: `Marks must be between 0 and ${sub.total_marks}.` });
        return;
      }

      await execSql(
        'UPDATE assignment_submissions SET obtained_marks = ?, feedback = ?, status = ? WHERE id = ? AND organization_id = ?',
        [obtainedMarks, feedback, status, subId, orgId]
      );

      res.json({ message: 'Submission evaluated.' });
    } catch (err) {
      console.error('Evaluate submission failed:', err);
      res.status(500).json({ error: 'Failed to evaluate submission.' });
    }
  });
}

export async function buildStudentAcademicHistory(
  orgId: number,
  studentUserId: number,
  includeUnpublishedForAdmin: boolean
): Promise<Record<string, unknown> | null> {
  const [organization, settings, studentRow] = await Promise.all([
    queryOne('SELECT id, name, code, email, phone, address, logo_url, currency FROM organizations WHERE id = ?', [orgId]),
    getInstitutionSettings(orgId),
    queryOne<Record<string, unknown>>(
      `SELECT u.id, u.full_name, u.email, u.status, u.created_at,
              sp.student_code, sp.admission_number, sp.roll_number, sp.full_name_en,
              sp.admission_date, sp.enrollment_date, sp.academic_status, sp.admission_status,
              sp.is_archived, sp.father_name, sp.mother_name, sp.guardian_name, sp.guardian_phone,
              sp.date_of_birth, sp.gender, sp.photo_url,
              sp.session_id as current_session_id, sp.class_id as current_class_id, sp.section_id as current_section_id,
              ses.name as current_session_name, c.name as current_class_name, c.code as current_class_code,
              sec.name as current_section_name
       FROM users u
       JOIN student_profiles sp ON sp.user_id = u.id
       LEFT JOIN academic_sessions ses ON ses.id = sp.session_id
       LEFT JOIN classes c ON c.id = sp.class_id
       LEFT JOIN sections sec ON sec.id = sp.section_id
       WHERE u.id = ? AND u.organization_id = ? AND sp.organization_id = ?`,
      [studentUserId, orgId, orgId]
    ),
  ]);

  if (!studentRow) return null;

  const resultVisibilityClause = includeUnpublishedForAdmin
    ? ''
    : " AND r.status = 'published' AND e.approval_status = 'published'";
  const markVisibilityClause = includeUnpublishedForAdmin ? '' : " AND m.status = 'published'";

  const [enrollments, promotions, rawResults] = await Promise.all([
    queryAll<Record<string, unknown>>(
      `SELECT se.*,
              ses.name as session_name, ses.start_date, ses.end_date, ses.status as session_status,
              c.name as class_name, c.code as class_code,
              sec.name as section_name
       FROM student_enrollments se
       JOIN academic_sessions ses ON ses.id = se.session_id
       JOIN classes c ON c.id = se.class_id
       LEFT JOIN sections sec ON sec.id = se.section_id
       WHERE se.student_user_id = ? AND se.organization_id = ?
       ORDER BY ses.start_date ASC, se.id ASC`,
      [studentUserId, orgId]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT pr.*,
              COALESCE(pr.from_session_id, pb.from_session_id) as eff_from_session_id,
              COALESCE(pr.to_session_id, pb.to_session_id) as eff_to_session_id,
              COALESCE(pr.examination_id, pb.examination_id) as eff_examination_id,
              fs.name as from_session_name, fs.start_date as from_start_date, fs.end_date as from_end_date, fs.status as from_session_status,
              ts.name as to_session_name, ts.start_date as to_start_date, ts.end_date as to_end_date, ts.status as to_session_status,
              fc.name as from_class_name, fc.code as from_class_code,
              tc.name as to_class_name, tc.code as to_class_code,
              fsec.name as from_section_name, tsec.name as to_section_name,
              ex.name as examination_name,
              COALESCE(proc.full_name, bproc.full_name, '') as processed_by_name,
              COALESCE(pr.updated_at, pr.created_at) as decided_at
       FROM promotion_records pr
       JOIN promotion_batches pb ON pb.id = pr.batch_id
       LEFT JOIN academic_sessions fs ON fs.id = COALESCE(pr.from_session_id, pb.from_session_id)
       LEFT JOIN academic_sessions ts ON ts.id = COALESCE(pr.to_session_id, pb.to_session_id)
       JOIN classes fc ON fc.id = pr.from_class_id
       JOIN classes tc ON tc.id = pr.to_class_id
       LEFT JOIN sections fsec ON fsec.id = pr.from_section_id
       LEFT JOIN sections tsec ON tsec.id = pr.to_section_id
       LEFT JOIN examinations ex ON ex.id = COALESCE(pr.examination_id, pb.examination_id)
       LEFT JOIN users proc ON proc.id = pr.processed_by_user_id
       LEFT JOIN users bproc ON bproc.id = pb.processed_by_user_id
       WHERE pr.student_user_id = ? AND pr.organization_id = ? AND pb.status != 'reversed'
       ORDER BY COALESCE(fs.start_date, '') ASC, pr.id ASC`,
      [studentUserId, orgId]
    ),
    queryAll<Record<string, unknown>>(
      `SELECT r.*,
              e.name as examination_name,
              e.category as examination_category,
              e.delivery_mode,
              e.weightage as examination_weightage,
              e.approval_status as exam_approval_status,
              e.class_id,
              e.session_id,
              COALESCE(r.published_at, e.published_at) as published_at,
              c.name as class_name,
              c.code as class_code,
              ses.name as session_name,
              ses.start_date as session_start_date,
              ses.end_date as session_end_date,
              ses.status as session_status,
              sec.name as section_name,
              COALESCE(NULLIF(r.roll_number_snapshot, ''), NULLIF(se.roll_number, ''), sp.roll_number) as roll_number,
              sp.student_code,
              sp.admission_number,
              u.full_name as student_name
       FROM results r
       JOIN examinations e ON e.id = r.examination_id
       JOIN classes c ON c.id = e.class_id
       JOIN academic_sessions ses ON ses.id = e.session_id
       JOIN users u ON u.id = r.student_user_id
       LEFT JOIN student_profiles sp ON sp.user_id = r.student_user_id
       LEFT JOIN student_enrollments se ON se.student_user_id = r.student_user_id AND se.session_id = e.session_id AND se.organization_id = r.organization_id
       LEFT JOIN sections sec ON sec.id = COALESCE(r.section_id, se.section_id, sp.section_id)
       WHERE r.organization_id = ? AND r.student_user_id = ?${resultVisibilityClause}
       ORDER BY ses.start_date ASC, e.id ASC`,
      [orgId, studentUserId]
    ),
  ]);

  const examIds = rawResults.map((r) => Number(r.examination_id));
  const subjectMarksByExam: Record<number, Array<Record<string, unknown>>> = {};

  if (examIds.length > 0) {
    const pl = examIds.map(() => '?').join(',');
    const markRows = await queryAll<Record<string, unknown>>(
      `SELECT es.examination_id, es.subject_id, es.full_marks, es.pass_marks,
              es.theory_full_marks, es.practical_full_marks, es.has_practical,
              sub.name as subject_name, sub.code as subject_code,
              COALESCE(sub.subject_type, 'compulsory') as subject_type,
              CASE
                WHEN EXISTS (
                  SELECT 1 FROM student_subjects ss
                  WHERE ss.organization_id = es.organization_id
                    AND ss.student_user_id = ?
                    AND ss.session_id = e.session_id
                    AND ss.class_id = e.class_id
                    AND COALESCE(ss.is_optional, 0) = 1
                    AND ss.status != 'dropped'
                ) THEN COALESCE((
                  SELECT MAX(COALESCE(ss2.is_optional, 0))
                  FROM student_subjects ss2
                  WHERE ss2.organization_id = es.organization_id
                    AND ss2.student_user_id = ?
                    AND ss2.session_id = e.session_id
                    AND ss2.class_id = e.class_id
                    AND ss2.subject_id = es.subject_id
                    AND ss2.status != 'dropped'
                ), 0)
                WHEN COALESCE(es.is_optional, 0) = 1 OR LOWER(COALESCE(sub.subject_type, 'compulsory')) = 'optional' THEN 1
                ELSE 0
              END as is_optional,
              COALESCE(m.obtained_marks, 0) as obtained_marks,
              m.theory_marks, m.practical_marks, COALESCE(m.source_type, 'manual') as source_type
       FROM examination_subjects es
       JOIN examinations e ON e.id = es.examination_id
       JOIN subjects sub ON sub.id = es.subject_id
       LEFT JOIN marks m ON m.examination_id = es.examination_id
         AND m.subject_id = es.subject_id
         AND m.student_user_id = ?
         AND m.organization_id = es.organization_id${markVisibilityClause}
       WHERE es.organization_id = ? AND es.examination_id IN (${pl})
       ORDER BY is_optional ASC, sub.name ASC`,
      [studentUserId, studentUserId, studentUserId, orgId, ...examIds]
    );
    for (const row of markRows) {
      const full = Number(row.full_marks || 100);
      const pass = Number(row.pass_marks || 33);
      const obtained = Number(row.obtained_marks || 0);
      const pct = full > 0 ? (obtained / full) * 100 : 0;
      const passedSub = obtained >= pass;
      const ev = passedSub ? evaluateGrade(pct, settings.gradingScale) : { grade: 'F', gpa: 0.0 };
      const eid = Number(row.examination_id);
      if (!subjectMarksByExam[eid]) subjectMarksByExam[eid] = [];
      subjectMarksByExam[eid].push({
        ...row,
        is_optional: Number(row.is_optional || 0) === 1,
        subject_grade: ev.grade,
        subject_gpa: ev.gpa,
        subject_pass_fail: passedSub ? 'Pass' : 'Fail',
      });
    }
  }

  const enrichedResults: Array<Record<string, unknown>> = rawResults.map((r) => ({
    ...r,
    subject_marks: subjectMarksByExam[Number(r.examination_id)] || [],
  }));

  type TimelineNode = {
    key: string;
    session_id: number | null;
    session_name: string;
    start_date: string;
    end_date: string;
    session_status: string;
    class_id: number | null;
    class_name: string;
    class_code: string;
    section_id: number | null;
    section_name: string | null;
    roll_number: string;
    academic_status: string;
    entry_event: string;
    is_current: boolean;
    is_initial_admission: boolean;
    promotion_decision: Record<string, unknown> | null;
    examinations: Array<Record<string, unknown>>;
  };

  const nodesMap = new Map<string, TimelineNode>();

  for (const en of enrollments) {
    const sid = Number(en.session_id);
    const key = `session:${sid}`;
    nodesMap.set(key, {
      key,
      session_id: sid,
      session_name: String(en.session_name || ''),
      start_date: String(en.start_date || ''),
      end_date: String(en.end_date || ''),
      session_status: String(en.session_status || 'active'),
      class_id: en.class_id ? Number(en.class_id) : null,
      class_name: String(en.class_name || 'Unassigned'),
      class_code: String(en.class_code || ''),
      section_id: en.section_id ? Number(en.section_id) : null,
      section_name: en.section_name ? String(en.section_name) : null,
      roll_number: String(en.roll_number || ''),
      academic_status: String(en.status || 'active'),
      entry_event: 'Enrolled',
      is_current: Number(studentRow.current_session_id || 0) === sid,
      is_initial_admission: false,
      promotion_decision: null,
      examinations: [],
    });
  }

  const incomingByToSession = new Map<number, Record<string, unknown>>();
  for (const pr of promotions) {
    const fromSid = Number(pr.eff_from_session_id);
    const toSid = Number(pr.eff_to_session_id);
    const fromKey = `session:${fromSid}`;
    const toKey = `session:${toSid}`;

    if (!nodesMap.has(fromKey)) {
      nodesMap.set(fromKey, {
        key: fromKey,
        session_id: fromSid,
        session_name: String(pr.from_session_name || ''),
        start_date: String(pr.from_start_date || ''),
        end_date: String(pr.from_end_date || ''),
        session_status: String(pr.from_session_status || 'closed'),
        class_id: Number(pr.from_class_id),
        class_name: String(pr.from_class_name || ''),
        class_code: String(pr.from_class_code || ''),
        section_id: pr.from_section_id ? Number(pr.from_section_id) : null,
        section_name: pr.from_section_name ? String(pr.from_section_name) : null,
        roll_number: String(studentRow.roll_number || ''),
        academic_status: String(pr.decision || 'promoted'),
        entry_event: 'Enrolled',
        is_current: Number(studentRow.current_session_id || 0) === fromSid,
        is_initial_admission: false,
        promotion_decision: null,
        examinations: [],
      });
    }

    const fromNode = nodesMap.get(fromKey)!;
    fromNode.promotion_decision = {
      id: Number(pr.id),
      decision: String(pr.decision || 'promoted'),
      from_session_id: fromSid,
      from_session_name: String(pr.from_session_name || ''),
      to_session_id: toSid,
      to_session_name: String(pr.to_session_name || ''),
      from_class_id: Number(pr.from_class_id),
      from_class_name: String(pr.from_class_name || ''),
      to_class_id: Number(pr.to_class_id),
      to_class_name: String(pr.to_class_name || ''),
      from_section_name: pr.from_section_name ? String(pr.from_section_name) : null,
      to_section_name: pr.to_section_name ? String(pr.to_section_name) : null,
      to_roll_number: String(pr.to_roll_number || ''),
      examination_id: pr.eff_examination_id ? Number(pr.eff_examination_id) : null,
      examination_name: pr.examination_name ? String(pr.examination_name) : null,
      total_obtained: pr.total_obtained !== null && pr.total_obtained !== undefined ? Number(pr.total_obtained) : null,
      percentage: pr.percentage !== null && pr.percentage !== undefined ? Number(pr.percentage) : null,
      gpa: pr.gpa !== null && pr.gpa !== undefined ? Number(pr.gpa) : null,
      grade: String(pr.grade || ''),
      pass_fail: String(pr.pass_fail || ''),
      is_override: Number(pr.is_override || 0),
      override_reason: String(pr.override_reason || ''),
      processed_by_name: String(pr.processed_by_name || ''),
      decided_at: String(pr.decided_at || ''),
    };

    const decisionStr = String(pr.decision || 'promoted');
    if (decisionStr === 'promoted' || decisionStr === 'repeated') {
      incomingByToSession.set(toSid, pr);
      if (!nodesMap.has(toKey)) {
        nodesMap.set(toKey, {
          key: toKey,
          session_id: toSid,
          session_name: String(pr.to_session_name || ''),
          start_date: String(pr.to_start_date || ''),
          end_date: String(pr.to_end_date || ''),
          session_status: String(pr.to_session_status || 'active'),
          class_id: Number(pr.to_class_id),
          class_name: String(pr.to_class_name || ''),
          class_code: String(pr.to_class_code || ''),
          section_id: pr.to_section_id ? Number(pr.to_section_id) : null,
          section_name: pr.to_section_name ? String(pr.to_section_name) : null,
          roll_number: String(pr.to_roll_number || ''),
          academic_status: Number(studentRow.current_session_id || 0) === toSid
            ? String(studentRow.academic_status || 'active')
            : 'active',
          entry_event: 'Enrolled',
          is_current: Number(studentRow.current_session_id || 0) === toSid,
          is_initial_admission: false,
          promotion_decision: null,
          examinations: [],
        });
      }
    }
  }

  for (const resRow of enrichedResults) {
    const sid = Number(resRow.session_id);
    const key = `session:${sid}`;
    if (!nodesMap.has(key)) {
      nodesMap.set(key, {
        key,
        session_id: sid,
        session_name: String(resRow.session_name || ''),
        start_date: String(resRow.session_start_date || ''),
        end_date: String(resRow.session_end_date || ''),
        session_status: String(resRow.session_status || 'active'),
        class_id: Number(resRow.class_id),
        class_name: String(resRow.class_name || ''),
        class_code: String(resRow.class_code || ''),
        section_id: resRow.section_id ? Number(resRow.section_id) : null,
        section_name: resRow.section_name ? String(resRow.section_name) : null,
        roll_number: String(resRow.roll_number || ''),
        academic_status: Number(studentRow.current_session_id || 0) === sid
          ? String(studentRow.academic_status || 'active')
          : 'completed',
        entry_event: 'Enrolled',
        is_current: Number(studentRow.current_session_id || 0) === sid,
        is_initial_admission: false,
        promotion_decision: null,
        examinations: [],
      });
    }
    nodesMap.get(key)!.examinations.push(resRow);
  }

  // Ensure current profile session/class is represented even if no enrollment row was backfilled
  if (studentRow.current_session_id) {
    const curKey = `session:${Number(studentRow.current_session_id)}`;
    if (!nodesMap.has(curKey) && studentRow.current_class_id) {
      nodesMap.set(curKey, {
        key: curKey,
        session_id: Number(studentRow.current_session_id),
        session_name: String(studentRow.current_session_name || 'Current Session'),
        start_date: String(studentRow.admission_date || studentRow.enrollment_date || ''),
        end_date: '',
        session_status: 'active',
        class_id: Number(studentRow.current_class_id),
        class_name: String(studentRow.current_class_name || 'Unassigned'),
        class_code: String(studentRow.current_class_code || ''),
        section_id: studentRow.current_section_id ? Number(studentRow.current_section_id) : null,
        section_name: studentRow.current_section_name ? String(studentRow.current_section_name) : null,
        roll_number: String(studentRow.roll_number || ''),
        academic_status: String(studentRow.academic_status || 'active'),
        entry_event: 'Admitted',
        is_current: true,
        is_initial_admission: false,
        promotion_decision: null,
        examinations: [],
      });
    }
  } else if (nodesMap.size === 0 && studentRow.current_class_id) {
    nodesMap.set('current', {
      key: 'current',
      session_id: null,
      session_name: 'Current Academic Session',
      start_date: String(studentRow.admission_date || studentRow.enrollment_date || ''),
      end_date: '',
      session_status: 'active',
      class_id: Number(studentRow.current_class_id),
      class_name: String(studentRow.current_class_name || 'Unassigned'),
      class_code: String(studentRow.current_class_code || ''),
      section_id: studentRow.current_section_id ? Number(studentRow.current_section_id) : null,
      section_name: studentRow.current_section_name ? String(studentRow.current_section_name) : null,
      roll_number: String(studentRow.roll_number || ''),
      academic_status: String(studentRow.academic_status || 'active'),
      entry_event: 'Admitted',
      is_current: true,
      is_initial_admission: true,
      promotion_decision: null,
      examinations: [],
    });
  }

  const timeline = Array.from(nodesMap.values()).sort((a, b) => {
    if (a.start_date && b.start_date && a.start_date !== b.start_date) {
      return a.start_date.localeCompare(b.start_date);
    }
    return (a.session_id || 0) - (b.session_id || 0);
  });

  for (let i = 0; i < timeline.length; i++) {
    const node = timeline[i];
    if (i === 0) {
      node.is_initial_admission = true;
      node.entry_event = 'Admitted';
    } else if (node.session_id && incomingByToSession.has(node.session_id)) {
      const inc = incomingByToSession.get(node.session_id)!;
      const dec = String(inc.decision || 'promoted');
      node.entry_event =
        dec === 'repeated'
          ? `Repeated (${String(inc.from_class_name || node.class_name)})`
          : `Promoted from ${String(inc.from_class_name || 'previous class')}`;
    } else {
      node.entry_event = 'Enrolled';
    }
  }

  // Ensure current node reflects final student academic status if graduated/transferred/withdrawn
  if (timeline.length > 0 && !timeline.some((t) => t.is_current)) {
    timeline[timeline.length - 1].is_current = true;
  }

  const firstNode = timeline[0];
  const lastNode = timeline[timeline.length - 1];

  return {
    organization: organization || null,
    enableMeritRank: settings.enableMeritRank,
    student: {
      id: Number(studentRow.id),
      full_name: String(studentRow.full_name || ''),
      full_name_en: String(studentRow.full_name_en || ''),
      email: String(studentRow.email || ''),
      status: String(studentRow.status || 'active'),
      student_code: String(studentRow.student_code || ''),
      admission_number: String(studentRow.admission_number || ''),
      roll_number: String(studentRow.roll_number || ''),
      admission_date: String(studentRow.admission_date || ''),
      enrollment_date: String(studentRow.enrollment_date || ''),
      academic_status: String(studentRow.academic_status || studentRow.status || 'active'),
      admission_status: String(studentRow.admission_status || 'approved'),
      is_archived: Number(studentRow.is_archived || 0),
      father_name: String(studentRow.father_name || ''),
      mother_name: String(studentRow.mother_name || ''),
      guardian_name: String(studentRow.guardian_name || ''),
      guardian_phone: String(studentRow.guardian_phone || ''),
      date_of_birth: String(studentRow.date_of_birth || ''),
      gender: String(studentRow.gender || ''),
      photo_url: String(studentRow.photo_url || ''),
      current_session_id: studentRow.current_session_id ? Number(studentRow.current_session_id) : (lastNode?.session_id ?? null),
      current_session_name: String(studentRow.current_session_name || lastNode?.session_name || 'Current Session'),
      current_class_id: studentRow.current_class_id ? Number(studentRow.current_class_id) : (lastNode?.class_id ?? null),
      current_class_name: String(studentRow.current_class_name || lastNode?.class_name || 'Unassigned'),
      current_section_id: studentRow.current_section_id ? Number(studentRow.current_section_id) : (lastNode?.section_id ?? null),
      current_section_name: studentRow.current_section_name
        ? String(studentRow.current_section_name)
        : (lastNode?.section_name ?? null),
      initial_admission_date: String(studentRow.admission_date || studentRow.enrollment_date || firstNode?.start_date || ''),
      initial_session_name: String(firstNode?.session_name || studentRow.current_session_name || ''),
      initial_class_name: String(firstNode?.class_name || studentRow.current_class_name || 'Unassigned'),
    },
    timeline,
  };
}
