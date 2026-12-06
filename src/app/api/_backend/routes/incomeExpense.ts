import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  FINANCE_ROLES,
  getClientIp,
  logActivity,
  logAuditEvent,
  requireAuth,
  requireRole,
  type AuthRequest,
} from '../auth';
import { getTodayIsoDate, isValidIsoDate, sanitizeAttachmentUrl, sanitizeText } from '../helpers';
import { deleteLedgerForFinancialEntry, upsertLedgerForFinancialEntry } from '../ledger';

function generateRefNumber(prefix: 'INC' | 'EXP'): string {
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${ym}-${rand}`;
}

export function registerIncomeExpenseRoutes(app: Express): void {
  // =========================================================================
  // FINANCIAL HEADS (INCOME & EXPENSE CATEGORIES)
  // =========================================================================

  app.get('/api/org/financial-heads', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const type = req.query.type === 'income' || req.query.type === 'expense' ? req.query.type : null;
      const where = type ? 'WHERE organization_id = ? AND type = ?' : 'WHERE organization_id = ?';
      const params: Array<string | number> = type ? [orgId, type] : [orgId];
      const heads = await queryAll(
        `SELECT * FROM financial_heads ${where} ORDER BY type ASC, name ASC`,
        params
      );
      res.json({ heads });
    } catch (err) {
      console.error('List financial heads failed:', err);
      res.status(500).json({ error: 'Failed to load financial heads.' });
    }
  });

  app.post('/api/org/financial-heads', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const type = req.body?.type === 'expense' ? 'expense' : req.body?.type === 'income' ? 'income' : null;
      const name = sanitizeText(req.body?.name, 100);
      const rawCode = sanitizeText(req.body?.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const description = sanitizeText(req.body?.description, 240);

      if (!type || !name) {
        res.status(400).json({ error: 'Valid head type (income/expense) and name are required.' });
        return;
      }

      const code =
        rawCode ||
        `${type === 'income' ? 'INC' : 'EXP'}-${name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'HEAD'}-${Math.floor(100 + Math.random() * 900)}`;

      const dup = await queryOne(
        'SELECT id FROM financial_heads WHERE organization_id = ? AND type = ? AND code = ?',
        [orgId, type, code]
      );
      if (dup) {
        res.status(409).json({ error: 'A financial head with this code already exists.' });
        return;
      }

      const info = await execSql(
        `INSERT INTO financial_heads (organization_id, type, name, code, description, status)
         VALUES (?, ?, ?, ?, ?, 'active')`,
        [orgId, type, name, code, description]
      );

      await logAuditEvent({
        organizationId: orgId,
        actor: req.user!,
        actionType: 'CREATE',
        module: 'Finance',
        entityType: 'FinancialHead',
        entityId: info.lastInsertRowid,
        entityLabel: `${name} (${code})`,
        fieldName: 'financial_head',
        previousValue: '',
        newValue: `${type}:${name}`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        head: await queryOne('SELECT * FROM financial_heads WHERE id = ?', [info.lastInsertRowid]),
        message: 'Financial head created.',
      });
    } catch (err) {
      console.error('Create financial head failed:', err);
      res.status(500).json({ error: 'Failed to create financial head.' });
    }
  });

  app.patch('/api/org/financial-heads/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<Record<string, unknown>>(
        'SELECT * FROM financial_heads WHERE id = ? AND organization_id = ?',
        [id, orgId]
      );
      if (!existing) {
        res.status(404).json({ error: 'Financial head not found.' });
        return;
      }

      const name = req.body?.name !== undefined ? sanitizeText(req.body.name, 100) : String(existing.name);
      const description =
        req.body?.description !== undefined ? sanitizeText(req.body.description, 240) : String(existing.description || '');
      const status =
        req.body?.status === 'active' || req.body?.status === 'inactive'
          ? req.body.status
          : String(existing.status);

      if (!name) {
        res.status(400).json({ error: 'Head name cannot be empty.' });
        return;
      }

      await execSql(
        'UPDATE financial_heads SET name = ?, description = ?, status = ? WHERE id = ? AND organization_id = ?',
        [name, description, status, id, orgId]
      );

      res.json({ message: 'Financial head updated.' });
    } catch (err) {
      console.error('Update financial head failed:', err);
      res.status(500).json({ error: 'Failed to update financial head.' });
    }
  });

  app.delete('/api/org/financial-heads/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const inUse = await queryOne<{ count: number }>(
        'SELECT COUNT(*) as count FROM financial_entries WHERE organization_id = ? AND head_id = ?',
        [orgId, id]
      );
      if (inUse && Number(inUse.count) > 0) {
        res.status(409).json({
          error: 'This head has recorded entries. Deactivate it instead of deleting to preserve historical reports.',
        });
        return;
      }
      await execSql('DELETE FROM financial_heads WHERE id = ? AND organization_id = ?', [id, orgId]);
      res.json({ message: 'Financial head removed.' });
    } catch (err) {
      console.error('Delete financial head failed:', err);
      res.status(500).json({ error: 'Failed to delete financial head.' });
    }
  });

  // =========================================================================
  // INCOME & EXPENSE ENTRIES (CRUD + LEDGER AUTO-POST + AUDIT)
  // =========================================================================

  app.get('/api/org/financial-entries', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const entryType = req.query.type === 'income' || req.query.type === 'expense' ? req.query.type : null;
      const headId = req.query.headId && req.query.headId !== 'all' ? Number(req.query.headId) : null;
      const paymentMethod = sanitizeText(req.query.paymentMethod, 30);
      const status = sanitizeText(req.query.status, 20);
      const specificDate = sanitizeText(req.query.specificDate, 10);
      const dateFrom = sanitizeText(req.query.dateFrom, 10);
      const dateTo = sanitizeText(req.query.dateTo, 10);
      const search = sanitizeText(req.query.search, 120).toLowerCase();

      let where = 'WHERE fe.organization_id = ?';
      const params: Array<string | number> = [orgId];

      if (entryType) {
        where += ' AND fe.entry_type = ?';
        params.push(entryType);
      }
      if (headId && Number.isInteger(headId)) {
        where += ' AND fe.head_id = ?';
        params.push(headId);
      }
      if (paymentMethod && paymentMethod !== 'all') {
        where += ' AND fe.payment_method = ?';
        params.push(paymentMethod);
      }
      if (status && status !== 'all') {
        where += ' AND fe.status = ?';
        params.push(status);
      }
      if (specificDate && isValidIsoDate(specificDate)) {
        where += ' AND fe.entry_date = ?';
        params.push(specificDate);
      } else {
        if (dateFrom && isValidIsoDate(dateFrom)) {
          where += ' AND fe.entry_date >= ?';
          params.push(dateFrom);
        }
        if (dateTo && isValidIsoDate(dateTo)) {
          where += ' AND fe.entry_date <= ?';
          params.push(dateTo);
        }
      }
      if (search) {
        where +=
          ' AND (LOWER(fe.title) LIKE ? OR LOWER(fe.party_name) LIKE ? OR LOWER(fe.reference_number) LIKE ? OR LOWER(fe.description) LIKE ? OR LOWER(COALESCE(fh.name, \'\')) LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like, like, like);
      }

      const entries = await queryAll(
        `SELECT fe.*, fh.name as head_name, fh.code as head_code, u.full_name as created_by_name
         FROM financial_entries fe
         LEFT JOIN financial_heads fh ON fh.id = fe.head_id
         LEFT JOIN users u ON u.id = fe.created_by_user_id
         ${where}
         ORDER BY fe.entry_date DESC, fe.id DESC
         LIMIT 500`,
        params
      );

      res.json({ entries });
    } catch (err) {
      console.error('List financial entries failed:', err);
      res.status(500).json({ error: 'Failed to load financial entries.' });
    }
  });

  app.post('/api/org/financial-entries', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const entryType = req.body?.entryType === 'expense' ? 'expense' : req.body?.entryType === 'income' ? 'income' : null;
      const headId = req.body?.headId ? Number(req.body.headId) : null;
      const title = sanitizeText(req.body?.title, 160);
      const amount = Number(req.body?.amount);
      const entryDate = sanitizeText(req.body?.entryDate, 10) || getTodayIsoDate();
      const paymentMethod = sanitizeText(req.body?.paymentMethod, 30) || 'cash';
      const partyName = sanitizeText(req.body?.partyName, 140);
      const referenceNumberInput = sanitizeText(req.body?.referenceNumber, 60);
      const description = sanitizeText(req.body?.description, 500);
      const attachmentName = sanitizeText(req.body?.attachmentName, 160);
      const attachmentUrl = sanitizeAttachmentUrl(req.body?.attachmentUrl || '');

      if (!entryType || !title || !Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ error: 'Entry type, title, and a positive amount are required.' });
        return;
      }
      if (!isValidIsoDate(entryDate)) {
        res.status(400).json({ error: 'Entry date must use YYYY-MM-DD format.' });
        return;
      }

      let headName = entryType === 'income' ? 'Other Income' : 'Miscellaneous Expense';
      if (headId) {
        const head = await queryOne<{ id: number; name: string; type: string }>(
          'SELECT id, name, type FROM financial_heads WHERE id = ? AND organization_id = ?',
          [headId, orgId]
        );
        if (!head || head.type !== entryType) {
          res.status(400).json({ error: `Selected ${entryType} head does not belong to your institution.` });
          return;
        }
        headName = head.name;
      }

      const roundedAmount = Math.round(amount * 100) / 100;
      const referenceNumber = referenceNumberInput || generateRefNumber(entryType === 'income' ? 'INC' : 'EXP');

      const createdId = await withTransaction(async (tx) => {
        const ins = await execSql(
          `INSERT INTO financial_entries (
             organization_id, entry_type, head_id, title, amount, entry_date, payment_method,
             party_name, reference_number, description, attachment_name, attachment_url, status, created_by_user_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?)`,
          [
            orgId,
            entryType,
            headId,
            title,
            roundedAmount,
            entryDate,
            paymentMethod,
            partyName,
            referenceNumber,
            description,
            attachmentName,
            attachmentUrl,
            req.user!.id,
          ],
          tx
        );
        const entryId = ins.lastInsertRowid;

        await upsertLedgerForFinancialEntry(tx, {
          organizationId: orgId,
          entryId,
          entryType,
          entryDate,
          referenceNumber,
          headName,
          partyName,
          title,
          description,
          paymentMethod,
          amount: roundedAmount,
          status: 'posted',
          actorUserId: req.user!.id,
        });

        await logAuditEvent(
          {
            organizationId: orgId,
            actor: req.user!,
            actionType: 'CREATE',
            module: entryType === 'income' ? 'Income' : 'Expense',
            entityType: 'FinancialEntry',
            entityId: entryId,
            entityLabel: `${title} (${referenceNumber})`,
            fieldName: 'amount',
            previousValue: '',
            newValue: `BDT ${roundedAmount} [${headName}]`,
            reason: description || `${entryType} recorded`,
            ipAddress: getClientIp(req),
          },
          tx
        );

        return entryId;
      });

      await logActivity({
        organizationId: orgId,
        actorUserId: req.user!.id,
        actorName: req.user!.fullName,
        actorRole: req.user!.primaryRole,
        action: `Recorded ${entryType === 'income' ? 'Income' : 'Expense'}`,
        module: 'Finance',
        details: `${title} (${referenceNumber}) — BDT ${roundedAmount}`,
      });

      res.status(201).json({
        entry: await queryOne(
          `SELECT fe.*, fh.name as head_name, fh.code as head_code
           FROM financial_entries fe
           LEFT JOIN financial_heads fh ON fh.id = fe.head_id
           WHERE fe.id = ?`,
          [createdId]
        ),
        message: `${entryType === 'income' ? 'Income' : 'Expense'} entry saved and posted to ledger.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save financial entry.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/org/financial-entries/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<{
        id: number;
        entry_type: 'income' | 'expense';
        head_id: number | null;
        title: string;
        amount: number;
        entry_date: string;
        payment_method: string;
        party_name: string;
        reference_number: string;
        description: string;
        attachment_name: string;
        attachment_url: string;
        status: 'posted' | 'cancelled';
      }>('SELECT * FROM financial_entries WHERE id = ? AND organization_id = ?', [id, orgId]);

      if (!existing) {
        res.status(404).json({ error: 'Financial entry not found.' });
        return;
      }

      const headId =
        req.body?.headId !== undefined
          ? req.body.headId
            ? Number(req.body.headId)
            : null
          : existing.head_id;
      const title = req.body?.title !== undefined ? sanitizeText(req.body.title, 160) : existing.title;
      const amount =
        req.body?.amount !== undefined ? Math.round(Number(req.body.amount) * 100) / 100 : Number(existing.amount);
      const entryDate =
        req.body?.entryDate !== undefined ? sanitizeText(req.body.entryDate, 10) : existing.entry_date;
      const paymentMethod =
        req.body?.paymentMethod !== undefined ? sanitizeText(req.body.paymentMethod, 30) : existing.payment_method;
      const partyName =
        req.body?.partyName !== undefined ? sanitizeText(req.body.partyName, 140) : existing.party_name;
      const referenceNumber =
        req.body?.referenceNumber !== undefined
          ? sanitizeText(req.body.referenceNumber, 60)
          : existing.reference_number;
      const description =
        req.body?.description !== undefined ? sanitizeText(req.body.description, 500) : existing.description;
      const attachmentName =
        req.body?.attachmentName !== undefined ? sanitizeText(req.body.attachmentName, 160) : existing.attachment_name;
      const attachmentUrl =
        req.body?.attachmentUrl !== undefined
          ? sanitizeAttachmentUrl(req.body.attachmentUrl)
          : existing.attachment_url;
      const status: 'posted' | 'cancelled' =
        req.body?.status === 'cancelled' || req.body?.status === 'posted' ? req.body.status : existing.status;

      if (!title || !Number.isFinite(amount) || amount <= 0 || !isValidIsoDate(entryDate)) {
        res.status(400).json({ error: 'Valid title, positive amount, and YYYY-MM-DD date are required.' });
        return;
      }

      let headName = existing.entry_type === 'income' ? 'Other Income' : 'Miscellaneous Expense';
      if (headId) {
        const head = await queryOne<{ id: number; name: string; type: string }>(
          'SELECT id, name, type FROM financial_heads WHERE id = ? AND organization_id = ?',
          [headId, orgId]
        );
        if (!head || head.type !== existing.entry_type) {
          res.status(400).json({ error: 'Invalid financial head for this entry.' });
          return;
        }
        headName = head.name;
      }

      const ip = getClientIp(req);

      await withTransaction(async (tx) => {
        await execSql(
          `UPDATE financial_entries
           SET head_id = ?, title = ?, amount = ?, entry_date = ?, payment_method = ?,
               party_name = ?, reference_number = ?, description = ?, attachment_name = ?,
               attachment_url = ?, status = ?, updated_at = datetime('now')
           WHERE id = ? AND organization_id = ?`,
          [
            headId,
            title,
            amount,
            entryDate,
            paymentMethod,
            partyName,
            referenceNumber,
            description,
            attachmentName,
            attachmentUrl,
            status,
            id,
            orgId,
          ],
          tx
        );

        await upsertLedgerForFinancialEntry(tx, {
          organizationId: orgId,
          entryId: id,
          entryType: existing.entry_type,
          entryDate,
          referenceNumber,
          headName,
          partyName,
          title,
          description,
          paymentMethod,
          amount,
          status,
          actorUserId: req.user!.id,
        });

        const moduleName = existing.entry_type === 'income' ? 'Income' : 'Expense';
        if (Number(existing.amount) !== amount) {
          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: moduleName,
              entityType: 'FinancialEntry',
              entityId: id,
              entityLabel: `${title} (${referenceNumber})`,
              fieldName: 'amount',
              previousValue: existing.amount,
              newValue: amount,
              ipAddress: ip,
            },
            tx
          );
        }
        if (existing.title !== title) {
          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: 'UPDATE',
              module: moduleName,
              entityType: 'FinancialEntry',
              entityId: id,
              entityLabel: `${title} (${referenceNumber})`,
              fieldName: 'title',
              previousValue: existing.title,
              newValue: title,
              ipAddress: ip,
            },
            tx
          );
        }
        if (existing.status !== status) {
          await logAuditEvent(
            {
              organizationId: orgId,
              actor: req.user!,
              actionType: status === 'cancelled' ? 'REVERSE' : 'STATUS_CHANGE',
              module: moduleName,
              entityType: 'FinancialEntry',
              entityId: id,
              entityLabel: `${title} (${referenceNumber})`,
              fieldName: 'status',
              previousValue: existing.status,
              newValue: status,
              reason: status === 'cancelled' ? 'Entry cancelled and reversed in ledger' : 'Entry restored to posted',
              ipAddress: ip,
            },
            tx
          );
        }
      });

      res.json({ message: 'Financial entry updated and ledger synchronized.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update financial entry.';
      res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/org/financial-entries/:id', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const id = Number(req.params.id);
      const existing = await queryOne<{
        id: number;
        entry_type: 'income' | 'expense';
        title: string;
        amount: number;
        reference_number: string;
      }>('SELECT id, entry_type, title, amount, reference_number FROM financial_entries WHERE id = ? AND organization_id = ?', [id, orgId]);

      if (!existing) {
        res.status(404).json({ error: 'Financial entry not found.' });
        return;
      }

      await withTransaction(async (tx) => {
        await execSql('DELETE FROM financial_entries WHERE id = ? AND organization_id = ?', [id, orgId], tx);
        await deleteLedgerForFinancialEntry(tx, orgId, existing.entry_type, id);
        await logAuditEvent(
          {
            organizationId: orgId,
            actor: req.user!,
            actionType: 'DELETE',
            module: existing.entry_type === 'income' ? 'Income' : 'Expense',
            entityType: 'FinancialEntry',
            entityId: id,
            entityLabel: `${existing.title} (${existing.reference_number})`,
            fieldName: 'deleted',
            previousValue: `BDT ${existing.amount}`,
            newValue: 'deleted',
            reason: 'Entry deleted and removed from ledger',
            ipAddress: getClientIp(req),
          },
          tx
        );
      });

      res.json({ message: 'Financial entry deleted and ledger updated.' });
    } catch (err) {
      console.error('Delete financial entry failed:', err);
      res.status(500).json({ error: 'Failed to delete financial entry.' });
    }
  });

  // =========================================================================
  // INCOME & EXPENSE DASHBOARD (KPIs, DAILY & MONTHLY CHARTS, CATEGORY BREAKDOWN)
  // =========================================================================

  app.get('/api/org/financial-dashboard', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const today = getTodayIsoDate();
      const monthPrefix = today.slice(0, 7);

      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 13);
      const dailyStart = d.toISOString().slice(0, 10);

      const m = new Date(`${monthPrefix}-01T00:00:00Z`);
      m.setUTCMonth(m.getUTCMonth() - 5);
      const monthlyStart = m.toISOString().slice(0, 7);

      const [
        todayLedger,
        monthLedger,
        dailyRows,
        monthlyRows,
        incomeByCategory,
        expenseByCategory,
        recentIncome,
        recentExpense,
      ] = await Promise.all([
        queryOne<{ income: number; expense: number }>(
          `SELECT
             COALESCE(SUM(credit_amount), 0) as income,
             COALESCE(SUM(debit_amount), 0) as expense
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND entry_date = ?`,
          [orgId, today]
        ),
        queryOne<{ income: number; expense: number }>(
          `SELECT
             COALESCE(SUM(credit_amount), 0) as income,
             COALESCE(SUM(debit_amount), 0) as expense
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND substr(entry_date, 1, 7) = ?`,
          [orgId, monthPrefix]
        ),
        queryAll<{ day: string; income: number; expense: number }>(
          `SELECT entry_date as day,
                  COALESCE(SUM(credit_amount), 0) as income,
                  COALESCE(SUM(debit_amount), 0) as expense
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND entry_date >= ? AND entry_date <= ?
           GROUP BY entry_date
           ORDER BY entry_date ASC`,
          [orgId, dailyStart, today]
        ),
        queryAll<{ month: string; income: number; expense: number }>(
          `SELECT substr(entry_date, 1, 7) as month,
                  COALESCE(SUM(credit_amount), 0) as income,
                  COALESCE(SUM(debit_amount), 0) as expense
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND substr(entry_date, 1, 7) >= ?
           GROUP BY substr(entry_date, 1, 7)
           ORDER BY month ASC`,
          [orgId, monthlyStart]
        ),
        queryAll<{ category: string; total: number }>(
          `SELECT head_name as category, COALESCE(SUM(credit_amount), 0) as total
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND credit_amount > 0 AND substr(entry_date, 1, 7) = ?
           GROUP BY head_name
           ORDER BY total DESC`,
          [orgId, monthPrefix]
        ),
        queryAll<{ category: string; total: number }>(
          `SELECT head_name as category, COALESCE(SUM(debit_amount), 0) as total
           FROM ledger_entries
           WHERE organization_id = ? AND status = 'posted' AND debit_amount > 0 AND substr(entry_date, 1, 7) = ?
           GROUP BY head_name
           ORDER BY total DESC`,
          [orgId, monthPrefix]
        ),
        queryAll(
          `SELECT fe.*, fh.name as head_name
           FROM financial_entries fe
           LEFT JOIN financial_heads fh ON fh.id = fe.head_id
           WHERE fe.organization_id = ? AND fe.entry_type = 'income'
           ORDER BY fe.entry_date DESC, fe.id DESC
           LIMIT 8`,
          [orgId]
        ),
        queryAll(
          `SELECT fe.*, fh.name as head_name
           FROM financial_entries fe
           LEFT JOIN financial_heads fh ON fh.id = fe.head_id
           WHERE fe.organization_id = ? AND fe.entry_type = 'expense'
           ORDER BY fe.entry_date DESC, fe.id DESC
           LIMIT 8`,
          [orgId]
        ),
      ]);

      const todayIncome = Number(todayLedger?.income ?? 0);
      const todayExpense = Number(todayLedger?.expense ?? 0);
      const monthlyIncome = Number(monthLedger?.income ?? 0);
      const monthlyExpense = Number(monthLedger?.expense ?? 0);

      // Build continuous 14-day series
      const dailyMap = new Map(dailyRows.map((r) => [r.day, r]));
      const dailySeries: Array<{ label: string; date: string; income: number; expense: number }> = [];
      for (let i = 13; i >= 0; i--) {
        const dt = new Date(`${today}T00:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() - i);
        const iso = dt.toISOString().slice(0, 10);
        const match = dailyMap.get(iso);
        dailySeries.push({
          date: iso,
          label: iso.slice(5),
          income: Number(match?.income ?? 0),
          expense: Number(match?.expense ?? 0),
        });
      }

      // Build continuous 6-month series
      const monthlyMap = new Map(monthlyRows.map((r) => [r.month, r]));
      const monthlySeries: Array<{ month: string; income: number; expense: number }> = [];
      for (let i = 5; i >= 0; i--) {
        const dt = new Date(`${monthPrefix}-01T00:00:00Z`);
        dt.setUTCMonth(dt.getUTCMonth() - i);
        const ym = dt.toISOString().slice(0, 7);
        const match = monthlyMap.get(ym);
        monthlySeries.push({
          month: ym,
          income: Number(match?.income ?? 0),
          expense: Number(match?.expense ?? 0),
        });
      }

      res.json({
        kpis: {
          todayIncome,
          todayExpense,
          todayNet: todayIncome - todayExpense,
          monthlyIncome,
          monthlyExpense,
          monthlyNet: monthlyIncome - monthlyExpense,
        },
        dailySeries,
        monthlySeries,
        incomeByCategory,
        expenseByCategory,
        recentIncome,
        recentExpense,
      });
    } catch (err) {
      console.error('Financial dashboard failed:', err);
      res.status(500).json({ error: 'Failed to load financial dashboard.' });
    }
  });

  // =========================================================================
  // FINANCIAL REPORTS (FILTERABLE INCOME / EXPENSE / COMBINED / CATEGORY)
  // =========================================================================

  app.get('/api/org/financial-reports', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const specificDate = sanitizeText(req.query.specificDate, 10);
      const dateFrom = sanitizeText(req.query.dateFrom, 10);
      const dateTo = sanitizeText(req.query.dateTo, 10);
      const reportType = sanitizeText(req.query.reportType, 20) || 'combined';
      const paymentMethod = sanitizeText(req.query.paymentMethod, 30);
      const headName = sanitizeText(req.query.headName, 120);

      let where = "WHERE organization_id = ? AND status = 'posted'";
      const params: Array<string | number> = [orgId];

      if (specificDate && isValidIsoDate(specificDate)) {
        where += ' AND entry_date = ?';
        params.push(specificDate);
      } else {
        if (dateFrom && isValidIsoDate(dateFrom)) {
          where += ' AND entry_date >= ?';
          params.push(dateFrom);
        }
        if (dateTo && isValidIsoDate(dateTo)) {
          where += ' AND entry_date <= ?';
          params.push(dateTo);
        }
      }

      if (reportType === 'income') {
        where += ' AND credit_amount > 0';
      } else if (reportType === 'expense') {
        where += ' AND debit_amount > 0';
      }
      if (paymentMethod && paymentMethod !== 'all') {
        where += ' AND payment_method = ?';
        params.push(paymentMethod);
      }
      if (headName && headName !== 'all') {
        where += ' AND head_name = ?';
        params.push(headName);
      }

      const [organization, items, categoryBreakdown] = await Promise.all([
        queryOne('SELECT name, code, email, phone, address, logo_url, currency FROM organizations WHERE id = ?', [orgId]),
        queryAll<{
          id: number;
          entry_date: string;
          reference_number: string;
          entry_type: string;
          head_name: string;
          party_name: string;
          description: string;
          payment_method: string;
          debit_amount: number;
          credit_amount: number;
          status: string;
        }>(
          `SELECT * FROM ledger_entries ${where} ORDER BY entry_date DESC, id DESC LIMIT 1000`,
          params
        ),
        queryAll<{ head_name: string; entry_type: string; total_credit: number; total_debit: number; count: number }>(
          `SELECT head_name, entry_type,
                  COALESCE(SUM(credit_amount), 0) as total_credit,
                  COALESCE(SUM(debit_amount), 0) as total_debit,
                  COUNT(*) as count
           FROM ledger_entries ${where}
           GROUP BY head_name, entry_type
           ORDER BY (total_credit + total_debit) DESC`,
          params
        ),
      ]);

      const totalIncome = items.reduce((s, r) => s + Number(r.credit_amount || 0), 0);
      const totalExpense = items.reduce((s, r) => s + Number(r.debit_amount || 0), 0);

      res.json({
        organization,
        summary: {
          totalIncome,
          totalExpense,
          netBalance: totalIncome - totalExpense,
          entryCount: items.length,
        },
        items,
        categoryBreakdown,
      });
    } catch (err) {
      console.error('Financial reports failed:', err);
      res.status(500).json({ error: 'Failed to generate financial report.' });
    }
  });

  // =========================================================================
  // LEDGER SYSTEM (OPENING BALANCE, DEBIT, CREDIT, RUNNING & CLOSING BALANCE)
  // =========================================================================

  app.get('/api/org/ledger', requireAuth, requireRole(FINANCE_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId!;
      const specificDate = sanitizeText(req.query.specificDate, 10);
      const dateFrom = sanitizeText(req.query.dateFrom, 10);
      const dateTo = sanitizeText(req.query.dateTo, 10);
      const entryType = sanitizeText(req.query.entryType, 30);
      const paymentMethod = sanitizeText(req.query.paymentMethod, 30);
      const search = sanitizeText(req.query.search, 120).toLowerCase();

      const effectiveFrom = specificDate && isValidIsoDate(specificDate)
        ? specificDate
        : dateFrom && isValidIsoDate(dateFrom)
          ? dateFrom
          : '';
      const effectiveTo = specificDate && isValidIsoDate(specificDate)
        ? specificDate
        : dateTo && isValidIsoDate(dateTo)
          ? dateTo
          : '';

      let openingWhere = "WHERE organization_id = ? AND status = 'posted'";
      const openingParams: Array<string | number> = [orgId];
      if (effectiveFrom) {
        openingWhere += ' AND entry_date < ?';
        openingParams.push(effectiveFrom);
      }
      if (entryType && entryType !== 'all') {
        openingWhere += ' AND entry_type = ?';
        openingParams.push(entryType);
      }
      if (paymentMethod && paymentMethod !== 'all') {
        openingWhere += ' AND payment_method = ?';
        openingParams.push(paymentMethod);
      }

      let openingBalance = 0;
      if (effectiveFrom) {
        const opRow = await queryOne<{ net: number }>(
          `SELECT COALESCE(SUM(credit_amount - debit_amount), 0) as net FROM ledger_entries ${openingWhere}`,
          openingParams
        );
        openingBalance = Math.round(Number(opRow?.net ?? 0) * 100) / 100;
      }

      let where = 'WHERE le.organization_id = ?';
      const params: Array<string | number> = [orgId];
      if (effectiveFrom) {
        where += ' AND le.entry_date >= ?';
        params.push(effectiveFrom);
      }
      if (effectiveTo) {
        where += ' AND le.entry_date <= ?';
        params.push(effectiveTo);
      }
      if (entryType && entryType !== 'all') {
        where += ' AND le.entry_type = ?';
        params.push(entryType);
      }
      if (paymentMethod && paymentMethod !== 'all') {
        where += ' AND le.payment_method = ?';
        params.push(paymentMethod);
      }
      if (search) {
        where +=
          ' AND (LOWER(le.reference_number) LIKE ? OR LOWER(le.head_name) LIKE ? OR LOWER(le.party_name) LIKE ? OR LOWER(le.description) LIKE ?)';
        const like = `%${search}%`;
        params.push(like, like, like, like);
      }

      const [organization, rawRows] = await Promise.all([
        queryOne('SELECT name, code, email, phone, address, logo_url, currency FROM organizations WHERE id = ?', [orgId]),
        queryAll<{
          id: number;
          source_type: string;
          source_id: number;
          entry_date: string;
          reference_number: string;
          entry_type: string;
          head_name: string;
          party_name: string;
          description: string;
          payment_method: string;
          debit_amount: number;
          credit_amount: number;
          status: 'posted' | 'reversed';
          created_by_name: string | null;
          created_at: string;
        }>(
          `SELECT le.*, u.full_name as created_by_name
           FROM ledger_entries le
           LEFT JOIN users u ON u.id = le.created_by_user_id
           ${where}
           ORDER BY le.entry_date ASC, le.id ASC
           LIMIT 1000`,
          params
        ),
      ]);

      let runningBalance = openingBalance;
      let totalDebit = 0;
      let totalCredit = 0;

      const entries = rawRows.map((row) => {
        const debit = row.status === 'posted' ? Number(row.debit_amount || 0) : 0;
        const credit = row.status === 'posted' ? Number(row.credit_amount || 0) : 0;
        totalDebit += debit;
        totalCredit += credit;
        runningBalance = Math.round((runningBalance + credit - debit) * 100) / 100;
        return {
          ...row,
          running_balance: runningBalance,
        };
      });

      const closingBalance = Math.round((openingBalance + totalCredit - totalDebit) * 100) / 100;

      res.json({
        organization,
        openingBalance,
        totalDebit: Math.round(totalDebit * 100) / 100,
        totalCredit: Math.round(totalCredit * 100) / 100,
        closingBalance,
        entries,
      });
    } catch (err) {
      console.error('Load ledger failed:', err);
      res.status(500).json({ error: 'Failed to load ledger statement.' });
    }
  });
}
