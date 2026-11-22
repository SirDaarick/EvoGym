import { formatMoney, parseMoney } from '@/shared/formatters/money';
import { memberStatus } from '@/domain/membership';
import React, { useEffect, useState } from 'react';
import type { PaymentMethod, SupplementProduct } from '../../domain/models';
import { useDemo } from '../../demo/DemoProvider';
import { quoteSupplementCart, registerSupplementCart } from '../../demo/supplementOperations';
import { Button, Notice } from '../../shared/ui';
import SwipeToast from '../catalog/react-bits/SwipeToast';
import { CurrentPurchaseCard, type CheckoutPaymentBreakdown } from './CurrentPurchaseCard';
import { ProductCard } from './ProductCard';
import { MemberAssignmentField } from './home/MemberAssignmentField';
import { demoMemberPickerGroups } from './home/demoMemberPickerGroups';
import type { StockItem } from '../../api/inventoryApi';

export interface SuplementosModalProps {
  isOpen: boolean;
  onClose: () => void;
  live?: { stock: StockItem[]; quantities: Record<string, number>; disabled: boolean; onQuantityChange: (id: string, quantity: number) => void; checkout: React.ReactNode };
}

export function SuplementosModal(props: SuplementosModalProps) {
  if (!props.isOpen) return null;
  if (!props.live) return <DemoSuplementosModal {...props} />;
  const { stock, quantities, disabled, onQuantityChange, checkout } = props.live;
  const supplements = stock.filter(item => item.unit === 'scoop' && item.is_active && item.initialized);
  return <div className="staff-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="live-supplements-title" onClick={event => { if (event.target === event.currentTarget && !disabled) props.onClose(); }}>
    <div className="staff-modal-card suplementos-modal-card">
      <div className="guantes-modal-header">
        <div className="guantes-modal-title-group"><h2 id="live-supplements-title">Suplementos</h2><p className="muted">Venta de suplementos por porción (scoop)</p></div>
        <button type="button" className="guantes-close-btn" aria-label="Cerrar modal de suplementos" disabled={disabled} onClick={props.onClose}>✕</button>
      </div>
      <div className="guantes-modal-body"><div className="suplementos-grid-container" role="group" aria-label="Catálogo de suplementos">
        {supplements.length ? supplements.map(item => {
          const scoops = item.quantity ?? 0;
          return <ProductCard key={item.product_id} product={{ id: item.product_id, name: item.name, priceMinor: item.price_minor }} stock={scoops} stockLabel={scoops > 0 ? `${scoops} scoops` : 'Agotado'} stockLowThreshold={5} priceSuffix=" / scoop" quantity={quantities[item.product_id] ?? 0} disabled={disabled} onQuantityChange={quantity => onQuantityChange(item.product_id, quantity)} />;
        }) : <p className="op-flow-empty">No hay suplementos disponibles.</p>}
      </div>{checkout}</div>
    </div>
  </div>;
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <line x1="10" y1="11" x2="10" y2="17" />
      <line x1="14" y1="11" x2="14" y2="17" />
    </svg>
  );
}

