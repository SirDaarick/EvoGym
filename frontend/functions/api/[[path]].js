// Cloudflare Pages Function: forwards /api/* to the VPS so the browser stays same-origin (no CORS).
// Requires Pages environment variables API_ORIGIN (e.g. https://api.example.com) and ORIGIN_SECRET.
export async function onRequest({ request, env }) {
  if (!env.API_ORIGIN || !env.ORIGIN_SECRET) {
    return new Response('API proxy is not configured', { status: 500 });
  }
  const url = new URL(request.url);
  const upstream = new Request(new URL(url.pathname + url.search, env.API_ORIGIN), request);
  upstream.headers.set('X-Origin-Auth', env.ORIGIN_SECRET);
  upstream.headers.set('X-Client-IP', request.headers.get('CF-Connecting-IP') ?? '');
  return fetch(upstream);
}
