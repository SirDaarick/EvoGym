import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '@/test/renderWithQuery';
import type { AuthenticatedRequest } from '@/api/http';
import type { MemberListItemDTO, MemberListResponse } from '@/api/membersApi';

const api = vi.hoisted(() => ({
  online: true,
  local: [] as Array<{
    member_id: string;
    full_name: string;
    phone_last4?: string | null;
    member_number?: string | number | null;
    nameTokens?: string[];
  }>,
  list: vi.fn(),
}));

vi.mock('@/api/membersApi', async original => ({
  ...(await original<typeof import('@/api/membersApi')>()),
  listMembers: api.list,
}));
vi.mock('@/offline/connectivity', () => ({ isOnlineHint: () => api.online }));
vi.mock('@/offline/db', () => ({ openLocalDb: () => ({ members: { toArray: async () => api.local } }) }));

import { useMemberSearch } from './useMemberSearch';

const request = vi.fn() as unknown as AuthenticatedRequest;
const directoryKey = ['members', 'directory', 'actor'] as const;

function dto(index: number, overrides: Partial<MemberListItemDTO> = {}): MemberListItemDTO {
  return {
    id: `m-${index}`,
    member_number: `SOC-${index}`,
    full_name: `Member ${index}`,
    preferred_name: null,
    phone: `555000${index}`,
    status: 'active',
    joined_on: '2026-01-01',
    credit_balance_minor: index * 100,
    emergency_contact_name: null,
    emergency_contact_phone: null,
    photo_url: null,
    ...overrides,
  };
}

function page(items: MemberListItemDTO[], total = items.length): MemberListResponse {
  return { items, total, page: 1, limit: 100, pages: Math.max(1, Math.ceil(total / 100)) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => { resolve = res; });
  return { promise, resolve };
}

function setup(initialDisabled = false) {
  const client = createTestQueryClient();
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const view = renderHook(
    ({ disabled }: { disabled: boolean }) => useMemberSearch(request, 'actor', disabled),
    { wrapper: Wrapper, initialProps: { disabled: initialDisabled } },
  );
  return { ...view, client };
}

