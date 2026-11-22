import { formatMoney } from '@/shared/formatters/money';
import React, { useEffect, useState } from 'react';
import type { DemoState } from '../../domain/models';
import { MemberAssignmentField } from './home/MemberAssignmentField';
import { LiveMemberPicker } from './home/LiveMemberPicker';
import type { SearchMember } from './home/useMemberSearch';
import {
  getEligibleReturnsForMember,
  processReturn,
  type EligibleReturnItem,
  type ReturnOperationResult,
  type ReturnTargetType,
} from '../../demo/returnOperations';
import { Badge, Button, FormField, Notice, type Tone } from '../../shared/ui';
import { useIsDarkMode } from '../../shared/theme';
import Stepper, { Step } from '../catalog/react-bits/Stepper';
import './CurrentPurchaseCard.css';
import type { AuthenticatedRequest } from '../../api/inventoryApi';
import {
  listEligibleProductReturns,
  submitProductReturn,
  type EligibleProductReturn,
} from '../../api/productSalesApi';

export interface DevolucionesModalProps {
  isOpen: boolean;
  onClose: () => void;
  state?: DemoState;
  initialMemberId?: string | null;
  onSuccess: (result: { message: string; refundedAmountMinor: number }) => void;
  transact?: <T>(update: (state: DemoState) => { state: DemoState; result: T }) => T;
  apiRequest?: AuthenticatedRequest;
  registerId?: string;
  actorId?: string;
}

const TYPE_LABELS: Record<string, string> = {
  product: 'Producto',
  supplement: 'Suplemento',
  membership: 'Membresía',
  locker: 'Casillero',
  glove: 'Guantes',
};

const TYPE_TONES: Record<string, Tone> = {
  product: 'neutral',
  supplement: 'warning',
  membership: 'success',
  locker: 'neutral',
  glove: 'warning',
};

interface DisplayItem {
  id: string;
  type: ReturnTargetType;
  title: string;
  amountMinor: number;
  originalMethod: 'cash' | 'card';
}

