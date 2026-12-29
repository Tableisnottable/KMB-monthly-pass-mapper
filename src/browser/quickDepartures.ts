import { transportFetch } from './transportClient';
import { readEtaSnapshot, writeEtaSnapshot } from './etaSnapshotCache';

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

export interface PinnedEtaPreview {
  number: string;
  operator?: string;
  minutes: number;
  live: boolean;
}

export const PIN_SNAPSHOT_FRESH_MS = 15_000;

export function pinSnapshotKey(stopId: string, locale: 'zh' | 'en'): string {
  return `pin:${stopId}:${locale}`;
}

export function stalePinnedStopIds(
  stopIds: string[],
  locale: 'zh' | 'en',
  maxAgeMs = PIN_SNAPSHOT_FRESH_MS,
  now = Date.now(),
): string[] {
  return stopIds.filter(stopId => {
    const hit = readEtaSnapshot<QuickDeparture[]>(pinSnapshotKey(stopId, locale));
    if (!hit) return true;
    const age = now - hit.savedAt;
    return age >= maxAgeMs || age < -60_000;
  });
}

export function readPinnedEtaPreviews(
  stopId: string,
  locale: 'zh' | 'en',
  now = Date.now(),
  limit = 2,
): PinnedEtaPreview[] {
  const hit = readEtaSnapshot<QuickDeparture[]>(pinSnapshotKey(stopId, locale));
  if (!hit?.data.length) return [];
  const elapsed = Math.max(0, now - hit.savedAt) / 60_000;
  return hit.data
    .filter(row => row.number && row.minutes !== null && Number.isFinite(row.minutes) && row.minutes - elapsed >= -1)
    .map(row => ({
      number: row.number!,
      operator: row.operator,
      minutes: Math.max(0, Math.ceil((row.minutes ?? 0) - elapsed)),
      live: row.status === 'LIVE',
    }))
    .slice(0, limit);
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
  writeEtaSnapshot(pinSnapshotKey(stopId, locale), uniqueRows);
  return uniqueRows;
}
