import { formatMoney } from '@/shared/formatters/money';
import { Dialog } from '@/shared/components/ui';
import { Button, Notice } from '../../shared/ui';

export interface PendingBalanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  totalMinor: number;
  coveredMinor: number;
  shortfallMinor: number;
  memberName: string;
  disabled?: boolean;
}

export function PendingBalanceModal({
  isOpen,
  onClose,
  onConfirm,
  totalMinor,
  coveredMinor,
  shortfallMinor,
  memberName,
  disabled = false,
}: PendingBalanceModalProps) {
  if (!isOpen) return null;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Confirmar saldo pendiente"
      closeLabel="Cerrar ventana de saldo pendiente"
      maxWidth="480px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            className="confirm-pending-shortfall-btn"
            disabled={disabled}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            Confirmar y asignar pendiente
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <Notice tone="warning">
          El pago no cubre el total de la compra. La cantidad faltante se asignará como saldo pendiente a la cuenta del socio.
        </Notice>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '8px',
            padding: '12px',
            borderRadius: '10px',
            background: 'var(--color-canvas)',
            border: '1px solid var(--color-divider)',
            fontSize: '13px',
          }}
        >
          <span className="muted">Total de compra:</span>
          <strong style={{ textAlign: 'right' }}>{formatMoney(totalMinor)} MXN</strong>

          <span className="muted">Monto cubierto ahora:</span>
          <strong style={{ textAlign: 'right', color: 'var(--color-success)' }}>{formatMoney(coveredMinor)} MXN</strong>

          <span className="muted">Saldo pendiente por asignar:</span>
          <strong style={{ textAlign: 'right', color: 'var(--color-primary-ink)' }}>
            {formatMoney(shortfallMinor)} MXN
          </strong>

          <span className="muted">Socio asignado:</span>
          <strong style={{ textAlign: 'right' }}>{memberName}</strong>
        </div>

        <p style={{ margin: 0, fontSize: '13px', color: 'var(--color-muted)' }}>
          ¿Deseas registrar esta compra asignando los <strong>{formatMoney(shortfallMinor)} MXN</strong> a la cuenta de <strong>{memberName}</strong>?
        </p>
      </div>
    </Dialog>
  );
}
