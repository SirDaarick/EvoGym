import { describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';

function bootTheme(readPreference: () => string | null) {
  const page = new DOMParser().parseFromString(indexHtml, 'text/html');
  const script = page.querySelector('#evogym-theme-bootstrap')?.textContent;
  const setItem = vi.fn();
  const getItem = vi.fn(readPreference);
  expect(script).toBeTruthy();
  new Function('document', 'window', script!)(page, { localStorage: { getItem, setItem } });
  expect(getItem).toHaveBeenCalledWith('evogym:theme:v1');
  expect(setItem).not.toHaveBeenCalled();
  return {
    theme: page.documentElement.dataset.theme,
    color: page.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    scheme: page.querySelector('meta[name="color-scheme"]')?.getAttribute('content'),
  };
}

describe('Initial theme', () => {
  it.each([null, 'invalid', 'dark'])('keeps the dark default and dark browser chrome for stored value %s', value => {
    expect(bootTheme(() => value)).toEqual({ theme: 'dark', color: '#080808', scheme: 'dark' });
  });

  it('restores explicitly selected light before the application loads', () => {
    expect(bootTheme(() => 'light')).toEqual({ theme: 'light', color: '#F7F7F5', scheme: 'light' });
  });

  it('keeps the default when storage cannot be read', () => {
    expect(bootTheme(() => { throw new DOMException('Storage blocked'); })).toEqual({
      theme: 'dark', color: '#080808', scheme: 'dark',
    });
  });
});
