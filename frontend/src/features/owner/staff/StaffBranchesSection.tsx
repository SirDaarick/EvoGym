import { useEffect, useState } from 'react';
import { Button } from '@/shared/ui';
import { getStaffBranches, setStaffBranches, type AdminBranchChoice } from '@/api/staffCredentialsApi';
import { useAdminRequest } from './utils';

interface Props {
  staffUserId: string;
  branches: AdminBranchChoice[];
  onSaved: (message: string) => void;
}

/** Checklist of the branches an employee can log into; with one checked, login skips the branch choice. */
export function StaffBranchesSection({ staffUserId, branches, onSaved }: Props) {
  const request = useAdminRequest();
  const [checked, setChecked] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!request) return;
    let active = true;
    getStaffBranches(request, staffUserId)
      .then(ids => { if (active) setChecked(ids); })
      .catch(() => { if (active) setError('No se pudieron cargar las sucursales del empleado.'); });
    return () => { active = false; };
  }, [request, staffUserId]);

  function toggle(id: string) {
    setChecked(current => (current ?? []).includes(id) ? (current ?? []).filter(item => item !== id) : [...(current ?? []), id]);
  }

  async function save() {
    if (!request || !checked) return;
    setSaving(true);
    setError('');
    try {
      await setStaffBranches(request, staffUserId, checked);
      onSaved('Sucursales del empleado actualizadas.');
    } catch {
      setError('No se pudieron guardar las sucursales. Revisa la selección e intenta de nuevo.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset className="field" disabled={saving || checked === null}>
      <legend>Sucursales asignadas</legend>
      {branches.map(branch => (
        <label key={branch.id} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <input type="checkbox" checked={checked?.includes(branch.id) ?? false} onChange={() => toggle(branch.id)} />
          {branch.name}
        </label>
      ))}
      <p className="muted">Con una sola sucursal asignada, el empleado entra directo sin elegirla.</p>
      {error && <p role="alert" className="staff-pin-error">{error}</p>}
      <Button variant="secondary" disabled={saving || !checked || checked.length === 0} onClick={() => void save()}>
        {saving ? 'Guardando…' : 'Guardar sucursales'}
      </Button>
    </fieldset>
  );
}
