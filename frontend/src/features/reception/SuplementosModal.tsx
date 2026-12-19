import type React from 'react';
import { useId } from 'react';
import { ProductCard } from './ProductCard';
import { ReceptionDialog } from './ReceptionDialog';
import type { StockItem } from '../../api/inventoryApi';

export interface SuplementosModalProps {
  isOpen: boolean;
  onClose: () => void;
  live: { stock: StockItem[]; quantities: Record<string, number>; disabled: boolean; onQuantityChange: (id: string, quantity: number) => void; checkout: React.ReactNode };
}

export function SuplementosModal(props: SuplementosModalProps) {
  const liveTitleId = useId();
  if (!props.isOpen) return null;
  const { stock, quantities, disabled, onQuantityChange, checkout } = props.live;
  const supplements = stock.filter(item => item.unit === 'scoop' && item.is_active && item.initialized);
  return <ReceptionDialog labelledBy={liveTitleId} onClose={props.onClose} dismissible={!disabled}>
    <div className="staff-modal-card suplementos-modal-card">
      <div className="guantes-modal-header">
        <div className="guantes-modal-title-group"><h2 id={liveTitleId} tabIndex={-1} data-initial-focus={disabled || undefined}>Suplementos</h2><p className="muted">Venta de suplementos por porción (scoop)</p></div>
        <button type="button" data-initial-focus={!disabled || undefined} className="guantes-close-btn" aria-label="Cerrar ventana de suplementos" disabled={disabled} onClick={props.onClose}>✕</button>
      </div>
      <div className="guantes-modal-body"><div className="suplementos-grid-container" role="group" aria-label="Catálogo de suplementos">
        {supplements.length ? supplements.map(item => {
          const scoops = item.quantity ?? 0;
          return <ProductCard key={item.product_id} product={{ id: item.product_id, name: item.name, priceMinor: item.price_minor }} stock={scoops} stockLabel={scoops > 0 ? `${scoops} scoops` : 'Agotado'} stockLowThreshold={5} priceSuffix=" / scoop" quantity={quantities[item.product_id] ?? 0} disabled={disabled} onQuantityChange={quantity => onQuantityChange(item.product_id, quantity)} />;
        }) : <p className="op-flow-empty">No hay suplementos disponibles.</p>}
      </div>{checkout}</div>
    </div>
  </ReceptionDialog>;
}
