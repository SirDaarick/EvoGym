import { useEffect, useRef, useState } from 'react';
import { AdminAuthClient, AdminAuthHttpError } from '../../api/adminAuthApi';

const MIN_PASSWORD_LENGTH = 14;

export function AdminRecoveryPage({ client, token, onCancel, embedded = false }: {
  client: AdminAuthClient;
  token?: string;
  onCancel?: () => void;
  embedded?: boolean;
}) {
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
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

  async function start() {
    if (inFlight.current || message) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    try {
      await client.startRecovery(loginIdentifier);
      if (active.current) setMessage('If the account is eligible, recovery instructions have been sent to its verified email address.');
    } catch (reason) {
      if (active.current) setError(reason instanceof AdminAuthHttpError && reason.status === 429
        ? 'Demasiados intentos. Espera unos minutos.'
        : 'No se pudo completar. Intenta más tarde.');
    } finally {
      inFlight.current = false;
      if (active.current) setSubmitting(false);
    }
  }

  async function complete() {
    if (inFlight.current || message) return;
    if (password !== confirmation) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    if (!token) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    const submittedToken = token;
    const submittedPassword = password;
    try {
      await client.completeRecovery(submittedToken, submittedPassword);
      if (active.current && tokenRef.current === submittedToken) {
        setPassword('');
        setConfirmation('');
        setMessage('Password changed. All Admin sessions have been revoked. Sign in again.');
      }
    } catch (reason) {
      if (active.current && tokenRef.current === submittedToken) {
        setError(reason instanceof AdminAuthHttpError && reason.status === 429
          ? 'Demasiados intentos. Espera unos minutos.'
          : 'Este enlace ya no sirve. Pide uno nuevo.');
      }
    } finally {
      inFlight.current = false;
      if (active.current && tokenRef.current === submittedToken) setSubmitting(false);
    }
  }

  const Container = embedded ? 'section' : 'main';
  return <Container aria-labelledby="admin-recovery-title" style={{ maxWidth: 480, margin: '3rem auto', padding: '1.5rem' }}>
    <h1 id="admin-recovery-title">Recuperar acceso</h1>
    {message && <p role="status">{message}</p>}
    {token ? <>
      <p>Elige una contraseña nueva de al menos {MIN_PASSWORD_LENGTH} caracteres. Se cerrarán tus otras sesiones.</p>
      <label>Contraseña nueva<input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} disabled={submitting} /></label>
      <label>Repite la contraseña nueva<input type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={submitting} /></label>
      {!message && <button type="button" onClick={() => void complete()} disabled={submitting || !password || !confirmation}>
        {submitting ? 'Guardando…' : 'Guardar contraseña'}
      </button>}
    </> : <>
      <p>Escribe tu correo o usuario. Si la cuenta existe, te enviaremos un correo con los pasos.</p>
      <label>Correo o usuario<input autoComplete="username" value={loginIdentifier} onChange={event => setLoginIdentifier(event.target.value)} disabled={submitting} /></label>
      {!message && <button type="button" onClick={() => void start()} disabled={submitting || !loginIdentifier.trim()}>
        {submitting ? 'Enviando…' : 'Enviar correo'}
      </button>}
      {onCancel && <button type="button" onClick={onCancel}>Volver</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </Container>;
}
