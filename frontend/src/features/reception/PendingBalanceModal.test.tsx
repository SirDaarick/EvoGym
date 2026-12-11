import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { PendingBalanceModal } from './PendingBalanceModal';

it('retains standalone Escape dismissal without confirming a disabled payment', async () => {
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  render(<PendingBalanceModal isOpen disabled onClose={onClose} onConfirm={onConfirm}
    totalMinor={15000} coveredMinor={5000} shortfallMinor={10000} memberName="Alex" />);

  const confirmation = screen.getByRole('dialog', { name: 'Confirmar saldo pendiente' });
  expect(confirmation).not.toHaveAttribute('open');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar y asignar pendiente' }));
  await userEvent.keyboard('{Escape}');
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});
