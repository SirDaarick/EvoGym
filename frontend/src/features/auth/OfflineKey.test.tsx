import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { openLocalDb } from '../../offline/db';
import { verifyOfflineKey } from '../../offline/offlineKey';
import { OfflineKeySetup } from './OfflineKey';

const enter = vi.hoisted(() => vi.fn());
vi.mock('./ProductAccessProvider', () => ({
  useProductAccess: () => ({ enter, principal: { kind: 'employee', identity: { id: 'ana', display_name: 'Ana' }, branch: { profile_id: 'p' }, session: {} } }),
}));

it('saves the key only after the server accepts the PIN', async () => {
  const onClose = vi.fn();
  const view = (open: boolean) => <OfflineKeySetup staffId="ana" open={open} onOpen={() => undefined} onClose={onClose} />;
  const { rerender } = render(view(false));
  expect(await screen.findByRole('button', { name: 'Crear clave' })).toBeInTheDocument();
  rerender(view(true));

  const fill = (key: string, pin: string) => {
    fireEvent.change(screen.getByLabelText(/Nueva clave/), { target: { value: key } });
    fireEvent.change(screen.getByLabelText('Repite la clave'), { target: { value: key } });
    fireEvent.change(screen.getByLabelText('Tu PIN de seis dígitos'), { target: { value: pin } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar clave' }));
  };
  fill('246810', '246810');
  expect(await screen.findByText('Usa al menos 12 caracteres.')).toBeInTheDocument();
  expect(enter).not.toHaveBeenCalled();

  enter.mockRejectedValueOnce(new Error('401'));
  fill('gato verde 77', '000000');
  expect(await screen.findByText('El PIN no pudo verificarse. Inténtalo de nuevo.')).toBeInTheDocument();
  expect(await openLocalDb().offline_credentials.count()).toBe(0);

  enter.mockResolvedValueOnce({ accessToken: 'token' });
  fill('gato verde 77', '246810');
  await waitFor(() => expect(onClose).toHaveBeenCalled(), { timeout: 5000 });
  expect((await verifyOfflineKey(openLocalDb(), 'ana', 'gato verde 77')).success).toBe(true);
  expect(screen.queryByRole('button', { name: 'Crear clave' })).toBeNull();
});
