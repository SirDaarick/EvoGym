import type { ReactNode } from 'react';
import { PageHeader, Panel } from '../../../shared/ui';

/** Page heading with the product search, rendered above both columns so the catalog box holds only products. */
export function InventoryHeading({
  eyebrow,
  description,
  search,
  onSearchChange,
}: {
  eyebrow: string;
  description: string;
  search: string;
  onSearchChange: (value: string) => void;
}) {
  return (
    <PageHeader
      eyebrow={eyebrow}
      title="Inventario"
      description={description}
      action={
        <div className="field inventory-search">
          <label htmlFor="inventory-search">Buscar producto</label>
          <input
            id="inventory-search"
            type="search"
            value={search}
            onChange={event => onSearchChange(event.target.value)}
            placeholder="Nombre del producto"
          />
        </div>
      }
    />
  );
}

export function InventoryCatalogPanel({ children }: { children: ReactNode }) {
  return (
    <section className="reception-products-column inventory-catalog" aria-label="Productos">
      <Panel className="product-catalog-panel">{children}</Panel>
    </section>
  );
}
