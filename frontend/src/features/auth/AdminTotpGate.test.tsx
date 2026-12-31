import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminEntry } from './adminEntry';
import { AdminTotpGate } from './AdminTotpGate';

const { access, admin } = vi.hoisted(() => ({
  access: { principal: { kind: 'admin' }, device: null as null | { kind: string }, exit: vi.fn(async () => {}), leaveProfile: vi.fn(async () => {}) },
  admin: { request: vi.fn(), takeSignInPassword: vi.fn(() => '') },
}));
vi.mock('./ProductAccessProvider', () => ({ useProductAccess: () => access }));
vi.mock('./AdminSessionProvider', () => ({ useAdminSession: () => admin }));
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKQR') } }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const posted = (path: string) => admin.request.mock.calls.filter(([called]) => called === `/api/v1/admin/totp/${path}`);

function server(status: object, setup: () => Response = () => json({ secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/x', issuer: 'EvoGym', account_name: 'a' })) {
  admin.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return json({ enabled_at: null, backup_codes_remaining: 0, ...status });
    if (path.endsWith('/setup')) return setup();
    return json({ enabled: true, enabled_at: '2026-12-30T00:00:00Z', backup_codes: ['AAAA-BBBB'], backup_codes_remaining: 1 });
  });
}
const enter = () => render(<StrictMode><AdminTotpGate><p>Panel</p></AdminTotpGate></StrictMode>);

describe('Authenticator setup on entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    access.device = null;
    admin.takeSignInPassword.mockReturnValue('');
  });

  it('shows the QR right after signing in and opens the panel only once the backup codes are saved', async () => {
    let password = 'typed-at-sign-in';
    admin.takeSignInPassword.mockImplementation(() => { const taken = password; password = ''; return taken; });
    server({ enabled: false, required: true });
    enter();
    expect(await screen.findByAltText('Código QR para Google Authenticator')).toBeInTheDocument();
    expect(posted('setup')).toHaveLength(1); // a second one would replace the secret behind the QR on screen
    expect(posted('setup')[0]![1].body).toBe(JSON.stringify({ password: 'typed-at-sign-in' }));
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ahora no' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('2. Código de 6 dígitos para confirmar'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y activar' }));
    expect(await screen.findByText('AAAA-BBBB')).toBeInTheDocument();
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ya guardé mis códigos' }));
    expect(await screen.findByText('Panel')).toBeInTheDocument();
  });

  it('asks for the password when the page was reloaded or the typed one no longer works', async () => {
    server({ enabled: false, required: true });
    const view = enter();
    expect(await screen.findByLabelText('Contraseña actual')).toBeInTheDocument();
    expect(posted('setup')).toHaveLength(0);
    view.unmount();

    admin.takeSignInPassword.mockReturnValue('old');
    server({ enabled: false, required: true }, () => json({}, 403));
    enter();
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo iniciar la configuración');
    expect(screen.getByLabelText('Contraseña actual')).toBeInTheDocument();
  });

  it('can be postponed when it is optional, until the next sign-in', async () => {
    server({ enabled: false, required: false });
    const view = enter();
    fireEvent.click(await screen.findByRole('button', { name: 'Ahora no' }));
    expect(await screen.findByText('Panel')).toBeInTheDocument();
    view.unmount();
    const reloaded = enter();
    expect(await screen.findByText('Panel')).toBeInTheDocument();
    reloaded.unmount();
    adminEntry.mark(); // the password was typed again
    enter();
    expect(await screen.findByRole('button', { name: 'Ahora no' })).toBeInTheDocument();
  });

  it('does not honour an earlier "Ahora no" once it becomes mandatory', async () => {
    adminEntry.postponeTotp();
    server({ enabled: false, required: true });
    enter();
    expect(await screen.findByRole('heading', { name: 'Protege tu cuenta' })).toBeInTheDocument();
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
  });

  it.each([
    ['already active', { enabled: true, required: true }],
    ['a server without this rule yet', { enabled: false }],
  ])('goes straight to the panel and forgets the password: %s', async (_name, status) => {
    server(status);
    enter();
    expect(await screen.findByText('Panel')).toBeInTheDocument();
    expect(admin.takeSignInPassword).toHaveBeenCalled();
  });

  it('keeps the panel closed and offers a retry when the check fails', async () => {
    admin.request.mockResolvedValue(json({}, 500));
    enter();
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos revisar la protección de tu cuenta');
    expect(screen.queryByText('Panel')).not.toBeInTheDocument();
    server({ enabled: true, required: true });
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Panel')).toBeInTheDocument();
  });

  it('lets the person leave, closing the Admin session only on an authorized device', async () => {
    server({ enabled: false, required: true });
    const view = enter();
    fireEvent.click(await screen.findByRole('button', { name: 'Volver a los perfiles' }));
    await waitFor(() => expect(access.leaveProfile).toHaveBeenCalledOnce());
    expect(access.exit).not.toHaveBeenCalled();
    view.unmount();
    access.device = { kind: 'station' };
    enter();
    fireEvent.click(await screen.findByRole('button', { name: 'Volver a los perfiles' }));
    await waitFor(() => expect(access.exit).toHaveBeenCalledOnce());
  });
});
