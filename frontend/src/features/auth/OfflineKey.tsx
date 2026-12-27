import { useEffect, useState, type FormEvent } from 'react';
import { ReceptionDialog } from '@/features/reception/ReceptionDialog';
import { Button } from '@/shared/ui';
import { useOnlineHint } from '../../offline/connectivity';
import { openLocalDb } from '../../offline/db';
import { hasOfflineKey, OFFLINE_KEY_MIN_LENGTH, offlineKeyProblem, registerOfflineKey } from '../../offline/offlineKey';
import { useProductAccess } from './ProductAccessProvider';
import './ReceptionLock.css';

/** Takes the place of the PIN while there is no internet. */
export function OfflineKeyEntry({ name, busy, error, onSubmit }: { name: string; busy: boolean; error: string; onSubmit(key: string): Promise<void> }) {
  const [key, setKey] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !key.trim()) return;
    try { await onSubmit(key); } finally { setKey(''); }
  }
  return <form className="offline-key-form" onSubmit={event => void submit(event)}>
    <label className="staff-access-field"><span>Clave sin internet de {name}</span>
      <input type="password" autoComplete="off" value={key} disabled={busy} autoFocus data-initial-focus aria-invalid={error ? true : undefined} onChange={event => setKey(event.target.value)} /></label>
    {error && <p className="staff-pin-error" role="alert">{error}</p>}
    <Button variant="primary" type="submit" disabled={busy || !key.trim()}>{busy ? 'Verificando…' : 'Entrar sin internet'}</Button>
  </form>;
}

function OfflineKeyDialog({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const access = useProductAccess();
  const online = useOnlineHint();
  const [pin, setPin] = useState('');
  const [key, setKey] = useState('');
  const [repeated, setRepeated] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { principal } = access;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || principal?.kind !== 'employee') return;
    const problem = offlineKeyProblem(key) ?? (key !== repeated ? 'Las dos claves no coinciden.' : null)
      ?? (/^\d{6}$/.test(pin) ? null : 'Escribe tu PIN de seis dígitos.');
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      // The PIN is checked by the server, so whoever finds this screen open cannot choose the key.
      const outcome = await access.enter(principal.identity, principal.branch, pin);
      if (!outcome || outcome.kind === 'setup_required') { setError('No se pudo verificar tu PIN. Entra de nuevo e inténtalo.'); return; }
    } catch { setPin(''); setError('El PIN no pudo verificarse. Inténtalo de nuevo.'); return; }
    finally { setBusy(false); }
    try { await registerOfflineKey(openLocalDb(), principal.identity.id, key); onSaved(); }
    catch { setError('Este equipo no pudo guardar la clave. Inténtalo de nuevo.'); }
  }

  return <ReceptionDialog labelledBy="offline-key-title" onClose={onClose} dismissible={!busy} dismissOnBackdrop={false}>
    <form className="reception-lock offline-key-form" onSubmit={event => void save(event)}>
      <h2 id="offline-key-title">Clave sin internet</h2>
      <p className="muted">Sirve para entrar en este equipo cuando no hay conexión. Con internet sigues usando tu PIN.</p>
      <label className="staff-access-field"><span>Nueva clave (mínimo {OFFLINE_KEY_MIN_LENGTH} caracteres)</span>
        <input type="password" autoComplete="off" value={key} disabled={busy} autoFocus onChange={event => setKey(event.target.value)} /></label>
      <label className="staff-access-field"><span>Repite la clave</span>
        <input type="password" autoComplete="off" value={repeated} disabled={busy} onChange={event => setRepeated(event.target.value)} /></label>
      <label className="staff-access-field"><span>Tu PIN de seis dígitos</span>
        <input type="password" autoComplete="off" inputMode="numeric" maxLength={6} value={pin} disabled={busy} onChange={event => setPin(event.target.value)} /></label>
      <small className="muted">Una frase de tres o cuatro palabras es fácil de recordar. No la dejes escrita junto al equipo.</small>
      {!online && <p className="staff-pin-error" role="alert">Necesitas internet para crear la clave.</p>}
      {error && <p className="staff-pin-error" role="alert">{error}</p>}
      <Button variant="primary" type="submit" disabled={busy || !online}>{busy ? 'Guardando…' : 'Guardar clave'}</Button>
      <Button variant="secondary" type="button" disabled={busy} onClick={onClose}>Cancelar</Button>
    </form>
  </ReceptionDialog>;
}

/** Reminds staff who still have no key on this computer; without one they cannot enter during an outage. */
export function OfflineKeySetup({ staffId, open, onOpen, onClose }: { staffId: string; open: boolean; onOpen(): void; onClose(): void }) {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let active = true;
    hasOfflineKey(openLocalDb(), staffId).then(has => { if (active) setMissing(!has); }).catch(() => undefined);
    return () => { active = false; };
  }, [staffId]);
  return <>
    {missing && <div className="offline-key-notice" role="status">
      <span>Crea tu clave sin internet para poder entrar en este equipo si se cae la conexión.</span>
      <Button variant="secondary" onClick={onOpen}>Crear clave</Button>
    </div>}
    {open && <OfflineKeyDialog onClose={onClose} onSaved={() => { setMissing(false); onClose(); }} />}
  </>;
}
