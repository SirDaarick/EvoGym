import { Button } from '@/shared/ui';
import type { ModalKey } from './useReceptionModals';

const shortcutIcons = {
  gasto: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
      <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
      <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
    </svg>
  ),
  extra: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  ),
  guantes: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h8a4 4 0 0 1 4 4v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V7a4 4 0 0 1 2-3.46" />
      <path d="M18 9h1a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3h-1" />
      <path d="M6 17v4h8v-4" />
    </svg>
  ),
  suplementos: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 3h10v3H7z" />
      <path d="M5 6h14a1 1 0 0 1 1 1v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3" />
    </svg>
  ),
  casilleros: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <line x1="12" y1="3" x2="12" y2="21" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <circle cx="7.5" cy="7.5" r="1" fill="currentColor" />
      <circle cx="16.5" cy="7.5" r="1" fill="currentColor" />
      <circle cx="7.5" cy="16.5" r="1" fill="currentColor" />
      <circle cx="16.5" cy="16.5" r="1" fill="currentColor" />
    </svg>
  ),
  devoluciones: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="1 4 1 10 7 10" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </svg>
  ),
  merma: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  ),
};

const SHORTCUTS: ReadonlyArray<{ key: ModalKey; label: string }> = [
  { key: 'gasto', label: 'Gasto' },
  { key: 'extra', label: 'Extra' },
  { key: 'guantes', label: 'Guantes' },
  { key: 'suplementos', label: 'Suplementos' },
  { key: 'casilleros', label: 'Casilleros' },
  { key: 'devoluciones', label: 'Devoluciones' },
  { key: 'merma', label: 'Merma' },
];

interface Availability {
  disabled: boolean;
  /** Shown as the button title while the action is unavailable. */
  hint: string;
}

interface Props {
  onOpen(key: ModalKey): void;
  /** Unlisted actions stay enabled; entries carry the reason while unavailable. */
  availability?: Partial<Record<ModalKey, Availability>>;
}

export function ReceptionShortcutBar({ onOpen, availability = {} }: Props) {
  return <div className="reception-shortcuts-container reception-shortcuts-toolbar">
    <div className="reception-clay-actions" role="group" aria-label="Acciones operativas rápidas">
      {SHORTCUTS.map(({ key, label }) => {
        const state = availability[key];
        return (
          <Button
            key={key}
            variant="secondary"
            className="shortcut-clay-btn"
            disabled={state?.disabled ?? false}
            title={state?.disabled ? state.hint : `Abrir ${label}`}
            onClick={() => onOpen(key)}
          >
            {shortcutIcons[key]}
            <span>{label}</span>
          </Button>
        );
      })}
    </div>
  </div>;
}
