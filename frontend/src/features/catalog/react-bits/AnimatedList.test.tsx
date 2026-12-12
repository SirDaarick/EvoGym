import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AnimatedList from './AnimatedList';

const scrollToMock = vi.fn();
const originalScrollTo = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTo');

beforeEach(() => {
  scrollToMock.mockClear();
  Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, value: scrollToMock });
});

afterEach(() => {
  if (originalScrollTo) Object.defineProperty(Element.prototype, 'scrollTo', originalScrollTo);
  else Reflect.deleteProperty(Element.prototype, 'scrollTo');
  vi.unstubAllGlobals();
});

describe('AnimatedList reduced-motion scrolling', () => {
  it('uses auto scroll behavior when prefers-reduced-motion is reduce and smooth otherwise', () => {
    let reducedMotion = true;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
    }));

    render(<AnimatedList items={['Uno', 'Dos', 'Tres']} initialSelectedIndex={0} ariaLabel="Lista de prueba" />);
    const listbox = screen.getByRole('listbox', { name: 'Lista de prueba' });
    const items = screen.getAllByRole('option');
    Object.defineProperty(listbox, 'clientHeight', { configurable: true, value: 40 });
    Object.defineProperty(listbox, 'scrollTop', { configurable: true, value: 0 });
    Object.defineProperty(items[1], 'offsetTop', { configurable: true, value: 60 });
    Object.defineProperty(items[1], 'offsetHeight', { configurable: true, value: 40 });

    listbox.focus();
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(scrollToMock).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));

    reducedMotion = false;
    Object.defineProperty(items[2], 'offsetTop', { configurable: true, value: 120 });
    Object.defineProperty(items[2], 'offsetHeight', { configurable: true, value: 40 });
    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(scrollToMock).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  });
});
