import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithQuery as render } from '../test/renderWithQuery';
import { MemoryRouter, useNavigate } from 'react-router';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { RootApp } from './RootApp';

const id = '123e4567-e89b-42d3-a456-426614174000';
const response = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' } });
const identity = { id, kind: 'employee', display_name: 'Ana Perez', is_owner: false, can_manage_employees: false,
  branch_profiles: [{ profile_id: id, branch_id: id, branch_name: 'Centro' }] };
const adminId = '223e4567-e89b-42d3-a456-426614174000';

async function enterAsAdmin() {
  fireEvent.click(await screen.findByRole('button', { name: 'Admin Evo · Admin' }));
  fireEvent.change(screen.getByLabelText('Usuario Admin'), { target: { value: 'admin@example.test' } });
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'synthetic-only' } });
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión Admin' }));
}

function BrowserBack() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Browser back</button>;
}

describe('RootApp product access boundary', () => {
  beforeEach(() => {
    vi.unstubAllGlobals(); vi.unstubAllEnvs(); sessionStorage.clear();
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test');
    window.history.replaceState({}, '', '/');
  });

  it('uses the existing selector for the normal route and never mounts the demo provider', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/refresh') return response(401);
      if (path === '/api/v1/auth/profile-access/context') return response(200, { identities: [identity] });
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Elige tu perfil' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Ana Perez/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mikel/ })).not.toBeInTheDocument();
  });

  it('redirects direct operational URLs to the same entry instead of inferring a role from the URL', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/refresh') return response(401);
      if (path === '/api/v1/auth/profile-access/context') return response(401);
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<MemoryRouter initialEntries={['/owner/overview']}><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Elige tu perfil' })).toBeInTheDocument();
    expect(screen.queryByText('Legacy app')).not.toBeInTheDocument();
  });

  it('shows P1 management navigation only from the server-returned Admin capabilities', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/refresh') return response(200, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/sessions') return response(201, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/profile-access/context') return response(401);
      if (path === '/api/v1/admin/totp/status') return response(200, { enabled: true, enabled_at: null, backup_codes_remaining: 8, required: true });
      if (path === '/api/v1/admin/profile-access/choices') return response(200, { current_identity_id: adminId, identities: [
        { id: adminId, kind: 'admin', display_name: 'Admin Evo', is_owner: false, can_manage_employees: true, branch_profiles: [] }, identity,
      ] });
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    await enterAsAdmin();
    expect(await screen.findByRole('heading', { name: 'Resumen del negocio' })).toBeInTheDocument();
    expect(screen.getByTestId('application-shell')).toHaveClass('app-shell');
    expect(screen.getAllByLabelText('Navegación principal')[0].querySelector('.sidebar-icon')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Usar tema/ })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Personal' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Alertas' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Permisos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sistema de componentes' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Turno/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Turno · No disponible' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/PIN de seis dígitos para Admin/)).not.toBeInTheDocument();
  });

  it('hands the password typed at sign-in to the authenticator setup and keeps the panel closed', async () => {
    let setupBody: unknown;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/refresh') return response(200, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/sessions') return response(201, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/profile-access/context') return response(401);
      if (path === '/api/v1/admin/totp/status') return response(200, { enabled: false, enabled_at: null, backup_codes_remaining: 0, required: true });
      if (path === '/api/v1/admin/totp/setup') { setupBody = JSON.parse(String(init?.body)); return response(403); }
      if (path === '/api/v1/admin/profile-access/choices') return response(200, { current_identity_id: adminId, identities: [
        { id: adminId, kind: 'admin', display_name: 'Admin Evo', is_owner: true, can_manage_employees: true, branch_profiles: [] }] });
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    await enterAsAdmin();
    expect(await screen.findByRole('heading', { name: 'Protege tu cuenta' })).toBeInTheDocument();
    await waitFor(() => expect(setupBody).toEqual({ password: 'synthetic-only' }));
    expect(screen.queryByTestId('application-shell')).not.toBeInTheDocument();
  });

  it('preserves authenticated Admin choice cards when changing profiles without logout', async () => {
    const adminChoice = { id: adminId, kind: 'admin', display_name: 'Admin Evo', is_owner: false, can_manage_employees: true, branch_profiles: [] };
    const paths: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path === '/api/v1/auth/refresh') return response(200, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/logout') return response(204);
      if (path === '/api/v1/auth/sessions') return response(201, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/profile-access/context') return response(401);
      if (path === '/api/v1/admin/totp/status') return response(200, { enabled: true, enabled_at: null, backup_codes_remaining: 8, required: true });
      if (path === '/api/v1/admin/profile-access/choices') return response(200, { current_identity_id: adminId, identities: [adminChoice, identity] });
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    await screen.findByRole('button', { name: 'Admin Evo · Admin' });
    expect(screen.getByRole('button', { name: 'Ana Perez · Personal' })).toBeInTheDocument();
    await enterAsAdmin();
    expect(await screen.findByRole('heading', { name: 'Resumen del negocio' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar perfil' }));
    expect(await screen.findByRole('button', { name: 'Ana Perez · Personal' })).toBeInTheDocument();
    expect(paths.some(path => path.endsWith('/logout'))).toBe(false);
    // Going back to the Admin area still needs the password.
    fireEvent.click(screen.getByRole('button', { name: 'Admin Evo · Admin' }));
    expect(screen.getByLabelText('Contraseña')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Resumen del negocio' })).not.toBeInTheDocument();
  });

  it('signs the Admin out when changing profiles on a reception computer and lists its people', async () => {
    const adminChoice = { id: adminId, kind: 'admin', display_name: 'Admin Evo', is_owner: false, can_manage_employees: true, branch_profiles: [] };
    const paths: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path === '/api/v1/auth/refresh') return response(401);
      if (path === '/api/v1/auth/logout') return response(204);
      if (path === '/api/v1/auth/sessions') return response(201, { access_token: 'x'.repeat(43), token_type: 'bearer', expires_at: new Date(Date.now() + 3600000).toISOString() });
      if (path === '/api/v1/auth/profile-access/context') return response(200, { identities: [identity], device: { kind: 'station', branch_id: id, branch_name: 'Centro' } });
      if (path === '/api/v1/admin/totp/status') return response(200, { enabled: true, enabled_at: null, backup_codes_remaining: 8, required: true });
      if (path === '/api/v1/admin/profile-access/choices') return response(200, { current_identity_id: adminId, identities: [adminChoice, identity] });
      throw new Error(`Unexpected request: ${path}`);
    }));
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Entrar como Admin' }));
    fireEvent.change(screen.getByLabelText('Usuario Admin'), { target: { value: 'admin@example.test' } });
    fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: 'synthetic-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión Admin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar perfil' }));
    expect(await screen.findByRole('button', { name: 'Ana Perez · Personal' })).toBeInTheDocument();
    expect(paths.some(path => path.endsWith('/logout'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Admin Evo · Admin' })).not.toBeInTheDocument();
  });
  it('enters a paired employee only after PIN and provides full application operational access', async () => {
    localStorage.clear(); sessionStorage.clear();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/refresh') return response(401);
      if (path === '/api/v1/auth/profile-access/context') return response(200, { identities: [identity] });
      if (path === '/api/v1/auth/profile-access/sessions') return response(201, { access_token: 's'.repeat(43), token_type: 'bearer',
        expires_at: new Date(Date.now() + 1800000).toISOString(), identity: { id }, profile: { id, branch_id: id }, purpose: 'reception' });
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter><RootApp /></MemoryRouter>);
    const employee = await screen.findByRole('button', { name: /Ana Perez/ });
    await waitFor(() => expect(screen.queryByText('Verificando acceso…')).not.toBeInTheDocument());
    fireEvent.click(employee);
    fireEvent.change(await screen.findByLabelText('Ingresa el PIN de seis dígitos para Ana Perez'), { target: { value: '123456' } });
    expect(await screen.findByTestId('application-shell')).toBeInTheDocument();
    expect(screen.getByText('Ana Perez')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Productos disponibles' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Socios/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Socios · No disponible' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Permisos' })).not.toBeInTheDocument();
    expect(Array.from({ length: localStorage.length }, (_, index) => localStorage.getItem(localStorage.key(index)!)).join(' ')).not.toContain('s'.repeat(43));
    expect(Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.getItem(sessionStorage.key(index)!)).join(' ')).not.toContain('s'.repeat(43));
    expect(document.body).not.toHaveTextContent('s'.repeat(43));
    expect(fetchImpl.mock.calls.some(call => String(call[0]).endsWith('/admin/profile-access/sessions'))).toBe(false);
  });

  it('keeps reception locked through browser Back until the PIN is accepted', async () => {
    let pinAccepted = true;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/v1/auth/profile-access/context') return response(200, { identities: [identity], device: { kind: 'station', branch_id: id, branch_name: 'Centro' } });
      if (path === '/api/v1/auth/profile-access/sessions' && pinAccepted) return response(201, { access_token: 's'.repeat(43), token_type: 'bearer',
        expires_at: new Date(Date.now() + 1800000).toISOString(), identity: { id }, profile: { id, branch_id: id }, purpose: 'reception' });
      if (path === '/api/v1/auth/profile-access/sessions/logout') return response(204);
      return response(401);
    }));
    render(<MemoryRouter initialEntries={['/profiles']}><RootApp /><BrowserBack /></MemoryRouter>);
    const pinLabel = 'Ingresa el PIN de seis dígitos para Ana Perez';
    const typePin = async () => fireEvent.change(await screen.findByLabelText(pinLabel), { target: { value: '123456' } });
    const employee = await screen.findByRole('button', { name: /Ana Perez/ });
    await waitFor(() => expect(screen.queryByText('Verificando acceso…')).not.toBeInTheDocument());
    fireEvent.click(employee);
    await typePin();
    for (let round = 0; round < 2; round += 1) {
      fireEvent.click(await screen.findByRole('button', { name: 'Bloquear' }));
      expect(await screen.findByText(/Pantalla bloqueada/)).toBeInTheDocument();
      fireEvent.click(screen.getByText('Browser back'));
      expect(await screen.findByText(/Pantalla bloqueada/)).toBeInTheDocument();
      pinAccepted = false;
      await typePin();
      expect(await screen.findByText(/El PIN no pudo verificarse/)).toBeInTheDocument();
      expect(screen.getByText(/Pantalla bloqueada/)).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText(pinLabel)).toHaveValue(''));
      pinAccepted = true;
      await typePin();
      await waitFor(() => expect(screen.queryByText(/Pantalla bloqueada/)).not.toBeInTheDocument());
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar de perfil' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ana Perez · Personal' }));
    await typePin();
    expect(await screen.findByRole('button', { name: 'Bloquear' })).toBeInTheDocument();
    expect(screen.queryByText(/Pantalla bloqueada/)).not.toBeInTheDocument();
  });

  it('preserves paired proof when an employee profile exits and requires a PIN on re-entry', async () => {
    let paired = false;
    const calls: Array<{ path: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, init });
      if (url.pathname === '/api/v1/auth/refresh') return response(401);
      if (url.pathname === '/api/v1/auth/profile-access/pair') {
        paired = true;
        return response(200, { status: 'paired' });
      }
      if (url.pathname === '/api/v1/auth/profile-access/context') return response(200, { identities: paired ? [identity] : [] });
      if (url.pathname === '/api/v1/auth/profile-access/sessions') return response(201, { access_token: 's'.repeat(43), token_type: 'bearer',
        expires_at: new Date(Date.now() + 1800000).toISOString(), identity: { id }, profile: { id, branch_id: id }, purpose: 'reception' });
      if (url.pathname === '/api/v1/auth/profile-access/sessions/logout') {
        return response(204);
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter><RootApp /></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Vincular dispositivo con código' }));
    fireEvent.change(screen.getByLabelText('Código de vinculación de seis dígitos'), { target: { value: '123456' } });
    expect(await screen.findByRole('button', { name: /Ana Perez/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mikel|Luis|Admin Evo/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Verificando acceso…')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Ana Perez/ }));
    fireEvent.change(await screen.findByLabelText('Ingresa el PIN de seis dígitos para Ana Perez'), { target: { value: '123456' } });
    expect(await screen.findByTestId('application-shell')).toBeInTheDocument();
    expect(screen.getByText('Ana Perez')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Productos disponibles' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cambiar perfil' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Elige tu perfil' })).toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Ana Perez · Personal' })).toBeInTheDocument();
    const logout = calls.find(call => call.path === '/api/v1/auth/profile-access/sessions/logout');
    expect(logout?.init).toEqual(expect.objectContaining({ method: 'POST', body: '{}', headers: expect.objectContaining({ Authorization: `Bearer ${'s'.repeat(43)}` }) }));
    expect(calls.some(call => call.path === '/api/v1/auth/profile-access/logout')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ana Perez · Personal' }));
    expect(await screen.findByLabelText('Ingresa el PIN de seis dígitos para Ana Perez')).toBeInTheDocument();
    const contextCalls = calls.filter(call => call.path === '/api/v1/auth/profile-access/context');
    expect(contextCalls.length).toBeGreaterThanOrEqual(2);
    expect(contextCalls.every(call => call.init?.credentials === 'include')).toBe(true);
    expect(calls.find(call => call.path === '/api/v1/auth/profile-access/pair')?.init).toEqual(expect.objectContaining({ method: 'POST', credentials: 'include', body: JSON.stringify({ pairing_code: '123456' }) }));
    expect(calls.find(call => call.path === '/api/v1/auth/profile-access/sessions')?.init).toEqual(expect.objectContaining({ method: 'POST', credentials: 'include', body: JSON.stringify({ profile_id: id, branch_id: id, pin: '123456' }) }));
  });


  it('preserves explicit Admin email-link handling without exposing the URL token', async () => {
    const token = 'a'.repeat(43);
    window.history.replaceState({}, '', `/admin?approval_token=${token}`);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(204)));
    render(<MemoryRouter initialEntries={[`/admin?approval_token=${token}`]}><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Autorizar equipo' })).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(document.body).not.toHaveTextContent(token);
  });

  it('opens password recovery directly from its link, without asking for a session', async () => {
    const fetchImpl = vi.fn(); vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter initialEntries={['/admin/recovery']}><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Recuperar contraseña' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar correo' })).toBeDisabled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects a malformed Admin email link without calling the server', async () => {
    const fetchImpl = vi.fn(); vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter initialEntries={['/admin?token=short']}><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Enlace no válido' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Pide uno nuevo');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps the public first-PIN-change flow outside the product shell', async () => {
    const fetchImpl = vi.fn(); vi.stubGlobal('fetch', fetchImpl);
    render(<MemoryRouter initialEntries={['/staff/first-pin-change']}><RootApp /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Cambia tu PIN' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Este enlace no sirve');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
