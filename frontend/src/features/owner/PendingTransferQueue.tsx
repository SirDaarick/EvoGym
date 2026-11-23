import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { getPendingMoney, type PendingMoneyItem } from '../../api/pendingMoneyApi';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { useAdminBranch, useBranchFilter } from '../../app/AdminBranchContext';
import { formatExpenseDate, formatExpenseTime } from '../../shared/formatters/date';
import { formatMoney } from '../../shared/formatters/money';
import { Panel, TableRegion } from '../../shared/ui';
import { shortReference } from './finance/CollectionsView';

export const PENDING_TRANSFER_VIEW = 'pending-transfers';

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
  const current = snapshot?.branchId === branchId && snapshot.request === apiRequest ? snapshot.items : undefined;

  useEffect(() => {
    let active = true;
    void getPendingMoney({ branchId, apiRequest }).then(({ items }) => {
      if (active) setSnapshot({ branchId, request: apiRequest, items: items.filter(item => item.item_type === 'pending_transfer') });
    }).catch(() => {
      if (active) setSnapshot({ branchId, request: apiRequest, items: null });
    });
    return () => { active = false; };
  }, [apiRequest, branchId, refresh]);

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
            <th scope="col">Folio</th><th scope="col">Importe</th><th scope="col">Estado</th></tr></thead>
          <tbody>{current?.map(item => <tr key={item.source_event_id}>
            <td><time dateTime={item.source_event_at}>{formatExpenseDate(item.source_event_at)} {formatExpenseTime(item.source_event_at)}</time></td>
            <td>{item.member_name} ({item.member_number})</td>
            <td>{item.branch_name}</td>
            <td>{item.rental_id ? `Renta ${shortReference(item.rental_id)}` : item.order_id ? `Orden ${shortReference(item.order_id)}` : shortReference(item.source_event_id)}</td>
            <td>{formatMoney(item.amount_minor)} MXN</td>
            <td>{item.status === 'under_review' ? 'En revisión' : 'Pendiente'}</td>
          </tr>)}</tbody>
        </table>
      </TableRegion>}
  </Panel>;
}
