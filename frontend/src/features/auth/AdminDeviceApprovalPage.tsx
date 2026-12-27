import { useEffect, useRef, useState } from 'react';
import { AdminAuthClient, AdminAuthHttpError } from '../../api/adminAuthApi';
import { Button } from '../../shared/ui';
import { ProfileEntryLayout } from '../staff/ProfileEntryLayout';

export function AdminDeviceApprovalPage({ token, client }: { token: string; client: AdminAuthClient }) {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState('');
  const [codeRejected, setCodeRejected] = useState(false);
  const active = useRef(true);
  const inFlight = useRef(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function approve() {
    if (inFlight.current || approved) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    setCodeRejected(false);
    const submittedToken = token;
    try {
      await client.approveDevice(submittedToken, code.trim());
      if (active.current && tokenRef.current === submittedToken) {
        setApproved(true);
      }
    } catch (reason) {
      if (active.current && tokenRef.current === submittedToken) {
        const status = reason instanceof AdminAuthHttpError ? reason.status : 0;
        const rejected = status >= 400 && status < 500 && status !== 429;
        setCodeRejected(rejected);
        setError(status === 429
          ? 'Demasiados intentos. Espera unos minutos.'
          : rejected
            ? 'El código no coincide o el enlace ya no sirve. Revisa el código o pide un enlace nuevo desde el otro equipo.'
            : 'No se pudo autorizar. Revisa tu conexión e intenta de nuevo.');
      }
    } finally {
      inFlight.current = false;
      if (active.current && tokenRef.current === submittedToken) setSubmitting(false);
    }
  }

  return <ProfileEntryLayout>
    <main className="staff-selection-main" id="main-content" tabIndex={-1}>
      <div className="staff-selection-heading">
        <h1>{approved ? 'Equipo autorizado' : 'Autorizar equipo'}</h1>
        {/* Always mounted, so screen readers announce the change once approved. */}
        <p role="status">{approved
          ? 'Vuelve al otro equipo para terminar de entrar. Ya puedes cerrar esta página.'
          : '¿Eres tú quien quiere entrar? Si no lo pediste, no lo autorices.'}</p>
        {!approved && <form className="staff-access-panel" aria-label="Autorizar equipo" onSubmit={event => { event.preventDefault(); void approve(); }}>
          <label className="staff-access-field">
            <span>Código que aparece en el otro equipo</span>
            <input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={8} value={code} onChange={event => setCode(event.target.value)} disabled={submitting}
              aria-invalid={codeRejected || undefined} aria-describedby={codeRejected ? 'device-approval-error' : undefined} />
          </label>
          {error && <p id="device-approval-error" className="staff-pin-error" role="alert">{error}</p>}
          <Button variant="primary" type="submit" disabled={submitting || code.trim().length < 4}>{submitting ? 'Autorizando…' : 'Autorizar'}</Button>
        </form>}
      </div>
    </main>
  </ProfileEntryLayout>;
}
