import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { Overview } from './Overview';
import { formatShiftWindow } from '../../api/ownerOverviewApi';
import { AttendanceAnalytics } from './AttendanceAnalytics';
import { AlertCenter } from './AlertCenter';
import { ExpenseReport } from './ExpenseReport';

const data = {
  period: { from: '2026-10-01', to: '2026-10-01', branch_id: 'branch', timezone: 'America/Mexico_City' },
  pulse: { confirmed_minor: 5000, alerts_count: 1 },
  finances: { cash_minor: 5000, card_minor: 0, confirmed_count: 1, pending_transfer_minor: 0, pending_transfer_count: 0, shift_discrepancies: [], count_discrepancies: [] },
  members: { total_members: 2, active_members: 1, active_percent: 50, expiring_soon_count: 1, expired_count: 0 },
  attendance: { peak_hour: 10, total_check_ins: 4, memberships_sold_count: 1, memberships_renewed_count: 2 },
  inventory: { low_stock_count: 1, retail_units_sold: 3, retail_revenue_minor: 5000 },
  staff: { next_payday: '2026-10-03', days_until_payday: 2, estimated_payroll_minor: 25000, staff_on_duty_count: 1, staff_absent_count: 0 },
  alerts: { total_count: 1, category_counts: [{ category: 'Casilleros vencidos', count: 1 }] },
};

describe('live overview', () => {
  it('summarizes pending transfers across dates and links to filtered history for the same branch', async () => {
    const request = vi.fn(async (path: string) => Response.json(
      path.startsWith('/api/v1/admin/pending-money')
        ? { items: [{ item_type: 'pending_transfer', amount_minor: 5000 }, { item_type: 'membership_debt', amount_minor: 8000 }] }
        : data,
    ));
    render(<MemoryRouter initialEntries={['/owner/overview?branch_id=branch&from=2026-10-01&to=2026-10-01']}>
      <Overview apiRequest={request} />
    </MemoryRouter>);

    const link = await screen.findByRole('link', { name: 'Transferencias pendientes: 1 · $50.00 MXN' });
    expect(link).toHaveAttribute('href', '/owner/history?view=pending-transfers&branch_id=branch');
    expect(request.mock.calls.some(([path]) => path === '/api/v1/admin/pending-money?branch_id=branch')).toBe(true);
  });

  it('renders API data and reloads valid periods', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Equipo' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Visitas' }).parentElement).toHaveTextContent(/4.*Hora pico10:00/);
    expect(screen.getByRole('heading', { name: 'Socios' }).parentElement).toHaveTextContent(/Nuevas en el periodo1.*Renovaciones en el periodo2/);
    expect(screen.getByRole('link', { name: 'Casilleros vencidos: 1' })).toHaveAttribute('href', '/owner/inventory');
    expect(screen.getByRole('link', { name: 'Ver equipo →' })).toHaveAttribute('href', '/owner/staff');
    expect(screen.queryByText(/aforo|ocupación|capacidad|en sala|hora valle|gimi/i)).toBeNull();
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-02' } });
    await waitFor(() => expect(request.mock.calls.some(call => String(call[0]).includes('to=2026-10-02'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-09-01' } });
    expect(screen.getByText(/Selecciona fechas válidas/)).toBeVisible();
  });

  it('reports request failures', async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
  });

  it('keeps period controls available after a later request fails', async () => {
    const request = vi.fn(async (path: string) => path.includes('to=2026-10-02')
      ? new Response(null, { status: 503 }) : new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Equipo' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-02' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
    expect(screen.getByLabelText('Hasta')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Equipo' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-03' } });
    expect(await screen.findByRole('heading', { name: 'Equipo' })).toBeVisible();
  });
});

