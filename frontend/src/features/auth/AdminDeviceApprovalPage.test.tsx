import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminAuthHttpError, AdminAuthNetworkError, type AdminAuthClient } from '../../api/adminAuthApi';
import { AdminDeviceApprovalPage } from './AdminDeviceApprovalPage';

function client(approveDevice: ReturnType<typeof vi.fn>) {
  return { approveDevice } as unknown as AdminAuthClient;
}

describe('AdminDeviceApprovalPage', () => {
  it('does not approve automatically and strips the secret from visible/storage surfaces', () => {
    const token = 'a'.repeat(43);
    const approveDevice = vi.fn();
    render(<AdminDeviceApprovalPage token={token} client={client(approveDevice)} />);
    expect(screen.getByRole('button', { name: 'Autorizar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Autorizar' })).toBeDisabled();
    expect(approveDevice).not.toHaveBeenCalled();
    expect(document.body).not.toHaveTextContent(token);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('submits only after explicit approval, suppresses duplicate clicks, and never signs in here', async () => {
    let finish!: () => void;
    const approveDevice = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<AdminDeviceApprovalPage token={'b'.repeat(43)} client={client(approveDevice)} />);
    fireEvent.change(screen.getByLabelText('Código que aparece en el otro equipo'), { target: { value: 'AB12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Autorizando…' }));
    expect(approveDevice).toHaveBeenCalledTimes(1);
    expect(approveDevice).toHaveBeenCalledWith('b'.repeat(43), 'AB12');
    finish();
    expect(await screen.findByRole('heading', { name: 'Equipo autorizado' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Vuelve al otro equipo');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('uses the sign-in layout', () => {
    render(<AdminDeviceApprovalPage token={'d'.repeat(43)} client={client(vi.fn())} />);
    expect(screen.getByText('EvoGym')).toBeInTheDocument();
    expect(screen.getByRole('main')).toContainElement(screen.getByRole('heading', { level: 1, name: 'Autorizar equipo' }));
  });

  it.each([
    [new AdminAuthHttpError(400, 'x'), /El código no coincide o el enlace ya no sirve/, true],
    [new AdminAuthHttpError(429, 'x'), /Demasiados intentos/, false],
    [new AdminAuthHttpError(500, 'x'), /No se pudo autorizar/, false],
    [new AdminAuthNetworkError(), /No se pudo autorizar/, false],
  ])('explains a failed approval (%s) and lets the person retry', async (reason, message, invalid) => {
    render(<AdminDeviceApprovalPage token={'e'.repeat(43)} client={client(vi.fn().mockRejectedValue(reason))} />);
    const input = screen.getByLabelText('Código que aparece en el otro equipo');
    fireEvent.change(input, { target: { value: 'AB12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    // Only a rejected code marks the field itself as wrong.
    if (invalid) {
      expect(input).toBeInvalid();
      expect(input).toHaveAccessibleDescription(message);
    } else expect(input).toBeValid();
    expect(screen.getByRole('button', { name: 'Autorizar' })).toBeEnabled();
  });

  it('ignores a completion that arrives after unmount', async () => {
    let finish!: () => void;
    const approveDevice = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
    const view = render(<AdminDeviceApprovalPage token={'c'.repeat(43)} client={client(approveDevice)} />);
    fireEvent.change(screen.getByLabelText('Código que aparece en el otro equipo'), { target: { value: 'AB12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Autorizar' }));
    view.unmount();
    finish();
    await waitFor(() => expect(approveDevice).toHaveBeenCalledTimes(1));
  });
});
