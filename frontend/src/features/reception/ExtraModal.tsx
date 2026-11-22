import { formatMoney, parseMoney } from '@/shared/formatters/money';
import React, { useEffect, useRef, useState } from 'react';
import type { ExtraRecord } from '../../domain/models';
import { useDemo } from '../../demo/DemoProvider';
import { registerExtra } from '../../demo/extraOperations';
import { Button, FormField, focusFirstInvalid, useFieldErrors } from '../../shared/ui';
import SwipeToast from '../catalog/react-bits/SwipeToast';
import { createCashContribution, listCashContributions, ExpenseApiError, type CashContributionDTO, type CashContributionInput } from '../../api/expensesApi';
import type { ApiRequest } from '../../api/shiftsApi';

export interface ExtraModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiRequest?: ApiRequest;
  registerId?: string;
}

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

export function ExtraModal({ isOpen, onClose, apiRequest, registerId }: ExtraModalProps) {
  let demo: ReturnType<typeof useDemo> | null = null;
  try { demo = useDemo(); } catch { /* Live mode does not mount DemoProvider. */ }
  const [liveExtras, setLiveExtras] = useState<CashContributionDTO[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [view, setView] = useState<'form' | 'history'>('form');
  const pendingKey = useRef<string | null>(null);
  const pendingBody = useRef<CashContributionInput | null>(null);
  const pendingRegister = useRef<string | null>(null);
  const inFlight = useRef(false);

  const [concept, setConcept] = useState('');
  const [staffName, setStaffName] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const { errors, setErrors, clear: clearError, clearAll: clearErrors } = useFieldErrors();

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
    if (isOpen) setView('form');
    if (isOpen && !pendingKey.current) {
      setConcept('');
      setStaffName('');
      setAmountStr('');
      setToast(null);
      clearErrors();
    }
  }, [isOpen, clearErrors]);

  useEffect(() => {
    if (!isOpen || !apiRequest || !registerId) return;
    let active = true;
    listCashContributions(apiRequest, registerId).then(page => { if (active) setLiveExtras(page.items); })
      .catch(() => { if (active) setToast({ open: true, title: 'Error', description: 'No se pudo cargar el historial de extras.', type: 'error' }); });
    return () => { active = false; };
  }, [isOpen, apiRequest, registerId]);

  if (!isOpen) return null;

  const currentShiftExtras = apiRequest && registerId
    ? liveExtras.map(item => ({ id: item.id, concept: item.concept, staffName: item.contributor_name, amountMinor: item.amount_minor, recordedAt: item.recorded_at }))
    : (demo?.state.extras ?? []).filter(e => e.shiftId === demo?.state.currentShiftId);
  const totalShiftExtrasMinor = currentShiftExtras.reduce((acc, e) => acc + e.amountMinor, 0);
  const enteredAmountMinor = Math.max(0, parseMoney(amountStr) ?? 0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const amountMinor = parseMoney(amountStr);

    const found: Record<string, string> = {};
    if (!concept.trim()) found.concept = 'Escribe el concepto o motivo del dinero extra.';
    if (!staffName.trim()) found.staff = 'Escribe el nombre de la recepcionista o persona que aportó el cambio.';
    if (!amountMinor || amountMinor <= 0) found.amount = 'Ingresa un monto numérico válido mayor a $0.00.';
    if (Object.keys(found).length) {
      setErrors(found);
      focusFirstInvalid([found.concept && 'extra-concept-input', found.staff && 'extra-staff-input', found.amount && 'extra-amount-input']);
      return;
    }
    setErrors({});
    if (!amountMinor || amountMinor <= 0) return; // narrowing; already reported above

    if (apiRequest && registerId) {
      if (inFlight.current) return;
      const body = { concept: concept.trim(), contributor_name: staffName.trim(), amount_minor: amountMinor };
      if (pendingBody.current && (pendingRegister.current !== registerId || JSON.stringify(body) !== JSON.stringify(pendingBody.current))) {
        setToast({ open: true, title: 'Resultado pendiente', description: 'Reintenta el extra con los mismos datos para confirmar su resultado.', type: 'warning' });
        return;
      }
      inFlight.current = true;
      setSubmitting(true);
      const key = pendingKey.current ?? crypto.randomUUID();
      pendingKey.current = key;
      pendingBody.current = body;
      pendingRegister.current = registerId;
      try {
        await createCashContribution(apiRequest, registerId, body, key);
        pendingKey.current = null;
        pendingBody.current = null;
        pendingRegister.current = null;
        setConcept(''); setStaffName(''); setAmountStr('');
        try {
          const page = await listCashContributions(apiRequest, registerId);
          setLiveExtras(page.items);
          setToast({ open: true, title: 'Extra registrado', description: `Extra de ${formatMoney(amountMinor)} MXN registrado correctamente.`, type: 'success' });
        } catch {
          setToast({ open: true, title: 'Extra registrado', description: 'El extra se registró, pero no se pudo actualizar el historial.', type: 'warning' });
        }
      } catch (error) {
        if (error instanceof ExpenseApiError && [401, 403, 422].includes(error.status)) { pendingKey.current = null; pendingBody.current = null; pendingRegister.current = null; }
        setToast({ open: true, title: 'Error al registrar', description: error instanceof Error ? error.message : 'No se pudo registrar el extra.', type: 'error' });
      } finally { inFlight.current = false; setSubmitting(false); }
      return;
    }
    if (!demo) return;
    const extraId = `extra-${crypto.randomUUID()}`;
    const result = demo.transact(current =>
      registerExtra(current, {
        id: extraId,
        concept: concept.trim(),
        staffName: staffName.trim(),
        amountMinor,
      })
    );

    if (result.status === 'recorded') {
      const msg = `Extra de ${formatMoney(amountMinor)} MXN registrado correctamente.`;
      setConcept('');
      setStaffName('');
      setAmountStr('');
      setToast({
        open: true,
        title: 'Extra registrado',
        description: msg,
        type: 'success',
      });
    } else if (result.status === 'error') {
      setToast({
        open: true,
        title: 'Error al registrar',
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
      aria-labelledby="extra-modal-title"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="staff-modal-card op-flow-modal-card">
        <div className="guantes-modal-header">
          <div className="guantes-modal-title-group">
            <h2 id="extra-modal-title">Registrar Extra</h2>
            <p className="muted">Registro de cambio aportado por recepción por falta de feria en caja</p>
          </div>
          <button
            type="button"
            className="guantes-close-btn"
            aria-label="Cerrar modal de extra"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="op-flow-views">
        {/* The form stays mounted under the history view so typed values survive and the modal never grows. */}
        <form onSubmit={handleSubmit} className={`op-flow-form${view === 'history' ? ' is-covered' : ''}`} inert={view === 'history'} noValidate aria-labelledby="extra-modal-title">
          <FormField label="Concepto *" id="extra-concept-input" error={errors.concept}>
            <input
              type="text"
              placeholder="Ej. Cambio para cliente, feria propia en caja"
              value={concept}
              autoFocus
              onChange={e => { setConcept(e.target.value); clearError('concept'); }}
              required
            />
          </FormField>

          <FormField label="Monto (MXN) *" id="extra-amount-input" error={errors.amount}>
            <input
              type="text"
              inputMode="decimal"
              className="op-flow-amount-input"
              placeholder="0.00"
              value={amountStr}
              onChange={e => { setAmountStr(e.target.value); clearError('amount'); }}
              required
            />
          </FormField>

          <FormField label="Aportado por *" id="extra-staff-input" error={errors.staff}>
            <input
              type="text"
              placeholder="Persona que aportó el dinero"
              value={staffName}
              onChange={e => { setStaffName(e.target.value); clearError('staff'); }}
              required
            />
          </FormField>

          <Button variant="primary" type="submit" className="cart-primary-action-btn op-flow-submit" disabled={submitting}>
            {submitting ? 'Registrando…' : enteredAmountMinor ? `Registrar extra · ${formatMoney(enteredAmountMinor)} MXN` : 'Registrar extra'}
          </Button>

          <button type="button" className="op-flow-history-toggle" onClick={() => setView('history')}>
            <span className="op-flow-history-title">Ver extras del turno ({currentShiftExtras.length})</span>
            <span className="op-flow-total-badge op-flow-total-badge--in">Total aportado: <strong>{formatMoney(totalShiftExtrasMinor)} MXN</strong></span>
          </button>
        </form>

        {view === 'history' && <section className="op-flow-history-view" aria-label="Extras del turno">
          <button type="button" className="button button-secondary op-flow-back-btn" autoFocus onClick={() => setView('form')}>
            ← Volver a registrar
          </button>
          <div className="op-flow-history-scroll">
            {!currentShiftExtras.length ? (
              <p className="op-flow-empty">No hay extras registrados en el turno activo.</p>
            ) : (
              <ul className="op-flow-list">
                {currentShiftExtras.map(extra => (
                  <li key={extra.id} className="op-flow-row">
                    <div className="op-flow-row-top">
                      <strong className="op-flow-row-title">{extra.concept}</strong>
                      <strong className="op-flow-row-amount is-in">+{formatMoney(extra.amountMinor)} MXN</strong>
                    </div>
                    <div className="op-flow-row-bottom">
                      <span className="op-flow-row-meta">
                        <span>{extra.staffName}</span>
                        <span>{formatTime(extra.recordedAt)}</span>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="op-flow-history-total">
            <span>Total aportado en el turno</span>
            <strong className="op-flow-row-amount is-in">{formatMoney(totalShiftExtrasMinor)} MXN</strong>
          </div>
        </section>}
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
