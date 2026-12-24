import type { AuthenticatedRequest } from './membershipCheckoutApi';

export interface OverviewTerminalRow { terminal_id: string | null; terminal_name: string | null; count: number; amount_minor: number }
export interface OverviewMethodRow { method: 'cash' | 'transfer' | 'card' | 'credit'; label: string; count: number; gross_minor: number;
  refunds_minor: number; amount_minor: number; terminals?: OverviewTerminalRow[] }
export interface OverviewShiftDiscrepancy { shift_id: string; difference_minor: number; register_id?: string;
  register_name?: string | null; opened_at?: string | null; closed_at?: string | null }
export interface OverviewCancellations { total_count: number; product_sales: { count: number };
  product_refunds: { count: number; amount_minor: number };
  rental_cancellations: { count: number; refund_amount_minor: number; cancelled_debt_minor: number; unreviewed_count: number } }
export interface OverviewDeposits { held_minor: number; refunded_minor: number; retained_minor: number }

export interface OwnerOverviewResponse {
  period: { from: string; to: string; branch_id: string; timezone: string };
  pulse: { confirmed_minor: number; alerts_count: number };
  finances: { cash_minor: number; card_minor: number; confirmed_count: number; pending_transfer_minor: number;
    pending_transfer_count: number; shift_discrepancies: OverviewShiftDiscrepancy[];
    count_discrepancies: { shift_id: string; product: string; expected_quantity: number | null; physical_quantity: number }[];
    by_method?: OverviewMethodRow[]; deposits?: OverviewDeposits;
    expenses_minor?: number; by_family?: { label: string; amount_minor: number }[] };
  daily?: { date: string; income_minor: number; expenses_minor: number; visits: number }[];
  previous?: { from: string; to: string; confirmed_minor: number; total_check_ins: number };
  cancellations?: OverviewCancellations;
  members: { total_members: number; active_members: number; active_percent: number;
    expiring_soon_count: number; expired_count: number; debtors_count?: number; debt_minor?: number };
  attendance: { peak_hour: number | null;
    total_check_ins: number; memberships_sold_count: number; memberships_renewed_count: number;
    hourly?: { hour: number; visits: number }[] };
  inventory: { low_stock_count: number; retail_units_sold: number; retail_revenue_minor: number;
    low_stock_items?: { name: string; quantity: number }[]; top_products?: { name: string; units: number; amount_minor: number }[] };
  staff: { next_payday: string; days_until_payday: number; estimated_payroll_minor: number; staff_on_duty_count: number; staff_absent_count: number; staff_total_count?: number };
  alerts: { total_count: number; category_counts: { category: string; count: number }[] };
  operations?: { registers_count: number; open_shifts_count: number; open_sync_flags_count: number };
}

export async function getOwnerOverview(request: AuthenticatedRequest, period?: { from?: string; to?: string; branchId?: string }): Promise<OwnerOverviewResponse> {
  const params = new URLSearchParams();
  if (period) {
    if (period.from) params.set('from', period.from);
    if (period.to) params.set('to', period.to);
    if (period.branchId) params.set('branch_id', period.branchId);
  }
  const query = params.toString();
  const response = await request(`/api/v1/owner/overview${query ? `?${query}` : ''}`);
  if (!response.ok) throw new Error('No se pudo cargar el resumen del negocio.');
  return response.json() as Promise<OwnerOverviewResponse>;
}

export interface DebtOverrideCheckInAlert {
  id: string;
  category: 'debt_override_checkin';
  branch_id: string;
  branch_name?: string;
  member_id: string;
  member_name: string;
  member_number?: string;
  authorized_by_id?: string;
  authorized_by_name: string;
  occurred_at: string;
  notes?: string;
}

export interface AttendanceCorrectionAlert {
  id: string;
  category: 'attendance_correction';
  branch_id: string;
  branch_name?: string;
  staff_profile_id: string;
  staff_member_name: string;
  corrected_by_id?: string;
  corrected_by_name: string;
  reason: string;
  details?: string;
  occurred_at: string;
}

export interface CostIncreaseAlert {
  id?: string;
  category?: 'cost_increase';
  purchase_id: string;
  product_id: string;
  product_name: string;
  previous_cost_minor: number;
  unit_cost_minor: number;
  recorded_at: string;
}

