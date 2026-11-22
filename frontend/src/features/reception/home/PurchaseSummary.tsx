import type { StockItem } from '@/api/inventoryApi';
import { formatMoney } from '@/shared/formatters/money';
import { ProductQuantityControls } from '../ProductQuantityControls';
import type { Intent } from './useProductSaleIntent';

interface Props {
  intent: Intent | null;
  recoveredMemberName: string;
  selected: StockItem[];
  quantities: Record<string, number>;
  stock: StockItem[];
  locked: boolean;
  onQuantityChange(productId: string, quantity: number): void;
}

export function PurchaseSummary({ intent, recoveredMemberName, selected, quantities, stock, locked, onQuantityChange }: Props) {
  return <div className="cart-items-section">{intent ? <><p>Compra pendiente de confirmar. Socio: {intent.payload.member_id ? recoveredMemberName || intent.payload.member_id : 'Sin asignar'}</p><ul className="cart-lines">{intent.payload.items.map(item => <li className="cart-line-row" key={item.product_id}>{item.quantity} × {stock.find(product => product.product_id === item.product_id)?.name ?? item.product_id}</li>)}</ul></> : selected.length ? <ul className="cart-lines">{selected.map(item => {
    const quantity = quantities[item.product_id];
    return <li className="cart-line-row" key={item.product_id}>
      <div className="cart-line-info">
        <span className="cart-line-title">{quantity} × {item.name}</span>
        <span className="cart-line-unit muted">{formatMoney(item.price_minor)} c/u</span>
      </div>
      <strong className="cart-line-total">{formatMoney(item.price_minor * quantity)} MXN</strong>
      <ProductQuantityControls label={`${item.name} en carrito`} quantity={quantity} disabled={locked}
        onQuantityChange={value => onQuantityChange(item.product_id, value)} />
    </li>;
  })}</ul> : <p className="cart-empty-msg">Sin productos seleccionados.</p>}</div>;
}
