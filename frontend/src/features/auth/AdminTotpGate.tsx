import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { getTotpStatus, type AdminTotpStatus } from '../../api/adminTotpApi';
import { Button } from '../../shared/ui';
import { ProfileEntryLayout } from '../staff/ProfileEntryLayout';
import { AdminTotpCard } from './AdminTotpCard';
import { adminEntry } from './adminEntry';
import { useAdminSession } from './AdminSessionProvider';
import { useProductAccess } from './ProductAccessProvider';
import { ReceptionLock } from './ReceptionLock';

type Check = { kind: 'checking' | 'failed' | 'open' } | { kind: 'setup'; status: AdminTotpStatus; password: string };

/**
 * Asks an Admin without an authenticator to set it up before the panel. It comes after the device approval on purpose:
 * with only a stolen password, nobody can bind their own phone. The developer decides if it can be postponed.
 */
export function AdminTotpGate({ children }: { children: ReactNode }) {
  const { request, takeSignInPassword } = useAdminSession();
  const access = useProductAccess();
  const [check, setCheck] = useState<Check>({ kind: 'checking' });
  const [attempt, setAttempt] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState('');

  useEffect(() => {
    let active = true;
    setCheck({ kind: 'checking' });
    getTotpStatus(request).then(status => {
      if (!active) return;
      const password = takeSignInPassword(); // Also when not needed, so it never stays in memory.
      // A server without this rule sends no `required`: it must not lock anyone out.
      const open = status.enabled || status.required === undefined || (!status.required && adminEntry.isTotpPostponed());
      setCheck(open ? { kind: 'open' } : { kind: 'setup', status, password });
    }).catch(() => { if (active) setCheck({ kind: 'failed' }); });
    return () => { active = false; };
  }, [request, takeSignInPassword, attempt]);

  const open = useCallback(() => setCheck({ kind: 'open' }), []);
  const leave = useCallback(async () => {
    setLeaving(true);
    setLeaveError('');
    // Same rule as "Cambiar perfil": only a shared device ends the Admin session.
    try { await (access.device ? access.exit() : access.leaveProfile()); }
    catch { setLeaveError('No se pudo salir. Revisa tu conexión e intenta de nuevo.'); setLeaving(false); }
  }, [access]);

  if (check.kind === 'open') return children;
  if (check.kind === 'checking') {
    return <ProfileEntryLayout><main className="staff-selection-main" id="main-content" tabIndex={-1}>
      <p role="status">Verificando acceso…</p>
    </main></ProfileEntryLayout>;
  }

  const setup = check.kind === 'setup' ? check : null;
  return <ProfileEntryLayout>
    <main className="staff-selection-main" id="main-content" tabIndex={-1}>
      <div className="staff-selection-heading">
        <h1>Protege tu cuenta</h1>
        {!setup
          ? <p role="alert">No pudimos revisar la protección de tu cuenta. Revisa tu conexión e intenta de nuevo.</p>
          : <p>Vincula Google Authenticator en tu teléfono. Te pedirá un código solo cuando entres desde un equipo nuevo.</p>}
        {!setup
          ? <Button variant="primary" onClick={() => setAttempt(value => value + 1)}>Reintentar</Button>
          : <AdminTotpCard request={request} enrollment={{ status: setup.status, password: setup.password, onDone: open }} />}
        {leaveError && <p className="staff-pin-error" role="alert">{leaveError}</p>}
        <div className="staff-login-link-container">
          {setup && !setup.status.required && <Button variant="secondary" className="staff-login-link"
            onClick={() => { adminEntry.postponeTotp(); open(); }}>Ahora no</Button>}
          <Button variant="secondary" className="staff-login-link" disabled={leaving} onClick={() => void leave()}>Volver a los perfiles</Button>
        </div>
      </div>
    </main>
    <ReceptionLock onLeave={leave} />
  </ProfileEntryLayout>;
}
