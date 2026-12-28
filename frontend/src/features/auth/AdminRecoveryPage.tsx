import { useEffect, useRef, useState } from 'react';
import { AdminAuthClient, AdminAuthHttpError } from '../../api/adminAuthApi';
import { Button } from '../../shared/ui';
import { ProfileEntryLayout } from '../staff/ProfileEntryLayout';

// Same rule as validate_owner_password in the API.
const MIN_PASSWORD_LENGTH = 10;
const CHARACTER_KINDS = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/];

export function AdminRecoveryPage({ client, token }: {
  client: AdminAuthClient;
  token?: string;
}) {
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [invalidField, setInvalidField] = useState<'password' | 'confirmation' | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const inFlight = useRef(false);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function start() {
    if (inFlight.current || done) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    try {
      await client.startRecovery(loginIdentifier);
      if (active.current) setDone(true);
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
    if (inFlight.current || done) return;
    if (password !== confirmation) {
      setError('Las contraseñas no coinciden.');
      setInvalidField('confirmation');
      confirmationRef.current?.focus();
      return;
    }
    const tooShort = password.length < MIN_PASSWORD_LENGTH;
    if (tooShort || CHARACTER_KINDS.filter(kind => kind.test(password)).length < 3) {
      setError(tooShort
        ? `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`
        : 'Combina al menos 3: minúsculas, mayúsculas, números o símbolos.');
      setInvalidField('password');
      passwordRef.current?.focus();
      return;
    }
    if (!token) return;
    inFlight.current = true;
    setSubmitting(true);
    setError('');
    setInvalidField(null);
    const submittedToken = token;
    const submittedPassword = password;
    try {
      await client.completeRecovery(submittedToken, submittedPassword);
      if (active.current && tokenRef.current === submittedToken) {
        setPassword('');
        setConfirmation('');
        setDone(true);
      }
    } catch (reason) {
      if (active.current && tokenRef.current === submittedToken) {
        const status = reason instanceof AdminAuthHttpError ? reason.status : 0;
        setError(status === 429
          ? 'Demasiados intentos. Espera unos minutos.'
          : status >= 400 && status < 500
            ? 'Este enlace ya no sirve. Pide uno nuevo.'
            : 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.');
      }
    } finally {
      inFlight.current = false;
      if (active.current && tokenRef.current === submittedToken) setSubmitting(false);
    }
  }

  const title = token
    ? (done ? 'Contraseña actualizada' : 'Crea una contraseña nueva')
    : (done ? 'Revisa tu correo' : 'Recuperar contraseña');
  const description = token
    ? (done
      ? 'Se cerraron todas tus sesiones. Entra de nuevo con tu contraseña nueva.'
      : `Usa al menos ${MIN_PASSWORD_LENGTH} caracteres y combina 3 de estos: minúsculas, mayúsculas, números y símbolos. Se cerrarán todas tus sesiones.`)
    : (done
      ? 'Si la cuenta existe, te enviamos un correo con los pasos. Revisa también el correo no deseado.'
      : 'Escribe tu correo o usuario. Si la cuenta existe, te enviaremos un correo con los pasos.');
  const errorMessage = error && <p id="admin-recovery-error" className="staff-pin-error" role="alert">{error}</p>;
  const fieldError = (field: 'password' | 'confirmation') => invalidField === field
    ? { 'aria-invalid': true, 'aria-describedby': 'admin-recovery-error' }
    : {};

  const content = <div className="staff-selection-heading">
    <h1>{title}</h1>
    {/* Always mounted, so screen readers announce the change once done. */}
    <p role="status">{description}</p>
    {!done && (token
      ? <form className="staff-access-panel" aria-label={title} noValidate onSubmit={event => { event.preventDefault(); void complete(); }}>
        <label className="staff-access-field"><span>Contraseña nueva</span>
          <input ref={passwordRef} type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} disabled={submitting} {...fieldError('password')} /></label>
        <label className="staff-access-field"><span>Repite la contraseña nueva</span>
          <input ref={confirmationRef} type="password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={submitting} {...fieldError('confirmation')} /></label>
        {errorMessage}
        <Button variant="primary" type="submit" disabled={submitting || !password || !confirmation}>{submitting ? 'Guardando…' : 'Guardar contraseña'}</Button>
      </form>
      : <form className="staff-access-panel" aria-label={title} onSubmit={event => { event.preventDefault(); void start(); }}>
        <label className="staff-access-field"><span>Correo o usuario</span>
          <input autoComplete="username" autoCapitalize="none" spellCheck={false} value={loginIdentifier} onChange={event => setLoginIdentifier(event.target.value)} disabled={submitting} /></label>
        {errorMessage}
        <Button variant="primary" type="submit" disabled={submitting || !loginIdentifier.trim()}>{submitting ? 'Enviando…' : 'Enviar correo'}</Button>
      </form>)}
    <div className="staff-login-link-container"><a href="/">{token && done ? 'Iniciar sesión' : 'Volver a iniciar sesión'}</a></div>
  </div>;

  return <ProfileEntryLayout>
    <main className="staff-selection-main" id="main-content" tabIndex={-1}>{content}</main>
  </ProfileEntryLayout>;
}
