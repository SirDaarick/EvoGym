import { formatMoney, parseMoney } from '@/shared/formatters/money';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Chart } from '@tanstack/charts/react';
import { barX, defineChart, text } from '@tanstack/charts';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { pie, polar, radialArc } from '@tanstack/charts/polar';
import { flexRender, getCoreRowModel, getPaginationRowModel, getSortedRowModel, useReactTable } from '@tanstack/react-table';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { HugeiconsIcon } from '@hugeicons/react';
import { Cash01Icon, ChartBarBigIcon, CreditCardIcon, PackageIcon } from '@hugeicons/core-free-icons';
import type { Role, ShiftWindow } from '../../domain/models';
import { rolePath } from '../../app/navigation';
import { useDemo } from '../../demo/DemoProvider';
import { openShift, shiftSummary } from '../../demo/shiftOperations';
import { shiftDashboard, type ShiftActivityRow, type ShiftInventoryRow } from '../../demo/shiftDashboard';
import { Badge, Button, Field, Notice, PageHeader, Panel, SkeletonDetail, SkeletonTable, TableRegion } from '../../shared/ui';
import { ShiftCloseDialog } from './ShiftCloseDialog';
import { ShiftOpenModal } from './ShiftOpenModal';
import { OwnerRegistersOverview } from './OwnerRegistersOverview';
import {
  ShiftApiError, getCurrentShift, getShift, getShiftHistory, getShiftSummary,
  getShiftSnapshot, listCashRegisters, openShift as openApiShift, SHIFT_CHANGED_EVENT,
  type ApiRequest, type CashRegisterDTO, type InventorySnapshotDTO, type ShiftDTO, type ShiftSummaryDTO,
} from '../../api/shiftsApi';
import {
  listStockMovements, listBranchInventory,
  type StockMovementItem,
} from '../../api/inventoryApi';
import { LiveMembershipCheckout } from '../reception/LiveMembershipCheckout';
import { openLocalDb } from '../../offline/db';
import { dispatch } from '../../offline/dispatcher';
import { isOnlineHint } from '../../offline/connectivity';
import './ShiftDashboard.css';

interface ApiShiftsProps { role: Role; apiRequest: ApiRequest; actorId: string; actorName: string; }

const FAMILY_LABELS: Record<string, string> = { membership: 'Membresías', product: 'Productos', visit: 'Visitas', supplement: 'Suplementos', glove: 'Guantes', locker: 'Casilleros', rental: 'Rentas', credit: 'Saldo a favor recibido' };
const METHOD_LABELS: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia', credit: 'Saldo a favor' };
const STOCK_KIND_LABELS = { restock: 'Reposición', waste: 'Merma', sale: 'Venta', return: 'Devolución', open_in: 'Ajuste de apertura', open_out: 'Ajuste de apertura' } as const;
const UNIT_LABELS: Record<string, string> = { piece: 'pza', pieces: 'pzas', unit: 'pza', units: 'pzas' };
const familyLabel = (family: string) => FAMILY_LABELS[family] ?? 'Otros';
const unitLabel = (unit: string) => UNIT_LABELS[unit] ?? unit;
const formatDateTime = (value: string) => new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
type ShiftActivityViewRow = Omit<ShiftActivityRow, 'family'> & { family: string };

interface ShiftDashboardViewProps {
  role: Role;
  shift: {
    id: string;
    status: 'open' | 'closed';
    openedAt: string;
    window: ShiftWindow;
    closedAt?: string;
    expectedCashAtCloseMinor?: number | null;
    countedCashMinor?: number | null;
    cashDifferenceMinor?: number | null;
    expectedOpeningCashMinor?: number | null;
    openingDifferenceMinor?: number | null;
    notes?: string | null;
    closingNotes?: string | null;
    cashDenominations?: { valueMinor: number; quantity: number }[];
  } | null;
  isCurrentOpenShift: boolean;
  hasClosedCurrentShift: boolean;
  shiftOptions?: ReactNode;
  contextControls?: ReactNode;
  emptyMessage?: ReactNode;
  canOpen?: boolean;
  dashboard: {
    confirmedMinor?: number;
    operationCount: number | string;
    pendingTransferMinor?: number;
    expenseMinor?: number;
    expenseCount: number | string;
    expenseDescription?: string;
    expectedCashMinor?: number;
    dataLoaded: boolean;
    paymentMethods: { method: 'cash' | 'card' | 'transfer' | 'credit'; count: number; amountMinor: number }[];
    activities: { family: string; count: number; amountMinor: number }[];
    rows: (Omit<ShiftActivityRow, 'family'> & { family: string })[];
    inventoryRows: ShiftInventoryRow[] | null;
  };
  message: string;
  error: boolean;
  onOpen: () => void;
  onClose: () => void;
  openDialog?: ReactNode;
  closeDialog?: ReactNode;
  onSellMembership?: () => void;
  membershipDialog?: ReactNode;
}

export function Shifts(props: { role: Role; apiRequest?: ApiRequest; actorId?: string; actorName?: string }) {
  if (props.apiRequest) {
    if (!props.actorId || !props.actorName) return <><PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado." /><Panel><p role="alert">No se pudo identificar la sesión autenticada para administrar el turno.</p></Panel></>;
    return <ApiShifts role={props.role} apiRequest={props.apiRequest} actorId={props.actorId} actorName={props.actorName} />;
  }
  return <DemoShifts role={props.role} />;
}

