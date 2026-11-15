import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { createStaffProfile, StaffCredentialsApiError } from '@/api/staffCredentialsApi';
import { Dialog } from '@/shared/components/ui';
import { Button, Field } from '@/shared/ui';
import { useAdminRequest } from './utils';

export function StaffCreateModal({ branchId, onCreated, onClose }: {
  branchId: string; onCreated: () => void; onClose: () => void;
}) {
  const request = useAdminRequest();
  const [name, setName] = useState('');
  const [position, setPosition] = useState('Recepcionista');
  const valid = Boolean(name.trim() && position.trim());
  const create = useMutation({
    mutationFn: () => {
      if (!request) throw new Error('La sesión Admin no está disponible.');
      return createStaffProfile(request, branchId, { full_name: name.trim(), position: position.trim() });
    },
    onSuccess: onCreated,
  });
  const error = create.error instanceof StaffCredentialsApiError && create.error.status === 409
    ? 'Ya existe un perfil con ese nombre en esta sucursal.'
    : create.error ? 'No se pudo crear el perfil. Verifica tus permisos y vuelve a intentarlo.' : '';

  return (
    <Dialog open title="Nuevo recepcionista" description="Crea el perfil del colaborador en la sucursal seleccionada."
      dismissible={!create.isPending} hideCloseButton onClose={onClose}>
      <form className="staff-form" onSubmit={event => {
        event.preventDefault();
        if (valid && !create.isPending) create.mutate();
      }}>
        <Field id="new-staff-name" label="Nombre completo" required maxLength={160} autoFocus
          value={name} disabled={create.isPending} onChange={event => setName(event.target.value)} />
        <Field id="new-staff-position" label="Puesto" required maxLength={80}
          value={position} disabled={create.isPending} onChange={event => setPosition(event.target.value)} />
        <p className="muted">Después puedes configurar sueldo, horario y vincular una cuenta desde Editar. Crear el perfil no genera una cuenta ni un PIN.</p>
        {error && <p role="alert" className="staff-pin-error">{error}</p>}
        <div className="staff-modal-actions">
          <Button variant="secondary" disabled={create.isPending} onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" disabled={!valid || create.isPending}>
            {create.isPending ? 'Creando…' : 'Crear perfil'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
