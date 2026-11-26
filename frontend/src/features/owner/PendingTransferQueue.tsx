import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { createTransferReviewIdempotencyKey, getPendingMoney, reviewRentalTransferPayment, reviewTransferPayment,
  type PendingMoneyItem } from '../../api/pendingMoneyApi';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { useAdminBranch, useBranchFilter } from '../../app/AdminBranchContext';
import { formatExpenseDate, formatExpenseTime } from '../../shared/formatters/date';
import { formatMoney, parseMoney } from '../../shared/formatters/money';
import { Button, Panel, TableRegion } from '../../shared/ui';
import { Dialog } from '../../shared/components/ui';
import { shortReference } from './finance/CollectionsView';

export const PENDING_TRANSFER_VIEW = 'pending-transfers';

function TransferDecision({ item, reject, apiRequest, onClose, onSettled }: {
  item: PendingMoneyItem;
  reject: boolean;
  apiRequest: AuthenticatedRequest;
  onClose: () => void;
  onSettled: () => void;
}) {
  const canSettlePartially = Boolean(item.rental_id || item.order_kind === 'product');
  const [input, setInput] = useState(() => (item.amount_minor / 100).toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const keys = useRef(new Map<number, string>());
  const received = reject ? 0 : canSettlePartially ? parseMoney(input) : item.amount_minor;
  const valid = received !== null && (reject || (received > 0 && received <= item.amount_minor));

  async function submit() {
    if (!valid || received === null || inFlight.current) return;
    const key = keys.current.get(received) ?? createTransferReviewIdempotencyKey();
    keys.current.set(received, key);
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      if (item.rental_id) {
        await reviewRentalTransferPayment(item.source_event_id,
          reject ? { status: 'rejected' } : { status: 'confirmed', received_amount_minor: received }, key, apiRequest);
      } else {
        await reviewTransferPayment(item.source_event_id,
          item.order_kind === 'product'
            ? reject ? { status: 'rejected' } : { status: 'confirmed', received_amount_minor: received }
            : 'confirmed', key, apiRequest);
      }
      onSettled();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar la decisión.');
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  }

  return <Dialog open title={reject ? 'Rechazar transferencia' : 'Aceptar transferencia'} onClose={onClose}
    dismissible={!saving} footer={<>
      <Button variant="secondary" disabled={saving} onClick={onClose}>Cancelar</Button>
      <Button variant="primary" disabled={!valid || saving} onClick={() => void submit()}>
        {reject ? 'Confirmar rechazo' : 'Confirmar importe recibido'}
      </Button>
    </>}>
    <p>{item.member_name} · Importe declarado: {formatMoney(item.amount_minor)} MXN</p>
    {!reject && canSettlePartially && <label>
      Monto recibido (MXN)
      <input inputMode="decimal" value={input} disabled={saving} onChange={event => setInput(event.target.value)} />
    </label>}
    {valid && received !== null && received < item.amount_minor && (
      <p>{formatMoney(item.amount_minor - received)} MXN quedarán por cobrar a {item.member_name} por este importe faltante.</p>
    )}
    {error && <p role="alert">{error}</p>}
  </Dialog>;
}

export function PendingTransferQueue({ apiRequest, summary = false, refresh = 0 }: {
  apiRequest: AuthenticatedRequest;
  summary?: boolean;
  refresh?: number;
}) {
  const branch = useAdminBranch();
  const urlBranch = useBranchFilter();
  const branchId = branch ? branch.branchId : urlBranch;
  const [snapshot, setSnapshot] = useState<{
    branchId: string; request: AuthenticatedRequest; items: PendingMoneyItem[] | null;
  }>();
  const [decision, setDecision] = useState<{ item: PendingMoneyItem; reject: boolean }>();
  const [refreshAfterDecision, setRefreshAfterDecision] = useState(0);
  const current = snapshot?.branchId === branchId && snapshot.request === apiRequest ? snapshot.items : undefined;

  useEffect(() => {
    let active = true;
    void getPendingMoney({ branchId, apiRequest }).then(({ items }) => {
      if (active) setSnapshot({ branchId, request: apiRequest, items: items.filter(item => item.item_type === 'pending_transfer') });
    }).catch(() => {
      if (active) setSnapshot({ branchId, request: apiRequest, items: null });
    });
    return () => { active = false; };
  }, [apiRequest, branchId, refresh, refreshAfterDecision]);

  const amount = current?.reduce((total, item) => total + item.amount_minor, 0) ?? 0;
  const query = new URLSearchParams({ view: PENDING_TRANSFER_VIEW });
  if (!branch && branchId && branchId !== 'ALL') query.set('branch_id', branchId);

  return <Panel className={summary ? 'clay-card' : undefined}>
    <h2>Transferencias pendientes</h2>
    {current === undefined ? <p role="status">Cargando transferencias pendientes…</p>
      : current === null ? <p>No se pudieron cargar las transferencias pendientes.</p>
      : <p>{current.length} {current.length === 1 ? 'pendiente' : 'pendientes'} · {formatMoney(amount)} MXN</p>}
    <p className="muted">Incluye todos los turnos. No cuenta como dinero confirmado.</p>
    {summary ? <Link to={`/owner/history?${query}`}>Ver pendientes en Historial</Link>
      : Boolean(current?.length) && <TableRegion label="Transferencias pendientes">
        <table>
          <thead><tr><th scope="col">Registro en caja</th><th scope="col">Socio</th><th scope="col">Sucursal</th>
            <th scope="col">Folio</th><th scope="col">Importe</th><th scope="col">Estado</th><th scope="col">Acciones</th></tr></thead>
          <tbody>{current?.map(item => <tr key={item.source_event_id}>
            <td><time dateTime={item.source_event_at}>{formatExpenseDate(item.source_event_at)} {formatExpenseTime(item.source_event_at)}</time></td>
            <td>{item.member_name} ({item.member_number})</td>
            <td>{item.branch_name}</td>
            <td>
              {item.rental_id ? `Renta ${shortReference(item.rental_id)}` : item.order_id ? `Orden ${shortReference(item.order_id)}` : shortReference(item.source_event_id)}
              {item.transfer_reference && <p>Referencia bancaria: {item.transfer_reference}</p>}
              {item.order_created_at && <p>Venta: {formatExpenseDate(item.order_created_at)} {formatExpenseTime(item.order_created_at)}</p>}
            </td>
            <td>{formatMoney(item.amount_minor)} MXN</td>
            <td>{item.status === 'under_review' ? 'En revisión' : 'Pendiente'}</td>
            <td>
              <Button variant="secondary" onClick={() => setDecision({ item, reject: false })}>Aceptar</Button>
              {(item.rental_id || item.order_kind === 'product') && <Button variant="secondary" onClick={() => setDecision({ item, reject: true })}>Rechazar</Button>}
            </td>
          </tr>)}</tbody>
        </table>
      </TableRegion>}
    {decision && current?.includes(decision.item) && <TransferDecision {...decision} apiRequest={apiRequest}
      onClose={() => setDecision(undefined)}
      onSettled={() => {
        setDecision(previous => previous === decision ? undefined : previous);
        setSnapshot(previous => previous?.branchId === branchId && previous.request === apiRequest
          ? { ...previous, items: previous.items?.filter(item => item.source_event_id !== decision.item.source_event_id) ?? null }
          : previous);
        setRefreshAfterDecision(value => value + 1);
      }} />}
  </Panel>;
}
