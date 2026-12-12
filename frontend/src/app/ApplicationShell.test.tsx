import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplicationShell } from './ApplicationShell';

const root = document.documentElement;
const originalTheme = root.getAttribute('data-theme');
const color = document.createElement('meta');
const scheme = document.createElement('meta');

beforeEach(() => {
  root.dataset.theme = 'dark';
  color.name = 'theme-color';
  color.content = '#080808';
  color.dataset.dark = '#080808';
  color.dataset.light = '#F7F7F5';
  scheme.name = 'color-scheme';
  scheme.content = 'dark';
  document.head.append(color, scheme);
});

afterEach(() => {
  if (originalTheme === null) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', originalTheme);
  color.remove();
  scheme.remove();
  vi.restoreAllMocks();
  window.localStorage.removeItem('evogym:theme:v1');
});

describe('ApplicationShell theme', () => {
  it('persists only explicit selections and updates the actual theme and browser chrome', () => {
    render(<MemoryRouter><ApplicationShell items={[]}>Workspace</ApplicationShell></MemoryRouter>);
    expect(window.localStorage.getItem('evogym:theme:v1')).toBeNull();
    expect(color.content).toBe('#080808');
    expect(scheme.content).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: 'Usar tema claro' }));
    expect(root).toHaveAttribute('data-theme', 'light');
    expect(color.content).toBe('#F7F7F5');
    expect(scheme.content).toBe('light');
    expect(window.localStorage.getItem('evogym:theme:v1')).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: 'Usar tema oscuro' }));
    expect(root).toHaveAttribute('data-theme', 'dark');
    expect(color.content).toBe('#080808');
    expect(scheme.content).toBe('dark');
    expect(window.localStorage.getItem('evogym:theme:v1')).toBe('dark');
  });

  it('still changes the selected theme when storage is blocked', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('Storage blocked'); });
    render(<MemoryRouter><ApplicationShell items={[]}>Workspace</ApplicationShell></MemoryRouter>);

    fireEvent.click(screen.getByRole('button', { name: 'Usar tema claro' }));
    expect(root).toHaveAttribute('data-theme', 'light');
    expect(color.content).toBe('#F7F7F5');
    expect(scheme.content).toBe('light');
  });

  it('ignores edge-swipe navigation gestures starting inside a native dialog', () => {
    const { container } = render(
      <MemoryRouter>
        <ApplicationShell items={[{ label: 'Inicio', to: '/' }]}>
          <dialog open>
            <p>Contenido</p>
          </dialog>
        </ApplicationShell>
      </MemoryRouter>,
    );
    const content = screen.getByText('Contenido');
    fireEvent.touchStart(content, { touches: [{ clientX: 32, clientY: 100 }] });
    fireEvent.touchEnd(content, { touches: [], changedTouches: [{ clientX: 140, clientY: 100 }] });

    expect(container.querySelector('.workspace')).not.toHaveAttribute('inert');
    expect(screen.queryByRole('dialog', { name: 'Navegación principal' })).not.toBeInTheDocument();
  });
});
