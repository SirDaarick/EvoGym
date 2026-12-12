import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery as render } from '@/test/renderWithQuery';
import { ReceptionStations } from './ReceptionStations';

const branchId = '123e4567-e89b-42d3-a456-426614174000';
const live = '223e4567-e89b-42d3-a456-426614174000';
const { access, admin, branches } = vi.hoisted(() => ({
  access: { device: null as any, authorizeStation: vi.fn(async (_branchId: string) => {}) },
  admin: { request: vi.fn() },
  branches: { branchId: '', branches: [] as any[] },
}));
vi.mock('@/features/auth/ProductAccessProvider', () => ({ useProductAccess: () => access }));
vi.mock('@/features/auth/AdminSessionProvider', () => ({ useAdminSession: () => admin }));
vi.mock('@/app/AdminBranchContext', () => ({ useAdminBranch: () => branches }));

const row = (id: string, overrides = {}) => ({ id, branch_id: branchId, created_at: '2026-01-01T12:00:00Z', expires_at: '2999-01-01T12:00:00Z', revoked_at: null, ...overrides });
const show = () => render(<MemoryRouter><ReceptionStations /></MemoryRouter>);

describe('reception computers', () => {
  beforeEach(() => {
    access.device = null;
    access.authorizeStation.mockClear();
    branches.branchId = branchId;
    branches.branches = [{ id: branchId, code: 'CTR', name: 'Centro' }];
    admin.request.mockReset();
    admin.request.mockImplementation(async (path: string) => path.includes('/revoke') ? new Response(null, { status: 204 }) : Response.json({ stations: [
      row(live), row(live.replace('2', '3'), { revoked_at: '2026-02-01T00:00:00Z' }), row(live.replace('2', '4'), { expires_at: '2026-03-01T00:00:00Z' }),
    ] }));
    vi.stubGlobal('confirm', vi.fn(() => true));
  });

  it('authorizes this computer only after confirming', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false));
    show();
    const button = screen.getByRole('button', { name: 'Usar esta computadora como recepción de Centro' });
    fireEvent.click(button);
    expect(access.authorizeStation).not.toHaveBeenCalled();
    vi.stubGlobal('confirm', vi.fn(() => true));
    fireEvent.click(button);
    await waitFor(() => expect(access.authorizeStation).toHaveBeenCalledWith(branchId));
  });

  it('lists only live computers and revokes the chosen one', async () => {
    show();
    const buttons = await screen.findAllByRole('button', { name: /Desvincular computadora/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(await screen.findByText('La computadora ya no puede abrir recepción.')).toBeInTheDocument();
    expect(admin.request).toHaveBeenCalledWith(`/api/v1/admin/staff-accounts/reception-stations/${live}/revoke?branch_id=${branchId}`, { method: 'POST' });
  });

  it('asks for a branch when none is selected', () => {
    branches.branchId = '';
    show();
    expect(screen.getByText(/Selecciona una sucursal/)).toBeInTheDocument();
    expect(admin.request).not.toHaveBeenCalled();
  });
});