export function DevolucionesModal({
  isOpen,
  onClose,
  state,
  initialMemberId,
  onSuccess,
  transact,
  apiRequest,
  registerId,
  actorId,
}: DevolucionesModalProps) {
  const dark = useIsDarkMode();
  const [step, setStep] = useState<1 | 2>(1);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string>(initialMemberId ?? '');
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [refundMethod, setRefundMethod] = useState<'cash' | 'card'>('cash');
  const [disposition, setDisposition] = useState<'restock' | 'waste'>('restock');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [reasonError, setReasonError] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Live state
  const [selectedLiveMember, setSelectedLiveMember] = useState<{ id: string; name: string; phone: string } | null>(null);
  const [liveEligibleItems, setLiveEligibleItems] = useState<EligibleProductReturn[]>([]);

  useEffect(() => {
    if (isOpen) {
      setStep(1);
      setSelectedMemberId(initialMemberId ?? '');
      setSelectedTargetId('');
      setReason('');
      setMemberSearch('');
      setErrorMessage('');
      setReasonError('');
      setDisposition('restock');
      setSubmitting(false);
      setSelectedLiveMember(null);
      setLiveEligibleItems([]);
    }
  }, [isOpen, initialMemberId]);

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

  // Live member lookup when initialMemberId is provided
  useEffect(() => {
    if (!isOpen || !apiRequest || !initialMemberId || initialMemberId !== selectedMemberId) return;
    let active = true;
    apiRequest(`/api/v1/members?search=${encodeURIComponent(initialMemberId)}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then((data: { items?: { id: string; full_name?: string; name?: string; phone: string }[] }) => {
        if (!active) return;
        const match = data.items?.find(m => m.id === initialMemberId);
        if (match) {
          setSelectedLiveMember({
            id: match.id,
            name: match.full_name || match.name || match.id,
            phone: match.phone || '',
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, apiRequest, initialMemberId, selectedMemberId]);

  // Live eligible items fetch
  useEffect(() => {
    if (!isOpen || !apiRequest || !registerId || !selectedMemberId) {
      setLiveEligibleItems([]);
      return;
    }
    let active = true;
    listEligibleProductReturns(apiRequest, registerId, selectedMemberId)
      .then(items => {
        if (active) setLiveEligibleItems(Array.isArray(items) ? items : []);
      })
      .catch(err => {
        if (active) {
          setLiveEligibleItems([]);
          setErrorMessage(err instanceof Error ? err.message : 'Error al cargar compras elegibles.');
        }
      });
    return () => {
      active = false;
    };
  }, [isOpen, apiRequest, registerId, selectedMemberId]);

  if (!isOpen) return null;

  // Selected member resolution
  const demoMembers = state?.members ?? [];
  const selectedMember = apiRequest
    ? selectedLiveMember?.id === selectedMemberId ? selectedLiveMember : (selectedMemberId ? { id: selectedMemberId, name: selectedMemberId, phone: '' } : null)
    : demoMembers.find(m => m.id === selectedMemberId);
  const pickerMember = selectedMember
    ? { id: selectedMember.id, full_name: selectedMember.name, phone: selectedMember.phone }
    : null;
  const query = memberSearch.trim().toLocaleLowerCase('es-MX');
  const displayedMembers = demoMembers
    .filter(m => m.name.toLocaleLowerCase('es-MX').includes(query) || m.phone.includes(query))
    .map(m => ({ id: m.id, full_name: m.name, phone: m.phone }));

  const eligibleItems: DisplayItem[] = apiRequest
    ? (Array.isArray(liveEligibleItems) ? liveEligibleItems : []).map(item => ({
        id: item.order_item_id,
        type: 'product',
        title: `${item.product_name} (${item.quantity} ud${item.quantity > 1 ? 's' : ''})`,
        amountMinor: item.line_total_minor,
        originalMethod: item.original_payment_method === 'card' ? 'card' : 'cash',
      }))
    : selectedMemberId && state
      ? (getEligibleReturnsForMember(state, selectedMemberId) as DisplayItem[])
      : [];

  const selectedItem = eligibleItems.find(i => i.id === selectedTargetId);

  function handleSelectMember(member: SearchMember) {
    setSelectedMemberId(member.id);
    setSelectedLiveMember({ id: member.id, name: member.full_name, phone: member.phone });
    setSelectedTargetId('');
    setLiveEligibleItems([]);
    setErrorMessage('');
  }

  const memberPicker = {
    member: pickerMember,
    locked: submitting,
    label: 'Buscar cliente',
    placeholder: 'Buscar cliente por nombre o teléfono…',
    onSelect: handleSelectMember,
    onClear: () => {
      setSelectedMemberId('');
      setSelectedLiveMember(null);
      setSelectedTargetId('');
      setLiveEligibleItems([]);
      setMemberSearch('');
    },
  };

  function handleSelectItem(item: DisplayItem) {
    setSelectedTargetId(item.id);
    setRefundMethod(item.originalMethod === 'card' ? 'card' : 'cash');
    setErrorMessage('');
  }

  function handleProceedToStep2() {
    if (!selectedMember) {
      setErrorMessage('Selecciona un cliente para continuar.');
      return;
    }
    if (!selectedItem) {
      setErrorMessage('Selecciona el producto o servicio a reembolsar.');
      return;
    }
    setErrorMessage('');
    setStep(2);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedMember || !selectedItem) {
      setErrorMessage('Selección incompleta.');
      return;
    }
    if (!reason.trim()) {
      setErrorMessage('');
      setReasonError('Escribe el motivo o justificación de la devolución.');
      document.getElementById('devolucion-reason-input')?.focus();
      return;
    }
    setReasonError('');

    if (apiRequest && registerId) {
      setSubmitting(true);
      try {
        const key = crypto.randomUUID();
        const res = await submitProductReturn(
          apiRequest,
          registerId,
          {
            order_item_id: selectedItem.id,
            reason: reason.trim(),
            disposition,
            payout_method: refundMethod,
          },
          key
        );
        onSuccess({
          message: `Devolución registrada por ${formatMoney(res.amount_minor)} MXN.`,
          refundedAmountMinor: res.amount_minor,
        });
        onClose();
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'No se pudo registrar la devolución.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!transact || !state) return;
    const opResult = transact<ReturnOperationResult>(current =>
      processReturn(current, {
        id: `ret-${crypto.randomUUID()}`,
        targetType: selectedItem.type,
        targetId: selectedItem.id,
        memberId: selectedMember.id,
        reason: reason.trim(),
        refundMethod,
      })
    );

    if (opResult.status === 'error') {
      setErrorMessage(opResult.message);
    } else {
      onSuccess({
        message: opResult.message,
        refundedAmountMinor: opResult.refundedAmountMinor,
      });
      onClose();
    }
  }

  const refundMethodLabel = refundMethod === 'card' ? 'Tarjeta (reverso en terminal)' : 'Efectivo de caja';

  return (
    <div
      className="staff-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-devoluciones-title"
      onClick={e => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="staff-modal-card devoluciones-modal-card">
        <div className="guantes-modal-header">
          <div className="guantes-modal-title-group">
            <h2 id="modal-devoluciones-title">Registrar devolución</h2>
            <p className="muted">Reembolsa una compra del día de un socio</p>
          </div>
          <div className="guantes-modal-header-actions">
            {selectedItem && (
              <output className="cart-total-badge" aria-label="Monto a reembolsar">
                {formatMoney(selectedItem.amountMinor)} MXN
              </output>
            )}
            <button
              type="button"
              className="guantes-close-btn"
              onClick={onClose}
              disabled={submitting}
              aria-label="Cerrar modal"
            >
              ✕
            </button>
          </div>
        </div>

        <Stepper
          step={step}
          onStepChange={next => {
            if (next === 1) {
              setErrorMessage('');
              setStep(1);
            } else {
              handleProceedToStep2();
            }
          }}
          indicator="numbers"
          transition="slide"
          frame={false}
          showFooter={false}
          width="100%"
          accentColor="#FC6C06"
          theme={dark ? 'dark' : 'light'}
          className="cart-checkout-stepper"
        >
          <Step title="Selección" />
          <Step title="Reembolso" />
        </Stepper>

        <form noValidate onSubmit={handleSubmit} className="devoluciones-form">
          {step === 1 && (
            <>
              {apiRequest
                ? <LiveMemberPicker {...memberPicker} request={apiRequest} actorId={actorId} />
                : <MemberAssignmentField {...memberPicker} query={memberSearch} results={displayedMembers} onQueryChange={setMemberSearch} />}

              <div className="devoluciones-items-section">
                <span id="devoluciones-items-label" className="op-flow-field-label">
                  Compras disponibles para devolver
                </span>

                {!selectedMember ? (
                  <p className="op-flow-empty">Busca y selecciona un cliente para ver sus compras del día.</p>
                ) : eligibleItems.length === 0 ? (
                  <p className="op-flow-empty">Sin productos vendidos hoy ni compras disponibles para devolver.</p>
                ) : (
                  <div className="devoluciones-items" role="radiogroup" aria-labelledby="devoluciones-items-label">
                    {eligibleItems.map(item => {
                      const isSelected = selectedTargetId === item.id;
                      return (
                        <label key={item.id} className={`devoluciones-item${isSelected ? ' is-selected' : ''}`}>
                          <input
                            type="radio"
                            name="minimalist-return-selection"
                            checked={isSelected}
                            onChange={() => handleSelectItem(item)}
                            aria-label={`Seleccionar ${item.title}`}
                          />
                          <span className="devoluciones-item-info">
                            <span className="devoluciones-item-title">{item.title}</span>
                            <Badge tone={TYPE_TONES[item.type] ?? 'neutral'}>
                              {TYPE_LABELS[item.type] ?? item.type}
                            </Badge>
                          </span>
                          <strong className="devoluciones-item-amount">{formatMoney(item.amountMinor)} MXN</strong>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {step === 2 && selectedItem && (
            <>
              <div className="devoluciones-summary">
                <div>
                  <span className="devoluciones-summary-label">Ítem a devolver</span>
                  <strong>{selectedItem.title}</strong>
                  <span className="muted devoluciones-summary-note">
                    {selectedItem.type === 'product' && (disposition === 'restock' ? 'Reintegra stock (+unidades).' : 'No reintegra stock (marcado como merma).')}
                    {selectedItem.type === 'supplement' && 'Reintegra porciones a inventario.'}
                    {selectedItem.type === 'membership' && 'Cancela vigencia de membresía.'}
                    {selectedItem.type === 'locker' && 'Libera casillero inmediatamente.'}
                    {selectedItem.type === 'glove' && 'Libera guantes inmediatamente.'}
                  </span>
                </div>
                {selectedMember && (
                  <span className="devoluciones-summary-member">
                    Socio: <strong>{selectedMember.name}</strong>
                  </span>
                )}
              </div>

              {selectedItem.type === 'product' && (
                <div>
                  <span id="devoluciones-disposition-label" className="op-flow-field-label">Destino del producto *</span>
                  <div className="devoluciones-tiles" role="radiogroup" aria-labelledby="devoluciones-disposition-label">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={disposition === 'restock'}
                      className={`devoluciones-tile${disposition === 'restock' ? ' is-selected' : ''}`}
                      onClick={() => setDisposition('restock')}
                    >
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="1 4 1 10 7 10" />
                        <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                      </svg>
                      <span>Regresar a inventario</span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={disposition === 'waste'}
                      className={`devoluciones-tile is-danger${disposition === 'waste' ? ' is-selected' : ''}`}
                      onClick={() => setDisposition('waste')}
                    >
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                      <span>Marcar como merma</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="devoluciones-refund-method">
                <span>Reembolso en</span>
                <strong>{refundMethodLabel}</strong>
                <span className="muted">Se usa el método del pago original.</span>
              </div>

              <FormField
                id="devolucion-reason-input"
                error={reasonError}
                label="Motivo de la devolución *"
              >
                <input
                  type="text"
                  placeholder="Ej. Producto dañado, error de cobro, cambio..."
                  value={reason}
                  autoFocus
                  onChange={e => {
                    setReason(e.target.value);
                    setErrorMessage('');
                    setReasonError('');
                  }}
                  required
                />
              </FormField>
            </>
          )}

          {errorMessage && <Notice tone="error">{errorMessage}</Notice>}

          <div className="devoluciones-actions">
            {step === 1 ? (
              <>
                <Button
                  variant="primary"
                  type="button"
                  className="cart-primary-action-btn"
                  disabled={!selectedItem}
                  onClick={handleProceedToStep2}
                >
                  {selectedItem ? `Continuar · ${formatMoney(selectedItem.amountMinor)} MXN →` : 'Continuar →'}
                </Button>
                <Button variant="secondary" type="button" onClick={onClose}>
                  Cancelar
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="primary"
                  type="submit"
                  className="cart-primary-action-btn op-danger-btn"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                >
                  {submitting ? 'Registrando devolución…' : `Confirmar devolución · ${formatMoney(selectedItem?.amountMinor ?? 0)} MXN`}
                </Button>
                <Button variant="secondary" type="button" disabled={submitting} onClick={() => { setErrorMessage(''); setStep(1); }}>
                  ← Volver a selección
                </Button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
