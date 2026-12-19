import { HttpError, NetworkError, parseErrorEnvelope } from './http';

const TOKEN_KEY = 'evogym:operational-session';

export interface ReceptionConfig {
  apiOrigin: string;
  branchId: string;
}

export interface OperationalMember {
  id: string;
  member_number: string;
  full_name: string;
  preferred_name: string | null;
  phone: string;
  status: string;
}

export interface OperationalMemberDetail extends OperationalMember {
  pending_balance_minor: number;
  has_pending_balance: boolean;
}

export class OperationalApiHttpError extends HttpError {
  constructor(status: number, message: string, code?: string, requestId?: string, issues?: unknown) {
    super(status, message, code, requestId, issues);
    this.name = 'OperationalApiHttpError';
  }
}

export class OperationalApiNetworkError extends NetworkError {
  constructor() {
    super('No hay conexión. Revisa tu internet e intenta de nuevo.');
    this.name = 'OperationalApiNetworkError';
  }
}

export function getReceptionConfig(env: Partial<ImportMetaEnv> = import.meta.env): ReceptionConfig {
  // Production serves the API same-origin through the Pages proxy, so the page origin is the default.
  const rawOrigin = env.VITE_API_BASE_URL?.trim() || (typeof window !== 'undefined' ? window.location.origin : '');
  // The branch normally comes from the signed-in employee; VITE_BRANCH_ID is only an optional fallback.
  const branchId = env.VITE_BRANCH_ID?.trim() ?? '';
  if (!rawOrigin || (branchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(branchId))) {
    throw new Error('Recepción no está configurada. Avisa al administrador.');
  }
  let url: URL;
  try { url = new URL(rawOrigin); } catch { throw new Error('La dirección del sistema no está bien configurada.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error('La dirección del sistema no está bien configurada.');
  }
  return { apiOrigin: url.origin, branchId };
}

export function readOperationalToken(): string | null {
  if (typeof window !== 'undefined') {
    return window.sessionStorage.getItem(TOKEN_KEY);
  }
  return null;
}

export const resolveOperationalToken = readOperationalToken;

export async function request<T>(config: ReceptionConfig, path: string, token?: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${config.apiOrigin}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new OperationalApiNetworkError();
  }
  if (!response.ok) {
    const { code, requestId, issues } = await parseErrorEnvelope(response);
    const messages: Record<number, string> = {
      401: token ? 'Tu sesión terminó. Inicia sesión nuevamente.' : 'Credenciales inválidas.',
      403: 'No tienes permiso para realizar esta acción.',
      409: 'Alguien cambió esta información. Actualiza la página e intenta de nuevo.',
      429: 'Demasiados intentos. Espera un momento e intenta de nuevo.',
      422: 'Revisa los datos e intenta de nuevo.',
    };
    throw new OperationalApiHttpError(
      response.status,
      messages[response.status] ?? (response.status >= 500 ? 'No pudimos completar la operación. Intenta de nuevo en un momento.' : `La solicitud falló (${response.status}).`),
      code,
      requestId,
      issues
    );
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

export async function searchReceptionMembers(query: string, token: string): Promise<OperationalMember[]> {
  const config = getReceptionConfig();
  const params = new URLSearchParams({ page: '1', limit: '30', search: query.trim() });
  const result = await request<{ items: OperationalMember[] }>(config, `/api/v1/members?${params}`, token);
  return result.items;
}

export async function getReceptionMember(id: string, token: string): Promise<OperationalMemberDetail> {
  const config = getReceptionConfig();
  return request<OperationalMemberDetail>(config, `/api/v1/members/${encodeURIComponent(id)}`, token);
}
