import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminAuthHttpError, AdminAuthNetworkError, type AdminAuthClient } from '../../api/adminAuthApi';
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
    expect(await screen.findByRole('heading', { level: 1, name: 'Revisa tu correo' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Si la cuenta existe');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Volver a iniciar sesión' })).toHaveAttribute('href', '/');
    expect(screen.getByText('EvoGym')).toBeInTheDocument();
    expect(startRecovery).toHaveBeenCalledWith('admin@example.test');
  });

  it('requires matching new password confirmation and clears secrets after success', async () => {
    const token = 'd'.repeat(43);
    const completeRecovery = vi.fn().mockResolvedValue(undefined);
    render(<AdminRecoveryPage token={token} client={client(vi.fn(), completeRecovery)} />);
    fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: 'New synthetic password' } });
    fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), { target: { value: 'different password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Las contraseñas no coinciden');
    expect(screen.getByLabelText('Repite la contraseña nueva')).toBeInvalid();
    expect(screen.getByLabelText('Repite la contraseña nueva')).toHaveFocus();
    expect(screen.getByLabelText('Contraseña nueva')).toBeValid();
    for (const label of ['Contraseña nueva', 'Repite la contraseña nueva']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'Syntheti1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('al menos 10 caracteres');
    expect(screen.getByLabelText('Contraseña nueva')).toBeInvalid();
    expect(screen.getByLabelText('Contraseña nueva')).toHaveFocus();
    for (const label of ['Contraseña nueva', 'Repite la contraseña nueva']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'synthetic-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Combina al menos 3');
    expect(screen.getByLabelText('Contraseña nueva')).toBeInvalid();
    expect(completeRecovery).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Contraseña nueva'), { target: { value: 'New synthetic password' } });
    fireEvent.change(screen.getByLabelText('Repite la contraseña nueva'), { target: { value: 'New synthetic password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Contraseña actualizada' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Se cerraron todas tus sesiones');
    expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '/');
    expect(completeRecovery).toHaveBeenCalledWith(token, 'New synthetic password');
    expect(document.querySelector('input')).toBeNull();
    expect(document.body).not.toHaveTextContent(token);
  });

  it.each([
    [new AdminAuthHttpError(400, 'x'), /Este enlace ya no sirve/],
    [new AdminAuthHttpError(429, 'x'), /Demasiados intentos/],
    [new AdminAuthHttpError(500, 'x'), /No se pudo guardar/],
    [new AdminAuthNetworkError(), /No se pudo guardar/],
  ])('explains a failed password change (%s) and lets the person retry', async (reason, message) => {
    render(<AdminRecoveryPage token={'e'.repeat(43)} client={client(vi.fn(), vi.fn().mockRejectedValue(reason))} />);
    for (const label of ['Contraseña nueva', 'Repite la contraseña nueva']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'New synthetic password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar contraseña' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Guardar contraseña' })).toBeEnabled();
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
