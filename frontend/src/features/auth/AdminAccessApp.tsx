import { useLayoutEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { AdminAuthClient } from '../../api/adminAuthApi';
import { ProfileEntryLayout } from '../staff/ProfileEntryLayout';
import { AdminDeviceApprovalPage } from './AdminDeviceApprovalPage';
import { AdminRecoveryPage } from './AdminRecoveryPage';

type AdminEmailAction = { kind: 'none' } | { kind: 'invalid' } | { kind: 'approve' | 'recover'; token: string };

function parseEmailAction(search: string): AdminEmailAction {
  const params = new URLSearchParams(search);
  const approvalToken = params.getAll('approval_token');
  const recoveryToken = params.getAll('token');
  const hasApproval = params.has('approval_token');
  const hasRecovery = params.has('token');
  if (!hasApproval && !hasRecovery) return { kind: 'none' };
  if ((hasApproval && hasRecovery) || approvalToken.length !== (hasApproval ? 1 : 0) ||
      recoveryToken.length !== (hasRecovery ? 1 : 0)) return { kind: 'invalid' };
  const token = hasApproval ? approvalToken[0] : recoveryToken[0];
  if (!/^[A-Za-z0-9_-]{43}$/.test(token ?? '')) return { kind: 'invalid' };
  return { kind: hasApproval ? 'approve' : 'recover', token };
}

/** Pages an Admin opens without a session: device approval and password recovery. */
export function AdminAccessApp() {
  const location = useLocation();
  const [emailAction, setEmailAction] = useState<AdminEmailAction>(() => parseEmailAction(location.search));
  useLayoutEffect(() => {
    const action = parseEmailAction(location.search);
    const params = new URLSearchParams(location.search);
    setEmailAction(action);
    if (params.has('approval_token') || params.has('token')) {
      params.delete('approval_token');
      params.delete('token');
      const query = params.toString();
      window.history.replaceState(window.history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
    }
  }, [location.hash, location.pathname, location.search]);
  const [client] = useState(() => {
    try { return new AdminAuthClient(); }
    catch { return null; }
  });

  if (emailAction.kind === 'invalid') return <ProfileEntryLayout>
    <main className="staff-selection-main" id="main-content" tabIndex={-1}>
      <div className="staff-selection-heading">
        <h1>Enlace no válido</h1>
        <p role="alert">Este enlace ya no sirve. Pide uno nuevo.</p>
      </div>
    </main>
  </ProfileEntryLayout>;
  if (!client) return <ProfileEntryLayout>
    <main className="staff-selection-main" id="main-content" tabIndex={-1}>
      <div className="staff-selection-heading">
        <h1>Acceso no disponible</h1>
        <p role="alert">El acceso no está configurado. Avisa al administrador.</p>
      </div>
    </main>
  </ProfileEntryLayout>;
  if (emailAction.kind === 'approve') return <AdminDeviceApprovalPage key={emailAction.token} token={emailAction.token} client={client} />;
  if (emailAction.kind === 'recover') return <AdminRecoveryPage key={emailAction.token} token={emailAction.token} client={client} />;
  return <AdminRecoveryPage client={client} />;
}
