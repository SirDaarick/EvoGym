import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { CashRegisterDTO, ShiftDTO, ShiftSummaryDTO } from '@/api/shiftsApi';
import { Shifts } from './Shifts';

const registers: CashRegisterDTO[] = [
  { id: 'r1', branch_id: 'b1', code: 'front', name: 'Recepción', status: 'active', has_open_shift: true },
  { id: 'r2', branch_id: 'b1', code: 'store', name: 'Tienda', status: 'active', has_open_shift: false },
];

function shift(registerId: string): ShiftDTO {
  return { id: `s-${registerId}`, cash_register_id: registerId, opened_by: 'admin-1',
    opened_at: '2026-11-15T14:00:00Z', closed_at: null, status: 'open', opening_cash_minor: 50000,
    denomination_counts: [], closing_denomination_counts: [], inventory_review: null,
    expected_cash_at_close_minor: null, current_expected_cash_minor: 60000,
    counted_cash_minor: null, difference_minor: null, closing_notes: null };
}

function summary(registerId: string): ShiftSummaryDTO {
  return { shift_id: `s-${registerId}`, confirmed_minor: registerId === 'r1' ? 10000 : 20000,
    confirmed_cash_minor: 10000, pending_transfer_minor: 2500, expected_cash_minor: 60000,
    expense_minor: 3000, expense_count: 1, extra_minor: 0,
    payment_methods: [], activities: [], payments: [] };
}

function api(rows = registers, failure?: { register?: string; list?: boolean }) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (init?.method) throw new Error('The overview must not write data.');
    const url = new URL(path, 'https://api.example.test');
    if (url.pathname === '/api/v1/registers') return failure?.list
      ? Response.json({}, { status: 503 }) : Response.json(rows);
    if (url.pathname === '/api/v1/shifts/current') {
      const register = rows.find(row => row.id === url.searchParams.get('register_id'));
      return register?.has_open_shift ? Response.json(shift(register.id)) : Response.json({}, { status: 404 });
    }
    if (url.pathname.endsWith('/summary')) {
      const registerId = url.pathname.split('/')[4].replace('s-', '');
      return failure?.register === registerId ? Response.json({}, { status: 503 }) : Response.json(summary(registerId));
    }
    if (url.pathname === '/api/v1/shifts') {
      const registerId = url.searchParams.get('register_id')!;
      return Response.json({ items: [shift(registerId)], total: 1, offset: 0, limit: 100 });
    }
    if (path.startsWith('/api/v1/inventory/')) return Response.json({ items: [], total: 0 });
    return Response.json({}, { status: 404 });
  });
}

function mount(request: ReturnType<typeof api>, role: 'OWNER' | 'RECEPTION' = 'OWNER') {
  return render(<MemoryRouter><Shifts role={role} apiRequest={request} actorId="admin-1" actorName="Admin" /></MemoryRouter>);
}

