export const HK_TRANSIT_API = {
  kmb: 'https://data.etabus.gov.hk/v1/transport/kmb',
  citybus: 'https://rt.data.gov.hk/v2/transport/citybus',
} as const;

const REQUEST_TIMEOUT_MS = 5000;

// Module-level Citybus stop cache: the provider has no bulk stop endpoint,
// so keep resolved coordinates across requests for a short period.
const citybusStopCache = new Map<string, { data: { stop: string; name_tc: string; name_en: string; lat: string; long: string }; expiresAt: number }>();
const citybusStopInflight = new Map<string, Promise<{ stop: string; name_tc: string; name_en: string; lat: string; long: string }>>();
const citybusRouteStopCache = new Map<string, { data: CitybusRouteStopRecord[]; expiresAt: number }>();
const citybusEtaCache = new Map<string, { data: CitybusEtaRecord[]; expiresAt: number }>();
const citybusEtaInflight = new Map<string, Promise<CitybusEtaRecord[]>>();

export interface KmbRouteRecord {
  route: string;
  bound: string;
  service_type: string;
  orig_tc: string;
  dest_tc: string;
}

export interface CitybusRouteRecord {
  co: string;
  route: string;
  orig_tc: string;
  dest_tc: string;
}

export interface TransitStopRecord {
  stop: string;
  name_tc: string;
  name_en: string;
  lat: number;
  long: number;
}

export interface KmbEtaRecord {
  route: string;
  dir: string;
  seq: number;
  dest_tc: string;
  eta: string | null;
  rmk_tc: string;
}

export interface KmbStopEtaRecord {
  route: string;
  dir: string;
  seq: number;
  dest_tc: string;
  dest_en: string;
  eta: string | null;
  rmk_tc: string;
  rmk_en?: string;
  data_timestamp?: string;
  service_type?: number | string;
}

export interface CitybusRouteStopRecord {
  co: string;
  route: string;
  dir: string;
  seq: number;
  stop: string;
  data_timestamp: string;
}

export interface CitybusEtaRecord {
  co: string;
  route: string;
  dir: string;
  seq: number;
  dest_tc: string;
  dest_en?: string;
  eta: string | null;
  remarks_tc: string;
  rmk_tc?: string;
  rmk_en?: string;
  remarks_en?: string;
  data_timestamp?: string;
}

export interface CitybusStopEtaRecord extends CitybusEtaRecord {
  stop: string;
  dest_en: string;
  eta_seq: number;
  rmk_tc: string;
  data_timestamp: string;
}

const isBrowserRuntime = () =>
  typeof window !== 'undefined'
  || typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined';

