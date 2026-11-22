import { useCallback, useEffect, useRef, useState } from 'react';
import { formatMoney, parseMoney } from '@/shared/formatters/money';
import { GYM_TIME_ZONE, localDateKey } from '@/shared/formatters/date';
import { depositMemberCredit, listMemberCreditMovements, type MemberCreditMovement } from '../../api/memberCreditApi';
import { getRegisters, type AuthenticatedRequest, type CheckoutRegister } from '../../api/membershipCheckoutApi';
import { Button, EmptyState, Field, Modal, Notice, TableRegion } from '../../shared/ui';

const PAGE_SIZE = 20;
const KIND_LABELS: Record<MemberCreditMovement['kind'], string> = { deposit: 'Depósito', apply: 'Aplicado en compra/abono' };
const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
const debtDateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: GYM_TIME_ZONE });

interface Props {
  memberId: string;
  memberName: string;
  creditMinor: number;
  /** Debt amount; null when the projection hides it (receptionists). */
  pendingMinor: number | null;
  hasPendingBalance: boolean;
  apiRequest: AuthenticatedRequest;
  onRefresh?: () => void;
  compact?: boolean;
  collapseMovements?: boolean;
  debtContext?: { oldestAt?: string | null; entryCount?: number | null; now: string };
  onPayDebt?: () => void;
}

function registerLabel(register: CheckoutRegister) {
  return typeof register.name === 'string' && register.name ? register.name : register.id;
}

function DepositModal({ memberId, memberName, apiRequest, onClose, onDone }: {
  memberId: string; memberName: string; apiRequest: AuthenticatedRequest; onClose: () => void; onDone: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [registers, setRegisters] = useState<CheckoutRegister[] | null>(null);
  const [registerId, setRegisterId] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const attemptRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    getRegisters(apiRequest)
      .then(items => {
        if (cancelled) return;
        const open = items.filter(item => item.has_open_shift);
        setRegisters(open);
        if (open.length === 1) setRegisterId(open[0].id);
      })
      .catch(reason => {
        if (cancelled) return;
        setRegisters([]);
        setError(reason instanceof Error ? reason.message : 'No se pudieron cargar las cajas.');
      });
    return () => { cancelled = true; };
  }, [apiRequest]);

  const amountMinor = parseMoney(amount);
  const amountInvalid = amount.trim() !== '' && (amountMinor === null || amountMinor <= 0);
  const canSubmit = amountMinor !== null && amountMinor > 0 && Boolean(registerId) && !submitting;

  async function submit() {
    if (!canSubmit || amountMinor === null || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    // The key is stable per (register, amount) so a retry after a network failure replays instead of duplicating.
    const fingerprint = `${registerId}:${amountMinor}`;
    if (attemptRef.current?.fingerprint !== fingerprint) attemptRef.current = { fingerprint, key: `credit-deposit-${crypto.randomUUID()}` };
    try {
      await depositMemberCredit(apiRequest, registerId, { member_id: memberId, amount_minor: amountMinor }, attemptRef.current.key);
      attemptRef.current = null;
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo registrar el saldo a favor.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Agregar saldo a favor"
      isSubmitting={submitting}
      actions={<>
        <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>Cancelar</Button>
        <Button type="submit" form="member-credit-deposit-form" disabled={!canSubmit}>{submitting ? 'Guardando…' : 'Agregar saldo'}</Button>
      </>}
    >
      <form id="member-credit-deposit-form" className="flow" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <p>Efectivo recibido de {memberName}. Se registra en el turno abierto de la caja elegida.</p>
        <Field
          id="member-credit-amount"
          label="Monto en pesos"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={amount}
          onChange={event => setAmount(event.target.value)}
          error={amountInvalid ? 'Captura un monto mayor a cero con máximo 2 decimales.' : undefined}
        />
        {registers === null ? <p role="status">Cargando cajas…</p> : registers.length === 0 ? (
          <Notice tone="warning">No hay una caja con turno abierto. Abre un turno para agregar saldo a favor.</Notice>
        ) : (
          <div className="field">
            <label htmlFor="member-credit-register">Caja</label>
            <select id="member-credit-register" value={registerId} onChange={event => setRegisterId(event.target.value)}>
              {registers.length > 1 && <option value="">Selecciona una caja</option>}
              {registers.map(register => <option key={register.id} value={register.id}>{registerLabel(register)}</option>)}
            </select>
          </div>
        )}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </form>
    </Modal>
  );
}

function DebtEntryHistory({ memberId, now, apiRequest }: { memberId: string; now: string; apiRequest: AuthenticatedRequest }) {
  const latestMonth = localDateKey(now).slice(0, 7);
  const [month, setMonth] = useState(latestMonth);
  const [result, setResult] = useState<{ month: string; entries: { id: string; occurred_at: string }[] | null }>();
  useEffect(() => {
    const [year, number] = month.split('-').map(Number);
    let cancelled = false;
    void apiRequest(`/api/v1/members/${encodeURIComponent(memberId)}/check-ins?month=${number}&year=${year}&with_debt=true`)
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(entries => { if (!cancelled) setResult({ month, entries: Array.isArray(entries) ? entries : null }); })
      .catch(() => { if (!cancelled) setResult({ month, entries: null }); });
    return () => { cancelled = true; };
  }, [apiRequest, memberId, month]);

  const entries = result?.month === month ? result.entries : undefined;
  return <div className="member-credit-history">
    <label className="record-calendar-jump">
      Mes de las entradas
      <input type="month" value={month} max={latestMonth} onChange={event => {
        const value = event.target.value;
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value >= '0001-01' && value <= latestMonth && value !== month) {
          setResult(undefined);
          setMonth(value);
        }
      }} />
    </label>
    {entries === undefined ? <p role="status">Cargando entradas con adeudo…</p>
      : entries === null ? <p role="alert">No se pudieron cargar las entradas con adeudo.</p>
      : entries.length ? <ul className="clean-list">
        {entries.map(entry => <li key={entry.id}><time dateTime={entry.occurred_at}>{dateFormat.format(new Date(entry.occurred_at))}</time></li>)}
      </ul>
      : <p className="muted">Sin entradas registradas con adeudo en este mes.</p>}
  </div>;
}