export interface InventoryWasteAlert {
  id: string;
  category: 'inventory_waste';
  branch_id: string;
  branch_name?: string;
  product_id: string;
  product_name: string;
  product_unit: string;
  quantity: number;
  unit_cost_minor: number;
  unit_price_minor: number;
  total_cost_minor: number;
  total_price_minor: number;
  reason: string;
  recorded_by_id?: string;
  recorded_by_name: string;
  occurred_at: string;
}

export type SalesAlertSubtype =
  | 'pending_payment'
  | 'pending_transfer'
  | 'product_refund'
  | 'failed_payment'
  | 'sale_cancellation';

export interface SalesAlert {
  id: string;
  category: 'sales';
  subtype: SalesAlertSubtype;
  subtype_label?: string;
  branch_id: string;
  branch_name?: string;
  order_id?: string | null;
  order_kind?: 'product' | 'membership';
  member_id?: string | null;
  member_name?: string | null;
  member_number?: string | null;
  items_summary: string;
  product_name?: string;
  quantity?: number;
  amount_minor: number;
  total_minor?: number | null;
  paid_minor?: number | null;
  payment_method?: string | null;
  payment_status?: string | null;
  payout_method?: 'cash' | 'card' | null;
  disposition?: 'restock' | 'waste' | null;
  reason?: string | null;
  recorded_by_id?: string;
  recorded_by_name: string;
  occurred_at: string;
}

export type OwnerOverviewAlert =
  | DebtOverrideCheckInAlert
  | AttendanceCorrectionAlert
  | CostIncreaseAlert
  | InventoryWasteAlert
  | SalesAlert;

export interface OwnerOverviewAlertsResponse {
  alerts: OwnerOverviewAlert[];
  total?: number;
  sales_count?: number;
}

export async function getOwnerOverviewAlerts(
  request: AuthenticatedRequest,
  branchId?: string,
  window: { from?: string; to?: string } = {}
): Promise<OwnerOverviewAlertsResponse> {
  const params = new URLSearchParams();
  if (branchId) params.set('branch_id', branchId);
  if (window.from) params.set('from', window.from);
  if (window.to) params.set('to', window.to);
  const query = params.size ? `?${params}` : '';
  const response = await request(`/api/v1/owner/overview/alerts${query}`);
  if (!response.ok) throw new Error('No se pudieron cargar las alertas del negocio.');
  const data = await response.json() as unknown;
  if (Array.isArray(data)) {
    return { alerts: data as OwnerOverviewAlert[], total: data.length };
  }
  const record = data as { alerts?: OwnerOverviewAlert[]; total?: number };
  return {
    alerts: Array.isArray(record.alerts) ? record.alerts : [],
    total: typeof record.total === 'number' ? record.total : (record.alerts?.length ?? 0),
  };
}

export interface SyncAuditFlag { id: string; branch_id: string; shift_id?: string | null; kind: string; created_at: string }

/** Open (unresolved) discrepancies raised while reconciling offline work. */
export async function listOpenSyncFlags(request: AuthenticatedRequest, branchId: string): Promise<SyncAuditFlag[]> {
  const response = await request(`/api/v1/sync/audit-flags?branch_id=${encodeURIComponent(branchId)}&limit=500`);
  if (!response.ok) throw new Error('No se pudieron cargar los registros hechos sin internet.');
  const data = await response.json() as unknown;
  return Array.isArray(data) ? data as SyncAuditFlag[] : [];
}

/** Formats a shift window ("04 nov, 09:00 – 18:30") in the branch timezone; empty when the API sent no times. */
export function formatShiftWindow(openedAt: string | null | undefined, closedAt: string | null | undefined, timezone: string): string {
  const parse = (value: string | null | undefined) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  };
  const opened = parse(openedAt), closed = parse(closedAt);
  if (!opened && !closed) return '';
  const zone = { timeZone: timezone };
  const day = (d: Date) => {
    const parts = new Intl.DateTimeFormat('es-MX', { ...zone, day: '2-digit', month: 'short' }).formatToParts(d);
    const get = (type: string) => parts.find(part => part.type === type)?.value.replace('.', '') ?? '';
    return `${get('day')} ${get('month')}`;
  };
  const time = (d: Date) => new Intl.DateTimeFormat('es-MX', { ...zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  if (!opened) return `Cierre ${day(closed!)}, ${time(closed!)}`;
  if (!closed) return `${day(opened)}, ${time(opened)} – sin cierre`;
  return day(opened) === day(closed)
    ? `${day(opened)}, ${time(opened)} – ${time(closed)}`
    : `${day(opened)} ${time(opened)} – ${day(closed)} ${time(closed)}`;
}