async function fetchJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (!isBrowserRuntime()) {
      headers['User-Agent'] = 'KMB-Monthly-Pass-Mapper/1.0';
    }
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      throw new Error(`Transit provider returned HTTP ${response.status}.`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getKmbRoutes() {
  const payload = await fetchJson<{ data: KmbRouteRecord[] }>(
    `${HK_TRANSIT_API.kmb}/route/`,
  );
  return payload.data;
}

export async function getCitybusRoutes() {
  const payload = await fetchJson<{ data: CitybusRouteRecord[] }>(
    `${HK_TRANSIT_API.citybus}/route/ctb`,
  );
  return payload.data;
}

const KMB_STOPS_TTL_MS = 24 * 3600_000;
const KMB_STOPS_CACHE_NAME = 'transit-compass-static-v1';
const KMB_STOPS_CACHE_KEY = 'https://data.etabus.gov.hk/v1/transport/kmb/stop/?tc_cache=v1';
let kmbStops: { expires: number; data: TransitStopRecord[] } | undefined;
let kmbStopsLoading: Promise<TransitStopRecord[]> | undefined;

async function readPersistentKmbStops(): Promise<{ data: TransitStopRecord[]; cachedAt: number } | undefined> {
  if (!isBrowserRuntime() || typeof globalThis.caches?.open !== 'function') return undefined;
  try {
    const cache = await globalThis.caches.open(KMB_STOPS_CACHE_NAME);
    const hit = await cache.match(KMB_STOPS_CACHE_KEY);
    if (!hit) return undefined;
    const cachedAt = Number(hit.headers.get('x-tc-cached-at') ?? '0');
    const data = (await hit.json()) as TransitStopRecord[];
    return Array.isArray(data) && data.length > 0 ? { data, cachedAt } : undefined;
  } catch {
    return undefined;
  }
}

async function writePersistentKmbStops(data: TransitStopRecord[], cachedAt = Date.now()): Promise<void> {
  if (!isBrowserRuntime() || typeof globalThis.caches?.open !== 'function' || !data.length) return;
  try {
    const cache = await globalThis.caches.open(KMB_STOPS_CACHE_NAME);
    await cache.put(
      KMB_STOPS_CACHE_KEY,
      new Response(JSON.stringify(data), {
        headers: {
          'Content-Type': 'application/json',
          'x-tc-cached-at': String(cachedAt),
        },
      }),
    );
  } catch { /* Storage may be full or disabled. */ }
}

function refreshKmbStops(): Promise<TransitStopRecord[]> {
  if (!kmbStopsLoading) {
    kmbStopsLoading = fetchJson<{ data: TransitStopRecord[] }>(`${HK_TRANSIT_API.kmb}/stop/`)
      .then(payload => {
        kmbStops = { expires: Date.now() + KMB_STOPS_TTL_MS, data: payload.data };
        void writePersistentKmbStops(payload.data);
        return payload.data;
      })
      .finally(() => { kmbStopsLoading = undefined; });
  }
  return kmbStopsLoading;
}

async function readBundledKmbStops(): Promise<{ data: TransitStopRecord[]; cachedAt: number } | undefined> {
  if (!isBrowserRuntime()) return undefined;
  try {
    const response = await fetch('/__planner/kmb-stops.json', { cache: 'default', signal: AbortSignal.timeout(3000) });
    if (!response.ok) return undefined;
    const payload = (await response.json()) as { generatedAt?: string; stops?: [string, string, string, number, number][] };
    if (!Array.isArray(payload?.stops) || payload.stops.length < 1000) return undefined;
    const data: TransitStopRecord[] = payload.stops.map(([stop, name_tc, name_en, lat, long]) => ({
      stop, name_tc, name_en, lat, long,
    }));
    const generatedMs = Date.parse(payload.generatedAt ?? '');
    const cachedAt = Number.isFinite(generatedMs) ? generatedMs : Date.now();
    return { data, cachedAt };
  } catch {
    return undefined;
  }
}

export async function getKmbStops() {
  if (kmbStops && kmbStops.expires > Date.now()) return kmbStops.data;
  const persisted = await readPersistentKmbStops();
  if (persisted) {
    const fresh = Date.now() - persisted.cachedAt < KMB_STOPS_TTL_MS;
    kmbStops = { expires: fresh ? persisted.cachedAt + KMB_STOPS_TTL_MS : Date.now() + 60_000, data: persisted.data };
    if (!fresh) void refreshKmbStops().catch(() => {});
    return persisted.data;
  }
  const bundled = await readBundledKmbStops();
  if (bundled) {
    const fresh = Date.now() - bundled.cachedAt < KMB_STOPS_TTL_MS;
    kmbStops = { expires: fresh ? bundled.cachedAt + KMB_STOPS_TTL_MS : Date.now() + 60_000, data: bundled.data };
    void writePersistentKmbStops(bundled.data, bundled.cachedAt);
    if (!fresh) void refreshKmbStops().catch(() => {});
    return bundled.data;
  }
  return refreshKmbStops();
}

export async function getCitybusStops() {
  const payload = await fetchJson<{ data: TransitStopRecord[] }>(
    `${HK_TRANSIT_API.citybus}/stop/ctb`,
  );
  return payload.data;
}

export async function getKmbEta(stopId: string, route: string) {
  const payload = await fetchJson<{ data: KmbEtaRecord[] }>(
    `${HK_TRANSIT_API.kmb}/eta/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}`,
  );
  return payload.data;
}

export interface KmbRouteStopRecord {
  route: string;
  bound: string;
  service_type: string;
  seq: string;
  stop: string;
}

const kmbRouteStopCache = new Map<string, { data: KmbRouteStopRecord[]; expiresAt: number }>();
const kmbStopEtaCache = new Map<string, { data: KmbStopEtaRecord[]; expiresAt: number }>();
const kmbRouteStopInflight = new Map<string, Promise<KmbRouteStopRecord[]>>();
const kmbStopEtaInflight = new Map<string, Promise<KmbStopEtaRecord[]>>();
const kmbRouteEtaCache = new Map<string, { expires: number; data: KmbStopEtaRecord[] }>();
const kmbRouteEtaInflight = new Map<string, Promise<KmbStopEtaRecord[]>>();

/** The bulk route feed avoids one upstream request for every stop. */
export async function getKmbRouteEta(route: string, serviceType: string) {
  const key = route + ':' + serviceType;
  const cached = kmbRouteEtaCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.data;
  let pending = kmbRouteEtaInflight.get(key);
  if (!pending) {
    pending = fetchJson<{ data: KmbStopEtaRecord[] }>(`${HK_TRANSIT_API.kmb}/route-eta/${encodeURIComponent(route)}/${encodeURIComponent(serviceType)}`)
      .then(payload => {
        kmbRouteEtaCache.set(key, { expires: Date.now() + 20_000, data: payload.data });
        return payload.data;
      }).finally(() => kmbRouteEtaInflight.delete(key));
    kmbRouteEtaInflight.set(key, pending);
  }
  return pending;
}

export async function getKmbRouteStops(route: string, bound: 'inbound' | 'outbound', serviceType = '1') {
  const key = `${route}|${bound}|${serviceType}`;
  const cached = kmbRouteStopCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = kmbRouteStopInflight.get(key);
  if (inflight) {
    return inflight;
  }
  const promise = fetchJson<{ data: KmbRouteStopRecord[] }>(
    `${HK_TRANSIT_API.kmb}/route-stop/${encodeURIComponent(route)}/${bound}/${encodeURIComponent(serviceType)}`,
  ).then((payload) => {
    kmbRouteStopCache.set(key, { data: payload.data, expiresAt: Date.now() + 30 * 60 * 1000 });
    return payload.data;
  }).finally(() => {
    kmbRouteStopInflight.delete(key);
  });
  kmbRouteStopInflight.set(key, promise);
  return promise;
}

export async function getKmbStopEta(stopId: string) {
  const cached = kmbStopEtaCache.get(stopId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = kmbStopEtaInflight.get(stopId);
  if (inflight) {
    return inflight;
  }
  const promise = fetchJson<{ data: KmbStopEtaRecord[] }>(
    `${HK_TRANSIT_API.kmb}/stop-eta/${encodeURIComponent(stopId)}`,
  ).then((payload) => {
    kmbStopEtaCache.set(stopId, { data: payload.data, expiresAt: Date.now() + 20 * 1000 });
    return payload.data;
  }).finally(() => {
    kmbStopEtaInflight.delete(stopId);
  });
  kmbStopEtaInflight.set(stopId, promise);
  return promise;
}

export async function getCitybusEta(stopId: string, route: string) {
  const key = `${stopId}|${route}`;
  const cached = citybusEtaCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = citybusEtaInflight.get(key);
  if (inflight) {
    return inflight;
  }
  const promise = fetchJson<{ data: CitybusEtaRecord[] }>(
    `${HK_TRANSIT_API.citybus}/eta/CTB/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}`,
  ).then((payload) => {
    citybusEtaCache.set(key, { data: payload.data, expiresAt: Date.now() + 30 * 1000 });
    return payload.data;
  }).finally(() => {
    citybusEtaInflight.delete(key);
  });
  citybusEtaInflight.set(key, promise);
  return promise;
}

export async function getCitybusStopEta(stopId: string) {
  // Citybus has no stop-level ETA endpoint: resolve the stop to its
  // (route, dir) pairs via route-stop, then fan out to per-route ETA.
  // Bounded: max routes scanned, small concurrency, early exit once found.
  const routes = await getCitybusRoutes();
  const seen = new Set<string>();
  const pairs: { route: string; dir: string }[] = [];
  const routeNumbers = Array.from(new Set(routes.map((r) => r.route)));
  const CONCURRENCY = 6;
  const MAX_SCAN = 120;
  let scanned = 0;
  let foundStop = false;

  async function scanRoute(route: string) {
    if (foundStop || scanned >= MAX_SCAN) return;
    scanned += 1;
    for (const dir of ['inbound', 'outbound'] as const) {
      if (foundStop) return;
      const key = `${route}|${dir}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const stops = await getCitybusRouteStops(route, dir);
        if (stops.some((s) => s.stop === stopId)) {
          pairs.push({ route, dir: dir === 'inbound' ? 'I' : 'O' });
          foundStop = true;
        }
      } catch {
        // route has no such direction; skip
      }
    }
  }

  // First pass: scan up to MAX_SCAN routes with bounded concurrency.
  for (let i = 0; i < Math.min(routeNumbers.length, MAX_SCAN); i += CONCURRENCY) {
    const batch = routeNumbers.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map((route) => scanRoute(route)));
    if (foundStop) break;
  }

  const results: CitybusEtaRecord[] = [];
  for (const pair of pairs.slice(0, 12)) {
    try {
      const etas = await getCitybusEta(stopId, pair.route);
      results.push(...etas.filter((e) => e.dir === pair.dir));
    } catch {
      // ETA unavailable for this route; skip
    }
  }
  return results;
}

export async function getCitybusRouteStops(route: string, dir: 'inbound' | 'outbound') {
  const key = `${route}|${dir}`;
  const cached = citybusRouteStopCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const payload = await fetchJson<{ data: CitybusRouteStopRecord[] }>(
    `${HK_TRANSIT_API.citybus}/route-stop/CTB/${encodeURIComponent(route)}/${dir}`,
  );
  citybusRouteStopCache.set(key, { data: payload.data, expiresAt: Date.now() + 10 * 60 * 1000 });
  return payload.data;
}

export async function getCitybusStop(stopId: string) {
  const cached = citybusStopCache.get(stopId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  const inflight = citybusStopInflight.get(stopId);
  if (inflight) {
    return inflight;
  }
  const request = fetchJson<{
    data: { stop: string; name_tc: string; name_en: string; lat: string; long: string };
  }>(`${HK_TRANSIT_API.citybus}/stop/${encodeURIComponent(stopId)}`)
    .then((payload) => {
      citybusStopCache.set(stopId, { data: payload.data, expiresAt: Date.now() + 10 * 60 * 1000 });
      return payload.data;
    })
    .finally(() => {
      citybusStopInflight.delete(stopId);
    });
  citybusStopInflight.set(stopId, request);
  return request;
}
