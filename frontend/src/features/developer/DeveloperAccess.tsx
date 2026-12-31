import { useCallback, useEffect, useState } from 'react';
import {
  getDeveloperAccess, sendAccountRecovery, sendTestEmail, setTotpRequired,
  type DeveloperAccessData, type DeveloperAccount, type EmailTestResult, type RecoveryResult, type RecoveryState,
} from '../../api/developerApi';
import type { ApiRequest } from '../../api/http';
import { Badge, Button, Notice, Panel, type Tone } from '../../shared/ui';

const BACKUP_LATE_MS = 3 * 3_600_000; // The server saves one every hour.
const RECOVERY_STATE: Record<RecoveryState, { label: string; tone: Tone }> = {
  waiting: { label: 'Sin usar', tone: 'warning' }, used: { label: 'Usado', tone: 'success' },
  expired: { label: 'Vencido', tone: 'neutral' }, replaced: { label: 'Reemplazado', tone: 'neutral' },
  failed: { label: 'No se entregó', tone: 'error' },
};
type Message = { tone: Tone; text: string };
const recoveryMessage = (result: RecoveryResult, account: DeveloperAccount): Message => ({
  sent: { tone: 'success', text: `Enviamos el enlace a ${account.recovery_email}. Vence en 30 minutos.` },
  logged: { tone: 'warning', text: 'El correo no está configurado, así que el enlace quedó en el registro del servidor. Vence en 30 minutos.' },
  recent: { tone: 'warning', text: 'Ya se envió un enlace hace menos de un minuto. Ese enlace sigue sirviendo.' },
  failed: { tone: 'error', text: 'No se pudo entregar el enlace. Envía un correo de prueba para conocer la causa.' },
} satisfies Record<RecoveryResult, Message>)[result];
const testMessage = (result: EmailTestResult, email: string): Message => ({
  sent: { tone: 'success', text: `Enviamos una prueba a ${email}. Si no llega en unos minutos, revisa el correo no deseado.` },
  auth: { tone: 'error', text: 'El proveedor de correo no aceptó el usuario o la contraseña configurados.' },
  connection: { tone: 'error', text: 'No se pudo conectar con el proveedor de correo. Revisa el servidor y el puerto configurados.' },
  rejected: { tone: 'error', text: 'El proveedor de correo rechazó el mensaje. Revisa el remitente configurado.' },
} satisfies Record<EmailTestResult, Message>)[result];

const moment = (value: string) => new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

