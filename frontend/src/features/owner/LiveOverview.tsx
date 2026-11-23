import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { listBranches, type BranchItem } from '../../api/inventoryApi';
import { useAdminBranch, useBranchFilter } from '../../app/AdminBranchContext';
import { getGimiOverview } from '../../api/ownerGimiApi';
import { formatShiftWindow, getOwnerOverview, type OwnerOverviewResponse } from '../../api/ownerOverviewApi';
import { Button, Notice, PageHeader, SkeletonBentoOverview } from '../../shared/ui';
import { OverviewView } from './Overview';
import { PendingTransferQueue } from './PendingTransferQueue';

export function LiveOverview({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  const [params, setParams] = useSearchParams();
  const [defaultPeriod, setDefaultPeriod] = useState<ReportingPeriod | null>(null);
  const from = params.get('from');
  const to = params.get('to');
  const period = defaultPeriod || from !== null || to !== null
    ? { from: from ?? defaultPeriod?.from ?? '', to: to ?? defaultPeriod?.to ?? '' }
    : null;
  const updateParams = (values: Record<string, string>) =>
    setParams(current => new URLSearchParams({ ...Object.fromEntries(current), ...values }), { replace: true });
  const [snapshot, setSnapshot] = useState<{
    scope: string; request: AuthenticatedRequest; data: OwnerOverviewResponse; updatedAt: Date; stale: boolean;
  } | null>(null);
  const [failedScope, setFailedScope] = useState<string | null>(null);
  const [gimiSummary, setGimiSummary] = useState<{ resolutionRate: number; totalConversations: number } | null>(null);
  const [reload, setReload] = useState(0);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const branchId = useBranchFilter();
  const headerOwnsBranch = Boolean(useAdminBranch()?.branchId);
  const scope = JSON.stringify([branchId, period?.from, period?.to]);
  const data = snapshot?.request === apiRequest ? snapshot.data : null;
  const hasSnapshot = Boolean(data && snapshot?.scope === scope);
  const failed = failedScope === scope;
  const loading = (!period || validPeriod(period)) && !hasSnapshot && !failed;
  const error = failed && !hasSnapshot ? 'No se pudo cargar el resumen del negocio.' : '';
  const refresh = () => setReload(value => value + 1);
  useEffect(() => {
    let active = true;
    void listBranches(apiRequest).then(list => { if (active && Array.isArray(list)) setBranches(list); }).catch(() => {});
    return () => { active = false; };
  }, [apiRequest]);
  useEffect(() => {
    const timer = setInterval(() => setReload(value => value + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (period && !validPeriod(period)) return;
    let active = true;
    void getOwnerOverview(apiRequest, { ...period, branchId: branchId || undefined }).then(result => {
      if (!active) return;
      setSnapshot({ scope, request: apiRequest, data: result, updatedAt: new Date(), stale: false });
      setFailedScope(null);
      if (!period) setDefaultPeriod({ from: result.period.from, to: result.period.to });
    }).catch(() => {
      if (!active) return;
      setFailedScope(scope);
      setSnapshot(current => current?.scope === scope && current.request === apiRequest
        ? { ...current, stale: true } : current);
    });
    void getGimiOverview(apiRequest).then(result => {
      if (active) setGimiSummary(result.kpis ? { resolutionRate: result.kpis.autonomous_rate, totalConversations: result.kpis.total_conversations } : null);
    }).catch(() => { if (active) setGimiSummary(null); });
    return () => { active = false; };
  }, [apiRequest, period?.from, period?.to, branchId, reload, scope]);

  if (!data && period && !validPeriod(period)) return <div className="overview-page">
    <PageHeader eyebrow="PROPIETARIO · VISIÓN DEL PERIODO" title="Resumen del negocio"
      description="Restablece las fechas para consultar el resumen." />
    <div role="alert"><Notice tone="error">El periodo seleccionado no es válido.</Notice></div>
    <button type="button" onClick={() => setParams(current => {
      const next = new URLSearchParams(current);
      next.delete('from');
      next.delete('to');
      return next;
    }, { replace: true })}>Restablecer periodo</button>
  </div>;
  if (!period || !data) return <div className="overview-page">
    <PageHeader eyebrow="PROPIETARIO · VISIÓN DEL PERIODO" title="Resumen del negocio" description="Cobros confirmados y diferencias observadas para revisar; no es un estado de resultados." />
    {loading && <SkeletonBentoOverview label="Cargando resumen…" />}
    {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
    {error && <Button variant="secondary" onClick={refresh}>Actualizar</Button>}
  </div>;

  const { finances, members, attendance, inventory, alerts, staff } = data;
  const hour = (value: number | null) => value === null ? 'Sin datos' : `${String(value).padStart(2, '0')}:00`;
  return <OverviewView period={period} setPeriod={value => updateParams({ from: value.from, to: value.to })}
    pendingTransferPanel={<PendingTransferQueue apiRequest={apiRequest} summary refresh={reload} />}
    reportSearch={`?${new URLSearchParams({ branch_id: data.period.branch_id, from: data.period.from, to: data.period.to })}`}
    loading={loading} error={error} summary={validPeriod(period) && hasSnapshot ? {
    confirmedMinor: data.pulse.confirmed_minor, confirmedCount: finances.confirmed_count,
    cashMinor: finances.cash_minor, cardMinor: finances.card_minor, transferPendingMinor: finances.pending_transfer_minor,
    shiftDiscrepancies: finances.shift_discrepancies.map(row => ({ id: row.shift_id, registerName: row.register_name ?? undefined,
      window: formatShiftWindow(row.opened_at, row.closed_at, data.period.timezone), cashDifferenceMinor: row.difference_minor })),
    byMethod: finances.by_method?.map(row => ({ method: row.method, label: row.method === 'credit' ? 'Saldo a favor' : row.label, count: row.count, grossMinor: row.gross_minor,
      refundsMinor: row.refunds_minor, amountMinor: row.amount_minor, terminals: row.terminals?.map(t => ({
        id: t.terminal_id ?? 'sin-terminal', name: t.terminal_name ?? 'Sin terminal asignada', count: t.count, amountMinor: t.amount_minor })) })),
    cancellations: data.cancellations && { totalCount: data.cancellations.total_count, productSales: data.cancellations.product_sales.count,
      productRefunds: { count: data.cancellations.product_refunds.count, amountMinor: data.cancellations.product_refunds.amount_minor },
      rental: { count: data.cancellations.rental_cancellations.count, refundMinor: data.cancellations.rental_cancellations.refund_amount_minor,
        cancelledDebtMinor: data.cancellations.rental_cancellations.cancelled_debt_minor,
        unreviewedCount: data.cancellations.rental_cancellations.unreviewed_count } },
    deposits: finances.deposits && { heldMinor: finances.deposits.held_minor, refundedMinor: finances.deposits.refunded_minor,
      retainedMinor: finances.deposits.retained_minor },
    countDiscrepancies: finances.count_discrepancies.map((row, index) => ({ id: `${row.shift_id}-${index}`,
      shiftId: row.shift_id, productName: row.product, variance: row.expected_quantity === null ? null : row.physical_quantity - row.expected_quantity })),
  } : null} attendance={{ liveOccupancyCount: attendance.live_occupancy_count, gymCapacity: attendance.gym_capacity,
    liveOccupancyPercent: attendance.gym_capacity ? Math.round(100 * attendance.live_occupancy_count / attendance.gym_capacity) : 0,
    peakHour: { label: hour(attendance.peak_hour) }, valleyHour: { label: hour(attendance.valley_hour) }, averageDurationMinutes: 0 }}
    memberAnalytics={{ activePercent: members.active_percent, activeMembers: members.active_members, totalMembers: members.total_members,
      tenure: { medianMonths: members.median_tenure_months }, expiringSoonCount: members.expiring_soon_count, expiredCount: members.expired_count }}
    inventory={{ kpis: { activeProductsCount: inventory.active_products_count, lowStockCount: inventory.low_stock_count,
      totalUnitsSold: inventory.retail_units_sold } }}
    alertsResult={{ totalCount: alerts.total_count, categoryCounts: alerts.category_counts.map(row => ({
      category: row.category, label: row.category, color: 'var(--color-warning, #d68b19)', count: row.count,
    })) }} gimiSummary={gimiSummary} retailRevenueMinor={inventory.retail_revenue_minor}
    onRefresh={refresh}
    branch={headerOwnsBranch ? undefined : { options: branches, value: branchId || data.period.branch_id, onChange: id => updateParams({ branch_id: id }) }}
    live={{ updatedAt: snapshot?.updatedAt, stale: hasSnapshot && snapshot?.stale, operations: data.operations && { registers: data.operations.registers_count,
      openShifts: data.operations.open_shifts_count, syncFlags: data.operations.open_sync_flags_count },
      timezone: data.period.timezone, totalCheckIns: attendance.total_check_ins, sold: attendance.memberships_sold_count,
      renewed: attendance.memberships_renewed_count, payday: staff.next_payday, daysUntilPayday: staff.days_until_payday,
      payrollMinor: staff.estimated_payroll_minor, onDuty: staff.staff_on_duty_count, absent: staff.staff_absent_count }} />;
}
