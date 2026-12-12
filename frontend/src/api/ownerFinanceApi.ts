import type { FinanceDateRange, FinanceRow, FinanceRowSubtype, FinanceSourceFamily } from '../domain/finance';
import type { PaymentMethod } from '../domain/models';
import { getMexicoCityDateKey } from '../shared/formatters/date';
import type { AuthenticatedRequest } from './membershipCheckoutApi';

interface LedgerRowDTO { id: string; source_family: string; description: string; method: string | null; status: string;
  recorded_at: string; amount_minor: number; subtype: FinanceRowSubtype }

const FAMILIES: FinanceSourceFamily[] = ['membership', 'product', 'visit', 'supplement', 'glove', 'locker', 'extra', 'expense'];

/** Stored collections, refunds, pending transfers and expenses (payroll included) for a date range. */
export async function getFinanceLedger(request: AuthenticatedRequest, range: FinanceDateRange, branchId?: string): Promise<FinanceRow[]> {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  if (branchId) query.set('branch_id', branchId);
  const response = await request(`/api/v1/owner/finance/ledger?${query.toString()}`);
  if (!response.ok) throw new Error('No se pudieron cargar los movimientos de finanzas.');
  const body = await response.json() as { rows?: LedgerRowDTO[] };
  if (!Array.isArray(body.rows)) throw new Error('No se pudieron cargar los movimientos de finanzas.');
  return body.rows.map(row => ({
    id: row.id,
    sourceFamily: FAMILIES.includes(row.source_family as FinanceSourceFamily) ? row.source_family as FinanceSourceFamily : 'unknown',
    sourceReference: row.id,
    memberLabel: null,
    method: row.method as PaymentMethod | null,
    status: row.status,
    recordedAt: row.recorded_at,
    dateKey: getMexicoCityDateKey(row.recorded_at) ?? row.recorded_at.slice(0, 10),
    amountMinor: row.amount_minor,
    subtype: row.subtype,
    orphan: false,
    description: row.description,
  }));
}
