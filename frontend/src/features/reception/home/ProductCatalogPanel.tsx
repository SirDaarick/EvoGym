import type { StockItem } from '@/api/inventoryApi';
import { EmptyState, Panel, SkeletonProductGrid } from '@/shared/ui';
import { ProductCard } from '../ProductCard';

interface Props {
  stock: StockItem[];
  quantities: Record<string, number>;
  locked: boolean;
  loading?: boolean;
  onQuantityChange(productId: string, quantity: number): void;
}

export function ProductCatalogPanel({ stock, quantities, locked, loading = false, onQuantityChange }: Props) {
  const products = stock.filter(item => item.unit !== 'scoop');
  return <Panel className="product-catalog-panel">
    {loading && products.length === 0 ? (
      <SkeletonProductGrid count={8} label="Cargando productos de la caja…" />
    ) : products.length ? (
      <div className="product-grid content-enter">{products.map(item => <ProductCard key={item.product_id}
        product={{ id: item.product_id, name: item.name, priceMinor: item.price_minor }} stock={item.quantity ?? 0}
        quantity={quantities[item.product_id] ?? 0} disabled={locked} onQuantityChange={quantity => onQuantityChange(item.product_id, quantity)} />)}</div>
    ) : <EmptyState title="Sin productos">Selecciona una caja y revisa el inventario.</EmptyState>}
  </Panel>;
}
