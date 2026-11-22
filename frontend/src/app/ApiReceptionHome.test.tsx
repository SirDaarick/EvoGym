import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery as render } from '@/test/renderWithQuery';
import { ApiReceptionHome } from './ApiReceptionHome';

describe('live reception cash checkout', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it.each(['cash', 'card'] as const)('sells scoop inventory through the supplement modal with %s', async method => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [
        { product_id: 'bottle', name: 'Bottle', unit: 'piece', price_minor: 5000, quantity: 2, initialized: true, is_active: true },
        { product_id: 'scoop', name: 'Protein scoop', unit: 'scoop', price_minor: 500, quantity: 30, initialized: true, is_active: true },
      ], total: 2 }));
      if (path.endsWith('/card-intent')) return new Response(JSON.stringify({ payment_intent_id: 'point', device_id: 'terminal', status: 'OPEN', amount_minor: 500 }));
      if (path.endsWith('/card-intent/point')) return new Response(JSON.stringify({ payment_intent_id: 'point', status: 'PROCESSED', amount_minor: 500 }));
      if (path.endsWith('/product-sales/card')) return new Response(JSON.stringify({ order: { id: 'order', total_minor: 500 }, items: [], payment: { id: 'payment', method: 'card', status: 'confirmed', amount_minor: 500 } }), { status: 201 });
      if (path.endsWith('/product-sales/resolve')) return new Response(JSON.stringify({ status: 'completed', order_id: 'order', total_minor: 500 }));
      if (path.endsWith('/product-sales')) return new Response(JSON.stringify({ order: { id: 'order', total_minor: 500 }, items: [], payment: { id: 'payment', method: 'cash', status: 'confirmed', amount_minor: 500 } }), { status: 201 });
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    expect(await screen.findByRole('button', { name: 'Seleccionar Bottle' }, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Seleccionar Protein scoop' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Suplementos' }));
    expect(await screen.findByText('~30 scoops disponibles', {}, { timeout: 5000 })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar Protein scoop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Revisar cobro' }));
    await userEvent.click(screen.getByRole('radio', { name: method === 'cash' ? 'Efectivo' : 'Tarjeta' }));
    await userEvent.click(screen.getByRole('button', { name: method === 'cash' ? 'Realizar cobro' : 'Cobrar con Tarjeta' }));
    expect(await screen.findByText(method === 'cash' ? 'Compra registrada.' : 'Compra con tarjeta registrada.', {}, { timeout: 5000 })).toBeVisible();
    expect(request.mock.calls.some(([path]) => path.endsWith(method === 'cash' ? '/product-sales' : '/product-sales/card'))).toBe(true);
  }, 15000);

  it('opens live cash contributions for the selected register', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path === '/api/v1/registers/register/cash-contributions') return new Response(JSON.stringify({ items: [], total_minor: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    const button = await screen.findByRole('button', { name: 'Extra' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Registrar Extra' })).toBeInTheDocument();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/registers/register/cash-contributions', undefined));
  });

  it('opens live expenses for the selected register', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path === '/api/v1/registers/register/expenses') return new Response(JSON.stringify({ items: [], total_minor: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    const button = await screen.findByRole('button', { name: 'Gasto' });
    await vi.waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(await screen.findByRole('dialog', { name: 'Registrar Gasto' })).toBeInTheDocument();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/registers/register/expenses', undefined));
  });

  it('allows cash sales without an open shift and asks for the first shift when required', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: false }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      if (path.endsWith('/product-sales/resolve')) return new Response(JSON.stringify({ status: 'cancelled' }));
      if (path.endsWith('/product-sales')) return new Response(JSON.stringify({ error: { code: 'first_shift_required' } }), { status: 409 });
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Revisar cobro' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Realizar cobro' }));
    expect(await screen.findByText(/Abre el primer turno/)).toBeVisible();
    expect(sessionStorage.getItem('evogym:product-sale:actor')).toBeNull();
  }, 15000);

  it('distinguishes same-named registers by branch in the header selector', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([
        { id: 'a', branch_id: 'a', code: 'front', name: 'Caja', status: 'active', has_open_shift: true },
        { id: 'b', branch_id: 'b', code: 'front', name: 'Caja', status: 'active', has_open_shift: true },
      ]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'a', name: 'Norte' }, { id: 'b', name: 'Sur' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      throw new Error(path);
    });
    render(<><div id="reception-register-slot" /><ApiReceptionHome request={request} actorId="actor" /></>);
    const slot = document.getElementById('reception-register-slot')!;
    expect(await within(slot).findByRole('option', { name: 'Norte · Caja · front' })).toBeVisible();
    expect(within(slot).getByRole('option', { name: 'Sur · Caja · front' })).toBeVisible();
    expect(within(slot).getByLabelText('Caja')).toHaveValue('');
  });

  it('hides the register selector and auto-selects when only one register exists', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      throw new Error(path);
    });
    render(<><div id="reception-register-slot" /><ApiReceptionHome request={request} actorId="actor" /></>);
    expect(await screen.findByRole('button', { name: 'Seleccionar Water' }, { timeout: 5000 })).toBeVisible();
    expect(screen.queryByLabelText('Caja')).not.toBeInTheDocument();
  });

  it('resets the cart when the header register changes', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([
        { id: 'a', branch_id: 'a', code: 'front', name: 'Caja', status: 'active', has_open_shift: true },
        { id: 'b', branch_id: 'b', code: 'front', name: 'Caja', status: 'active', has_open_shift: true },
      ]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'a', name: 'Norte' }, { id: 'b', name: 'Sur' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      throw new Error(path);
    });
    render(<><div id="reception-register-slot" /><ApiReceptionHome request={request} actorId="actor" /></>);
    const slot = document.getElementById('reception-register-slot')!;
    await userEvent.selectOptions(await within(slot).findByLabelText('Caja'), 'a');
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }, { timeout: 5000 }));
    expect(screen.queryByText('Sin productos seleccionados.')).not.toBeInTheDocument();
    await userEvent.selectOptions(within(slot).getByLabelText('Caja'), 'b');
    expect(await screen.findByText('Sin productos seleccionados.')).toBeVisible();
  });

  it('adjusts the current purchase with the square product controls and stock bounds', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }, { timeout: 5000 }));
    const cart = document.querySelector('.cart-lines') as HTMLElement;
    expect(within(cart).getByLabelText('Cantidad de Water en carrito')).toHaveTextContent('1');
    const row = cart.querySelector('.cart-line-row') as HTMLElement;
    const info = row.querySelector('.cart-line-info') as HTMLElement;
    const total = row.querySelector('.cart-line-total') as HTMLElement;
    const controls = within(row).getByLabelText('Cantidad de Water en carrito').closest('.quantity-controls') as HTMLElement;
    expect(row.lastElementChild).toBe(controls);
    expect(info.compareDocumentPosition(controls) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(total).toHaveTextContent('$5.00');
    await userEvent.click(within(cart).getByRole('button', { name: 'Aumentar Water en carrito' }));
    expect(within(cart).getByLabelText('Cantidad de Water en carrito')).toHaveTextContent('2');
    for (let index = 0; index < 10; index += 1) await userEvent.click(within(cart).getByRole('button', { name: 'Aumentar Water en carrito' }));
    expect(within(cart).getByLabelText('Cantidad de Water en carrito')).toHaveTextContent('5');
    await userEvent.click(within(cart).getByRole('button', { name: 'Disminuir Water en carrito' }));
    expect(within(cart).getByLabelText('Cantidad de Water en carrito')).toHaveTextContent('4');
    await userEvent.click(within(cart).getByRole('button', { name: 'Quitar Water en carrito' }));
    expect(screen.getByText('Sin productos seleccionados.')).toBeVisible();
  });

  it('searches members in an animated list and clears the assignment inline', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      if (path.startsWith('/api/v1/members?')) return new Response(JSON.stringify({ items: [{ id: 'm-1', full_name: 'John Doe', phone: '555' }], total: 1, page: 1, limit: 20, pages: 1 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }, { timeout: 5000 }));
    await userEvent.type(screen.getByRole('combobox', { name: 'Asignar socio' }), 'John');
    expect(await screen.findByRole('listbox', { name: 'Resultados de socios' }, { timeout: 5000 })).toBeVisible();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Asignar socio')).toHaveValue('John Doe');
    const clear = screen.getByRole('button', { name: 'Desasignar socio' });
    expect(clear).toHaveTextContent('×');
    await userEvent.click(clear);
    expect(screen.getByLabelText('Asignar socio')).toHaveValue('');
  });

  it('renders one reception heading hierarchy without duplicated catalog guidance', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    const title = await screen.findByRole('heading', { level: 1, name: 'Inicio recepción' });
    expect(title).toHaveClass('eyebrow');
    const heading = within(title.closest('header')!);
    expect(heading.getByRole('heading', { level: 2, name: 'Productos disponibles' })).toBeVisible();
    const hint = 'Selecciona productos y ajusta las cantidades antes de revisar el cobro.';
    expect(heading.getByText(hint)).toBeVisible();
    expect(screen.getAllByText(hint)).toHaveLength(1);
    expect(screen.queryByText('Socios y ventas, a un paso.')).not.toBeInTheDocument();
  });

  it('keeps all seven operational actions in one toolbar above both checkout columns', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    const toolbar = await screen.findByRole('group', { name: 'Acciones operativas rápidas' });
    const actions = within(toolbar).getAllByRole('button');
    expect(actions.map(action => action.textContent?.trim())).toEqual(['Gasto', 'Extra', 'Guantes', 'Suplementos', 'Casilleros', 'Devoluciones', 'Merma']);
    for (const action of actions) expect(action).toHaveClass('shortcut-clay-btn');
    expect(toolbar.closest('.reception-products-column')).toBeNull();
    expect(toolbar.closest('.reception-current-purchase-slot')).toBeNull();
    const checkout = document.querySelector('.reception-checkout') as HTMLElement;
    expect(toolbar.compareDocumentPosition(checkout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(toolbar).getByRole('button', { name: 'Merma' })).toBeDisabled();
    expect(within(document.querySelector('.product-catalog-panel') as HTMLElement).queryByRole('button', { name: 'Devoluciones' })).toBeNull();
  });

  it.each([403, 409])('unlocks a first-attempt %s rejection so the cart can be corrected', async status => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      if (path.endsWith('/product-sales/resolve')) return new Response(JSON.stringify({ status: 'cancelled' }));
      if (path.endsWith('/product-sales')) return new Response(JSON.stringify({ error: { code: 'product_sale_rejected' } }), { status });
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Revisar cobro' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Realizar cobro' }));
    expect(await screen.findByText(/La compra fue rechazada/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reintentar compra pendiente' })).toBeNull();
    expect(sessionStorage.getItem('evogym:product-sale:actor')).toBeNull();
  }, 15000);

  it('completes a live card sale via Point terminal integration', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [{ product_id: 'product', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      if (path.endsWith('/card-intent')) return new Response(JSON.stringify({
        id: 'intent-point-123',
        payment_intent_id: 'intent-point-123',
        device_id: 'POINT-001',
        status: 'OPEN',
        amount_minor: 500,
      }), { status: 201 });
      if (path.includes('/card-intent/intent-point-123')) return new Response(JSON.stringify({
        id: 'intent-point-123',
        payment_intent_id: 'intent-point-123',
        device_id: 'POINT-001',
        status: 'PROCESSED',
        amount_minor: 500,
      }));
      if (path.endsWith('/product-sales/card')) return new Response(JSON.stringify({
        order: {
          id: 'order-123',
          register_id: 'register',
          total_minor: 500,
        },
        items: [
          { id: 'item-1', product_id: 'product', quantity: 1, line_total_minor: 500 },
        ],
        payment: {
          id: 'pay-123',
          order_id: 'order-123',
          method: 'card',
          status: 'confirmed',
          amount_minor: 500,
          terminal_id: 'POINT-001',
          mp_payment_intent_id: 'intent-point-123',
        },
      }), { status: 201 });
      if (path.endsWith('/product-sales/resolve')) return new Response(JSON.stringify({
        status: 'completed',
        order_id: 'order-123',
        total_minor: 500,
      }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Seleccionar Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Revisar cobro' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Tarjeta' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cobrar con Tarjeta' }));
    expect(await screen.findByText('Compra con tarjeta registrada.', {}, { timeout: 4000 })).toBeVisible();
    expect(request.mock.calls.some(([path]) => path.endsWith('/card-intent'))).toBe(true);
    expect(request.mock.calls.some(([path]) => path.endsWith('/product-sales/card'))).toBe(true);
    expect(sessionStorage.getItem('evogym:product-sale:actor')).toBeNull();
  }, 15000);

  it('preserves an uncertain sale without retrying into a different shift', async () => {
    sessionStorage.setItem('evogym:product-sale:actor', JSON.stringify({ key: 'saved', registerId: 'register', payload: {
      member_id: null, items: [{ product_id: 'product', quantity: 1 }], expected_total_minor: 500,
    } }));
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active', has_open_shift: false }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    expect(await screen.findByText(/compra está pendiente de confirmación/)).toBeVisible();
    expect(request.mock.calls.some(([path]) => path.endsWith('/product-sales'))).toBe(false);
    expect(sessionStorage.getItem('evogym:product-sale:actor')).not.toBeNull();
  });

  it.each(['completed', 'cancelled'])('resolves a pending %s intent without creating another sale', async status => {
    const saved = { key: 'saved', registerId: 'register', payload: {
      member_id: null, items: [{ product_id: 'product', quantity: 1 }], expected_total_minor: 500,
    } };
    sessionStorage.setItem('evogym:product-sale:actor', JSON.stringify(saved));
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path.endsWith('/product-sale-intent')) return new Response('{}');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active' }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path.endsWith('/product-sales/resolve')) return new Response(JSON.stringify({ status, order_id: 'order', total_minor: 500 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resolver compra pendiente' }));
    expect(await screen.findByText(status === 'completed' ? 'Compra registrada.' : 'La compra no se registró y fue cancelada.')).toBeVisible();
    expect(sessionStorage.getItem('evogym:product-sale:actor')).toBeNull();
    expect(request.mock.calls.some(([path]) => path.endsWith('/product-sales'))).toBe(false);
  });

  it('recovers an unresolved server intent in a fresh tab', async () => {
    const saved = { key: 'remote', registerId: 'register', payload: {
      member_id: null, items: [{ product_id: 'product', quantity: 1 }], expected_total_minor: 500,
    } };
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response(JSON.stringify(saved));
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active' }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    expect(await screen.findByRole('button', { name: 'Resolver compra pendiente' })).toBeVisible();
    expect(screen.getByText(/Compra pendiente de confirmar/)).toBeVisible();
  });

  it('resolves a legacy tab intent before a different server intent without losing either', async () => {
    const payload = { member_id: null, items: [{ product_id: 'product', quantity: 1 }], expected_total_minor: 500 };
    sessionStorage.setItem('evogym:product-sale:actor', JSON.stringify({ key: 'legacy', registerId: 'register', payload }));
    const saved = { key: 'server', registerId: 'register', payload };
    let serverPending = true;
    const resolved: string[] = [];
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response(JSON.stringify(serverPending ? saved : null));
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'register', branch_id: 'branch', code: 'front', name: 'Front', status: 'active' }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path.endsWith('/product-sales/resolve')) {
        const key = (init?.headers as Record<string, string>)['Idempotency-Key'];
        resolved.push(key);
        if (key === 'server') serverPending = false;
        return new Response(JSON.stringify({ status: 'cancelled' }));
      }
      throw new Error(path);
    });
    render(<ApiReceptionHome request={request} actorId="actor" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Resolver compra pendiente' }));
    expect(await screen.findByRole('button', { name: 'Resolver compra pendiente' })).toBeVisible();
    expect(JSON.parse(sessionStorage.getItem('evogym:product-sale:actor')!).key).toBe('server');
    await userEvent.click(screen.getByRole('button', { name: 'Resolver compra pendiente' }));
    expect(await screen.findByText('La compra no se registró y fue cancelada.')).toBeVisible();
    expect(resolved).toEqual(['legacy', 'server']);
    expect(sessionStorage.getItem('evogym:product-sale:actor')).toBeNull();
  });

  it('opens devoluciones modal and submits a product return refreshing inventory', async () => {
    let inventoryFetchedCount = 0;
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'reg-1', branch_id: 'branch-1', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch-1', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) {
        inventoryFetchedCount++;
        return new Response(JSON.stringify({ items: [{ product_id: 'prod-1', name: 'Water', price_minor: 500, quantity: 5, initialized: true, is_active: true }], total: 1 }));
      }
      if (path.includes('/eligible-product-returns')) {
        return new Response(JSON.stringify([
          {
            order_item_id: 'item-1',
            order_id: 'order-1',
            product_id: 'prod-1',
            product_name: 'Water',
            quantity: 1,
            unit_amount_minor: 500,
            line_total_minor: 500,
            original_payment_method: 'cash',
            created_at: '2026-10-31T01:00:00Z',
          },
        ]));
      }
      if (path.startsWith('/api/v1/members')) {
        return new Response(JSON.stringify({ items: [{ id: 'm-1', full_name: 'John Doe', phone: '5551234' }] }));
      }
      if (path.endsWith('/product-returns')) {
        return new Response(JSON.stringify({
          id: 'refund-1',
          order_item_id: 'item-1',
          branch_id: 'branch-1',
          register_id: 'reg-1',
          shift_id: 'shift-1',
          financial_shift_id: 'shift-1',
          actor_id: 'actor',
          reason: 'Defective product',
          disposition: 'restock',
          payout_method: 'cash',
          amount_minor: 500,
          quantity: 1,
          idempotency_key: 'key',
          created_at: '2026-10-31T01:00:00Z',
        }), { status: 201 });
      }
      throw new Error(path);
    });

    render(<ApiReceptionHome request={request} actorId="actor" />);
    const devolucionesBtn = await screen.findByRole('button', { name: 'Devoluciones' });
    await vi.waitFor(() => expect(devolucionesBtn).toBeEnabled());
    await userEvent.click(devolucionesBtn);

    expect(await screen.findByRole('heading', { name: 'Registrar devolución' })).toBeVisible();

    const searchInput = screen.getByPlaceholderText(/Buscar cliente/);
    await userEvent.type(searchInput, 'John');

    const memberBtn = await screen.findByRole('option', { name: /John Doe/ });
    await userEvent.click(memberBtn);

    const itemRadio = await screen.findByRole('radio', { name: /Seleccionar Water/ });
    await userEvent.click(itemRadio);

    await userEvent.click(screen.getByRole('button', { name: 'Siguiente →' }));

    const reasonInput = screen.getByPlaceholderText(/Ej. Producto dañado/);
    await userEvent.type(reasonInput, 'Defective product');

    const initialFetchCount = inventoryFetchedCount;
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar devolución' }));

    expect(await screen.findByText(/Devolución registrada por \$5\.00 MXN/)).toBeVisible();
    expect(inventoryFetchedCount).toBeGreaterThan(initialFetchCount);
  });
