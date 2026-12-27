import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PlanCatalog } from './PlanCatalog';

const serviceId = '423e4567-e89b-42d3-a456-426614174000';
function catalogPlan(id: string, name: string, kind: 'membership' | 'visit', price_minor = 50000) {
  return { id, code: id, name, kind, status: 'active', versions: [],
    current_version: { name, version_number: 1, price_minor, currency: 'MXN', reference_amount_minor: null,
      duration_value: 1, duration_unit: 'month', entitlement_mode: kind === 'visit' ? 'single_entry' : 'period',
      eligibility_type: 'general', restriction_notes: null, services: [{ service_id: serviceId, session_limit: null }] } };
}

async function renderCatalog() {
  const plans = [
    catalogPlan('plan-gym', 'Gym mensual', 'membership'),
    catalogPlan('plan-student', 'Gym estudiante', 'membership'),
    catalogPlan('plan-visit', 'Visita una área', 'visit', 8000),
  ];
  const request = vi.fn(async (path: string) => {
    if (path === '/api/v1/catalog/services') return Response.json([{ id: serviceId, code: 'gym', name: 'Gym', status: 'active' }]);
    if (path === '/api/v1/catalog/plans') return Response.json(plans);
    return new Response('{}', { status: 404 });
  });
  render(<PlanCatalog apiRequest={request} />);
  await screen.findByText('Gym mensual');
}