function DemoShifts({ role }: { role: Role }) {
  const { state, transact } = useDemo();
  const [selectedId, setSelectedId] = useState(state.currentShiftId);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [closingOpen, setClosingOpen] = useState(false);
  const [openModalOpen, setOpenModalOpen] = useState(false);
  const selected = role === 'RECEPTION' ? state.currentShiftId : selectedId;
  const shift = state.shifts.find(item => item.id === selected);
  const current = state.shifts.find(item => item.id === state.currentShiftId);
  const summary = shiftSummary(state, selected);
  const dashboard = shiftDashboard(state, selected);
  const expectedCashBreakdown = {
    openingMinor: shift?.openingCashMinor ?? 0,
    receiptsMinor: state.ledger.filter(item => item.shiftId === selected && item.method === 'cash').reduce((total, item) => total + item.amountMinor, 0),
    extrasMinor: (state.extras ?? []).filter(item => item.shiftId === selected).reduce((total, item) => total + item.amountMinor, 0),
    expensesMinor: (state.expenses ?? []).filter(item => item.shiftId === selected).reduce((total, item) => total + item.amountMinor, 0),
  };
  const cash = (value: number | undefined) => value === undefined ? 'Sin registrar' : `${formatMoney(value)} MXN`;
  if (!shift || !dashboard) return <><PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado." /><Panel><p>No hay un turno disponible para mostrar.</p></Panel></>;
  const shiftDate = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(shift.openedAt));
  const shiftName = shift.window.startsWith('06:00') ? 'Matutino' : 'Vespertino';
  const isCurrentOpenShift = shift.status === 'open' && selected === state.currentShiftId;
  const closeDialog = () => { setClosingOpen(false); setTimeout(() => document.getElementById('shift-close-trigger')?.focus(), 0); };
  return <ShiftDashboardView role={role} shift={shift} isCurrentOpenShift={isCurrentOpenShift} hasClosedCurrentShift={current?.status === 'closed'}
    shiftOptions={role === 'OWNER' && <div className="field"><label htmlFor="shift-selection">Turno a consultar</label><select id="shift-selection" value={selectedId} onChange={event => { setSelectedId(event.target.value); setClosingOpen(false); }}>{state.shifts.map(item => <option key={item.id} value={item.id}>{item.window} · {item.status === 'open' ? 'Turno en curso' : 'Turno cerrado'}</option>)}</select></div>}
    dashboard={{ confirmedMinor: dashboard.confirmedMinor, operationCount: dashboard.activities.reduce((total, item) => total + item.count, 0), pendingTransferMinor: dashboard.pendingTransferMinor, expenseMinor: dashboard.expenseMinor, expenseCount: dashboard.expenseCount, expectedCashMinor: dashboard.expectedCashMinor, dataLoaded: true, paymentMethods: dashboard.paymentMethods, activities: dashboard.activities, rows: dashboard.rows, inventoryRows: dashboard.inventoryRows }}
    message={message} error={error} onOpen={() => setOpenModalOpen(true)} onClose={() => setClosingOpen(true)}
    closeDialog={isCurrentOpenShift && closingOpen ? <ShiftCloseDialog key={shift.id} isOpen shiftId={shift.id} shiftName={shiftName} expectedCashMinor={summary.expectedCashMinor} expectedCashBreakdown={expectedCashBreakdown} onClose={closeDialog} onSuccess={() => { setClosingOpen(false); setError(false); setMessage('Cierre registrado.'); }} /> : null}
    openDialog={openModalOpen ? <ShiftOpenModal isOpen state={state} onClose={() => setOpenModalOpen(false)} onConfirm={data => {
      const id = `shift-${crypto.randomUUID()}`;
      const result = transact(currentState => openShift(currentState, { id, window: data.window, openingCashMinor: data.openingCashMinor, cashDenominations: data.cashDenominations, openingCashDenominations: data.cashDenominations, responsibleStaffId: data.responsibleStaffId, responsibleStaffName: data.responsibleStaffName, stockAdjustments: data.stockAdjustments, counts: data.counts }));
      setError(result.status === 'error'); setMessage(result.status === 'error' ? result.message : 'Turno abierto exitosamente.'); if (result.status === 'ok') setSelectedId(id);
    }} /> : null} />;
}

