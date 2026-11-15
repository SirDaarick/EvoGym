import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test/renderWithQuery';
import { ApiStaffManagement } from './ApiStaffManagement';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../auth/AdminSessionProvider', () => ({
  useAdminSession: () => ({ status: 'authenticated', request }),
}));

const branchId = '00000000-0000-4000-8000-000000000001';
const profileId = '11111111-1111-4111-8111-111111111111';
const existing = { id: profileId, full_name: 'Existing Employee', position: 'Recepcionista',
  is_active: true, staff_user_id: null };

async function openCreate() {
  const user = userEvent.setup();
  renderWithQuery(<MemoryRouter><ApiStaffManagement /></MemoryRouter>);
  expect(screen.getByRole('button', { name: /Nuevo recepcionista/ })).toBeDisabled();
  await screen.findByRole('option', { name: 'Centro (CTR)' });
  await user.selectOptions(screen.getByLabelText('Sucursal'), branchId);
  await screen.findByText('Existing Employee');
  await user.click(screen.getByRole('button', { name: /Nuevo recepcionista/ }));
  const dialog = screen.getByRole('dialog', { name: 'Nuevo recepcionista' });
  expect(within(dialog).getByRole('button', { name: 'Crear perfil' })).toBeDisabled();
  await user.type(within(dialog).getByLabelText('Nombre completo'), '  Ana Torres  ');
  return { user, dialog };
}

describe('live staff profile creation', () => {
  beforeEach(() => { request.mockReset(); });

  function mockApi(createStatus = 201) {
    let created = false;
    request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/branches')) return Response.json({ branches: [{ id: branchId, name: 'Centro', code: 'CTR' }] });
      if (path === `/api/v1/staff-roster/branches/${branchId}` && init?.method === 'POST') {
        created = createStatus === 201;
        return Response.json({}, { status: createStatus });
      }
      if (path.includes('/roster-profiles?')) return Response.json({ profiles: [existing,
        ...(created ? [{ ...existing, id: '22222222-2222-4222-8222-222222222222', full_name: 'Ana Torres' }] : [])] });
      if (path.includes('/admin/staff-accounts?')) return Response.json({ accounts: [] });
      return Response.json([]);
    });
  }

  it('creates only the supported profile fields in the selected branch and refreshes the roster', async () => {
    mockApi();
    const { user, dialog } = await openCreate();
    expect(within(dialog).queryByLabelText(/PIN|Sueldo/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Crear perfil' }));
    expect(await screen.findByText('Ana Torres')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('Existing Employee')).toBeVisible();
    const posts = request.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe(`/api/v1/staff-roster/branches/${branchId}`);
    expect(JSON.parse(posts[0][1].body)).toEqual({ full_name: 'Ana Torres', position: 'Recepcionista' });
    expect(request.mock.calls.filter(([path]) => path.includes('/roster-profiles?')).length).toBeGreaterThan(1);
  });

  it('keeps the form and existing roster when the server rejects a duplicate profile', async () => {
    mockApi(409);
    const { user, dialog } = await openCreate();
    await user.click(within(dialog).getByRole('button', { name: 'Crear perfil' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Ya existe un perfil con ese nombre en esta sucursal.');
    expect(within(dialog).getByLabelText('Nombre completo')).toHaveValue('  Ana Torres  ');
    expect(screen.getByText('Existing Employee')).toBeVisible();
    expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });

  it('rejects a blank position and prevents repeated submissions while saving', async () => {
    mockApi();
    const implementation = request.getMockImplementation()!;
    let finish!: () => Promise<void>;
    request.mockImplementation((path: string, init?: RequestInit) => init?.method === 'POST'
      ? new Promise<Response>(resolve => { finish = async () => resolve(await implementation(path, init)); })
      : implementation(path, init));
    const { user, dialog } = await openCreate();
    await user.clear(within(dialog).getByLabelText('Puesto'));
    expect(within(dialog).getByRole('button', { name: 'Crear perfil' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Puesto'), 'Recepcionista');
    await user.click(within(dialog).getByRole('button', { name: 'Crear perfil' }));
    expect(within(dialog).getByRole('button', { name: 'Creando…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByLabelText('Sucursal')).toBeDisabled();
    fireEvent.submit(within(dialog).getByLabelText('Nombre completo').closest('form')!);
    expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    await finish();
    expect(await screen.findByText('Ana Torres')).toBeVisible();
  });
});
