import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchJson } from './fetch-kmb-route-stops.mjs';

const KMB_STOPS_URL = 'https://data.etabus.gov.hk/v1/transport/kmb/stop/';

export function compactKmbStops(rows) {
  if (!Array.isArray(rows) || rows.length < 1000) {
    throw new Error('Incomplete KMB stop list; keeping the previous snapshot.');
  }
  const seen = new Set();
  const stops = [];
  for (const row of rows) {
    const lat = Number(row?.lat), lng = Number(row?.long);
    if (typeof row?.stop !== 'string' || !row.stop.trim() || seen.has(row.stop)
      || !Number.isFinite(lat) || !Number.isFinite(lng)
      || lat < 22.1 || lat > 22.6 || lng < 113.8 || lng > 114.5) continue;
    seen.add(row.stop);
    stops.push([row.stop, String(row.name_tc ?? ''), String(row.name_en ?? ''), lat, lng]);
  }
  if (stops.length < 1000) {
    throw new Error('Too few valid KMB stops; keeping the previous snapshot.');
  }
  stops.sort((a, b) => a[0].localeCompare(b[0]));
  return stops;
}

export async function main({
  fetchData = fetchJson,
  outputPath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/kmbStops.json'),
  log = console.log,
} = {}) {
  const payload = await fetchData(KMB_STOPS_URL);
  const stops = compactKmbStops(payload.data);
  const text = JSON.stringify({ generatedAt: new Date().toISOString(), stops });
  const bytes = Buffer.byteLength(text);
  if (bytes >= 1_000_000) {
    throw new Error(`kmbStops.json is ${bytes} bytes; exceeds the 1 MB source limit.`);
  }
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, text, 'utf8');
  log(`Wrote ${stops.length} compact KMB/Long Win stops (${bytes} bytes)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
