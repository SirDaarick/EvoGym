import { formatMoney, parseMoney } from '@/shared/formatters/money';
import { EXPENSE_CATEGORIES } from '@/domain/expenses';
import React, { useEffect, useRef, useState } from 'react';
import { useDemo } from '../../demo/DemoProvider';
import { registerExpense } from '../../demo/expenseOperations';
import { Badge, Button, FormField, focusFirstInvalid, useFieldErrors } from '../../shared/ui';
import SwipeToast from '../catalog/react-bits/SwipeToast';
import { createBusinessExpense, createShiftExpense, listShiftExpenses, requestEvidenceUpload, uploadEvidence, voidExpense, ExpenseApiError, type ExpenseCategory, type ExpenseDTO, type ExpenseInput, type ExpenseMethod } from '../../api/expensesApi';
import type { ApiRequest } from '../../api/shiftsApi';
import { compressToWebp } from '../../shared/compressToWebp';

export interface GastoModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiRequest?: ApiRequest;
  registerId?: string;
  branchId?: string;
  mode?: 'shift' | 'business';
  branches?: { id: string; name: string }[];
  onSaved?: () => void | Promise<void>;
  /** Void is admin-only on the backend (403 for receptionists); only admin hosts pass true. */
  canVoid?: boolean;
}

const formatTime = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

