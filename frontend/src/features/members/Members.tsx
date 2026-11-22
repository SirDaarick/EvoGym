import { memberStatus, membershipRenewalStreak } from '@/domain/membership';
import { openAttendance } from '@/domain/attendance';
import { Fragment, memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import type { ColumnDef, OnChangeFn, Row, SortingState } from '@tanstack/react-table';
import JellyRadio, { type JellyRadioItem } from '../catalog/react-bits/JellyRadio';
import type { DemoState, GloveItem, GloveRentalRecord, LockerItem, LockerRentalRecord, Member, PaymentMethod, Role } from '../../domain/models';
import { rolePath } from '../../app/navigation';
import { DemoProvider, useDemo } from '../../demo/DemoProvider';
import { addMember } from '../../demo/operations';
import { Badge, Button, EmptyState, Field, Notice, PageHeader, Panel, TableRegion } from '../../shared/ui';
import type { Tone } from '../../shared/ui';
import { NotebookNotice } from '../../shared/operationPresentation';
import { enterMember, exitMember } from '../../demo/attendanceOperations';
import { MemberCounterView, MemberDetailSections } from './MemberDetail';
import { formatAttendanceError, getMemberStatusInfo } from './memberDetailUtils';
import { NewMemberRegistration } from './NewMemberRegistration';
import { OwnerMemberAnalytics } from '../owner/OwnerMemberAnalytics';
import { getMemberReload, type MemberReloadResponse } from '../../api/memberReadsApi';
import type { MemberNoteDTO } from '../../api/membersApi';
import { getReceptionConfig, readOperationalToken } from '../../api/receptionApi';
import { LiveMembershipCheckout } from '../reception/LiveMembershipCheckout';
import { CasillerosModal } from '../reception/CasillerosModal';
import { GuantesModal } from '../reception/GuantesModal';
import { MemberCreditPanel } from './MemberCreditPanel';
import { getRegisters, type AuthenticatedRequest, type CheckoutRegister } from '../../api/membershipCheckoutApi';
import { listRentals, type RentalDTO } from '../../api/rentalsApi';
import type { MemberSummary } from '../../api/memberReadsApi';

export { getMemberStatusInfo };

function getMemberInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export type MemberStatusFilter = 'all' | 'active' | 'expired' | 'inactive' | 'suspended' | 'pending';

type LiveMemberStatus = {
  status: string;
  memberNumber?: string;
  searchAliases?: string;
  endsOn?: string | null;
};

export interface LiveMembersData {
  members: Member[];
  statuses: Record<string, LiveMemberStatus>;
  loading: boolean;
  refreshing?: boolean;
  error: string;
  onRefresh: () => void;
  serverDriven?: boolean;
  total?: number;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => void;
  query?: string;
  onQueryChange?: (value: string) => void;
  statusFilter?: MemberStatusFilter;
  onStatusFilterChange?: (value: MemberStatusFilter) => void;
  sorting?: SortingState;
  onSortingChange?: OnChangeFn<SortingState>;
}

const EMPTY_SORTING: SortingState = [];

const STATUS_FILTER_ITEMS: JellyRadioItem[] = [
  { value: 'all', label: 'Todos' },
  { value: 'active', label: 'Activos' },
  { value: 'expired', label: 'Vencidos' },
  { value: 'inactive', label: 'Inactivos' },
  { value: 'suspended', label: 'Suspendidos' },
  { value: 'pending', label: 'Pendientes' },
];

function formatMembersCount(count: number): string {
  return `${count} ${count === 1 ? 'socio' : 'socios'}`;
}

const MembersTableRows = memo(function MembersTableRows({
  rows,
  columnsCount,
  isServerDriven,
  sentinelIndex,
  sentinelRef,
  isFetchingNextPage,
}: {
  rows: Row<Member>[];
  columnsCount: number;
  isServerDriven: boolean;
  sentinelIndex: number;
  sentinelRef: RefObject<HTMLTableRowElement | null>;
  isFetchingNextPage: boolean;
}) {
  return (
    <tbody>
      {rows.map((row, index) => (
        <tr
          key={row.id}
          ref={isServerDriven && index === sentinelIndex ? sentinelRef : undefined}
        >
          {row.getVisibleCells().map(cell => (
            <td key={cell.id}>
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          ))}
        </tr>
      ))}
      {isFetchingNextPage && (
        <tr className="members-loading-more-row">
          <td colSpan={columnsCount}>
            <div className="members-loading-more" role="status">
              <span className="members-spinner" aria-hidden="true" />
              <span>Cargando más socios…</span>
            </div>
          </td>
        </tr>
      )}
    </tbody>
  );
});

export function Members({ role, liveData }: { role: Role; liveData?: LiveMembersData }) {
  if (liveData) {
    return (
      <MemberDirectory
        role={role}
        members={liveData.members}
        statuses={liveData.statuses}
        loading={liveData.loading}
        refreshing={liveData.refreshing}
        error={liveData.error}
        onRefresh={liveData.onRefresh}
        serverDriven={liveData.serverDriven}
        total={liveData.total}
        hasNextPage={liveData.hasNextPage}
        isFetchingNextPage={liveData.isFetchingNextPage}
        fetchNextPage={liveData.fetchNextPage}
        controlledQuery={liveData.query}
        onQueryChange={liveData.onQueryChange}
        statusFilter={liveData.statusFilter}
        onStatusFilterChange={liveData.onStatusFilterChange}
        controlledSorting={liveData.sorting}
        onSortingChange={liveData.onSortingChange}
      />
    );
  }
  return <DemoMemberDirectory role={role} />;
}

function DemoMemberDirectory({ role }: { role: Role }) {
  const { state } = useDemo();
  return <MemberDirectory role={role} members={state.members} demoClock={state.demoClock} attendanceVisits={state.attendance} sales={state.sales} supplementSales={state.supplementSales} />;
}

function MemberDirectory({
  role,
  members,
  demoClock,
  attendanceVisits,
  sales,
  supplementSales,
  statuses,
  loading = false,
  refreshing = false,
  error = '',
  onRefresh,
  serverDriven = false,
  total,
  hasNextPage = false,
  isFetchingNextPage = false,
  fetchNextPage,
  controlledQuery,
  onQueryChange,
  statusFilter = 'all',
  onStatusFilterChange,
  controlledSorting,
  onSortingChange,
}: {
  role: Role;
  members: Member[];
  demoClock?: string;
  attendanceVisits?: DemoState['attendance'];
  sales?: DemoState['sales'];
  supplementSales?: DemoState['supplementSales'];
  statuses?: Record<string, LiveMemberStatus>;
  loading?: boolean;
  refreshing?: boolean;
  error?: string;
  onRefresh?: () => void;
  serverDriven?: boolean;
  total?: number;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage?: () => void;
  controlledQuery?: string;
  onQueryChange?: (value: string) => void;
  statusFilter?: MemberStatusFilter;
  onStatusFilterChange?: (value: MemberStatusFilter) => void;
  controlledSorting?: SortingState;
  onSortingChange?: OnChangeFn<SortingState>;
}) {
  const [localQuery, setLocalQuery] = useState('');
  const [localSorting, setLocalSorting] = useState<SortingState>([]);
  const sentinelRef = useRef<HTMLTableRowElement | null>(null);

  const isServerDriven = Boolean(serverDriven);
  const activeQuery = isServerDriven ? (controlledQuery ?? '') : localQuery;
  const handleQueryChange = isServerDriven && onQueryChange ? onQueryChange : setLocalQuery;
  const activeSorting = isServerDriven ? (controlledSorting ?? EMPTY_SORTING) : localSorting;
  const handleSortingChange = isServerDriven && onSortingChange ? onSortingChange : setLocalSorting;

  const filteredMembers = useMemo(() => {
    if (isServerDriven) return members;
    const q = localQuery.trim().toLocaleLowerCase('es-MX');
    if (!q) return members;
    return members.filter(member =>
      `${member.name} ${member.phone} ${member.id} ${statuses?.[member.id]?.memberNumber ?? ''} ${statuses?.[member.id]?.searchAliases ?? ''} ${member.membership?.planName ?? ''}`
        .toLocaleLowerCase('es-MX')
        .includes(q)
    );
  }, [isServerDriven, members, localQuery, statuses]);

  const columns = useMemo<ColumnDef<Member>[]>(
    () => [
      {
        id: 'name',
        accessorKey: 'name',
        header: 'Socio',
        cell: ({ row }) => {
          const member = row.original;
          return (
            <div className="member-info-cell">
              <span className="member-avatar" aria-hidden="true">
                {getMemberInitials(member.name)}
              </span>
              <div className="member-info-text">
                <Link
                  to={rolePath(role, `members/${member.id}`)}
                  className="member-name-link"
                >
                  {member.name}
                </Link>
                <span className="muted member-id">{statuses?.[member.id]?.memberNumber ?? member.id}</span>
              </div>
            </div>
          );
        },
      },
      {
        id: 'phone',
        accessorFn: member => member.phone || '',
        header: 'Numero',
        cell: ({ row }) => {
          const phone = row.original.phone;
          return (
            <span className={phone ? 'member-phone' : 'muted member-phone-empty'}>
              {phone || 'No capturado'}
            </span>
          );
        },
      },
      {
        id: 'membership',
        accessorFn: member => member.membership?.planName || statuses?.[member.id]?.status || '',
        header: statuses ? 'Estado' : 'Membresia',
        cell: ({ row }) => {
          const member = row.original;
          const info = getMemberStatusInfo(member, demoClock ?? new Date().toISOString());
          const apiStatus = statuses?.[member.id]?.status;
          return (
            <div className="member-plan-cell">
              <span className="member-plan-name">
                {member.membership ? member.membership.planName : apiStatus ? 'Estado registrado' : 'Sin membresía'}
              </span>
              <Badge tone={apiStatus === 'active' ? 'success' : apiStatus ? 'neutral' : info.tone}>{apiStatus ? ({ active: 'Activo', inactive: 'Inactivo', expired: 'Vencido', suspended: 'Suspendido', pending: 'Pendiente' } as Record<string, string>)[apiStatus] ?? apiStatus : info.badgeLabel}</Badge>
            </div>
          );
        },
      },
      {
        id: 'endsOn',
        accessorFn: member => member.membership?.endsOn ?? statuses?.[member.id]?.endsOn ?? '',
        header: 'Fecha vencimiento',
        cell: ({ row }) => {
          const member = row.original;
          const endsOn = member.membership?.endsOn ?? statuses?.[member.id]?.endsOn ?? null;
          const info = getMemberStatusInfo(member, demoClock ?? new Date().toISOString());
          const isExpired = member.membership && (info.status === 'expired' || info.status === 'inactive');
          const isExpiryToday = member.membership && (info.provisional || member.demoScenario === 'expiry-today');

          return (
            <div className="member-expiry-cell">
              <span className="member-expiry-date">{endsOn ? endsOn.split('-').reverse().join('/') : '—'}</span>
              {isExpired && <Badge tone="error">Vencida</Badge>}
              {isExpiryToday && <Badge tone="warning">Vence hoy</Badge>}
            </div>
          );
        },
      },
      {
        id: 'actions',
        enableSorting: false,
        header: () => <span className="sr-only">Acciones</span>,
        cell: ({ row }) => {
          const member = row.original;
          return (
            <div className="member-action-cell">
              <Link
                to={rolePath(role, `members/${member.id}`)}
                className="button button-secondary member-detail-link"
                aria-label={`Ver detalle de ${member.name}`}
              >
                Ver detalle
              </Link>
            </div>
          );
        },
      },
    ],
    [role, demoClock, statuses]
  );

  const table = useReactTable({
    data: filteredMembers,
    columns,
    getRowId: row => row.id,
    defaultColumn: { sortDescFirst: false },
    state: { sorting: activeSorting },
    onSortingChange: handleSortingChange,
    manualSorting: isServerDriven,
    getCoreRowModel: getCoreRowModel(),
    ...(isServerDriven ? {} : { getSortedRowModel: getSortedRowModel() }),
  });

  const rows = table.getRowModel().rows;
  const sentinelIndex = rows.length > 0 ? Math.max(0, rows.length - 10) : -1;
  const sentinelRowId = sentinelIndex >= 0 ? rows[sentinelIndex]?.id : undefined;

  useEffect(() => {
    if (!isServerDriven || !hasNextPage || isFetchingNextPage || refreshing || Boolean(error) || !fetchNextPage) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const target = sentinelRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        fetchNextPage();
      }
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [isServerDriven, hasNextPage, isFetchingNextPage, refreshing, error, fetchNextPage, rows.length, sentinelRowId]);

  const displayTotal = isServerDriven && typeof total === 'number' ? total : filteredMembers.length;
  const countLabel = formatMembersCount(displayTotal);
  const hasActiveFilters = Boolean(activeQuery.trim() || (isServerDriven && statusFilter && statusFilter !== 'all'));

  return (
    <>
      <PageHeader
        eyebrow={role === 'OWNER' ? (demoClock ? 'PROPIETARIO · INTELIGENCIA DE SOCIOS' : 'PROPIETARIO · SOCIOS') : 'RECEPCIÓN · SOCIOS'}
        title={role === 'OWNER' ? (demoClock ? 'Directorio y análisis de socios' : 'Directorio de socios') : 'Socios y membresías'}
        description={
          role === 'OWNER'
            ? (demoClock ? 'Métricas de retención, distribución de membresías y antigüedad de la base activa.'
              : 'Consulta socios, estado de membresía y fechas de vencimiento registrados en el sistema.')
            : 'Encuentra a la persona antes de registrar una operación.'
        }
        action={
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <Link className="button button-primary" to={rolePath(role, 'members/new')}>Nuevo socio</Link>
            {onRefresh && <Button variant="secondary" disabled={loading || refreshing} onClick={onRefresh}>Actualizar</Button>}
          </div>
        }
      />
      {role === 'OWNER' && demoClock && (
        <OwnerMemberAnalytics
          members={members}
          referenceDate={demoClock.slice(0, 10)}
          attendanceVisits={attendanceVisits ?? []}
          sales={sales ?? []}
          supplementSales={supplementSales ?? []}
        />
      )}
      <Panel>
        <div className="members-toolbar">
          <div className="members-search-field">
            <Field
              id="member-search"
              label="Buscar socio"
              placeholder={statuses ? 'Nombre, teléfono o número de socio' : 'Nombre, teléfono o referencia local'}
              value={activeQuery}
              onChange={event => handleQueryChange(event.target.value)}
            />
          </div>
          {(!loading || rows.length > 0) && !error && (
            <span className="members-total-badge">{countLabel}</span>
          )}
        </div>
        {isServerDriven && onStatusFilterChange && (
          <div className="members-status-chips">
            <JellyRadio
              items={STATUS_FILTER_ITEMS}
              value={statusFilter}
              onChange={value => onStatusFilterChange(value as MemberStatusFilter)}
              size="sm"
              swell={0.08}
              barge={2}
              shrink={0.02}
              chipColor="var(--color-soft)"
              activeColor="var(--color-primary)"
              textColor="var(--color-ink)"
              activeTextColor="var(--color-primary-text)"
              ariaLabel="Filtrar por estado"
            />
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        {loading && rows.length === 0 ? (
          <div className="members-skeleton" role="status" aria-label="Cargando socios">
            <span className="sr-only">Cargando socios…</span>
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="members-skeleton-row" aria-hidden="true">
                <span className="members-skeleton-avatar" />
                <span className="members-skeleton-line members-skeleton-line-lg" />
                <span className="members-skeleton-line members-skeleton-line-md" />
                <span className="members-skeleton-line members-skeleton-line-sm" />
              </div>
            ))}
          </div>
        ) : rows.length > 0 ? (
          <>
            <div className="members-table-card">
              <div
                className="members-table-region"
                role="region"
                aria-label="Socios registrados"
                tabIndex={0}
              >
                <table className="members-table" aria-label="Socios registrados">
                  <caption>{`${countLabel} en el directorio`}</caption>
                  <thead>
                    {table.getHeaderGroups().map(group => (
                      <tr key={group.id}>
                        {group.headers.map(header => {
                          const isSorted = header.column.getIsSorted();
                          const indicator = isSorted === 'asc' ? '▲' : isSorted === 'desc' ? '▼' : '↕';
                          return (
                            <th
                              key={header.id}
                              scope="col"
                              aria-sort={
                                header.column.getCanSort()
                                  ? isSorted === 'asc'
                                    ? 'ascending'
                                    : isSorted === 'desc'
                                      ? 'descending'
                                      : 'none'
                                  : undefined
                              }
                            >
                              {header.isPlaceholder ? null : header.column.getCanSort() ? (
                                <button
                                  type="button"
                                  className="members-table-sort-btn"
                                  aria-label={`Ordenar por ${String(header.column.columnDef.header)}`}
                                  onClick={header.column.getToggleSortingHandler()}
                                >
                                  <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                                  <span className="sort-indicator" aria-hidden="true">
                                    {indicator}
                                  </span>
                                </button>
                              ) : (
                                flexRender(header.column.columnDef.header, header.getContext())
                              )}
                            </th>
                          );
                        })}
                      </tr>
                    ))}
                  </thead>
                  <MembersTableRows
                    rows={rows}
                    columnsCount={columns.length}
                    isServerDriven={isServerDriven}
                    sentinelIndex={sentinelIndex}
                    sentinelRef={sentinelRef}
                    isFetchingNextPage={isFetchingNextPage}
                  />
                </table>
              </div>
            </div>
            <div className="members-list-status" aria-live="polite">
              <span>
                {`Mostrando ${rows.length} de ${countLabel}`}
                {!hasNextPage && !isFetchingNextPage ? ' · Fin de la lista' : ''}
              </span>
            </div>
          </>
        ) : !error ? (
          <EmptyState title={hasActiveFilters ? 'Sin coincidencias' : 'Sin socios registrados'}>
            {hasActiveFilters ? 'Busca otro nombre o ajusta los filtros.' : 'La API no devolvió socios para esta consulta.'}
          </EmptyState>
        ) : null}
      </Panel>
    </>
  );
}

