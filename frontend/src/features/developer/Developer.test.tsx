import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { SystemStatus } from '../../api/developerApi';
import { watchBrowserErrors } from '../support/browserErrors';
import { ReportProblem } from '../support/ReportProblem';
import { Developer, trafficPoints } from './Developer';

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const STATUS: SystemStatus = {
  generated_at: '2026-12-19T15:00:00Z',
  uptime: { percent: 99.5, minutes_down: 7, started_at: '2026-12-19T01:00:00Z', last_seen_at: '2026-12-19T15:00:00Z',
    outages: [{ from: '2026-12-19T00:53:00Z', to: '2026-12-19T01:00:00Z', minutes: 7 }] },
  traffic: { requests: 120, failed: 2, average_ms: 40, p95_ms: 1500, hourly: [{ hour: '2026-12-19T14:00:00Z', requests: 120, failed: 2, average_ms: 40 }],
    slowest: [{ method: 'GET', route: '/api/v1/owner/overview', requests: 3, failed: 0, average_ms: 900, p95_ms: 1500, max_ms: 1600 }], busiest: [] },
  resources: { now: { load_percent: 20, memory_percent: 55, disk_percent: 30, process_memory_mb: 180, database_mb: 25, database_connections: 4, database_ping_ms: 2 } },
  tables: [], ai: [{ day: '2026-12-19', model: 'google/gemini', calls: 4, failures: 1, prompt_tokens: 900, completion_tokens: 100 }],
  errors: [{ id: 'abc', source: 'server', kind: 'ValueError', location: 'POST /api/v1/sales', trace: 'sales.py:10', occurrences: 2,
    first_seen_at: '2026-12-19T14:00:00Z', last_seen_at: '2026-12-19T14:30:00Z', last_request_id: 'req-1', resolved_at: null }],
  reports_open: 1, services: [{ name: 'WhatsApp', configured: false }],
};
const REPORT = { id: 'r1', created_at: '2026-12-19T14:00:00Z', reporter: 'Persona de prueba', reporter_role: 'reception', branch: 'Centro',
  kind: 'error', page: '/reception/home', description: 'No puedo cobrar', browser: 'Synthetic', status: 'new', reply: null };

describe('Developer monitor', () => {
  it('shows the state of the system and follows the chosen period', async () => {
    const request = vi.fn(async () => json(STATUS));
    render(<Developer request={request} />);
    expect(await screen.findByRole('article', { name: 'Tiempo en línea' })).toHaveTextContent('99.5%7 min sin servicio');
    expect(screen.getByRole('article', { name: 'Velocidad' })).toHaveTextContent('1.5 s');
    expect(screen.getByRole('article', { name: 'Por atender' })).toHaveTextContent('1 errores · 1 reportes');
    expect(screen.getByText('1,000 tokens')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '7 días' }));
    await waitFor(() => expect(request).toHaveBeenLastCalledWith('/api/v1/developer/status?hours=168', expect.anything()));
  });

  it('resolves an error and answers a report', async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => init?.method === 'PATCH' ? json(null, 204)
      : json(path.includes('/reports') ? { reports: [REPORT] } : STATUS));
    render(<Developer request={request} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Errores (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar resuelto' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/developer/errors/abc', expect.objectContaining({ body: '{"resolved":true}' })));

    fireEvent.click(screen.getByRole('tab', { name: 'Reportes (1)' }));
    expect(await screen.findByText('No puedo cobrar')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'resolved' } });
    fireEvent.change(screen.getByLabelText('Respuesta para la persona'), { target: { value: 'Ya quedó' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/ya puede ver tu respuesta/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/v1/developer/reports/r1', expect.objectContaining({ body: '{"status":"resolved","reply":"Ya quedó"}' }));
  });

  it('groups long periods by day and weighs the average by requests', () => {
    const rows = [['2026-12-18T15:00:00', 1, 100], ['2026-12-18T16:00:00', 3, 20], ['2026-12-19T15:00:00', 5, 10]]
      .map(([hour, requests, average]) => ({ hour: new Date(hour as string).toISOString(), requests: requests as number, failed: 0, average_ms: average as number }));
    expect(trafficPoints(rows, true).map(point => [point.requests, point.averageMs])).toEqual([[4, 40], [5, 10]]);
    const hourly = trafficPoints(rows, false);
    expect(hourly).toHaveLength(25); // quiet hours are zeros, not gaps
    expect(hourly.filter(point => point.requests)).toHaveLength(3);
  });
});

describe('Problem reports', () => {
  it('requires a description and sends the current screen', async () => {
    const request = vi.fn(async (_path: string, init?: RequestInit) => init?.method === 'POST' ? json({ id: 'r1', status: 'new' }, 201)
      : json({ reports: [{ id: 'r0', created_at: '2026-12-01T00:00:00Z', description: 'Anterior', status: 'resolved', reply: 'Listo, ya funciona' }] }));
    render(<ReportProblem request={request} page="/reception/home" onClose={() => {}} />);
    expect(await screen.findByText(/Listo, ya funciona/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(screen.getByText(/escribe al menos 5 letras/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Cuéntanos qué hacías y qué pasó'), { target: { value: 'No puedo cobrar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar reporte' }));
    expect(await screen.findByText(/recibimos tu reporte/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/v1/problems', expect.objectContaining({
      body: JSON.stringify({ kind: 'error', page: '/reception/home', description: 'No puedo cobrar' }) }));
  });

  it('sends each screen error once and never its message', () => {
    const request = vi.fn(async () => json(null, 204));
    const stop = watchBrowserErrors(request);
    const failure = new TypeError('phone 5550001111');
    const fail = (reason: Error) => window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));
    fail(failure);
    fail(failure);
    fail(Object.assign(new Error('x'), { name: 'HttpError' })); // Already shown to the person and counted on the server.
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(request.mock.calls)).not.toContain('5550001111');
    expect(JSON.stringify(request.mock.calls)).toContain('TypeError');
    stop();
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new RangeError('x') }));
    expect(request).toHaveBeenCalledTimes(1);
  });
});
