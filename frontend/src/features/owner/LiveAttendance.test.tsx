import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AttendanceAnalytics } from './AttendanceAnalytics';
import { attendanceRange } from './LiveAttendance';

const hourly = Array.from({ length: 24 }, (_, hour) => ({
  hour, hour_label: `${String(hour).padStart(2, '0')}:00`, time_range: `${hour}-${hour + 1}`,
  raw_visits: hour === 7 ? 4 : 0, is_peak: hour === 7,
}));
const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'].map((day_name, day_index) => ({
  day_index, day_name, short_name: day_name.slice(0, 3), raw_visits: day_index === 1 ? 4 : 0,
  percent: day_index === 1 ? 100 : 0, is_busiest: day_index === 1,
}));
const data = {
  period: { from: '2026-10-29', to: '2026-11-04', branch_id: 'b', timezone: 'America/Mexico_City' },
  total_check_ins: 4, member_check_ins: 3,
  class_sample_check_ins: 1, peak_hour: { hour: 7, label: '07:00', visits: 4 },
  busiest_day: { day_index: 1, day_name: 'Martes', visits: 4, percent: 100 }, hourly_bins: hourly, day_of_week_bins: days,
};

describe('live attendance', () => {
  it('renders registered visits and nothing that would need member exits', async () => {
    localStorage.clear();
    const request = vi.fn(async (_path: string) => new Response(JSON.stringify(data), { status: 200 }));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('article', { name: 'Total de visitas' })).toHaveTextContent('4');
    expect(screen.getByRole('article', { name: 'Hora pico' })).toHaveTextContent('07:00');
    expect(screen.getByRole('article', { name: 'Día con más gente' })).toHaveTextContent('Martes');
    expect(screen.queryByText(/aforo|ocupación|capacidad|en sala|hora valle/i)).toBeNull();
    expect(screen.queryByText('Duración promedio')).toBeNull();
    expect(String(request.mock.calls[0]?.[0])).toMatch(/from=\d{4}-\d{2}-\d{2}&to=/);
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar hoy' }));
    await waitFor(() => expect(request.mock.calls.some(call => /from=(\d{4}-\d{2}-\d{2})&to=\1/.test(String(call[0])))).toBe(true));
  });

  it('reports request failures', async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    render(<MemoryRouter><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las visitas');
  });

  it('shows no numbers if the response belongs to a different branch', async () => {
    const request = vi.fn(async (_path: string) => Response.json(data));
    render(<MemoryRouter initialEntries={['/owner/attendance?branch_id=norte']}><AttendanceAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar las visitas de esta sucursal');
    expect(screen.queryByText('Total de visitas')).not.toBeInTheDocument();
    expect(request.mock.calls.every(([path]) => path.includes('branch_id=norte'))).toBe(true);
  });

  it('ignores a late response from the previous branch', async () => {
    let resolvePrevious!: (response: Response) => void;
    const previous = new Promise<Response>(resolve => { resolvePrevious = resolve; });
    const request = vi.fn(async (path: string) => path.includes('branch_id=norte')
      ? Response.json({ ...data, total_check_ins: 25, period: { ...data.period, branch_id: 'norte' } }) : previous);
    render(<MemoryRouter initialEntries={['/owner/attendance?branch_id=b']}>
      <Link to="/owner/attendance?branch_id=norte">Sucursal Norte</Link>
      <AttendanceAnalytics apiRequest={request} />
    </MemoryRouter>);
    await waitFor(() => expect(request.mock.calls[0]?.[0]).toContain('branch_id=b'));
    fireEvent.click(screen.getByRole('link', { name: 'Sucursal Norte' }));
    expect(await screen.findByRole('article', { name: 'Total de visitas' })).toHaveTextContent('25');
    await act(async () => { resolvePrevious(Response.json(data)); });
    expect(screen.getByRole('article', { name: 'Total de visitas' })).toHaveTextContent('25');
  });

  it('computes the range from the branch business date, not UTC', () => {
    const instant = new Date('2026-11-02T02:00:00Z');
    expect(attendanceRange('today', 'America/Mexico_City', instant)).toEqual({ from: '2026-11-01', to: '2026-11-01' });
    expect(attendanceRange('week', 'UTC', instant)).toEqual({ from: '2026-10-27', to: '2026-11-02' });
    expect(attendanceRange('month', 'America/Mexico_City', instant)).toEqual({ from: '2026-10-03', to: '2026-11-01' });
  });
});
