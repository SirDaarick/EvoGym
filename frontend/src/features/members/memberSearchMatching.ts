export const MEMBER_SEARCH_DEBOUNCE_MS = 180;

const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Every typed word must appear, in any order and with or without accents. */
export function matchesMemberSearch(
  member: { full_name: string; preferred_name?: string | null; phone?: string; member_number?: string | number | null },
  normalizedQuery: string,
): boolean {
  const text = fold(`${member.preferred_name ?? ''} ${member.full_name} ${member.phone ?? ''} ${member.member_number ?? ''}`);
  return fold(normalizedQuery).split(/\s+/).every(word => text.includes(word));
}

export function nextMemberResultIndex(current: number, size: number, direction: 1 | -1): number {
  return current < 0 ? (direction === 1 ? 0 : size - 1) : (current + direction + size) % size;
}