function ShiftDashboardView({ role, shift, isCurrentOpenShift, hasClosedCurrentShift, shiftOptions, contextControls, emptyMessage, canOpen = true, dashboard, message, error, onOpen, onClose, openDialog, closeDialog, onSellMembership, membershipDialog }: ShiftDashboardViewProps) {
  const cash = (value: number | null | undefined) => value == null ? 'Sin registrar' : `${formatMoney(value)} MXN`;
  if (!shift) return <>
    <PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado."
      action={<Button id="shift-open-trigger" disabled={!canOpen} onClick={onOpen}>Abrir Turno</Button>} />
    {contextControls}{shiftOptions}
    {message && <div role={error ? 'alert' : 'status'}><Notice tone={error ? 'error' : 'success'}>{message}</Notice></div>}
    <Panel><p>{emptyMessage ?? 'No hay un turno disponible para mostrar.'}</p></Panel>{openDialog}
  </>;
  const shiftName = shift.window.startsWith('06:00') ? 'Matutino' : 'Vespertino';
  const date = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(shift.openedAt));
  const action = isCurrentOpenShift
    ? <Button id="shift-close-trigger" onClick={onClose}>Cerrar turno</Button>
    : <Button id="shift-open-trigger" disabled={!canOpen} onClick={onOpen}>Abrir Turno</Button>;
  const expectedCash = shift.status === 'closed' ? shift.expectedCashAtCloseMinor : dashboard.expectedCashMinor;
  return <>
    <PageHeader eyebrow="TURNO · CONTROL MANUAL" title={`Turno: ${shiftName} ${date}`} description="Control de cobros, efectivo y actividad del turno." action={action} />
    {contextControls}{shiftOptions}
    <p className="shift-status-label">{shift.status === 'open' ? 'Turno abierto' : 'Turno cerrado'}</p>
    {!closeDialog && !openDialog && message && <div role={error ? 'alert' : 'status'}><Notice tone={error ? 'error' : 'success'}>{message}</Notice></div>}
    {closeDialog}{openDialog}
    <div className="shift-kpis">
      <Panel className="shift-kpi"><span className="shift-kpi-icon"><HugeiconsIcon icon={ChartBarBigIcon} size={22} /></span><h2>Cobros confirmados</h2><p className="shift-kpi-value">{cash(dashboard.confirmedMinor)}</p><p>Operaciones {dashboard.operationCount} · Pendiente {cash(dashboard.pendingTransferMinor)}</p></Panel>
      <Panel className="shift-kpi"><span className="shift-kpi-icon"><HugeiconsIcon icon={Cash01Icon} size={22} /></span><h2>Gastos</h2><p className="shift-kpi-value">{cash(dashboard.expenseMinor)}</p><p>{dashboard.expenseDescription ?? `${dashboard.expenseCount} ${dashboard.expenseCount === 1 ? 'movimiento' : 'movimientos'}`}</p></Panel>
      <Panel className="shift-kpi"><span className="shift-kpi-icon"><HugeiconsIcon icon={CreditCardIcon} size={22} /></span><h2>Efectivo esperado</h2><p className="shift-kpi-value">{cash(expectedCash)}</p>{shift.status === 'open' && dashboard.expectedCashMinor != null && dashboard.expectedCashMinor < 0 && <Notice tone="warning">El efectivo esperado es negativo; revisa los movimientos.</Notice>}</Panel>
    </div>
    <div className="shift-dashboard-grid mt-6"><Panel className="shift-method-panel"><h2><HugeiconsIcon icon={CreditCardIcon} size={20} /> Cobros por método</h2>{dashboard.dataLoaded ? <ShiftPaymentMethods paymentMethods={dashboard.paymentMethods} pendingTransferMinor={dashboard.pendingTransferMinor ?? 0} /> : <SkeletonTable rows={3} columns={3} label="Cargando cobros…" />}</Panel>
      <Panel className="shift-activity-panel"><h2><HugeiconsIcon icon={ChartBarBigIcon} size={20} /> Actividad</h2>{dashboard.dataLoaded ? <ShiftCharts activities={dashboard.activities} /> : <SkeletonTable rows={3} columns={2} label="Cargando actividad…" />}</Panel></div>
    <Panel className="mt-6"><h2>Movimientos financieros</h2>{dashboard.dataLoaded ? <ShiftActivityTable key={shift.id} rows={dashboard.rows} /> : <SkeletonTable rows={4} columns={4} label="Cargando movimientos…" />}</Panel>
    <Panel className="mt-6"><h2><HugeiconsIcon icon={PackageIcon} size={20} /> Movimientos de inventario</h2>{dashboard.inventoryRows ? <ShiftInventoryTable key={`inventory-${shift.id}`} rows={dashboard.inventoryRows} /> : <p>Historial no disponible en esta integración.</p>}</Panel>
    {(shift.status === 'closed' || hasClosedCurrentShift) && <Panel className="mt-6"><h2>Cierre y continuidad</h2><p className="muted">Reapertura y correcciones excepcionales no disponibles.</p>{shift.closedAt && <p>Cierre: {formatDateTime(shift.closedAt)}</p>}
      {shift.status === 'closed' && (shift.cashDenominations?.length ? <TableRegion label="Conteo registrado"><table><caption>Desglose de efectivo guardado al cerrar</caption><thead><tr><th scope="col">Valor MXN</th><th scope="col">Cantidad</th><th scope="col">Subtotal MXN</th></tr></thead><tbody>{shift.cashDenominations.filter(row => row.quantity > 0).map(row => <tr key={row.valueMinor}><td>{formatMoney(row.valueMinor)}</td><td>{row.quantity}</td><td>{formatMoney(row.valueMinor * row.quantity)}</td></tr>)}</tbody></table></TableRegion> : <p>Sin desglose por denominación registrado.</p>)}
      {shift.notes && <p>Observaciones de apertura: {shift.notes}</p>}
      {shift.expectedOpeningCashMinor != null && <p>Fondo inicial esperado: {cash(shift.expectedOpeningCashMinor)}</p>}
      {shift.openingDifferenceMinor != null && shift.openingDifferenceMinor !== 0 && <p>Diferencia de apertura: {cash(shift.openingDifferenceMinor)}</p>}
      {shift.closingNotes && <p>Observaciones del cierre: {shift.closingNotes}</p>}{shift.countedCashMinor != null && <p>Efectivo contado: {cash(shift.countedCashMinor)}</p>}{shift.cashDifferenceMinor != null && <p>Diferencia: {cash(shift.cashDifferenceMinor)}</p>}
      {hasClosedCurrentShift && <div className="mt-6 clay-card" style={{ padding: '1.25rem', border: '1px solid var(--color-divider)', borderRadius: '18px', background: 'var(--color-surface)', boxShadow: 'var(--shadow-clay)' }}>
        <h3>Abrir siguiente turno</h3>
        <p className="muted" style={{ margin: '0 0 1rem' }}>El turno anterior ha finalizado. Realiza el conteo de caja chica y la verificación de inventario inicial para comenzar.</p>
        <Button id="shift-open-bottom-trigger" onClick={onOpen}>Abrir turno</Button>
      </div>}
    </Panel>}
    <Panel className="mt-6 shift-quick-actions"><h2>Acciones rápidas</h2><div className="action-row">
      {onSellMembership && <Button variant="secondary" onClick={onSellMembership}>Vender membresía</Button>}
      {!onSellMembership && <Link className="button button-secondary" to={rolePath(role, 'sales')}>Registrar venta</Link>}
      <Link className="button button-secondary" to={rolePath(role, 'inventory')}>Revisar conteo de inventario</Link>
    </div></Panel>
    {membershipDialog}
  </>;
}

