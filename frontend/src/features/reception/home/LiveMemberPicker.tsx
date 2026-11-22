import type { ComponentProps } from 'react';
import type { AuthenticatedRequest } from '@/api/http';
import { MemberAssignmentField } from './MemberAssignmentField';
import { useMemberSearch } from './useMemberSearch';

type Props = Omit<ComponentProps<typeof MemberAssignmentField>, 'query' | 'results' | 'onQueryChange' | 'onSearchOpen'> & {
  request: AuthenticatedRequest;
  actorId?: string;
  allowOffline?: boolean;
};

export function LiveMemberPicker({ request, actorId, allowOffline = false, onClear, ...field }: Props) {
  const search = useMemberSearch(request, actorId, field.locked || field.member !== null, allowOffline);
  return <MemberAssignmentField {...field} query={search.query} results={search.members}
    onQueryChange={search.setQuery} onSearchOpen={search.openSearch}
    onClear={() => { search.setQuery(''); onClear(); }} />;
}