describe('owner register overview', () => {
  it('shows authorized active registers, actual open-shift amounts and a distinct closed state', async () => {
    const request = api([...registers, { ...registers[1], id: 'inactive', name: 'Archivada', status: 'inactive' }]);
    mount(request);
    expect(await screen.findByRole('heading', { name: 'Resumen de cajas' })).toBeVisible();
    const front = screen.getByRole('article', { name: 'Recepción' });
    expect(await within(front).findByText('$100.00 MXN')).toBeVisible();
    expect(within(front).getByText('$25.00 MXN')).toBeVisible();
    expect(within(front).getByText('$30.00 MXN')).toBeVisible();
    expect(within(front).getByText('$600.00 MXN')).toBeVisible();
    const store = screen.getByRole('article', { name: 'Tienda' });
    expect(await within(store).findByText('Sin turno abierto')).toBeVisible();
    expect(within(store).queryByText(/\$0\.00/)).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Archivada' })).not.toBeInTheDocument();
    expect(request.mock.calls.every(([path]) => !path.startsWith('/api/v1/shifts?'))).toBe(true);
    expect(request.mock.calls.every(([, init]) => !init?.method)).toBe(true);
  });

  it('opens a chosen register and can return to the overview', async () => {
    const user = userEvent.setup();
    const request = api();
    mount(request);
    const front = await screen.findByRole('article', { name: 'Recepción' });
    await user.click(within(front).getByRole('button', { name: 'Ver caja' }));
    expect(await screen.findByRole('button', { name: 'Cerrar turno' })).toBeVisible();
    expect(screen.getByLabelText('Caja')).toHaveValue('r1');
    await user.click(screen.getByRole('button', { name: 'Ver todas las cajas' }));
    expect(await screen.findByRole('heading', { name: 'Resumen de cajas' })).toBeVisible();
  });

  it('keeps direct detail and no redundant selector for exactly one active register', async () => {
    mount(api([registers[0]]));
    expect(await screen.findByRole('button', { name: 'Cerrar turno' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Resumen de cajas' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Caja')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver todas las cajas' })).not.toBeInTheDocument();
  });

  it('keeps a failed register distinct from a closed one and preserves successful summaries', async () => {
    const rows = registers.map(row => ({ ...row, has_open_shift: true }));
    const failure: { register?: string } = { register: 'r2' };
    mount(api(rows, failure));
    const front = await screen.findByRole('article', { name: 'Recepción' });
    expect(await within(front).findByText('$100.00 MXN')).toBeVisible();
    const store = screen.getByRole('article', { name: 'Tienda' });
    expect(await within(store).findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen de esta caja.');
    expect(within(store).queryByText('Sin turno abierto')).not.toBeInTheDocument();
    expect(within(store).queryByText(/\$0\.00/)).not.toBeInTheDocument();
    failure.register = undefined;
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar resumen' }));
    expect(await within(store).findByText('$200.00 MXN')).toBeVisible();
    expect(within(store).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not attribute a mismatched shift summary to a register', async () => {
    const request = api();
    const implementation = request.getMockImplementation()!;
    request.mockImplementation((path: string, init?: RequestInit) => path.endsWith('/summary')
      ? Promise.resolve(Response.json({ ...summary('r1'), shift_id: 'other-shift' })) : implementation(path, init));
    mount(request);
    const front = await screen.findByRole('article', { name: 'Recepción' });
    expect(await within(front).findByRole('alert')).toBeVisible();
    expect(within(front).queryByText('$100.00 MXN')).not.toBeInTheDocument();
  });

  it('ignores an older reload with different amounts and reports malformed summaries', async () => {
    const request = api(registers.map(row => ({ ...row, has_open_shift: true })));
    const implementation = request.getMockImplementation()!;
    let releaseOld: ((response: Response) => void) | undefined;
    let summaries = 0;
    request.mockImplementation((path: string, init?: RequestInit) => {
      if (path.endsWith('/s-r1/summary')) {
        if (++summaries === 1) return new Promise<Response>(resolve => { releaseOld = resolve; });
        return Promise.resolve(Response.json({ ...summary('r1'), confirmed_minor: 99000 }));
      }
      if (path.endsWith('/s-r2/summary')) return Promise.resolve(Response.json({
        ...summary('r2'), expected_cash_minor: 'invalid',
      }));
      return implementation(path, init);
    });
    mount(request);
    await waitFor(() => expect(releaseOld).toBeDefined());
    await userEvent.click(screen.getByRole('button', { name: 'Actualizar resumen' }));
    const front = screen.getByRole('article', { name: 'Recepción' });
    expect(await within(front).findByText('$990.00 MXN')).toBeVisible();
    expect(await within(screen.getByRole('article', { name: 'Tienda' })).findByRole('alert')).toBeVisible();
    await act(async () => { releaseOld!(Response.json(summary('r1'))); });
    expect(within(front).getByText('$990.00 MXN')).toBeVisible();
    expect(within(front).queryByText('$100.00 MXN')).not.toBeInTheDocument();
  });

  it('preserves reception register selection rather than rendering the owner overview', async () => {
    const request = api();
    mount(request, 'RECEPTION');
    expect(await screen.findByLabelText('Caja')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Resumen de cajas' })).not.toBeInTheDocument();
    expect(request.mock.calls.every(([path]) => !path.includes('/shifts/current'))).toBe(true);
  });

  it('keeps the empty and failed register-list states visible', async () => {
    const view = mount(api([]));
    expect(await screen.findByText('No hay cajas disponibles para ti.')).toBeVisible();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    view.unmount();
    mount(api([], { list: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos completar la operación. Intenta de nuevo en un momento.');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
});
