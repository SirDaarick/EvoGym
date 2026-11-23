import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DevolucionesModal } from './DevolucionesModal';
import { renderWithQuery } from '@/test/renderWithQuery';

it.each(['card', 'transfer'])('defaults to the original card method and allows recording a %s refund', async payout => {
  const bodies: Array<Record<string, unknown>> = [];
  const request = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes('/eligible-product-returns')) {
      return new Response(JSON.stringify([{
        order_item_id: 'item-1', order_id: 'order-1', product_id: 'prod-1', product_name: 'Water', quantity: 1,
        unit_amount_minor: 500, line_total_minor: 500, original_payment_method: 'card', created_at: '2026-10-31T01:00:00Z',
      }]));
    }
    if (path.startsWith('/api/v1/members')) {
      return new Response(JSON.stringify({ items: [{ id: 'm-1', full_name: 'John Doe', phone: '5551234' }] }));
    }
    if (path.endsWith('/product-returns')) {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: 'refund-1', amount_minor: 500, payout_method: 'card' }), { status: 201 });
    }
    throw new Error(path);
  });

  const onClose = vi.fn();
  renderWithQuery(<DevolucionesModal isOpen onClose={onClose} onSuccess={() => {}} apiRequest={request} registerId="reg-1" />);
  await userEvent.type(screen.getByPlaceholderText(/Buscar cliente/), 'John');
  expect(await screen.findByRole('option', { name: /John Doe/ })).toBeVisible();
  const memberRequests = request.mock.calls.filter(([path]) => path.startsWith('/api/v1/members'));
  expect(memberRequests.map(([path]) => path)).toEqual(['/api/v1/members?page=1&limit=100']);
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('option', { name: /John Doe/ })).not.toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(await screen.findByRole('combobox', { name: 'Buscar cliente' })).toHaveValue('John Doe');
  await userEvent.click(await screen.findByRole('radio', { name: /Seleccionar Water/ }));
  await userEvent.click(screen.getByRole('button', { name: /^Continuar/ }));

  const method = screen.getByLabelText('Método de devolución');
  expect(method).toHaveValue('card');
  await userEvent.selectOptions(method, payout);
  if (payout === 'transfer') expect(screen.getByText(/Registra la devolución solo después de enviar/)).toBeVisible();

  await userEvent.type(screen.getByPlaceholderText(/Ej\. Producto/), 'Defective product');
  await userEvent.click(screen.getByRole('button', { name: /Confirmar devoluci/ }));
  await vi.waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0].payout_method).toBe(payout);
});
