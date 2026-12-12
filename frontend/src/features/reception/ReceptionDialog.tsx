import { createContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import './ReceptionDialog.css';

export const ReceptionDialogContext = createContext(false);

interface ReceptionDialogProps {
  labelledBy: string;
  onClose: () => void;
  dismissible?: boolean;
  dismissOnBackdrop?: boolean;
  children: ReactNode;
}

function showDialog(dialog: HTMLDialogElement) {
  dialog.showModal();
  dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
}

// Keep reception's existing panels; the browser owns the modal stack and focus return.
export function ReceptionDialog({
  labelledBy, onClose, dismissible = true, dismissOnBackdrop = true, children,
}: ReceptionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mounted = useRef(false);
  const pressStartedOnBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    mounted.current = true;
    showDialog(dialog);
    return () => {
      mounted.current = false;
      dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="reception-dialog"
      aria-labelledby={labelledBy}
      closedby={dismissible ? undefined : 'none'}
      onCancel={event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onClose={event => {
        const dialog = event.currentTarget;
        if (event.target !== dialog || !mounted.current || dialog.open) return;
        // Without closedby support a repeated close request may bypass cancel.
        if (dismissible) onClose();
        else showDialog(dialog);
      }}
      onPointerDown={event => {
        pressStartedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={event => {
        const startedOnBackdrop = pressStartedOnBackdrop.current;
        pressStartedOnBackdrop.current = false;
        if (dismissible && dismissOnBackdrop && startedOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <ReceptionDialogContext.Provider value={true}>
        {children}
      </ReceptionDialogContext.Provider>
    </dialog>
  );
}
