export interface AdminTotpStatus {
  enabled: boolean;
  /** Whether the setup on entry can be postponed; a server that predates the rule does not send it. */
  required?: boolean;
  enabled_at: string | null;
  backup_codes_remaining: number;
}

export interface AdminTotpSetup {
  secret: string;
  otpauth_uri: string;
  issuer: string;
  account_name: string;
}

export interface AdminTotpConfirmResult {
  enabled: boolean;
  enabled_at: string;
  backup_codes: string[];
  backup_codes_remaining: number;
}

type AdminRequest = (path: string, init?: RequestInit) => Promise<Response>;

export class AdminTotpApiError extends Error {
  constructor(readonly status?: number, message = 'No se pudo completar la operación del autenticador.') {
    super(message);
    this.name = 'AdminTotpApiError';
  }
}

async function parse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new AdminTotpApiError(response.status);
  }
  return (await response.json()) as T;
}

export async function getTotpStatus(request: AdminRequest): Promise<AdminTotpStatus> {
  const response = await request('/api/v1/admin/totp/status');
  return parse<AdminTotpStatus>(response);
}

export async function startTotpSetup(request: AdminRequest, password: string): Promise<AdminTotpSetup> {
  const response = await request('/api/v1/admin/totp/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return parse<AdminTotpSetup>(response);
}

export async function confirmTotpSetup(request: AdminRequest, code: string): Promise<AdminTotpConfirmResult> {
  const response = await request('/api/v1/admin/totp/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.trim() }),
  });
  return parse<AdminTotpConfirmResult>(response);
}

export async function disableTotp(request: AdminRequest, password: string, code: string): Promise<AdminTotpStatus> {
  const response = await request('/api/v1/admin/totp/disable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, code: code.trim() }),
  });
  return parse<AdminTotpStatus>(response);
}
