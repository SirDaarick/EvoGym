import { useEffect, useRef, useState } from 'react';
import CodeSlots from '@/features/catalog/react-bits/CodeSlots';
import { ReceptionDialog } from '@/features/reception/ReceptionDialog';
import { Button } from '@/shared/ui';
import { useOnlineHint } from '../../offline/connectivity';
import { OfflineKeyEntry } from './OfflineKey';
import { useProductAccess } from './ProductAccessProvider';
import './ReceptionLock.css';

const ADMIN_ON_STATION_IDLE_MS = 15 * 60_000;
const ACTIVITY = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

function useIdle(enabled: boolean, onIdle: () => void) {
  const callback = useRef(onIdle);
  useEffect(() => { callback.current = onIdle; });
  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    // Timers stop while the computer sleeps, so the elapsed time is checked before any activity counts.
    const check = () => { if (Date.now() - last >= ADMIN_ON_STATION_IDLE_MS) { last = Date.now(); callback.current(); return true; } return false; };
    const touch = () => { if (!check()) last = Date.now(); };
    const timer = window.setInterval(check, 5_000);
    ACTIVITY.forEach(name => window.addEventListener(name, touch, { capture: true, passive: true }));
    return () => {
      window.clearInterval(timer);
      ACTIVITY.forEach(name => window.removeEventListener(name, touch, { capture: true }));
    };
  }, [enabled]);
}

/**
 * On request ("Bloquear"), reception asks for the PIN on top of the page, which stays mounted so the sale in progress
 * is kept. Nothing closes by inactivity except an Admin left open on the shared reception computer.
 */
export function ReceptionLock({ onLeave }: { onLeave: () => Promise<void> }) {
  const access = useProductAccess();
  const { principal, locked } = access;
  const online = useOnlineHint();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useIdle(principal?.kind === 'admin' && access.device?.kind === 'station', () => { void onLeave().catch(() => undefined); });

  if (!locked || principal?.kind !== 'employee') return null;

  async function unlock(code: string) {
    if (busy || principal?.kind !== 'employee') return;
    setBusy(true); setError('');
    try {
      const outcome = await access.enter(principal.identity, principal.branch, code);
      if (outcome?.kind === 'setup_required') setError('Tu PIN cambió. Toca "Cambiar de perfil" para configurar el nuevo.');
    } catch (reason) { setError(online ? 'El PIN no pudo verificarse. Inténtalo de nuevo.' : (reason as Error).message); }
    finally { setPin(''); setBusy(false); }
  }
  async function leave() {
    setBusy(true);
    try { await onLeave(); } catch { setError('No se pudo cerrar la sesión. Intenta de nuevo.'); setBusy(false); }
  }

  return <ReceptionDialog labelledBy="reception-lock-title" onClose={() => undefined} dismissible={false}>
    <div className="reception-lock">
      <h2 id="reception-lock-title">{principal.identity.display_name}</h2>
      <p className="muted">Pantalla bloqueada. {online ? 'Ingresa tu PIN' : 'No hay internet: escribe tu clave sin internet'} para seguir donde estabas.</p>
      {!online && <OfflineKeyEntry name={principal.identity.display_name} busy={busy} error={error} onSubmit={unlock} />}
      {online && <CodeSlots length={6} value={pin} onChange={value => { setPin(value); setError(''); }} onComplete={value => void unlock(value)}
        status={error ? 'error' : 'idle'} mask autoFocus ariaLabel={`Ingresa el PIN de seis dígitos para ${principal.identity.display_name}`}
        accentColor="var(--color-primary)" slotColor="var(--color-canvas)" inkColor="var(--color-ink)" digitColor="var(--color-ink)" />}
      {online && error && <p className="staff-pin-error" role="alert">{error}</p>}
      <Button variant="secondary" disabled={busy} onClick={() => void leave()}>Cambiar de perfil</Button>
      <small className="muted">Al cambiar de perfil se descarta la venta que no se haya cobrado. La caja sigue abierta.</small>
    </div>
  </ReceptionDialog>;
}
