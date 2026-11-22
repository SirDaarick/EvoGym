export const MEMBER_SEARCH_DEBOUNCE_MS = 180;

export function matchesMemberSearch(
  member: { full_name: string; preferred_name?: string | null; phone?: string; member_number?: string | number | null },
  normalizedQuery: string,
): boolean {
  return `${member.preferred_name ?? ''} ${member.full_name} ${member.phone ?? ''} ${member.member_number ?? ''}`
    .toLocaleLowerCase('es-MX')
    .includes(normalizedQuery);
}

export function nextMemberResultIndex(current: number, size: number, direction: 1 | -1): number {
  return current < 0 ? (direction === 1 ? 0 : size - 1) : (current + direction + size) % size;
}
