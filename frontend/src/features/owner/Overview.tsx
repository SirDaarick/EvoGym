import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatMoney } from '@/shared/formatters/money';
import { formatDateKey } from '@/shared/formatters/date';
import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import type { OverviewMethodRow, OwnerOverviewResponse } from '../../api/ownerOverviewApi';
import { Button, Notice, PageHeader, Panel, SkeletonBentoOverview } from '../../shared/ui';
import { activeHours, BarList, ChangeBadge, ColumnChart, ShareMeter } from '../../shared/charts';
import { PeriodFields } from './PeriodFields';
import { LiveOverview } from './LiveOverview';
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

export const OVERVIEW_DESCRIPTION = 'Cómo va el gimnasio en cada área. Entra a cualquiera para ver su detalle.';

/** Stock and lockers are solved in Inventory; every other category is detailed in the alerts center. */
const INVENTORY_CATEGORIES = ['Stock bajo', 'Casilleros vencidos'];

const count = (value: number) => value.toLocaleString('es-MX');
const shortDay = (key: string) => key.slice(5).split('-').reverse().join('/');
const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="overview-stat-box">
    <span className="overview-stat-label">{label}</span>
    <span className="overview-stat-value">{value}</span>
  </div>;
}

function Area({ title, to, link, className = '', children }: { title: string; to: string; link: string; className?: string; children: ReactNode }) {
  return <Panel className={`clay-card overview-pillar-card ${className}`}>
    <h2>{title}</h2>
    {children}
    <div className="overview-card-actions"><Link to={to}>{link} →</Link></div>
  </Panel>;
}

function methodDetail(row: OverviewMethodRow): ReactNode {
  const parts = [
    ...(row.refunds_minor > 0 ? [`Cobrado ${formatMoney(row.gross_minor)} − devuelto ${formatMoney(row.refunds_minor)}`] : []),
    ...(row.terminals ?? []).map(terminal => `${terminal.terminal_name ?? 'Sin terminal asignada'} (${terminal.count}): ${formatMoney(terminal.amount_minor)}`),
  ];
  return parts.length > 0 && parts.map(part => <span key={part} className="block">{part}</span>);
}

