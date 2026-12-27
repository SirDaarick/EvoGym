import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { isComposing } from '@/shared/isComposing';
import { useIsDarkMode } from '@/shared/theme';
import AnimatedList from '@/features/catalog/react-bits/AnimatedList';
import type { SearchMember } from './useMemberSearch';
import { nextMemberResultIndex } from '@/features/members/memberSearchMatching';

type PickerResult = SearchMember & { detail?: string };
const EMPTY_RESULTS: PickerResult[] = [];

interface Props {
  member: SearchMember | null;
  query: string;
  results?: PickerResult[];
  groups?: { label: string; items: PickerResult[] }[];
  locked: boolean;
  onQueryChange(query: string): void;
  onSelect(member: SearchMember): void;
  onClear(): void;
  onSearchOpen?: () => void;
  label?: string;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
  keepOpenOnSelect?: boolean;
  emptyMessage?: string;
  showClearQuery?: boolean;
}

export function MemberAssignmentField({ member, query, results = EMPTY_RESULTS, groups, locked, onQueryChange, onSelect, onClear, onSearchOpen, label = 'Asignar socio', placeholder, inputRef, keepOpenOnSelect = false, emptyMessage, showClearQuery }: Props) {
  const id = useId();
  const listboxId = `${id}-results`;
  const dark = useIsDarkMode();
  const [open, setOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, [open]);

  const entries = groups ? groups.flatMap(group => group.items) : results;
  const showResults = !locked && !member && open && entries.length > 0;
  const showEmpty = !locked && !member && open && entries.length === 0 && Boolean(emptyMessage);
  const selectedIndex = entries.findIndex(item => item.id === highlightedId);
  const toListItem = (item: PickerResult) => ({
    id: item.id, title: item.full_name, description: item.detail || item.phone || undefined,
    meta: item.detail ? item.phone || undefined : undefined,
  });
  function selectMember(id: string) {
    if (locked || member) return;
    const selected = entries.find(item => item.id === id);
    if (!selected) return;
    onSelect(selected);
    setHighlightedId(null);
    if (!keepOpenOnSelect) setOpen(false);
  }

  return <div className={`cart-member-section${showResults || showEmpty ? ' is-dropdown-open' : ''}`}><div className="field"><label htmlFor={id}>{label}</label>
    <div className="cart-member-search" ref={containerRef}>
      <div className="cart-member-search-input-wrap">
        <input
          id={id}
          ref={inputRef}
          role="combobox"
          placeholder={placeholder}
          autoComplete="off"
          aria-expanded={showResults}
          aria-autocomplete="list"
          aria-controls={showResults ? listboxId : undefined}
          aria-activedescendant={showResults && selectedIndex >= 0 ? `${id}-item-${selectedIndex}` : undefined}
          value={member?.full_name ?? query}
          disabled={locked || !!member}
          onChange={event => {
            onQueryChange(event.target.value);
            setOpen(true);
            setHighlightedId(null);
          }}
          onFocus={() => { setOpen(true); onSearchOpen?.(); }}
          onKeyDown={event => {
            if (isComposing(event.nativeEvent)) return;
            if (event.key === 'Escape' && open) {
              if (showResults || showEmpty) {
                event.stopPropagation();
                // A native dialog closes on any Escape whose default was not prevented.
                event.preventDefault();
              }
              setOpen(false);
              setHighlightedId(null);
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              if (!entries.length) return;
              event.preventDefault();
              setOpen(true);
              const direction = event.key === 'ArrowDown' ? 1 : -1;
              const next = nextMemberResultIndex(selectedIndex, entries.length, direction);
              setHighlightedId(entries[next].id);
            } else if (event.key === 'Enter' && open && selectedIndex >= 0) {
              event.preventDefault();
              selectMember(entries[selectedIndex].id);
            }
          }}
        />
        {member && <button type="button" className="cart-search-clear-btn" aria-label="Desasignar socio" disabled={locked} onClick={() => { onClear(); setOpen(false); }}>×</button>}
        {!member && showClearQuery && query && <button type="button" className="cart-search-clear-btn" aria-label="Limpiar búsqueda" disabled={locked} onClick={() => { onQueryChange(''); setHighlightedId(null); document.getElementById(id)?.focus(); }}>×</button>}
      </div>
      {showResults && <div className="cart-member-dropdown" onMouseDown={event => event.preventDefault()}>
        <AnimatedList
          id={`${id}-item`}
          listboxId={listboxId}
          ariaLabel="Resultados de socios"
          tabIndex={-1}
          items={groups ? undefined : entries.map(toListItem)}
          groups={groups?.filter(group => group.items.length > 0).map(group => ({ label: group.label, items: group.items.map(toListItem) }))}
          selectedIndex={selectedIndex}
          onSelectedIndexChange={index => setHighlightedId(entries[index]?.id ?? null)}
          onItemSelect={item => { if (typeof item !== 'string' && typeof item.id === 'string') selectMember(item.id); }}
          theme={dark ? 'dark' : 'light'}
          accentColor="#FC6C06"
          frame={false}
          loop={false}
          animation="pop"
          width="100%"
          maxHeight={260}
        />
      </div>}
      {showEmpty && <div className="cart-member-dropdown"><p role="status" className="cart-no-members-msg">{emptyMessage}</p></div>}
    </div>
  </div></div>;
}
