import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveGimiChatPane } from './LiveGimiChatPane';

const scrollIntoView = vi.fn();
const originalScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeEach(() => {
  scrollIntoView.mockClear();
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
});

afterEach(() => {
  if (originalScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', originalScrollIntoView);
  else Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

describe('LiveGimiChatPane', () => {
  it('keeps scrolling to the latest content without animation when motion is reduced', () => {
    let reducedMotion = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
    }));
    render(<LiveGimiChatPane apiRequest={vi.fn()} />);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth' });

    reducedMotion = true;
    fireEvent.click(screen.getByRole('button', { name: 'Reiniciar Chat' }));
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'auto' });
  });
});