function ShiftPaymentMethods({ paymentMethods, pendingTransferMinor }: { paymentMethods: { method: 'cash' | 'card' | 'transfer' | 'credit'; count: number; amountMinor: number }[]; pendingTransferMinor: number }) {
  const labels = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia', credit: 'Saldo a favor' };
  const [activeMethod, setActiveMethod] = useState<'cash' | 'card' | 'transfer' | 'credit' | null>(null);
  const confirmedOperationCount = paymentMethods.reduce((total, item) => total + item.count, 0);
  const slices = paymentMethods.map(item => ({ ...item, label: labels[item.method], percent: confirmedOperationCount ? item.count / confirmedOperationCount * 100 : 0 }));
  const donut = defineChart({ marks: [polar({ inset: 8, radiusRatio: 0.92, marks: [radialArc(pie(slices, { value: 'count' }), {
    innerRadius: ({ radius }) => radius * 0.66, cornerRadius: 5, color: 'method', key: 'method',
  })], scales: { angle: null, radius: null } })], scales: { x: null, y: null },
    color: { domain: ['cash', 'card', 'transfer', 'credit'], range: ['#FC6C06', '#2455A4', '#2455A4', '#2E8B57'] }, keyboard: true });
  return <div className="shift-payment-methods">
    <div className="shift-donut-wrap" aria-label={`Total de cobros confirmados ${confirmedOperationCount} operaciones`}>
      {slices.length ? <Chart definition={donut} height={210} ariaLabel="Operaciones confirmadas por método de pago" /> : <div className="shift-donut-empty" role="img" aria-label="Sin cobros confirmados" />}
      <div className="shift-donut-center"><strong>{confirmedOperationCount}</strong><span>operaciones</span></div>
    </div>
    <div className="shift-payment-legend" aria-label="Detalle por método">{slices.map(item => <button type="button" className={`shift-legend-item shift-legend-${item.method}`} key={item.method} onMouseEnter={() => setActiveMethod(item.method)} onFocus={() => setActiveMethod(item.method)} onBlur={() => setActiveMethod(null)} onMouseLeave={() => setActiveMethod(null)} aria-label={`${labels[item.method]}: ${item.count} operaciones, ${Math.round(item.percent)} por ciento, ${formatMoney(item.amountMinor)} MXN`}>
      <span className="shift-legend-dot" /> <span>{labels[item.method]}</span><strong>{item.count}</strong>
    </button>)}</div>
    {activeMethod && slices.filter(item => item.method === activeMethod).map(item => <p className="shift-method-detail" role="status" key={item.method}>{labels[item.method]} · {item.count} operaciones · {Math.round(item.percent)}% · {formatMoney(item.amountMinor)} MXN</p>)}
    {slices.map(item => <span className="sr-only" key={`amount-${item.method}`}>{labels[item.method]}: {item.count} operaciones · {formatMoney(item.amountMinor)} MXN</span>)}
    <p className="shift-transfer-pending">Pendiente <strong>{formatMoney(pendingTransferMinor)} MXN</strong></p>
  </div>;
}

function ShiftCharts({ activities }: { activities: { family: string; count: number; amountMinor: number }[] }) {
  const rows = activities.map(item => ({ family: familyLabel(item.family), count: item.count, amountMinor: item.amountMinor })).filter(item => item.count > 0);
  if (!rows.length) return <p className="shift-chart-empty">Sin operaciones confirmadas en este turno.</p>;
  const countChart = defineChart({ marks: [barX(rows, { x: 'count', y: 'family', fill: '#FC6C06', inset: 3, radius: 4 }),
    text(rows, { x: 'count', y: 'family', text: 'count', dx: 8, anchor: 'start', fill: 'var(--color-ink)', fontSize: 12, fontWeight: 700, key: 'family' })], scales: {
    x: { scale: scaleLinear, nice: true, grid: true, axis: { label: 'Operaciones' } }, y: { scale: () => scaleBand().padding(0.16) },
  } });
  return <div className="shift-chart-grid"><section aria-label="Operaciones confirmadas por familia"><Chart definition={countChart} height={200} ariaLabel="Operaciones confirmadas por familia" />
    <div className="shift-chart-amounts" aria-label="Montos confirmados por familia">{rows.map(item => <span key={item.family}>{item.family} {formatMoney(item.amountMinor)} MXN</span>)}</div></section></div>;
}

function ShiftActivityTable({ rows }: { rows: ShiftActivityViewRow[] }) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');
  const [method, setMethod] = useState('all');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'recordedAt', desc: true }]);
  const families = useMemo(() => [...new Set(rows.map(row => row.family))], [rows]);
  const filtered = useMemo(() => rows.filter(row => {
    const needle = query.trim().toLocaleLowerCase('es-MX');
    return (!needle || `${row.description} ${row.actor ?? ''} ${row.reference ?? ''}`.toLocaleLowerCase('es-MX').includes(needle))
      && (family === 'all' || row.family === family)
      && (method === 'all' || row.method === method)
  }), [rows, query, family, method]);
  const columns = useMemo<ColumnDef<ShiftActivityViewRow>[]>(() => [
    { accessorKey: 'recordedAt', header: 'Fecha y hora', cell: ({ getValue }) => formatDateTime(String(getValue())) },
    {
      accessorKey: 'description',
      header: 'Detalle',
      cell: ({ row }) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          <span>{row.original.description}</span>
          {row.original.isOvertime && (
            <span
              className="badge-overtime"
              title="Venta en corte de caja / transición: asignada como Overtime para no afectar el corte anterior y deslindar al siguiente turno en inventario"
              style={{
                fontSize: '11px',
                fontWeight: 700,
                color: '#C2410C',
                background: '#FFF3E7',
                border: '1px solid #FDBA74',
                padding: '1px 6px',
                borderRadius: '999px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
              }}
            >
              ⚡ Overtime
            </span>
          )}
        </span>
      ),
    },
    { accessorKey: 'actor', header: 'Comprador / persona', cell: ({ getValue }) => getValue<string | undefined>() ?? '—' },
    { accessorKey: 'method', header: 'Método de pago', cell: ({ row }) => <>{METHOD_LABELS[row.original.method ?? ''] ?? '—'}{row.original.status === 'pending' && <Badge tone="warning">Pendiente</Badge>}</> },
    { accessorKey: 'amountMinor', header: 'Monto', cell: ({ getValue }) => { const amount = getValue<number | undefined>(); return amount === undefined ? '—' : formatMoney(amount); } },
  ], []);
  const table = useReactTable({ data: filtered, columns, state: { sorting }, onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize: 10 } } });
  return <>
    <div className="shift-table-filters"><label>Buscar<input aria-label="Buscar actividad" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {families.length > 1 && <label>Tipo<select aria-label="Filtrar por tipo" value={family} onChange={event => setFamily(event.target.value)}><option value="all">Todos</option>{families.map(item => <option key={item} value={item}>{familyLabel(item)}</option>)}</select></label>}
      <label>Método<select aria-label="Filtrar por método" value={method} onChange={event => setMethod(event.target.value)}><option value="all">Todos</option>{[...new Set(rows.map(row => row.method).filter((item): item is string => Boolean(item)))].map(item => <option key={item} value={item}>{METHOD_LABELS[item] ?? item}</option>)}</select></label>
      </div>
    <TableRegion label="Actividad del turno"><table><caption>Movimientos financieros del turno · montos en MXN.</caption><thead>{table.getHeaderGroups().map(group => <tr key={group.id}>{group.headers.map(header => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === 'asc' ? 'ascending' : header.column.getIsSorted() === 'desc' ? 'descending' : 'none'}><button type="button" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === 'asc' ? ' ↑' : header.column.getIsSorted() === 'desc' ? ' ↓' : ''}</button></th>)}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <tr key={row.id}>{row.getVisibleCells().map(cell => <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}{table.getRowModel().rows.length === 0 && <tr><td colSpan={columns.length}>No hay filas que coincidan con los filtros.</td></tr>}</tbody></table></TableRegion>
    <div className="shift-pagination"><span>{filtered.length} movimientos · página {table.getState().pagination.pageIndex + 1} de {Math.max(1, table.getPageCount())}</span><label>Filas por página<select aria-label="Filas por página" value={table.getState().pagination.pageSize} onChange={event => table.setPageSize(Number(event.target.value))}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><Button variant="secondary" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Anterior</Button><Button variant="secondary" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Siguiente</Button></div>
  </>;
}