export function MemberCreditPanel({ memberId, memberName, creditMinor, pendingMinor, hasPendingBalance, apiRequest, onRefresh, compact = false, collapseMovements = false, debtContext, onPayDebt }: Props) {
  const [depositOpen, setDepositOpen] = useState(false);
  const [debtHistoryOpen, setDebtHistoryOpen] = useState(false);
  const [items, setItems] = useState<MemberCreditMovement[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadPage = useCallback(async (offset: number) => {
    setLoading(true);
    setError('');
    try {
      const page = await listMemberCreditMovements(apiRequest, memberId, offset, PAGE_SIZE);
      const pageItems = Array.isArray(page?.items) ? page.items : [];
      setItems(prev => (offset === 0 ? pageItems : [...prev, ...pageItems]));
      setTotal(page?.total_items ?? 0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudieron cargar los movimientos de saldo.');
    } finally {
      setLoading(false);
    }
  }, [apiRequest, memberId]);

  useEffect(() => {
    if (!compact) void loadPage(0);
  }, [compact, loadPage]);

  const debtText = pendingMinor !== null ? formatMoney(pendingMinor) : hasPendingBalance ? 'Con saldo pendiente' : 'Sin saldo pendiente';

  const movements = (
    <div className="member-credit-history">
      {error && <p role="alert" className="text-danger">{error}</p>}
      {items.length === 0 && !loading && !error ? (
        <EmptyState title="Sin movimientos de saldo">Aún no hay depósitos ni aplicaciones de saldo a favor.</EmptyState>
      ) : items.length > 0 ? (
        <TableRegion label="Movimientos de saldo">
          <table className="member-detail-table">
            <thead><tr><th scope="col">Fecha</th><th scope="col">Tipo</th><th scope="col">Monto</th><th scope="col">Saldo posterior</th></tr></thead>
            <tbody>{items.map(item => (
              <tr key={item.id}>
                <td>{dateFormat.format(new Date(item.created_at))}</td>
                <td>{KIND_LABELS[item.kind] ?? item.kind}</td>
                <td>{item.kind === 'apply' ? '−' : '+'}{formatMoney(item.amount_minor)} MXN</td>
                <td>{formatMoney(item.balance_after_minor)} MXN</td>
              </tr>
            ))}</tbody>
          </table>
        </TableRegion>
      ) : null}
      {loading && <p role="status">Cargando movimientos…</p>}
      {items.length < total && !loading && <Button type="button" variant="secondary" onClick={() => void loadPage(items.length)}>Cargar más</Button>}
    </div>
  );

  return (
    <section aria-labelledby="member-credit-heading" className="panel member-credit-card">
      <h2 id="member-credit-heading">Balance del socio</h2>
      <dl className="member-balance-grid">
        <div data-tone={creditMinor > 0 ? 'success' : undefined}><dt>Saldo a favor</dt><dd>{formatMoney(creditMinor)}</dd></div>
        <div data-tone={(pendingMinor ?? 0) > 0 || hasPendingBalance ? 'warning' : undefined}><dt>Deuda pendiente</dt><dd>{debtText}</dd></div>
        {hasPendingBalance && debtContext?.entryCount != null && (
          <div className="member-balance-entry-count"><dt>Entradas registradas con adeudo</dt><dd>{debtContext.entryCount}</dd></div>
        )}
      </dl>
      {hasPendingBalance && debtContext && <>
        {debtContext.oldestAt
          ? <small>Adeudo pendiente más antiguo: <time dateTime={debtContext.oldestAt}>{debtDateFormat.format(new Date(debtContext.oldestAt))}</time></small>
          : <small className="muted">Fecha del adeudo no disponible en esta sucursal.</small>}
        <details className="record-credit-movements" onToggle={event => setDebtHistoryOpen(event.currentTarget.open)}>
          <summary>Entradas con adeudo</summary>
          {debtHistoryOpen && <DebtEntryHistory key={memberId} memberId={memberId} now={debtContext.now} apiRequest={apiRequest} />}
        </details>
      </>}
      <div className="member-credit-actions">
        <Button type="button" variant={compact ? 'primary' : 'secondary'} onClick={() => setDepositOpen(true)}>Agregar saldo a favor</Button>
        {onPayDebt && <Button type="button" variant="secondary" onClick={onPayDebt}>Abonar a la deuda</Button>}
      </div>
      {!compact && (collapseMovements ? (
        <details className="record-credit-movements">
          <summary>Movimientos de saldo</summary>
          {movements}
        </details>
      ) : (
        <>
          <h3>Movimientos de saldo</h3>
          {movements}
        </>
      ))}
      {depositOpen && (
        <DepositModal
          memberId={memberId}
          memberName={memberName}
          apiRequest={apiRequest}
          onClose={() => setDepositOpen(false)}
          onDone={() => {
            setDepositOpen(false);
            onRefresh?.();
            if (!compact) void loadPage(0);
          }}
        />
      )}
    </section>
  );
}
