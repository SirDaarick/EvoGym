import { useEffect, useRef, useState } from 'react';
import { AdminAuthClient, AdminAuthHttpError } from '../../api/adminAuthApi';

export function AdminDeviceApprovalPage({ token, client }: { token: string; client: AdminAuthClient }) {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const active = useRef(true);
  const inFlight = useRef(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function approve() {
    if (inFlight.current || message) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    const submittedToken = token;
    try {
      await client.approveDevice(submittedToken, code.trim());
      if (active.current && tokenRef.current === submittedToken) {
        setMessage('Device approved. Return to the original browser and check approval status; this page will not sign you in.');
      }
    } catch (reason) {
      if (active.current && tokenRef.current === submittedToken) {
        setError(reason instanceof AdminAuthHttpError && reason.status === 429
          ? 'Demasiados intentos. Espera unos minutos.'
          : 'El código no coincide o el enlace ya no sirve. Regresa al otro equipo y pide uno nuevo.');
      }
    } finally {
      inFlight.current = false;
      if (active.current && tokenRef.current === submittedToken) setSubmitting(false);
    }
  }

  return <main aria-labelledby="device-approval-title" style={{ maxWidth: 480, margin: '3rem auto', padding: '1.5rem' }}>
    <h1 id="device-approval-title">Autorizar equipo</h1>
    <p>¿Eres tú quien quiere entrar? Si no lo pediste, no lo autorices.</p>
    {error && <p role="alert">{error}</p>}
    {message ? <p role="status">{message}</p> : <form onSubmit={event => { event.preventDefault(); void approve(); }}>
      <label>Código que aparece en el otro equipo<input autoComplete="off" autoCapitalize="characters" maxLength={8} value={code} onChange={event => setCode(event.target.value)} disabled={submitting} /></label>
      <button type="submit" disabled={submitting || code.trim().length < 4}>
        {submitting ? 'Autorizando…' : 'Autorizar'}
      </button>
    </form>}
  </main>;
}
