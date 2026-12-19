import { Link } from 'react-router';
import { formatMoney } from '@/shared/formatters/money';
import { formatDateKey } from '@/shared/formatters/date';
import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import type { OwnerOverviewResponse } from '../../api/ownerOverviewApi';
import { Button, Notice, PageHeader, Panel, SkeletonBentoOverview, TableRegion } from '../../shared/ui';
import { PeriodFields } from './PeriodFields';
import { LiveOverview } from './LiveOverview';
import { OverviewGrid } from './OverviewGrid';
import { PENDING_TRANSFER_VIEW } from './PendingTransferQueue';
import './Overview.css';

export function Overview({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  return <LiveOverview apiRequest={apiRequest} />;
}

/** `null` means the request failed. */
export type PendingTransfers = { count: number; amountMinor: number } | null;

interface OverviewViewProps {
  period: ReportingPeriod;
  setPeriod: (period: ReportingPeriod) => void;
  data: OwnerOverviewResponse | null;
  /** `undefined` while loading. */
  transfers?: PendingTransfers;
  timezone: string;
  updatedAt?: Date;
  stale?: boolean;
  onRefresh: () => void;
  /** Branch whose numbers are shown; the selector only appears with more than one option. */
  branch?: { options: { id: string; name: string }[]; value: string; onChange: (id: string) => void };
  loading?: boolean;
  error?: string;
}

/** Stock and lockers are solved in Inventory; every other category is detailed in the alerts center. */
const INVENTORY_CATEGORIES = ['Stock bajo', 'Casilleros vencidos'];

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="overview-stat-box">
    <span className="overview-stat-label">{label}</span>
    <span className="overview-stat-value">{value}</span>
  </div>;
}

