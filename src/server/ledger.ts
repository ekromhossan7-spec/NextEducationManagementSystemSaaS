import { execSql, type SqlExecutor } from './db';

export async function upsertLedgerForPaymentTransaction(
  executor: SqlExecutor,
  params: {
    organizationId: number;
    transactionId: number;
    entryDate: string;
    invoiceNumber: string;
    studentName: string;
    paymentMethod: string;
    amount: number;
    status: 'paid' | 'verified' | 'refunded';
    notes?: string;
    actorUserId: number | null;
  }
): Promise<void> {
  const ledgerStatus = params.status === 'refunded' ? 'reversed' : 'posted';
  await execSql(
    `INSERT INTO ledger_entries (
       organization_id, source_type, source_id, entry_date, reference_number, entry_type,
       head_name, party_name, description, payment_method, debit_amount, credit_amount, status, created_by_user_id, updated_at
     ) VALUES (?, 'fee_payment', ?, ?, ?, 'fee_payment', 'Student Fee Collection', ?, ?, ?, 0, ?, ?, ?, datetime('now'))
     ON CONFLICT(organization_id, source_type, source_id) DO UPDATE SET
       entry_date = excluded.entry_date,
       reference_number = excluded.reference_number,
       party_name = excluded.party_name,
       description = excluded.description,
       payment_method = excluded.payment_method,
       credit_amount = excluded.credit_amount,
       status = excluded.status,
       updated_at = datetime('now')`,
    [
      params.organizationId,
      params.transactionId,
      params.entryDate,
      params.invoiceNumber,
      params.studentName,
      params.notes || `Student fee collection (${params.invoiceNumber})`,
      params.paymentMethod,
      Math.round(Number(params.amount || 0) * 100) / 100,
      ledgerStatus,
      params.actorUserId,
    ],
    executor
  );
}

export async function upsertLedgerForFinancialEntry(
  executor: SqlExecutor,
  params: {
    organizationId: number;
    entryId: number;
    entryType: 'income' | 'expense';
    entryDate: string;
    referenceNumber: string;
    headName: string;
    partyName: string;
    title: string;
    description: string;
    paymentMethod: string;
    amount: number;
    status: 'posted' | 'cancelled';
    actorUserId: number | null;
  }
): Promise<void> {
  const sourceType = params.entryType === 'income' ? 'income_entry' : 'expense_entry';
  const rounded = Math.round(Number(params.amount || 0) * 100) / 100;
  const debitAmount = params.entryType === 'expense' ? rounded : 0;
  const creditAmount = params.entryType === 'income' ? rounded : 0;
  const ledgerStatus = params.status === 'cancelled' ? 'reversed' : 'posted';
  const ref = params.referenceNumber || `${params.entryType === 'income' ? 'INC' : 'EXP'}-${params.entryId}`;
  const desc = [params.title, params.description].filter(Boolean).join(' — ');

  await execSql(
    `INSERT INTO ledger_entries (
       organization_id, source_type, source_id, entry_date, reference_number, entry_type,
       head_name, party_name, description, payment_method, debit_amount, credit_amount, status, created_by_user_id, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(organization_id, source_type, source_id) DO UPDATE SET
       entry_date = excluded.entry_date,
       reference_number = excluded.reference_number,
       entry_type = excluded.entry_type,
       head_name = excluded.head_name,
       party_name = excluded.party_name,
       description = excluded.description,
       payment_method = excluded.payment_method,
       debit_amount = excluded.debit_amount,
       credit_amount = excluded.credit_amount,
       status = excluded.status,
       updated_at = datetime('now')`,
    [
      params.organizationId,
      sourceType,
      params.entryId,
      params.entryDate,
      ref,
      params.entryType,
      params.headName,
      params.partyName,
      desc,
      params.paymentMethod,
      debitAmount,
      creditAmount,
      ledgerStatus,
      params.actorUserId,
    ],
    executor
  );
}

export async function deleteLedgerForFinancialEntry(
  executor: SqlExecutor,
  organizationId: number,
  entryType: 'income' | 'expense',
  entryId: number
): Promise<void> {
  const sourceType = entryType === 'income' ? 'income_entry' : 'expense_entry';
  await execSql(
    'DELETE FROM ledger_entries WHERE organization_id = ? AND source_type = ? AND source_id = ?',
    [organizationId, sourceType, entryId],
    executor
  );
}
