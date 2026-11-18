import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AttendanceAnalytics } from './AttendanceAnalytics';
import { attendanceRange } from './LiveAttendance';

const hourly = Array.from({ length: 24 }, (_, hour) => ({
  hour, hour_label: `${String(hour).padStart(2, '0')}:00`, time_range: `${hour}-${hour + 1}`,
  raw_visits: hour === 7 ? 4 : 0, is_peak: hour === 7, is_valley: hour === 9,
}));
const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((day_name, day_index) => ({
  day_index, day_name, short_name: day_name.slice(0, 3), raw_visits: day_index === 1 ? 4 : 0,
  percent: day_index === 1 ? 100 : 0, is_busiest: day_index === 1,
}));
const data = {
  period: { from: '2026-10-29', to: '2026-11-04', branch_id: 'b', timezone: 'America/Mexico_City' },
  gym_capacity: 50, live_occupancy_count: 5, live_occupancy_percent: 10, total_check_ins: 4, member_check_ins: 3,
  class_sample_check_ins: 1, peak_hour: { hour: 7, label: '07:00', visits: 4 }, valley_hour: { hour: 9, label: '09:00', visits: 0 },
  busiest_day: { day_index: 1, day_name: 'Martes', visits: 4, percent: 100 }, hourly_bins: hourly, day_of_week_bins: days,
};

describe('live attendance', () => {
  it('renders API data without a demo provider and hides sections the API does not provide', async () => {
    localStorage.clear();
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('Ocupación en vivo')).toBeVisible();
    expect(screen.getByText('10% aforo')).toBeVisible();
    expect(screen.getAllByText('07:00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Martes').length).toBeGreaterThan(0);
    expect(screen.queryByText('Duración promedio')).toBeNull();
    expect(screen.queryByText(/Franjas operativas/)).toBeNull();
    expect(screen.queryByText(/Socios actualmente/)).toBeNull();
    expect(screen.queryByText(/Recomendaciones estratégicas/)).toBeNull();
    expect(String(request.mock.calls[0]?.[0])).toMatch(/from=\d{4}-\d{2}-\d{2}&to=/);
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar hoy' }));
    await waitFor(() => expect(request.mock.calls.some(call => /from=(\d{4}-\d{2}-\d{2})&to=\1/.test(String(call[0])))).toBe(true));
  });

  it('lets the admin save the branch capacity and reloads the occupancy', async () => {
    let capacity = 50;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        capacity = (JSON.parse(String(init.body)) as { gym_capacity: number }).gym_capacity;
        return new Response(JSON.stringify({ branch_id: 'b', gym_capacity: capacity }), { status: 200 });
      }
      return new Response(JSON.stringify({ ...data, gym_capacity: capacity, live_occupancy_percent: Math.round(500 / capacity) }), { status: 200 });
    });
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    const input = await screen.findByLabelText('Capacidad del gimnasio (personas)');
    expect(input).toHaveValue(50);
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar capacidad' }));
    expect(await screen.findByText('25% aforo')).toBeVisible();
    const put = request.mock.calls.find(call => call[1]?.method === 'PUT');
    expect(put?.[0]).toBe('/api/v1/owner/attendance/capacity');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ branch_id: 'b', gym_capacity: 20 });
  });

  it('reports a failed capacity save and keeps the stored value', async () => {
    const request = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'PUT' ? new Response(null, { status: 422 }) : new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('Capacidad del gimnasio (personas)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar capacidad' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo guardar la capacidad');
    expect(screen.getByText('10% aforo')).toBeVisible();
  });

  it('does not send an invalid or unchanged capacity', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => new Response(JSON.stringify(data)));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    const input = await screen.findByLabelText('Capacidad del gimnasio (personas)');
    const save = screen.getByRole('button', { name: 'Guardar capacidad' });
    expect(save).toBeDisabled();
    for (const value of ['', '0', '-1', '1.5', '100001']) {
      fireEvent.change(input, { target: { value } });
      expect(save).toBeDisabled();
      fireEvent.click(save);
    }
    expect(request.mock.calls.every(call => call[1]?.method !== 'PUT')).toBe(true);
    expect(screen.getByText('10% aforo')).toBeVisible();
  });

  it('reports request failures', async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la afluencia');
  });

  it('does not show a capacity editor if the response belongs to a different branch', async () => {
    const request = vi.fn(async (_path: string) => Response.json(data));
    render(<MemoryRouter initialEntries={['/owner/attendance?branch_id=norte']}><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('no corresponde a la sucursal seleccionada');
    expect(screen.queryByRole('button', { name: 'Guardar capacidad' })).not.toBeInTheDocument();
    expect(request.mock.calls.every(([path]) => path.includes('branch_id=norte'))).toBe(true);
  });

  it('ignores a late response from the previous branch when choosing the capacity save target', async () => {
    let resolvePrevious!: (response: Response) => void;
    const previous = new Promise<Response>(resolve => { resolvePrevious = resolve; });
    const capacity = { b: 50, norte: 25 };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { branch_id: keyof typeof capacity; gym_capacity: number };
        capacity[body.branch_id] = body.gym_capacity;
        return Response.json(body);
      }
      if (!path.includes('branch_id=norte')) return previous;
      return Response.json({ ...data, period: { ...data.period, branch_id: 'norte' }, gym_capacity: capacity.norte,
        live_occupancy_percent: Math.round(500 / capacity.norte) });
    });
    render(<MemoryRouter initialEntries={['/owner/attendance?branch_id=b']}>
      <Link to="/owner/attendance?branch_id=norte">Sucursal Norte</Link>
      <AttendanceAnalytics apiRequest={request} />
    </MemoryRouter>);
    await waitFor(() => expect(request.mock.calls[0]?.[0]).toContain('branch_id=b'));
    expect(screen.queryByRole('button', { name: 'Guardar capacidad' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Sucursal Norte' }));
    expect(await screen.findByLabelText('Capacidad del gimnasio (personas)')).toHaveValue(25);
    await act(async () => { resolvePrevious(Response.json(data)); });
    const input = screen.getByLabelText('Capacidad del gimnasio (personas)');
    expect(input).toHaveValue(25);
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar capacidad' }));
    expect(await screen.findByText('25% aforo')).toBeVisible();
    expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([, init]) =>
      JSON.parse(String(init?.body)))).toEqual([{ branch_id: 'norte', gym_capacity: 20 }]);
    expect(capacity).toEqual({ b: 50, norte: 20 });
  });

  it('computes the range from the branch business date, not UTC', () => {
    const instant = new Date('2026-11-02T02:00:00Z');
    expect(attendanceRange('today', 'America/Mexico_City', instant)).toEqual({ from: '2026-11-01', to: '2026-11-01' });
    expect(attendanceRange('week', 'UTC', instant)).toEqual({ from: '2026-10-27', to: '2026-11-02' });
    expect(attendanceRange('month', 'America/Mexico_City', instant)).toEqual({ from: '2026-10-03', to: '2026-11-01' });
  });
});
