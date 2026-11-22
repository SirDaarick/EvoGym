import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { renderWithQuery } from '@/test/renderWithQuery';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let mockAdminSession: any = null;
vi.mock('../auth/AdminSessionProvider', () => ({
  useAdminSession: () => {
    if (!mockAdminSession) throw new Error('No admin session');
    return mockAdminSession;
  },
  useOptionalAdminSession: () => mockAdminSession,
}));

import { ApiStaffManagement } from './StaffManagement';




describe('ApiStaffManagement (F08 — Schedule Series & Exceptions)', () => {
  const branchId = '00000000-0000-4000-8000-000000000001';
  const profileId = '11111111-1111-4111-8111-111111111111';

  it('shows the branch payroll net for a salaried employee', async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (path: string) => {
      if (path.endsWith('/branches')) return new Response(JSON.stringify({ branches: [{ id: branchId, code: 'SUR', name: 'Sucursal Sur', timezone: 'America/Mexico_City' }] }));
      if (path.includes('/roster-profiles')) return new Response(JSON.stringify({ profiles: [{ id: profileId, full_name: 'Lucia Mendez', position: 'Recepcionista', is_active: true, staff_user_id: null, monthly_salary_minor: 1400000 }] }));
      if (path.includes('/admin/staff-accounts?')) return new Response(JSON.stringify({ accounts: [] }));
      if (path.includes('/payroll/weeks/')) return new Response(JSON.stringify({ items: [{ profile_id: profileId, full_name: 'Lucia Mendez', base_minor: 350000, advances_minor: 50000, net_minor: 300000, daily_minor: 70000, paid: null }] }));
      return new Response('Not found', { status: 404 });
    });
    mockAdminSession = { status: 'authenticated', request };
    renderWithQuery(<MemoryRouter><ApiStaffManagement /></MemoryRouter>);
    await screen.findByText(/Sucursal Sur/);
    await user.selectOptions(screen.getByLabelText('Sucursal'), branchId);
    await screen.findByText('Pendiente $3,000.00 netos');
  });

  it('shows and saves the monthly salary for an authorized profile', async () => {
    const user = userEvent.setup();
    let salary = 1400000;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/branches')) return new Response(JSON.stringify({ branches: [{ id: branchId, code: 'SUR', name: 'Sucursal Sur' }] }));
      if (path.includes('/roster-profiles')) return new Response(JSON.stringify({ profiles: [{ id: profileId, full_name: 'Lucia Mendez', position: 'Recepcionista', is_active: true, staff_user_id: null, monthly_salary_minor: salary }] }));
      if (path.includes('/admin/staff-accounts?')) return new Response(JSON.stringify({ accounts: [] }));
      if (path === `/api/v1/staff-roster/${profileId}` && init?.method === 'PATCH') {
        salary = JSON.parse(init.body as string).monthly_salary_minor;
        return new Response('{}');
      }
      return new Response('Not found', { status: 404 });
    });
    mockAdminSession = { status: 'authenticated', request };
    renderWithQuery(<MemoryRouter><ApiStaffManagement /></MemoryRouter>);
    await screen.findByText(/Sucursal Sur/);
    await user.selectOptions(screen.getByLabelText('Sucursal'), branchId);
    await screen.findByText('$14,000.00');
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    const input = screen.getByLabelText('Sueldo mensual (MXN) *');
    await user.clear(input);
    await user.type(input, '15000');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(salary).toBe(1500000));
    await screen.findByText('$15,000.00');
  });

  it('displays active schedule summary in Turno column and allows updating schedule', async () => {
    const user = userEvent.setup();
    let updatedPayload: any = null;

    const mockRequest = vi.fn().mockImplementation(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (path.includes('/api/v1/admin/staff-accounts/branches')) {
        return new Response(JSON.stringify({
          branches: [{ id: branchId, code: 'SUR', name: 'Sucursal Sur' }],
        }), { status: 200 });
      }
      if (path.includes('/roster-profiles')) {
        return new Response(JSON.stringify({
          profiles: [{ id: profileId, full_name: 'Lucia Mendez', position: 'Recepcionista', is_active: true, staff_user_id: null }],
        }), { status: 200 });
      }
      if (path.includes('/admin/staff-accounts?')) {
        return new Response(JSON.stringify({ accounts: [] }), { status: 200 });
      }
      if (path.includes('/api/v1/staff-schedules/branches/') && method === 'GET') {
        return new Response(JSON.stringify([
          {
            id: 'series-101',
            profile_id: profileId,
            branch_id: branchId,
            start_date: '2026-10-01',
            weekdays: [0, 1, 2, 3, 4],
            start_time: '06:00:00',
            end_time: '14:00:00',
            end_date: null,
            occurrence_count: null,
            cancelled_from: null,
          },
        ]), { status: 200 });
      }
      if (path.includes('/occurrences?') && method === 'GET') {
        return new Response(JSON.stringify([
          {
            series_id: 'series-101',
            local_date: '2026-10-28',
            local_start: '2026-10-28T06:00:00',
            local_end: '2026-10-28T14:00:00',
            starts_at: '2026-10-28T12:00:00Z',
            ends_at: '2026-10-28T20:00:00Z',
            timezone: 'America/Mexico_City',
            recorded_exception: null,
          },
        ]), { status: 200 });
      }
      if (path.includes('/edit') && method === 'PATCH') {
        updatedPayload = JSON.parse(init?.body as string);
        return new Response(JSON.stringify({
          id: 'series-101',
          profile_id: profileId,
          branch_id: branchId,
          start_date: '2026-10-01',
          weekdays: updatedPayload.weekdays,
          start_time: updatedPayload.start_time,
          end_time: updatedPayload.end_time,
          end_date: null,
          occurrence_count: null,
          cancelled_from: null,
        }), { status: 201 });
      }
      return new Response('Not found', { status: 404 });
    });

    mockAdminSession = {
      status: 'authenticated',
      request: mockRequest,
    };

    renderWithQuery(
      <MemoryRouter>
        <ApiStaffManagement />
      </MemoryRouter>
    );

    // Wait for branch to load
    await waitFor(() => {
      expect(screen.getByText(/Sucursal Sur/)).toBeInTheDocument();
    });

    // Select branch
    const branchSelect = screen.getByLabelText('Sucursal');
    await user.selectOptions(branchSelect, branchId);

    // Turno column should display the active schedule summary
    await waitFor(() => {
      expect(screen.getByText('L, M, X, J, V · 06:00–14:00')).toBeInTheDocument();
    });

    // Open edit modal
    const editBtn = screen.getByRole('button', { name: 'Editar' });
    await user.click(editBtn);

    // Modal should show weekly recurring schedule card
    expect(screen.getByText('Horario semanal recurrente')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/2026-10-28/)).toBeInTheDocument();
    });

    // Change time and submit
    const startTimeInput = screen.getByLabelText('Hora inicio');
    await user.clear(startTimeInput);
    await user.type(startTimeInput, '07:00');

    const updateBtn = screen.getByRole('button', { name: 'Actualizar horario' });
    await user.click(updateBtn);

    await waitFor(() => {
      expect(screen.getByText('Horario actualizado correctamente.')).toBeInTheDocument();
    });
    expect(updatedPayload).not.toBeNull();
    expect(updatedPayload.start_time).toBe('07:00:00');
  });

  it('disables submit button while schedule request is in flight', async () => {
    const user = userEvent.setup();
    let resolvePost: (res: Response) => void;
    const postPromise = new Promise<Response>(resolve => {
      resolvePost = resolve;
    });

    const mockRequest = vi.fn().mockImplementation(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (path.includes('/api/v1/admin/staff-accounts/branches')) {
        return new Response(JSON.stringify({
          branches: [{ id: branchId, code: 'SUR', name: 'Sucursal Sur' }],
        }), { status: 200 });
      }
      if (path.includes('/roster-profiles')) {
        return new Response(JSON.stringify({
          profiles: [{ id: profileId, full_name: 'Lucia Mendez', position: 'Recepcionista', is_active: true, staff_user_id: null }],
        }), { status: 200 });
      }
      if (path.includes('/admin/staff-accounts?')) {
        return new Response(JSON.stringify({ accounts: [] }), { status: 200 });
      }
      if (path.includes('/api/v1/staff-schedules/branches/') && method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 }); // Sin horario
      }
      if (path.includes('/profiles/') && method === 'POST') {
        return postPromise; // In-flight
      }
      return new Response('Not found', { status: 404 });
    });

    mockAdminSession = {
      status: 'authenticated',
      request: mockRequest,
    };

    renderWithQuery(
      <MemoryRouter>
        <ApiStaffManagement />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText(/Sucursal Sur/)).toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText('Sucursal'), branchId);

    // Displays Sin horario
    await waitFor(() => {
      expect(screen.getByText('Sin horario')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Editar' }));

    const assignBtn = screen.getByRole('button', { name: 'Asignar horario' });
    expect(assignBtn).not.toBeDisabled();

    // Click assign
    await user.click(assignBtn);

    // Button should be disabled and in flight
    expect(assignBtn).toBeDisabled();
    expect(screen.getByText('Guardando horario…')).toBeInTheDocument();

    // Resolve request
    resolvePost!(new Response(JSON.stringify({
      id: 'series-new',
      profile_id: profileId,
      branch_id: branchId,
      start_date: '2026-10-27',
      weekdays: [0, 1, 2, 3, 4],
      start_time: '06:00:00',
      end_time: '14:00:00',
      end_date: null,
      occurrence_count: null,
      cancelled_from: null,
    }), { status: 201 }));

    await waitFor(() => {
      expect(screen.getByText('Horario asignado correctamente.')).toBeInTheDocument();
    });
  });
});