function OverviewSections({ data, transfers }: { data: OwnerOverviewResponse; transfers?: PendingTransfers }) {
  const { finances, members, attendance, inventory, staff, alerts, operations, cancellations } = data;
  const reportSearch = `?${new URLSearchParams({ branch_id: data.period.branch_id, from: data.period.from, to: data.period.to })}`;
  const pending = [
    ...alerts.category_counts.map(row => ({ label: `${row.category}: ${row.count}`,
      to: INVENTORY_CATEGORIES.includes(row.category) ? '/owner/inventory' : `/owner/alerts${reportSearch}` })),
    ...(transfers?.count ? [{ label: `Transferencias pendientes: ${transfers.count} · ${formatMoney(transfers.amountMinor)} MXN`,
      to: `/owner/history?${new URLSearchParams({ view: PENDING_TRANSFER_VIEW, branch_id: data.period.branch_id })}` }] : []),
    ...(operations?.open_sync_flags_count ? [{ label: `Incidencias de sincronización: ${operations.open_sync_flags_count}`,
      to: `/owner/alerts${reportSearch}` }] : []),
  ];

  return <OverviewGrid>
    <Panel className="clay-card overview-pillar-card overview-attention">
      <h2>Requiere atención</h2>
      {pending.length > 0 && <ul>{pending.map(item => <li key={item.label}><Link to={item.to}>{item.label}</Link></li>)}</ul>}
      {transfers === null && <p>No se pudieron cargar las transferencias pendientes.</p>}
      {transfers === undefined && <p role="status">Cargando transferencias pendientes…</p>}
      {pending.length === 0 && transfers && <p className="muted">Nada pendiente por revisar.</p>}
    </Panel>

    <Panel className="clay-card overview-pillar-card overview-wide">
      <h2>Dinero</h2>
      <div className="overview-kpi-highlight">
        <p className="text-3xl font-bold">{formatMoney(data.pulse.confirmed_minor)} MXN</p>
        <p className="muted">
          {finances.confirmed_count ? `${finances.confirmed_count} cobros confirmados. No incluye fondo inicial ni transferencias pendientes.`
            : 'No hay cobros confirmados en este periodo.'}
        </p>
      </div>
      <TableRegion label="Cobros por método">
        <table>
          <caption>{formatDateKey(data.period.from)} a {formatDateKey(data.period.to)} · MXN</caption>
          <thead><tr><th scope="col">Método</th><th scope="col">Confirmado</th></tr></thead>
          <tbody>
            {finances.by_method ? finances.by_method.flatMap(row => [
              <tr key={row.method}>
                <td>{row.method === 'credit' ? 'Saldo a favor' : row.label}
                  {row.refunds_minor > 0 && <p className="muted">Bruto {formatMoney(row.gross_minor)} − reembolsos {formatMoney(row.refunds_minor)}</p>}</td>
                <td>{formatMoney(row.amount_minor)}</td>
              </tr>,
              ...(row.terminals ?? []).map(terminal => (
                <tr key={`${row.method}-${terminal.terminal_id ?? 'sin-terminal'}`}>
                  <td className="muted">Point · {terminal.terminal_name ?? 'Sin terminal asignada'} ({terminal.count})</td>
                  <td>{formatMoney(terminal.amount_minor)}</td>
                </tr>
              )),
            ]) : <>
              <tr><td>Efectivo</td><td>{formatMoney(finances.cash_minor)}</td></tr>
              <tr><td>Tarjeta</td><td>{formatMoney(finances.card_minor)}</td></tr>
            </>}
          </tbody>
        </table>
      </TableRegion>
      <div className="overview-stats-row">
        <Stat label="Venta de productos" value={`${formatMoney(inventory.retail_revenue_minor)} MXN · ${inventory.retail_units_sold} unidades`} />
        {operations && <Stat label="Cajas abiertas ahora" value={`${operations.open_shifts_count} de ${operations.registers_count}`} />}
      </div>
      {cancellations && cancellations.total_count > 0 && <div>
        <h3>Cancelaciones y reembolsos</h3>
        <ul>
          <li>Ventas de producto canceladas: {cancellations.product_sales.count}</li>
          <li>Reembolsos de producto: {cancellations.product_refunds.count} · {formatMoney(cancellations.product_refunds.amount_minor)} MXN</li>
          <li>Rentas canceladas: {cancellations.rental_cancellations.count} · reembolsado {formatMoney(cancellations.rental_cancellations.refund_amount_minor)} MXN · deuda cancelada {formatMoney(cancellations.rental_cancellations.cancelled_debt_minor)} MXN</li>
        </ul>
      </div>}
      {finances.deposits && <p className="muted" data-testid="deposits-line">
        Depósitos de renta en custodia (no son ingreso): recibidos {formatMoney(finances.deposits.held_minor)} · devueltos {formatMoney(finances.deposits.refunded_minor)} · retenidos {formatMoney(finances.deposits.retained_minor)} MXN
      </p>}
      <div className="overview-card-actions"><Link to={`/owner/expenses${reportSearch}`}>Ver finanzas →</Link></div>
    </Panel>

    <Panel className="clay-card overview-pillar-card">
      <h2>Socios</h2>
      <div className="overview-kpi-highlight">
        <p className="text-3xl font-bold">{members.active_members} activos</p>
        <p className="muted">{members.active_percent}% de {members.total_members} socios con membresía registrada.</p>
      </div>
      <div className="overview-stats-row">
        <Stat label="Vencen en 7 días" value={members.expiring_soon_count} />
        <Stat label="Vencidos" value={members.expired_count} />
        <Stat label="Nuevas en el periodo" value={attendance.memberships_sold_count} />
        <Stat label="Renovaciones en el periodo" value={attendance.memberships_renewed_count} />
      </div>
      <div className="overview-card-actions"><Link to="/owner/members">Ver socios →</Link></div>
    </Panel>

    <Panel className="clay-card overview-pillar-card">
      <h2>Visitas</h2>
      <div className="overview-kpi-highlight">
        <p className="text-3xl font-bold">{attendance.total_check_ins}</p>
        <p className="muted">Entradas registradas en el periodo.</p>
      </div>
      <div className="overview-stats-row">
        <Stat label="Hora pico" value={attendance.peak_hour === null ? 'Sin datos' : `${String(attendance.peak_hour).padStart(2, '0')}:00`} />
      </div>
      <div className="overview-card-actions"><Link to={`/owner/attendance${reportSearch}`}>Ver afluencia →</Link></div>
    </Panel>

    <Panel className="clay-card overview-pillar-card overview-wide">
      <h2>Equipo</h2>
      <div className="overview-stats-row">
        <Stat label="En turno ahora" value={staff.staff_on_duty_count} />
        <Stat label="Ausencias hoy" value={staff.staff_absent_count} />
        <Stat label="Próximo pago" value={`${formatDateKey(staff.next_payday)} (${staff.days_until_payday} días)`} />
        <Stat label="Nómina semanal estimada" value={`${formatMoney(staff.estimated_payroll_minor)} MXN`} />
      </div>
      <div className="overview-card-actions"><Link to="/owner/staff">Ver equipo →</Link></div>
    </Panel>
  </OverviewGrid>;
}

export function OverviewView({ period, setPeriod, data, transfers, timezone, updatedAt, stale, onRefresh, branch, loading, error }: OverviewViewProps) {
  return (
    <div className="overview-page">
      <PageHeader
        eyebrow="PROPIETARIO · VISIÓN DEL PERIODO"
        title="Resumen del negocio"
        description="Cobros confirmados y diferencias observadas para revisar; no es un estado de resultados."
      />

      <Panel>
        {branch && branch.options.length > 1 && (
          <label>
            Sucursal{' '}
            <select value={branch.value} onChange={event => branch.onChange(event.target.value)}>
              {branch.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
        )}
        <PeriodFields period={period} onChange={setPeriod} source="registros del negocio" timezone={timezone} />
        <div className="overview-refresh">
          {data && updatedAt && <span className="muted">
            Actualizado {updatedAt.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
          </span>}
          <Button variant="secondary" loading={loading} onClick={onRefresh}>Actualizar</Button>
        </div>
      </Panel>
      {loading && !data && <SkeletonBentoOverview label="Cargando resumen…" />}
      {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
      {stale && <div role="alert">
        <Notice tone="warning">No se pudo actualizar el resumen. Se muestran los últimos datos disponibles para esta sucursal y periodo.</Notice>
      </div>}
      {!validPeriod(period) ? (
        <div role="alert" className="overview-invalid-alert">
          <Notice tone="warning">
            No se calculan resultados para un periodo inválido; la fecha final no puede ser anterior a la inicial.
          </Notice>
        </div>
      ) : data && <OverviewSections data={data} transfers={transfers} />}
    </div>
  );
}
