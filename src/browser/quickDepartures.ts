import { transportFetch } from './transportClient';
import { writeEtaSnapshot } from './etaSnapshotCache';

export interface QuickDeparture {
  number?: string;
  operator?: string;
  destination?: string;
  destinationTc?: string;
  destinationEn?: string;
  minutes: number | null;
  status: string;
  time: string | null;
}

export function normalizeQuickDepartures(raw: QuickDeparture[] | undefined, limit = 6): QuickDeparture[] {
  const rows = (raw ?? [])
    .filter(row => row.minutes !== null && Number.isFinite(row.minutes) && row.minutes >= 0 && (row.status === 'LIVE' || row.status === 'TIMETABLE'))
    .sort((a, b) => (a.minutes ?? 999) - (b.minutes ?? 999));
  const seen = new Set<string>();
  const unique: QuickDeparture[] = [];
  for (const row of rows) {
    const key = `${row.number ?? ''}:${row.destination ?? ''}:${Math.round(row.minutes ?? 0)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
    if (unique.length >= limit) break;
  }
  return unique;
}

export async function fetchQuickStopDepartures(
  stopId: string,
  locale: 'zh' | 'en',
  signal?: AbortSignal,
): Promise<QuickDeparture[]> {
  const response = await transportFetch(
    '/api/network?' + new URLSearchParams({ resource: 'departures', stop: stopId, lang: locale }),
    { signal, cache: 'no-store' },
  );
  if (!response.ok) throw new Error('Departures unavailable');
  const payload = await response.json() as { data?: QuickDeparture[] };
  const uniqueRows = normalizeQuickDepartures(payload.data, 6);
  writeEtaSnapshot(`pin:${stopId}:${locale}`, uniqueRows);
  return uniqueRows;
}