describe('useMemberSearch cached directory', () => {
  beforeEach(() => {
    api.online = true;
    api.local = [];
    api.list.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('filters the loaded directory immediately without another request', async () => {
    api.list.mockResolvedValueOnce(page([
      dto(1, { full_name: 'Ana López', credit_balance_minor: 4500 }),
      dto(2, { full_name: 'Bea Ruiz', preferred_name: 'Bibi', member_number: 'SOC-900' }),
    ]));
    const { result, client } = setup();
    expect(api.list).not.toHaveBeenCalled();

    act(() => result.current.openSearch());
    await waitFor(() => expect(client.getQueryState(directoryKey)?.status).toBe('success'));
    expect(api.list).toHaveBeenCalledTimes(1);
    expect(api.list.mock.calls[0][1]).toEqual({ page: 1, limit: 100 });

    act(() => result.current.setQuery('ana'));
    expect(result.current.members).toEqual([
      { id: 'm-1', full_name: 'Ana López', phone: '5550001', credit_balance_minor: 4500 },
    ]);

    act(() => result.current.setQuery('bibi'));
    expect(result.current.members.map(member => member.id)).toEqual(['m-2']);
    act(() => result.current.setQuery('900'));
    expect(result.current.members.map(member => member.id)).toEqual(['m-2']);
    act(() => result.current.setQuery('nomatch'));
    expect(result.current.members).toEqual([]);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('searches the wider directory after the 180 ms debounce when the first page is partial', async () => {
    vi.useFakeTimers();
    const directory = deferred<MemberListResponse>();
    const remote = deferred<MemberListResponse>();
    api.list.mockReturnValueOnce(directory.promise).mockReturnValueOnce(remote.promise);
    const { result, client } = setup();

    act(() => result.current.openSearch());
    await act(async () => { directory.resolve(page(Array.from({ length: 100 }, (_, i) => dto(i + 1)), 250)); });
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(client.getQueryState(directoryKey)?.status).toBe('success');

    act(() => result.current.setQuery('member 2'));
    expect(api.list).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(179); });
    expect(api.list).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.list.mock.calls[1][1]).toEqual({ page: 1, limit: 20, search: 'member 2' });

    await act(async () => { remote.resolve(page([dto(901, { full_name: 'Member 2 remote' })], 1)); });
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(result.current.members.map(member => member.id)).toEqual(['m-901']);
  });

  it('ignores a wider-directory response that belongs to a previous term', async () => {
    const stale = deferred<MemberListResponse>();
    const fresh = deferred<MemberListResponse>();
    api.list
      .mockResolvedValueOnce(page(Array.from({ length: 100 }, (_, i) => dto(i + 1)), 250))
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(fresh.promise);
    const { result, client } = setup();

    act(() => result.current.openSearch());
    await waitFor(() => expect(client.getQueryState(directoryKey)?.status).toBe('success'));

    act(() => result.current.setQuery('ana'));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    act(() => result.current.setQuery('bea'));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(3));

    await act(async () => { fresh.resolve(page([dto(3, { full_name: 'Bea Fresh' })], 1)); });
    await waitFor(() => expect(result.current.members.map(member => member.full_name)).toEqual(['Bea Fresh']));

    await act(async () => { stale.resolve(page([dto(1, { full_name: 'Ana Stale' })], 1)); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.members.map(member => member.full_name)).toEqual(['Bea Fresh']);
  });

  it('caps cached matches and hides results while a member is assigned', async () => {
    api.list.mockResolvedValueOnce(page(Array.from({ length: 30 }, (_, i) => dto(i + 1)), 30));
    const { result, client, rerender } = setup();

    act(() => result.current.openSearch());
    await waitFor(() => expect(client.getQueryState(directoryKey)?.status).toBe('success'));

    act(() => result.current.setQuery('member'));
    expect(result.current.members).toHaveLength(20);
    expect(api.list).toHaveBeenCalledTimes(1);

    rerender({ disabled: true });
    expect(result.current.members).toEqual([]);
  });

  it('falls back to the local directory when offline', async () => {
    api.online = false;
    api.local = [{ member_id: 'local-1', full_name: 'Ana Local', phone_last4: '4321' }];
    const { result, client } = setup();

    act(() => result.current.openSearch());
    await waitFor(() => expect(client.getQueryState(directoryKey)?.status).toBe('success'));
    expect(api.list).not.toHaveBeenCalled();

    act(() => result.current.setQuery('local'));
    await waitFor(() => expect(result.current.members).toEqual([
      { id: 'local-1', full_name: 'Ana Local', phone: '***4321' },
    ]));
  });

  it('falls back to the local directory when the directory request fails', async () => {
    api.local = [{ member_id: 'cached-1', full_name: 'Carlos Cached', phone_last4: '7788' }];
    api.list
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new Error('network'));
    const { result, client } = setup();

    act(() => result.current.openSearch());
    await waitFor(() => expect(client.getQueryState(directoryKey)?.status).toBe('success'));

    act(() => result.current.setQuery('carlos'));
    await waitFor(() => expect(result.current.members.map(member => member.id)).toEqual(['cached-1']));
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('keeps directories separate when two pickers lack a verified identity', async () => {
    const otherRequest = vi.fn() as unknown as AuthenticatedRequest;
    api.list.mockImplementation((source: AuthenticatedRequest) =>
      Promise.resolve(page([dto(source === request ? 1 : 2)])));
    const client = createTestQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => ({
      first: useMemberSearch(request, undefined, false, false),
      second: useMemberSearch(otherRequest, undefined, false, false),
    }), { wrapper });
    act(() => {
      result.current.first.openSearch();
      result.current.second.openSearch();
      result.current.first.setQuery('Member');
      result.current.second.setQuery('Member');
    });
    await waitFor(() => {
      expect(result.current.first.members.map(member => member.id)).toEqual(['m-1']);
      expect(result.current.second.members.map(member => member.id)).toEqual(['m-2']);
    });
    expect(api.list).toHaveBeenCalledTimes(2);
  });
});
