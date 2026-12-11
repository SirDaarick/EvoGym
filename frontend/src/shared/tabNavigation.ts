import type { KeyboardEvent } from 'react';

export function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
  const { key, target, currentTarget } = event;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
  if (!(target instanceof HTMLButtonElement)) return;

  const tabs = Array.from(
    currentTarget.querySelectorAll<HTMLButtonElement>(
      ':scope > button[role="tab"]:not(:disabled):not([aria-disabled="true"])',
    ),
  );
  const index = tabs.indexOf(target);
  if (index < 0) return;

  event.preventDefault();
  const destination = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1
    : (index + (key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length;
  if (destination === index) return;

  tabs[destination].focus();
  tabs[destination].click();
}
