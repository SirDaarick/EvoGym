import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductRoutes } from './ProductRoutes';
import { withQuery } from '../test/renderWithQuery';

const { access, admin } = vi.hoisted(() => ({
  access: {
    principal: null as any,
    loading: false,
    error: '',
    request: vi.fn(async (_path: string, _init?: RequestInit) => new Response('{}')),
    leaveProfile: vi.fn(async () => {}),
    unlinkPairedDevice: vi.fn(async () => {}),
  },
  admin: { status: 'authenticated', request: vi.fn(async (_path: string, _init?: RequestInit) => new Response('{}')) },
}));

vi.mock('../features/auth/ProductAccessProvider', () => ({ useProductAccess: () => access }));
vi.mock('../features/auth/AdminSessionProvider', () => ({ useAdminSession: () => admin }));
vi.mock('../features/auth/AdminTotpGate', () => ({ AdminTotpGate: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../features/attendance/AttendanceCalendar', () => ({ AttendanceCalendar: () => <div>Attendance calendar</div> }));
vi.mock('../features/owner/OwnerMemberAnalytics', () => ({ OwnerMemberAnalytics: () => null }));

const member = {
  id: '123e4567-e89b-42d3-a456-426614174000', member_number: 'M-100', full_name: 'Ada Lovelace',
  preferred_name: null, phone: '5550100', status: 'active', joined_on: '2025-01-01',
  credit_balance_minor: 0, emergency_contact_name: null, emergency_contact_phone: null, photo_url: null,
};

describe('API product routes', () => {
  beforeEach(() => {
    access.principal = { kind: 'admin', identity: { id: 'admin-1', display_name: 'Owner', is_owner: true, can_manage_employees: true } };
    access.request.mockReset();
    admin.request.mockReset();
    admin.request.mockImplementation(async path => {
      if (path.startsWith('/api/v1/members?')) return new Response(JSON.stringify({ items: [member], total: 1, page: 1, limit: 100, pages: 1 }));
      if (path.startsWith(`/api/v1/members/${member.id}/purchases?`)) return Response.json({ items: [], total: 0, page: 1, page_size: 20 });
      if (path.startsWith(`/api/v1/members/${member.id}/check-ins?`)) return Response.json([]);
      if (path.endsWith('/reload?visit_limit=12')) return new Response(JSON.stringify({
        profile: { id: member.id, organization_id: 'org-1', home_branch_id: 'branch-1', member_number: member.member_number,
          full_name: member.full_name, preferred_name: null, phone: member.phone, email: null, birth_date: null,
          joined_on: member.joined_on, status: 'active', photo_url: null, emergency_contact_name: null, emergency_contact_phone: null },
        active_periods: [
          { id: 'period-1', order_item_id: 'order-item-1', plan_version_id: 'plan-1', plan_name: 'Plan actual', starts_on: '2026-01-01', ends_on: '2026-12-31', branch_id: null, is_current: true, access_status: 'eligible' },
          { id: 'period-2', order_item_id: 'order-item-2', plan_version_id: 'plan-2', plan_name: 'Plan adicional', starts_on: '2026-03-01', ends_on: '2026-04-30', branch_id: 'branch-1', is_current: false, access_status: 'branch_restricted' },
        ], class_samples: [], financial: { has_pending_balance: true, credit_balance_minor: 0,
          total_pending_balance_minor: 12500, currency: 'MXN', debts: [{ debt_id: 'debt-1', order_id: 'order-1', branch_id: 'branch-1',
            currency: 'MXN', initial_outstanding_minor: 15000, remaining_balance_minor: 12500, created_at: '2026-01-02T12:00:00Z' }] },
        recent_visits: [{ id: 'visit-log-1', visit_id: 'visit-1', branch_id: 'branch-1', period_id: 'period-1', sample_entitlement_id: null,
          occurred_at: '2026-01-02T12:00:00Z', access_reason: 'eligible', access_warnings: [] }], server_time: '2026-01-02T12:00:00Z',
      }));
      if (path.endsWith(`/members/${member.id}`)) return new Response(JSON.stringify({ ...member, email: null, birth_date: null, notes: null, pending_balance_minor: 12500, has_pending_balance: true }));
      return new Response(JSON.stringify({}));
    });
    access.request.mockImplementation(async path => {
      if (path.startsWith('/api/v1/staff-roster?')) return new Response(JSON.stringify({ items: [{ id: 'profile-1', full_name: 'API Employee', position: 'Entrenador', is_active: true }], total: 1 }));
      if (path.startsWith('/api/v1/staff-attendance?')) return new Response(JSON.stringify({ items: [] }));
      return new Response('{}');
    });
  });

  it('offers the password change to the Admin and not to employees', async () => {
    const view = render(<MemoryRouter initialEntries={['/owner/overview']}><ProductRoutes /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar contraseña' }));
    expect(await screen.findByLabelText('Contraseña actual')).toBeInTheDocument();
    view.unmount();
    access.principal = { kind: 'employee', branch: { branch_id: 'branch-1' }, session: { purpose: 'reception', accessToken: 'session-token' }, identity: { id: 'staff-1', display_name: 'Ana' } };
    render(<MemoryRouter initialEntries={['/reception/none']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Cambiar perfil' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cambiar contraseña' })).not.toBeInTheDocument();
  });

  it('mounts the live owner overview with the authenticated request', async () => {
    admin.request.mockResolvedValue(new Response('{}', { status: 503 }));
    render(<MemoryRouter initialEntries={['/owner/overview']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
    expect(admin.request).toHaveBeenCalledWith('/api/v1/owner/overview');
    expect(screen.queryByText('Función no disponible')).not.toBeInTheDocument();
  });

  it('renders member DTOs through the authenticated product route without mounting demo state', async () => {
    admin.request.mockImplementation(async path => {
      if (path.startsWith('/api/v1/members?')) {
        const search = new URLSearchParams(path.split('?')[1]).get('search') ?? '';
        const items = search === 'not-a-member' ? [] : [member];
        return new Response(JSON.stringify({ items, total: items.length, page: 1, limit: 50, pages: items.length ? 1 : 0 }));
      }
      return new Response(JSON.stringify({}));
    });
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(admin.request).toHaveBeenCalledWith(
      '/api/v1/members?page=1&limit=50&sort_by=full_name&sort_dir=asc',
      expect.objectContaining({ headers: { Accept: 'application/json' }, signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByText('M-100')).toBeInTheDocument();
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Buscar socio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ordenar por Socio' })).toBeInTheDocument();
    const search = screen.getByRole('textbox', { name: 'Buscar socio' });
    await userEvent.type(search, 'M-100');
    await waitFor(() => expect(admin.request).toHaveBeenCalledWith(
      expect.stringContaining('search=M-100'),
      expect.any(Object),
    ));
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, 'not-a-member');
    expect(await screen.findByText('Sin coincidencias')).toBeInTheDocument();
  });

  it('loads shift registers and current/history through the mounted authenticated API route', async () => {
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: false };
    admin.request.mockImplementation(async path => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: [], total: 0, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?')) return new Response('{}', { status: 404 });
      return new Response('{}');
    });

    render(<MemoryRouter initialEntries={['/owner/shifts']}><ProductRoutes /></MemoryRouter>);

    expect(await screen.findByText('No hay turnos registrados para esta caja.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Caja cerrada · Abrir turno' })).toBeEnabled();
    expect(admin.request).toHaveBeenCalledWith('/api/v1/registers', undefined);
    await waitFor(() => expect(admin.request).toHaveBeenCalledWith('/api/v1/shifts?register_id=register-1&offset=0&limit=100', undefined));
    await waitFor(() => expect(admin.request).toHaveBeenCalledWith('/api/v1/shifts/current?register_id=register-1', undefined));
  });

  it('renders opening inventory baselines from the shift snapshot without implying current stock', async () => {
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: true };
    const shift = {
      id: 'shift-1', cash_register_id: register.id, opened_by: 'admin-1', opened_at: '2026-10-26T14:00:00Z', closed_at: null,
      status: 'open', opening_cash_minor: 50000, denomination_counts: [], closing_denomination_counts: [],
      inventory_review: { snapshot_id: 'snapshot-1', observations: [
        { product_id: 'product-1', code: 'T-1', name: 'Toalla', unit: 'piezas', physical_quantity: 4, reason: 'Diferencia verificada', expected_quantity: 5, initialized: true },
        { product_id: 'product-2', code: 'W-1', name: 'Agua', unit: 'botellas', physical_quantity: 2, reason: null, expected_quantity: null, initialized: false },
      ] },
      expected_cash_at_close_minor: null, current_expected_cash_minor: 50000, counted_cash_minor: null, difference_minor: null, closing_notes: null,
    };
    admin.request.mockImplementation(async path => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: [shift], total: 1, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?')) return new Response(JSON.stringify(shift));
      if (path.endsWith('/summary')) return new Response(JSON.stringify({
        shift_id: shift.id, confirmed_minor: 0, confirmed_cash_minor: 0, pending_transfer_minor: 0,
        payment_methods: [], activities: [], payments: [], expected_cash_minor: 51000,
        expense_minor: 2500, expense_count: 2, extra_minor: 3500,
      }));
      if (path.startsWith('/api/v1/inventory/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      return new Response('{}');
    });

    render(<MemoryRouter initialEntries={['/owner/shifts']}><ProductRoutes /></MemoryRouter>);

    expect(await screen.findByText(/4 piezas · esperado al abrir: 5 piezas · Motivo: Diferencia verificada/)).toBeInTheDocument();
    expect(screen.getByText(/2 botellas · esperado al abrir: Sin registrar/)).toBeInTheDocument();
    expect(screen.queryByText(/stock actual/i)).not.toBeInTheDocument();
    expect(await screen.findByText('$25.00 MXN')).toBeInTheDocument();
    expect(screen.getByText('2 movimientos')).toBeInTheDocument();
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar turno' }));
    await userEvent.selectOptions(screen.getByLabelText('Forma de conteo'), 'manual');
    await userEvent.type(screen.getByLabelText('Efectivo contado (MXN)'), '510');
    await userEvent.click(screen.getByRole('button', { name: 'Revisar cierre' }));
    const dialog = screen.getByRole('dialog', { name: 'Cerrar turno · Matutino' });
    expect(within(dialog).getByText('$35.00 MXN')).toBeInTheDocument();
    expect(within(dialog).getByText('−$25.00 MXN')).toBeInTheDocument();
  });

  it('opens from the authenticated route with an explicit zero manual total and the captured snapshot', async () => {
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: false };
    let opened = false;
    const shift = {
      id: 'shift-1', cash_register_id: register.id, opened_by: 'admin-1', opened_at: '2026-10-26T14:00:00Z', closed_at: null,
      status: 'open', opening_cash_minor: 0, denomination_counts: [], closing_denomination_counts: [], inventory_review: null,
      expected_cash_at_close_minor: null, current_expected_cash_minor: 0, counted_cash_minor: null, difference_minor: null, closing_notes: null,
    };
    admin.request.mockImplementation(async (path, init) => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.endsWith('/inventory-snapshots')) return new Response(JSON.stringify({ id: 'snapshot-1', source_state: 'initialized', items: [{ product_id: 'product-1', name: 'Toalla', unit: 'piezas', initialized: true, expected_quantity: 2 }] }));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: opened ? [shift] : [], total: opened ? 1 : 0, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?')) return opened ? new Response(JSON.stringify(shift)) : new Response('{}', { status: 404 });
      if (path === '/api/v1/shifts/open' && init?.method === 'POST') { opened = true; return new Response(JSON.stringify(shift), { status: 201 }); }
      if (path.endsWith('/summary')) return new Response(JSON.stringify({ shift_id: shift.id, confirmed_minor: 0, confirmed_cash_minor: 0, pending_transfer_minor: 0, payment_methods: [], activities: [], payments: [], expected_cash_minor: 0 }));
      if (path.startsWith('/api/v1/inventory/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      return new Response('{}');
    });

    render(<MemoryRouter initialEntries={['/owner/shifts']}><ProductRoutes /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Abrir Turno' }));
    await userEvent.selectOptions(await screen.findByLabelText('Forma de conteo'), 'manual');
    await userEvent.type(screen.getByLabelText('Fondo inicial (MXN)'), '0');
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al inventario →' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continuar al resumen →' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar y abrir turno' }));

    await waitFor(() => expect(admin.request).toHaveBeenCalledWith('/api/v1/shifts/open', expect.objectContaining({ method: 'POST' })));
    const request = admin.request.mock.calls.find(([path]) => path === '/api/v1/shifts/open');
    const payload = JSON.parse(String(request?.[1]?.body));
    expect(payload).toMatchObject({ cash_register_id: register.id, inventory_snapshot_id: 'snapshot-1', opening_cash_minor: 0,
      inventory_observations: [{ product_id: 'product-1', physical_quantity: 2 }] });
    expect(payload).not.toHaveProperty('denomination_counts');
    expect(await screen.findByText('Turno abierto exitosamente.')).toBeInTheDocument();
  });

  it('keeps the API opening draft open and unchanged when the real controller receives a 422', async () => {
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: false };
    let resolveOpen!: (response: Response) => void;
    const pendingOpen = new Promise<Response>(resolve => { resolveOpen = resolve; });
    admin.request.mockImplementation(async (path, init) => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.endsWith('/inventory-snapshots')) return new Response(JSON.stringify({ id: 'snapshot-1', source_state: 'initialized', items: [
        { product_id: 'protein', name: 'Protein', unit: 'pieces', initialized: true, expected_quantity: 5 },
        { product_id: 'water', name: 'Water', unit: 'bottles', initialized: true, expected_quantity: 10 },
      ] }));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: [], total: 0, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?')) return new Response('{}', { status: 404 });
      if (path === '/api/v1/shifts/open' && init?.method === 'POST') return pendingOpen;
      return new Response('{}');
    });

    const user = userEvent.setup();
    render(<MemoryRouter initialEntries={['/owner/shifts']}><ProductRoutes /></MemoryRouter>);
    await user.click(await screen.findByRole('button', { name: 'Abrir Turno' }));
    await user.type(await screen.findByLabelText('Billete $100.00 · cantidad'), '3');
    await user.type(screen.getByLabelText('Billete $50.00 · cantidad'), '4');
    await user.click(screen.getByRole('button', { name: 'Continuar al inventario →' }));
    fireEvent.change(screen.getByLabelText('Stock físico de Protein'), { target: { value: '4' } });
    fireEvent.change(screen.getByLabelText('Stock físico de Water'), { target: { value: '11' } });

    await user.click(screen.getByRole('button', { name: 'Continuar al resumen →' }));
    expect(screen.getByText('Contar los productos')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Indica el motivo de la diferencia de Protein.');
    await user.selectOptions(screen.getByLabelText('Motivo de diferencia para Protein'), 'Otro motivo');
    await user.selectOptions(screen.getByLabelText('Motivo de diferencia para Water'), 'Otro motivo');
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen →' }));
    expect(screen.getByText('Contar los productos')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Indica el motivo de la diferencia de Protein.');
    await user.type(screen.getAllByPlaceholderText('Especificar motivo...')[0], 'Conteo físico verificado');
    await user.selectOptions(screen.getByLabelText('Motivo de diferencia para Water'), 'Caducidad');
    await user.click(screen.getByRole('button', { name: 'Continuar al resumen →' }));

    const confirm = screen.getByRole('button', { name: 'Confirmar y abrir turno' });
    await user.click(confirm);
    await waitFor(() => expect(admin.request).toHaveBeenCalledWith('/api/v1/shifts/open', expect.objectContaining({ method: 'POST' })));
    const payload = JSON.parse(String(admin.request.mock.calls.find(([path]) => path === '/api/v1/shifts/open')?.[1]?.body));
    expect(payload).toMatchObject({ cash_register_id: register.id, inventory_snapshot_id: 'snapshot-1', denomination_counts: [
      { denomination_minor: 10000, quantity: 3 }, { denomination_minor: 5000, quantity: 4 },
    ], inventory_observations: [
      { product_id: 'protein', physical_quantity: 4, reason: 'Conteo físico verificado' },
      { product_id: 'water', physical_quantity: 11, reason: 'Caducidad' },
    ] });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(admin.request.mock.calls.filter(([path]) => path === '/api/v1/shifts/open')).toHaveLength(1);

    resolveOpen(new Response(JSON.stringify({ detail: 'Revisa los datos enviados.' }), { status: 422 }));
    const dialog = screen.getByRole('dialog', { name: 'Abrir turno' });
    expect(await within(dialog).findByText('Revisa los datos enviados.')).toBeInTheDocument();
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByLabelText('Billete $100.00 · cantidad')).toHaveValue('3');
    expect(screen.getByLabelText('Billete $50.00 · cantidad')).toHaveValue('4');
    await user.click(screen.getByRole('button', { name: 'Continuar al inventario →' }));
    expect(screen.getByLabelText('Stock físico de Protein')).toHaveValue(4);
    expect(screen.getByLabelText('Stock físico de Water')).toHaveValue(11);
    expect(screen.getAllByPlaceholderText('Especificar motivo...')[0]).toHaveValue('Conteo físico verificado');
    expect(screen.getByLabelText('Motivo de diferencia para Water')).toHaveValue('Caducidad');
  });

  it('shows the register status in the header shift button and opens the opening flow from it', async () => {
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: false };
    admin.request.mockImplementation(async path => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.endsWith('/inventory-snapshots')) return new Response(JSON.stringify({ id: 'snapshot-1', source_state: 'initialized', items: [] }));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: [], total: 0, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?')) return new Response('{}', { status: 404 });
      if (path.startsWith('/api/v1/members?')) return new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 50, pages: 0 }));
      return new Response('{}');
    });
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    await userEvent.click(await screen.findByRole('button', { name: 'Caja cerrada · Abrir turno' }));
    expect(await screen.findByRole('dialog', { name: 'Abrir turno' })).toBeInTheDocument();
  });

  it('opens the closing flow from the header shift button when the register is open', async () => {
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
    const register = { id: 'register-1', branch_id: 'branch-1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: true };
    const shift = {
      id: 'shift-1', cash_register_id: register.id, opened_by: 'admin-1', opened_at: '2026-10-26T14:00:00Z', closed_at: null,
      status: 'open', opening_cash_minor: 0, denomination_counts: [], closing_denomination_counts: [], inventory_review: null,
      expected_cash_at_close_minor: null, current_expected_cash_minor: 0, counted_cash_minor: null, difference_minor: null, closing_notes: null,
    };
    admin.request.mockImplementation(async path => {
      if (path === '/api/v1/registers') return new Response(JSON.stringify([register]));
      if (path.startsWith('/api/v1/shifts?')) return new Response(JSON.stringify({ items: [shift], total: 1, offset: 0, limit: 100 }));
      if (path.startsWith('/api/v1/shifts/current?') || path === '/api/v1/shifts/shift-1') return new Response(JSON.stringify(shift));
      if (path.endsWith('/summary')) return new Response(JSON.stringify({ shift_id: shift.id, confirmed_minor: 0, confirmed_cash_minor: 0, pending_transfer_minor: 0, payment_methods: [], activities: [], payments: [], expected_cash_minor: 0 }));
      if (path.startsWith('/api/v1/inventory/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path.startsWith('/api/v1/members?')) return new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 50, pages: 0 }));
      return new Response('{}');
    });
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    await userEvent.click(await screen.findByRole('button', { name: 'Caja abierta · Cerrar turno' }));
    expect(await screen.findByRole('dialog', { name: 'Cerrar turno · Matutino' })).toBeInTheDocument();
  });

  it('does not substitute demo rows when the API member response is empty', async () => {
    admin.request.mockImplementation(async path => path.startsWith('/api/v1/members?')
      ? new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 50, pages: 0 }))
      : new Response('{}'));
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    await waitFor(() => expect(screen.getByText(/sin socios registrados/i)).toBeInTheDocument());
    expect(screen.queryByText(/maría/i)).not.toBeInTheDocument();
  });

  it('keeps the existing member screen and reports an API authorization error without demo rows', async () => {
    admin.request.mockImplementation(async path => path.startsWith('/api/v1/members?')
      ? new Response('{}', { status: 403 })
      : new Response('{}'));
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByText('No tienes permiso para consultar estos datos.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Buscar socio' })).toBeInTheDocument();
    expect(screen.queryByText('María López')).not.toBeInTheDocument();
  });

  it('loads the authenticated detail and renders itemized debt DTOs for Admin', async () => {
    render(<MemoryRouter initialEntries={[`/owner/members/${member.id}`]}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Mostrador' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Expediente' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Expediente' }));
    const balance = screen.getByRole('region', { name: 'Balance del socio' });
    expect(balance.closest('.member-detail-left-column')?.firstElementChild).toContainElement(balance);
    const movements = within(balance).getByText('Movimientos de saldo');
    expect(movements.closest('details')).not.toHaveAttribute('open');
    await userEvent.click(movements);
    expect(movements.closest('details')).toHaveAttribute('open');
    expect(await within(balance).findByText('Sin movimientos de saldo')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Asistencia previa' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Períodos de membresía' })).toBeInTheDocument();
    expect(await screen.findByText('Plan adicional')).toBeInTheDocument();
    expect(await screen.findByText('Adeudos pendientes')).toBeInTheDocument();
    expect(screen.queryByText('order-1')).not.toBeInTheDocument();
    expect(screen.getByText('$150.00 MXN')).toBeInTheDocument();
    expect(screen.getByText('$125.00 MXN')).toBeInTheDocument();
    expect(screen.queryByText(/0 meses/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Historial de compras' })).toBeInTheDocument();
    expect(screen.getAllByText('Sin información')).toHaveLength(2);
    expect(screen.queryByText(/Vencimiento: Sin información/)).not.toBeInTheDocument();
    expect(screen.queryByText('Sin asignación')).not.toBeInTheDocument();
    expect(await screen.findByText('Sin compras registradas')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Calendario de asistencias' })).toBeInTheDocument();
    const recentVisits = screen.getByText('Últimas visitas (máximo 12)');
    expect(recentVisits.closest('details')).not.toHaveAttribute('open');
    await userEvent.click(recentVisits);
    expect(recentVisits.closest('details')).toHaveAttribute('open');
    expect(screen.getByText('Membresías activas del socio.')).toBeInTheDocument();
    expect(screen.queryByText(/visitas totales/i)).not.toBeInTheDocument();
    expect(admin.request).toHaveBeenCalledWith(`/api/v1/members/${member.id}/reload?visit_limit=12`, expect.any(Object));
    await userEvent.click(screen.getByRole('tab', { name: 'Mostrador' }));
    expect(screen.getByRole('region', { name: 'Vista operativa de mostrador' })).toBeInTheDocument();
    expect(screen.queryByText('Movimientos de saldo')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar entrada' })).toBeInTheDocument();
  });

  it('routes reception staff attendance through the operating profile and API roster', async () => {
    const branchId = '423e4567-e89b-42d3-a456-426614174000';
    access.principal = { kind: 'employee', identity: { id: 'reception-1', display_name: 'Reception', is_owner: false, can_manage_employees: false }, branch: { branch_id: branchId }, session: { purpose: 'reception', accessToken: 'session-token' } };
    render(<MemoryRouter initialEntries={['/reception/staff']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByText('Asistencia del personal')).toBeInTheDocument();
    expect(await screen.findByText('API Employee')).toBeInTheDocument();
    expect(screen.getByTestId('staff-card-profile-1')).not.toHaveTextContent('·');
    expect(screen.queryByText('Emigdio')).not.toBeInTheDocument();
    expect(access.request).toHaveBeenCalledWith(`/api/v1/staff-roster?branch_id=${branchId}`);
    expect(access.request).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/v1\/staff-attendance\?branch_id=.+&business_date=\d{4}-\d{2}-\d{2}$/),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('uses the employee request path and keeps Admin-only itemized debts hidden', async () => {
    const branchId = '423e4567-e89b-42d3-a456-426614174000';
    access.principal = { kind: 'employee', identity: { id: 'reception-1', display_name: 'Reception', is_owner: false, can_manage_employees: false }, branch: { branch_id: branchId }, session: { purpose: 'reception', accessToken: 'session-token' } };
    access.request.mockImplementation(async path => {
      if (path.endsWith('/reload?visit_limit=12')) return new Response(JSON.stringify({
        profile: {}, active_periods: [], class_samples: [], financial: { has_pending_balance: true, credit_balance_minor: 0,
          total_pending_balance_minor: null, currency: 'MXN', debts: [{ debt_id: 'debt-1', order_id: 'order-1', branch_id: 'branch-1',
            currency: 'MXN', initial_outstanding_minor: 15000, remaining_balance_minor: 12500, created_at: '2026-01-02T12:00:00Z' }] }, recent_visits: [], server_time: '2026-01-02T12:00:00Z',
      }));
      if (path.endsWith(`/members/${member.id}`)) return new Response(JSON.stringify({ ...member, email: null, birth_date: null, notes: null, pending_balance_minor: 12500, has_pending_balance: true }));
      return new Response('{}');
    });
    render(<MemoryRouter initialEntries={[`/reception/members/${member.id}`]}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.queryByText('Adeudos pendientes')).not.toBeInTheDocument();
    expect(screen.queryByText('order-1')).not.toBeInTheDocument();
    expect(access.request).toHaveBeenCalledWith(`/api/v1/members/${member.id}/reload?visit_limit=12`, expect.any(Object));
  });

  it('shows the API detail error instead of falling back to a demo member', async () => {
    admin.request.mockImplementation(async path => path.endsWith(`/members/${member.id}`)
      ? new Response('{}', { status: 404 })
      : new Response('{}'));
    render(<MemoryRouter initialEntries={[`/owner/members/${member.id}`]}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No encontramos esa información.');
    expect(screen.queryByText('Ada Lovelace')).not.toBeInTheDocument();
    expect(screen.queryByText('María López')).not.toBeInTheDocument();
  });

  it('loads the first API page lazily and searches server-side beyond it, then opens the matched DTO', async () => {
    const laterMember = { ...member, id: '223e4567-e89b-42d3-a456-426614174099', member_number: 'M-101', full_name: 'Later Page Member' };
    const firstPage = Array.from({ length: 50 }, (_, index) => ({
      ...member,
      id: `123e4567-e89b-42d3-a456-${String(index).padStart(12, '0')}`,
      member_number: `M-${String(index + 1).padStart(3, '0')}`,
      full_name: `Member ${index + 1}`,
    }));
    admin.request.mockImplementation(async path => {
      if (path.startsWith('/api/v1/members?')) {
        const params = new URLSearchParams(path.split('?')[1]);
        const search = params.get('search') ?? '';
        if (search === 'M-101') {
          return new Response(JSON.stringify({ items: [laterMember], total: 1, page: 1, limit: 50, pages: 1 }));
        }
        return new Response(JSON.stringify({ items: firstPage, total: 51, page: 1, limit: 50, pages: 2 }));
      }
      if (path.endsWith('/reload?visit_limit=12')) return new Response(JSON.stringify({
        profile: {}, active_periods: [], class_samples: [], financial: { has_pending_balance: false, credit_balance_minor: 0,
          total_pending_balance_minor: 0, currency: 'MXN', debts: [] }, recent_visits: [], server_time: '2026-01-02T12:00:00Z',
      }));
      if (path.endsWith(`/members/${laterMember.id}`)) return new Response(JSON.stringify({ ...laterMember, email: null, birth_date: null, notes: null, pending_balance_minor: 0, has_pending_balance: false }));
      return new Response('{}');
    });

    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByRole('link', { name: 'Member 1' })).toBeInTheDocument();
    expect(admin.request.mock.calls.filter(([path]) => path.startsWith('/api/v1/members?'))).toHaveLength(1);
    expect(admin.request).not.toHaveBeenCalledWith(expect.stringContaining('page=2'), expect.anything());
    const search = screen.getByRole('textbox', { name: 'Buscar socio' });
    await userEvent.type(search, 'M-101');
    await waitFor(() => expect(admin.request).toHaveBeenCalledWith(expect.stringContaining('search=M-101'), expect.any(Object)));
    expect(await screen.findByText('Later Page Member', {}, { timeout: 3000 })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Later Page Member' }));
    expect(await screen.findByText('Later Page Member')).toBeInTheDocument();
    expect(admin.request).toHaveBeenCalledWith(`/api/v1/members/${laterMember.id}`, expect.any(Object));
  }, 15000);

  it('searches API-backed members by preferred name, legal name, and member number', async () => {
    const namedMember = { ...member, preferred_name: 'Fixture Member', full_name: 'Synthetic Member One', member_number: 'SYN0001' };
    admin.request.mockImplementation(async path => {
      if (path.startsWith('/api/v1/members?')) {
        const search = new URLSearchParams(path.split('?')[1]).get('search') ?? '';
        const matches = !search || ['Synthetic Member One', 'SYN0001', 'Fixture Member'].includes(search);
        return new Response(JSON.stringify({ items: matches ? [namedMember] : [], total: matches ? 1 : 0, page: 1, limit: 50, pages: matches ? 1 : 0 }));
      }
      return new Response('{}');
    });
    render(withQuery(<MemoryRouter initialEntries={['/owner/members']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByRole('link', { name: 'Fixture Member' })).toBeInTheDocument();
    const search = screen.getByRole('textbox', { name: 'Buscar socio' });
    for (const term of ['Synthetic Member One', 'SYN0001', 'Fixture Member']) {
      await userEvent.clear(search);
      await userEvent.type(search, term);
      await waitFor(() => expect(admin.request).toHaveBeenCalledWith(
        expect.stringContaining(`search=${encodeURIComponent(term).replace(/%20/g, '+')}`),
        expect.any(Object),
      ));
      expect(await screen.findByRole('link', { name: 'Fixture Member' })).toBeInTheDocument();
    }
  });

  it('/reception/members/new and /owner/members/new render the live creation form instead of treating "new" as a :memberId lookup', async () => {
    // 1. Owner route
    render(<MemoryRouter initialEntries={['/owner/members/new']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Nuevo socio' })).toBeInTheDocument();
    expect(screen.getByLabelText('Nombre completo')).toBeInTheDocument();
    expect(screen.getByLabelText('Teléfono')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Registrar socio' })).toBeInTheDocument();
    expect(admin.request).not.toHaveBeenCalledWith(expect.stringContaining('/members/new'), expect.any(Object));

    cleanup();

    // 2. Receptionist route
    access.principal = {
      kind: 'employee',
      identity: { id: 'emp-1', display_name: 'Receptionist' },
      branch: { branch_id: 'branch-1', name: 'Central Branch' },
      session: { purpose: 'desk' },
    };
    render(<MemoryRouter initialEntries={['/reception/members/new']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Nuevo socio' })).toBeInTheDocument();
    expect(access.request).not.toHaveBeenCalledWith(expect.stringContaining('/members/new'), expect.any(Object));
  });

  it('mounts live Inventory on /owner/inventory and /reception/inventory without UnavailablePage', async () => {
    admin.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/inventory/branches') {
        return new Response(JSON.stringify([{ id: 'branch-1', code: 'central', name: 'Central' }]));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/stock')) {
        return new Response(JSON.stringify({ items: [], total: 0 }));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/movements')) {
        return new Response(JSON.stringify({ items: [], total: 0 }));
      }
      return new Response('{}');
    });

    // 1. Owner inventory route
    render(<MemoryRouter initialEntries={['/owner/inventory']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Inventario' })).toBeInTheDocument();
    expect(screen.queryByText('Esta pantalla conserva su acceso, pero la operación todavía no está conectada a la API.')).not.toBeInTheDocument();

    cleanup();

    // 2. Reception inventory route
    access.principal = {
      kind: 'employee',
      identity: { id: 'emp-1', display_name: 'Receptionist' },
      branch: { branch_id: 'branch-1', name: 'Central Branch' },
      session: { purpose: 'desk' },
    };
    access.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/inventory/branches') {
        return new Response(JSON.stringify([{ id: 'branch-1', code: 'central', name: 'Central' }]));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/stock')) {
        return new Response(JSON.stringify({ items: [], total: 0 }));
      }
      return new Response('{}');
    });

    render(withQuery(<MemoryRouter initialEntries={['/reception/inventory']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByRole('heading', { name: 'Inventario' })).toBeInTheDocument();
    expect(screen.queryByText('Esta pantalla conserva su acceso, pero la operación todavía no está conectada a la API.')).not.toBeInTheDocument();
  });

  it('F07-F04: mounts live ExpenseReport on /owner/expenses for Admin and blocks Reception from /owner/expenses', async () => {
    admin.request.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/admin/pending-money')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                item_type: 'pending_transfer',
                source_event_id: 'pay-tx-900',
                order_id: 'ord-tx-900',
                member_id: 'mem-900',
                member_number: 'EVO-0900',
                member_name: 'Sofía Delgado',
                branch_id: 'branch-1',
                branch_name: 'Central',
                amount_minor: 65000,
                initial_amount_minor: null,
                paid_amount_minor: null,
                currency: 'MXN',
                status: 'under_review',
                created_at: '2026-10-28T12:00:00Z',
              },
            ],
            total_pending_minor: 65000,
            currency: 'MXN',
          }),
        );
      }
      return new Response('{}');
    });

    render(withQuery(<MemoryRouter initialEntries={['/owner/expenses']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByRole('heading', { name: 'Transferencias pendientes' })).toBeInTheDocument();
    expect(await screen.findByText(/Sofía Delgado \(EVO-0900\)/i)).toBeInTheDocument();
    expect(admin.request).toHaveBeenCalledWith('/api/v1/admin/pending-money', expect.any(Object));
    expect(screen.queryByText('Esta pantalla conserva su acceso, pero la operación todavía no está conectada a la API.')).not.toBeInTheDocument();

    cleanup();

    access.principal = {
      kind: 'employee',
      identity: { id: 'emp-1', display_name: 'Receptionist' },
      branch: { branch_id: 'branch-1', name: 'Central Branch' },
      session: { purpose: 'desk' },
    };
    render(withQuery(<MemoryRouter initialEntries={['/owner/expenses']}><ProductRoutes /></MemoryRouter>));
    expect(screen.queryByRole('heading', { name: 'Transferencias pendientes' })).not.toBeInTheDocument();
    expect(access.request).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/admin/pending-money'), expect.anything());
  });

  it('connects the global top search bar and Nuevo link in ApiProductApp to the live members API', async () => {
    const expiredMember = {
      ...member,
      id: '333e4567-e89b-42d3-a456-426614174001',
      member_number: 'M-200',
      full_name: 'Grace Hopper',
      membership_status: 'expired',
      membership_ends_on: '2026-10-20',
    };
    admin.request.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/members?')) {
        return new Response(JSON.stringify({ items: [member, expiredMember], total: 2, page: 1, limit: 100, pages: 1 }));
      }
      if (path.endsWith(`/members/${expiredMember.id}/reload?visit_limit=12`)) {
        return new Response(JSON.stringify({
          profile: {
            id: expiredMember.id, organization_id: 'org-1', home_branch_id: 'branch-1',
            member_number: expiredMember.member_number, full_name: expiredMember.full_name,
            preferred_name: null, phone: expiredMember.phone, email: null, birth_date: null,
            joined_on: expiredMember.joined_on, status: 'active', photo_url: null,
            emergency_contact_name: null, emergency_contact_phone: null,
          },
          active_periods: [], class_samples: [],
          financial: { has_pending_balance: false, credit_balance_minor: 0, total_pending_balance_minor: 0, currency: 'MXN', debts: [] },
          recent_visits: [], server_time: '2026-11-01T12:00:00Z',
        }));
      }
      if (path.endsWith(`/members/${expiredMember.id}`)) {
        return new Response(JSON.stringify({ ...expiredMember, email: null, birth_date: null, notes: null, pending_balance_minor: 0, has_pending_balance: false }));
      }
      return new Response(JSON.stringify({}));
    });

    render(<MemoryRouter initialEntries={['/owner/shifts']}><ProductRoutes /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Agregar socio' })).toHaveAttribute('href', '/owner/members/new');

    const combobox = screen.getByRole('combobox', { name: 'Búsqueda global de socios' });
    await userEvent.click(combobox);

    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getAllByRole('group').map(g => g.getAttribute('aria-label'))).toEqual(['Activos', 'Vencidos']);

    await userEvent.type(combobox, 'Grace');
    expect(within(screen.getByRole('listbox')).getAllByRole('group').map(g => g.getAttribute('aria-label'))).toEqual(['Vencidos']);

    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(await screen.findByText('Grace Hopper')).toBeInTheDocument();
  });

  it('places the reception register selector before the global member search only on reception home', async () => {
    sessionStorage.clear();
    access.principal = { kind: 'employee', identity: { id: 'reception-1', display_name: 'Reception' }, branch: { branch_id: 'branch-1' }, session: { purpose: 'desk' } };
    access.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([
        { id: 'register-a', branch_id: 'branch-1', code: 'front', name: 'Caja', status: 'active', has_open_shift: true },
        { id: 'register-b', branch_id: 'branch-1', code: 'back', name: 'Caja', status: 'active', has_open_shift: true },
      ]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch-1', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path.startsWith('/api/v1/members')) return new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 100, pages: 0 }));
      return new Response('{}');
    });
    render(withQuery(<MemoryRouter initialEntries={['/reception/home']}><ProductRoutes /></MemoryRouter>));
    const select = await screen.findByLabelText('Caja');
    const globalSearch = screen.getByRole('combobox', { name: 'Búsqueda global de socios' });
    expect(select.closest('.header-search-group')).not.toBeNull();
    expect(select.compareDocumentPosition(globalSearch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }, 15000);

  it('does not add the register selector to other routes', async () => {
    sessionStorage.clear();
    access.principal = { kind: 'employee', identity: { id: 'reception-1', display_name: 'Reception' }, branch: { branch_id: 'branch-1' }, session: { purpose: 'desk' } };
    access.request.mockImplementation(async (path: string) => {
      if (path.startsWith('/api/v1/members')) return new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 50, pages: 0 }));
      return new Response('{}');
    });
    render(withQuery(<MemoryRouter initialEntries={['/reception/members']}><ProductRoutes /></MemoryRouter>));
    expect(await screen.findByRole('combobox', { name: 'Búsqueda global de socios' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Caja')).not.toBeInTheDocument();
  });

  it('connects /owner/gimi to the live GimiDashboard for authenticated admin', async () => {
    admin.request.mockImplementation(async (path: string) => {
      if (path === '/api/v1/owner/gimi/overview') {
        return new Response(JSON.stringify({
          kpis: { total_conversations: 5, whatsapp_count: 5, web_count: 0, pending_alerts: 0, autonomous_rate: 100, knowledge_chunks_count: 2 },
          outcomes: { answered: 5 },
          intents: {},
          outbox: { total: 0, statuses: {} },
          recent_messages: [],
        }));
      }
      if (path.startsWith('/api/v1/owner/gimi/knowledge')) {
        return new Response(JSON.stringify([]));
      }
      if (path.startsWith('/api/v1/owner/gimi/notifications')) {
        return new Response(JSON.stringify([]));
      }
      return new Response(JSON.stringify({}));
    });

    render(<MemoryRouter initialEntries={['/owner/gimi']}><ProductRoutes /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Gimi' })).toBeInTheDocument();
    expect(screen.queryByText('Esta pantalla conserva su acceso, pero la operación todavía no está conectada a la API.')).not.toBeInTheDocument();
  });
});
