import type { ApiRequest } from '../../api/http';

const MAX_PER_VISIT = 10;

/** File positions only: the message may carry something the person typed, so it never leaves the browser. */
function frames(stack: string | undefined): string {
  return (stack ?? '').split('\n').filter(line => /^\s*at |@.*:\d+/.test(line)).slice(0, 12).join('\n').slice(0, 4000);
}

/** Sends each different screen error once, so the developer sees failures nobody reports. Returns the cleanup. */
export function watchBrowserErrors(request: ApiRequest): () => void {
  const seen = new Set<string>();
  const report = (reason: unknown) => {
    if (!(reason instanceof Error) || reason.name === 'AbortError') return;
    const trace = frames(reason.stack);
    const page = window.location.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').slice(0, 200);
    const key = `${reason.name}${page}${trace}`;
    if (seen.has(key) || seen.size >= MAX_PER_VISIT) return;
    seen.add(key);
    void request('/api/v1/problems/browser-errors', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: reason.name.slice(0, 160) || 'Error', page, trace }),
    }).catch(() => {});
  };
  const onError = (event: ErrorEvent) => report(event.error);
  const onRejection = (event: PromiseRejectionEvent) => {
    const reason = event.reason as Error | undefined;
    // A failed request already shows its own message and is counted on the server.
    const isRequest = ['HttpError', 'NetworkError'].includes(reason?.name ?? '') || /fetch|network/i.test(String(reason?.message));
    if (!isRequest) report(reason);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
