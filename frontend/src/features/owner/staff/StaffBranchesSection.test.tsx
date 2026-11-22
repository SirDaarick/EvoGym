import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { StaffBranchesSection } from './StaffBranchesSection';

const request = vi.hoisted(() => vi.fn());
vi.mock('./utils', () => ({ useAdminRequest: () => request }));

const staffId = '323e4567-e89b-42d3-a456-426614174000';
const north = '123e4567-e89b-42d3-a456-426614174000';
const south = '423e4567-e89b-42d3-a456-426614174000';
const branches = [{ id: north, code: 'N', name: 'Norte' }, { id: south, code: 'S', name: 'Sur' }];

describe('StaffBranchesSection', () => {
  it('loads the assigned branches and saves exactly the checked ones', async () => {
    request.mockReset();
    request.mockImplementation(async (_path: string, init?: RequestInit) =>
      new Response(JSON.stringify({ branch_ids: init?.method === 'PUT' ? JSON.parse(String(init.body)).branch_ids : [north] })));
    const onSaved = vi.fn();
    render(<StaffBranchesSection staffUserId={staffId} branches={branches} onSaved={onSaved} />);

    const northBox = await screen.findByRole('checkbox', { name: 'Norte' });
    await waitFor(() => expect(northBox).toBeChecked());
    expect(screen.getByRole('checkbox', { name: 'Sur' })).not.toBeChecked();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Sur' }));
    await userEvent.click(screen.getByRole('button', { name: 'Guardar sucursales' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Sucursales del empleado actualizadas.'));
    const put = request.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(put[0]).toBe(`/api/v1/admin/staff-accounts/${staffId}/branches`);
    expect(JSON.parse(put[1].body)).toEqual({ branch_ids: [north, south] });
  });

  it('cannot save an empty selection and shows server failures', async () => {
    request.mockReset();
    request.mockImplementation(async (_path: string, init?: RequestInit) =>
      init?.method === 'PUT' ? new Response('{}', { status: 409 }) : new Response(JSON.stringify({ branch_ids: [north] })));
    const onSaved = vi.fn();
    render(<StaffBranchesSection staffUserId={staffId} branches={branches} onSaved={onSaved} />);

    const northBox = await screen.findByRole('checkbox', { name: 'Norte' });
    await waitFor(() => expect(northBox).toBeChecked());
    await userEvent.click(northBox);
    expect(screen.getByRole('button', { name: 'Guardar sucursales' })).toBeDisabled();

    await userEvent.click(northBox);
    await userEvent.click(screen.getByRole('button', { name: 'Guardar sucursales' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron guardar las sucursales');
    expect(onSaved).not.toHaveBeenCalled();
  });
});
