import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminAuthClient } from '../../api/adminAuthApi';
import { openLocalDb } from '../../offline/db';
import { registerOfflineKey } from '../../offline/offlineKey';
import { ProductAccessProvider, useProductAccess } from './ProductAccessProvider';
import { ReceptionLock } from './ReceptionLock';

const E = '223e4567-e89b-42d3-a456-426614174000';
const P = '323e4567-e89b-42d3-a456-426614174000';
const B = '423e4567-e89b-42d3-a456-426614174000';
const API = 'https://api.example.test';
const identities = [{ id: E, kind: 'employee', display_name: 'Ana Perez', is_owner: false, can_manage_employees: false, branch_profiles: [{ profile_id: P, branch_id: B, branch_name: 'Centro' }] }];
const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps the server session when the screen is unlocked during an internet outage', async () => {
  let online = true;
  let live = '';
  let issued = 0;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!online) throw new TypeError('offline');
    const path = new URL(String(input), API).pathname;
    const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '') ?? '';
    if (path === '/api/v1/auth/refresh') return json(401);
    if (path.endsWith('/context')) return json(200, { identities, device: { kind: 'station', branch_id: B, branch_name: 'Centro' } });
    if (path.endsWith('/profile-access/sessions')) {
      live = String(++issued).padStart(43, 'a');
      return json(201, { access_token: live, token_type: 'bearer', expires_at: new Date(Date.now() + 9e6).toISOString(), purpose: 'reception', identity: { id: E, kind: 'employee' }, profile: { id: P, branch_id: B } });
    }
    if (path.endsWith('/sessions/logout')) return json(token.startsWith('a') ? 204 : 401);
    return json(token === live ? 200 : 401, {});
  }) as unknown as typeof fetch;
  let access!: ReturnType<typeof useProductAccess>;
  function Probe() { access = useProductAccess(); return access.principal ? <ReceptionLock onLeave={access.leaveProfile} /> : null; }
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setInterval', 'clearInterval', 'Date'] });
  render(<MemoryRouter><ProductAccessProvider client={new AdminAuthClient({ apiOrigin: API, fetchImpl })} apiOrigin={API} fetchImpl={fetchImpl}><Probe /></ProductAccessProvider></MemoryRouter>);
  await waitFor(() => expect(access.loading).toBe(false));
  await act(async () => { await access.enter(access.identities[0], access.identities[0].branch_profiles[0], '246810'); });
  await act(async () => { await registerOfflineKey(openLocalDb(), E, 'gato verde 77'); });
  const connection = (value: boolean) => act(() => { online = value; window.dispatchEvent(new Event(value ? 'online' : 'offline')); });

  const field = () => screen.queryByLabelText(online ? 'Ingresa el PIN de seis dígitos para Ana Perez' : 'Clave sin internet de Ana Perez');
  const lockAndUnlock = async () => {
    // The idle timer starts again a moment after unlocking, so keep the clock moving until it fires.
    for (let tries = 0; tries < 5 && !field(); tries++) {
      await act(async () => { vi.advanceTimersByTime(16 * 60_000); await new Promise(resolve => setTimeout(resolve, 50)); });
    }
    expect(field()).not.toBeNull();
    if (!online) {
      fireEvent.change(field()!, { target: { value: '246810' } });
      fireEvent.click(screen.getByRole('button', { name: 'Entrar sin internet' }));
      await screen.findByText(/Clave incorrecta/, undefined, { timeout: 5000 });
    }
    fireEvent.change(field()!, { target: { value: online ? '246810' : 'gato verde 77' } });
    if (!online) fireEvent.click(screen.getByRole('button', { name: 'Entrar sin internet' }));
    await waitFor(() => expect(field()).toBeNull(), { timeout: 5000 });
  };

  connection(false);
  await lockAndUnlock();
  connection(true);
  expect((await access.request('/api/v1/members')).status).toBe(200);
  await lockAndUnlock();
  await lockAndUnlock();
  expect((await access.request('/api/v1/members')).status).toBe(200);
  await act(async () => { await access.leaveProfile(); });
  expect(access.principal).toBeNull();
}, 30_000);
