import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceptionLock } from './ReceptionLock';

const { access } = vi.hoisted(() => ({ access: { principal: null as any, device: null as any, lock: () => {}, enter: vi.fn() } }));
vi.mock('./ProductAccessProvider', () => ({ useProductAccess: () => {
  const [locked, setLocked] = useState(false);
  access.lock = () => setLocked(true);
  return { ...access, locked, enter: async (...args: unknown[]) => { const outcome = await access.enter(...args); setLocked(false); return outcome; } };
} }));

const employee = (purpose: string) => ({
  kind: 'employee', identity: { id: 'ana', display_name: 'Ana Perez' }, branch: { profile_id: 'p', branch_id: 'b', branch_name: 'Centro' },
  session: { purpose, accessToken: 'token' },
});
const admin = { kind: 'admin', identity: { id: 'admin', display_name: 'Admin' } };
const MINUTE = 60_000;

function Sale() {
  const [items, setItems] = useState(0);
  return <button type="button" onClick={() => setItems(value => value + 1)}>Venta: {items}</button>;
}
const LockButton = () => <button type="button" onClick={() => access.lock()}>Bloquear</button>;
const pinField = () => screen.queryByLabelText('Ingresa el PIN de seis dígitos para Ana Perez');

describe('reception inactivity lock', () => {
  const onLeave = vi.fn(async () => {});
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    access.principal = employee('reception');
    access.device = { kind: 'station', branchId: 'b', branchName: 'Centro' };
    access.enter.mockReset();
    onLeave.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('locks only on request, never by itself, and keeps the sale in progress', async () => {
    render(<><Sale /><LockButton /><ReceptionLock onLeave={onLeave} /></>);
    const sale = screen.getByRole('button', { name: 'Venta: 0' });
    fireEvent.click(sale);
    act(() => { vi.advanceTimersByTime(60 * MINUTE); });
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    fireEvent.pointerDown(sale);
    expect(pinField()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(pinField()).not.toBeNull();

    access.enter.mockRejectedValueOnce(new Error('denied'));
    fireEvent.change(pinField()!, { target: { value: '000000' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('El PIN no pudo verificarse');

    access.enter.mockResolvedValueOnce({ accessToken: 'new' });
    fireEvent.change(pinField()!, { target: { value: '246810' } });
    await waitFor(() => expect(pinField()).toBeNull());
    expect(access.enter).toHaveBeenLastCalledWith(access.principal.identity, access.principal.branch, '246810');
    expect(screen.getByRole('button', { name: 'Venta: 1' })).toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('never locks an employee phone', () => {
    access.principal = employee('phone');
    access.device = { kind: 'phone' };
    render(<ReceptionLock onLeave={onLeave} />);
    act(() => { vi.advanceTimersByTime(30 * MINUTE); });
    expect(pinField()).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('signs out an Admin after fifteen idle minutes on a reception computer', () => {
    access.principal = admin;
    render(<ReceptionLock onLeave={onLeave} />);
    act(() => { vi.advanceTimersByTime(14 * MINUTE); });
    fireEvent.pointerDown(document.body);
    act(() => { vi.advanceTimersByTime(14 * MINUTE); });
    expect(onLeave).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(MINUTE + 5_000); });
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('signs out an Admin on the first touch after the reception computer slept', () => {
    access.principal = admin;
    render(<ReceptionLock onLeave={onLeave} />);
    vi.setSystemTime(Date.now() + 20 * MINUTE);
    fireEvent.pointerDown(document.body);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('never signs out an idle Admin on their own computer', () => {
    access.principal = admin;
    access.device = null;
    render(<ReceptionLock onLeave={onLeave} />);
    act(() => { vi.advanceTimersByTime(60 * MINUTE); });
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    fireEvent.pointerDown(document.body);
    expect(onLeave).not.toHaveBeenCalled();
  });
});