describe('PlanCatalog owner screen', () => {
  it('announces sort direction only on the active plan column and preserves keyboard focus', async () => {
    await renderCatalog();

    const table = within(screen.getByRole('region', { name: 'Planes y visitas' }));
    const name = table.getByRole('columnheader', { name: /^Plan \/ visita/ });
    const price = table.getByRole('columnheader', { name: /^Precio/ });
    const sortPrice = within(price).getByRole('button', { name: /^Precio/ });

    expect(name).toHaveAttribute('aria-sort', 'ascending');
    expect(price).not.toHaveAttribute('aria-sort');
    sortPrice.focus();
    await userEvent.keyboard('{Enter}');
    expect(name).not.toHaveAttribute('aria-sort');
    expect(price).toHaveAttribute('aria-sort', 'ascending');
    expect(sortPrice).toHaveFocus();
    const leastExpensive = table.getAllByRole('row')[1];

    await userEvent.keyboard('{Enter}');
    expect(price).toHaveAttribute('aria-sort', 'descending');
    expect(table.getAllByRole('row')[1]).not.toBe(leastExpensive);
    expect(sortPrice).toHaveFocus();
  });

  it('filters table by category and status pills', async () => {
    const user = userEvent.setup();
    await renderCatalog();

    const plansRegion = screen.getByRole('region', { name: 'Planes y visitas' });
    const pillsGroup = screen.getByRole('radiogroup', { name: 'Filtrar planes' });

    await user.click(within(pillsGroup).getByRole('button', { name: /^Visitas/i }));
    expect(within(plansRegion).getByText('Visita una área')).toBeVisible();
    expect(within(plansRegion).queryByText('Gym mensual')).not.toBeInTheDocument();

    await user.click(within(pillsGroup).getByRole('button', { name: /^Membresías/i }));
    expect(within(plansRegion).getByText('Gym mensual')).toBeVisible();
    expect(within(plansRegion).queryByText('Visita una área')).not.toBeInTheDocument();

    await user.click(within(pillsGroup).getByRole('button', { name: /^Inactivos/i }));
    expect(screen.getByText('No se encontraron planes')).toBeVisible();
  });

  it('filters table by search query', async () => {
    const user = userEvent.setup();
    await renderCatalog();

    const plansRegion = screen.getByRole('region', { name: 'Planes y visitas' });
    const searchInput = screen.getByRole('searchbox', { name: 'Buscar planes' });

    await user.type(searchInput, 'estudiante');
    expect(within(plansRegion).getByText('Gym estudiante')).toBeVisible();
    expect(within(plansRegion).queryByText('Gym mensual')).not.toBeInTheDocument();

    await user.clear(searchInput);
    expect(within(plansRegion).getByText('Gym mensual')).toBeVisible();
  });

  it('loads API plans through the supplied authenticated transport', async () => {
    const request = vi.fn(async (path: string) => {
      if (path === '/api/v1/catalog/services') return new Response(JSON.stringify([
        { id: '423e4567-e89b-42d3-a456-426614174000', code: 'gym', name: 'Gym', status: 'active' },
      ]));
      if (path === '/api/v1/catalog/plans') return new Response(JSON.stringify([{
        id: '123e4567-e89b-42d3-a456-426614174000', code: 'api-plan', name: 'API Monthly', kind: 'membership', status: 'active',
        current_version: { name: 'API Monthly', version_number: 1, price_minor: 12345, currency: 'MXN', reference_amount_minor: null,
          duration_value: 1, duration_unit: 'month', entitlement_mode: 'period', eligibility_type: 'general', restriction_notes: null,
          services: [{ service_id: '423e4567-e89b-42d3-a456-426614174000', session_limit: null }] },
        versions: [],
      }]));
      return new Response('{}', { status: 404 });
    });
    render(<PlanCatalog apiRequest={request} />);
    expect(await screen.findByText('API Monthly')).toBeVisible();
    expect(screen.getByText('$123.45 MXN')).toBeVisible();
    expect(screen.queryByText('Gym mensual')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/v1/catalog/plans', undefined);
    expect(request).toHaveBeenCalledWith('/api/v1/catalog/services', undefined);
  });

  it('shows API authorization failures without substituting local plans', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'http_error', message: 'Forbidden' } }), { status: 403 }));
    render(<PlanCatalog apiRequest={request} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar la solicitud al catálogo (403).');
    expect(screen.queryByText('Gym mensual')).not.toBeInTheDocument();
  });


  it('saves an unchanged legacy student plan without publishing a replacement version', async () => {
    const user = userEvent.setup();
    const planId = '123e4567-e89b-42d3-a456-426614174000';
    const serviceId = '423e4567-e89b-42d3-a456-426614174000';
    const plan = {
      id: planId, code: 'student-monthly', name: 'Student Monthly', kind: 'membership', status: 'active',
      current_version: { id: '523e4567-e89b-42d3-a456-426614174000', plan_id: planId, version_number: 1,
        name: 'Student Monthly', price_minor: 50000, currency: 'MXN', reference_amount_minor: null,
        duration_value: 1, duration_unit: 'month', entitlement_mode: 'period', eligibility_type: 'student',
        restriction_notes: 'Student documentation required', is_active: true,
        services: [{ service_id: serviceId, service_code: 'gym', session_limit: null }] },
      versions: [],
    };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      void init;
      if (path === '/api/v1/catalog/services') return new Response(JSON.stringify([
        { id: serviceId, code: 'gym', name: 'Gym', status: 'active' },
      ]));
      if (path === `/api/v1/catalog/plans/${planId}/versions`) return new Response(JSON.stringify({ ...plan.current_version, version_number: 2 }), { status: 201 });
      if (path === '/api/v1/catalog/plans' || path === `/api/v1/catalog/plans/${planId}`) return new Response(JSON.stringify(path.endsWith(planId) ? plan : [plan]));
      return new Response('{}', { status: 404 });
    });
    render(<PlanCatalog apiRequest={request} />);
    await user.click(await screen.findByRole('button', { name: 'Editar Student Monthly' }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Editar plan' })).not.toBeInTheDocument());
    expect(request.mock.calls.filter(([path, init]) => path.endsWith('/versions') && init?.method === 'POST')).toHaveLength(0);
    expect(request.mock.calls.filter(([path, init]) => path === `/api/v1/catalog/plans/${planId}` && init?.method === 'PATCH')).toHaveLength(0);
    expect(plan.current_version).toMatchObject({ name: 'Student Monthly', price_minor: 50000, eligibility_type: 'student', restriction_notes: 'Student documentation required' });
  });

  it('manages plan status with active/inactive switch and does not offer an archive option (D-A4)', async () => {
    const user = userEvent.setup();
    const planId = '123e4567-e89b-42d3-a456-426614174001';
    const serviceId = '423e4567-e89b-42d3-a456-426614174001';
    const plan = {
      id: planId, code: 'box-monthly', name: 'Box Monthly', kind: 'membership', status: 'active',
      current_version: { id: '523e4567-e89b-42d3-a456-426614174001', plan_id: planId, version_number: 1,
        name: 'Box Monthly', price_minor: 80000, currency: 'MXN', reference_amount_minor: null,
        duration_value: 1, duration_unit: 'month', entitlement_mode: 'period', eligibility_type: 'general',
        restriction_notes: '', is_active: true,
        services: [{ service_id: serviceId, service_code: 'box', session_limit: null }] },
      versions: [],
    };
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/catalog/services') return new Response(JSON.stringify([
        { id: serviceId, code: 'box', name: 'Box', status: 'active' },
      ]));
      if (path === `/api/v1/catalog/plans/${planId}` && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ ...plan, status: 'inactive' }), { status: 200 });
      }
      if (path === '/api/v1/catalog/plans' || path === `/api/v1/catalog/plans/${planId}`) return new Response(JSON.stringify(path.endsWith(planId) ? plan : [plan]));
      return new Response('{}', { status: 404 });
    });
    render(<PlanCatalog apiRequest={request} />);
    await screen.findByText('Box Monthly');

    // Confirm active/inactive button exists and no archive option is shown
    expect(screen.queryByRole('button', { name: /archivar/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/archivar/i)).not.toBeInTheDocument();

    const deactivateBtn = screen.getByRole('button', { name: 'Desactivar Box Monthly' });
    expect(deactivateBtn).toBeInTheDocument();
    await user.click(deactivateBtn);

    // Confirm dialog appears
    const confirmBtn = await screen.findByRole('button', { name: 'Confirmar desactivación' });
    expect(screen.getByRole('dialog', { name: '¿Desactivar plan?' })).toHaveAttribute('open');
    await user.click(confirmBtn);

    await waitFor(() => {
      const patchCall = request.mock.calls.find(([path, init]) => path === `/api/v1/catalog/plans/${planId}` && init?.method === 'PATCH');
      expect(patchCall).toBeDefined();
      expect(JSON.parse(patchCall![1]!.body as string)).toEqual({ status: 'inactive' });
    });
  });

});
