import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ExpenseReport } from '../ExpenseReport';

function mount(path = '/owner/expenses') {
  const request = vi.fn(async (path: string) => path.startsWith('/api/v1/owner/finance/ledger')
    ? new Response(JSON.stringify({ rows: [] }))
    : new Response(JSON.stringify({ items: [], branches: [], total_items: 0, total_pending_minor: 0 })));
  return render(<MemoryRouter initialEntries={[path]}><ExpenseReport apiRequest={request} /></MemoryRouter>);
}

describe('finance tabs', () => {
  it('starts on Cobros with month-to-date dates and exposes four flat tabs', () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(new Date());
    mount();
    expect(screen.getByRole('tab', { name: 'Cobros' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    expect(screen.getByLabelText('Desde')).toHaveValue(`${today.slice(0, 7)}-01`);
    expect(screen.getByLabelText('Hasta')).toHaveValue(today);
  });

  it('supports roving tab focus without activation and hides inactive heavy views', async () => {
    const user = userEvent.setup();
    mount('/owner/expenses?tab=balance');
    screen.getByRole('tab', { name: 'Balance' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Cobros' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Balance' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Balance' })).toBeVisible();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('tabpanel', { name: 'Cobros' })).toBeVisible();
    expect(document.getElementById('finance-panel-balance')).not.toBeVisible();
  });

  it('prints the selected report through the browser print command', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }));
    expect(print).toHaveBeenCalledOnce();
  });
});