function OverviewSections({ data, transfers }: { data: OwnerOverviewResponse; transfers?: PendingTransfers }) {
  const { finances, members, attendance, inventory, staff, alerts, operations, cancellations, daily, previous } = data;
  const reportSearch = `?${new URLSearchParams({ branch_id: data.period.branch_id, from: data.period.from, to: data.period.to })}`;
  const pending = [
    ...alerts.category_counts.map(row => ({ label: `${row.category}: ${row.count}`,
      to: INVENTORY_CATEGORIES.includes(row.category) ? '/owner/inventory' : `/owner/alerts${reportSearch}` })),
    ...(transfers?.count ? [{ label: `Transferencias pendientes: ${transfers.count} · ${formatMoney(transfers.amountMinor)} MXN`,
      to: `/owner/history?${new URLSearchParams({ view: PENDING_TRANSFER_VIEW, branch_id: data.period.branch_id })}` }] : []),
    ...(operations?.open_sync_flags_count ? [{ label: `Registros sin internet por revisar: ${operations.open_sync_flags_count}`,
      to: `/owner/alerts${reportSearch}` }] : []),
  ];
  const methods = finances.by_method ?? [
    { method: 'cash' as const, label: 'Efectivo', count: 0, gross_minor: finances.cash_minor, refunds_minor: 0, amount_minor: finances.cash_minor },
    { method: 'card' as const, label: 'Tarjeta', count: 0, gross_minor: finances.card_minor, refunds_minor: 0, amount_minor: finances.card_minor },
  ];
  const openHours = attendance.hourly && activeHours(attendance.hourly, row => row.visits);

  return <div className="overview-grid">
    <Panel className="clay-card overview-pillar-card overview-attention">
      <h2>Requiere atención</h2>
      {pending.length > 0 && <ul>{pending.map(item => <li key={item.label}><Link to={item.to}>{item.label}</Link></li>)}</ul>}
      {transfers === null && <p>No se pudieron cargar las transferencias pendientes.</p>}
      {transfers === undefined && <p role="status">Cargando transferencias pendientes…</p>}
      {pending.length === 0 && transfers && <p className="muted">Nada pendiente por revisar.</p>}
    </Panel>

    <Area title="Finanzas" to={`/owner/expenses${reportSearch}`} link="Ver finanzas" className="overview-span-8">
      <div className="overview-kpi-highlight">
        <p className="overview-figure">{formatMoney(data.pulse.confirmed_minor)} MXN</p>
        {previous && <ChangeBadge current={data.pulse.confirmed_minor} previous={previous.confirmed_minor} />}
        <p className="muted">{finances.confirmed_count ? `Cobrado en ${count(finances.confirmed_count)} pagos.` : 'No hay cobros en este periodo.'}
          {finances.expenses_minor !== undefined && ` Gastos: ${formatMoney(finances.expenses_minor)} MXN.`}</p>
      </div>
      {daily && daily.length > 1 && <ColumnChart ariaLabel="Dinero cobrado por día" format={value => formatMoney(value)}
        data={daily.map(day => ({ key: day.date, label: shortDay(day.date), value: day.income_minor }))} />}
      <div className="overview-split">
        <div><h3>Cómo pagaron</h3>
          <BarList label="Cobros por método de pago" rows={methods.map(row => ({ key: row.method, label: row.method === 'credit' ? 'Saldo a favor' : row.label,
            value: row.amount_minor, display: formatMoney(row.amount_minor), detail: methodDetail(row) }))} /></div>
        <div><h3>Qué se cobró</h3>
          <BarList label="Cobros por tipo de venta" rows={(finances.by_family ?? [{ label: 'Productos', amount_minor: inventory.retail_revenue_minor }])
            .map(row => ({ key: row.label, label: row.label, value: row.amount_minor, display: formatMoney(row.amount_minor) }))} />
          {cancellations && cancellations.total_count > 0 && <div className="overview-note">
            <h3>Cancelaciones y reembolsos</h3>
            <ul>
              {cancellations.product_sales.count > 0 && <li>Ventas canceladas: {cancellations.product_sales.count}</li>}
              {cancellations.product_refunds.count > 0 && <li>Productos devueltos: {cancellations.product_refunds.count} · {formatMoney(cancellations.product_refunds.amount_minor)} MXN</li>}
              {cancellations.rental_cancellations.count > 0 && <li>Rentas canceladas: {cancellations.rental_cancellations.count} · devuelto {formatMoney(cancellations.rental_cancellations.refund_amount_minor)} MXN</li>}
            </ul>
          </div>}
        </div>
      </div>
      {finances.deposits && finances.deposits.held_minor + finances.deposits.refunded_minor + finances.deposits.retained_minor > 0 && <p className="muted" data-testid="deposits-line">
        Depósitos de casilleros y guantes (no son ganancia): recibidos {formatMoney(finances.deposits.held_minor)} · devueltos {formatMoney(finances.deposits.refunded_minor)} · retenidos {formatMoney(finances.deposits.retained_minor)} MXN
      </p>}
    </Area>

    <Area title="Visitas" to={`/owner/attendance${reportSearch}`} link="Ver visitas" className="overview-span-4">
      <div className="overview-kpi-highlight">
        <p className="overview-figure">{count(attendance.total_check_ins)}</p>
        {previous && <ChangeBadge current={attendance.total_check_ins} previous={previous.total_check_ins} />}
        <p className="muted">Entradas en el periodo.</p>
      </div>
      {openHours && <><h3>A qué hora vienen</h3>
        <ColumnChart tone="visits" highlightMax ariaLabel="Visitas por hora del día" height={140} format={value => `${count(value)} visitas`}
          data={openHours.map(row => ({ key: String(row.hour), label: hourLabel(row.hour), value: row.visits }))} /></>}
      {daily && daily.length > 1 && <><h3>Día por día</h3>
        <ColumnChart tone="visits" ariaLabel="Visitas por día" height={100} format={value => `${count(value)} visitas`}
          data={daily.map(day => ({ key: day.date, label: shortDay(day.date), value: day.visits }))} /></>}
      <div className="overview-stats-row">
        <Stat label="Hora pico" value={attendance.peak_hour === null ? 'Sin datos' : hourLabel(attendance.peak_hour)} />
        {daily && <Stat label="Promedio por día" value={count(Math.round(attendance.total_check_ins / daily.length))} />}
      </div>
    </Area>

    <Area title="Socios" to="/owner/members" link="Ver socios" className="overview-span-4">
      <div className="overview-kpi-highlight">
        <p className="overview-figure">{count(members.active_members)} activos</p>
        <ShareMeter value={members.active_members} total={members.total_members} label={`De ${count(members.total_members)} socios que han tenido membresía`} />
      </div>
      <div className="overview-stats-row">
        <Stat label="Vencen en 7 días" value={count(members.expiring_soon_count)} />
        <Stat label="Vencidos" value={count(members.expired_count)} />
        <Stat label="Nuevas en el periodo" value={count(attendance.memberships_sold_count)} />
        <Stat label="Renovaciones en el periodo" value={count(attendance.memberships_renewed_count)} />
        {members.debtors_count !== undefined && <Stat label="Deben dinero" value={count(members.debtors_count)} />}
        {members.debt_minor !== undefined && <Stat label="Total que deben" value={formatMoney(members.debt_minor)} />}
      </div>
    </Area>

    <Area title="Inventario" to="/owner/inventory" link="Ver inventario" className="overview-span-4">
      <div className="overview-kpi-highlight">
        <p className="overview-figure">{formatMoney(inventory.retail_revenue_minor)} MXN</p>
        <p className="muted">{count(inventory.retail_units_sold)} productos vendidos.</p>
      </div>
      {inventory.top_products && <><h3>Lo más vendido</h3>
        <BarList label="Productos más vendidos" empty="Sin ventas de productos." rows={inventory.top_products.map(row => ({ key: row.name, label: row.name,
          value: row.units, display: `${count(row.units)} pzas.` }))} /></>}
      {inventory.low_stock_items && inventory.low_stock_items.length > 0 && <><h3>Por acabarse</h3>
        <ul className="overview-plain-list">{inventory.low_stock_items.map(row => <li key={row.name}><span>{row.name}</span><strong>{row.quantity <= 0 ? 'Agotado' : `Quedan ${row.quantity}`}</strong></li>)}</ul></>}
    </Area>

    <div className="overview-span-4 overview-stack">
      <Area title="Turno" to="/owner/shifts" link="Ver turno">
        <div className="overview-stats-row">
          {operations && <Stat label="Cajas abiertas ahora" value={`${operations.open_shifts_count} de ${operations.registers_count}`} />}
          <Stat label="Cortes con diferencia" value={finances.shift_discrepancies.length} />
          <Stat label="Diferencia total" value={formatMoney(finances.shift_discrepancies.reduce((total, row) => total + row.difference_minor, 0))} />
        </div>
      </Area>
      <Area title="Personal" to="/owner/staff" link="Ver personal">
        <div className="overview-stats-row">
          <Stat label="Trabajando ahora" value={staff.staff_total_count === undefined ? staff.staff_on_duty_count : `${staff.staff_on_duty_count} de ${staff.staff_total_count}`} />
          <Stat label="Faltas hoy" value={staff.staff_absent_count} />
          <Stat label="Próximo pago" value={`${formatDateKey(staff.next_payday)} (${staff.days_until_payday === 0 ? 'hoy' : `en ${staff.days_until_payday} ${staff.days_until_payday === 1 ? 'día' : 'días'}`})`} />
          <Stat label="Sueldos de la semana" value={`${formatMoney(staff.estimated_payroll_minor)} MXN`} />
        </div>
      </Area>
    </div>
  </div>;
}

export function OverviewView({ period, setPeriod, data, transfers, timezone, updatedAt, stale, onRefresh, branch, loading, error }: OverviewViewProps) {
  return (
    <div className="overview-page">
      <PageHeader eyebrow="RESUMEN" title="Resumen del negocio" description={OVERVIEW_DESCRIPTION} />
      <PeriodFields period={period} onChange={setPeriod} timezone={timezone}>
        {branch && branch.options.length > 1 && (
          <label>
            Sucursal{' '}
            <select value={branch.value} onChange={event => branch.onChange(event.target.value)}>
              {branch.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
        )}
        {data && updatedAt && <span className="muted">
          Actualizado {updatedAt.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}
        </span>}
        <Button variant="secondary" loading={loading} onClick={onRefresh}>Actualizar</Button>
      </PeriodFields>
      {loading && !data && <SkeletonBentoOverview label="Cargando resumen…" />}
      {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
      {stale && <div role="alert">
        <Notice tone="warning">No se pudo actualizar. Estás viendo los últimos datos disponibles.</Notice>
      </div>}
      {validPeriod(period) && data && <OverviewSections data={data} transfers={transfers} />}
    </div>
  );
}
