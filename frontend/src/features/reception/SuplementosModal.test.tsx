import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DemoProvider } from '../../demo/DemoProvider';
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
  const close = screen.getByRole('button', { name: 'Cerrar modal de suplementos' });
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
    checkout: <CurrentPurchaseCard step={2} totalMinor={15000} useLiveCardIntent
      assignedMember={{ id: 'member', name: 'Alex' }} onConfirmPayment={onPayment}>{null}</CurrentPurchaseCard>,
  }} />);
  await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
  await userEvent.type(screen.getByLabelText('Monto recibido'), '50');
  await userEvent.click(screen.getByRole('button', { name: 'Realizar cobro' }));
  const pending = screen.getByRole('dialog', { name: 'Confirmar saldo pendiente' });
  expect(pending).toHaveAttribute('open');
  expect(within(pending).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
  expect(fireEvent(pending, new Event('cancel', { cancelable: true, bubbles: true }))).toBe(false);
  expect(pending).not.toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Suplementos' })).toHaveAttribute('open');
  expect(onClose).not.toHaveBeenCalled();
  expect(onPayment).not.toHaveBeenCalled();
});

it.each([{ isComposing: true }, { keyCode: 229 }])('ignores IME Enter (%j) but still assigns a member on ordinary Enter', async composition => {
  render(<DemoProvider><SuplementosModal isOpen onClose={vi.fn()} /></DemoProvider>);
  const member = screen.getByRole('combobox', { name: 'Asignar cliente' });
  await userEvent.type(member, 'Alex Morgan');
  fireEvent.keyDown(member, { key: 'ArrowDown' });
  expect(fireEvent.keyDown(member, { key: 'Enter', ...composition })).toBe(true);
  expect(member).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Desasignar socio' })).not.toBeInTheDocument();
  fireEvent.keyDown(member, { key: 'Enter' });
  expect(screen.getByRole('button', { name: 'Desasignar socio' })).toBeInTheDocument();
});

it('keeps demo supplements open when nested pending balance or Point payment dialogs are dismissed', async () => {
  const onClose = vi.fn();
  render(<DemoProvider><SuplementosModal isOpen onClose={onClose} /></DemoProvider>);
  const supplements = screen.getByRole('dialog', { name: 'Suplementos' });
  expect(supplements).toHaveAttribute('open');

  await userEvent.click(screen.getByRole('button', { name: /Seleccionar Proteína Whey \(Vainilla\)/i }));
  const member = screen.getByRole('combobox', { name: 'Asignar cliente' });
  await userEvent.type(member, 'Alex Morgan');
  fireEvent.keyDown(member, { key: 'ArrowDown' });
  fireEvent.keyDown(member, { key: 'Enter' });
  await userEvent.click(screen.getByRole('button', { name: /Revisar cobro/i }));

  await userEvent.click(screen.getByRole('radio', { name: 'Efectivo' }));
  await userEvent.clear(screen.getByLabelText('Monto recibido'));
  await userEvent.type(screen.getByLabelText('Monto recibido'), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar cobro de suplementos' }));
  const pending = screen.getByRole('dialog', { name: 'Confirmar saldo pendiente' });
  expect(pending).toHaveAttribute('open');
  expect(fireEvent(pending, new Event('cancel', { cancelable: true, bubbles: true }))).toBe(false);
  expect(pending).not.toBeInTheDocument();
  expect(supplements).toHaveAttribute('open');

  await userEvent.click(screen.getByRole('radio', { name: /Tarjeta/i }));
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar cobro de suplementos' }));
  const point = screen.getByRole('dialog', { name: /Esperando tarjeta en la terminal Point/i });
  expect(point).toHaveAttribute('open');
  expect(fireEvent(point, new Event('cancel', { cancelable: true, bubbles: true }))).toBe(false);
  expect(point).not.toBeInTheDocument();
  expect(supplements).toHaveAttribute('open');
  expect(onClose).not.toHaveBeenCalled();
});