it('requires an administrator to resolve a pending sale before disabling the account', async () => {
  const user = userEvent.setup();
  const branch = '00000000-0000-4000-8000-000000000001';
  const profile = '11111111-1111-4111-8111-111111111111';
  const staff = '22222222-2222-4222-8222-222222222222';
  const register = '33333333-3333-4333-8333-333333333333';
  let pending = true;
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/branches')) return new Response(JSON.stringify({ branches: [{ id: branch, code: 'B', name: 'Branch' }] }));
    if (path.includes('/roster-profiles')) return new Response(JSON.stringify({ profiles: [{ id: profile, full_name: 'Employee', position: 'Receptionist', is_active: true, staff_user_id: staff }] }));
    if (path.includes('/admin/staff-accounts?')) return new Response(JSON.stringify({ accounts: [{ id: staff, login_identifier: 'employee', is_active: true, link_state: 'linked', linked_profile_id: profile }] }));
    if (path.endsWith('/product-sale-intent/resolve')) { pending = false; return new Response(JSON.stringify({ status: 'cancelled' })); }
    if (path.endsWith('/product-sale-intent')) return new Response(JSON.stringify(pending ? { key: 'sale', register_id: register, payload: { expected_total_minor: 500, items: [{ product_id: register, quantity: 1 }] } } : null));
    if (path.includes('/deactivate/')) return new Response(null, { status: 204 });
    if (path.includes('/staff-schedules/')) return new Response(JSON.stringify([]));
    return new Response(null, { status: 404 });
  });
  mockAdminSession = { status: 'authenticated', request };
  renderWithQuery(<MemoryRouter><ApiStaffManagement /></MemoryRouter>);
  await waitFor(() => expect(screen.getByText(/Branch/)).toBeInTheDocument());
  await user.selectOptions(screen.getByLabelText('Sucursal'), branch);
  await user.click(await screen.findByRole('button', { name: 'Desactivar cuenta' }));
  expect(await screen.findByText(/Hay una venta pendiente/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirmar desactivación de cuenta' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Resolver venta pendiente' }));
  await user.click(await screen.findByRole('button', { name: 'Confirmar desactivación de cuenta' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(expect.stringContaining('/deactivate/'), expect.objectContaining({ method: 'POST' })));
});

