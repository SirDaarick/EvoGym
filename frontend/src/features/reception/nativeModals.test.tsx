import { fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from '@/test/renderWithQuery';
import { DevicePairingModal } from '../staff/DevicePairingModal';
import { CasillerosModal } from './CasillerosModal';
import { DevolucionesModal } from './DevolucionesModal';
import { ExtraModal } from './ExtraModal';
import { GuantesModal } from './GuantesModal';
import { LiveMembershipCheckout } from './LiveMembershipCheckout';

const request = async () => new Response(JSON.stringify({ items: [], total: 0 }));

const modals: Array<[string, (onClose: () => void) => ReactElement]> = [
  ['CasillerosModal', onClose => <CasillerosModal isOpen onClose={onClose} apiRequest={request} branchId="branch" registerId="register" />],
  ['DevolucionesModal', onClose => <DevolucionesModal isOpen onClose={onClose} onSuccess={vi.fn()} apiRequest={request} registerId="register" />],
  ['ExtraModal', onClose => <ExtraModal isOpen onClose={onClose} apiRequest={request} registerId="register" />],
  ['GuantesModal', onClose => <GuantesModal isOpen onClose={onClose} apiRequest={request} branchId="branch" registerId="register" />],
  ['LiveMembershipCheckout', onClose => <LiveMembershipCheckout onClose={onClose} apiRequest={request} />],
  ['DevicePairingModal', onClose => <DevicePairingModal isOpen onClose={onClose} serverIdentity={{ staffId: 'staff', staffName: 'Ana', contextId: 'branch' }} />],
];

describe('native modals', () => {
  it.each(modals)('%s opens as a native modal and closes on cancel or an outside press', async (_name, view) => {
    const onClose = vi.fn();
    renderWithQuery(view(onClose));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveAccessibleName();

    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Dragging a text selection out of the card must not dismiss it.
    fireEvent.pointerDown(dialog.firstElementChild!);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
