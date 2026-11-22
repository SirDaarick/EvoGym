interface Props {
  label: string;
  quantity: number;
  disabled?: boolean;
  onQuantityChange(quantity: number): void;
}

/** Square −/+ /× controls shared by catalog tiles and the current purchase lines. */
export function ProductQuantityControls({ label, quantity, disabled = false, onQuantityChange }: Props) {
  return <div className="quantity-controls">
    <button type="button" className="qty-btn" aria-label={`Disminuir ${label}`} disabled={disabled} onClick={() => onQuantityChange(quantity - 1)}>−</button>
    <output aria-label={`Cantidad de ${label}`}>{quantity}</output>
    <button type="button" className="qty-btn" aria-label={`Aumentar ${label}`} disabled={disabled} onClick={() => onQuantityChange(quantity + 1)}>+</button>
    <button type="button" className="qty-btn qty-btn-remove" aria-label={`Quitar ${label}`} title="Quitar" disabled={disabled} onClick={() => onQuantityChange(0)}>×</button>
  </div>;
}
