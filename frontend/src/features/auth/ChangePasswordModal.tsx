import { useState, type FormEvent } from 'react';
import type { ApiRequest } from '../../api/http';
import { Button, FormField, Modal, Notice, focusFirstInvalid, useFieldErrors } from '../../shared/ui';
import { PASSWORD_RULE, passwordProblem } from './adminPassword';

export function ChangePasswordModal({ request, onClose }: { request: ApiRequest; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState('');
  const { errors, setErrors, clear } = useFieldErrors();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = {
      'password-current': current ? '' : 'Escribe tu contraseña actual.',
      'password-new': passwordProblem(next),
      'password-confirmation': next === confirmation ? '' : 'Las contraseñas no coinciden.',
    };
    setErrors(found);
    setFailure('');
    const invalid = Object.entries(found).filter(([, message]) => message).map(([id]) => id);
    if (invalid.length > 0) { focusFirstInvalid(invalid); return; }
    setSaving(true);
    try {
      const response = await request('/api/v1/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      if (response.ok) { setDone(true); return; }
      setFailure(response.status === 403
        ? 'La contraseña actual no es correcta. Si fallaste varias veces, espera unos minutos.'
        : response.status === 429 ? 'Demasiados intentos. Espera unos minutos.'
          : 'No se pudo cambiar la contraseña. Intenta más tarde.');
    } catch {
      setFailure('No se pudo confirmar el cambio. Revisa tu conexión e intenta de nuevo.');
    } finally { setSaving(false); }
  }

  const field = (id: string, label: string, autoComplete: string, value: string, change: (value: string) => void, hint?: string) =>
    <FormField id={id} label={label} error={errors[id]}>
      <input type="password" name={id} autoComplete={autoComplete} aria-describedby={hint} value={value} disabled={saving}
        onChange={event => { change(event.target.value); clear(id); }} />
    </FormField>;

  return <Modal isOpen onClose={onClose} title="Cambiar contraseña" isSubmitting={saving}
    actions={done ? <Button onClick={onClose}>Listo</Button>
      : <><Button variant="secondary" disabled={saving} onClick={onClose}>Cancelar</Button>
        <Button type="submit" form="change-password-form" loading={saving}>Guardar contraseña</Button></>}>
    {done
      ? <div role="status"><Notice tone="success">Contraseña actualizada. Cerramos tu sesión en los demás equipos; aquí sigues dentro.</Notice></div>
      : <form id="change-password-form" onSubmit={submit} noValidate>
        {field('password-current', 'Contraseña actual', 'current-password', current, setCurrent)}
        {field('password-new', 'Contraseña nueva', 'new-password', next, setNext, 'password-rule')}
        <p id="password-rule" className="muted">{PASSWORD_RULE}</p>
        {field('password-confirmation', 'Repite la contraseña nueva', 'new-password', confirmation, setConfirmation)}
        {failure && <div role="alert"><Notice tone="error">{failure}</Notice></div>}
      </form>}
  </Modal>;
}
