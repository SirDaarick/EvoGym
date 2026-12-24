import { useCallback, useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listMembers, MemberApiError, type AuthenticatedRequest, type MemberListItemDTO } from '@/api/membersApi';
import { queryKeys } from '@/api/queryKeys';
import { openLocalDb } from '@/offline/db';
import { isOnlineHint } from '@/offline/connectivity';
import { matchesMemberSearch, MEMBER_SEARCH_DEBOUNCE_MS } from '@/features/members/memberSearchMatching';

export type SearchMember = { id: string; full_name: string; phone: string; credit_balance_minor?: number };
type Directory = { items: MemberListItemDTO[]; total: number };

const NO_MEMBERS: SearchMember[] = [];
const MIN_LENGTH = 2;
const LIMIT = 20;
const DIRECTORY_LIMIT = 100;

/** Separate from `members.search` so the shared per-term search cache is not overwritten. */
const directoryKey = (identityId: string | undefined) => ['members', 'directory', identityId ?? 'anon'] as const;

const toSearchMember = (item: MemberListItemDTO): SearchMember => ({
  id: item.id,
  full_name: item.full_name,
  phone: item.phone,
  credit_balance_minor: item.credit_balance_minor,
});

async function searchLocalMembers(term: string): Promise<SearchMember[]> {
  try {
    const db = openLocalDb();
    const lower = term.toLowerCase();
    const all = await db.members.toArray();
    const matches = all.filter(m => {
      const num = m.member_number != null ? String(m.member_number).toLowerCase() : '';
      const name = typeof m.full_name === 'string' ? m.full_name.toLowerCase() : '';
      const tokens = Array.isArray(m.nameTokens) ? m.nameTokens : [];
      return (
        num.includes(lower) ||
        name.includes(lower) ||
        tokens.some(t => typeof t === 'string' && t.toLowerCase().includes(lower))
      );
    }).slice(0, LIMIT);
    return matches.map(m => ({
      id: m.member_id,
      full_name: typeof m.full_name === 'string' ? m.full_name : m.member_id,
      phone: typeof m.phone_last4 === 'string' ? `***${m.phone_last4}` : '',
    }));
  } catch {
    return NO_MEMBERS;
  }
}

/**
 * Debounced member search; `disabled` (a member is already assigned) yields no results.
 * `openSearch` warms the first directory page so typed terms filter locally; the network
 * search only runs when that page cannot hold the whole directory.
 */
export function useMemberSearch(request: AuthenticatedRequest, identityId: string | undefined, disabled: boolean, allowOffline = true) {
  const instanceId = useId();
  const scope = identityId ?? `picker:${instanceId}`;
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const term = query.trim();
  const normalizedTerm = term.toLocaleLowerCase('es-MX');
  const openSearch = useCallback(() => setDirectoryOpen(true), []);

  useEffect(() => {
    if (term.length < MIN_LENGTH) { setDebounced(''); return; }
    const timer = window.setTimeout(() => setDebounced(term), MEMBER_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [term]);

  const directory = useQuery({
    queryKey: directoryKey(scope),
    queryFn: async (): Promise<Directory | null> => {
      if (!isOnlineHint()) return null;
      try {
        const res = await listMembers(request, { page: 1, limit: DIRECTORY_LIMIT });
        const items = Array.isArray(res.items) ? res.items : [];
        return { items, total: typeof res.total === 'number' ? res.total : items.length };
      } catch {
        return null;
      }
    },
    enabled: directoryOpen && !disabled,
    retry: false,
  });

  const page = directory.data ?? null;
  const widerDirectory = page !== null && page.total > page.items.length;
  const waitingForDirectory = directoryOpen && !directory.isFetched;
  const remoteActive = !disabled && term.length >= MIN_LENGTH && debounced === term
    && !waitingForDirectory && (page === null || widerDirectory);

  const search = useQuery({
    queryKey: [...queryKeys.members.search(scope, debounced), allowOffline],
    queryFn: async (): Promise<SearchMember[]> => {
      if (!isOnlineHint()) return allowOffline ? searchLocalMembers(debounced) : NO_MEMBERS;
      try {
        const res = await listMembers(request, { page: 1, limit: LIMIT, search: debounced });
        return (Array.isArray(res.items) ? res.items : []).slice(0, LIMIT).map(toSearchMember);
      } catch (reason) {
        // The local copy covers an outage, not a server that refused this person.
        if (reason instanceof MemberApiError && (reason.status === 401 || reason.status === 403)) return NO_MEMBERS;
        return allowOffline ? searchLocalMembers(debounced) : NO_MEMBERS;
      }
    },
    enabled: remoteActive,
    retry: false,
  });

  const cached = page === null || term.length < MIN_LENGTH
    ? null
    : page.items.filter(item => matchesMemberSearch(item, normalizedTerm)).slice(0, LIMIT).map(toSearchMember);
  const remoteResults = remoteActive ? search.data : undefined;
  let members = NO_MEMBERS;
  if (!disabled && term.length >= MIN_LENGTH) {
    members = widerDirectory ? remoteResults ?? cached ?? NO_MEMBERS : cached ?? remoteResults ?? NO_MEMBERS;
  }

  return { query, setQuery, members, openSearch };
}
