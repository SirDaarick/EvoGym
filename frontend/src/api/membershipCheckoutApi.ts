import { parseErrorEnvelope } from './http';
import { MemberNumberConflictError } from './membersApi';
import { getReceptionConfig, readOperationalToken, OperationalApiHttpError, OperationalApiNetworkError } from './receptionApi';

export interface PublishedMembershipPlanVersion {
  id: string;
  price_minor: number;
  [key: string]: unknown;
}

export interface ActiveMembershipPlan {
  id: string;
  current_version: PublishedMembershipPlanVersion | null;
  [key: string]: unknown;
}

export interface CheckoutRegister {
  id: string;
  has_open_shift: boolean;
  last_closed_shift_id?: string | null;
  expected_opening_cash_minor?: number | null;
  [key: string]: unknown;
}

export interface CurrentRegisterShift {
  id: string;
  cash_register_id: string;
  [key: string]: unknown;
}

export interface CreateMemberRequest {
  member_number: string;
  full_name: string;
  preferred_name?: string | null;
  phone: string;
  email?: string | null;
}

export interface CreatedMember extends CreateMemberRequest {
  id: string;
  [key: string]: unknown;
}

interface MemberSearchResponse {
  items: CreatedMember[];
}

export interface MembershipSaleRequest {
  member_id: string;
  plan_version_id: string;
  source_shift_id?: string;
  cash_amount_minor?: number;
  /** Part of the price paid from the member's saldo a favor. */
  credit_minor?: number;
}

export interface MembershipTransferSaleRequest {
  member_id: string;
  plan_version_id: string;
  /** A transfer cannot be fully covered by credit (backend 409). */
  credit_minor?: number;
}

export interface MembershipSaleResponse {
  order: Record<string, unknown>;
  item: Record<string, unknown>;
  payment: Record<string, unknown>;
  credit_applied_minor?: number;
  membership: Record<string, unknown> | null;
  sample_entitlement?: Record<string, unknown> | null;
}

export interface RegisterMemberOpenDebt {
  debt_id: string;
  order_id: string;
  member_id: string;
  branch_id: string;
  currency: string;
  description_snapshot: string;
  initial_outstanding_minor: number;
  paid_amount_minor: number;
  remaining_balance_minor: number;
  created_at: string;
}

export interface MembershipDebtPaymentInput {
  order_id: string;
  amount_minor: number;
  /** Part of `amount_minor` paid from saldo a favor (<= amount_minor). */
  credit_minor?: number;
}

export interface MembershipDebtPaymentReceipt {
  id: string;
  debt_id: string;
  order_id: string;
  member_id: string;
  branch_id: string;
  register_id: string;
  shift_id: string;
  amount_minor: number;
  credit_minor?: number;
  remaining_balance_minor: number;
  received_by: string;
  received_at: string;
}

import type { AuthenticatedRequest } from './http';
export type { AuthenticatedRequest };

export class CheckoutApiHttpError extends OperationalApiHttpError {
  constructor(status: number, message: string, code?: string, requestId?: string, issues?: unknown) {
    super(status, message, code, requestId, issues);
    this.name = 'CheckoutApiHttpError';
  }
}

export { CheckoutApiHttpError as MembershipCheckoutApiError };

export class CheckoutApiNetworkError extends OperationalApiNetworkError {
  constructor(message = 'No hay conexión. Revisa tu internet e intenta de nuevo.') {
    super();
    this.message = message;
    this.name = 'CheckoutApiNetworkError';
  }
}

export { MemberNumberConflictError };

