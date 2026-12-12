import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { listReceptionStations, revokeReceptionStation } from '@/api/staffCredentialsApi';
import { useAdminBranch } from '@/app/AdminBranchContext';
import { useAdminSession } from '@/features/auth/AdminSessionProvider';
import { useProductAccess } from '@/features/auth/ProductAccessProvider';
import { Button, Panel } from '@/shared/ui';
import './ReceptionStations.css';

const VALID_DAYS = 90;
const date = (value: number) => new Date(value).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });

/** Which computers may open reception with only an employee PIN, and the button that authorizes this one. */
export function ReceptionStations() {
  const navigate = useNavigate();
  const admin = useAdminSession();
  const access = useProductAccess();
  const globalBranch = useAdminBranch();
  const branch = globalBranch?.branches.find(row => row.id === globalBranch.branchId);
  const [notice, setNotice] = useState('');
  const thisStation = access.device?.kind === 'station' ? access.device : null;

  const stations = useQuery({
    queryKey: ['reception-stations', branch?.id],
    queryFn: () => listReceptionStations(admin.request, branch!.id),
    enabled: branch !== undefined,
  });
  const authorize = useMutation({
    mutationFn: (branchId: string) => access.authorizeStation(branchId),
    onSuccess: () => navigate('/profiles'),
  });
  const revoke = useMutation({
    mutationFn: (stationId: string) => revokeReceptionStation(admin.request, branch!.id, stationId),
    onSuccess: async () => {
      setNotice('La computadora ya no puede abrir recepción.');
      await stations.refetch();
    },
  });
  const active = (stations.data ?? []).filter(row => row.revoked_at === null && Date.parse(row.expires_at) > Date.now());

  function authorizeThisComputer() {
    if (!branch) return;
    if (window.confirm(`Esta computadora quedará como recepción de ${branch.name}: el personal de esa sucursal entrará solo con su PIN. Tu sesión de administrador se cerrará aquí. ¿Continuar?`)) {
      authorize.mutate(branch.id);
    }
  }
  function revokeStation(stationId: string) {
    setNotice('');
    if (window.confirm('El personal dejará de poder entrar desde esa computadora hasta que un administrador vuelva a autorizarla. ¿Continuar?')) {
      revoke.mutate(stationId);
    }
  }

  return <Panel>
    <h2>Computadoras de recepción</h2>
    <p className="muted">El personal entra con su PIN en las computadoras autorizadas. La autorización dura {VALID_DAYS} días y se renueva cada vez que alguien entra.</p>
    {thisStation && <p role="status">Esta computadora ya es la recepción de {thisStation.branchName}.</p>}
    {!branch && <p>Selecciona una sucursal en la barra superior para administrar sus computadoras.</p>}
    {branch && <>
      <Button variant="primary" disabled={authorize.isPending} onClick={authorizeThisComputer}>
        {authorize.isPending ? 'Autorizando…' : `Usar esta computadora como recepción de ${branch.name}`}
      </Button>
      {(authorize.isError || revoke.isError) && <p role="alert" className="staff-pin-error">No se pudo completar el cambio. Intenta de nuevo.</p>}
      {stations.isError && <p role="alert" className="staff-pin-error">No se pudieron cargar las computadoras autorizadas.</p>}
      {notice && <p role="status">{notice}</p>}
      {stations.isSuccess && active.length === 0 && <p>Todavía no hay computadoras autorizadas en esta sucursal.</p>}
      {active.length > 0 && <ul className="reception-stations-list">
        {active.map(row => {
          const lastPin = Date.parse(row.expires_at) - VALID_DAYS * 86_400_000;
          const created = Date.parse(row.created_at);
          return <li key={row.id}>
            <span>Autorizada el {date(created)}<small className="muted">{lastPin - created > 60_000 ? `Último PIN correcto: ${date(lastPin)}` : 'Aún sin entradas con PIN'} · Vence el {date(Date.parse(row.expires_at))}</small></span>
            <Button variant="secondary" disabled={revoke.isPending} aria-label={`Desvincular computadora autorizada el ${date(created)}`} onClick={() => revokeStation(row.id)}>Desvincular</Button>
          </li>;
        })}
      </ul>}
    </>}
  </Panel>;
}
