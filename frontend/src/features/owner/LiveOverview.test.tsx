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
  members: { total_members: 2, active_members: 1, active_percent: 50, median_tenure_months: 3, expiring_soon_count: 1, expired_count: 0 },
  attendance: { live_occupancy_count: 1, gym_capacity: 50, peak_hour: 10, valley_hour: 8, total_check_ins: 4, memberships_sold_count: 1, memberships_renewed_count: 2 },
  inventory: { active_products_count: 2, low_stock_count: 1, retail_units_sold: 3, retail_revenue_minor: 5000 },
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

    const link = await screen.findByRole('link', { name: 'Ver pendientes en Historial' });
    expect(link).toHaveAttribute('href', '/owner/history?view=pending-transfers&branch_id=branch');
    expect(await within(link.closest('section')!).findByText('1 pendiente · $50.00 MXN')).toBeVisible();
    expect(request.mock.calls.some(([path]) => path === '/api/v1/admin/pending-money?branch_id=branch')).toBe(true);
  });

  it('renders API data and reloads valid periods', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Equipo y nómina' })).toBeVisible();
    expect(screen.getByText('Visitas en el periodo')).toBeVisible();
    expect(screen.getByText(/Casilleros vencidos:/).closest('.overview-category-tag')).toHaveTextContent('Casilleros vencidos: 1');
    expect(screen.getByText('Conversaciones Gimi').parentElement).toHaveTextContent('No disponible');
    expect(screen.getByRole('link', { name: 'Ver equipo y nómina →' })).toHaveAttribute('href', '/owner/staff');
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
    expect(await screen.findByRole('heading', { name: 'Equipo y nómina' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-02' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
    expect(screen.getByLabelText('Hasta')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Equipo y nómina' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-03' } });
    expect(await screen.findByRole('heading', { name: 'Equipo y nómina' })).toBeVisible();
  });
});

