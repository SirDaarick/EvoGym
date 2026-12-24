import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminTotpCard } from './AdminTotpCard';

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKQR'),
  },
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('AdminTotpCard', () => {
  it('completes setup, displays QR and backup codes, and disables TOTP', async () => {
    let enabled = false;
    const request = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/admin/totp/status') {
        return json({ enabled, enabled_at: enabled ? '2026-12-11T06:00:00Z' : null, backup_codes_remaining: enabled ? 8 : 0 });
      }
      if (path === '/api/v1/admin/totp/setup' && init?.method === 'POST') {
        return json({
          secret: 'JBSWY3DPEHPK3PXP',
          otpauth_uri: 'otpauth://totp/EvoGym:owner@example.com?secret=JBSWY3DPEHPK3PXP&issuer=EvoGym',
          issuer: 'EvoGym',
          account_name: 'owner@example.com',
        });
      }
      if (path === '/api/v1/admin/totp/confirm' && init?.method === 'POST') {
        enabled = true;
        return json({
          enabled: true,
          enabled_at: '2026-12-11T06:00:00Z',
          backup_codes: ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF', 'GGGG-HHHH', 'JJJJ-KKKK', 'LLLL-MMMM', 'NNNN-PPPP', 'QQQQ-RRRR'],
          backup_codes_remaining: 8,
        });
      }
      if (path === '/api/v1/admin/totp/disable' && init?.method === 'POST') {
        enabled = false;
        return json({ enabled: false, enabled_at: null, backup_codes_remaining: 0 });
      }
      return json({}, 404);
    });

    render(<AdminTotpCard request={request} />);

    await screen.findByRole('button', { name: 'Configurar Google Authenticator' });
    fireEvent.change(screen.getByLabelText('Contraseña actual'), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Configurar Google Authenticator' }));

    await screen.findByAltText('Código QR para Google Authenticator');
    expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/v1/admin/totp/setup',
      expect.objectContaining({ body: JSON.stringify({ password: 'secret-pass' }) }));

    fireEvent.change(screen.getByLabelText('2. Código de 6 dígitos para confirmar'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar y activar' }));

    await screen.findByText('AAAA-BBBB');
    expect(screen.getByText('Activo')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar autenticador' }));
    fireEvent.change(screen.getByLabelText('Contraseña actual'), { target: { value: 'secret-pass' } });
    fireEvent.change(screen.getByLabelText('Código de autenticador o respaldo'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));

    await waitFor(() => expect(screen.getByText('Sin configurar')).toBeInTheDocument());
  });
});