function ShiftInventoryTable({ rows }: { rows: ShiftInventoryRow[] }) {
  const [query, setQuery] = useState('');
  const [movement, setMovement] = useState('all');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'recordedAt', desc: true }]);
  const filtered = useMemo(() => rows.filter(row => (!query || `${row.product} ${row.movement}`.toLocaleLowerCase('es-MX').includes(query.trim().toLocaleLowerCase('es-MX')))
    && (movement === 'all' || row.movement === movement)), [rows, query, movement]);
  const columns = useMemo<ColumnDef<ShiftInventoryRow>[]>(() => [
    { accessorKey: 'recordedAt', header: 'Fecha y hora', cell: ({ getValue }) => formatDateTime(String(getValue())) },
    { accessorKey: 'movement', header: 'Movimiento' }, { accessorKey: 'product', header: 'Producto' }, { accessorKey: 'quantity', header: 'Cantidad / resultado' },
  ], []);
  const table = useReactTable({ data: filtered, columns, state: { sorting }, onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getPaginationRowModel: getPaginationRowModel(), initialState: { pagination: { pageSize: 10 } } });
  return <>
    <div className="shift-inventory-filters"><label>Buscar producto<input aria-label="Buscar inventario" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <label>Movimiento<select aria-label="Filtrar inventario por movimiento" value={movement} onChange={event => setMovement(event.target.value)}><option value="all">Todos</option>{[...new Set(rows.map(row => row.movement))].map(item => <option key={item}>{item}</option>)}</select></label></div>
    <TableRegion label="Movimientos de inventario"><table><caption>Ventas, devoluciones, reposiciones, mermas y conteos físicos.</caption><thead>{table.getHeaderGroups().map(group => <tr key={group.id}>{group.headers.map(header => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === 'asc' ? 'ascending' : header.column.getIsSorted() === 'desc' ? 'descending' : 'none'}><button type="button" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}{header.column.getIsSorted() === 'asc' ? ' ↑' : header.column.getIsSorted() === 'desc' ? ' ↓' : ''}</button></th>)}</tr>)}</thead>
      <tbody>{table.getRowModel().rows.map(row => <tr key={row.id}>{row.getVisibleCells().map(cell => <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}{!table.getRowModel().rows.length && <tr><td colSpan={columns.length}>No hay movimientos de inventario.</td></tr>}</tbody></table></TableRegion>
    <div className="shift-pagination"><span>{filtered.length} movimientos · página {table.getState().pagination.pageIndex + 1} de {Math.max(1, table.getPageCount())}</span><label>Filas por página<select aria-label="Filas de inventario por página" value={table.getState().pagination.pageSize} onChange={event => table.setPageSize(Number(event.target.value))}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></label><Button variant="secondary" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Anterior</Button><Button variant="secondary" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Siguiente</Button></div>
  </>;
}

function windowFor(date: string): ShiftWindow {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', hour: '2-digit', hourCycle: 'h23' }).format(new Date(date)));
  return hour < 14 ? '06:00–14:00' : '14:00–22:00';
}

function isNotFound(error: unknown): boolean { return error instanceof ShiftApiError && error.status === 404; }

function ApiShifts({ role, apiRequest, actorId, actorName }: ApiShiftsProps) {
  const [registers, setRegisters] = useState<CashRegisterDTO[]>([]);
  const [registerId, setRegisterId] = useState('');
  const [shifts, setShifts] = useState<ShiftDTO[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [summary, setSummary] = useState<ShiftSummaryDTO | null>(null);
  const [summaryLoaded, setSummaryLoaded] = useState(false);
  const [summaryRefresh, setSummaryRefresh] = useState(0);
  const [inventorySnapshot, setInventorySnapshot] = useState<InventorySnapshotDTO | null>(null);
  const [openModalOpen, setOpenModalOpen] = useState(false);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [membershipModalOpen, setMembershipModalOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stockMovements, setStockMovements] = useState<StockMovementItem[]>([]);
  const [productCatalog, setProductCatalog] = useState<Record<string, { name: string; unit: string }>>({});
  const sequence = useRef(0);
  const openIntent = useRef<{ registerId: string; snapshotId: string; shiftId?: string } | null>(null);
  const [loadedRegister, setLoadedRegister] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedAction = searchParams.get('action');

  useEffect(() => {
    let active = true;
    void listCashRegisters(apiRequest).then(rows => {
      if (!active) return;
      const available = rows.filter(register => register.status === 'active');
      setRegisters(available);
      if (available.length === 1) setRegisterId(available[0].id);
      setLoading(false);
    }).catch(reason => {
      if (!active) return;
      setMessage(reason instanceof Error ? reason.message : 'No se pudieron cargar las cajas.');
      setError(true);
      setLoading(false);
    });
    return () => { active = false; };
  }, [apiRequest]);

  async function reloadRegister(targetRegister: string, chooseCurrent = true) {
    const current = ++sequence.current;
    setLoading(true);
    setMessage('');
    setError(false);
    try {
      const first = await getShiftHistory(apiRequest, targetRegister, 0, 100);
      const all = [...first.items];
      for (let offset = first.items.length; offset < first.total; offset += first.limit) {
        const page = await getShiftHistory(apiRequest, targetRegister, offset, first.limit);
        all.push(...page.items);
      }
      let activeShift: ShiftDTO | null = null;
      try { activeShift = await getCurrentShift(apiRequest, targetRegister); }
      catch (reason) { if (!isNotFound(reason)) throw reason; }
      const freshRegisters = await listCashRegisters(apiRequest).catch(() => null);
      const merged = activeShift ? [activeShift, ...all.filter(row => row.id !== activeShift!.id)] : all;
      if (sequence.current !== current) return false;
      if (freshRegisters) {
        setRegisters(freshRegisters.filter(register => register.status === 'active'));
      }
      setShifts(merged);
      const nextSelected = chooseCurrent ? activeShift?.id ?? merged[0]?.id ?? '' : selectedId;
      setSelectedId(merged.some(row => row.id === nextSelected) ? nextSelected : merged[0]?.id ?? '');
      setSummaryRefresh(c => c + 1);
      setLoadedRegister(targetRegister);
      return true;
    } catch (reason) {
      if (sequence.current !== current) return false;
      setMessage(reason instanceof Error ? reason.message : 'No se pudo cargar el historial del turno.');
      setError(true);
      setShifts([]);
      setSelectedId('');
      return false;
    } finally {
      if (sequence.current === current) setLoading(false);
    }
  }

  useEffect(() => { if (registerId) void reloadRegister(registerId); }, [registerId, apiRequest]);

  const shift = shifts.find(item => item.id === selectedId);
  const current = shifts.find(item => item.status === 'open');
  useEffect(() => {
    if (!shift) { setSummary(null); setSummaryLoaded(false); return; }
    let active = true;
    if (summary?.shift_id !== shift.id) {
      setSummary(null);
      setSummaryLoaded(false);
    }
    void getShiftSummary(apiRequest, shift.id).then(value => { if (active) { setSummary(value); setSummaryLoaded(true); } }).catch(reason => {
      if (active) { setSummary(null); setSummaryLoaded(true); setMessage(reason instanceof Error ? reason.message : 'No se pudo cargar el resumen del turno.'); setError(true); }
    });
    return () => { active = false; };
  }, [apiRequest, shift?.id, summaryRefresh]);

  useEffect(() => {
    if (!closeModalOpen || shift?.status !== 'open') return;
    const shiftIdToRefresh = shift.id;
    const refreshLiveTotals = () => {
      setSummaryRefresh(c => c + 1);
      void getShift(apiRequest, shiftIdToRefresh).then(fresh => {
        setShifts(prev => prev.map(row => row.id === fresh.id ? fresh : row));
      }).catch(() => {
        // Ignore transient background refresh failures while counting.
      });
    };
    const intervalId = window.setInterval(refreshLiveTotals, 10_000);
    window.addEventListener('focus', refreshLiveTotals);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshLiveTotals);
    };
  }, [apiRequest, closeModalOpen, shift?.id, shift?.status]);

  function openCloseDialog() {
    setCloseModalOpen(true);
    setSummaryRefresh(c => c + 1);
    if (shift?.status === 'open') {
      void getShift(apiRequest, shift.id).then(fresh => {
        setShifts(prev => prev.map(row => row.id === fresh.id ? fresh : row));
      }).catch(() => {
        // Proceed with the currently loaded shift state if refresh fails transiently.
      });
    }
  }

  // Header shift button deep-links here with ?action=open|close; run it once the register's shifts are loaded.
  useEffect(() => {
    if (!requestedAction || loading || !registerId || loadedRegister !== registerId) return;
    setSearchParams({}, { replace: true });
    if (requestedAction === 'open' && !current) void startOpening();
    else if (requestedAction === 'close' && current && shift?.id === current.id) openCloseDialog();
  }, [requestedAction, loading, registerId, loadedRegister, current?.id, shift?.id]);

  const branchId = registers.find(item => item.id === registerId)?.branch_id;
  useEffect(() => {
    if (!branchId || !shift) {
      setStockMovements([]);
      return;
    }
    let active = true;
    Promise.all([
      listStockMovements(apiRequest, branchId).catch(() => ({ items: [], total: 0 })),
      listBranchInventory(apiRequest, branchId).catch(() => ({ items: [], total: 0 })),
    ]).then(([movementsPage, inventoryPage]) => {
      if (!active) return;
      setStockMovements(movementsPage?.items ?? []);
      const catalog: Record<string, { name: string; unit: string }> = {};
      for (const item of (inventoryPage?.items ?? [])) {
        catalog[item.product_id] = { name: item.name, unit: item.unit };
      }
      setProductCatalog(catalog);
    });
    return () => { active = false; };
  }, [apiRequest, branchId, shift?.id]);

  async function startOpening() {
    if (!registerId || openIntent.current) return;
    setMessage('');
    setError(false);
    try {
      const [captured, freshRegisters] = await Promise.all([
        getShiftSnapshot(apiRequest, registerId),
        listCashRegisters(apiRequest).catch(() => null),
      ]);
      if (freshRegisters) {
        setRegisters(freshRegisters.filter(register => register.status === 'active'));
      }
      openIntent.current = { registerId, snapshotId: captured.id };
      setInventorySnapshot(captured);
      setOpenModalOpen(true);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'No se pudo capturar el inventario inicial.');
      setError(true);
    }
  }

  async function confirmOpening(data: { openingCashMinor: number; cashDenominations?: { valueMinor: number; quantity: number }[]; counts?: { productId: string; quantity: number; reason?: string }[]; notes?: string }) {
    const intent = openIntent.current;
    if (!intent || !inventorySnapshot || intent.registerId !== registerId) throw new Error('La caja o el conteo inicial cambió. Captura nuevamente antes de abrir.');
    const openingIntent = intent;
    const payload = {
      cash_register_id: intent.registerId,
      inventory_snapshot_id: intent.snapshotId,
      ...(data.cashDenominations ? { denomination_counts: data.cashDenominations.map(row => ({ denomination_minor: row.valueMinor, quantity: row.quantity })) } : { opening_cash_minor: data.openingCashMinor }),
      inventory_observations: (data.counts ?? []).map(row => ({ product_id: row.productId, physical_quantity: row.quantity, ...(row.reason ? { reason: row.reason } : {}) })),
      ...(data.notes ? { notes: data.notes } : {}),
    };
    setMessage('');
    setError(false);
    async function findCommittedOpening() {
      const first = await getShiftHistory(apiRequest, openingIntent.registerId, 0, 100);
      const candidates = [...first.items];
      for (let offset = first.items.length; offset < first.total; offset += first.limit) {
        candidates.push(...(await getShiftHistory(apiRequest, openingIntent.registerId, offset, first.limit)).items);
      }
      return candidates.find(item => item.cash_register_id === openingIntent.registerId
        && item.opened_by === actorId && item.inventory_review?.snapshot_id === openingIntent.snapshotId
        && (!openingIntent.shiftId || item.id === openingIntent.shiftId));
    }
    try {
      if (!isOnlineHint()) {
        const db = openLocalDb();
        const res = await dispatch(
          db,
          {
            type: 'shift.open',
            payload: {
              register_id: payload.cash_register_id,
              opening_cash_minor: data.openingCashMinor ?? 0,
              denomination_counts: (data.cashDenominations ?? []).map(d => ({
                denomination_minor: d.valueMinor,
                quantity: d.quantity,
              })),
            },
          },
          actorId || 'offline-staff',
        );
        setSelectedId(res.eventId);
        setOpenModalOpen(false);
        setInventorySnapshot(null);
        openIntent.current = null;
        setMessage(`Turno en contingencia abierto (Folio: ${res.eventId}).`);
        setError(false);
        return;
      }
      let opened: ShiftDTO | undefined;
      if (intent.shiftId) {
        opened = await findCommittedOpening();
        if (!opened) throw new Error('La apertura ya fue enviada; no se reenvió. No se pudo reconciliar el mismo conteo.');
      } else {
        try {
          opened = await openApiShift(apiRequest, payload);
          intent.shiftId = opened.id;
        } catch (requestError) {
          opened = await findCommittedOpening();
          if (!opened) throw requestError;
          intent.shiftId = opened.id;
        }
      }
      let refreshed = await reloadRegister(intent.registerId, false);
      if (!refreshed) {
        const reconciled = await findCommittedOpening();
        if (!reconciled) throw new Error('La apertura fue enviada, pero no se pudo reconciliar el mismo conteo. Conserva el formulario e intenta actualizar de nuevo.');
        opened = reconciled;
        intent.shiftId = reconciled.id;
        refreshed = await reloadRegister(intent.registerId, false);
      }
      if (!refreshed) throw new Error('La apertura fue reconciliada, pero no se pudo actualizar el turno. Conserva el formulario e intenta actualizar de nuevo.');
      setSelectedId(opened.id);
      setOpenModalOpen(false);
      setInventorySnapshot(null);
      openIntent.current = null;
      setMessage('Turno abierto exitosamente.');
      setError(false);
      window.dispatchEvent(new Event(SHIFT_CHANGED_EVENT));
    } catch (reason) {
      // A timeout or conflict may have committed this exact snapshot. Reconcile before retrying it.
      if (!intent.shiftId) {
        try { intent.shiftId = (await findCommittedOpening())?.id; }
        catch { /* Preserve the original opening intent and captured snapshot for a safe retry. */ }
      }
      setMessage(reason instanceof Error ? reason.message : 'No se pudo confirmar la apertura. El mismo conteo permanece disponible para reconciliar o reintentar.');
      setError(true);
      throw reason instanceof Error ? reason : new Error('No se pudo confirmar la apertura.');
    }
  }

  if (loading && registers.length === 0) return <><PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado." /><SkeletonDetail label="Cargando cajas autorizadas…" /></>;
  if (registers.length === 0) return <><PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado." /><Panel>{message ? <p role="alert">{message}</p> : <p>No hay cajas activas autorizadas para esta sesión.</p>}</Panel></>;
  if (role === 'OWNER' && registers.length > 1 && !registerId) {
    return <OwnerRegistersOverview registers={registers} apiRequest={apiRequest} onSelect={id => {
      setRegisterId(id); setShifts([]); setSelectedId(''); setMessage(''); setError(false);
    }} />;
  }
  if (loading && !shift) {
    return <><PageHeader eyebrow="TURNO" title="Turno de trabajo" description="Resumen operativo del turno seleccionado." /><SkeletonDetail label="Cargando turno…" /></>;
  }
  const dashboardRows: ShiftActivityViewRow[] | null = summary?.payments.map(item => ({
    id: item.id, family: item.family ?? 'other', description: item.description, method: item.method,
    status: item.status === 'confirmed' ? 'confirmed' : 'pending', amountMinor: item.amount_minor, recordedAt: item.recorded_at,
    isOvertime: Boolean(item.is_overtime),
  })) ?? null;
  const viewShift = shift ? {
    id: shift.id,
    status: shift.status === 'open' ? 'open' as const : 'closed' as const,
    openedAt: shift.opened_at,
    window: windowFor(shift.opened_at),
    closedAt: shift.closed_at ?? undefined,
    expectedCashAtCloseMinor: shift.expected_cash_at_close_minor,
    countedCashMinor: shift.counted_cash_minor,
    cashDifferenceMinor: shift.difference_minor,
    expectedOpeningCashMinor: shift.expected_opening_cash_minor,
    openingDifferenceMinor: shift.opening_difference_minor,
    notes: shift.notes,
    closingNotes: shift.closing_notes,
    cashDenominations: shift.closing_denomination_counts.length ? shift.closing_denomination_counts.map(row => ({ valueMinor: row.denomination_minor, quantity: row.quantity })) : undefined,
  } : null;
  const dashboardViewData = {
    confirmedMinor: summary?.confirmed_minor,
    operationCount: summary?.activities.reduce((total, item) => total + item.count, 0) ?? 'Sin registrar',
    pendingTransferMinor: summary?.pending_transfer_minor,
    expenseMinor: summary?.expense_minor,
    expenseCount: summary?.expense_count ?? 'Sin registrar',
    expectedCashMinor: summary?.expected_cash_minor,
    dataLoaded: summaryLoaded,
    paymentMethods: summary?.payment_methods.map(item => ({ method: item.method, count: item.count, amountMinor: item.amount_minor })) ?? [],
    activities: summary?.activities.map(item => ({ family: item.family, count: item.count, amountMinor: item.amount_minor })) ?? [],
    rows: dashboardRows ?? [],
    inventoryRows: (() => {
      if (!shift) return null;
      const countRows: ShiftInventoryRow[] = shift.inventory_review?.observations.map(item => ({
        id: `count:${item.product_id}`,
        movement: 'Conteo físico' as const,
        product: item.name,
        quantity: `${item.physical_quantity} ${unitLabel(item.unit)} · esperado al abrir: ${item.initialized && item.expected_quantity !== null ? `${item.expected_quantity} ${unitLabel(item.unit)}` : 'Sin registrar'}${item.reason ? ` · Motivo: ${item.reason}` : ''}`,
        recordedAt: shift.opened_at,
      })) ?? [];

      const shiftStart = new Date(shift.opened_at).getTime();
      const shiftEnd = shift.closed_at ? new Date(shift.closed_at).getTime() : Infinity;

      const movementRows: ShiftInventoryRow[] = (stockMovements ?? []).filter(item => {
        const time = new Date(item.recorded_at).getTime();
        return time >= shiftStart && time <= shiftEnd;
      }).map(item => {
        const product = productCatalog[item.product_id];
        const unit = product ? unitLabel(product.unit) : 'pzas';
        const name = product?.name ?? shift.inventory_review?.observations.find(o => o.product_id === item.product_id)?.name ?? 'Producto';
        return {
          id: `stock:${item.id}`,
          movement: STOCK_KIND_LABELS[item.kind] ?? 'Merma',
          product: name,
          quantity: item.reason ? `${item.quantity} ${unit} (${item.reason})` : `${item.quantity} ${unit}`,
          recordedAt: item.recorded_at,
        };
      });

      const combined = [...countRows, ...movementRows].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
      return combined.length > 0 ? combined : (shift.inventory_review ? [] : null);
    })(),
  };
  const shiftName = viewShift ? (viewShift.window.startsWith('06:00') ? 'Matutino' : 'Vespertino') : '';
  return <ShiftDashboardView role={role} shift={viewShift} isCurrentOpenShift={current?.id === shift?.id && current?.status === 'open'} hasClosedCurrentShift={false} canOpen={Boolean(registerId)}
    emptyMessage={!current && shifts.length === 0 && !loading ? 'No hay turnos registrados para esta caja.' : undefined}
    contextControls={registers.length > 1 && <div className="field">
      {role === 'OWNER' && <Button variant="secondary" onClick={() => {
        sequence.current += 1;
        setRegisterId(''); setShifts([]); setSelectedId(''); setMessage(''); setError(false); setLoading(false);
      }}>Ver todas las cajas</Button>}
      <label htmlFor="shift-register-selection">Caja</label><select id="shift-register-selection" value={registerId} onChange={event => { setRegisterId(event.target.value); setShifts([]); setSelectedId(''); }}><option value="">Selecciona una caja</option>{registers.map(item => <option key={item.id} value={item.id}>{item.name} ({item.code})</option>)}</select></div>}
    shiftOptions={role === 'OWNER' && shifts.length > 0 && <div className="field"><label htmlFor="shift-selection">Turno a consultar</label><select id="shift-selection" value={selectedId} onChange={event => setSelectedId(event.target.value)}>{shifts.map(item => <option key={item.id} value={item.id}>{windowFor(item.opened_at)} · {new Date(item.opened_at).toLocaleDateString('es-MX')} · {item.status === 'open' ? 'Turno en curso' : 'Turno cerrado'}</option>)}</select></div>}
    dashboard={dashboardViewData} message={!loading ? message : ''} error={error} onOpen={() => void startOpening()} onClose={openCloseDialog}
    onSellMembership={() => setMembershipModalOpen(true)}
    membershipDialog={membershipModalOpen ? <LiveMembershipCheckout apiRequest={apiRequest} onClose={() => setMembershipModalOpen(false)} onCompleted={async () => { setMembershipModalOpen(false); await reloadRegister(registerId, false); }} /> : null}
    closeDialog={closeModalOpen && shift?.status === 'open' && summary ? <ShiftCloseDialog isOpen shiftId={shift.id} shiftName={shiftName} expectedCashMinor={summary.expected_cash_minor} expectedCashBreakdown={{ openingMinor: shift.opening_cash_minor, receiptsMinor: summary.confirmed_cash_minor, extrasMinor: summary.extra_minor, expensesMinor: summary.expense_minor }} apiRequest={apiRequest} initialDraft={shift.closing_draft} onDraftSaved={updated => setShifts(prev => prev.map(row => row.id === updated.id ? updated : row))} onClose={() => setCloseModalOpen(false)} onSuccess={async () => { setCloseModalOpen(false); await reloadRegister(registerId, false); setMessage('Cierre registrado.'); setError(false); window.dispatchEvent(new Event(SHIFT_CHANGED_EVENT)); }} /> : null}
    openDialog={openModalOpen && inventorySnapshot ? <ShiftOpenModal isOpen liveInventory={{ products: inventorySnapshot.items.map(item => ({ id: item.product_id, name: item.name, expectedQuantity: item.initialized ? item.expected_quantity : null, initialized: item.initialized })), window: windowFor(new Date().toISOString()), openerName: actorName, expectedOpeningCashMinor: registers.find(r => r.id === registerId)?.expected_opening_cash_minor ?? shifts.find(s => s.status === 'closed')?.counted_cash_minor ?? null }} onClose={() => { setOpenModalOpen(false); setInventorySnapshot(null); openIntent.current = null; }} onConfirm={confirmOpening} /> : null} />;
}
