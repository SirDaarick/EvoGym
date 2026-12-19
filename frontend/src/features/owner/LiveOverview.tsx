import { validPeriod, type ReportingPeriod } from '@/domain/reporting';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { AuthenticatedRequest } from '../../api/membershipCheckoutApi';
import { listBranches, type BranchItem } from '../../api/inventoryApi';
import { useAdminBranch, useBranchFilter } from '../../app/AdminBranchContext';
import { getPendingMoney } from '../../api/pendingMoneyApi';
import { getOwnerOverview, type OwnerOverviewResponse } from '../../api/ownerOverviewApi';
import { Button, Notice, PageHeader, SkeletonBentoOverview } from '../../shared/ui';
import { OVERVIEW_DESCRIPTION, OverviewView, type PendingTransfers } from './Overview';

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
    scope: string; reload: number; request: AuthenticatedRequest; data: OwnerOverviewResponse; updatedAt: Date; stale: boolean;
  } | null>(null);
  const [failedScope, setFailedScope] = useState<string | null>(null);
  const [transfers, setTransfers] = useState<{ branchId: string; request: AuthenticatedRequest; value: PendingTransfers } | null>(null);
  const [reload, setReload] = useState(0);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const branchId = useBranchFilter();
  const headerOwnsBranch = Boolean(useAdminBranch()?.branchId);
  const scope = JSON.stringify([branchId, period?.from, period?.to]);
  const data = snapshot?.request === apiRequest ? snapshot.data : null;
  // The answer names its own dates and branch, so learning them later (defaults, header branch) is not a new question.
  const hasSnapshot = Boolean(data && (snapshot?.scope === scope || (data.period.from === period?.from
    && data.period.to === period?.to && data.period.branch_id === branchId)));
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
    if (hasSnapshot && snapshot?.reload === reload) return;
    let active = true;
    void getOwnerOverview(apiRequest, { ...period, branchId: branchId || undefined }).then(result => {
      if (!active) return;
      if (!period) setDefaultPeriod({ from: result.period.from, to: result.period.to });
      // Without chosen dates the server picks them; adopting them must not ask the same question again.
      setSnapshot({ scope: period ? scope : JSON.stringify([branchId, result.period.from, result.period.to]), reload, request: apiRequest, data: result, updatedAt: new Date(), stale: false });
      setFailedScope(null);
    }).catch(() => {
      if (!active) return;
      setFailedScope(scope);
      setSnapshot(current => current?.scope === scope && current.request === apiRequest
        ? { ...current, stale: true } : current);
    });
    return () => { active = false; };
  }, [apiRequest, period?.from, period?.to, branchId, reload, scope]);
  useEffect(() => {
    if (!snapshot || snapshot.stale || snapshot.request !== apiRequest) return;
    let active = true;
    const loadedBranch = snapshot.data.period.branch_id;
    // Pending transfers are not limited to the period: an old one still needs a decision.
    void getPendingMoney({ branchId: loadedBranch, apiRequest }).then(({ items }) => {
      const pending = items.filter(item => item.item_type === 'pending_transfer');
      if (active) setTransfers({ branchId: loadedBranch, request: apiRequest, value: { count: pending.length,
        amountMinor: pending.reduce((total, item) => total + item.amount_minor, 0) } });
    }).catch(() => { if (active) setTransfers({ branchId: loadedBranch, request: apiRequest, value: null }); });
    return () => { active = false; };
  }, [apiRequest, snapshot]);

  if (!data && period && !validPeriod(period)) return <div className="overview-page">
    <PageHeader eyebrow="RESUMEN" title="Resumen del negocio"
      description={OVERVIEW_DESCRIPTION} />
    <div role="alert"><Notice tone="error">El periodo seleccionado no es válido.</Notice></div>
    <Button variant="secondary" onClick={() => setParams(current => {
      const next = new URLSearchParams(current);
      next.delete('from');
      next.delete('to');
      return next;
    }, { replace: true })}>Volver a las fechas de siempre</Button>
  </div>;
  if (!period || !data) return <div className="overview-page">
    <PageHeader eyebrow="RESUMEN" title="Resumen del negocio" description={OVERVIEW_DESCRIPTION} />
    {loading && <SkeletonBentoOverview label="Cargando resumen…" />}
    {error && <div role="alert"><Notice tone="error">{error}</Notice></div>}
    {error && <Button variant="secondary" onClick={refresh}>Actualizar</Button>}
  </div>;

  return <OverviewView period={period} setPeriod={value => updateParams({ from: value.from, to: value.to })}
    loading={loading} error={error} data={validPeriod(period) && hasSnapshot ? data : null}
    transfers={transfers?.branchId === data.period.branch_id && transfers.request === apiRequest ? transfers.value : undefined}
    timezone={data.period.timezone} updatedAt={snapshot?.updatedAt} stale={hasSnapshot && snapshot?.stale} onRefresh={refresh}
    branch={headerOwnsBranch ? undefined : { options: branches, value: branchId || data.period.branch_id, onChange: id => updateParams({ branch_id: id }) }} />;
}
