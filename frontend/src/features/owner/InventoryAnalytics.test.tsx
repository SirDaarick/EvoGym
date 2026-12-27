import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { InventoryAnalytics } from './InventoryAnalytics';
import { Inventory } from '../inventory/Inventory';

const seedStock = ['Agua', 'Barra', 'Bebida'].map((name, index) => ({ product_id: `p-${index}`, code: `p${index}`, name,
  category: 'General', price_minor: 2000, cost_minor: 1000, is_active: true, unit: 'piece', initialized: true,
  opening_quantity: 10, restocked_quantity: 0, waste_quantity: 0, quantity: 10 }));

function seedRequest() {
  return vi.fn(async (path: string) => {
    if (path === '/api/v1/inventory/branches') return Response.json([{ id: 'branch', code: 'main', name: 'Main' }]);
    if (path.includes('/stock?')) return Response.json({ items: seedStock, total: seedStock.length });
    return Response.json({ items: [], total: 0 });
  });
}

async function renderInventoryAnalytics() {
  const result = render(
    <MemoryRouter initialEntries={['/owner/inventory']}>
      <InventoryAnalytics apiRequest={seedRequest()} />
    </MemoryRouter>
  );
  await screen.findByText('Agua');
  return result;
}

describe('InventoryAnalytics owner screen', () => {
  it.each([
    { kind: 'return', amount: 2000, expected: '$40.00 MXN', incomplete: false },
    { kind: 'waste', amount: 2000, expected: '$40.00 MXN', incomplete: false },
    { kind: 'return', amount: null, expected: '$60.00 MXN', incomplete: true },
    { kind: 'waste', amount: null, expected: '$60.00 MXN', incomplete: true },
  ] as const)('uses recorded $kind amounts without repricing the history ($amount)', async ({ kind, amount, expected, incomplete }) => {
    const stock = { product_id: 'water', name: 'Water', category: 'Drinks', price_minor: 9000, cost_minor: 600,
      is_active: true, quantity: 18 };
    const base = { product_id: 'water', quantity: 1, recorded_at: new Date().toISOString() };
    const movements = [
      { ...base, id: 'sale', kind: 'sale', quantity: 3, amount_minor: 6000 },
      { ...base, id: 'returned', kind, amount_minor: amount, idempotency_key: 'return:ff317401-451b-4e43-b1b0-39c4f228ad53' },
      { ...base, id: 'wasted', kind: 'waste', amount_minor: null },
    ];
    const request = vi.fn(async (path: string) => {
      if (path.endsWith('/inventory/branches')) return Response.json([{ id: 'b', name: 'Main' }]);
      if (path.includes('/stock?')) return Response.json({ items: [stock], total: 1 });
      return Response.json({ items: movements, total: movements.length });
    });
    render(<MemoryRouter><InventoryAnalytics apiRequest={request} /></MemoryRouter>);
    expect((await screen.findAllByText(expected))[0]).toBeVisible();
    expect(screen.getByText('2 unidades vendidas')).toBeVisible();
    if (incomplete) expect(screen.getByText(/Algunas ventas antiguas no tienen importe/)).toBeVisible();
    else expect(screen.queryByText(/Algunas ventas antiguas no tienen importe/)).not.toBeInTheDocument();
  });


  it('configures a scoop product linked to a bottle and computes its unit cost', async () => {
    const stock = [{ product_id: 'bottle', code: 'bottle', name: 'Protein bottle', category: 'Supplements', price_minor: 30000, cost_minor: 12000, unit: 'piece', is_active: true, initialized: true, opening_quantity: 2, restocked_quantity: 0, waste_quantity: 0, quantity: 2 }];
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch', code: 'main', name: 'Main' }]));
      if (path.includes('/stock?')) return new Response(JSON.stringify({ items: stock, total: 1 }));
      if (path.includes('/movements?')) return new Response(JSON.stringify({ items: [], total: 0 }));
      if (path === '/api/v1/inventory/products') return new Response('{}', { status: 201 });
      throw new Error(path);
    });
    render(<MemoryRouter><InventoryAnalytics apiRequest={request} /></MemoryRouter>);
    await screen.findByText('Protein bottle');
    await userEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }));
    await userEvent.selectOptions(screen.getByLabelText('Unidad'), 'scoop');
    await userEvent.type(screen.getByLabelText('Nombre del producto *'), 'Protein scoop');
    await userEvent.type(screen.getByLabelText('Porciones por bote'), '30');
    await userEvent.selectOptions(screen.getByLabelText('Bote vinculado'), 'bottle');
    await userEvent.type(screen.getByLabelText('Costo por bote'), '100');
    expect(screen.getByLabelText('Costo por scoop MXN ($)')).toHaveValue(3.33);
    await userEvent.type(screen.getByLabelText('Precio por scoop MXN ($) *'), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar producto' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/inventory/products', expect.objectContaining({ body: expect.stringContaining('"container_product_id":"bottle"') })));
    const sent = request.mock.calls.find(([path]) => path === '/api/v1/inventory/products');
    expect(sent).toBeTruthy();
  }, 15000);


  it('renders catalog table with API products and filter pills', async () => {
    await renderInventoryAnalytics();

    expect(
      screen.getByRole('heading', { name: 'Catálogo de productos y existencias' })
    ).toBeInTheDocument();

    // Filter pills
    expect(screen.getByRole('button', { name: /Todos/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Activos/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bajo stock/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sin ventas/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Inactivos/ })).toBeInTheDocument();

    expect(screen.getByText('Agua')).toBeInTheDocument();
    expect(screen.getByText('Barra')).toBeInTheDocument();
    expect(screen.getByText('Bebida')).toBeInTheDocument();
  });

  it('filters table by search query', async () => {
    await renderInventoryAnalytics();

    const searchInput = screen.getByLabelText('Buscar productos');
    await userEvent.type(searchInput, 'Agua');

    expect(screen.getByText('Agua')).toBeInTheDocument();
    expect(screen.queryByText('Barra')).not.toBeInTheDocument();
  });

  it('announces only the active inventory sort and keeps the sort button focused', async () => {
    await renderInventoryAnalytics();

    const table = within(screen.getByRole('region', { name: 'Tabla de catálogo de productos e inventario' }));
    const currentStock = table.getByRole('columnheader', { name: /^Stock actual/ });
    const product = table.getByRole('columnheader', { name: /^Producto/ });
    const sortProduct = within(product).getByRole('button', { name: /^Producto/ });

    expect(currentStock).toHaveAttribute('aria-sort', 'ascending');
    expect(product).not.toHaveAttribute('aria-sort');
    sortProduct.focus();
    await userEvent.keyboard('{Enter}');
    expect(currentStock).not.toHaveAttribute('aria-sort');
    expect(product).toHaveAttribute('aria-sort', 'ascending');
    expect(sortProduct).toHaveFocus();
    expect(table.getAllByRole('row')[1]).toHaveTextContent('Agua');

    await userEvent.keyboard('{Enter}');
    expect(product).toHaveAttribute('aria-sort', 'descending');
    const rows = table.getAllByRole('row');
    expect(rows[rows.length - 1]).toHaveTextContent('Agua');
  });

  it('keeps the "Nuevo producto" modal open when the name is missing', async () => {
    await renderInventoryAnalytics();

    await userEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }));
    expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toHaveAttribute('open');
    expect(screen.getByLabelText(/Nombre del producto/)).toHaveFocus();

    await userEvent.clear(screen.getByLabelText(/Nombre del producto/));
    await userEvent.type(screen.getByLabelText(/Precio de venta MXN/), '45');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar producto' }));

    expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toBeInTheDocument();
  });

  it('renders InventoryAnalytics when role is OWNER in Inventory component', async () => {
    render(<MemoryRouter initialEntries={['/owner/inventory']}><Inventory role="OWNER" apiRequest={seedRequest()} /></MemoryRouter>);

    expect(
      await screen.findByRole('heading', { name: 'Inventario' })
    ).toBeInTheDocument();
    expect(screen.getByText('INVENTARIO')).toBeInTheDocument();
  });

  it('renders live KPI totals and table rows from apiRequest and wires modals', async () => {
    let stockItems = [
      {
        product_id: 'p-1',
        code: 'p1',
        name: 'Suero 500ml',
        category: 'Bebidas',
        price_minor: 3500,
        cost_minor: 1800,
        is_active: true,
        unit: 'piece',
        initialized: true,
        opening_quantity: 20,
        restocked_quantity: 5,
        waste_quantity: 1,
        quantity: 24,
        initialized_at: '2026-01-01T00:00:00Z',
      },
    ];

    const mockApiRequest = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/inventory/branches') {
        return new Response(JSON.stringify([{ id: 'branch-1', code: 'central', name: 'Central' }]));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/stock')) {
        return new Response(JSON.stringify({ items: stockItems, total: stockItems.length }));
      }
      if (path.startsWith('/api/v1/inventory/branches/branch-1/movements')) {
        return new Response(JSON.stringify({ items: [], total: 0 }));
      }
      if (path === '/api/v1/inventory/products' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        if (body.name === 'Conflict Product') {
          return new Response(JSON.stringify({ detail: 'A product with this code already exists.' }), { status: 409 });
        }
        const created = {
          product_id: 'p-2',
          code: 'p2',
          name: body.name,
          category: body.category || 'General',
          price_minor: body.price_minor,
          cost_minor: body.cost_minor || 0,
          is_active: true,
          unit: 'piece',
          initialized: true,
          opening_quantity: body.initial_quantity || 0,
          restocked_quantity: 0,
          waste_quantity: 0,
          quantity: body.initial_quantity || 0,
          initialized_at: '2026-01-01T00:00:00Z',
        };
        stockItems.push(created);
        return new Response(JSON.stringify({ ...created, id: created.product_id }), { status: 201 });
      }
      if (path === '/api/v1/inventory/products/p-1' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        stockItems = stockItems.map(p => p.product_id === 'p-1' ? { ...p, ...body } : p);
        return new Response(JSON.stringify({ ...stockItems[0], id: 'p-1' }));
      }
      return new Response('{}');
    });

    render(
      <MemoryRouter initialEntries={['/owner/inventory']}>
        <InventoryAnalytics apiRequest={mockApiRequest} />
      </MemoryRouter>
    );

    // Live KPI 1: 24 * $35.00 = $840.00 MXN
    expect(await screen.findByText('$840.00 MXN')).toBeInTheDocument();
    expect(screen.getByText('Suero 500ml')).toBeInTheDocument();
    expect(screen.getByText('Bebidas')).toBeInTheDocument();

    // Modal 1: Create product with error retention
    const newBtn = screen.getByRole('button', { name: 'Nuevo producto' });
    await userEvent.click(newBtn);
    const nameInput = screen.getByLabelText(/Nombre del producto/);
    await userEvent.type(nameInput, 'Conflict Product');
    const priceInput = screen.getByLabelText(/Precio de venta MXN/);
    await userEvent.type(priceInput, '50');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar producto' }));

    // Verify 409 error is shown and form retains values
    expect(await screen.findByText('A product with this code already exists.')).toBeInTheDocument();
    expect(nameInput).toHaveValue('Conflict Product');
    expect(priceInput).toHaveValue(50);

    // Now fix name and submit successfully
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Proteína Shake');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar producto' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Nuevo producto' })).not.toBeInTheDocument();
    });
    expect(await screen.findByText('Proteína Shake')).toBeInTheDocument();

    // Modal 2: Edit product
    const editBtn = screen.getByLabelText('Editar Suero 500ml');
    await userEvent.click(editBtn);
    const editPriceInput = screen.getByLabelText(/Precio de venta MXN/);
    await userEvent.clear(editPriceInput);
    await userEvent.type(editPriceInput, '40');
    await userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editar producto' })).not.toBeInTheDocument();
    });
    expect(mockApiRequest).toHaveBeenCalledWith(
      '/api/v1/inventory/products/p-1',
      expect.objectContaining({ method: 'PATCH' })
    );

    // Modal 3: Deactivate product
    const toggleBtn = screen.getByLabelText('Desactivar Suero 500ml');
    await userEvent.click(toggleBtn);
    fireEvent(screen.getByRole('dialog', { name: '¿Desactivar producto?' }), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(toggleBtn);
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '¿Desactivar producto?' })).not.toBeInTheDocument();
    });
    expect(mockApiRequest).toHaveBeenCalledWith(
      '/api/v1/inventory/products/p-1',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ is_active: false }),
      })
    );
  });
});