async function request<T>(path: string, init: RequestInit = {}, apiRequest?: AuthenticatedRequest): Promise<T> {
  let response: Response;
  try {
    if (apiRequest) {
      response = await apiRequest(path, {
        ...init,
        headers: {
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      });
    } else {
      const config = getReceptionConfig();
      const token = readOperationalToken();
      if (!token) throw new Error('La sesión operativa es obligatoria para consultar o registrar ventas.');

      response = await fetch(`${config.apiOrigin}${path}`, {
        ...init,
        headers: {
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${token}`,
          ...init.headers,
        },
      });
    }
  } catch (error) {
    if (error instanceof CheckoutApiHttpError || error instanceof CheckoutApiNetworkError) {
      throw error;
    }
    throw new CheckoutApiNetworkError();
  }

  if (!response.ok) {
    const { code, requestId, issues } = await parseErrorEnvelope(response);
    const messages: Record<number, string> = { 401: 'Tu sesión terminó. Inicia sesión nuevamente.', 403: 'No tienes permiso para realizar esta acción.', 409: 'Alguien cambió esta información. Actualiza la página e intenta de nuevo.', 429: 'Demasiados intentos. Espera un momento e intenta de nuevo.', 422: 'Revisa los datos e intenta de nuevo.' };
    const message = messages[response.status] ?? (response.status >= 500 ? 'No pudimos completar la operación. Intenta de nuevo en un momento.' : `La solicitud falló (${response.status}).`);
    throw new CheckoutApiHttpError(response.status, message, code, requestId, issues);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function getActiveMembershipPlans(apiRequest?: AuthenticatedRequest): Promise<ActiveMembershipPlan[]> {
  const response = await request<unknown>('/api/v1/catalog/plans?kind=membership&status=active', {}, apiRequest);
  if (!Array.isArray(response) || !response.every(isActiveMembershipPlan)) {
    throw new Error('La respuesta de planes no es válida.');
  }
  return response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPublishedVersion(value: unknown): value is PublishedMembershipPlanVersion {
  return isRecord(value) && isIdentifier(value.id)
    && typeof value.price_minor === 'number' && Number.isSafeInteger(value.price_minor) && value.price_minor >= 0;
}

function isActiveMembershipPlan(value: unknown): value is ActiveMembershipPlan {
  return isRecord(value) && isIdentifier(value.id)
    && (value.current_version === null || isPublishedVersion(value.current_version));
}

function isCheckoutRegister(value: unknown): value is CheckoutRegister {
  return isRecord(value) && isIdentifier(value.id) && typeof value.has_open_shift === 'boolean';
}

export function createMemberNumber(): string {
  return `M${crypto.randomUUID().replaceAll('-', '').slice(0, 31)}`;
}

export async function findMembersByPhone(phone: string): Promise<CreatedMember[]> {
  const digits = phone.replace(/\D/g, '');
  if (!digits) throw new Error('Ingresa un teléfono con números.');
  const matches: CreatedMember[] = [];
  let page = 1;
  let pages = 1;
  do {
    const result = await request<{ items: CreatedMember[]; pages: number }>(`/api/v1/members?page=${page}&limit=100`);
    if (!Array.isArray(result.items) || !Number.isSafeInteger(result.pages) || result.pages < 0 ||
        !result.items.every(member => isRecord(member) && isIdentifier(member.id) &&
          isIdentifier(member.member_number) && isIdentifier(member.full_name) && typeof member.phone === 'string')) {
      throw new Error('No se pudo verificar el teléfono.');
    }
    matches.push(...result.items.filter(member => typeof member.phone === 'string' && member.phone.replace(/\D/g, '') === digits));
    pages = result.pages;
    page += 1;
  } while (page <= pages);
  return matches;
}

export async function createMember(requestBody: CreateMemberRequest): Promise<CreatedMember> {
  try {
    return await request<CreatedMember>('/api/v1/members', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });
  } catch (error) {
    if (!(error instanceof CheckoutApiHttpError) || error.status !== 409) throw error;
    if (error.code === 'member_phone_exists') throw error;

    const query = new URLSearchParams({
      page: '1',
      limit: '100',
      search: requestBody.member_number,
      sort_by: 'member_number',
      sort_dir: 'asc',
    });
    let items: CreatedMember[];
    try {
      ({ items } = await request<MemberSearchResponse>(`/api/v1/members?${query}`));
      if (!Array.isArray(items)) throw new Error('Member search did not return an items list.');
    } catch {
      // Failed or incomplete reconciliation cannot establish whether this create succeeded.
      throw new CheckoutApiNetworkError('No se pudo verificar el resultado del registro. Intenta de nuevo con el mismo número y los mismos datos.');
    }
    const sameNumber = items.filter(member =>
      typeof member === 'object' && member !== null && member.member_number === requestBody.member_number,
    );
    const match = sameNumber.find(member => member.full_name === requestBody.full_name && member.phone === requestBody.phone);
    if (match) return match;
    if (sameNumber.length > 0) throw new MemberNumberConflictError(409, requestBody.member_number);
    throw new CheckoutApiNetworkError('La búsqueda no confirmó si el número de socio ya fue registrado. Intenta de nuevo con el mismo número y los mismos datos.');
  }
}

export async function getRegisters(apiRequest?: AuthenticatedRequest): Promise<CheckoutRegister[]> {
  const response = await request<unknown>('/api/v1/registers', {}, apiRequest);
  if (!Array.isArray(response) || !response.every(isCheckoutRegister)) {
    throw new Error('La respuesta de cajas no es válida.');
  }
  return response;
}

export async function getCurrentRegisterShift(registerId: string, apiRequest?: AuthenticatedRequest): Promise<CurrentRegisterShift> {
  const query = new URLSearchParams({ register_id: registerId });
  const response = await request<unknown>(`/api/v1/shifts/current?${query}`, {}, apiRequest);
  if (!isRecord(response) || !isIdentifier(response.id) || !isIdentifier(response.cash_register_id)) {
    throw new Error('La respuesta del turno no es válida.');
  }
  return { ...response, id: response.id, cash_register_id: response.cash_register_id };
}

export function submitMembershipCashSale(
  registerId: string,
  requestBody: MembershipSaleRequest,
  idempotencyKey: string,
  apiRequest?: AuthenticatedRequest,
): Promise<MembershipSaleResponse> {
  return submitSale(registerId, 'membership-sales', requestBody, idempotencyKey, apiRequest);
}

export function submitMembershipTransferSale(
  registerId: string,
  requestBody: MembershipTransferSaleRequest,
  idempotencyKey: string,
  apiRequest?: AuthenticatedRequest,
): Promise<MembershipSaleResponse> {
  return submitSale(registerId, 'membership-transfer-sales', requestBody, idempotencyKey, apiRequest);
}

function submitSale(
  registerId: string,
  endpoint: 'membership-sales' | 'membership-transfer-sales',
  requestBody: MembershipSaleRequest | MembershipTransferSaleRequest,
  idempotencyKey: string,
  apiRequest?: AuthenticatedRequest,
): Promise<MembershipSaleResponse> {
  return request<MembershipSaleResponse>(`/api/v1/registers/${encodeURIComponent(registerId)}/${endpoint}`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(requestBody),
  }, apiRequest);
}

function isRegisterMemberOpenDebt(value: unknown): value is RegisterMemberOpenDebt {
  return (
    isRecord(value) &&
    isIdentifier(value.debt_id) &&
    isIdentifier(value.order_id) &&
    isIdentifier(value.member_id) &&
    isIdentifier(value.branch_id) &&
    typeof value.currency === 'string' &&
    typeof value.description_snapshot === 'string' &&
    typeof value.initial_outstanding_minor === 'number' &&
    Number.isSafeInteger(value.initial_outstanding_minor) &&
    typeof value.paid_amount_minor === 'number' &&
    Number.isSafeInteger(value.paid_amount_minor) &&
    typeof value.remaining_balance_minor === 'number' &&
    Number.isSafeInteger(value.remaining_balance_minor) &&
    value.remaining_balance_minor > 0 &&
    typeof value.created_at === 'string'
  );
}

export async function listRegisterMemberOpenDebts(
  registerId: string,
  memberId: string,
  apiRequest?: AuthenticatedRequest,
): Promise<RegisterMemberOpenDebt[]> {
  const response = await request<unknown>(
    `/api/v1/registers/${encodeURIComponent(registerId)}/members/${encodeURIComponent(memberId)}/debts`,
    {},
    apiRequest,
  );
  if (!Array.isArray(response) || !response.every(isRegisterMemberOpenDebt)) {
    throw new Error('La respuesta de adeudos pendientes no es válida.');
  }
  return response;
}

export function submitMembershipDebtPayment(
  registerId: string,
  requestBody: MembershipDebtPaymentInput,
  idempotencyKey: string,
  apiRequest?: AuthenticatedRequest,
): Promise<MembershipDebtPaymentReceipt> {
  return request<MembershipDebtPaymentReceipt>(
    `/api/v1/registers/${encodeURIComponent(registerId)}/membership-debt-payments`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(requestBody),
    },
    apiRequest,
  );
}