export function GastoModal({ isOpen, onClose, apiRequest, registerId, branchId, mode = 'shift', branches = [], onSaved, canVoid = false }: GastoModalProps) {
  let demo: ReturnType<typeof useDemo> | null = null;
  try { demo = useDemo(); } catch { /* Live mode does not mount DemoProvider. */ }
  const [liveExpenses, setLiveExpenses] = useState<ExpenseDTO[]>([]);
  const [category, setCategory] = useState<ExpenseCategory | ''>('');
  const [voucher, setVoucher] = useState('');
  const [businessBranch, setBusinessBranch] = useState('');
  const [method, setMethod] = useState<ExpenseMethod>('cash');
  const [photo, setPhoto] = useState<File | null>(null);
  const [voidTarget, setVoidTarget] = useState<ExpenseDTO | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidReasonError, setVoidReasonError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [view, setView] = useState<'form' | 'history'>('form');
  const pendingKey = useRef<string | null>(null);
  const pendingBody = useRef<ExpenseInput | null>(null);
  const pendingDraft = useRef<string | null>(null);
  const pendingPhoto = useRef<File | null>(null);
  const inFlight = useRef(false);

  const [concept, setConcept] = useState('');
  const [payeeName, setPayeeName] = useState('');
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
      setPayeeName('');
      setAmountStr('');
      setCategory('');
      setVoucher('');
      setPhoto(null);
      setToast(null);
      clearErrors();
    }
  }, [isOpen, clearErrors]);

  useEffect(() => {
    if (!isOpen || !apiRequest || !registerId || mode !== 'shift') return;
    let active = true;
    listShiftExpenses(apiRequest, registerId).then(page => { if (active) setLiveExpenses(page.items); })
      .catch(() => { if (active) setToast({ open: true, title: 'Error', description: 'No se pudo cargar el historial de gastos.', type: 'error' }); });
    return () => { active = false; };
  }, [isOpen, apiRequest, registerId, mode]);

  if (!isOpen) return null;

  const currentShiftExpenses = apiRequest && registerId
    ? liveExpenses.map(item => ({ id: item.id, concept: item.concept, payeeName: item.payee_name, amountMinor: item.amount_minor, recordedAt: item.recorded_at, voided: Boolean(item.voided_at), category: item.category, voucherReference: item.voucher_reference, evidenceUrl: item.evidence_url }))
    : (demo?.state.expenses ?? []).filter(e => e.shiftId === demo?.state.currentShiftId).map(item => ({ ...item, voided: false, evidenceUrl: null }));
  const totalShiftExpensesMinor = currentShiftExpenses.reduce((acc, e) => acc + (e.voided ? 0 : e.amountMinor), 0);
  const enteredAmountMinor = Math.max(0, parseMoney(amountStr) ?? 0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const amountMinor = parseMoney(amountStr);

    const found: Record<string, string> = {};
    if (!concept.trim()) found.concept = 'Escribe el concepto del gasto.';
    if (!payeeName.trim()) found.payee = 'Escribe el nombre del proveedor o persona responsable.';
    if (!amountMinor || amountMinor <= 0) found.amount = 'Ingresa un monto numérico válido mayor a $0.00.';
    if (!category) found.category = 'Selecciona una categoría.';
    if (apiRequest && (registerId || mode === 'business') && mode === 'business' && !businessBranch) found.branch = 'Selecciona una sucursal.';
    if (Object.keys(found).length) {
      setErrors(found);
      focusFirstInvalid([found.concept && 'gasto-concept-input', found.payee && 'gasto-payee-input', found.amount && 'gasto-amount-input', found.category && 'gasto-category', found.branch && 'gasto-branch']);
      return;
    }
    setErrors({});
    if (!amountMinor || amountMinor <= 0 || !category) return; // narrowing; already reported above

    if (apiRequest && (registerId || mode === 'business')) {
      if (inFlight.current) return;
      const draft = JSON.stringify({ category, concept: concept.trim(), payeeName: payeeName.trim(), amountMinor, voucher: voucher.trim(), mode, registerId, branch: mode === 'business' ? businessBranch : branchId, method: mode === 'business' ? method : 'cash' });
      if (pendingDraft.current && (pendingDraft.current !== draft || pendingPhoto.current !== photo)) {
        setToast({ open: true, title: 'Resultado pendiente', description: 'Reintenta el gasto con los mismos datos para confirmar su resultado.', type: 'warning' });
        return;
      }
      inFlight.current = true;
      setSubmitting(true);
      const key = pendingKey.current ?? crypto.randomUUID();
      pendingKey.current = key;
      pendingDraft.current = draft;
      pendingPhoto.current = photo;
      try {
        let photoUnavailable = false;
        if (!pendingBody.current) {
          let evidenceKey: string | undefined;
          if (photo) {
            const targetBranch = mode === 'business' ? businessBranch : branchId;
            if (!targetBranch) throw new Error('No se pudo identificar la sucursal.');
            const image = await compressToWebp(photo);
            try {
              const upload = await requestEvidenceUpload(apiRequest, targetBranch, image.size);
              await uploadEvidence(image, upload.upload_url);
              evidenceKey = upload.evidence_key;
            } catch (error) {
              if (error instanceof ExpenseApiError && error.status === 501) photoUnavailable = true;
              else throw error;
            }
          }
          pendingBody.current = { category, concept: concept.trim(), payee_name: payeeName.trim(), amount_minor: amountMinor, voucher_reference: voucher.trim() || null, ...(evidenceKey ? { evidence_key: evidenceKey } : {}) };
        }
        if (mode === 'business') await createBusinessExpense(apiRequest, { ...pendingBody.current, branch_id: businessBranch, payment_method: method }, key);
        else await createShiftExpense(apiRequest, registerId!, pendingBody.current, key);
        pendingKey.current = null;
        pendingBody.current = null;
        pendingDraft.current = null;
        pendingPhoto.current = null;
        setConcept(''); setPayeeName(''); setAmountStr(''); setVoucher(''); setCategory('');
        setPhoto(null);
        try {
          if (mode === 'business') await onSaved?.();
          else setLiveExpenses((await listShiftExpenses(apiRequest, registerId!)).items);
          setToast({ open: true, title: 'Gasto registrado', description: photoUnavailable ? 'Foto no disponible; se guarda sin foto' : `Gasto de ${formatMoney(amountMinor)} MXN registrado correctamente.`, type: photoUnavailable ? 'warning' : 'success' });
        } catch {
          setToast({ open: true, title: 'Gasto registrado', description: 'El gasto se registró, pero no se pudo actualizar el historial.', type: 'warning' });
        }
      } catch (error) {
        if (error instanceof ExpenseApiError && [401, 403, 422].includes(error.status)) {
          pendingKey.current = null; pendingBody.current = null; pendingDraft.current = null; pendingPhoto.current = null;
        }
        setToast({ open: true, title: 'Error al registrar', description: error instanceof Error ? error.message : 'No se pudo registrar el gasto.', type: 'error' });
      } finally { inFlight.current = false; setSubmitting(false); }
      return;
    }
    if (!demo) return;
    const expenseId = `expense-${crypto.randomUUID()}`;
    const result = demo.transact(current =>
      registerExpense(current, {
        id: expenseId,
        concept: concept.trim(),
        payeeName: payeeName.trim(),
        amountMinor,
        category,
        voucherReference: voucher.trim(),
      })
    );

    if (result.status === 'recorded') {
      const msg = `Gasto de ${formatMoney(amountMinor)} MXN registrado correctamente.`;
      setConcept('');
      setPayeeName('');
      setAmountStr('');
      setVoucher('');
      setCategory('');
      setToast({
        open: true,
        title: 'Gasto registrado',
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
      aria-labelledby="gasto-modal-title"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="staff-modal-card op-flow-modal-card">
        <div className="guantes-modal-header">
          <div className="guantes-modal-title-group">
            <h2 id="gasto-modal-title">Registrar Gasto</h2>
            <p className="muted">Salidas de efectivo imprevistas o compras directas de caja durante el turno</p>
          </div>
          <button
            type="button"
            className="guantes-close-btn"
            aria-label="Cerrar modal de gasto"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="op-flow-views">
        {/* The form stays mounted under the history view so typed values survive and the modal never grows. */}
        <form onSubmit={handleSubmit} className={`op-flow-form${view === 'history' ? ' is-covered' : ''}`} inert={view === 'history'} noValidate aria-labelledby="gasto-modal-title">
          <FormField label="Concepto *" id="gasto-concept-input" error={errors.concept}>
            <input
              type="text"
              placeholder="Ej. Garrafón de agua, insumos de limpieza"
              value={concept}
              autoFocus
              onChange={e => { setConcept(e.target.value); clearError('concept'); }}
              required
            />
          </FormField>

          <FormField label="Monto (MXN) *" id="gasto-amount-input" error={errors.amount}>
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

          <FormField label="Proveedor o responsable *" id="gasto-payee-input" error={errors.payee}>
            <input
              type="text"
              placeholder="¿A quién se le pagó?"
              value={payeeName}
              onChange={e => { setPayeeName(e.target.value); clearError('payee'); }}
              required
            />
          </FormField>

          <div className="field">
            <span id="gasto-category-label" className="op-flow-field-label">Categoría *</span>
            <div
              className="op-flow-chips"
              role="radiogroup"
              aria-labelledby="gasto-category-label"
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={errors.category ? 'gasto-category-error' : undefined}
            >
              {Object.values(EXPENSE_CATEGORIES).map((item, index) => (
                <label key={item.key} className={`op-flow-chip${category === item.key ? ' is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="gasto-category"
                    id={index === 0 ? 'gasto-category' : undefined}
                    value={item.key}
                    checked={category === item.key}
                    onChange={() => { setCategory(item.key as ExpenseCategory); clearError('category'); }}
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
            {errors.category && <p id="gasto-category-error" className="field-error">{errors.category}</p>}
          </div>

          {mode === 'business' && <>
            <FormField label="Sucursal *" id="gasto-branch" error={errors.branch}>
              <select value={businessBranch} onChange={event => { setBusinessBranch(event.target.value); clearError('branch'); }} required><option value="">Selecciona una sucursal</option>{branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select>
            </FormField>
            <div className="field"><label htmlFor="gasto-method">Método de pago *</label>
              <select id="gasto-method" value={method} onChange={event => setMethod(event.target.value as ExpenseMethod)}><option value="cash">Efectivo</option><option value="transfer">Transferencia</option><option value="card">Tarjeta</option></select>
            </div>
          </>}

          <div className="op-flow-inputs-row">
            <div className="field"><label htmlFor="gasto-voucher">Folio o ticket</label>
              <input id="gasto-voucher" placeholder="Opcional" value={voucher} maxLength={120} onChange={event => setVoucher(event.target.value)} />
            </div>
            {apiRequest && <div className="field"><label htmlFor="gasto-photo">Foto del ticket</label>
              <input id="gasto-photo" className="op-flow-file-input" type="file" accept="image/*" capture="environment" onChange={event => setPhoto(event.target.files?.[0] ?? null)} />
            </div>}
          </div>

          <Button variant="primary" type="submit" className="cart-primary-action-btn op-flow-submit" disabled={submitting}>
            {submitting ? 'Registrando…' : enteredAmountMinor ? `Registrar gasto · ${formatMoney(enteredAmountMinor)} MXN` : 'Registrar gasto'}
          </Button>

          {mode === 'shift' && (
            <button type="button" className="op-flow-history-toggle" onClick={() => setView('history')}>
              <span className="op-flow-history-title">Ver gastos del turno ({currentShiftExpenses.length})</span>
              <span className="op-flow-total-badge">Total salidas: <strong>{formatMoney(totalShiftExpensesMinor)} MXN</strong></span>
            </button>
          )}
        </form>

        {view === 'history' && <section className="op-flow-history-view" aria-label="Gastos del turno">
          <button type="button" className="button button-secondary op-flow-back-btn" autoFocus onClick={() => setView('form')}>
            ← Volver a registrar
          </button>
          <div className="op-flow-history-scroll">
          {!currentShiftExpenses.length ? (
            <p className="op-flow-empty">No hay gastos registrados en el turno activo.</p>
          ) : (
            <ul className="op-flow-list">
              {currentShiftExpenses.map(expense => (
                <li key={expense.id} className={`op-flow-row${expense.voided ? ' is-voided' : ''}`}>
                  <div className="op-flow-row-top">
                    <strong className="op-flow-row-title">{expense.concept}</strong>
                    <strong className="op-flow-row-amount is-out">−{formatMoney(expense.amountMinor)} MXN</strong>
                  </div>
                  <div className="op-flow-row-bottom">
                    <span className="op-flow-row-meta">
                      <span>{expense.payeeName}</span>
                      {expense.category && <span>{EXPENSE_CATEGORIES[expense.category].label}</span>}
                      {expense.voucherReference && <span>Folio {expense.voucherReference}</span>}
                      <span>{formatTime(expense.recordedAt)}</span>
                    </span>
                    <span className="op-flow-row-actions">
                      {expense.evidenceUrl && <a className="button button-ghost button-sm" href={expense.evidenceUrl} target="_blank" rel="noreferrer">Ver foto</a>}
                      {expense.voided ? <Badge tone="warning">Anulado</Badge> : apiRequest && canVoid && (
                        <button type="button" className="button button-ghost button-sm op-flow-void-btn" onClick={() => { setVoidTarget(liveExpenses.find(item => item.id === expense.id) ?? null); setVoidReason(''); setVoidReasonError(''); }}>Anular</button>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </div>
          <div className="op-flow-history-total">
            <span>Total salidas del turno</span>
            <strong className="op-flow-row-amount is-out">{formatMoney(totalShiftExpensesMinor)} MXN</strong>
          </div>
        </section>}
        </div>
      </div>

      {voidTarget && <div className="staff-modal-overlay op-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="void-expense-title">
        <div className="staff-modal-card op-confirm-card">
          <div className="guantes-modal-header">
            <div className="guantes-modal-title-group">
              <h2 id="void-expense-title">Anular gasto</h2>
              <p className="muted">{voidTarget.concept} · {formatMoney(voidTarget.amount_minor)} MXN</p>
            </div>
          </div>
          <form className="op-confirm-form" noValidate onSubmit={async event => {
            event.preventDefault();
            if (!apiRequest || !registerId) return;
            if (!voidReason.trim()) { setVoidReasonError('Escribe el motivo de la anulación.'); document.getElementById('void-expense-reason')?.focus(); return; }
            try {
              await voidExpense(apiRequest, voidTarget.id, voidReason.trim());
              setVoidTarget(null);
              setLiveExpenses((await listShiftExpenses(apiRequest, registerId)).items);
            } catch (error) { setToast({ open: true, title: 'Error al anular', description: error instanceof Error ? error.message : 'No se pudo anular el gasto.', type: 'error' }); }
          }}><FormField label="Motivo *" id="void-expense-reason" error={voidReasonError}><textarea required rows={3} autoFocus value={voidReason} onChange={event => { setVoidReason(event.target.value); setVoidReasonError(''); }} /></FormField>
            <div className="op-confirm-actions">
              <Button type="submit" className="op-danger-btn">Confirmar anulación</Button>
              <Button variant="secondary" type="button" onClick={() => setVoidTarget(null)}>Cancelar</Button>
            </div>
          </form>
        </div>
      </div>}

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
