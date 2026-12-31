import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeveloperAccessData } from '../../api/developerApi';
import { Developer } from './Developer';
import { DeveloperAccess } from './DeveloperAccess';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ACCESS: DeveloperAccessData = {
  accounts: [
    { id: 'owner', login: 'duena@example.invalid', is_owner: true, is_developer: false, active: true, locked: false,
      last_login_at: null, recovery_email: 'd***@example.invalid', can_recover: true },
    { id: 'dev', login: 'dev@example.invalid', is_owner: false, is_developer: true, active: false, locked: false,
      last_login_at: ago(60), recovery_email: 'x***@example.invalid', can_recover: false },
  ],
  recoveries: [{ id: 't1', login: 'duena@example.invalid', created_at: ago(5), state: 'waiting' }],
  email_delivery: 'smtp', version: 'abc1234', last_backup_at: ago(30), totp_required: true,
};

function server(overrides: Partial<DeveloperAccessData> = {}, answer: () => Response = () => json({ result: 'sent' })) {
  return vi.fn(async (_path: string, init?: RequestInit) => init?.method === 'POST' ? answer() : json({ ...ACCESS, ...overrides }));
}
const posts = (request: ReturnType<typeof server>) => request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([path]) => path);

describe('Developer access and delivery', () => {
  beforeEach(() => { vi.spyOn(window, 'confirm').mockReturnValue(true); });
  afterEach(() => vi.restoreAllMocks());

  it('opens from its own tab, even when the system status is unavailable', async () => {
    const request = vi.fn(async (path: string) => path.endsWith('/access') ? json(ACCESS) : json({}, 500));
    render(<Developer request={request} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Accesos y entrega' }));
    expect(await screen.findByText('duena@example.invalid', { selector: 'strong' })).toBeInTheDocument();
  });

  it('shows accounts, requests, version and backup', async () => {
    render(<DeveloperAccess request={server()} />);
    const owner = (await screen.findByText('duena@example.invalid', { selector: 'strong' })).closest('li')!;
    expect(owner).toHaveTextContent('Dueño');
    expect(owner).toHaveTextContent('Aún no ha entrado');
    const developer = screen.getByText('dev@example.invalid').closest('li')!;
    expect(developer).toHaveTextContent('Desarrollador');
    expect(developer).toHaveTextContent('Sin acceso');
    expect(within(developer).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('abc1234')).toBeInTheDocument();
    expect(screen.getByText('Al día')).toBeInTheDocument();
    expect(screen.getByText('Sin usar')).toBeInTheDocument();
  });

  it.each([
    [{ last_backup_at: null }, 'Sin registro'],
    [{ last_backup_at: ago(60 * 5) }, 'Atrasado'],
    [{ version: null }, 'Sin registrar'],
  ])('points out what is missing for delivery %#', async (overrides, text) => {
    render(<DeveloperAccess request={server(overrides)} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it.each([
    ['sent', /Enviamos el enlace a d\*\*\*@example.invalid/],
    ['logged', /registro del servidor/],
    ['recent', /hace menos de un minuto/],
    ['failed', /No se pudo entregar/],
  ])('asks first and then explains what happened with the recovery link: %s', async (result, message) => {
    const request = server({}, () => json({ result }));
    render(<DeveloperAccess request={request} />);
    const button = await screen.findByRole('button', { name: 'Enviar enlace de recuperación a duena@example.invalid' });
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(button);
    expect(posts(request)).toEqual([]);
    fireEvent.click(button);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(posts(request)).toEqual(['/api/v1/developer/access/owner/recovery']);
  });

  it.each([
    ['sent', /Enviamos una prueba a x\*\*\*@example.invalid/],
    ['auth', /usuario o la contraseña/],
    ['connection', /No se pudo conectar/],
    ['rejected', /rechazó el mensaje/],
  ])('tests the email and names the cause: %s', async (result, message) => {
    const request = server({}, () => json({ result, recovery_email: 'x***@example.invalid' }));
    render(<DeveloperAccess request={request} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar correo de prueba' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('explains how recovery works without an email provider', async () => {
    render(<DeveloperAccess request={server({ email_delivery: 'operator_log' })} />);
    expect(await screen.findByText(/los enlaces quedan en el registro del servidor/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar correo de prueba' })).not.toBeInTheDocument();
  });

  it('reports a rejected request and lets the person try again', async () => {
    const request = server({}, () => json({}, 429));
    render(<DeveloperAccess request={request} />);
    const button = await screen.findByRole('button', { name: 'Enviar correo de prueba' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Demasiados intentos');
    await waitFor(() => expect(button).toBeEnabled());
  });

  it('changes whether the authenticator is mandatory, asking first when it is relaxed', async () => {
    let required = true;
    const request = vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method !== 'PATCH') return json({ ...ACCESS, totp_required: required });
      required = JSON.parse(String(init.body)).totp_required;
      return new Response(null, { status: 204 });
    });
    render(<DeveloperAccess request={request} />);
    const rule = await screen.findByLabelText('Para las cuentas de administrador');
    expect(rule).toHaveValue('required');
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.change(rule, { target: { value: 'optional' } });
    expect(required).toBe(true);
    expect(rule).toHaveValue('required');
    fireEvent.change(rule, { target: { value: 'optional' } });
    expect(await screen.findByText(/ahora es opcional/)).toBeInTheDocument();
    await waitFor(() => expect(rule).toHaveValue('optional'));
    fireEvent.change(rule, { target: { value: 'required' } });
    expect(await screen.findByText(/ahora es obligatorio/)).toBeInTheDocument();
    expect(required).toBe(true);
    expect(window.confirm).toHaveBeenCalledTimes(2);
  });

  it('says when the information could not be loaded', async () => {
    render(<DeveloperAccess request={vi.fn(async () => json({}, 403))} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No tienes permiso');
  });
});
