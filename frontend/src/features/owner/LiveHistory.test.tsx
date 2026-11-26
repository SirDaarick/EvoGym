import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { History } from './History';

const item = (id: string, over = {}) => ({
  id, occurred_at: '2026-10-01T15:00:00Z', category: 'membership', branch_id: 'b1', shift_id: null, description: `Mov ${id}`,
  detail: 'Detalle', status: 'confirmed', amount_minor: 50000, method: 'cash', actor_id: 'a', actor_name: 'Ana',
  member_id: null, member_name: null, ...over,
});
const period = { from: '2026-10-01', to: '2026-10-02', timezone: 'America/Mexico_City' };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('live history', () => {
  it.each([
    ['Aceptar', 'Confirmar importe recibido', { status: 'confirmed', received_amount_minor: 2500 }],
    ['Rechazar', 'Confirmar rechazo', { status: 'rejected' }],
  ])('can %s a pending rental transfer without marking the full amount as confirmed', async (action, confirm, body) => {
    const payment = { item_type: 'pending_transfer', source_event_id: 'rent-pay', source_event_at: '2026-01-02T15:00:00Z',
      member_name: 'Socio de renta', member_number: '101', branch_name: 'Centro', order_id: null, rental_id: 'locker-1',
      amount_minor: 5000, status: 'pending' };
    let items = [payment];
    const post = vi.fn();
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/rentals/receivables/rent-pay/review') {
        post(JSON.parse(String(init?.body)), new Headers(init?.headers).get('Idempotency-Key'));
        items = [];
        return json({ payment_id: 'rent-pay', rental_id: 'locker-1', status: body.status });
      }
      return json({ items });
    });
    render(<MemoryRouter initialEntries={['/owner/history?view=pending-transfers']}><History apiRequest={request} /></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: action }));
    const dialog = screen.getByRole('dialog');
    if (action === 'Aceptar') {
      fireEvent.change(within(dialog).getByLabelText('Monto recibido (MXN)'), { target: { value: '25.00' } });
      expect(within(dialog).getByText(/\$25\.00 MXN quedarán por cobrar/)).toBeVisible();
    } else {
      expect(within(dialog).getByText(/\$50\.00 MXN quedarán por cobrar/)).toBeVisible();
    }
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
    await waitFor(() => expect(screen.queryByText(/Socio de renta/)).not.toBeInTheDocument());
    expect(post).toHaveBeenCalledExactlyOnceWith(body, expect.stringMatching(/^tx-review-/));
  });

  it('opens the pending-transfer filter from the URL without a date limit or unrelated debts', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/admin/pending-money?branch_id=b1') return json({
        items: [
          { item_type: 'pending_transfer', source_event_id: 'payment-01', source_event_at: '2026-01-02T15:00:00Z',
            member_name: 'Socio con transferencia', member_number: '101', branch_name: 'Centro', order_id: 'order-01',
            amount_minor: 5000, status: 'under_review', order_kind: 'product', transfer_reference: 'SPEI-PRODUCTO' },
          { item_type: 'membership_debt', source_event_id: 'debt-01', member_name: 'Socio con adeudo', amount_minor: 8000 },
        ], total_items: 2, total_pending_minor: 13000,
      });
      return json({ period, items: [item('p1')], next_cursor: null });
    });
    render(<MemoryRouter initialEntries={['/owner/history?view=pending-transfers&branch_id=b1']}><History apiRequest={request} /></MemoryRouter>);

    const filter = screen.getByRole('checkbox', { name: 'Solo transferencias pendientes' });
    expect(filter).toBeChecked();
    expect(await screen.findByText(/Socio con transferencia/)).toBeVisible();
    expect(screen.getByText('Referencia bancaria: SPEI-PRODUCTO')).toBeVisible();
    expect(screen.getByText('$50.00 MXN')).toBeVisible();
    expect(screen.queryByText(/Socio con adeudo|Mov p1/)).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/v1/admin/pending-money?branch_id=b1', expect.any(Object));
    fireEvent.click(filter);
    expect(await screen.findByText('Mov p1')).toBeVisible();
  });

  it('loads, paginates by cursor and filters', async () => {
    const request = vi.fn(async (path: string) => {
      const url = new URL(path, 'http://x');
      if (url.searchParams.get('cursor') === 'c1') return json({ period, items: [item('p2')], next_cursor: null });
      if (url.searchParams.get('category') === 'shift') return json({ period, items: [], next_cursor: null });
      return json({ period, items: [item('p1')], next_cursor: 'c1' });
    });
    render(<MemoryRouter><History apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByText('Mov p1')).toBeVisible();
    const count = screen.getByRole('article', { name: 'Movimientos cargados' });
    expect(within(count).getByText('1')).toBeVisible();
    expect(within(count).getByText(/Hay más movimientos disponibles/)).toBeVisible();
    expect(String(request.mock.calls[0][0])).not.toContain('from=');
    expect(screen.getByLabelText('Desde')).toHaveValue('2026-10-01');
    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));
    expect(await screen.findByText('Mov p2')).toBeVisible();
    expect(within(count).getByText('2')).toBeVisible();
    expect(within(count).queryByText(/Hay más movimientos disponibles/)).not.toBeInTheDocument();
    expect(screen.getByText('Mov p1')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cargar más' })).not.toBeInTheDocument();
    const loadMoreCall = new URL(String(request.mock.calls[1][0]), 'http://x');
    expect(loadMoreCall.searchParams.get('cursor')).toBe('c1');
    expect(loadMoreCall.searchParams.get('from')).toBe('2026-10-01');
    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'shift' } });
    expect(await screen.findByText('Sin movimientos para estos filtros')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Método'), { target: { value: 'card' } });
    await waitFor(() => expect(request.mock.calls.some(call => String(call[0]).includes('method=card'))).toBe(true));
  });

  it('reports failures and invalid periods', async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    render(<MemoryRouter><History apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el historial');
    expect(screen.queryByRole('article', { name: 'Movimientos cargados' })).not.toBeInTheDocument();
  });

  it('does not query for an invalid period', async () => {
    const request = vi.fn(async () => json({ period, items: [item('p1')], next_cursor: null }));
    render(<MemoryRouter><History apiRequest={request} /></MemoryRouter>);
    await screen.findByText('Mov p1');
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-09-01' } });
    expect(screen.getByText(/Selecciona fechas válidas/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