describe('live overview branch selector', () => {
  it.each([
    ['Ver finanzas', '/owner/expenses', '/api/v1/owner/finance/ledger'],
    ['Diferencias de caja: 1', '/owner/alerts', '/api/v1/owner/overview/alerts'],
  ])('drills into %s with the displayed branch and dates', async (label, target, endpoint) => {
    const request = vi.fn(async (path: string) => {
      const url = new URL(path, 'http://test');
      if (url.pathname.endsWith('/inventory/branches')) {
        return Response.json([{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }]);
      }
      if (url.pathname.endsWith('/owner/overview')) {
        return Response.json({ ...data, period: { ...data.period, branch_id: 'b2', to: '2026-10-03' },
          alerts: { total_count: 1, category_counts: [{ category: 'Diferencias de caja', count: 1 }] } });
      }
      return Response.json({ rows: [], items: [], alerts: [], total_items: 0, total_pending_minor: 0 });
    });
    render(<MemoryRouter initialEntries={['/owner/overview?branch_id=b2&from=2026-10-01&to=2026-10-03']}><Routes>
      <Route path="/owner/overview" element={<Overview apiRequest={request} />} />
      <Route path="/owner/expenses" element={<ExpenseReport apiRequest={request} />} />
      <Route path="/owner/alerts" element={<AlertCenter apiRequest={request} />} />
    </Routes></MemoryRouter>);
    const link = await screen.findByRole('link', { name: new RegExp(`^${label}`) });
    expect(link).toHaveAttribute('href', `${target}?branch_id=b2&from=2026-10-01&to=2026-10-03`);
    fireEvent.click(link);
    await waitFor(() => {
      const calls = request.mock.calls.map(([path]) => new URL(path, 'http://test')).filter(url => url.pathname === endpoint);
      expect(calls.some(url => url.searchParams.get('from') === '2026-10-01' && url.searchParams.get('to') === '2026-10-03')).toBe(true);
      expect(calls.every(url => url.searchParams.get('branch_id') === 'b2')).toBe(true);
    });
    if (target === '/owner/expenses') {
      expect(await screen.findByRole('option', { name: 'Norte' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Sucursal' })).toHaveValue('b2');
    } else {
      expect(screen.getByText('01/10/2026 – 03/10/2026')).toBeVisible();
      expect(screen.getByText(/Seguridad se consulta sin los filtros de sucursal y fecha/)).toBeVisible();
      await waitFor(() => expect(request.mock.calls.map(([path]) => new URL(path, 'http://test')).filter(url =>
        url.pathname === '/api/v1/owner/overview' && url.searchParams.get('from') === '2026-10-01'
        && url.searchParams.get('to') === '2026-10-03' && url.searchParams.get('branch_id') === 'b2')).toHaveLength(2));
      fireEvent.click(screen.getByRole('button', { name: 'Todo' }));
      await waitFor(() => expect(request.mock.calls.some(([path]) =>
        path.startsWith(`${endpoint}?`) && path.includes('branch_id=b2') && !path.includes('from='))).toBe(true));
      expect(screen.getByText(/diferencias de caja e inventario usan el periodo predeterminado/)).toBeVisible();
    }
  });

  it('keeps the selected branch and dates through attendance and restores the overview', async () => {
    const request = vi.fn(async (path: string) => {
      const url = new URL(path, 'http://test');
      const id = url.searchParams.get('branch_id') === 'b2' ? 'b2' : 'branch';
      const period = { ...data.period, branch_id: id, to: url.searchParams.get('to') ?? data.period.to };
      if (url.pathname.endsWith('/inventory/branches')) {
        return Response.json([{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }]);
      }
      if (url.pathname.endsWith('/owner/attendance')) {
        return Response.json({ period, total_check_ins: 25, hourly_bins: [], day_of_week_bins: [] });
      }
      return Response.json({ ...data, period });
    });
    function AttendanceRoute() {
      const navigate = useNavigate();
      return <><button onClick={() => navigate(-1)}>Volver</button><AttendanceAnalytics apiRequest={request} /></>;
    }
    render(<MemoryRouter initialEntries={['/owner/overview']}><Routes>
      <Route path="/owner/overview" element={<Overview apiRequest={request} />} />
      <Route path="/owner/attendance" element={<AttendanceRoute />} />
    </Routes></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('Sucursal'), { target: { value: 'b2' } });
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-03' } });
    fireEvent.click(await screen.findByRole('link', { name: 'Ver afluencia →' }));
    expect(await screen.findByRole('article', { name: 'Total de visitas' })).toHaveTextContent('25');
    expect(request.mock.calls.map(([path]) => path)).toContain('/api/v1/owner/attendance?from=2026-10-01&to=2026-10-03&branch_id=b2');
    expect(screen.getByText('01/10/2026 – 03/10/2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar hoy' }));
    await waitFor(() => expect(request.mock.calls.some(([path]) =>
      /\/owner\/attendance\?from=(\d{4}-\d{2}-\d{2})&to=\1&branch_id=b2$/.test(path))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(await screen.findByRole('link', { name: 'Ver afluencia →' })).toBeVisible();
    expect(screen.getByLabelText('Sucursal')).toHaveValue('b2');
    expect(screen.getByLabelText('Hasta')).toHaveValue('2026-10-03');
  });

  it('shows the branch the API reported and reloads the overview for another branch', async () => {
    const branches = [{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }];
    const request = vi.fn(async (path: string) =>
      new Response(JSON.stringify(path.includes('/inventory/branches') ? branches : data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    const select = await screen.findByLabelText('Sucursal');
    expect(select).toHaveValue('branch');
    fireEvent.change(select, { target: { value: 'b2' } });
    await waitFor(() => expect(request.mock.calls.some(call => String(call[0]).includes('/owner/overview?') && String(call[0]).includes('branch_id=b2'))).toBe(true));
  });

  it('hides the selector for a single branch', async () => {
    const request = vi.fn(async (path: string) =>
      new Response(JSON.stringify(path.includes('/inventory/branches') ? [{ id: 'branch', name: 'Centro' }] : data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Equipo' })).toBeVisible();
    expect(screen.queryByLabelText('Sucursal')).not.toBeInTheDocument();
  });
});

describe('live overview attention and refresh', () => {
  const withOperations = { ...data, operations: { registers_count: 2, open_shifts_count: 1, open_sync_flags_count: 3 } };
  const quiet = { ...data, alerts: { total_count: 0, category_counts: [] } };

  it('lists every pending category once, with scoped links', async () => {
    const categories = [{ category: 'Diferencias de caja', count: 1 }, { category: 'Stock bajo', count: 2 }];
    const request = vi.fn(async (path: string) => path.includes('/pending-money') ? Response.json({ items: [] })
      : Response.json({ ...withOperations, alerts: { total_count: 3, category_counts: categories } }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    const section = (await screen.findByRole('heading', { name: 'Requiere atención' })).parentElement!;
    const alerts = '/owner/alerts?branch_id=branch&from=2026-10-01&to=2026-10-01';
    expect(within(section).getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Diferencias de caja: 1', alerts], ['Stock bajo: 2', '/owner/inventory'], ['Incidencias de sincronización: 3', alerts]]);
    expect(screen.queryByText('Nada pendiente por revisar.')).toBeNull();
  });

  it('says there is nothing pending only after transfers were checked', async () => {
    let release!: (response: Response) => void;
    const transfers = new Promise<Response>(resolve => { release = resolve; });
    const request = vi.fn(async (path: string) => path.includes('/pending-money') ? (await transfers).clone() : Response.json(quiet));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('Cargando transferencias pendientes…')).toBeVisible();
    expect(screen.queryByText('Nada pendiente por revisar.')).toBeNull();
    await act(async () => { release(Response.json({ items: [] })); });
    expect(await screen.findByText('Nada pendiente por revisar.')).toBeVisible();
  });

  it('never reports a failed transfer check as nothing pending', async () => {
    const request = vi.fn(async (path: string) => path.includes('/pending-money')
      ? new Response(null, { status: 503 }) : Response.json(quiet));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('No se pudieron cargar las transferencias pendientes.')).toBeVisible();
    expect(screen.queryByText('Nada pendiente por revisar.')).toBeNull();
  });

  it('keeps the same snapshot on automatic failure, warns it is stale, and clears the warning on refresh', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-10-01T18:00:00Z'));
      let fail = false;
      const request = vi.fn(async () => fail ? new Response(null, { status: 503 }) : Response.json(withOperations));
      await act(async () => {
        render(<MemoryRouter initialEntries={['/owner/overview?from=2026-10-01&to=2026-10-01']}><Overview apiRequest={request} /></MemoryRouter>);
      });
      const stamp = screen.getByText(/^Actualizado \d/).textContent;
      fail = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.getByRole('alert')).toHaveTextContent('Se muestran los últimos datos disponibles');
      expect(screen.getByText(/^Actualizado \d/)).toHaveTextContent(stamp!);
      expect(screen.getByText('1 de 2')).toBeVisible();
      fail = false;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })); });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText(/^Actualizado \d/).textContent).not.toBe(stamp);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never displays a late response from the previous branch under the new selection', async () => {
    let releaseOld!: (response: Response) => void;
    const late = new Promise<Response>(resolve => { releaseOld = resolve; });
    let requestsForOriginal = 0;
    let northAvailable = false;
    const request = vi.fn(async (path: string) => {
      const url = new URL(path, 'http://test');
      if (url.pathname.endsWith('/inventory/branches')) {
        return Response.json([{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }]);
      }
      if (url.pathname.endsWith('/admin/pending-money')) return Response.json({ items: [] });
      if (url.searchParams.get('branch_id') === 'b2') {
        return northAvailable ? Response.json({ ...withOperations, period: { ...data.period, branch_id: 'b2' },
          operations: { ...withOperations.operations, registers_count: 4 } }) : new Response(null, { status: 503 });
      }
      return ++requestsForOriginal === 1 ? Response.json(withOperations) : late;
    });
    render(<MemoryRouter initialEntries={['/owner/overview?branch_id=branch&from=2026-10-01&to=2026-10-01']}><Overview apiRequest={request} /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Dinero' });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(requestsForOriginal).toBe(2));
    fireEvent.change(screen.getByLabelText('Sucursal'), { target: { value: 'b2' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
    await act(async () => { releaseOld(Response.json(withOperations)); });
    expect(screen.queryByRole('heading', { name: 'Dinero' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveTextContent('Se muestran los últimos datos disponibles');
    northAvailable = true;
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByText('1 de 4')).toBeVisible();
    expect(screen.getByLabelText('Sucursal')).toHaveValue('b2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reloads on demand and omits registers and sync flags when an older API sends no operations', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    await screen.findByRole('heading', { name: 'Dinero' });
    expect(screen.queryByText('Cajas abiertas ahora')).not.toBeInTheDocument();
    expect(screen.queryByText(/Incidencias de sincronización/)).not.toBeInTheDocument();
    const overviewCalls = () => request.mock.calls.filter(([path]) => path.startsWith('/api/v1/owner/overview')).length;
    await waitFor(() => expect(overviewCalls()).toBe(2)); // Defaults, then the server-selected dates.
    const before = overviewCalls();
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(overviewCalls()).toBe(before + 1));
  });
});

const rich = {
  ...data,
  pulse: { confirmed_minor: 2000, alerts_count: 1 },
  finances: { ...data.finances, cash_minor: 500, card_minor: 1500, confirmed_count: 3,
    deposits: { held_minor: 500, refunded_minor: 250, retained_minor: 50 },
    by_method: [
      { method: 'cash', label: 'Efectivo', count: 1, gross_minor: 500, refunds_minor: 0, amount_minor: 500 },
      { method: 'transfer', label: 'Transferencia confirmada', count: 0, gross_minor: 0, refunds_minor: 0, amount_minor: 0 },
      { method: 'card', label: 'Tarjeta', count: 2, gross_minor: 2500, refunds_minor: 1000, amount_minor: 1500, terminals: [
        { terminal_id: 't1', terminal_name: 'Point Recepcion', count: 1, amount_minor: 2000 },
        { terminal_id: null, terminal_name: null, count: 1, amount_minor: 500 }] },
    ],
    shift_discrepancies: [{ shift_id: 'shift-1', difference_minor: -500, register_id: 'r1', register_name: 'Caja Principal',
      opened_at: '2026-10-01T15:00:00Z', closed_at: '2026-10-02T00:30:00Z' }] },
  cancellations: { total_count: 4, product_sales: { count: 1 }, product_refunds: { count: 1, amount_minor: 1000 },
    rental_cancellations: { count: 2, refund_amount_minor: 250, cancelled_debt_minor: 100, unreviewed_count: 1 } },
};

describe('live overview finance detail', () => {
  it('shows methods with Point terminals, cancellations and separate deposits', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(rich), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Cancelaciones y reembolsos' })).toBeVisible();
    expect(screen.getByText('Transferencia confirmada')).toBeVisible();
    expect(screen.getByText(/Point · Point Recepcion \(1\)/)).toBeVisible();
    expect(screen.getByText(/Point · Sin terminal asignada \(1\)/)).toBeVisible();
    expect(screen.getByText(/Bruto .*25.* reembolsos .*10/)).toBeVisible();
    expect(screen.getByText(/Rentas canceladas: 2/)).toBeVisible();
    expect(screen.getByTestId('deposits-line')).toHaveTextContent(/recibidos.*5\.00.*devueltos.*2\.50.*retenidos.*0\.50/);
  });

  it('labels the credit method as Saldo a favor', async () => {
    const withCredit = { ...rich, finances: { ...rich.finances, by_method: [
      ...rich.finances.by_method, { method: 'credit', label: 'credit', count: 1, gross_minor: 700, refunds_minor: 0, amount_minor: 700 }] } };
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(withCredit), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('Saldo a favor')).toBeVisible();
  });

  it('degrades to the cash/card rows when an older API omits the new fields', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Equipo' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Cancelaciones y reembolsos' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('deposits-line')).not.toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Tarjeta' })).toBeVisible();
  });
});

describe('formatShiftWindow', () => {
  it('converts to the branch timezone and handles missing times', () => {
    expect(formatShiftWindow('2026-10-01T15:00:00Z', '2026-10-02T00:30:00Z', 'America/Mexico_City')).toBe('01 oct, 09:00 – 18:30');
    expect(formatShiftWindow('2026-10-01T15:00:00Z', '2026-10-02T12:00:00Z', 'America/Mexico_City')).toMatch(/01 oct 09:00 – 02 oct 06:00/);
    expect(formatShiftWindow(null, null, 'America/Mexico_City')).toBe('');
    expect(formatShiftWindow('2026-10-01T15:00:00Z', null, 'America/Mexico_City')).toBe('01 oct, 09:00 – sin cierre');
  });
});
