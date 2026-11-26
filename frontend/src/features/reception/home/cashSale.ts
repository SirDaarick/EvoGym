import type { AuthenticatedRequest } from '@/api/inventoryApi';
import {
  ProductSaleError, prepareProductSale, resolveCashProductSale, submitCashProductSale,
  type PendingProductSale, type ProductSaleInput,
} from '@/api/productSalesApi';
import { formatMoney } from '@/shared/formatters/money';
import type { ProductSaleIntentApi } from './useProductSaleIntent';
import { openLocalDb } from '@/offline/db';
import { dispatch, type CashSaleItemPayload } from '@/offline/dispatcher';
import { isOnlineHint } from '@/offline/connectivity';

export function saleSuccessMessage(payload: ProductSaleInput): string {
  const due = payload.expected_total_minor - (payload.credit_minor ?? 0);
  if (payload.transfer_amount_minor !== undefined) {
    const remainder = due - payload.transfer_amount_minor - (payload.cash_amount_minor ?? 0);
    return `Transferencia de ${formatMoney(payload.transfer_amount_minor)} pendiente de revisión.${remainder > 0 ? ` Quedan ${formatMoney(remainder)} por cobrar.` : ''}`;
  }
  if (payload.cash_amount_minor !== undefined && payload.cash_amount_minor < due) {
    return `Compra registrada con saldo pendiente de ${formatMoney(due - payload.cash_amount_minor)} MXN.`;
  }
  return 'Compra registrada.';
}

export interface SaleUi {
  setMessage(message: string): void;
  setError(error: boolean): void;
  setActiveCardIntentId(id: string | null): void;
  resetCart(): void;
  backToStart(): void;
  invalidateStock(): void;
}

export interface SaleContext {
  request: AuthenticatedRequest;
  submitted: PendingProductSale;
  total: number;
  intents: Pick<ProductSaleIntentApi, 'refreshResolvedIntent' | 'adoptOtherServerIntent'> & { clearIntent?: () => void };
  ui: SaleUi;
  actorId?: string;
  /** Runs after the sale is recorded; returns a warning when a follow-up step (change-to-credit deposit) failed. */
  afterSale?: () => Promise<string | null>;
}

export const NOT_CONFIRMED = 'No se pudo confirmar el resultado. Verifica la compra antes de hacer otra.';
export const MORE_PENDING = 'Hay otra compra pendiente de confirmar.';

export async function executeOfflineCashSale(ctx: SaleContext, onlineIdempotencyKey?: string) {
  const { submitted, intents, ui, actorId } = ctx;
  const db = openLocalDb();
  const shift = await db.shift_state.get(submitted.registerId);
  const localShiftRef = (typeof shift?.shift_id === 'string' ? shift.shift_id : '') || 'contingency-shift';

  const items: CashSaleItemPayload[] = await Promise.all(
    submitted.payload.items.map(async line => {
      const prod = await db.catalog.get(line.product_id);
      return {
        product_id: line.product_id,
        quantity: line.quantity,
        unit_price_minor: typeof prod?.price_minor === 'number' ? prod.price_minor : 0,
      };
    })
  );

  const res = await dispatch(
    db,
    {
      type: 'pos.cash_sale',
      payload: {
        register_id: submitted.registerId,
        local_shift_ref: localShiftRef,
        member_id: submitted.payload.member_id,
        items,
        total_minor: submitted.payload.expected_total_minor,
        online_idempotency_key: onlineIdempotencyKey,
      },
    },
    actorId || 'offline-staff',
  );

  if (typeof intents.clearIntent === 'function') {
    intents.clearIntent();
  } else {
    await intents.refreshResolvedIntent().catch(() => false);
  }
  ui.resetCart();
  ui.invalidateStock();
  ui.setError(false);
  ui.setMessage(`Venta en contingencia registrada. Folio: ${res.eventId}`);
  return res;
}

export async function runCashSale(ctx: SaleContext) {
  const { request, submitted, intents, ui } = ctx;
  const isOnline = isOnlineHint();
  // Contingency sales cannot spend saldo a favor or leave member debt, so neither ever goes offline.
  const usesCredit = (submitted.payload.credit_minor ?? 0) > 0;
  const usesTransfer = submitted.payload.transfer_amount_minor !== undefined;
  const isPartialCash = submitted.payload.cash_amount_minor !== undefined;

  if (!isOnline) {
    if (usesTransfer || usesCredit || isPartialCash) {
      ui.setError(true);
      ui.setMessage(usesTransfer ? 'Las transferencias requieren conexión. No se registró la compra.' : isPartialCash
        ? 'Sin conexión no se puede dejar saldo pendiente. Cobra el total en efectivo o espera a recuperar la conexión.'
        : 'Sin conexión no se puede usar saldo a favor. Desmarca el saldo a favor o espera a recuperar la conexión.');
      intents.clearIntent?.();
      return;
    }
    try {
      await executeOfflineCashSale(ctx);
      return;
    } catch {
      ui.setError(true);
      ui.setMessage('No se pudo registrar la venta en contingencia.');
      return;
    }
  }

  ui.setMessage('Registrando compra…');
  try {
    await prepareProductSale(request, submitted);
    await submitCashProductSale(request, submitted.registerId, submitted.payload, submitted.key);
    await resolveCashProductSale(request, submitted.registerId, submitted.payload, submitted.key);
    const morePending = await intents.refreshResolvedIntent();
    ui.resetCart(); ui.invalidateStock();
    const warning = await ctx.afterSale?.();
    if (warning) { ui.setError(true); ui.setMessage(warning); return; }
    ui.setMessage(morePending ? MORE_PENDING : saleSuccessMessage(submitted.payload));
  } catch (failure) {
    if (failure instanceof ProductSaleError && failure.definitelyRejected) {
      await handleSaleFailure(failure, ctx, NOT_CONFIRMED);
    } else if (usesTransfer || usesCredit || isPartialCash) {
      await handleSaleFailure(failure, ctx, NOT_CONFIRMED);
    } else {
      // Network error or uncertain response: fallback to offline dispatch with online_idempotency_key
      try {
        await executeOfflineCashSale(ctx, submitted.key);
      } catch {
        await handleSaleFailure(failure, ctx, NOT_CONFIRMED);
      }
    }
  }
}

/** Shared failure handling: keep uncertain sales frozen, unlock definitely rejected ones. */
export async function handleSaleFailure(failure: unknown, ctx: SaleContext, otherMessage: string) {
  const { request, submitted, intents, ui } = ctx;
  if (!(failure instanceof ProductSaleError)) await intents.adoptOtherServerIntent(submitted.key);
  if (failure instanceof ProductSaleError && failure.definitelyRejected) {
    try {
      await resolveCashProductSale(request, submitted.registerId, submitted.payload, submitted.key);
      await intents.refreshResolvedIntent();
    } catch {
      ui.setError(true); ui.setMessage(NOT_CONFIRMED);
      return;
    }
    ui.backToStart(); ui.invalidateStock();
    ui.setError(true);
    ui.setMessage(failure.firstShiftRequired
      ? 'Abre el primer turno de esta caja antes de registrar una venta.'
      : 'La compra fue rechazada. Revisa los productos, el precio y el turno antes de volver a intentar.');
  } else {
    ui.setError(true); ui.setMessage(otherMessage);
  }
}
