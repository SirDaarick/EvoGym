import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ChangePasswordModal } from './ChangePasswordModal';

function fill(current: string, next: string, confirmation = next) {
  fireEvent.change(screen.getByLabelText('Contraseña actual'), { target: { value: current } });
  fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: next } });
  fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), { target: { value: confirmation } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
}

describe('ChangePasswordModal', () => {
  it('sends the current and new passwords and confirms the change', async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => new Response(null, { status: 204 }));
    render(<ChangePasswordModal request={request} onClose={() => {}} />);
    fill('synthetic-old', 'Synthetic-new-1');
    expect(await screen.findByText(/Contraseña actualizada/)).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe('/api/v1/admin/password');
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ current_password: 'synthetic-old', new_password: 'Synthetic-new-1' });
    expect(screen.queryByLabelText('Contraseña nueva')).not.toBeInTheDocument();
  });

  it.each([
    ['', 'Synthetic-new-1', undefined, 'Contraseña actual', 'Escribe tu contraseña actual.'],
    ['synthetic-old', 'Short-1', undefined, 'Contraseña nueva', 'La contraseña debe tener al menos 10 caracteres.'],
    ['synthetic-old', 'onlylowercase', undefined, 'Contraseña nueva', 'Combina al menos 3: minúsculas, mayúsculas, números o símbolos.'],
    ['synthetic-old', 'Synthetic-new-1', 'other', 'Repite la contraseña nueva', 'Las contraseñas no coinciden.'],
  ])('stops before sending and points at the wrong field (%#)', (current, next, confirmation, label, message) => {
    const request = vi.fn();
    render(<ChangePasswordModal request={request} onClose={() => {}} />);
    fill(current, next, confirmation);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(label)).toHaveFocus();
    expect(request).not.toHaveBeenCalled();
  });

  it('explains a wrong current password and lets the person try again', async () => {
    const request = vi.fn(async () => new Response('{}', { status: 403 }));
    render(<ChangePasswordModal request={request} onClose={() => {}} />);
    fill('wrong', 'Synthetic-new-1');
    expect(await screen.findByText(/La contraseña actual no es correcta/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar contraseña' })).toBeEnabled();
  });
});