describe('ApiStaffManagement edit dialog (T3.3 / T3.4)', () => {
  const branchId = '00000000-0000-4000-8000-000000000001';
  const profileId = '11111111-1111-4111-8111-111111111111';

  async function openEditor(salary = { value: 1400000 }, counters = { roster: 0 }) {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/branches')) return new Response(JSON.stringify({ branches: [{ id: branchId, code: 'SUR', name: 'Sucursal Sur' }] }));
      if (path.includes('/roster-profiles')) {
        counters.roster += 1;
        return new Response(JSON.stringify({ profiles: [{ id: profileId, full_name: 'Lucia Mendez', position: 'Recepcionista', is_active: true, staff_user_id: null, monthly_salary_minor: salary.value }] }));
      }
      if (path.includes('/admin/staff-accounts?')) return new Response(JSON.stringify({ accounts: [] }));
      if (path === `/api/v1/staff-roster/${profileId}` && init?.method === 'PATCH') {
        salary.value = JSON.parse(init.body as string).monthly_salary_minor;
        return new Response('{}');
      }
      return new Response('Not found', { status: 404 });
    });
    mockAdminSession = { status: 'authenticated', request };
    const user = userEvent.setup();
    renderWithQuery(<MemoryRouter><ApiStaffManagement /></MemoryRouter>);
    await screen.findByText(/Sucursal Sur/);
    await user.selectOptions(screen.getByLabelText('Sucursal'), branchId);
    await screen.findByText('$14,000.00');
    await user.click(screen.getByRole('button', { name: 'Editar' }));
    return { user, request };
  }

  it('refetches the roster after saving a salary and closes the dialog', async () => {
    const counters = { roster: 0 };
    const { user } = await openEditor({ value: 1400000 }, counters);
    expect(screen.getByRole('dialog')).toBeVisible();
    const before = counters.roster;
    const input = screen.getByLabelText('Sueldo mensual (MXN) *');
    await user.clear(input);
    await user.type(input, '15000');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(counters.roster).toBeGreaterThan(before));
    await screen.findByText('$15,000.00');
    expect(screen.getByText('Sueldo actualizado correctamente.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows an inline accessible error for an invalid salary without calling the API', async () => {
    const { user, request } = await openEditor();
    const input = screen.getByLabelText('Sueldo mensual (MXN) *');
    expect(input).toHaveAttribute('aria-invalid', 'false');
    await user.clear(input);
    await user.type(input, 'abc');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    const error = await screen.findByText('Ingresa un sueldo mensual válido.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Ingresa un sueldo mensual válido.');
    expect(error).toHaveClass('field-error');
    expect(request).not.toHaveBeenCalledWith(`/api/v1/staff-roster/${profileId}`, expect.anything());
  });

  it('closes the edit dialog with Escape', async () => {
    const { user } = await openEditor();
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
