import type { ReactNode } from 'react';
import type { StockItem } from '../../../api/inventoryApi';
import { Button, Notice, Panel } from '../../../shared/ui';
import type { LiveProductCardItem } from '../hooks/useReceptionInventory';

const money = (minor: number) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(minor / 100);

export interface InventoryReceiptPanelProps {
  product: LiveProductCardItem | null;
  stock: StockItem | undefined;
  quantity: number;
  kind: 'restock' | 'waste';
  onKindChange: (kind: 'restock' | 'waste') => void;
  wasteReason: string;
  onWasteReasonChange: (value: string) => void;
  reasonError: string | null;
  error: string | null;
  success: string | null;
  isSubmitting: boolean;
  onOpenContainer: () => void;
  onEmptyScoops: () => void;
  onConfirm: () => void;
  /** Restock-only extra section (purchase with cost); kept mounted so typed values survive mode switches. */
  children?: ReactNode;
}

export function InventoryReceiptPanel(props: InventoryReceiptPanelProps) {
  const { product, stock, quantity, kind, wasteReason, reasonError, error, success, isSubmitting } = props;
  const isScoop = stock?.unit === 'scoop';
  return (
    <aside className="inventory-receipt" aria-labelledby="inventory-receipt-heading">
      <Panel className="inventory-receipt-panel">
        <p className="eyebrow">OPERACIÓN</p>
        <h2 id="inventory-receipt-heading">
          {kind === 'restock' ? 'Recepción de inventario' : 'Merma de inventario'}
        </h2>

        <div className="inventory-mode-toggle" role="group" aria-label="Tipo de movimiento">
          <Button type="button" variant={kind === 'restock' ? 'primary' : 'secondary'} onClick={() => props.onKindChange('restock')} aria-pressed={kind === 'restock'}>
            Recepción
          </Button>
          <Button type="button" variant={kind === 'waste' ? 'primary' : 'secondary'} onClick={() => props.onKindChange('waste')} aria-pressed={kind === 'waste'}>
            Merma
          </Button>
        </div>

        {product ? (
          <>
            <div className="inventory-receipt-product">
              <span className="muted">Producto</span>
              <strong>{product.name}</strong>
            </div>
            <dl className="inventory-receipt-facts">
              <div>
                <dt>Stock actual</dt>
                <dd>{isScoop ? `~${product.stock} scoops aprox.` : product.stock}</dd>
              </div>
              <div>
                <dt>Cantidad seleccionada</dt>
                <dd>{quantity}</dd>
              </div>
              <div>
                <dt>Costo unitario</dt>
                <dd>{product.costMinor ? money(product.costMinor) : 'No disponible'}</dd>
              </div>
              <div>
                <dt>Precio de venta</dt>
                <dd>{money(product.priceMinor)}</dd>
              </div>
            </dl>
            {isScoop && stock?.servings_per_container && (
              <p className="muted inventory-receipt-note">
                {stock.servings_per_container} scoops/bote (equiv. ~{(product.stock / stock.servings_per_container).toFixed(1)} botes)
              </p>
            )}
          </>
        ) : (
          <p className="muted inventory-receipt-empty">Selecciona un producto en el catálogo para ver su contexto.</p>
        )}

        {isScoop && kind === 'restock' && stock?.container_product_id && (
          <div className="inventory-receipt-actions">
            <Button type="button" variant="secondary" disabled={isSubmitting} onClick={props.onOpenContainer}>+1 bote (+{stock.servings_per_container} scoops)</Button>
          </div>
        )}
        {isScoop && kind === 'waste' && (
          <div className="inventory-receipt-actions">
            <Button type="button" variant="secondary" disabled={isSubmitting || !product?.stock} onClick={props.onEmptyScoops}>Vaciar / ajustar resto</Button>
          </div>
        )}

        {kind === 'waste' && (
          <div className="field">
            <label htmlFor="waste-reason-input">Motivo de merma *</label>
            <input
              id="waste-reason-input"
              type="text"
              required
              placeholder="Ej. Botella rota, caducidad..."
              value={wasteReason}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={reasonError ? 'waste-reason-input-error' : undefined}
              onChange={e => props.onWasteReasonChange(e.target.value)}
            />
            {reasonError && <p id="waste-reason-input-error" className="field-error">{reasonError}</p>}
          </div>
        )}

        {error && <p className="field-error" role="alert">{error}</p>}
        {success && <Notice tone="success">{success}</Notice>}

        <div className="inventory-receipt-actions">
          <Button
            disabled={isSubmitting || !product || quantity <= 0 || (kind === 'waste' && !wasteReason.trim())}
            onClick={props.onConfirm}
          >
            {kind === 'waste' ? 'Confirmar merma' : 'Confirmar recepción'}
          </Button>
        </div>

        {props.children && (
          <div className="inventory-receipt-extra" hidden={kind !== 'restock'}>
            {props.children}
          </div>
        )}
      </Panel>
    </aside>
  );
}