describe('live overview branch selector', () => {
  it.each([
    ['Cobros confirmados', '/owner/expenses', '/api/v1/owner/finance/ledger'],
    ['Alertas operativas', '/owner/alerts', '/api/v1/owner/overview/alerts'],
  ])('drills into %s with the displayed branch and dates', async (label, target, endpoint) => {
    const request = vi.fn(async (path: string) => {
      const url = new URL(path, 'http://test');
      if (url.pathname.endsWith('/inventory/branches')) {
        return Response.json([{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }]);
      }
      if (url.pathname.endsWith('/owner/overview')) {
        return Response.json({ ...data, period: { ...data.period, branch_id: 'b2', to: '2026-10-03' } });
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

  it('keeps the selected branch and dates through attendance, saves only that branch, and restores the overview', async () => {
    const capacity = { branch: 50, b2: 25 };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      const url = new URL(path, 'http://test');
      const id = url.searchParams.get('branch_id') === 'b2' ? 'b2' : 'branch';
      const period = { ...data.period, branch_id: id, to: url.searchParams.get('to') ?? data.period.to };
      if (url.pathname.endsWith('/inventory/branches')) {
        return Response.json([{ id: 'branch', name: 'Centro' }, { id: 'b2', name: 'Norte' }]);
      }
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { branch_id: keyof typeof capacity; gym_capacity: number };
        capacity[body.branch_id] = body.gym_capacity;
        return Response.json(body);
      }
      if (url.pathname.endsWith('/owner/attendance')) {
        return Response.json({ period, gym_capacity: capacity[id], live_occupancy_count: 1,
          live_occupancy_percent: Math.round(100 / capacity[id]), total_check_ins: 4,
          hourly_bins: [], day_of_week_bins: [] });
      }
      return Response.json({ ...data, period, attendance: { ...data.attendance, gym_capacity: capacity[id] } });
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
    const link = await screen.findByRole('link', { name: /Aforo en vivo.*1 \/ 25/ });
    fireEvent.click(link);
    const input = await screen.findByLabelText('Capacidad del gimnasio (personas)');
    expect(input).toHaveValue(25);
    expect(request.mock.calls.map(([path]) => path)).toContain('/api/v1/owner/attendance?from=2026-10-01&to=2026-10-03&branch_id=b2');
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar capacidad' }));
    expect(await screen.findByText('5% aforo')).toBeVisible();
    expect(capacity).toEqual({ branch: 50, b2: 20 });
    expect(screen.getByText('01/10/2026 – 03/10/2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar hoy' }));
    await waitFor(() => expect(request.mock.calls.some(([path]) =>
      /\/owner\/attendance\?from=(\d{4}-\d{2}-\d{2})&to=\1&branch_id=b2$/.test(path))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(await screen.findByRole('link', { name: /Aforo en vivo.*1 \/ 20/ })).toBeVisible();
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
    expect(await screen.findByRole('heading', { name: 'Equipo y nómina' })).toBeVisible();
    expect(screen.queryByLabelText('Sucursal')).not.toBeInTheDocument();
  });
});

describe('live overview 360 strip', () => {
  const gimi = { kpis: { total_conversations: 12, whatsapp_count: 12, web_count: 0, pending_alerts: 0, autonomous_rate: 80, knowledge_chunks_count: 3 } };
  const withOperations = { ...data, operations: { registers_count: 2, open_shifts_count: 1, open_sync_flags_count: 3 } };
  const respond = (path: string) => new Response(JSON.stringify(path.includes('/gimi/') ? gimi : withOperations), { status: 200 });

  it('groups cash differences, pending transfers and offline flags into scoped links', async () => {
    const request = vi.fn(async (path: string) => {
      if (path.includes('/gimi/')) return Response.json(gimi);
      return Response.json({ ...withOperations, finances: { ...rich.finances, pending_transfer_minor: 12500 } });
    });
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    const priorities = await screen.findByRole('region', { name: 'Requiere atención' });
    const filters = '?branch_id=branch&from=2026-10-01&to=2026-10-01';
    expect(within(priorities).getByRole('link', { name: 'Diferencias de caja: 1' })).toHaveAttribute('href', `/owner/alerts${filters}`);
    expect(within(priorities).getByRole('link', { name: /Transferencias pendientes:.*125/ })).toHaveAttribute('href', `/owner/expenses${filters}`);
    expect(within(priorities).getByRole('link', { name: 'Incidencias de sincronización: 3' })).toHaveAttribute('href', `/owner/alerts${filters}`);
  });

  it('keeps the same snapshot on automatic failure, marks stale statuses, and clears the warning on refresh', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-10-01T18:00:00Z'));
      let fail = false;
      const request = vi.fn(async (path: string) => path.includes('/gimi/') ? Response.json(gimi) : fail
        ? new Response(null, { status: 503 })
        : Response.json(withOperations));
      await act(async () => {
        render(<MemoryRouter initialEntries={['/owner/overview?from=2026-10-01&to=2026-10-01']}><Overview apiRequest={request} /></MemoryRouter>);
      });
      const strip = screen.getByRole('region', { name: 'Vista 360 del negocio' });
      const stamp = within(strip).getByText(/^Actualizado \d/).textContent;
      expect(within(strip).getAllByText('En orden').length).toBeGreaterThan(0);
      fail = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.getByRole('alert')).toHaveTextContent('Se muestran los últimos datos disponibles');
      expect(within(strip).getByText(/^Actualizado \d/)).toHaveTextContent(stamp!);
      expect(within(strip).getByText('1 de 2 abiertas')).toBeVisible();
      expect(within(strip).queryByText('En orden')).not.toBeInTheDocument();
      fail = false;
      await act(async () => { fireEvent.click(within(strip).getByRole('button', { name: 'Actualizar' })); });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(within(strip).getByText(/^Actualizado \d/).textContent).not.toBe(stamp);
      expect(within(strip).getAllByText('En orden').length).toBeGreaterThan(0);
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
      if (path.includes('/gimi/')) return Response.json(gimi);
      if (url.searchParams.get('branch_id') === 'b2') {
        return northAvailable ? Response.json({ ...withOperations, period: { ...data.period, branch_id: 'b2' },
          operations: { ...withOperations.operations, registers_count: 4 } }) : new Response(null, { status: 503 });
      }
      return ++requestsForOriginal === 1 ? Response.json(withOperations) : late;
    });
    render(<MemoryRouter initialEntries={['/owner/overview?branch_id=branch&from=2026-10-01&to=2026-10-01']}><Overview apiRequest={request} /></MemoryRouter>);
    const strip = await screen.findByRole('region', { name: 'Vista 360 del negocio' });
    fireEvent.click(within(strip).getByRole('button', { name: 'Actualizar' }));
    await waitFor(() => expect(requestsForOriginal).toBe(2));
    fireEvent.change(screen.getByLabelText('Sucursal'), { target: { value: 'b2' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el resumen');
    await act(async () => { releaseOld(Response.json(withOperations)); });
    expect(screen.queryByRole('region', { name: 'Vista 360 del negocio' })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveTextContent('Se muestran los últimos datos disponibles');
    northAvailable = true;
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByText('1 de 4 abiertas')).toBeVisible();
    expect(screen.getByLabelText('Sucursal')).toHaveValue('b2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows one status tile per section with real register, sync and Gimi data', async () => {
    const request = vi.fn(async (path: string) => respond(path));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    const strip = await screen.findByRole('region', { name: 'Vista 360 del negocio' });
    const tile = (label: string) => within(strip).getByText(label).closest('.pulse-metric-card') as HTMLElement;
    expect(tile('Caja y turnos')).toHaveTextContent('1 de 2 abiertas');
    expect(tile('Caja y turnos')).toHaveAttribute('href', '/owner/shifts');
    expect(tile('Sincronización offline')).toHaveTextContent('3 por revisar');
    expect(tile('Sincronización offline')).toHaveTextContent('Revisar');
    expect(tile('Equipo')).toHaveTextContent('1 en turno');
    expect(tile('Equipo')).toHaveTextContent('En orden');
    expect(tile('Inventario')).toHaveTextContent('1 con stock bajo');
    expect(tile('Inventario')).toHaveAttribute('href', '/owner/inventory');
    await waitFor(() => expect(tile('Gimi AI')).toHaveTextContent('80% resuelto'));
    expect(tile('Gimi AI')).toHaveTextContent('12 conversaciones');
    expect(within(strip).getByText(/^Actualizado \d/)).toBeVisible();
  });

  it('reloads on demand and omits register and sync tiles when an older API sends no operations', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    const strip = await screen.findByRole('region', { name: 'Vista 360 del negocio' });
    expect(within(strip).queryByText('Caja y turnos')).not.toBeInTheDocument();
    expect(within(strip).queryByText('Sincronización offline')).not.toBeInTheDocument();
    expect(within(strip).getByText('Gimi AI').closest('.pulse-metric-card')).toHaveTextContent('No disponible');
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
  it('shows methods with Point terminals, cancellations, named discrepancies and separate deposits', async () => {
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(rich), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Cancelaciones y reembolsos' })).toBeVisible();
    expect(screen.getByText('Transferencia confirmada')).toBeVisible();
    expect(screen.getByText(/Point · Point Recepcion \(1\)/)).toBeVisible();
    expect(screen.getByText(/Point · Sin terminal asignada \(1\)/)).toBeVisible();
    expect(screen.getByText(/Bruto .*25.* reembolsos .*10/)).toBeVisible();
    expect(screen.getByText(/Rentas canceladas: 2/)).toBeVisible();
    expect(screen.getByText(/sin revisar: 1/)).toBeVisible();
    expect(screen.getByText('Caja Principal')).toBeVisible();
    expect(screen.getByText('01 oct, 09:00 – 18:30')).toBeVisible();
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
    expect(await screen.findByRole('heading', { name: 'Equipo y nómina' })).toBeVisible();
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


describe('live overview count discrepancies', () => {
  it('shows n/d instead of NaN when the expected quantity was never initialized', async () => {
    const body = { ...data, finances: { ...data.finances, count_discrepancies: [
      { shift_id: 's1', product: 'Agua', expected_quantity: null, physical_quantity: 4 }] } };
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(body), { status: 200 }));
    render(<MemoryRouter><Overview apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('Agua')).toBeVisible();
    expect(screen.getByText('n/d')).toBeVisible();
    expect(screen.queryByText('NaN')).not.toBeInTheDocument();
  });
});
