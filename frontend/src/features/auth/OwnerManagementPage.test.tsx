import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OwnerManagementPage } from './OwnerManagementPage';

const staffId = '123e4567-e89b-42d3-a456-426614174002';
const bundleId = '123e4567-e89b-42d3-a456-426614174003';
const branchId = '123e4567-e89b-42d3-a456-426614174004';
const assignmentId = '123e4567-e89b-42d3-a456-426614174005';
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('OwnerManagementPage', () => {
  it('assigns a selected existing staff member and branch through the authenticated request', async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/staff')) return response({ staff: [
        { id: staffId, login_identifier: 'employee@example.test', is_admin: true, can_be_admin: true,
          reception_branch_ids: [], is_owner: false },
      ] });
      if (path.endsWith('/branches')) return response({ branches: [{ id: branchId, code: 'north', name: 'North' }] });
      if (path.endsWith('/bundles')) return response({ bundles: [{ id: bundleId, name: 'Coach',
        permissions: ['members:read'], is_active: true }], permissions: ['members:read'] });
      if (path.endsWith('/assignments') && init?.method === 'POST') return response({
        id: assignmentId, staff_id: staffId, bundle_id: bundleId, scope_kind: 'branch', branch_id: branchId, is_active: true,
      }, 201);
      return response({ assignments: [] });
    });

    render(<OwnerManagementPage request={request} />);
    await screen.findByText('employee@example.test');

    fireEvent.change(screen.getByRole('combobox', { name: 'Paquete' }), { target: { value: bundleId } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Alcance' }), { target: { value: 'branch' } });
    fireEvent.change(screen.getByLabelText('Sucursal', { selector: '#role-branch' }), { target: { value: branchId } });
    fireEvent.click(screen.getByRole('button', { name: 'Asignar paquete' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/admin/role-management/assignments', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ staff_id: staffId, bundle_id: bundleId, scope_kind: 'branch', branch_id: branchId }),
    })));
    expect(await screen.findByText('Paquete asignado.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Bootstrap owner')).not.toBeInTheDocument();
  });

  it('creates and edits a permission bundle with readable Spanish permission labels', async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/staff')) return response({ staff: [
        { id: staffId, login_identifier: 'employee@example.test', is_admin: false, can_be_admin: true,
          reception_branch_ids: [], is_owner: false },
      ] });
      if (path.endsWith('/branches')) return response({ branches: [] });
      if (path.endsWith('/bundles') && init?.method === 'POST') return response({
        id: bundleId, name: 'Encargado', permissions: ['finance_read'], is_active: true,
      }, 201);
      if (path.endsWith(`/bundles/${bundleId}`) && init?.method === 'PUT') return response({
        id: bundleId, name: 'Encargado actualizado', permissions: ['finance_read', 'transfer_review'], is_active: true,
      });
      if (path.endsWith('/bundles')) return response({
        bundles: [{ id: bundleId, name: 'Coach', permissions: ['finance_read'], is_active: true }],
        permissions: ['finance_read', 'transfer_review'],
      });
      return response({ assignments: [] });
    });

    render(<OwnerManagementPage request={request} />);
    await screen.findByRole('checkbox', { name: /Ver finanzas/i });

    fireEvent.change(screen.getByLabelText('Nombre del paquete'), { target: { value: 'Encargado' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Ver finanzas/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Crear paquete' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/api/v1/admin/role-management/bundles', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ name: 'Encargado', permissions: ['finance_read'] }),
    })));

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }));
    fireEvent.change(screen.getByLabelText('Nombre del paquete'), { target: { value: 'Encargado actualizado' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Revisar transferencias/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(`/api/v1/admin/role-management/bundles/${bundleId}`, expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ name: 'Encargado actualizado', permissions: ['finance_read', 'transfer_review'] }),
    })));
  });

  it('toggles Admin identity and Reception branch access for the selected staff member', async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/staff')) return response({ staff: [
        { id: staffId, login_identifier: 'employee@example.test', is_admin: false, can_be_admin: true,
          reception_branch_ids: [], is_owner: false },
      ] });
      if (path.endsWith('/branches')) return response({ branches: [{ id: branchId, code: 'north', name: 'North' }] });
      if (path.endsWith('/bundles')) return response({ bundles: [], permissions: [] });
      if (path.endsWith(`/staff/${staffId}/admin`) && init?.method === 'POST') return response({ ok: true });
      if (path.endsWith(`/staff/${staffId}/reception`) && init?.method === 'POST') return response({ ok: true });
      return response({ assignments: [] });
    });

    render(<OwnerManagementPage request={request} />);
    await screen.findByText('employee@example.test');

    fireEvent.click(screen.getByRole('button', { name: 'Conceder acceso Admin' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(`/api/v1/admin/role-management/staff/${staffId}/admin`, {
      method: 'POST',
    }));

    fireEvent.click(screen.getByRole('button', { name: /North/i }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(`/api/v1/admin/role-management/staff/${staffId}/reception`, expect.objectContaining({
      method: 'POST', body: JSON.stringify({ branch_id: branchId }),
    })));
  });

  it('revokes an active assignment and deactivates an active bundle', async () => {
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/staff')) return response({ staff: [
        { id: staffId, login_identifier: 'employee@example.test', is_admin: false, can_be_admin: false,
          reception_branch_ids: [], is_owner: false },
      ] });
      if (path.endsWith('/branches')) return response({ branches: [] });
      if (path.endsWith('/bundles') && !init) return response({
        bundles: [{ id: bundleId, name: 'Coach', permissions: ['finance_read'], is_active: true }],
        permissions: ['finance_read'],
      });
      if (path.endsWith(`/assignments/${assignmentId}`) && init?.method === 'DELETE') return response({ revoked: true });
      if (path.endsWith(`/bundles/${bundleId}`) && init?.method === 'DELETE') return response({ deactivated: true });
      return response({ assignments: [
        { id: assignmentId, staff_id: staffId, bundle_id: bundleId, scope_kind: 'organization', branch_id: null, is_active: true },
      ] });
    });

    render(<OwnerManagementPage request={request} />);
    await screen.findByRole('button', { name: 'Revocar' });

    fireEvent.click(screen.getByRole('button', { name: 'Revocar' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(`/api/v1/admin/role-management/assignments/${assignmentId}`, {
      method: 'DELETE',
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(`/api/v1/admin/role-management/bundles/${bundleId}`, {
      method: 'DELETE',
    }));
  });
});
