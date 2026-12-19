import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CurrentPurchaseCard } from './CurrentPurchaseCard';
import { SuplementosModal } from './SuplementosModal';

it('focuses the live dialog, preserves locked controls, and dismisses only on an outside press', async () => {
  const onClose = vi.fn();
  function view(disabled: boolean) {
    return <SuplementosModal isOpen onClose={onClose} live={{
      stock: [], quantities: {}, disabled, onQuantityChange: vi.fn(),
      checkout: <button>Resolver compra pendiente</button>,
    }} />;
  }
  const { rerender } = render(view(false));
  const dialog = screen.getByRole('dialog', { name: 'Suplementos' });
  const close = screen.getByRole('button', { name: 'Cerrar ventana de suplementos' });
  const resolve = screen.getByRole('button', { name: 'Resolver compra pendiente' });
  expect(close).toHaveFocus();

  rerender(view(true));
  expect(close).toBeDisabled();
  expect(resolve).toBeEnabled();
  expect(dialog).toHaveAttribute('closedby', 'none');
  expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
  (dialog as HTMLDialogElement).close();
  expect(dialog).toHaveAttribute('open');
  fireEvent.pointerDown(dialog);
  fireEvent.click(dialog);
  expect(onClose).not.toHaveBeenCalled();

  rerender(view(false));
  fireEvent.pointerDown(resolve);
  fireEvent.click(dialog);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.pointerDown(dialog);
  fireEvent.click(dialog);
  expect(onClose).toHaveBeenCalledOnce();
  (dialog as HTMLDialogElement).close();
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('keeps supplements open when the nested checkout confirmation is dismissed', async () => {
  const onClose = vi.fn();
  const onPayment = vi.fn();
  render(<SuplementosModal isOpen onClose={onClose} live={{
    stock: [], quantities: {}, disabled: false, onQuantityChange: vi.fn(),
    checkout: <CurrentPurchaseCard step={2} totalMinor={15000}
      assignedMember={{ id: 'member', name: 'Alex' }} onConfirmPayment={onPayment}>{null}</CurrentPurchaseCard>,
  }} />);
  await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
  await userEvent.type(screen.getByLabelText('Monto recibido'), '50');
  await userEvent.click(screen.getByRole('button', { name: 'Realizar cobro' }));
  const pending = screen.getByRole('dialog', { name: 'Confirmar saldo pendiente' });
  expect(pending).toHaveAttribute('open');
  expect(pending).toContainElement(document.activeElement as HTMLElement);
  expect(fireEvent(pending, new Event('cancel', { cancelable: true, bubbles: true }))).toBe(false);
  expect(pending).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Suplementos' })).toHaveAttribute('open');
  expect(onClose).not.toHaveBeenCalled();
  expect(onPayment).not.toHaveBeenCalled();
});
