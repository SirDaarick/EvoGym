import { useSearchParams } from 'react-router';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { PageHeader } from '../../shared/ui';
import { LiveHistory } from './LiveHistory';
import { PENDING_TRANSFER_VIEW, PendingTransferQueue } from './PendingTransferQueue';

export function History({ apiRequest }: { apiRequest: AuthenticatedRequest }) {
  const [params, setParams] = useSearchParams();
  const pending = params.get('view') === PENDING_TRANSFER_VIEW;
  const toggle = <label className="history-toggle">
      <input type="checkbox" checked={pending} onChange={event => {
        const next = new URLSearchParams(params);
        if (event.target.checked) next.set('view', PENDING_TRANSFER_VIEW);
        else next.delete('view');
        setParams(next);
      }} />
      Solo transferencias pendientes
    </label>;
  if (!pending) return <LiveHistory apiRequest={apiRequest} action={toggle} />;
  return <>
    <PageHeader eyebrow="HISTORIAL" title="Historial de movimientos"
      description="Transferencias que todavía nadie ha revisado en el banco." action={toggle} />
    <PendingTransferQueue apiRequest={apiRequest} />
  </>;
}