/** Who can sign in as Admin and what is left to check before handing over. Passwords and links never reach this page. */
export function DeveloperAccess({ request }: { request: ApiRequest }) {
  const [data, setData] = useState<DeveloperAccessData | null>(null);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<Message | null>(null);

  const load = useCallback(() => getDeveloperAccess(request)
    .then(value => { setData(value); setFailed(''); })
    .catch((reason: Error) => setFailed(reason.message)), [request]);
  useEffect(() => { void load(); }, [load]);

  async function run(id: string, action: () => Promise<Message>) {
    setBusy(id);
    setMessage(null);
    try { setMessage(await action()); }
    catch (reason) { setMessage({ tone: 'error', text: (reason as Error).message }); }
    finally { setBusy(''); }
    await load();
  }
  function recover(account: DeveloperAccount) {
    if (!window.confirm(`Se enviará un enlace para cambiar la contraseña de ${account.login} a su correo de recuperación (${account.recovery_email}). ¿Continuar?`)) return;
    void run(account.id, async () => recoveryMessage((await sendAccountRecovery(request, account.id)).result, account));
  }

  function chooseTotp(required: boolean) {
    if (!required && !window.confirm('Las cuentas de administrador sin autenticador podrán entrar tocando "Ahora no". ¿Continuar?')) return;
    void run('totp', async () => {
      await setTotpRequired(request, required);
      return { tone: 'success', text: required ? 'El autenticador ahora es obligatorio para entrar al panel.' : 'El autenticador ahora es opcional: se puede posponer con "Ahora no".' };
    });
  }

  const failure = failed && <div role="alert"><Notice tone="error">{failed}</Notice></div>;
  if (!data) return failure || <Panel><p role="status">Cargando los accesos…</p></Panel>;
  const backupLate = data.last_backup_at !== null && Date.now() - Date.parse(data.last_backup_at) > BACKUP_LATE_MS;
  return <>
    {failure}
    {message && <div role={message.tone === 'error' ? 'alert' : 'status'}><Notice tone={message.tone}>{message.text}</Notice></div>}
    <div className="developer-grid">
      <Panel className="developer-span-8"><h2>Cuentas con acceso de administrador</h2>
        <ul className="developer-facts developer-accounts">{data.accounts.map(account => <li key={account.id}>
          <div><strong>{account.login}</strong>
            <small>{account.last_login_at ? `Último ingreso: ${moment(account.last_login_at)}` : 'Aún no ha entrado'} · Recuperación: {account.recovery_email}</small></div>
          <div className="developer-badges">
            {account.is_owner && <Badge tone="success">Dueño</Badge>}
            {account.is_developer && <Badge>Desarrollador</Badge>}
            {!account.is_owner && !account.is_developer && <Badge>Administrador</Badge>}
            {!account.active && <Badge tone="error">Sin acceso</Badge>}
            {account.locked && <Badge tone="warning">Bloqueada por intentos</Badge>}
            {account.can_recover && <Button variant="secondary" disabled={busy !== ''} onClick={() => recover(account)}
              aria-label={`Enviar enlace de recuperación a ${account.login}`}>{busy === account.id ? 'Enviando…' : 'Enviar recuperación'}</Button>}
          </div></li>)}</ul></Panel>
      <Panel className="developer-span-4"><h2>Entrega</h2>
        <ul className="developer-facts">
          <li><span>Versión del servidor</span>{data.version ? <strong className="developer-code">{data.version}</strong> : <Badge>Sin registrar</Badge>}</li>
          <li><span>Último respaldo{data.last_backup_at && <small>{moment(data.last_backup_at)}</small>}</span>
            {data.last_backup_at === null ? <Badge tone="warning">Sin registro</Badge>
              : <Badge tone={backupLate ? 'error' : 'success'}>{backupLate ? 'Atrasado' : 'Al día'}</Badge>}</li>
          <li><span>Correo</span><Badge tone={data.email_delivery === 'smtp' ? 'success' : 'warning'}>
            {data.email_delivery === 'smtp' ? 'Configurado' : 'Sin configurar'}</Badge></li>
        </ul>
        {data.email_delivery === 'smtp'
          ? <Button variant="secondary" disabled={busy !== ''} onClick={() => void run('email', async () => {
            const { result, recovery_email: email } = await sendTestEmail(request);
            return testMessage(result, email);
          })}>{busy === 'email' ? 'Enviando…' : 'Enviar correo de prueba'}</Button>
          : <p className="developer-note">{data.email_delivery === 'operator_log'
            ? 'Mientras no haya proveedor de correo, los enlaces quedan en el registro del servidor.'
            : 'Sin correo no se pueden enviar enlaces de recuperación.'}</p>}</Panel>
      {data.totp_required !== undefined && <Panel className="developer-span-4"><h2>Autenticador al entrar</h2>
        <div className="field"><label htmlFor="developer-totp-rule">Para las cuentas de administrador</label>
          <select id="developer-totp-rule" value={data.totp_required ? 'required' : 'optional'} disabled={busy !== ''}
            onChange={event => chooseTotp(event.target.value === 'required')}>
            <option value="required">Obligatorio</option>
            <option value="optional">Opcional</option>
          </select></div>
        <p className="developer-note">{data.totp_required
          ? 'Quien no lo tenga debe activarlo antes de ver el panel.'
          : 'Se ofrece en cada ingreso, con la opción "Ahora no".'} Quien ya lo activó no nota el cambio.</p></Panel>}
      <Panel className="developer-span-8"><h2>Últimas recuperaciones de contraseña</h2>
        {data.recoveries.length === 0 ? <p className="chart-empty">Nadie ha pedido recuperar su contraseña.</p>
          : <ul className="developer-facts">{data.recoveries.map(item => <li key={item.id}>
            <span>{item.login}<small>{moment(item.created_at)}</small></span>
            <Badge tone={RECOVERY_STATE[item.state].tone}>{RECOVERY_STATE[item.state].label}</Badge></li>)}</ul>}</Panel>
    </div>
  </>;
}