export function NewMember({ role }: { role: Role }) {
  return <NewMemberRegistration role={role} />;
}

function resolveOperationalToken(): string | null {
  return readOperationalToken();
}

export function MemberDetail({
  role,
  liveData,
}: {
  role: Role;
  liveData?: {
    member: Member;
    reload: MemberReloadResponse;
    summary?: MemberSummary | null;
    notes: string | null;
    status: string;
    isAdmin: boolean;
    onRefresh?: () => void;
    onCheckIn?: () => Promise<{ ok: boolean; message: string }>;
    legalFullName?: string;
    preferredName?: string | null;
    email?: string | null;
    liveNotesList?: MemberNoteDTO[];
    onAddLiveNote?: (body: string) => Promise<void>;
    noteSubmitting?: boolean;
    noteError?: string;
    onUpdateMember?: (payload: { full_name: string; preferred_name: string | null; phone: string; email: string | null }) => Promise<void>;
    apiRequest?: AuthenticatedRequest;
  };
}) {
  if (liveData) return <LiveMemberDetail role={role} {...liveData} />;
  return <DemoMemberDetail role={role} />;
}

function LiveMemberDetail({
  role,
  member,
  reload,
  summary,
  notes,
  status,
  isAdmin,
  onRefresh,
  onCheckIn,
  legalFullName,
  preferredName,
  email,
  liveNotesList,
  onAddLiveNote,
  noteSubmitting,
  noteError,
  onUpdateMember,
  apiRequest,
}: {
  role: Role;
  member: Member;
  reload: MemberReloadResponse;
  summary?: MemberSummary | null;
  notes: string | null;
  status: string;
  isAdmin: boolean;
  onRefresh?: () => void;
  onCheckIn?: () => Promise<{ ok: boolean; message: string }>;
  legalFullName?: string;
  preferredName?: string | null;
  email?: string | null;
  liveNotesList?: MemberNoteDTO[];
  onAddLiveNote?: (body: string) => Promise<void>;
  noteSubmitting?: boolean;
  noteError?: string;
  onUpdateMember?: (payload: { full_name: string; preferred_name: string | null; phone: string; email: string | null }) => Promise<void>;
  apiRequest?: AuthenticatedRequest;
}) {
  const [activeTab, setActiveTab] = useState<'counter' | 'record'>('counter');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean }>({ message: '', error: false });
  const [isEditing, setIsEditing] = useState(false);
  const [checkoutModal, setCheckoutModal] = useState<{
    open: boolean;
    operation: 'sale' | 'debt_payment';
    orderId?: string;
  }>({ open: false, operation: 'sale' });
  const [editFullName, setEditFullName] = useState(legalFullName ?? member.name);
  const [editPreferredName, setEditPreferredName] = useState(preferredName ?? '');
  const [editPhone, setEditPhone] = useState(member.phone ?? '');
  const [editEmail, setEditEmail] = useState(email ?? '');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  const hasPendingDebt = Boolean(
    reload.financial.has_pending_balance ||
    (reload.financial.total_pending_balance_minor ?? 0) > 0 ||
    reload.financial.debts.length > 0
  );

  // shortcut: entry-only check-in, add exit event when turnstile hardware contract exists
  const visits = reload.recent_visits.map(visit => ({ id: visit.visit_id, memberId: member.id, observedCheckIn: visit.occurred_at, observedCheckOut: visit.occurred_at, autoClosedAt: null }));
  const currentPeriod = reload.active_periods.find(period => period.is_current) ?? reload.active_periods[0];
  const isEligible = currentPeriod?.is_current === true && currentPeriod.access_status === 'eligible';
  const canVerifyWithDebt = currentPeriod?.is_current === true && currentPeriod.access_status === 'restricted_unpaid' && hasPendingDebt;
  const statusTone = isEligible ? 'success' : currentPeriod ? 'warning' : 'neutral';

  const [memberRentals, setMemberRentals] = useState<RentalDTO[]>([]);
  const [lockerModalConfig, setLockerModalConfig] = useState<{
    isOpen: boolean;
    initialLockerId?: string | null;
    initialAction?: 'assign' | 'renew' | null;
  }>({ isOpen: false });

  const [gloveModalConfig, setGloveModalConfig] = useState<{
    isOpen: boolean;
    initialGloveId?: string | null;
    initialAction?: 'rent' | 'return' | null;
  }>({ isOpen: false });

  const [activeRegisters, setActiveRegisters] = useState<CheckoutRegister[]>([]);
  useEffect(() => {
    let active = true;
    if (apiRequest) {
      getRegisters(apiRequest)
        .then(regs => {
          if (active && Array.isArray(regs)) {
            setActiveRegisters(regs);
          }
        })
        .catch(() => {});
    }
    return () => { active = false; };
  }, [apiRequest]);

  const branchId =
    reload.profile.home_branch_id ||
    currentPeriod?.branch_id ||
    (() => {
      try {
        return getReceptionConfig().branchId;
      } catch {
        return (import.meta.env.VITE_BRANCH_ID as string) || '';
      }
    })();

  const openRegister = activeRegisters.find(r => r.has_open_shift) ?? activeRegisters[0];
  const effectiveRegisterId = openRegister?.id;
  const effectiveBranchId = (typeof openRegister?.branch_id === 'string' && openRegister.branch_id) ? openRegister.branch_id : branchId;
  const hasOpenShift = Boolean(openRegister?.has_open_shift);

  const fetchMemberRentals = useCallback(() => {
    if (!apiRequest || !branchId || !member.id) return;
    listRentals(apiRequest, branchId, { memberId: member.id })
      .then(res => {
        if (res && Array.isArray(res.items)) {
          setMemberRentals(res.items);
        }
      })
      .catch(() => {});
  }, [apiRequest, branchId, member.id]);

  const handleRentalSuccess = useCallback(() => {
    fetchMemberRentals();
    onRefresh?.();
  }, [fetchMemberRentals, onRefresh]);

  const handleOpenLockerModal = useCallback((options?: { action?: 'assign' | 'renew'; lockerId?: string }) => {
    setLockerModalConfig({
      isOpen: true,
      initialLockerId: options?.lockerId ?? null,
      initialAction: options?.action ?? null,
    });
  }, []);

  const handleOpenGloveModal = useCallback((options?: { action?: 'rent' | 'return'; gloveId?: string }) => {
    setGloveModalConfig({
      isOpen: true,
      initialGloveId: options?.gloveId ?? null,
      initialAction: options?.action ?? null,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!apiRequest || !branchId || !member.id) return;
    listRentals(apiRequest, branchId, { memberId: member.id })
      .then(res => {
        if (!cancelled && res && Array.isArray(res.items)) {
          setMemberRentals(res.items);
        } else if (!cancelled) {
          setMemberRentals([]);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMemberRentals([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiRequest, branchId, member.id, reload]);

  const safeRentals = useMemo(() => Array.isArray(memberRentals) ? memberRentals : [], [memberRentals]);

  const gloves: GloveItem[] = useMemo(() => {
    const map = new Map<string, GloveItem>();
    for (const r of safeRentals.filter(item => item && item.kind === 'glove')) {
      if (!map.has(r.asset_id)) {
        map.set(r.asset_id, {
          id: r.asset_id,
          code: r.asset_code,
          color: '',
          ounces: 0,
          priceMinor: (r.paid_minor ?? 0) + (r.outstanding_minor ?? 0),
          status: r.status === 'active' ? 'rented' : 'available',
          assignedMemberId: r.status === 'active' ? member.id : null,
          assignedMemberName: r.status === 'active' ? member.name : null,
          assignedAt: r.created_at,
          paymentStatus: (r.outstanding_minor ?? 0) > 0 ? 'pending' : 'paid',
          rentalId: r.id,
        });
      } else if (r.status === 'active') {
        const existing = map.get(r.asset_id)!;
        existing.status = 'rented';
        existing.assignedMemberId = member.id;
        existing.assignedMemberName = member.name;
        existing.rentalId = r.id;
      }
    }
    return Array.from(map.values());
  }, [safeRentals, member.id, member.name]);

  const lockers: LockerItem[] = useMemo(() => {
    const map = new Map<string, LockerItem>();
    for (const r of safeRentals.filter(item => item && item.kind === 'locker')) {
      if (!map.has(r.asset_id)) {
        map.set(r.asset_id, {
          id: r.asset_id,
          number: parseInt((r.asset_code ?? '').replace(/\D/g, ''), 10) || 1,
          code: r.asset_code,
          status: r.status === 'active' ? 'assigned' : 'available',
          monthlyPriceMinor: (r.paid_minor ?? 0) + (r.outstanding_minor ?? 0),
          assignedMemberId: r.status === 'active' ? member.id : null,
          assignedMemberName: r.status === 'active' ? member.name : null,
          assignedAt: r.created_at,
          expiresAt: r.ends_on,
          paymentStatus: (r.outstanding_minor ?? 0) > 0 ? 'pending' : 'paid',
          rentalId: r.id,
        });
      } else if (r.status === 'active') {
        const existing = map.get(r.asset_id)!;
        existing.status = 'assigned';
        existing.assignedMemberId = member.id;
        existing.assignedMemberName = member.name;
        existing.expiresAt = r.ends_on;
        existing.rentalId = r.id;
      }
    }
    return Array.from(map.values());
  }, [safeRentals, member.id, member.name]);

  const gloveRentals: GloveRentalRecord[] = useMemo(() => {
    return safeRentals
      .filter(r => r && r.kind === 'glove')
      .map(r => ({
        id: r.id,
        gloveId: r.asset_id,
        memberId: member.id,
        memberName: member.name,
        shiftId: '',
        priceMinor: (r.paid_minor ?? 0) + (r.outstanding_minor ?? 0),
        method: 'cash' as PaymentMethod,
        status: (r.outstanding_minor ?? 0) > 0 ? 'pending' : 'paid',
        rentedAt: r.created_at,
        returnedAt: r.status === 'returned' ? r.created_at : null,
      }));
  }, [safeRentals, member.id, member.name]);

  const lockerRentals: LockerRentalRecord[] = useMemo(() => {
    return safeRentals
      .filter(r => r && r.kind === 'locker')
      .map(r => ({
        id: r.id,
        lockerId: r.asset_id,
        memberId: member.id,
        memberName: member.name,
        shiftId: '',
        priceMinor: (r.paid_minor ?? 0) + (r.outstanding_minor ?? 0),
        method: 'cash' as PaymentMethod,
        status: (r.outstanding_minor ?? 0) > 0 ? 'pending' : 'paid',
        rentedAt: r.created_at,
        expiresAt: r.ends_on || r.created_at,
        releasedAt: r.status === 'released' ? r.created_at : null,
      }));
  }, [safeRentals, member.id, member.name]);

  // A preferred name made only of words from the legal name (e.g. "Elena") is highlighted inside the legal name; any other one is a nickname and becomes the title.
  const alias = preferredName?.trim() ?? '';
  const legalName = legalFullName?.trim();
  const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const aliasWords = fold(alias).split(/\s+/).filter(Boolean);
  const legalWords = legalName ? legalName.split(/\s+/) : [];
  const isLegalPart = aliasWords.length > 0 && aliasWords.every(word => legalWords.some(legal => fold(legal) === word));
  const nickname = alias && !isLegalPart ? alias : '';
  const heroTitle = nickname
    ? <span className="member-preferred-name">{nickname}</span>
    : isLegalPart
      ? legalWords.map((word, index) => <Fragment key={index}>{index > 0 && ' '}{aliasWords.includes(fold(word)) ? <strong className="member-preferred-part">{word}</strong> : word}</Fragment>)
      : (legalName ?? member.name);

  function handleOpenEdit() {
    setEditFullName(legalFullName ?? member.name);
    setEditPreferredName(preferredName ?? '');
    setEditPhone(member.phone ?? '');
    setEditEmail(email ?? '');
    setEditError('');
    setIsEditing(true);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editFullName.trim() || !editPhone.trim() || savingEdit) return;
    setSavingEdit(true);
    setEditError('');
    try {
      if (onUpdateMember) {
        await onUpdateMember({
          full_name: editFullName.trim(),
          preferred_name: editPreferredName.trim() || null,
          phone: editPhone.trim(),
          email: editEmail.trim() || null,
        });
      }
      setIsEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'No se pudo actualizar el socio.');
    } finally {
      setSavingEdit(false);
    }
  }

  const isCounter = activeTab === 'counter';
  const financialSummary = summary?.financial;
  const counterDebtMinor = financialSummary?.pending_balance_minor ?? 0;
  const canPayCounterDebt = isCounter && (financialSummary
    ? financialSummary.has_pending_balance && Boolean(financialSummary.unpaid_order_id)
    : hasPendingDebt);
  const creditPanel = apiRequest && (
    <MemberCreditPanel
      compact={isCounter}
      collapseMovements={!isCounter}
      debtContext={isCounter ? undefined : {
        oldestAt: reload.financial.oldest_pending_debt_at,
        entryCount: reload.financial.debt_entry_count,
        now: reload.server_time,
      }}
      memberId={member.id}
      memberName={member.name}
      creditMinor={reload.financial.credit_balance_minor}
      pendingMinor={isCounter && counterDebtMinor > 0 ? counterDebtMinor : isAdmin ? reload.financial.total_pending_balance_minor : null}
      hasPendingBalance={hasPendingDebt || (isCounter && Boolean(financialSummary?.has_pending_balance))}
      onPayDebt={canPayCounterDebt ? () => setCheckoutModal({
        open: true,
        operation: 'debt_payment',
        orderId: financialSummary?.unpaid_order_id ?? undefined,
      }) : undefined}
      apiRequest={apiRequest}
      onRefresh={onRefresh}
    />
  );

  return <>
    <div className="member-hero-banner">
      <div className="member-hero-avatar-wrap"><div className="member-hero-avatar" aria-hidden="true">{getMemberInitials(member.name)}</div></div>
      <div className="member-hero-details">
        <PageHeader
          eyebrow="Socio"
          title={heroTitle}
          description={[nickname ? legalName : null, member.phone || 'Teléfono no capturado'].filter(Boolean).join(' · ')}
          action={
            <div className="member-hero-actions">
              <Badge tone={statusTone}>
                {currentPeriod ? (currentPeriod.access_status === 'eligible' ? (isEligible ? 'Elegible' : 'Sin membresía vigente') : currentPeriod.access_status === 'branch_restricted' ? 'Restringido a otra sucursal' : currentPeriod.access_status === 'restricted_unpaid' ? (canVerifyWithDebt ? 'Adeudo pendiente · verificar acceso' : 'Restringido por adeudo') : currentPeriod.access_status) : ({ active: 'Sin membresía vigente', inactive: 'Inactivo', expired: 'Vencido', suspended: 'Suspendido', pending: 'Pendiente' } as Record<string, string>)[status] ?? 'Estado no disponible'}
              </Badge>
              {onCheckIn && (
                <div className="member-attendance-action">
                  <Button className="member-attendance-btn" disabled={loading || !(isEligible || canVerifyWithDebt)} onClick={async () => { setLoading(true); try { const result = await onCheckIn(); setFeedback({ message: result.message, error: !result.ok }); } catch (err) { setFeedback({ message: err instanceof Error ? err.message : 'No se pudo registrar la entrada.', error: true }); } finally { setLoading(false); } }}>Registrar entrada</Button>
                  <div className="member-attendance-feedback" role={feedback.error ? 'alert' : 'status'} aria-label="Resultado de asistencia">{feedback.message}</div>
                </div>
              )}
              <Button
                variant="secondary"
                onClick={() => setCheckoutModal({ open: true, operation: 'sale' })}
              >
                {currentPeriod ? 'Renovar plan' : 'Vender membresía'}
              </Button>
              {hasPendingDebt && (
                <Button
                  variant="secondary"
                  onClick={() => setCheckoutModal({ open: true, operation: 'debt_payment' })}
                >
                  Liquidar adeudo
                </Button>
              )}
              {onUpdateMember && (
                <Button variant="secondary" onClick={handleOpenEdit}>
                  Editar datos
                </Button>
              )}
              {onRefresh && <Button variant="secondary" onClick={onRefresh}>Actualizar</Button>}
            </div>
          }
        />
      </div>
    </div>
    {checkoutModal.open && (
      <LiveMembershipCheckout
        member={{ id: member.id, name: member.name }}
        apiRequest={apiRequest}
        initialOperation={checkoutModal.operation}
        initialOrderId={checkoutModal.orderId}
        onClose={() => setCheckoutModal(prev => ({ ...prev, open: false }))}
        onCompleted={() => void onRefresh?.()}
      />
    )}
    {isEditing && (
      <Panel>
        <h3>Editar datos del socio</h3>
        <form onSubmit={handleSaveEdit} className="flow">
          <Field
            id="edit-full-name"
            label="Nombre completo"
            required
            value={editFullName}
            onChange={e => setEditFullName(e.target.value)}
            disabled={savingEdit}
          />
          <Field
            id="edit-preferred-name"
            label="¿Cómo le gusta que le digan? (opcional)"
            value={editPreferredName}
            onChange={e => setEditPreferredName(e.target.value)}
            maxLength={160}
            disabled={savingEdit}
          />
          <Field
            id="edit-phone"
            label="Teléfono"
            required
            value={editPhone}
            onChange={e => setEditPhone(e.target.value)}
            disabled={savingEdit}
          />
          <Field
            id="edit-email"
            label="Correo electrónico (opcional)"
            type="email"
            value={editEmail}
            onChange={e => setEditEmail(e.target.value)}
            disabled={savingEdit}
          />
          {editError && <p role="alert" className="text-danger">{editError}</p>}
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
            <Button type="submit" disabled={savingEdit || !editFullName.trim() || !editPhone.trim()}>
              {savingEdit ? 'Guardando…' : 'Guardar cambios'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setIsEditing(false);
                setEditError('');
              }}
              disabled={savingEdit}
            >
              Cancelar
            </Button>
          </div>
        </form>
      </Panel>
    )}
    <div className="member-tabs-container">
      <div className="member-tabs-nav" role="tablist" aria-label="Secciones del socio">
        <button type="button" role="tab" id="member-tab-counter" aria-selected={activeTab === 'counter'} aria-controls="member-tabpanel-counter" className={`member-tab-btn ${activeTab === 'counter' ? 'is-active' : ''}`} onClick={() => setActiveTab('counter')}>Mostrador</button>
        <button type="button" role="tab" id="member-tab-record" aria-selected={activeTab === 'record'} aria-controls="member-tabpanel-record" className={`member-tab-btn ${activeTab === 'record' ? 'is-active' : ''}`} onClick={() => setActiveTab('record')}>Expediente</button>
      </div>
    </div>
    {activeTab === 'counter' ? (
      <div id="member-tabpanel-counter" role="tabpanel" aria-labelledby="member-tab-counter">
        <MemberCounterView
          member={member}
          now={reload.server_time}
          visits={visits}
          gloves={gloves}
          gloveRentals={gloveRentals}
          lockers={lockers}
          lockerRentals={lockerRentals}
          payments={[]}
          supplementSales={[]}
          sales={[]}
          role={isAdmin ? 'OWNER' : role}
          reloadState={reload}
          summary={summary}
          balanceCard={creditPanel}
          onPayDebt={(orderId?: string) => setCheckoutModal({ open: true, operation: 'debt_payment', orderId })}
          liveNotesList={liveNotesList}
          onAddLiveNote={onAddLiveNote}
          noteSubmitting={noteSubmitting}
          noteError={noteError}
          onOpenLockerModal={handleOpenLockerModal}
          onOpenGloveModal={handleOpenGloveModal}
        />
      </div>
    ) : (
      <div id="member-tabpanel-record" role="tabpanel" aria-labelledby="member-tab-record">
        <MemberDetailSections
          balanceCard={creditPanel}
          member={member}
          now={reload.server_time}
          visits={visits}
          gloves={gloves}
          gloveRentals={gloveRentals}
          lockers={lockers}
          lockerRentals={lockerRentals}
          payments={[]}
          supplementSales={[]}
          sales={[]}
          role={isAdmin ? 'OWNER' : role}
          reloadState={reload}
          onPayDebt={(orderId?: string) => setCheckoutModal({ open: true, operation: 'debt_payment', orderId })}
          liveNotes={notes}
          liveNotesList={liveNotesList}
          onAddLiveNote={onAddLiveNote}
          noteSubmitting={noteSubmitting}
          noteError={noteError}
          liveApi
          apiRequest={apiRequest}
          onOpenLockerModal={handleOpenLockerModal}
          onOpenGloveModal={handleOpenGloveModal}
        />
      </div>
    )}
    {lockerModalConfig.isOpen && apiRequest && (
      <CasillerosModal
        isOpen={lockerModalConfig.isOpen}
        onClose={() => setLockerModalConfig(prev => ({ ...prev, isOpen: false }))}
        apiRequest={apiRequest}
        branchId={effectiveBranchId}
        registerId={effectiveRegisterId}
        hasOpenShift={hasOpenShift}
        isAdmin={isAdmin}
        initialLockerId={lockerModalConfig.initialLockerId}
        initialMemberId={member.id}
        initialMemberName={member.name}
        initialMemberPhone={member.phone}
        initialAction={lockerModalConfig.initialAction}
        onSuccess={handleRentalSuccess}
      />
    )}
    {gloveModalConfig.isOpen && apiRequest && (
      <GuantesModal
        isOpen={gloveModalConfig.isOpen}
        onClose={() => setGloveModalConfig(prev => ({ ...prev, isOpen: false }))}
        apiRequest={apiRequest}
        branchId={effectiveBranchId}
        registerId={effectiveRegisterId}
        hasOpenShift={hasOpenShift}
        isAdmin={isAdmin}
        initialGloveId={gloveModalConfig.initialGloveId}
        initialMemberId={member.id}
        initialMemberName={member.name}
        initialMemberPhone={member.phone}
        initialAction={gloveModalConfig.initialAction}
        onSuccess={handleRentalSuccess}
      />
    )}
    <div className="flow member-detail-back-flow"><Link to={rolePath(role, 'members')} className="member-back-link">Volver a socios</Link></div>
  </>;
}

function DemoMemberDetail({ role }: { role: Role }) {
  const { memberId } = useParams();
  const { state, resetVersion } = useDemo();
  const [activeTab, setActiveTab] = useState<'counter' | 'record'>('counter');
  const [reloadState, setReloadState] = useState<MemberReloadResponse | null>(null);

  useEffect(() => {
    let isCancelled = false;
    const token = resolveOperationalToken();

    if (!token || !memberId) {
      setReloadState(null);
      return;
    }

    getMemberReload(memberId, token)
      .then(data => {
        if (!isCancelled) {
          setReloadState(data);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setReloadState(null);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [memberId]);

  const member = state.members.find(item => item.id === memberId);
  if (!member) {
    return (
      <Panel>
        <EmptyState title="Socio no disponible">
          No se encontró el perfil solicitado.{' '}
          <Link to={rolePath(role, 'members')}>Volver a socios</Link>
        </EmptyState>
      </Panel>
    );
  }

  const payments = state.payments.filter(payment => payment.memberId === member.id);
  const statusInfo = getMemberStatusInfo(member, state.demoClock);

  return (
    <>
      <div className="member-hero-banner">
        <div className="member-hero-avatar-wrap">
          <div className="member-hero-avatar" aria-hidden="true">
            {getMemberInitials(member.name)}
          </div>
        </div>
        <div className="member-hero-details">
          <PageHeader
            eyebrow="Socio"
            title={member.name}
            description={member.phone || 'Teléfono no capturado'}
            action={
              <div className="member-hero-actions">
                <Badge tone={statusInfo.tone}>{statusInfo.badgeLabel}</Badge>
                <MemberAttendance key={`${member.id}-${resetVersion}`} memberId={member.id} />
              </div>
            }
          />
        </div>
      </div>

      <div className="member-tabs-container">
        <div className="member-tabs-nav" role="tablist" aria-label="Secciones del socio">
          <button
            type="button"
            role="tab"
            id="member-tab-counter"
            aria-selected={activeTab === 'counter'}
            aria-controls="member-tabpanel-counter"
            className={`member-tab-btn ${activeTab === 'counter' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('counter')}
          >
            Mostrador
          </button>
          <button
            type="button"
            role="tab"
            id="member-tab-record"
            aria-selected={activeTab === 'record'}
            aria-controls="member-tabpanel-record"
            className={`member-tab-btn ${activeTab === 'record' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('record')}
          >
            Expediente
          </button>
        </div>
      </div>

      {activeTab === 'counter' ? (
        <div id="member-tabpanel-counter" role="tabpanel" aria-labelledby="member-tab-counter">
          <MemberCounterView
            member={member}
            now={state.demoClock}
            visits={state.attendance.filter(visit => visit.memberId === member.id)}
            gloves={state.gloves ?? []}
            gloveRentals={state.gloveRentals ?? []}
            lockers={state.lockers ?? []}
            lockerRentals={state.lockerRentals ?? []}
            payments={payments}
            supplementSales={state.supplementSales ?? []}
            sales={state.sales ?? []}
            role={role}
            reloadState={reloadState ?? undefined}
          />
        </div>
      ) : (
        <div id="member-tabpanel-record" role="tabpanel" aria-labelledby="member-tab-record">
          <MemberDetailSections
            reloadState={reloadState ?? undefined}
            member={member}
            now={state.demoClock}
            visits={state.attendance.filter(visit => visit.memberId === member.id)}
            gloves={state.gloves ?? []}
            gloveRentals={state.gloveRentals ?? []}
            lockers={state.lockers ?? []}
            lockerRentals={state.lockerRentals ?? []}
            payments={payments}
            supplementSales={state.supplementSales ?? []}
            sales={state.sales ?? []}
            role={role}
          />
        </div>
      )}

      <div className="flow member-detail-back-flow">
        <Link to={rolePath(role, 'members')} className="member-back-link">
          Volver a socios
        </Link>
      </div>
    </>
  );
}

function MemberAttendance({ memberId }: { memberId: string }) {
  const { state, transact } = useDemo();
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const member = state.members.find(item => item.id === memberId)!;
  const status = memberStatus(member);
  const visits = state.attendance.filter(visit => visit.memberId === memberId);
  const open = visits.find(openAttendance);
  return <div className="member-attendance-action">
      <Button className="member-attendance-btn" disabled={!open && status.status !== 'active'} onClick={() => {
        const result = transact(current => open ? exitMember(current, memberId, current.demoClock)
          : enterMember(current, { id: `attendance-${crypto.randomUUID()}`, memberId, now: current.demoClock }));
        setError(result.status === 'error');
        setMessage(result.status === 'error' ? formatAttendanceError(result.message) : open ? 'Salida registrada.' : 'Entrada registrada.');
      }}>{open ? 'Registrar salida' : 'Registrar entrada'}</Button>
    <div className="member-attendance-feedback" role={error ? 'alert' : 'status'} aria-label="Resultado de asistencia">{message}</div>
  </div>;
}
