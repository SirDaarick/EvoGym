import { requestJson, type ApiRequest } from './http';

export type ReportKind = 'error' | 'duda' | 'idea';
export type ReportStatus = 'new' | 'in_progress' | 'resolved';
export interface OwnReport { id: string; created_at: string; description: string; status: ReportStatus; reply: string | null }
export interface ProblemReport extends OwnReport {
  reporter: string; reporter_role: 'admin' | 'reception'; branch: string | null; kind: ReportKind; page: string; browser: string;
}
export interface RouteStat { method: string; route: string; requests: number; failed: number; average_ms: number; p95_ms: number; max_ms: number }
export interface ErrorItem {
  id: string; source: 'server' | 'browser'; kind: string; location: string; trace: string; occurrences: number;
  first_seen_at: string; last_seen_at: string; last_request_id: string | null; resolved_at: string | null;
}
export type EventLevel = 'info' | 'warning' | 'error';
export interface SystemEventItem {
  id: number; occurred_at: string; level: EventLevel; kind: string; method: string | null; route: string | null;
  status: number | null; duration_ms: number | null; request_id: string | null;
}
export interface ResourceNow {
  load_percent: number | null; memory_percent: number | null; disk_percent: number | null; process_memory_mb: number | null;
  database_mb: number | null; database_connections: number | null; database_ping_ms: number | null;
}
export interface SystemStatus {
  generated_at: string;
  uptime: { percent: number | null; minutes_down: number; started_at: string | null; last_seen_at: string | null;
    outages: { from: string; to: string; minutes: number }[] };
  traffic: { requests: number; failed: number; average_ms: number | null; p95_ms: number | null;
    hourly: { hour: string; requests: number; failed: number; average_ms: number }[]; slowest: RouteStat[]; busiest: RouteStat[] };
  resources: { now: ResourceNow | null };
  tables: { name: string; size_mb: number; rows: number }[];
  errors: ErrorItem[];
  ai: { day: string; model: string; calls: number; failures: number; prompt_tokens: number; completion_tokens: number }[];
  reports_open: number;
  services: { name: string; configured: boolean }[];
}
export interface DeveloperAccount {
  id: string; login: string; is_owner: boolean; is_developer: boolean; active: boolean; locked: boolean;
  last_login_at: string | null; recovery_email: string; can_recover: boolean;
}
export type RecoveryState = 'waiting' | 'used' | 'expired' | 'replaced' | 'failed';
export type RecoveryResult = 'sent' | 'logged' | 'recent' | 'failed';
export type EmailTestResult = 'sent' | 'auth' | 'connection' | 'rejected';
export interface DeveloperAccessData {
  accounts: DeveloperAccount[];
  recoveries: { id: string; login: string; created_at: string; state: RecoveryState }[];
  email_delivery: 'none' | 'operator_log' | 'smtp'; version: string | null; last_backup_at: string | null;
  totp_required?: boolean;
}

const BASE = '/api/v1/developer';

export const sendReport = (request: ApiRequest, body: { kind: ReportKind; page: string; description: string }) =>
  requestJson<{ id: string }>(request, '/api/v1/problems', { method: 'POST', body, messages: {
    422: 'Cuéntanos un poco más: escribe al menos 5 letras.',
    429: 'Ya enviaste muchos reportes en la última hora. Intenta más tarde.',
  } });
export const listOwnReports = (request: ApiRequest) =>
  requestJson<{ reports: OwnReport[] }>(request, '/api/v1/problems/mine').then(body => body.reports);

export const getSystemStatus = (request: ApiRequest, hours: number) =>
  requestJson<SystemStatus>(request, `${BASE}/status?hours=${hours}`);
export const getDeveloperAccess = (request: ApiRequest) => requestJson<DeveloperAccessData>(request, `${BASE}/access`);
export const setTotpRequired = (request: ApiRequest, required: boolean) =>
  requestJson<void>(request, `${BASE}/access`, { method: 'PATCH', body: { totp_required: required } });
export const sendAccountRecovery = (request: ApiRequest, id: string) =>
  requestJson<{ result: RecoveryResult }>(request, `${BASE}/access/${encodeURIComponent(id)}/recovery`, { method: 'POST' });
export const sendTestEmail = (request: ApiRequest) =>
  requestJson<{ result: EmailTestResult; recovery_email: string }>(request, `${BASE}/access/email-test`, { method: 'POST' });
export const listEvents = (request: ApiRequest, level: EventLevel | '', before?: number) => {
  const query = new URLSearchParams({ ...(level ? { level } : {}), ...(before ? { before: String(before) } : {}) });
  return requestJson<{ events: SystemEventItem[]; next_before: number | null }>(request, `${BASE}/events?${query}`);
};
export const setErrorResolved = (request: ApiRequest, id: string, resolved: boolean) =>
  requestJson<void>(request, `${BASE}/errors/${encodeURIComponent(id)}`, { method: 'PATCH', body: { resolved } });
export const listReports = (request: ApiRequest) =>
  requestJson<{ reports: ProblemReport[] }>(request, `${BASE}/reports`).then(body => body.reports);
export const updateReport = (request: ApiRequest, id: string, body: { status: ReportStatus; reply: string | null }) =>
  requestJson<void>(request, `${BASE}/reports/${encodeURIComponent(id)}`, { method: 'PATCH', body });
