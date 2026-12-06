import crypto from 'node:crypto';
import type { Express, Response } from '../httpTypes';
import { DEFAULT_FIELD_PERMISSIONS, DEFAULT_GRADING_SCALE, execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  encryptSecret,
  FINANCE_ROLES,
  getClientIp,
  hasRole,
  logActivity,
  logAuditEvent,
  ORG_ADMIN_ROLES,
  requireAuth,
  requireRole,
  STAFF_ROLES,
  type AuthRequest,
} from '../auth';
import { getTodayIsoDate, sanitizeText } from '../helpers';
import { upsertLedgerForPaymentTransaction } from '../ledger';

function generateTxnId(): string {
  const year = new Date().getFullYear();
  const suffix = crypto.randomInt(100000, 999999);
  return `EDU-TXN-${year}-${suffix}`;
}

function generateInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = crypto.randomInt(100000, 999999);
  return `INV-${year}-${suffix}`;
}

export function registerFinanceRoutes(app: Express): void {
  // =========================================================================
  // ACCOUNTANT DASHBOARD OVERVIEW & REPORTS
  // =========================================================================

  app.get('/api/org/finance/overview', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const today = getTodayIsoDate();
      const monthPrefix = today.slice(0, 7);

      const [
        dailyRow,
        monthlyRow,
        duesRow,
        paidStudentsRow,
        dueStudentsRow,
        cashRow,
        onlineRow,
        byClass,
        byPurpose,
      ] = await Promise.all([
        queryOne<{ total: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) as total
           FROM payment_transactions
           WHERE organization_id = ? AND status IN ('paid', 'verified') AND substr(created_at, 1, 10) = ?`,
          [orgId, today]
        ),
        queryOne<{ total: number }>(
          `SELECT COALESCE(SUM(total_amount), 0) as total
           FROM payment_transactions
           WHERE organization_id = ? AND status IN ('paid', 'verified') AND substr(created_at, 1, 7) = ?`,
          [orgId, monthPrefix]
        ),
        queryOne<{ total_due: number; total_waived: number }>(
          `SELECT
             COALESCE(SUM(CASE WHEN status IN ('due', 'partial') THEN MAX(0, amount - discount_amount + late_fee - paid_amount) ELSE 0 END), 0) as total_due,
             COALESCE(SUM(discount_amount + CASE WHEN status = 'waived' THEN amount ELSE 0 END), 0) as total_waived
           FROM student_fee_dues WHERE organization_id = ?`,
          [orgId]
        ),
        queryOne<{ count: number }>(
          "SELECT COUNT(DISTINCT student_user_id) as count FROM student_fee_dues WHERE organization_id = ? AND status = 'paid'",
          [orgId]
        ),
        queryOne<{ count: number }>(
          "SELECT COUNT(DISTINCT student_user_id) as count FROM student_fee_dues WHERE organization_id = ? AND status IN ('due', 'partial')",
          [orgId]
        ),
        queryOne<{ total: number }>(
          "SELECT COALESCE(SUM(total_amount), 0) as total FROM payment_transactions WHERE organization_id = ? AND payment_method = 'cash' AND status IN ('paid', 'verified')",
          [orgId]
        ),
        queryOne<{ total: number }>(
          "SELECT COALESCE(SUM(total_amount), 0) as total FROM payment_transactions WHERE organization_id = ? AND payment_method != 'cash' AND status IN ('paid', 'verified')",
          [orgId]
        ),
        queryAll(
          `SELECT c.name as class_name,
                  COALESCE(SUM(d.paid_amount), 0) as collected,
                  COALESCE(SUM(CASE WHEN d.status IN ('due', 'partial') THEN MAX(0, d.amount - d.discount_amount + d.late_fee - d.paid_amount) ELSE 0 END), 0) as pending
           FROM student_fee_dues d
           JOIN classes c ON c.id = d.class_id
           WHERE d.organization_id = ?
           GROUP BY c.id, c.name
           ORDER BY c.class_order ASC`,
          [orgId]
        ),
        queryAll(
          `SELECT fp.name as purpose_name,
                  COALESCE(SUM(d.paid_amount), 0) as collected,
                  COALESCE(SUM(CASE WHEN d.status IN ('due', 'partial') THEN MAX(0, d.amount - d.discount_amount + d.late_fee - d.paid_amount) ELSE 0 END), 0) as pending
           FROM student_fee_dues d
           JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
           WHERE d.organization_id = ?
           GROUP BY fp.id, fp.name
           ORDER BY collected DESC`,
          [orgId]
        ),
      ]);

      res.json({
        stats: {
          dailyCollection: Number(dailyRow?.total ?? 0),
          monthlyCollection: Number(monthlyRow?.total ?? 0),
          totalPendingDues: Number(duesRow?.total_due ?? 0),
          totalWaivedOrDiscount: Number(duesRow?.total_waived ?? 0),
          paidStudentCount: Number(paidStudentsRow?.count ?? 0),
          dueStudentCount: Number(dueStudentsRow?.count ?? 0),
          cashTotal: Number(cashRow?.total ?? 0),
          onlineTotal: Number(onlineRow?.total ?? 0),
        },
        byClass,
        byPurpose,
      });
    } catch (err) {
      console.error('Finance overview failed:', err);
      res.status(500).json({ error: 'Failed to load financial overview.' });
    }
  });

  // =========================================================================
  // FEE PURPOSES & STRUCTURES
  // =========================================================================

  app.get('/api/org/fee-purposes', requireAuth, requireRole(STAFF_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const purposes = await queryAll('SELECT * FROM fee_purposes WHERE organization_id = ? ORDER BY id DESC', [orgId]);
      res.json({ purposes });
    } catch (err) {
      console.error('List fee purposes failed:', err);
      res.status(500).json({ error: 'Failed to load fee purposes.' });
    }
  });

  app.post('/api/org/fee-purposes', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const name = sanitizeText(req.body?.name, 100);
      const code = sanitizeText(req.body?.code, 30).toUpperCase();
      const description = sanitizeText(req.body?.description, 240);
      const frequency = ['monthly', 'one_time', 'term', 'yearly'].includes(req.body?.frequency) ? req.body.frequency : 'monthly';
      const isMandatory = req.body?.isMandatory === false ? 0 : 1;

      if (!name || !code) {
        res.status(400).json({ error: 'Fee purpose name and code are required.' });
        return;
      }

      const dup = await queryOne('SELECT id FROM fee_purposes WHERE organization_id = ? AND code = ?', [orgId, code]);
      if (dup) {
        res.status(409).json({ error: 'Fee purpose code already exists.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO fee_purposes (organization_id, name, code, description, frequency, is_mandatory, status)
         VALUES (?, ?, ?, ?, ?, ?, 'active')`,
        [orgId, name, code, description, frequency, isMandatory]
      );
      res.status(201).json({ purpose: await queryOne('SELECT * FROM fee_purposes WHERE id = ?', [info.lastInsertRowid]), message: 'Fee purpose created.' });
    } catch (err) {
      console.error('Create fee purpose failed:', err);
      res.status(500).json({ error: 'Failed to create fee purpose.' });
    }
  });

  app.patch('/api/org/fee-purposes/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>('SELECT * FROM fee_purposes WHERE id = ? AND organization_id = ?', [id, orgId]);
      if (!existing) {
        res.status(404).json({ error: 'Fee purpose not found.' });
        return;
      }
      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 100) : String(existing.name);
      const status = req.body?.status === 'inactive' || req.body?.status === 'active' ? req.body.status : String(existing.status);
      await execSql('UPDATE fee_purposes SET name = ?, status = ? WHERE id = ? AND organization_id = ?', [name, status, id, orgId]);
      res.json({ message: 'Fee purpose updated.' });
    } catch (err) {
      console.error('Update fee purpose failed:', err);
      res.status(500).json({ error: 'Failed to update fee purpose.' });
    }
  });

  app.get('/api/org/fee-structures', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const structures = await queryAll(
        `SELECT fs.*, c.name as class_name, fp.name as purpose_name, fp.code as purpose_code, fp.frequency, s.name as session_name
         FROM fee_structures fs
         JOIN classes c ON c.id = fs.class_id
         JOIN fee_purposes fp ON fp.id = fs.fee_purpose_id
         JOIN academic_sessions s ON s.id = fs.session_id
         WHERE fs.organization_id = ?
         ORDER BY c.class_order ASC, fp.name ASC`,
        [orgId]
      );
      res.json({ structures });
    } catch (err) {
      console.error('List fee structures failed:', err);
      res.status(500).json({ error: 'Failed to load fee structures.' });
    }
  });

  app.post('/api/org/fee-structures', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = Number(req.body?.sessionId);
      const classId = Number(req.body?.classId);
      const feePurposeId = Number(req.body?.feePurposeId);
      const amount = Number(req.body?.amount);
      const dueDate = sanitizeText(req.body?.dueDate, 20);
      const lateFee = Number(req.body?.lateFee ?? 0);

      if (!sessionId || !classId || !feePurposeId || !Number.isFinite(amount) || amount < 0) {
        res.status(400).json({ error: 'Valid session, class, fee purpose, and non-negative amount are required.' });
        return;
      }

      const [ses, cls, fp] = await Promise.all([
        queryOne('SELECT id FROM academic_sessions WHERE id = ? AND organization_id = ?', [sessionId, orgId]),
        queryOne('SELECT id FROM classes WHERE id = ? AND organization_id = ?', [classId, orgId]),
        queryOne('SELECT id FROM fee_purposes WHERE id = ? AND organization_id = ?', [feePurposeId, orgId]),
      ]);
      if (!ses || !cls || !fp) {
        res.status(403).json({ error: 'Session, class, and fee purpose must belong to your institution.' });
        return;
      }

      await execSql(
        `INSERT INTO fee_structures (organization_id, session_id, class_id, fee_purpose_id, amount, due_date, late_fee)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(organization_id, session_id, class_id, fee_purpose_id) DO UPDATE SET
           amount = excluded.amount,
           due_date = excluded.due_date,
           late_fee = excluded.late_fee`,
        [orgId, sessionId, classId, feePurposeId, amount, dueDate, lateFee]
      );

      res.status(201).json({ message: 'Fee structure saved.' });
    } catch (err) {
      console.error('Save fee structure failed:', err);
      res.status(500).json({ error: 'Failed to save fee structure.' });
    }
  });

  app.delete('/api/org/fee-structures/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      await execSql('DELETE FROM fee_structures WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Fee structure deleted.' });
    } catch (err) {
      console.error('Delete fee structure failed:', err);
      res.status(500).json({ error: 'Failed to delete fee structure.' });
    }
  });

  // =========================================================================
  // STUDENT DUES GENERATION, ADJUSTMENTS & MANUAL CASH PAYMENTS
  // =========================================================================

  app.get('/api/org/dues', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const classId = req.query.classId ? Number(req.query.classId) : null;
      const status = sanitizeText(req.query.status, 20);
      const billingPeriod = sanitizeText(req.query.billingPeriod, 40);
      const search = sanitizeText(req.query.search, 120).toLowerCase();

      let whereClause = 'WHERE d.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (classId) {
        whereClause += ' AND d.class_id = ?';
        params.push(classId);
      }
      if (status && ['due', 'partial', 'paid', 'waived'].includes(status)) {
        whereClause += ' AND d.status = ?';
        params.push(status);
      }
      if (billingPeriod) {
        whereClause += ' AND d.billing_period = ?';
        params.push(billingPeriod);
      }
      if (search) {
        whereClause += " AND (LOWER(u.full_name) LIKE ? OR LOWER(COALESCE(sp.student_code, '')) LIKE ? OR LOWER(fp.name) LIKE ?)";
        const like = `%${search}%`;
        params.push(like, like, like);
      }

      const dues = await queryAll(
        `SELECT d.*, u.full_name as student_name, sp.student_code, sp.roll_number,
                c.name as class_name, fp.name as fee_name, fp.code as fee_code, ses.name as session_name
         FROM student_fee_dues d
         JOIN users u ON u.id = d.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         JOIN classes c ON c.id = d.class_id
         JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
         JOIN academic_sessions ses ON ses.id = d.session_id
         ${whereClause}
         ORDER BY d.id DESC
         LIMIT 250`,
        params
      );

      res.json({ dues });
    } catch (err) {
      console.error('List dues failed:', err);
      res.status(500).json({ error: 'Failed to load student dues.' });
    }
  });

  app.post('/api/org/dues/generate', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const sessionId = Number(req.body?.sessionId);
      const billingPeriod = sanitizeText(req.body?.billingPeriod, 40);
      const classId = req.body?.classId ? Number(req.body.classId) : null;
      const feePurposeId = req.body?.feePurposeId ? Number(req.body.feePurposeId) : null;
      const studentUserId = req.body?.studentUserId ? Number(req.body.studentUserId) : null;

      if (!sessionId || !billingPeriod) {
        res.status(400).json({ error: 'Academic session and billing period (e.g. 2026-04) are required.' });
        return;
      }

      let fsQuery = 'SELECT * FROM fee_structures WHERE organization_id = ? AND session_id = ?';
      const fsParams: Array<string | number> = [orgId, sessionId];
      if (classId) {
        fsQuery += ' AND class_id = ?';
        fsParams.push(classId);
      }
      if (feePurposeId) {
        fsQuery += ' AND fee_purpose_id = ?';
        fsParams.push(feePurposeId);
      }

      const structures = await queryAll<{
        class_id: number;
        fee_purpose_id: number;
        amount: number;
        due_date: string;
        late_fee: number;
      }>(fsQuery, fsParams);

      if (structures.length === 0) {
        res.status(400).json({ error: 'No matching class fee structures configured for this session.' });
        return;
      }

      let createdCount = 0;
      let skippedCount = 0;

      await withTransaction(async (tx) => {
        for (const st of structures) {
          let studentsQuery = `SELECT sp.user_id FROM student_profiles sp
                               JOIN users u ON u.id = sp.user_id
                               WHERE sp.organization_id = ? AND sp.class_id = ? AND u.status = 'active'`;
          const sParams: Array<string | number> = [orgId, st.class_id];
          if (studentUserId) {
            studentsQuery += ' AND sp.user_id = ?';
            sParams.push(studentUserId);
          }
          const students = await queryAll<{ user_id: number }>(studentsQuery, sParams, tx);

          for (const student of students) {
            const info = await execSql(
              `INSERT OR IGNORE INTO student_fee_dues (
                 organization_id, student_user_id, session_id, class_id, fee_purpose_id,
                 billing_period, amount, discount_amount, late_fee, paid_amount, status, due_date
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 'due', ?)`,
              [
                orgId,
                student.user_id,
                sessionId,
                st.class_id,
                st.fee_purpose_id,
                billingPeriod,
                st.amount,
                st.late_fee,
                st.due_date || '',
              ],
              tx
            );
            if (info.rowsAffected > 0) createdCount++;
            else skippedCount++;
          }
        }
      });

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: 'Generated Monthly Fee Dues',
        module: 'Finance',
        details: `Period ${billingPeriod}: ${createdCount} created, ${skippedCount} skipped`,
      });

      res.status(201).json({
        createdCount,
        skippedCount,
        message: `Generated ${createdCount} fee due records (${skippedCount} existing duplicates prevented).`,
      });
    } catch (err) {
      console.error('Generate dues failed:', err);
      res.status(500).json({ error: 'Failed to generate fee dues.' });
    }
  });

  app.patch('/api/org/dues/:id/adjust', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const dueId = Number(req.params.id);
      const due = await queryOne<{
        id: number;
        student_user_id: number;
        amount: number;
        discount_amount: number;
        late_fee: number;
        paid_amount: number;
        status: string;
      }>('SELECT * FROM student_fee_dues WHERE id = ? AND organization_id = ?', [dueId, orgId]);

      if (!due) {
        res.status(404).json({ error: 'Fee due record not found.' });
        return;
      }

      const discountAmount = req.body?.discountAmount !== undefined ? Number(req.body.discountAmount) : Number(due.discount_amount);
      const lateFee = req.body?.lateFee !== undefined ? Number(req.body.lateFee) : Number(due.late_fee);
      const waive = Boolean(req.body?.waive);
      const reason = sanitizeText(req.body?.reason, 180) || 'Accountant fee adjustment';

      if (discountAmount < 0 || lateFee < 0 || discountAmount > Number(due.amount) + lateFee) {
        res.status(400).json({ error: 'Invalid discount or late fee amount.' });
        return;
      }

      const netPayable = Math.max(0, Number(due.amount) - discountAmount + lateFee);
      let nextStatus = due.status;
      if (waive) {
        nextStatus = 'waived';
      } else if (Number(due.paid_amount) >= netPayable) {
        nextStatus = 'paid';
      } else if (Number(due.paid_amount) > 0) {
        nextStatus = 'partial';
      } else {
        nextStatus = 'due';
      }

      await withTransaction(async (tx) => {
        await execSql(
          'UPDATE student_fee_dues SET discount_amount = ?, late_fee = ?, status = ? WHERE id = ? AND organization_id = ?',
          [discountAmount, lateFee, nextStatus, dueId, orgId],
          tx
        );

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Fee',
          entityType: 'StudentFeeDue',
          entityId: dueId,
          fieldName: waive ? 'waived' : 'discount_or_late_fee',
          previousValue: `disc:${due.discount_amount},late:${due.late_fee},status:${due.status}`,
          newValue: `disc:${discountAmount},late:${lateFee},status:${nextStatus}`,
          reason,
          ipAddress: getClientIp(req),
        }, tx);
      });

      res.json({ message: 'Fee adjustment saved and audited.' });
    } catch (err) {
      console.error('Adjust due failed:', err);
      res.status(500).json({ error: 'Failed to adjust fee due.' });
    }
  });

  app.post('/api/org/payments/cash', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const studentUserId = Number(req.body?.studentUserId);
      const dueIds = Array.isArray(req.body?.dueIds) ? req.body.dueIds.map(Number).filter(Boolean) : [];
      const rawPurposeItems = Array.isArray(req.body?.purposeItems) ? req.body.purposeItems : [];
      const customAmount = req.body?.payAmount !== undefined ? Number(req.body.payAmount) : null;
      const notes = sanitizeText(req.body?.notes, 200);
      const paymentMethod = req.body?.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash';
      const bankAccountId = req.body?.bankAccountId ? Number(req.body.bankAccountId) : null;
      const gatewayTxnId = sanitizeText(req.body?.gatewayTxnId, 80);

      if (!studentUserId || (dueIds.length === 0 && rawPurposeItems.length === 0)) {
        res.status(400).json({ error: 'Student and at least one payment purpose or fee due must be selected.' });
        return;
      }

      const targetStudent = await queryOne<{ id: number; full_name: string }>(
        `SELECT u.id, u.full_name
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id AND r.name = 'student'
         WHERE u.id = ? AND u.organization_id = ?`,
        [studentUserId, orgId]
      );
      if (!targetStudent) {
        res.status(404).json({ error: 'Selected student not found in this institution.' });
        return;
      }

      if (paymentMethod === 'bank_transfer' && bankAccountId) {
        const bank = await queryOne(
          'SELECT id FROM bank_accounts WHERE id = ? AND organization_id = ?',
          [bankAccountId, orgId]
        );
        if (!bank) {
          res.status(403).json({ error: 'Selected bank account does not belong to your institution.' });
          return;
        }
      }

      const result = await withTransaction(async (tx) => {
        const internalTxnId = generateTxnId();
        const invoiceNumber = generateInvoiceNumber();

        if (rawPurposeItems.length > 0) {
          interface PurposeItemInput {
            feePurposeId: number;
            dueId: number | null;
            amount: number;
            billingPeriod: string;
          }

          const parsedItems: PurposeItemInput[] = [];
          for (const raw of rawPurposeItems) {
            const feePurposeId = Number(raw?.feePurposeId);
            const dueId = raw?.dueId ? Number(raw.dueId) : null;
            const amount = Number(raw?.amount);
            const billingPeriod = sanitizeText(raw?.billingPeriod, 40);
            if (!Number.isInteger(feePurposeId) || feePurposeId <= 0 || !Number.isFinite(amount) || amount <= 0) {
              throw new Error('INVALID_PURPOSE_ITEM');
            }
            parsedItems.push({
              feePurposeId,
              dueId: dueId && Number.isInteger(dueId) && dueId > 0 ? dueId : null,
              amount: Math.round(amount * 100) / 100,
              billingPeriod,
            });
          }

          const purposeIds = [...new Set(parsedItems.map((p) => p.feePurposeId))];
          const pl = purposeIds.map(() => '?').join(',');
          const validPurposes = await queryAll<{ id: number; name: string }>(
            `SELECT id, name FROM fee_purposes WHERE organization_id = ? AND status = 'active' AND id IN (${pl})`,
            [orgId, ...purposeIds],
            tx
          );
          const purposeMap = new Map(validPurposes.map((p) => [Number(p.id), p.name]));
          for (const item of parsedItems) {
            if (!purposeMap.has(item.feePurposeId)) {
              throw new Error('INVALID_PURPOSE_ITEM');
            }
          }

          const grandTotal = Math.round(parsedItems.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
          if (grandTotal <= 0) {
            throw new Error('ZERO_PAYMENT');
          }

          const [studentProfile, activeSession, fallbackSession, fallbackClass] = await Promise.all([
            queryOne<{ class_id: number | null }>(
              'SELECT class_id FROM student_profiles WHERE user_id = ? AND organization_id = ?',
              [studentUserId, orgId],
              tx
            ),
            queryOne<{ id: number }>(
              "SELECT id FROM academic_sessions WHERE organization_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1",
              [orgId],
              tx
            ),
            queryOne<{ id: number }>(
              'SELECT id FROM academic_sessions WHERE organization_id = ? ORDER BY id DESC LIMIT 1',
              [orgId],
              tx
            ),
            queryOne<{ id: number }>(
              'SELECT id FROM classes WHERE organization_id = ? ORDER BY class_order ASC, id ASC LIMIT 1',
              [orgId],
              tx
            ),
          ]);

          const sessionId = activeSession?.id ?? fallbackSession?.id ?? null;
          const classId = studentProfile?.class_id ?? fallbackClass?.id ?? null;

          const txnRes = await execSql(
            `INSERT INTO payment_transactions (
               organization_id, student_user_id, internal_txn_id, gateway_txn_id,
               invoice_number, payment_method, bank_account_id, total_amount, status, collected_by_user_id, notes
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?)`,
            [
              orgId,
              studentUserId,
              internalTxnId,
              gatewayTxnId,
              invoiceNumber,
              paymentMethod,
              paymentMethod === 'bank_transfer' ? bankAccountId : null,
              grandTotal,
              req.user!.id,
              notes,
            ],
            tx
          );
          const txnId = txnRes.lastInsertRowid;

          const itemSummaries: string[] = [];
          for (let idx = 0; idx < parsedItems.length; idx++) {
            const item = parsedItems[idx];
            let targetDueId = item.dueId;

            if (targetDueId) {
              const due = await queryOne<{
                id: number;
                fee_purpose_id: number;
                amount: number;
                discount_amount: number;
                late_fee: number;
                paid_amount: number;
                status: string;
              }>(
                `SELECT id, fee_purpose_id, amount, discount_amount, late_fee, paid_amount, status
                 FROM student_fee_dues
                 WHERE id = ? AND organization_id = ? AND student_user_id = ? AND status IN ('due', 'partial')`,
                [targetDueId, orgId, studentUserId],
                tx
              );
              if (!due) {
                throw new Error('NO_PAYABLE_DUES');
              }
              const net = Math.max(0, Number(due.amount) - Number(due.discount_amount) + Number(due.late_fee));
              const newPaid = Number(due.paid_amount) + item.amount;
              const nextStatus = newPaid >= net ? 'paid' : 'partial';
              const nextAmount = newPaid > net ? Number(due.amount) + (newPaid - net) : Number(due.amount);

              await execSql(
                'UPDATE student_fee_dues SET amount = ?, paid_amount = ?, status = ? WHERE id = ? AND organization_id = ?',
                [nextAmount, newPaid, nextStatus, targetDueId, orgId],
                tx
              );
            } else {
              if (!sessionId || !classId) {
                throw new Error('NO_CLASS_OR_SESSION');
              }
              const basePeriod = item.billingPeriod || getTodayIsoDate().slice(0, 7);
              const existingSamePeriod = await queryOne<{ id: number }>(
                `SELECT id FROM student_fee_dues
                 WHERE organization_id = ? AND student_user_id = ? AND fee_purpose_id = ? AND billing_period = ?`,
                [orgId, studentUserId, item.feePurposeId, basePeriod],
                tx
              );
              const finalPeriod = existingSamePeriod ? `${basePeriod} (${internalTxnId}-${idx + 1})` : basePeriod;

              const newDue = await execSql(
                `INSERT INTO student_fee_dues (
                   organization_id, student_user_id, session_id, class_id, fee_purpose_id,
                   billing_period, amount, discount_amount, late_fee, paid_amount, status, due_date
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'paid', ?)`,
                [orgId, studentUserId, sessionId, classId, item.feePurposeId, finalPeriod, item.amount, item.amount, getTodayIsoDate()],
                tx
              );
              targetDueId = newDue.lastInsertRowid;
            }

            await execSql(
              'INSERT INTO payment_items (transaction_id, fee_due_id, amount) VALUES (?, ?, ?)',
              [txnId, targetDueId, item.amount],
              tx
            );
            itemSummaries.push(`${purposeMap.get(item.feePurposeId)}: ${item.amount}`);
          }

          await upsertLedgerForPaymentTransaction(tx, {
            organizationId: orgId,
            transactionId: txnId,
            entryDate: getTodayIsoDate(),
            invoiceNumber,
            studentName: targetStudent.full_name,
            paymentMethod,
            amount: grandTotal,
            status: 'paid',
            notes: itemSummaries.join('; '),
            actorUserId: req.user!.id,
          });

          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'PAYMENT',
              module: 'Payment',
              entityType: 'PaymentTransaction',
              entityId: internalTxnId,
              entityLabel: invoiceNumber,
              fieldName: paymentMethod === 'bank_transfer' ? 'bank_counter_collection' : 'cash_collection',
              previousValue: '',
              newValue: `BDT ${grandTotal} [${itemSummaries.join('; ')}]`,
              reason: notes || (paymentMethod === 'bank_transfer' ? 'Recorded bank deposit payment' : 'Counter cash collection'),
              ipAddress: getClientIp(req),
            },
            tx
          );

          return { txnId, internalTxnId, invoiceNumber, totalAmount: grandTotal };
        }

        // Legacy batch dueIds mode
        const pl = dueIds.map(() => '?').join(',');
        const dues = await queryAll<{
          id: number;
          amount: number;
          discount_amount: number;
          late_fee: number;
          paid_amount: number;
          status: string;
        }>(
          `SELECT id, amount, discount_amount, late_fee, paid_amount, status
           FROM student_fee_dues
           WHERE organization_id = ? AND student_user_id = ? AND id IN (${pl}) AND status IN ('due', 'partial')`,
          [orgId, studentUserId, ...dueIds],
          tx
        );

        if (dues.length === 0) {
          throw new Error('NO_PAYABLE_DUES');
        }

        const allocations: Array<{ dueId: number; applyAmount: number; newPaid: number; nextStatus: string }> = [];
        let totalRemaining = 0;
        for (const d of dues) {
          const rem = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount));
          totalRemaining += rem;
        }

        let budget = customAmount !== null && customAmount > 0 ? Math.min(customAmount, totalRemaining) : totalRemaining;
        let actualTotal = 0;

        for (const d of dues) {
          if (budget <= 0) break;
          const net = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee));
          const rem = Math.max(0, net - Number(d.paid_amount));
          if (rem <= 0) continue;
          const apply = Math.min(budget, rem);
          budget -= apply;
          actualTotal += apply;
          const newPaid = Number(d.paid_amount) + apply;
          const nextStatus = newPaid >= net ? 'paid' : 'partial';
          allocations.push({ dueId: Number(d.id), applyAmount: apply, newPaid, nextStatus });
        }

        if (actualTotal <= 0) {
          throw new Error('ZERO_PAYMENT');
        }

        const txnRes = await execSql(
          `INSERT INTO payment_transactions (
             organization_id, student_user_id, internal_txn_id, gateway_txn_id,
             invoice_number, payment_method, bank_account_id, total_amount, status, collected_by_user_id, notes
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?)`,
          [
            orgId,
            studentUserId,
            internalTxnId,
            gatewayTxnId,
            invoiceNumber,
            paymentMethod,
            paymentMethod === 'bank_transfer' ? bankAccountId : null,
            actualTotal,
            req.user!.id,
            notes,
          ],
          tx
        );
        const txnId = txnRes.lastInsertRowid;

        for (const alloc of allocations) {
          await execSql(
            'INSERT INTO payment_items (transaction_id, fee_due_id, amount) VALUES (?, ?, ?)',
            [txnId, alloc.dueId, alloc.applyAmount],
            tx
          );
          await execSql(
            'UPDATE student_fee_dues SET paid_amount = ?, status = ? WHERE id = ? AND organization_id = ?',
            [alloc.newPaid, alloc.nextStatus, alloc.dueId, orgId],
            tx
          );
        }

        await upsertLedgerForPaymentTransaction(tx, {
          organizationId: orgId,
          transactionId: txnId,
          entryDate: getTodayIsoDate(),
          invoiceNumber,
          studentName: targetStudent.full_name,
          paymentMethod,
          amount: actualTotal,
          status: 'paid',
          notes: notes || `Counter collection (${invoiceNumber})`,
          actorUserId: req.user!.id,
        });

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'PAYMENT',
          module: 'Payment',
          entityType: 'PaymentTransaction',
          entityId: internalTxnId,
          entityLabel: invoiceNumber,
          fieldName: paymentMethod === 'bank_transfer' ? 'bank_counter_collection' : 'cash_collection',
          previousValue: '',
          newValue: `BDT ${actualTotal}`,
          reason: notes || (paymentMethod === 'bank_transfer' ? 'Recorded bank deposit payment' : 'Counter cash payment'),
          ipAddress: getClientIp(req),
        }, tx);

        return { txnId, internalTxnId, invoiceNumber, totalAmount: actualTotal };
      });

      res.status(201).json({
        ...result,
        message: `${paymentMethod === 'bank_transfer' ? 'Bank deposit' : 'Cash'} payment recorded (${result.invoiceNumber}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'NO_PAYABLE_DUES' || msg === 'ZERO_PAYMENT' || msg === 'INVALID_PURPOSE_ITEM') {
        res.status(400).json({ error: 'Selected payment purposes or fee dues are invalid or already paid.' });
        return;
      }
      if (msg === 'NO_CLASS_OR_SESSION') {
        res.status(400).json({ error: 'Create an active academic session and class before recording direct counter fees.' });
        return;
      }
      console.error('Cash payment failed:', err);
      res.status(500).json({ error: 'Failed to record payment.' });
    }
  });

  // =========================================================================
  // STUDENT / GUARDIAN ONLINE & BANK PAYMENTS + INVOICES
  // =========================================================================

  app.get('/api/payments/my-dues', requireAuth, requireRole(['student', 'guardian']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;

      let studentIds: number[] = [];
      if (hasRole(req.user, 'student')) {
        studentIds.push(req.user!.id);
      }
      if (hasRole(req.user, 'guardian')) {
        const links = await queryAll<{ student_user_id: number }>(
          'SELECT student_user_id FROM guardian_links WHERE guardian_user_id = ? AND organization_id = ? AND can_view_payments = 1',
          [req.user!.id, orgId]
        );
        studentIds.push(...links.map((l) => Number(l.student_user_id)));
      }
      studentIds = Array.from(new Set(studentIds));

      const [settingsRow, gateways, bankAccounts] = await Promise.all([
        queryOne<{
          payment_mode: string | null;
          allow_online_payments: number | null;
          allow_bank_transfers: number | null;
          finance_notes: string | null;
        }>(
          'SELECT payment_mode, allow_online_payments, allow_bank_transfers, finance_notes FROM institution_settings WHERE organization_id = ?',
          [orgId]
        ),
        queryAll(
          `SELECT id, provider, custom_provider_name, merchant_name, merchant_id, account_number, mode, status, notes
           FROM payment_gateway_configs
           WHERE organization_id = ? AND status = 'active'`,
          [orgId]
        ),
        queryAll(
          `SELECT id, bank_name, branch_name, account_title, account_number, routing_number, swift_code, iban, notes, status
           FROM bank_accounts
           WHERE organization_id = ? AND status = 'active'
           ORDER BY id ASC`,
          [orgId]
        ),
      ]);

      const financeConfig = {
        paymentMode: settingsRow?.payment_mode === 'manual_cash_only' ? 'manual_cash_only' : 'flexible',
        allowOnlinePayments: settingsRow ? Number(settingsRow.allow_online_payments ?? 1) === 1 : true,
        allowBankTransfers: settingsRow ? Number(settingsRow.allow_bank_transfers ?? 1) === 1 : true,
        financeNotes: settingsRow?.finance_notes || '',
      };

      if (studentIds.length === 0) {
        res.json({ dues: [], transactions: [], gateways, bankAccounts, financeConfig });
        return;
      }

      const pl = studentIds.map(() => '?').join(',');
      const [dues, transactions] = await Promise.all([
        queryAll(
          `SELECT d.*, u.full_name as student_name, sp.student_code, c.name as class_name, fp.name as fee_name, fp.code as fee_code
           FROM student_fee_dues d
           JOIN users u ON u.id = d.student_user_id
           LEFT JOIN student_profiles sp ON sp.user_id = u.id
           JOIN classes c ON c.id = d.class_id
           JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
           WHERE d.organization_id = ? AND d.student_user_id IN (${pl})
           ORDER BY d.id DESC`,
          [orgId, ...studentIds]
        ),
        queryAll(
          `SELECT pt.*, u.full_name as student_name, ba.bank_name, ba.account_number as bank_account_number
           FROM payment_transactions pt
           JOIN users u ON u.id = pt.student_user_id
           LEFT JOIN bank_accounts ba ON ba.id = pt.bank_account_id
           WHERE pt.organization_id = ? AND pt.student_user_id IN (${pl})
           ORDER BY pt.id DESC`,
          [orgId, ...studentIds]
        ),
      ]);

      res.json({ dues, transactions, gateways, bankAccounts, financeConfig });
    } catch (err) {
      console.error('My dues failed:', err);
      res.status(500).json({ error: 'Failed to load fee dues.' });
    }
  });

  app.post('/api/payments/online/initiate', requireAuth, requireRole(['student', 'guardian']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const paymentMethod = sanitizeText(req.body?.paymentMethod, 30);
      const dueIds = Array.isArray(req.body?.dueIds) ? req.body.dueIds.map(Number).filter(Boolean) : [];
      const requestedStudentId = req.body?.studentUserId ? Number(req.body.studentUserId) : req.user!.id;
      const bankAccountId = req.body?.bankAccountId ? Number(req.body.bankAccountId) : null;
      const bankReference = sanitizeText(req.body?.gatewayTxnId, 80);
      const payerNotes = sanitizeText(req.body?.notes, 240);

      const allowedMethods = ['bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'other_mfs', 'bank_transfer'];
      if (!allowedMethods.includes(paymentMethod) || dueIds.length === 0) {
        res.status(400).json({ error: 'Valid payment method and fee dues are required.' });
        return;
      }

      const settings = await queryOne<{
        payment_mode: string | null;
        allow_online_payments: number | null;
        allow_bank_transfers: number | null;
      }>(
        'SELECT payment_mode, allow_online_payments, allow_bank_transfers FROM institution_settings WHERE organization_id = ?',
        [orgId]
      );

      if (settings?.payment_mode === 'manual_cash_only') {
        res.status(400).json({ error: 'This institution manages all fee transactions manually via cash payments.' });
        return;
      }

      const isStudent = hasRole(req.user, 'student');
      const isGuardian = hasRole(req.user, 'guardian');
      const targetStudentId = isStudent && (!isGuardian || requestedStudentId === req.user!.id) ? req.user!.id : requestedStudentId;
      if (targetStudentId !== req.user!.id) {
        if (!isGuardian) {
          res.status(403).json({ error: 'Forbidden: Cannot pay fees for another student.' });
          return;
        }
        const link = await queryOne(
          'SELECT id FROM guardian_links WHERE guardian_user_id = ? AND student_user_id = ? AND organization_id = ? AND can_view_payments = 1',
          [req.user!.id, targetStudentId, orgId]
        );
        if (!link) {
          res.status(403).json({ error: 'Forbidden: Payment permission not enabled for this student.' });
          return;
        }
      }

      let merchantName = 'Institution Account';
      let customProviderName = '';
      let accountNumber = '';
      let gatewayNotes = '';
      let gatewayMode = 'sandbox';
      let bankInfo: Record<string, unknown> | null = null;

      if (paymentMethod === 'bank_transfer') {
        if (settings && Number(settings.allow_bank_transfers ?? 1) !== 1) {
          res.status(400).json({ error: 'Bank transfer payments are currently disabled for this institution.' });
          return;
        }
        if (!bankAccountId) {
          res.status(400).json({ error: 'Please select a destination bank account.' });
          return;
        }
        const bank = await queryOne<Record<string, unknown>>(
          `SELECT id, bank_name, branch_name, account_title, account_number, routing_number, swift_code, iban, notes
           FROM bank_accounts
           WHERE id = ? AND organization_id = ? AND status = 'active'`,
          [bankAccountId, orgId]
        );
        if (!bank) {
          res.status(400).json({ error: 'Selected bank account is not active or not found.' });
          return;
        }
        bankInfo = bank;
        merchantName = `${bank.bank_name} — ${bank.account_title}`;
        accountNumber = String(bank.account_number || '');
        gatewayNotes = String(bank.notes || '');
        gatewayMode = 'bank';
      } else {
        if (settings && Number(settings.allow_online_payments ?? 1) !== 1) {
          res.status(400).json({ error: 'Online mobile banking payments are disabled for this institution.' });
          return;
        }
        const gw = await queryOne<{
          mode: string;
          status: string;
          merchant_name: string;
          custom_provider_name: string;
          account_number: string;
          notes: string;
        }>(
          `SELECT mode, status, merchant_name, custom_provider_name, account_number, notes
           FROM payment_gateway_configs
           WHERE organization_id = ? AND provider = ? AND status = 'active'`,
          [orgId, paymentMethod]
        );
        if (!gw) {
          res.status(400).json({ error: 'Selected payment gateway is not enabled by this institution.' });
          return;
        }
        gatewayMode = gw.mode || 'sandbox';
        merchantName = gw.merchant_name || 'Institution Merchant Wallet';
        customProviderName = gw.custom_provider_name || '';
        accountNumber = gw.account_number || '';
        gatewayNotes = gw.notes || '';
      }

      const initiated = await withTransaction(async (tx) => {
        const pl = dueIds.map(() => '?').join(',');
        const dues = await queryAll<{
          id: number;
          amount: number;
          discount_amount: number;
          late_fee: number;
          paid_amount: number;
        }>(
          `SELECT id, amount, discount_amount, late_fee, paid_amount
           FROM student_fee_dues
           WHERE organization_id = ? AND student_user_id = ? AND id IN (${pl}) AND status IN ('due', 'partial')`,
          [orgId, targetStudentId, ...dueIds],
          tx
        );

        if (dues.length === 0) {
          throw new Error('NO_PAYABLE_DUES');
        }

        let serverPayableTotal = 0;
        const items: Array<{ dueId: number; rem: number }> = [];
        for (const d of dues) {
          const rem = Math.max(0, Number(d.amount) - Number(d.discount_amount) + Number(d.late_fee) - Number(d.paid_amount));
          if (rem > 0) {
            serverPayableTotal += rem;
            items.push({ dueId: Number(d.id), rem });
          }
        }
        if (serverPayableTotal <= 0) throw new Error('NO_PAYABLE_DUES');

        const internalTxnId = generateTxnId();
        const invoiceNumber = generateInvoiceNumber();
        const label = paymentMethod === 'other_mfs' && customProviderName
          ? customProviderName
          : paymentMethod === 'bank_transfer'
            ? `Bank Transfer (${String(bankInfo?.bank_name || '')})`
            : paymentMethod.toUpperCase();

        const noteText = paymentMethod === 'bank_transfer'
          ? [payerNotes || `Bank deposit submitted to ${String(bankInfo?.bank_name || '')}`, bankReference ? `Ref: ${bankReference}` : ''].filter(Boolean).join(' · ')
          : `Online ${label} checkout (${gatewayMode})`;

        const txnRes = await execSql(
          `INSERT INTO payment_transactions (
             organization_id, student_user_id, internal_txn_id, gateway_txn_id,
             invoice_number, payment_method, bank_account_id, total_amount, status, notes
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
          [
            orgId,
            targetStudentId,
            internalTxnId,
            paymentMethod === 'bank_transfer' ? bankReference : '',
            invoiceNumber,
            paymentMethod,
            paymentMethod === 'bank_transfer' ? bankAccountId : null,
            serverPayableTotal,
            noteText,
          ],
          tx
        );
        const txnId = txnRes.lastInsertRowid;

        for (const item of items) {
          await execSql('INSERT INTO payment_items (transaction_id, fee_due_id, amount) VALUES (?, ?, ?)', [txnId, item.dueId, item.rem], tx);
        }

        return {
          transactionId: txnId,
          internalTxnId,
          invoiceNumber,
          payableAmount: serverPayableTotal,
          paymentMethod,
          customProviderName,
          gatewayMode,
          merchantName,
          accountNumber,
          gatewayNotes,
          bankAccount: bankInfo,
          requiresManualVerification: paymentMethod === 'bank_transfer',
        };
      });

      res.status(201).json(initiated);
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_PAYABLE_DUES') {
        res.status(400).json({ error: 'No unpaid dues selected.' });
        return;
      }
      console.error('Online payment initiate failed:', err);
      res.status(500).json({ error: 'Failed to initiate payment.' });
    }
  });

  app.post('/api/payments/online/verify', requireAuth, requireRole([...FINANCE_ROLES, 'student', 'guardian']), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const transactionId = Number(req.body?.transactionId);
      const gatewayTxnId = sanitizeText(req.body?.gatewayTxnId, 80) || `GW-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      if (!transactionId) {
        res.status(400).json({ error: 'Transaction ID is required.' });
        return;
      }

      const txn = await queryOne<{
        id: number;
        student_user_id: number;
        internal_txn_id: string;
        invoice_number: string;
        payment_method: string;
        total_amount: number;
        status: string;
      }>('SELECT * FROM payment_transactions WHERE id = ? AND organization_id = ?', [transactionId, orgId]);

      if (!txn) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }

      const hasFinanceRole = FINANCE_ROLES.some((r) => hasRole(req.user, r));
      if (txn.payment_method === 'bank_transfer' && !hasFinanceRole) {
        res.status(403).json({ error: 'Bank transfers must be verified by an institution accountant or administrator.' });
        return;
      }

      if (!hasFinanceRole) {
        const ownsAsStudent = hasRole(req.user, 'student') && Number(txn.student_user_id) === req.user!.id;
        if (!ownsAsStudent) {
          if (hasRole(req.user, 'guardian')) {
            const link = await queryOne(
              'SELECT id FROM guardian_links WHERE guardian_user_id = ? AND student_user_id = ? AND organization_id = ?',
              [req.user!.id, txn.student_user_id, orgId]
            );
            if (!link) {
              res.status(403).json({ error: 'Forbidden.' });
              return;
            }
          } else {
            res.status(403).json({ error: 'Forbidden.' });
            return;
          }
        }
      }

      if (txn.status !== 'pending') {
        res.status(409).json({ error: `Transaction already processed with status: ${txn.status}` });
        return;
      }

      await withTransaction(async (tx) => {
        const updateRes = await execSql(
          `UPDATE payment_transactions SET status = 'verified', gateway_txn_id = ?
           WHERE id = ? AND organization_id = ? AND status = 'pending'`,
          [gatewayTxnId, transactionId, orgId],
          tx
        );
        if (updateRes.rowsAffected === 0) {
          throw new Error('ALREADY_PROCESSED');
        }

        const items = await queryAll<{ fee_due_id: number; amount: number }>(
          'SELECT fee_due_id, amount FROM payment_items WHERE transaction_id = ?',
          [transactionId],
          tx
        );

        for (const item of items) {
          const due = await queryOne<{ amount: number; discount_amount: number; late_fee: number; paid_amount: number }>(
            'SELECT amount, discount_amount, late_fee, paid_amount FROM student_fee_dues WHERE id = ? AND organization_id = ?',
            [item.fee_due_id, orgId],
            tx
          );
          if (!due) continue;
          const net = Math.max(0, Number(due.amount) - Number(due.discount_amount) + Number(due.late_fee));
          const newPaid = Number(due.paid_amount) + Number(item.amount);
          const nextStatus = newPaid >= net ? 'paid' : 'partial';
          await execSql(
            'UPDATE student_fee_dues SET paid_amount = ?, status = ? WHERE id = ? AND organization_id = ?',
            [newPaid, nextStatus, item.fee_due_id, orgId],
            tx
          );
        }

        const studentRow = await queryOne<{ full_name: string }>(
          'SELECT full_name FROM users WHERE id = ? AND organization_id = ?',
          [txn.student_user_id, orgId],
          tx
        );

        await upsertLedgerForPaymentTransaction(tx, {
          organizationId: orgId,
          transactionId,
          entryDate: getTodayIsoDate(),
          invoiceNumber: txn.invoice_number,
          studentName: studentRow?.full_name || `Student #${txn.student_user_id}`,
          paymentMethod: txn.payment_method,
          amount: Number(txn.total_amount),
          status: 'verified',
          notes: `${txn.payment_method.toUpperCase()} verified (${gatewayTxnId})`,
          actorUserId: req.user!.id,
        });

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'PAYMENT',
          module: 'Payment',
          entityType: 'PaymentTransaction',
          entityId: txn.internal_txn_id,
          entityLabel: txn.invoice_number,
          fieldName: 'online_verification',
          previousValue: 'pending',
          newValue: `verified:${gatewayTxnId}`,
          reason: `${txn.payment_method.toUpperCase()} payment verified`,
          ipAddress: getClientIp(req),
        }, tx);
      });

      res.json({
        message: 'Payment verified and invoice generated.',
        invoiceNumber: txn.invoice_number,
        internalTxnId: txn.internal_txn_id,
        gatewayTxnId,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_PROCESSED') {
        res.status(409).json({ error: 'Transaction already verified.' });
        return;
      }
      console.error('Online verify failed:', err);
      res.status(500).json({ error: 'Failed to verify payment.' });
    }
  });

  app.post('/api/org/payments/:id/verify-bank', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const transactionId = Number(req.params.id);
      if (!Number.isInteger(transactionId) || transactionId <= 0) {
        res.status(400).json({ error: 'Invalid transaction ID.' });
        return;
      }
      const txn = await queryOne<{
        id: number;
        student_user_id: number;
        internal_txn_id: string;
        gateway_txn_id: string;
        invoice_number: string;
        payment_method: string;
        total_amount: number;
        status: string;
      }>('SELECT * FROM payment_transactions WHERE id = ? AND organization_id = ?', [transactionId, orgId]);

      if (!txn) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }
      if (txn.status !== 'pending') {
        res.status(409).json({ error: `Transaction is already ${txn.status}.` });
        return;
      }

      const bankRef = sanitizeText(req.body?.gatewayTxnId, 80) || txn.gateway_txn_id || `BANK-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      await withTransaction(async (tx) => {
        const upd = await execSql(
          `UPDATE payment_transactions
           SET status = 'verified', gateway_txn_id = ?, collected_by_user_id = ?
           WHERE id = ? AND organization_id = ? AND status = 'pending'`,
          [bankRef, req.user!.id, transactionId, orgId],
          tx
        );
        if (upd.rowsAffected === 0) throw new Error('ALREADY_PROCESSED');

        const items = await queryAll<{ fee_due_id: number; amount: number }>(
          'SELECT fee_due_id, amount FROM payment_items WHERE transaction_id = ?',
          [transactionId],
          tx
        );

        for (const item of items) {
          const due = await queryOne<{ amount: number; discount_amount: number; late_fee: number; paid_amount: number }>(
            'SELECT amount, discount_amount, late_fee, paid_amount FROM student_fee_dues WHERE id = ? AND organization_id = ?',
            [item.fee_due_id, orgId],
            tx
          );
          if (!due) continue;
          const net = Math.max(0, Number(due.amount) - Number(due.discount_amount) + Number(due.late_fee));
          const newPaid = Number(due.paid_amount) + Number(item.amount);
          const nextStatus = newPaid >= net ? 'paid' : 'partial';
          await execSql(
            'UPDATE student_fee_dues SET paid_amount = ?, status = ? WHERE id = ? AND organization_id = ?',
            [newPaid, nextStatus, item.fee_due_id, orgId],
            tx
          );
        }

        const studentRow = await queryOne<{ full_name: string }>(
          'SELECT full_name FROM users WHERE id = ? AND organization_id = ?',
          [txn.student_user_id, orgId],
          tx
        );

        await upsertLedgerForPaymentTransaction(tx, {
          organizationId: orgId,
          transactionId,
          entryDate: getTodayIsoDate(),
          invoiceNumber: txn.invoice_number,
          studentName: studentRow?.full_name || `Student #${txn.student_user_id}`,
          paymentMethod: txn.payment_method,
          amount: Number(txn.total_amount),
          status: 'verified',
          notes: `Bank deposit verified (${bankRef})`,
          actorUserId: req.user!.id,
        });

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'PAYMENT',
          module: 'Payment',
          entityType: 'PaymentTransaction',
          entityId: txn.internal_txn_id,
          entityLabel: txn.invoice_number,
          fieldName: 'bank_verification',
          previousValue: 'pending',
          newValue: `verified:${bankRef}`,
          reason: `${txn.payment_method.toUpperCase()} verified by accountant/admin`,
          ipAddress: getClientIp(req),
        }, tx);
      });

      res.json({ message: `Transaction ${txn.invoice_number} verified.` });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_PROCESSED') {
        res.status(409).json({ error: 'Transaction already processed.' });
        return;
      }
      console.error('Verify bank transfer failed:', err);
      res.status(500).json({ error: 'Failed to verify bank transfer.' });
    }
  });

  app.get('/api/payments/transactions', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const hasFinanceRole = FINANCE_ROLES.some((r) => hasRole(req.user, r));

      let whereClause = 'WHERE pt.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (!hasFinanceRole) {
        const isStudent = hasRole(req.user, 'student');
        const isGuardian = hasRole(req.user, 'guardian');
        if (isStudent && isGuardian) {
          whereClause += ` AND (pt.student_user_id = ? OR pt.student_user_id IN (
            SELECT student_user_id FROM guardian_links WHERE guardian_user_id = ? AND organization_id = ? AND can_view_payments = 1
          ))`;
          params.push(req.user!.id, req.user!.id, orgId);
        } else if (isStudent) {
          whereClause += ' AND pt.student_user_id = ?';
          params.push(req.user!.id);
        } else if (isGuardian) {
          whereClause += ` AND pt.student_user_id IN (
            SELECT student_user_id FROM guardian_links WHERE guardian_user_id = ? AND organization_id = ? AND can_view_payments = 1
          )`;
          params.push(req.user!.id, orgId);
        } else {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
      }

      const transactions = await queryAll(
        `SELECT pt.*, u.full_name as student_name, sp.student_code, c.name as class_name,
                ba.bank_name, ba.account_number as bank_account_number
         FROM payment_transactions pt
         JOIN users u ON u.id = pt.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN classes c ON c.id = sp.class_id
         LEFT JOIN bank_accounts ba ON ba.id = pt.bank_account_id
         ${whereClause}
         ORDER BY pt.id DESC
         LIMIT 200`,
        params
      );
      res.json({ transactions });
    } catch (err) {
      console.error('List transactions failed:', err);
      res.status(500).json({ error: 'Failed to load payment transactions.' });
    }
  });

  app.get('/api/payments/invoice/:invoiceNumber', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const invoiceNumber = sanitizeText(req.params.invoiceNumber, 60);

      const txn = await queryOne<Record<string, unknown>>(
        `SELECT pt.*, u.full_name as student_name, u.email as student_email,
                sp.student_code, sp.roll_number, c.name as class_name, sec.name as section_name,
                col.full_name as collected_by_name,
                ba.bank_name, ba.branch_name as bank_branch_name, ba.account_title as bank_account_title, ba.account_number as bank_account_number
         FROM payment_transactions pt
         JOIN users u ON u.id = pt.student_user_id
         LEFT JOIN student_profiles sp ON sp.user_id = u.id
         LEFT JOIN classes c ON c.id = sp.class_id
         LEFT JOIN sections sec ON sec.id = sp.section_id
         LEFT JOIN users col ON col.id = pt.collected_by_user_id
         LEFT JOIN bank_accounts ba ON ba.id = pt.bank_account_id
         WHERE pt.invoice_number = ? AND pt.organization_id = ?`,
        [invoiceNumber, orgId]
      );
      if (!txn) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }

      const hasFinanceRole = FINANCE_ROLES.some((r) => hasRole(req.user, r));
      if (!hasFinanceRole) {
        const ownsAsStudent = hasRole(req.user, 'student') && Number(txn.student_user_id) === req.user!.id;
        if (!ownsAsStudent) {
          if (hasRole(req.user, 'guardian')) {
            const link = await queryOne(
              'SELECT id FROM guardian_links WHERE guardian_user_id = ? AND student_user_id = ? AND organization_id = ? AND can_view_payments = 1',
              [req.user!.id, txn.student_user_id as number, orgId]
            );
            if (!link) {
              res.status(403).json({ error: 'Forbidden.' });
              return;
            }
          } else {
            res.status(403).json({ error: 'Forbidden.' });
            return;
          }
        }
      }

      const [organization, items] = await Promise.all([
        queryOne('SELECT name, code, email, phone, address, logo_url, brand_color, currency FROM organizations WHERE id = ?', [orgId]),
        queryAll(
          `SELECT pi.amount as paid_item_amount, d.billing_period, fp.name as purpose_name, fp.code as purpose_code
           FROM payment_items pi
           JOIN student_fee_dues d ON d.id = pi.fee_due_id
           JOIN fee_purposes fp ON fp.id = d.fee_purpose_id
           WHERE pi.transaction_id = ?`,
          [txn.id as number]
        ),
      ]);

      res.json({ organization, invoice: txn, items });
    } catch (err) {
      console.error('Load invoice failed:', err);
      res.status(500).json({ error: 'Failed to load invoice.' });
    }
  });

  // =========================================================================
  // FLEXIBLE PAYMENT MODE, OPTIONAL MFS GATEWAYS & BANK ACCOUNTS
  // =========================================================================

  app.get('/api/org/finance-config', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const [settingsRow, gateways, bankAccounts] = await Promise.all([
        queryOne<{
          payment_mode: string | null;
          allow_online_payments: number | null;
          allow_bank_transfers: number | null;
          finance_notes: string | null;
        }>(
          'SELECT payment_mode, allow_online_payments, allow_bank_transfers, finance_notes FROM institution_settings WHERE organization_id = ?',
          [orgId]
        ),
        queryAll(
          `SELECT id, provider, custom_provider_name, merchant_name, merchant_id, account_number, mode, status, has_credentials, notes, updated_at
           FROM payment_gateway_configs
           WHERE organization_id = ?
           ORDER BY id ASC`,
          [orgId]
        ),
        queryAll(
          'SELECT * FROM bank_accounts WHERE organization_id = ? ORDER BY id DESC',
          [orgId]
        ),
      ]);

      res.json({
        config: {
          paymentMode: settingsRow?.payment_mode === 'manual_cash_only' ? 'manual_cash_only' : 'flexible',
          allowOnlinePayments: settingsRow ? Number(settingsRow.allow_online_payments ?? 1) === 1 : true,
          allowBankTransfers: settingsRow ? Number(settingsRow.allow_bank_transfers ?? 1) === 1 : true,
          financeNotes: settingsRow?.finance_notes || '',
        },
        gateways,
        bankAccounts,
      });
    } catch (err) {
      console.error('Load finance config failed:', err);
      res.status(500).json({ error: 'Failed to load payment and bank settings.' });
    }
  });

  app.put('/api/org/finance-config', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const paymentMode = req.body?.paymentMode === 'manual_cash_only' ? 'manual_cash_only' : 'flexible';
      const allowOnlinePayments = paymentMode === 'manual_cash_only' ? 0 : req.body?.allowOnlinePayments === false ? 0 : 1;
      const allowBankTransfers = paymentMode === 'manual_cash_only' ? 0 : req.body?.allowBankTransfers === false ? 0 : 1;
      const financeNotes = sanitizeText(req.body?.financeNotes, 500);

      await execSql(
        `INSERT INTO institution_settings (
           organization_id, grading_scale_json, field_permissions_json, payment_mode, allow_online_payments, allow_bank_transfers, finance_notes, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(organization_id) DO UPDATE SET
           payment_mode = excluded.payment_mode,
           allow_online_payments = excluded.allow_online_payments,
           allow_bank_transfers = excluded.allow_bank_transfers,
           finance_notes = excluded.finance_notes,
           updated_at = datetime('now')`,
        [
          orgId,
          JSON.stringify(DEFAULT_GRADING_SCALE),
          JSON.stringify(DEFAULT_FIELD_PERMISSIONS),
          paymentMode,
          allowOnlinePayments,
          allowBankTransfers,
          financeNotes,
        ]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Payment',
        entityType: 'FinanceConfig',
        entityId: String(orgId),
        entityLabel: paymentMode,
        fieldName: 'payment_mode',
        previousValue: '',
        newValue: `mode:${paymentMode},online:${allowOnlinePayments},bank:${allowBankTransfers}`,
        reason: financeNotes || 'Institution payment mode updated',
      });

      res.json({ message: 'Payment preferences saved.' });
    } catch (err) {
      console.error('Update finance config failed:', err);
      res.status(500).json({ error: 'Failed to save payment preferences.' });
    }
  });

  app.get('/api/org/payment-gateways', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const rows = await queryAll(
        `SELECT id, provider, custom_provider_name, merchant_name, merchant_id, account_number, mode, status, has_credentials, notes, updated_at
         FROM payment_gateway_configs
         WHERE organization_id = ?`,
        [orgId]
      );
      res.json({ gateways: rows });
    } catch (err) {
      console.error('List gateways failed:', err);
      res.status(500).json({ error: 'Failed to load payment gateway configurations.' });
    }
  });

  app.put('/api/org/payment-gateways', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const provider = sanitizeText(req.body?.provider, 30);
      const customProviderName = sanitizeText(req.body?.customProviderName, 80);
      const merchantName = sanitizeText(req.body?.merchantName, 120);
      const merchantId = sanitizeText(req.body?.merchantId, 100);
      const accountNumber = sanitizeText(req.body?.accountNumber, 60);
      const notes = sanitizeText(req.body?.notes, 400);
      const mode = req.body?.mode === 'live' ? 'live' : 'sandbox';
      const status = req.body?.status === 'active' ? 'active' : 'inactive';
      const appKey = typeof req.body?.appKey === 'string' ? req.body.appKey.trim() : '';
      const appSecret = typeof req.body?.appSecret === 'string' ? req.body.appSecret.trim() : '';

      const validProviders = ['bkash', 'nagad', 'rocket', 'upay', 'sslcommerz', 'other_mfs'];
      if (!validProviders.includes(provider)) {
        res.status(400).json({ error: 'Invalid provider. Choose bKash, Nagad, Rocket, Upay, SSLCommerz, or Custom MFS.' });
        return;
      }

      if (provider === 'other_mfs' && !customProviderName) {
        res.status(400).json({ error: 'Custom provider name is required for Other Mobile Banking.' });
        return;
      }

      const existing = await queryOne<{ has_credentials: number; encrypted_credentials: string }>(
        'SELECT has_credentials, encrypted_credentials FROM payment_gateway_configs WHERE organization_id = ? AND provider = ?',
        [orgId, provider]
      );

      let encryptedCredentials = existing?.encrypted_credentials || '';
      let hasCredentials = existing?.has_credentials || 0;
      if (appKey || appSecret) {
        encryptedCredentials = encryptSecret(JSON.stringify({ appKey, appSecret }));
        hasCredentials = 1;
      }

      await execSql(
        `INSERT INTO payment_gateway_configs (
           organization_id, provider, custom_provider_name, merchant_name, merchant_id, account_number,
           mode, status, has_credentials, encrypted_credentials, notes, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(organization_id, provider) DO UPDATE SET
           custom_provider_name = excluded.custom_provider_name,
           merchant_name = excluded.merchant_name,
           merchant_id = excluded.merchant_id,
           account_number = excluded.account_number,
           mode = excluded.mode,
           status = excluded.status,
           has_credentials = excluded.has_credentials,
           encrypted_credentials = excluded.encrypted_credentials,
           notes = excluded.notes,
           updated_at = datetime('now')`,
        [orgId, provider, customProviderName, merchantName, merchantId, accountNumber, mode, status, hasCredentials, encryptedCredentials, notes]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'UPDATE',
        module: 'Payment',
        entityType: 'PaymentGateway',
        entityId: provider,
        entityLabel: `${customProviderName || provider.toUpperCase()} (${mode})`,
        fieldName: 'gateway_config',
        previousValue: existing ? 'configured' : 'none',
        newValue: `mode:${mode},status:${status},merchant:${merchantId || accountNumber}`,
        reason: notes || 'Payment gateway settings updated',
      });

      res.json({ message: `${customProviderName || provider.toUpperCase()} configuration saved.` });
    } catch (err) {
      console.error('Save gateway config failed:', err);
      res.status(500).json({ error: 'Failed to save gateway configuration.' });
    }
  });

  app.delete('/api/org/payment-gateways/:provider', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const provider = sanitizeText(req.params.provider, 30);
      await execSql('DELETE FROM payment_gateway_configs WHERE organization_id = ? AND provider = ?', [orgId, provider]);
      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'DELETE',
        module: 'Payment',
        entityType: 'PaymentGateway',
        entityId: provider,
        entityLabel: provider.toUpperCase(),
        fieldName: 'gateway_removed',
        previousValue: 'configured',
        newValue: 'removed',
        reason: 'Payment gateway skipped/removed',
      });
      res.json({ message: 'Payment gateway removed.' });
    } catch (err) {
      console.error('Delete gateway failed:', err);
      res.status(500).json({ error: 'Failed to remove payment gateway.' });
    }
  });

  app.get('/api/org/bank-accounts', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const bankAccounts = await queryAll('SELECT * FROM bank_accounts WHERE organization_id = ? ORDER BY id DESC', [orgId]);
      res.json({ bankAccounts });
    } catch (err) {
      console.error('List bank accounts failed:', err);
      res.status(500).json({ error: 'Failed to load bank accounts.' });
    }
  });

  app.post('/api/org/bank-accounts', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const bankName = sanitizeText(req.body?.bankName, 140);
      const branchName = sanitizeText(req.body?.branchName, 120);
      const accountTitle = sanitizeText(req.body?.accountTitle, 140);
      const accountNumber = sanitizeText(req.body?.accountNumber, 80);
      const routingNumber = sanitizeText(req.body?.routingNumber, 50);
      const swiftCode = sanitizeText(req.body?.swiftCode, 40).toUpperCase();
      const iban = sanitizeText(req.body?.iban, 60).toUpperCase();
      const notes = sanitizeText(req.body?.notes, 400);
      const status = req.body?.status === 'inactive' ? 'inactive' : 'active';

      if (!bankName || !accountTitle || !accountNumber) {
        res.status(400).json({ error: 'Bank name, account title, and account number are required.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO bank_accounts (
           organization_id, bank_name, branch_name, account_title, account_number,
           routing_number, swift_code, iban, notes, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, bankName, branchName, accountTitle, accountNumber, routingNumber, swiftCode, iban, notes, status]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'CREATE',
        module: 'Payment',
        entityType: 'BankAccount',
        entityId: info.lastInsertRowid,
        entityLabel: `${bankName} (${accountNumber})`,
        fieldName: 'bank_account',
        previousValue: '',
        newValue: status,
        reason: 'Bank account connected',
      });

      res.status(201).json({
        bankAccount: await queryOne('SELECT * FROM bank_accounts WHERE id = ?', [info.lastInsertRowid]),
        message: 'Bank account added.',
      });
    } catch (err) {
      console.error('Create bank account failed:', err);
      res.status(500).json({ error: 'Failed to add bank account.' });
    }
  });

  app.patch('/api/org/bank-accounts/:id', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>(
        'SELECT * FROM bank_accounts WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Bank account not found.' });
        return;
      }

      const bankName = req.body?.bankName !== undefined ? sanitizeText(req.body.bankName, 140) : String(existing.bank_name);
      const branchName = req.body?.branchName !== undefined ? sanitizeText(req.body.branchName, 120) : String(existing.branch_name || '');
      const accountTitle = req.body?.accountTitle !== undefined ? sanitizeText(req.body.accountTitle, 140) : String(existing.account_title);
      const accountNumber = req.body?.accountNumber !== undefined ? sanitizeText(req.body.accountNumber, 80) : String(existing.account_number);
      const routingNumber = req.body?.routingNumber !== undefined ? sanitizeText(req.body.routingNumber, 50) : String(existing.routing_number || '');
      const swiftCode = req.body?.swiftCode !== undefined ? sanitizeText(req.body.swiftCode, 40).toUpperCase() : String(existing.swift_code || '');
      const iban = req.body?.iban !== undefined ? sanitizeText(req.body.iban, 60).toUpperCase() : String(existing.iban || '');
      const notes = req.body?.notes !== undefined ? sanitizeText(req.body.notes, 400) : String(existing.notes || '');
      const status = req.body?.status === 'active' || req.body?.status === 'inactive' ? req.body.status : String(existing.status);

      if (!bankName || !accountTitle || !accountNumber) {
        res.status(400).json({ error: 'Bank name, account title, and account number are required.' });
        return;
      }

      await execSql(
        `UPDATE bank_accounts SET
           bank_name = ?, branch_name = ?, account_title = ?, account_number = ?,
           routing_number = ?, swift_code = ?, iban = ?, notes = ?, status = ?, updated_at = datetime('now')
         WHERE id = ? AND organization_id = ?`,
        [bankName, branchName, accountTitle, accountNumber, routingNumber, swiftCode, iban, notes, status, id, orgId]
      );

      res.json({ message: 'Bank account updated.' });
    } catch (err) {
      console.error('Update bank account failed:', err);
      res.status(500).json({ error: 'Failed to update bank account.' });
    }
  });

  app.delete('/api/org/bank-accounts/:id', requireAuth, requireRole(ORG_ADMIN_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      await execSql('DELETE FROM bank_accounts WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Bank account removed.' });
    } catch (err) {
      console.error('Delete bank account failed:', err);
      res.status(500).json({ error: 'Failed to remove bank account.' });
    }
  });
}