function DemoSuplementosModal({ isOpen, onClose }: SuplementosModalProps) {
  const { state, transact } = useDemo();
  const supplements = state.supplements ?? [];

  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [assignedMemberId, setAssignedMemberId] = useState<string | null>(null);

  const [memberQuery, setMemberQuery] = useState('');

  const [toast, setToast] = useState<{
    open: boolean;
    title: string;
    description: string;
    type: 'success' | 'error' | 'warning';
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setQuantities({});
      setAssignedMemberId(null);
      setToast(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const lines = Object.entries(quantities)
    .filter(([, scoops]) => scoops > 0)
    .map(([supplementId, scoops]) => ({ supplementId, scoops }));

  const quote = quoteSupplementCart(state, lines);
  const totalMinor = quote?.totalMinor ?? 0;

  const assignedMember = assignedMemberId
    ? state.members.find(m => m.id === assignedMemberId) ?? null
    : null;

  const activeMembers = state.members.filter(m => {
    return memberStatus(m, state.demoClock).status === 'active';
  });

  const hasOpenAttendance = (memberId: string) =>
    state.attendance.some(a => a.memberId === memberId && !a.observedCheckOut && !a.autoClosedAt);

  const hasAnyAttendance = (memberId: string) =>
    state.attendance.some(a => a.memberId === memberId);

  const q = memberQuery.trim().toLowerCase();
  const matchingMembers = activeMembers.filter(m => {
    if (!q) return true;
    return m.name.toLowerCase().includes(q) || (m.phone && m.phone.toLowerCase().includes(q));
  });

  const withAttendance = matchingMembers
    .filter(m => hasOpenAttendance(m.id) || hasAnyAttendance(m.id))
    .sort((a, b) => {
      const aOpen = hasOpenAttendance(a.id) ? 1 : 0;
      const bOpen = hasOpenAttendance(b.id) ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      return a.name.localeCompare(b.name);
    });

  const withoutAttendance = matchingMembers
    .filter(m => !hasOpenAttendance(m.id) && !hasAnyAttendance(m.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const memberGroups = demoMemberPickerGroups(withAttendance, withoutAttendance, hasOpenAttendance, 'Otros socios activos');

  function handleAssignMember(memberId: string) {
    setAssignedMemberId(memberId);
    setMemberQuery('');
  }

  function changeQuantity(supplementId: string, nextQty: number) {
    const sup = supplements.find(s => s.id === supplementId);
    const maxQty = sup ? sup.availableScoops : 0;
    const clamped = Math.max(0, Math.min(nextQty, maxQty));

    setQuantities(prev => ({
      ...prev,
      [supplementId]: clamped,
    }));
  }

  function handleConfirmSale(breakdown?: CheckoutPaymentBreakdown, forcePending?: boolean) {
    if (!quote || !lines.length) return;
    const paymentMethodToUse: PaymentMethod = breakdown
      ? (breakdown.mode === 'mixed' ? (breakdown.mixedMethod1 ?? 'cash') : breakdown.method)
      : 'cash';
    const shortfall = breakdown?.shortfallMinor ?? 0;

    const cartId = `sup-cart-${crypto.randomUUID()}`;

    const result = transact(current => {
      const saleTx = registerSupplementCart(current, {
        id: cartId,
        method: paymentMethodToUse,
        memberId: assignedMemberId,
        lines,
      });
      if (saleTx.result.status === 'error') return saleTx;
      if (shortfall > 0 && forcePending && assignedMemberId) {
        return {
          ...saleTx,
          state: {
            ...saleTx.state,
            members: saleTx.state.members.map(m =>
              m.id === assignedMemberId ? { ...m, creditMinor: m.creditMinor - shortfall } : m
            ),
          },
        };
      }
      return saleTx;
    });

    if (result.status === 'confirmed' || result.status === 'pending') {
      const msg = `Venta de ${lines.reduce((acc, l) => acc + l.scoops, 0)} porción(es) de suplemento confirmada.`;
      setQuantities({});
      setToast({
        open: true,
        title: 'Cobro de suplementos confirmado',
        description: msg,
        type: 'success',
      });
    } else if (result.status === 'error') {
      setToast({
        open: true,
        title: 'Error en venta',
        description: result.message,
        type: 'error',
      });
    }
  }

  return (
    <div
      className="staff-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="suplementos-modal-title"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="staff-modal-card suplementos-modal-card">
        {/* Header */}
        <div className="guantes-modal-header">
          <div className="guantes-modal-title-group">
            <h2 id="suplementos-modal-title">Suplementos</h2>
            <p className="muted">Venta de suplementos por porción (scoop)</p>
          </div>
          <button
            type="button"
            className="guantes-close-btn"
            aria-label="Cerrar modal de suplementos"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {/* Modal Main Body */}
        <div className="guantes-modal-body">
          {/* Left: Supplement Grid */}
          <div className="suplementos-grid-container" role="group" aria-label="Catálogo de suplementos">
            {supplements.map(sup => {
              const qty = quantities[sup.id] || 0;
              const hasStock = sup.availableScoops > 0;

              return (
                <ProductCard
                  key={sup.id}
                  product={{
                    id: sup.id,
                    name: sup.name,
                    priceMinor: sup.scoopPriceMinor,
                    flavor: sup.flavor,
                  }}
                  subtitle={sup.flavor}
                  stock={sup.availableScoops}
                  stockLabel={hasStock ? `${sup.availableScoops} scoops` : 'Agotado'}
                  stockLowThreshold={5}
                  priceSuffix=" / scoop"
                  quantity={qty}
                  disabled={!hasStock && qty === 0}
                  onQuantityChange={newQty => changeQuantity(sup.id, newQty)}
                />
              );
            })}
          </div>

          {/* Right: Cart Panel with CurrentPurchaseCard */}
          <div className="guantes-sidebar-column">
            <CurrentPurchaseCard
              className="current-purchase-card--modal"
              title="Compra actual"
              totalMinor={totalMinor}
              step1Title="Carrito"
              step2Title="Cobro"
              confirmActionLabel="Confirmar cobro de suplementos"
              step1ActionLabel={lines.length > 0 ? `Proceder al cobro · ${formatMoney(totalMinor)} MXN →` : 'Proceder al cobro'}
              step1ActionDisabled={lines.length === 0}
              assignedMember={assignedMember ? { id: assignedMember.id, name: assignedMember.name, phone: assignedMember.phone } : null}
              onConfirmPayment={handleConfirmSale}
            >
              {/* Step 1: Member Assignment */}
              <div className="modal-cart-section">
                {!assignedMember ? (
                  <MemberAssignmentField
                    member={null}
                    query={memberQuery}
                    groups={memberGroups}
                    emptyMessage="No hay socios que coincidan."
                    showClearQuery
                    locked={false}
                    label="Buscar socio activo"
                    placeholder="Buscar socio activo..."
                    onQueryChange={setMemberQuery}
                    onSelect={option => handleAssignMember(option.id)}
                    onClear={() => { setAssignedMemberId(null); setMemberQuery(''); }}
                  />
                ) : (
                  <div className="assigned-member-card">
                    <div className="assigned-member-info">
                      <span className="assigned-member-tag">Socio asignado:</span>
                      <strong>{assignedMember.name}</strong>
                    </div>
                    <Button
                      variant="secondary"
                      className="button-sm"
                      aria-label="Desasignar socio"
                      onClick={() => {
                        setAssignedMemberId(null);
                        setMemberQuery('');
                      }}
                    >
                      Desasignar
                    </Button>
                  </div>
                )}
              </div>

              {/* Step 1: Items in cart */}
              <div className="cart-items-section">
                {!lines.length ? (
                  <p className="cart-empty-msg">Sin suplementos en el carrito.</p>
                ) : (
                  <ul className="cart-lines">
                    {quote?.lines.map(line => (
                      <li key={line.supplementId} className="cart-line-row">
                        <div className="cart-line-top-row">
                          <span className="cart-line-title">{line.scoops} × {line.name}</span>
                          <strong className="cart-line-total">{formatMoney(line.amountMinor)} MXN</strong>
                        </div>
                        <div className="cart-line-bottom-row">
                          <span className="cart-line-unit muted">{formatMoney(line.unitPriceMinor)} c/u</span>
                          <div className="cart-line-actions">
                            <button
                              type="button"
                              className="qty-btn"
                              aria-label={`Disminuir ${line.name}`}
                              onClick={() => changeQuantity(line.supplementId, line.scoops - 1)}
                            >
                              −
                            </button>
                            <button
                              type="button"
                              className="qty-btn"
                              aria-label={`Aumentar ${line.name}`}
                              onClick={() => changeQuantity(line.supplementId, line.scoops + 1)}
                            >
                              +
                            </button>
                            <button
                              type="button"
                              className="qty-btn qty-btn-remove"
                              aria-label={`Quitar ${line.name}`}
                              onClick={() => changeQuantity(line.supplementId, 0)}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </CurrentPurchaseCard>
          </div>
        </div>
      </div>

      {/* SwipeToast interactive notification */}
      {toast && (
        <div className="reception-toast-wrapper">
          <SwipeToast
            open={toast.open}
            title={toast.title}
            description={toast.description}
            duration={3200}
            fuse={toast.type === 'error' ? 'none' : 'bottom'}
            tone={toast.type === 'error' ? 'error' : 'default'}
            closeButton
            closeLabel="Cerrar notificación"
            background="var(--color-surface)"
            color="var(--color-ink)"
            fuseColor={
              toast.type === 'error'
                ? 'var(--catalog-field-error, #A32222)'
                : 'var(--color-primary)'
            }
            onClose={() => setToast(null)}
          />
        </div>
      )}
    </div>
  );
}
