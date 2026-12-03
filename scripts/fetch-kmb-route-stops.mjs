import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const API = 'https://data.etabus.gov.hk/v1/transport/kmb';
const REQUEST_TIMEOUT_MS = 15000;

export async function fetchJson(url, {
  fetchImpl = fetch,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Keep the timeout active while reading and validating the response body.
      const payload = await response.json();
      if (!Array.isArray(payload?.data)) throw new Error('Invalid KMB data array');
      return payload;
    } catch (error) {
      if (attempt >= 3) throw new Error(`KMB request failed after 4 attempts: ${url}`, { cause: error });
    } finally {
      clearTimeout(timeout);
    }
    await delay(500 * 2 ** attempt);
  }
}

const bounds = { O: 'outbound', I: 'inbound' };
const key = ({ route, bound, service_type }) => `${route}|${bound}|${service_type}`;

export async function main({
  fetchData = fetchJson,
  outputPath = new URL('../src/data/kmbRouteStops/manifest.json', import.meta.url),
  log = console.log,
} = {}) {
  const [{ data: catalog }, { data: routeStops }] = await Promise.all([
    fetchData(`${API}/route/`),
    fetchData(`${API}/route-stop/`),
  ]);
  if (!Array.isArray(catalog) || !catalog.length || !Array.isArray(routeStops) || !routeStops.length) {
    throw new Error('Empty KMB route or stop list; keeping the previous snapshot.');
  }
  const groups = new Map();
  for (const row of catalog) {
    if (typeof row?.route !== 'string' || !row.route.trim() || !bounds[row.bound] || !/^\d+$/.test(row.service_type)) {
      throw new Error('Invalid KMB route catalog; keeping the previous snapshot.');
    }
    groups.set(key(row), { route: row.route, bound: bounds[row.bound], serviceType: String(row.service_type), stops: [] });
  }
  for (const row of routeStops) {
    const group = groups.get(key(row)), seq = Number(row.seq);
    if (!group || !Number.isInteger(seq) || seq < 1 || typeof row.stop !== 'string' || !row.stop.trim()) {
      throw new Error('KMB lists disagree or contain invalid stops; keeping the previous snapshot.');
    }
    group.stops.push({ seq, stop: row.stop });
  }
  const routes = Array.from(groups.values()).sort((a, b) => a.route.localeCompare(b.route)
    || a.bound.localeCompare(b.bound) || Number(a.serviceType) - Number(b.serviceType));
  for (const group of routes) {
    group.stops.sort((a, b) => a.seq - b.seq);
    if (!group.stops.length || group.stops.some((row, index) => row.seq !== index + 1)) {
      throw new Error(`Incomplete stop sequence for ${group.route} ${group.bound} ${group.serviceType}; keeping the previous snapshot.`);
    }
  }
  writeSnapshot({ generatedAt: new Date().toISOString(), routes }, outputPath);
  log(`Wrote ${routes.length} KMB and Long Win route variants in four small source files`);
}

export function writeSnapshot(output, outputPath) {
  const target = outputPath instanceof URL ? outputPath : pathToFileURL(resolve(outputPath));
  const files = Array.from({ length: 4 }, (_, index) => {
    const routes = output.routes.filter((_row, position) => position % 4 === index);
    return { name: `routes-${index}.json`, text: JSON.stringify({ generatedAt: output.generatedAt, routes }) };
  });
  // Validate every part before touching any previous snapshot.
  if (files.some(file => Buffer.byteLength(file.text) >= 1_000_000)) {
    throw new Error('KMB snapshot part exceeds the small-source-file limit.');
  }
  mkdirSync(new URL('.', target), { recursive: true });
  for (const file of files) writeFileSync(new URL(file.name, target), file.text, 'utf8');
  writeFileSync(target, JSON.stringify({ generatedAt: output.generatedAt, count: output.routes.length,
    files: files.map(file => file.name) }), 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
