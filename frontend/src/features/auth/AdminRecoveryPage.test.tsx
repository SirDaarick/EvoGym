import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AdminAuthClient } from '../../api/adminAuthApi';
import { AdminRecoveryPage } from './AdminRecoveryPage';

function client(startRecovery: ReturnType<typeof vi.fn>, completeRecovery: ReturnType<typeof vi.fn>) {
  return { startRecovery, completeRecovery } as unknown as AdminAuthClient;
}

describe('AdminRecoveryPage', () => {
  it('uses an enumeration-safe start response and sends only an explicit request', async () => {
    const startRecovery = vi.fn().mockResolvedValue(undefined);
    render(<AdminRecoveryPage client={client(startRecovery, vi.fn())} />);
    expect(startRecovery).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Correo o usuario'), { target: { value: 'admin@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar correo' }));
    expect(await screen.findByRole('status')).toHaveTextContent('If the account is eligible');
    expect(startRecovery).toHaveBeenCalledWith('admin@example.test');
  });

  it('requires matching new password confirmation and clears secrets after success', async () => {
    const token = 'd'.repeat(43);
    const completeRecovery = vi.fn().mockResolvedValue(undefined);
    render(<AdminRecoveryPage token={token} client={client(vi.fn(), completeRecovery)} />);
    fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: 'new synthetic password' } });
    fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), { target: { value: 'different password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Las contraseñas no coinciden');
    for (const label of ['Contraseña nueva', 'Repite la contraseña nueva']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('al menos 14 caracteres');
    expect(completeRecovery).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: 'new synthetic password' } });
    fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), { target: { value: 'new synthetic password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('status')).toHaveTextContent('All Admin sessions have been revoked');
    expect(completeRecovery).toHaveBeenCalledWith(token, 'new synthetic password');
    expect(screen.getByLabelText('Contraseña nueva')).toHaveValue('');
    expect(screen.getByLabelText('Repite la contraseña nueva')).toHaveValue('');
    expect(document.body).not.toHaveTextContent(token);
  });

  it('does not send arbitrary server details to the page', async () => {
    const startRecovery = vi.fn().mockRejectedValue(new Error('private diagnostics'));
    render(<AdminRecoveryPage client={client(startRecovery, vi.fn())} />);
    fireEvent.change(screen.getByLabelText('Correo o usuario'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar correo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo completar');
    expect(document.body).not.toHaveTextContent('private diagnostics');
  });
});
