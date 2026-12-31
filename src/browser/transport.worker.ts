import { NextRequest } from './platform';

// Reuse the actual application handlers and scoring engine. Only the execution
// environment changes: expensive graph searches never run on the free Worker.
const handlers = {
  '/api/macau': () => import('../app/api/macau/route'),
  '/api/journey': () => import('../app/api/journey/route'),
  '/api/journey-geometry': () => import('../app/api/journey-geometry/route'),
  '/api/network': () => import('../app/api/network/route'),
  '/api/places': () => import('../app/api/places/route'),
  '/api/transit': () => import('../app/api/transit/route'),
  '/api/updates': () => import('../app/api/updates/route'),
  '/api/traffic': () => import('../app/api/traffic/route'),
  '/api/travel-options': () => import('../app/api/travel-options/route'),
  '/api/place-label': () => import('../app/api/place-label/route'),
};
const worker = self as unknown as {
  location: Location; fetch: typeof fetch;
  onmessage: (event: MessageEvent<{ id: number; url: string; cancel?: boolean }>) => void;
  postMessage: (value: unknown) => void;
};
// Official HK open-data hosts verified to serve Access-Control-Allow-Origin: *.
// Calling them directly from the browser avoids the Cloudflare Worker hop,
// shared-IP throttling and RATE_LIMITER pressure; fall back to /api/upstream on
// CORS/network errors or 403.
const directCorsHosts = new Set([
  'data.etabus.gov.hk',
  'rt.data.gov.hk',
  'data.etagmb.gov.hk',
]);
const directCorsPath: Record<string, RegExp> = {
  'data.etabus.gov.hk': /^\/v1\/transport\/kmb\/(?:route|stop|route-stop|route-eta|eta|stop-eta)(?:\/|$)/,
  'rt.data.gov.hk': /^\/(?:v2\/transport\/citybus\/(?:route|stop|route-stop|eta|stop-eta)(?:\/|$)|v1\/transport\/mtr\/(?:getSchedule\.php|lrt\/getSchedule)$)/,
  'data.etagmb.gov.hk': /^\/(?:route-stop|eta\/route-stop)\//,
};
function canDirectFetch(url: URL, init?: RequestInit): boolean {
  const method = (init?.method ?? 'GET').toUpperCase();
  return method === 'GET'
    && url.protocol === 'https:'
    && !url.username && !url.password && !url.port && !url.hash
    && directCorsHosts.has(url.hostname)
    && Boolean(directCorsPath[url.hostname]?.test(url.pathname));
}

const nativeFetch = worker.fetch.bind(self);
worker.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), worker.location.origin);
  if (url.origin === worker.location.origin) return nativeFetch(url, init);
  const proxy = () => nativeFetch(new URL('/api/upstream?url=' + encodeURIComponent(url.href), worker.location.origin), init);
  if (!canDirectFetch(url, init)) return proxy();
  try {
    const response = await nativeFetch(url, {
      method: 'GET',
      cache: init?.cache ?? 'no-store',
      signal: init?.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 403) return proxy();
    return response;
  } catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
      throw error;
    }
    return proxy();
  }
};
const active = new Set<number>(), cancelled = new Set<number>();
worker.onmessage = async ({ data }) => {
  if (data.cancel) { if (active.has(data.id)) cancelled.add(data.id); return; }
  active.add(data.id);
  try {
    const url = new URL(data.url, worker.location.origin), load = handlers[url.pathname as keyof typeof handlers];
    if (!load) throw new Error('Unsupported transport operation.');
    const resource = url.pathname === '/api/network' ? url.searchParams.get('resource') : null;
    const { GET } = await (resource === 'routes'
      ? import('../app/api/network/catalogue')
      : resource === 'nearby-stops' || resource === 'stops'
        ? import('../app/api/network/stops')
        : load());
    if (cancelled.has(data.id)) return;
    const response = await GET(new NextRequest(url) as unknown as import('next/server').NextRequest);
    const body = await response.text();
    if (!cancelled.has(data.id)) worker.postMessage({ id: data.id, status: response.status,
      headers: Array.from(response.headers.entries()), body });
  } catch (error) {
    if (!cancelled.has(data.id)) worker.postMessage({ id: data.id,
      error: error instanceof Error ? error.message : 'Transport calculation failed.' });
  } finally { active.delete(data.id); cancelled.delete(data.id); }
};
