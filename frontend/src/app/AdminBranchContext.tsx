import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { listBranches, type BranchItem } from '@/api/inventoryApi';
import type { AuthenticatedRequest } from '@/api/http';

const STORAGE_KEY = 'evogym.adminBranch';

interface AdminBranchState {
  branches: BranchItem[];
  /** Selected branch id; `''` means "all branches". Always the only branch when there is just one. */
  branchId: string;
  setBranchId: (id: string) => void;
}

const AdminBranchContext = createContext<AdminBranchState | null>(null);

function readStored(): string {
  try { return window.localStorage.getItem(STORAGE_KEY) ?? ''; } catch { return ''; }
}

export function AdminBranchProvider({ request, children }: { request: AuthenticatedRequest | null; children: ReactNode }) {
  const [stored, setStored] = useState(readStored);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  useEffect(() => {
    if (!request) return;
    let active = true;
    void listBranches(request).then(list => { if (active && Array.isArray(list)) setBranches(list); }).catch(() => {});
    return () => { active = false; };
  }, [request]);
  const setBranchId = useCallback((id: string) => {
    setStored(id);
    try { window.localStorage.setItem(STORAGE_KEY, id); } catch { /* per-viewer convenience only */ }
  }, []);
  const branchId = branches.length === 1 ? branches[0].id : branches.some(b => b.id === stored) ? stored : '';
  const value = useMemo(() => ({ branches, branchId, setBranchId }), [branches, branchId, setBranchId]);
  return <AdminBranchContext.Provider value={value}>{children}</AdminBranchContext.Provider>;
}

export function useAdminBranch(): AdminBranchState | null {
  return useContext(AdminBranchContext);
}

/**
 * Branch filter for owner screens: the header selection, falling back to the `?branch_id=` URL param
 * (what screens with their own selector write). `''` means no explicit branch.
 */
export function useBranchFilter(): string {
  const ctx = useAdminBranch();
  const [params] = useSearchParams();
  return ctx?.branchId || params.get('branch_id') || '';
}

/** Header control: plain name with one branch, a selector (with "all") from two on. */
export function BranchSwitcher() {
  const ctx = useAdminBranch();
  if (!ctx || ctx.branches.length === 0) return null;
  if (ctx.branches.length === 1) return <span className="header-branch-name">{ctx.branches[0].name}</span>;
  return (
    <select className="header-branch-select" aria-label="Sucursal" value={ctx.branchId}
      onChange={event => ctx.setBranchId(event.target.value)}>
      <option value="">Todas las sucursales</option>
      {ctx.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
    </select>
  );
}
