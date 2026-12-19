import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DevicePairingModal } from './DevicePairingModal';

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async (text: string) => `data:image/png;base64,${btoa(text)}`) } }));
const adminSession = vi.hoisted(() => ({ current: null as null | { status: string; request: ReturnType<typeof vi.fn> } }));
vi.mock('../auth/AdminSessionProvider', () => ({ useOptionalAdminSession: () => adminSession.current }));

describe('DevicePairingModal', () => {
  beforeEach(() => {
    localStorage.clear();
    adminSession.current = null;
  });

  it('issues a server code that can be copied and shared by WhatsApp', async () => {
    const user = userEvent.setup();
    const staffId = '323e4567-e89b-42d3-a456-426614174000';
    adminSession.current = {
      status: 'authenticated',
      request: vi.fn(async (path: string) => {
        if (path === '/api/v1/admin/devices') return new Response(JSON.stringify({ devices: [] }));
        if (path === `/api/v1/admin/staff/${staffId}/device-pairing`) return new Response(JSON.stringify({ id: '423e4567-e89b-42d3-a456-426614174000', pairing_code: '481926', expires_at: '2030-01-01T00:10:00Z' }));
        throw new Error(`Unexpected request: ${path}`);
      }),
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(<DevicePairingModal isOpen staff={null} serverIdentity={{ staffId, staffName: 'Ana Pérez', contextId: 'branch-a' }} onClose={vi.fn()} />);

    expect(screen.getByRole('heading', { name: /vincular dispositivo/i })).toBeVisible();
    await user.click(await screen.findByRole('button', { name: /generar nuevo/i }));
    expect(await screen.findByTestId('pairing-code-display')).toHaveTextContent('481-926');
    expect(screen.getByText(/restantes/i)).toBeVisible();
    const qr = await screen.findByRole('img', { name: /código QR/i });
    expect(atob(qr.getAttribute('src')!.split(',')[1])).toBe(`${window.location.origin}/profiles#codigo=481926`);

    await user.click(screen.getByRole('button', { name: /copiar código/i }));
    expect(writeText).toHaveBeenCalledWith('481-926');
    expect(screen.getByText(/¡código copiado!/i)).toBeVisible();

    await user.click(screen.getByRole('button', { name: /enviar por whatsapp/i }));
    expect(openSpy).toHaveBeenCalledWith(expect.stringContaining('https://wa.me/?text='), '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
    expect(localStorage.getItem('evogym:pairing_codes')).toBeNull();
  });

  it('fails closed for API identity without Admin authority and never creates local pairing state', async () => {
    render(
      <DevicePairingModal
        isOpen
        staff={null}
        serverIdentity={{ staffId: '323e4567-e89b-42d3-a456-426614174000', staffName: 'Ana Pérez', contextId: 'branch-a' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/sesión Admin no está disponible/i);
    expect(screen.getByTestId('pairing-code-display')).not.toHaveTextContent(/\d{3}-\d{3}/);
    expect(screen.getByRole('button', { name: /generar nuevo/i })).toBeDisabled();
    expect(screen.getByText(/No hay teléfonos vinculados activos/i)).toBeInTheDocument();
    expect(localStorage.getItem('evogym:pairing_codes')).toBeNull();
    expect(localStorage.getItem('evogym:paired_devices')).toBeNull();
  });

  it('rejects an invalid explicit API staff identity', async () => {
    render(
      <DevicePairingModal
        isOpen
        staff={null}
        serverIdentity={{ staffId: 'staff-sheila', staffName: 'Ana Pérez', contextId: 'branch-a' }}
        onClose={vi.fn()}
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/identificador válido/i);
    expect(screen.getByTestId('pairing-code-display')).not.toHaveTextContent(/\d{3}-\d{3}/);
    expect(localStorage.getItem('evogym:pairing_codes')).toBeNull();
  });
});