describe('InventoryAnalytics live sales', () => {
  const stock = { product_id: 'p-1', code: 'p1', name: 'Suero 500ml', category: 'Bebidas', price_minor: 3500, cost_minor: 1800,
    is_active: true, unit: 'piece', initialized: true, opening_quantity: 20, restocked_quantity: 0, waste_quantity: 0, quantity: 18,
    initialized_at: '2026-01-01T00:00:00Z' };
  const sale = { id: 'm-1', branch_id: 'branch-1', product_id: 'p-1', kind: 'sale', quantity: 2, reason: null, recorded_by: 'u',
    idempotency_key: 'k', recorded_at: new Date().toISOString(), on_hand_quantity: 18, amount_minor: 6000 };

  it('reads sold units and revenue from stored sale movements and pages past the first 100', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/inventory/branches') return new Response(JSON.stringify([{ id: 'branch-1', code: 'central', name: 'Central' }]));
      if (path.includes('/stock')) return new Response(JSON.stringify({ items: [stock], total: 1 }));
      const firstPage = Array.from({ length: 100 }, (_, index) => ({ ...sale, id: `m-${index}`, quantity: 1, amount_minor: 100 }));
      if (path.includes('/movements?offset=0')) return new Response(JSON.stringify({ items: firstPage, total: 101 }));
      if (path.includes('/movements?offset=100')) return new Response(JSON.stringify({ items: [{ ...sale, id: 'm-last', quantity: 1, amount_minor: 3000 }], total: 101 }));
      return new Response('{}');
    });
    render(<MemoryRouter initialEntries={['/owner/inventory']}><InventoryAnalytics apiRequest={request} /></MemoryRouter>);
    // Stock value uses the server quantity: 18 * $35.00
    expect(await screen.findByText('$630.00 MXN')).toBeInTheDocument();
    expect(request.mock.calls.some(call => String(call[0]).includes('/movements?offset=100'))).toBe(true);
    // 100 units at $1.00 + 1 unit at $30.00, as charged at sale time (not 101 * current price)
    expect((await screen.findAllByText(/\$130\.00/)).length).toBeGreaterThan(0);
  });

  it('shows a load error instead of an empty catalog', async () => {
    const request = vi.fn(async () => new Response(null, { status: 503 }));
    render(<MemoryRouter initialEntries={['/owner/inventory']}><InventoryAnalytics apiRequest={request} /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el inventario.');
  });
});
