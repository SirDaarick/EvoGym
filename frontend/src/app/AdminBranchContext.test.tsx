import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminBranchProvider, BranchSwitcher, useBranchFilter } from './AdminBranchContext';

const listBranches = vi.hoisted(() => vi.fn());
vi.mock('@/api/inventoryApi', () => ({ listBranches }));

const north = { id: 'n', code: 'N', name: 'Norte' };
const south = { id: 's', code: 'S', name: 'Sur' };
const request = vi.fn();

function Filter() { return <output data-testid="filter">{useBranchFilter()}</output>; }

function mount(url = '/') {
  render(<MemoryRouter initialEntries={[url]}>
    <AdminBranchProvider request={request}><BranchSwitcher /><Filter /></AdminBranchProvider>
  </MemoryRouter>);
}

describe('AdminBranchProvider + BranchSwitcher', () => {
  beforeEach(() => { listBranches.mockReset(); window.localStorage.clear(); });

  it('shows only the branch name, with no selector, when there is a single branch', async () => {
    listBranches.mockResolvedValue([north]);
    mount();
    expect(await screen.findByText('Norte')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByTestId('filter')).toHaveTextContent('n');
  });

  it('offers all branches plus "Todas" from two branches on and remembers the choice', async () => {
    listBranches.mockResolvedValue([north, south]);
    mount();
    const select = await screen.findByRole('combobox', { name: 'Sucursal' });
    expect(screen.getByRole('option', { name: 'Todas las sucursales' })).toBeInTheDocument();
    expect(screen.getByTestId('filter').textContent).toBe('');
    await userEvent.selectOptions(select, 's');
    expect(screen.getByTestId('filter')).toHaveTextContent('s');
    expect(window.localStorage.getItem('evogym.adminBranch')).toBe('s');
  });

  it('restores a stored branch only while it still exists, and falls back to the URL param for "all"', async () => {
    window.localStorage.setItem('evogym.adminBranch', 'gone');
    listBranches.mockResolvedValue([north, south]);
    mount('/?branch_id=n');
    await screen.findByRole('combobox', { name: 'Sucursal' });
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue(''));
    expect(screen.getByTestId('filter')).toHaveTextContent('n');
  });
});
