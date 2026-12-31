import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  confirmTotpSetup,
  disableTotp,
  getTotpStatus,
  startTotpSetup,
  type AdminTotpSetup,
  type AdminTotpStatus,
} from '../../api/adminTotpApi';
import { Badge, Button, Notice, Panel } from '../../shared/ui';
import './OwnerManagementPage.css';

type Request = (path: string, init?: RequestInit) => Promise<Response>;

interface Enrollment { status: AdminTotpStatus; password: string; onDone: () => void }

/** `enrollment` is the setup on entry: only the steps to activate, starting at the QR when the password is known. */
export function AdminTotpCard({ request, enrollment }: { request: Request; enrollment?: Enrollment }) {
  const enrolling = enrollment !== undefined;
  const [status, setStatus] = useState<AdminTotpStatus | null>(enrollment?.status ?? null);
  const [preparing, setPreparing] = useState(Boolean(enrollment?.password));
  const started = useRef(false);
  const [unavailable, setUnavailable] = useState(false);
  const [setup, setSetup] = useState<AdminTotpSetup | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [showDisable, setShowDisable] = useState(false);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const next = await getTotpStatus(request);
      setStatus(next);
      setUnavailable(false);
    } catch {
      setUnavailable(true);
    }
  }, [request]);

  useEffect(() => {
    if (!enrolling) void loadStatus();
  }, [enrolling, loadStatus]);

  const startSetup = useCallback(async (password: string) => {
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const next = await startTotpSetup(request, password);
      setSetupPassword('');
      const dataUrl = await QRCode.toDataURL(next.otpauth_uri, { width: 220, margin: 4, errorCorrectionLevel: 'M' });
      setSetup(next);
      setQrDataUrl(dataUrl);
      setConfirmCode('');
    } catch {
      setError('No se pudo iniciar la configuración. Verifica tu contraseña e inténtalo de nuevo.');
    } finally {
      setBusy(false);
      setPreparing(false);
    }
  }, [request]);

  const knownPassword = enrollment?.password;
  useEffect(() => {
    if (!knownPassword || started.current) return;
    started.current = true;
    void startSetup(knownPassword);
  }, [knownPassword, startSetup]);

  if (unavailable || !status) {
    return null;
  }

  function handleStartSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && setupPassword) void startSetup(setupPassword);
  }

  async function handleConfirmSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirmCode.trim().length < 6) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const res = await confirmTotpSetup(request, confirmCode);
      setStatus({
        enabled: res.enabled,
        enabled_at: res.enabled_at,
        backup_codes_remaining: res.backup_codes_remaining,
      });
      setBackupCodes(res.backup_codes);
      setSetup(null);
      setQrDataUrl('');
      setConfirmCode('');
      setFeedback('Google Authenticator activado. Guarda tus códigos de respaldo en un lugar seguro.');
    } catch {
      setError('El código no es válido. Verifica la hora de tu teléfono e inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !disablePassword || disableCode.trim().length < 6) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const res = await disableTotp(request, disablePassword, disableCode);
      setStatus(res);
      setShowDisable(false);
      setDisablePassword('');
      setDisableCode('');
      setBackupCodes(null);
      setFeedback('Autenticador desactivado. Los nuevos dispositivos volverán a aprobarse por correo.');
    } catch {
      setError('No se pudo desactivar. Verifica tu contraseña y el código actual.');
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, message: string) {
    try {
      await navigator.clipboard?.writeText(text);
      setFeedback(message);
    } catch {
      setFeedback('Copia el texto manualmente desde el recuadro.');
    }
  }

  return (
    <Panel className="owner-totp-panel">
      <div className="owner-panel-stack">
        {!enrolling && <div className="owner-section-head">
          <div>
            <h2 className="owner-section-title">Autenticador de dos pasos (Google Authenticator)</h2>
            <p className="owner-section-sub">
              Aprueba dispositivos nuevos con un código de 6 dígitos desde tu teléfono, sin esperar enlaces por correo.
            </p>
          </div>
          <Badge tone={status.enabled ? 'success' : 'neutral'}>
            {status.enabled ? 'Activo' : 'Sin configurar'}
          </Badge>
        </div>}

        {error && (
          <div role="alert">
            <Notice tone="error">{error}</Notice>
          </div>
        )}

        {feedback && (
          <div role="status">
            <Notice tone="success">{feedback}</Notice>
          </div>
        )}

        {backupCodes && (
          <div className="owner-totp-backup-box" aria-label="Códigos de respaldo">
            <div className="owner-section-head">
              <div>
                <h3 className="owner-detail-heading">Códigos de respaldo de un solo uso</h3>
                <p className="owner-detail-hint">
                  Guárdalos ahora; no se volverán a mostrar. Úsalos si pierdes acceso a tu teléfono.
                </p>
              </div>
              <div className="owner-bundle-actions">
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => void copyText(backupCodes.join('\n'), 'Códigos de respaldo copiados.')}
                >
                  Copiar códigos
                </Button>
                <Button variant="primary" type="button" onClick={() => { setBackupCodes(null); enrollment?.onDone(); }}>
                  Ya guardé mis códigos
                </Button>
              </div>
            </div>
            <ul className="owner-totp-backup-grid">
              {backupCodes.map((code) => (
                <li key={code} className="owner-totp-backup-item">
                  {code}
                </li>
              ))}
            </ul>
          </div>
        )}

        {preparing && <p role="status">Preparando tu código QR…</p>}

        {!status.enabled && !setup && !preparing && (
          <form className="owner-assign-form" onSubmit={handleStartSetup}>
            <p className="owner-detail-hint owner-assign-full">
              Compatible con Google Authenticator, Microsoft Authenticator, Authy o 1Password.
            </p>
            <div className="field">
              <label htmlFor="totp-setup-password">Contraseña actual</label>
              <input
                id="totp-setup-password"
                type="password"
                autoComplete="current-password"
                value={setupPassword}
                onChange={(event) => setSetupPassword(event.target.value)}
                disabled={busy}
              />
            </div>
            <div className="owner-assign-full owner-bundle-actions">
              <Button variant="primary" type="submit" loading={busy} disabled={busy || !setupPassword}>
                Configurar Google Authenticator
              </Button>
            </div>
          </form>
        )}

        {!status.enabled && setup && (
          <form className="owner-totp-setup" onSubmit={(event) => void handleConfirmSetup(event)}>
            <div className="owner-totp-qr-wrap">
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="Código QR para Google Authenticator"
                  className="owner-totp-qr"
                  width={220}
                  height={220}
                />
              )}
            </div>
            <div className="owner-totp-setup-steps">
              <p className="owner-detail-hint">
                1. Escanea el QR con Google Authenticator o ingresa esta clave manualmente:
              </p>
              <div className="owner-totp-secret-row">
                <code className="owner-totp-secret">{setup.secret}</code>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => void copyText(setup.secret, 'Clave secreta copiada.')}
                >
                  Copiar clave
                </Button>
              </div>
              <div className="field">
                <label htmlFor="totp-confirm-code">2. Código de 6 dígitos para confirmar</label>
                <input
                  id="totp-confirm-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="000000"
                  value={confirmCode}
                  onChange={(event) => setConfirmCode(event.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="owner-bundle-actions">
                <Button variant="primary" type="submit" loading={busy} disabled={busy || confirmCode.trim().length < 6}>
                  Confirmar y activar
                </Button>
                {!enrolling && <Button
                  variant="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setSetup(null);
                    setQrDataUrl('');
                    setConfirmCode('');
                    setError('');
                  }}
                >
                  Cancelar
                </Button>}
              </div>
            </div>
          </form>
        )}

        {status.enabled && !enrolling && (
          <div className="owner-detail-block">
            <div className="owner-detail-row">
              <p className="owner-detail-hint">
                Códigos de respaldo disponibles: <strong>{status.backup_codes_remaining}</strong>
              </p>
              {!showDisable && (
                <Button variant="secondary" type="button" onClick={() => setShowDisable(true)}>
                  Desactivar autenticador
                </Button>
              )}
            </div>

            {showDisable && (
              <form className="owner-assign-form" onSubmit={(event) => void handleDisable(event)}>
                <div className="field">
                  <label htmlFor="totp-disable-password">Contraseña actual</label>
                  <input
                    id="totp-disable-password"
                    type="password"
                    autoComplete="current-password"
                    value={disablePassword}
                    onChange={(event) => setDisablePassword(event.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="field">
                  <label htmlFor="totp-disable-code">Código de autenticador o respaldo</label>
                  <input
                    id="totp-disable-code"
                    inputMode="numeric"
                    placeholder="000000"
                    value={disableCode}
                    onChange={(event) => setDisableCode(event.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="owner-assign-full owner-bundle-actions">
                  <Button
                    variant="primary"
                    type="submit"
                    loading={busy}
                    disabled={busy || !disablePassword || disableCode.trim().length < 6}
                  >
                    Confirmar desactivación
                  </Button>
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setShowDisable(false);
                      setDisablePassword('');
                      setDisableCode('');
                      setError('');
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </Panel>
  );
}