it('opens guantes and casilleros modals from operational shortcuts in live mode', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') return new Response(JSON.stringify([{ id: 'reg-1', branch_id: 'branch-1', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch-1', name: 'Central' }]));
      if (path.startsWith('/api/v1/inventory/branches/')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path.includes('/api/v1/rentals/assets')) {
        return new Response(JSON.stringify({ items: [{ id: 'asset-1', branch_id: 'branch-1', kind: 'glove', code: '#01', color: 'Rojo', ounces: 12, price_minor: 2500, is_active: true, active_rental_id: null }], total: 1 }));
      }
      if (path.includes('/api/v1/rentals?')) {
        return new Response(JSON.stringify({ items: [], total: 0 }));
      }
      throw new Error(path);
    });

    render(<ApiReceptionHome request={request} actorId="actor" />);

    // Click Guantes shortcut
    const guantesBtn = await screen.findByRole('button', { name: /Guantes/ });
    await vi.waitFor(() => expect(guantesBtn).toBeEnabled());
    await userEvent.click(guantesBtn);

    expect(await screen.findByRole('heading', { name: 'Guantes' })).toBeVisible();

    // Close Guantes modal
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar modal de guantes' }));

    // Click Casilleros shortcut
    const casillerosBtn = await screen.findByRole('button', { name: /Casilleros/ });
    await vi.waitFor(() => expect(casillerosBtn).toBeEnabled());
    await userEvent.click(casillerosBtn);

    expect(await screen.findByRole('heading', { name: 'Casilleros' })).toBeVisible();
  });

  it('registers product merma through 2-step catalog modal, syncs quantities, and surfaces API errors', async () => {
    let inventoryFetchedCount = 0;
    let wasteAttempts = 0;
    const wasteRequests: Array<{ body: unknown; idempotencyKey: string | null }> = [];
    let currentWaterStock = 5;

    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/registers/product-sale-intent') return new Response('null');
      if (path === '/api/v1/registers') {
        return new Response(JSON.stringify([{ id: 'reg-1', branch_id: 'branch-1', code: 'front', name: 'Front', status: 'active', has_open_shift: true }]));
      }
      if (path === '/api/v1/inventory/branches') {
        return new Response(JSON.stringify([{ id: 'branch-1', code: 'MAIN', name: 'Central' }]));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/stock')) {
        inventoryFetchedCount += 1;
        return new Response(JSON.stringify({
          items: [
            {
              product_id: 'prod-1',
              code: 'P001',
              name: 'Water',
              category: 'Bebidas',
              price_minor: 1500,
              cost_minor: 800,
              is_active: true,
              unit: 'piece',
              initialized: true,
              opening_quantity: currentWaterStock,
              restocked_quantity: 0,
              waste_quantity: 0,
              quantity: currentWaterStock,
              initialized_at: '2026-10-31T00:00:00Z',
            },
            {
              product_id: 'prod-2',
              code: 'P002',
              name: 'Electrolyte',
              category: 'Bebidas',
              price_minor: 2500,
              cost_minor: 1200,
              is_active: true,
              unit: 'piece',
              initialized: true,
              opening_quantity: 4,
              restocked_quantity: 0,
              waste_quantity: 0,
              quantity: 4,
              initialized_at: '2026-10-31T00:00:00Z',
            },
          ],
          total: 2,
        }));
      }
      if (path === '/api/v1/inventory/branches/branch-1/waste' && init?.method === 'POST') {
        wasteAttempts += 1;
        const headers = init.headers as Record<string, string> | undefined;
        wasteRequests.push({
          body: JSON.parse(String(init.body ?? '{}')),
          idempotencyKey: headers?.['Idempotency-Key'] ?? headers?.['idempotency-key'] ?? null,
        });
        if (wasteAttempts === 1) {
          return new Response(JSON.stringify({ detail: 'Stock insuficiente para Water.' }), { status: 409 });
        }
        currentWaterStock -= 1;
        return new Response(JSON.stringify({
          items: [
            {
              id: 'mov-waste-1',
              branch_id: 'branch-1',
              product_id: 'prod-1',
              kind: 'waste',
              quantity: 1,
              reason: 'Botella aplastada en almacén',
              recorded_by: 'actor',
              idempotency_key: 'w:abc:0',
              recorded_at: '2026-10-31T01:00:00Z',
              on_hand_quantity: currentWaterStock,
            },
          ],
        }), { status: 201 });
      }
      throw new Error(path);
    });

    render(<ApiReceptionHome request={request} actorId="actor" />);

    const mermaBtn = await screen.findByRole('button', { name: 'Merma' });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Seleccionar Water' })).toBeEnabled());
    expect(mermaBtn).toBeDisabled();
    expect(screen.queryByText('Para registrar merma, selecciona primero los productos en el catálogo.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Seleccionar Electrolyte' }));
    expect(mermaBtn).toBeEnabled();

    await userEvent.click(mermaBtn);
    expect(await screen.findByText(/Paso 1 de 2/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Disminuir merma de Water' }));
    await userEvent.click(screen.getByRole('button', { name: 'Quitar Electrolyte de merma' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));

    expect(await screen.findByText(/Paso 2 de 2/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar merma' }));
    expect(screen.getByText('Escribe el motivo u observaciones de la merma.')).toBeVisible();
    expect(wasteAttempts).toBe(0);

    await userEvent.type(screen.getByLabelText('Motivo u observaciones *'), 'Botella aplastada en almacén');
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar merma' }));

    expect(await screen.findByText('Stock insuficiente para Water.')).toBeVisible();
    expect(screen.getByRole('dialog')).toBeVisible();

    const fetchCountBeforeConfirm = inventoryFetchedCount;
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar merma' }));

    expect(await screen.findByText('Merma registrada: 1 unidad(es) descontada(s) del inventario.')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await vi.waitFor(() => expect(inventoryFetchedCount).toBeGreaterThan(fetchCountBeforeConfirm));

    expect(wasteRequests[1].idempotencyKey).toBeTruthy();
    expect(wasteRequests[1].idempotencyKey).not.toBe(wasteRequests[0].idempotencyKey);
    expect(wasteRequests[1].body).toEqual({
      items: [{ product_id: 'prod-1', quantity: 1 }],
      reason: 'Botella aplastada en almacén',
    });

    expect(within(document.querySelector('.cart-lines') as HTMLElement).getByLabelText('Cantidad de Water en carrito')).toHaveTextContent('1');
    expect(within(document.querySelector('.cart-lines') as HTMLElement).getByLabelText('Cantidad de Electrolyte en carrito')).toHaveTextContent('1');
  });
});
