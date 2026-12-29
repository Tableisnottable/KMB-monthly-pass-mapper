import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeEtaSnapshot } from './etaSnapshotCache';
import {
  isSnapshotFresh,
  normalizeQuickDepartures,
  pinSnapshotKey,
  readPinnedEtaPreviews,
  readQuickDeparturesSnapshot,
  stalePinnedStopIds,
  type QuickDeparture,
} from './quickDepartures';

function storageWindow() {
  const values = new Map<string, string>();
  const dispatched: Event[] = [];
  const localStorage = {
    get length() { return values.size; },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => Array.from(values.keys())[index] ?? null,
  };
  vi.stubGlobal('window', {
    localStorage,
    location: { origin: 'https://planner.example' },
    setTimeout,
    clearTimeout,
    dispatchEvent: (event: Event) => {
      dispatched.push(event);
      return true;
    },
  });
  return { values, dispatched };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('normalizeQuickDepartures', () => {
  it('filters non-operating rows, sorts by minutes, deduplicates, and caps results', () => {
    const input: QuickDeparture[] = [
      { number: '104', destination: 'Kennedy Town', minutes: 12, status: 'LIVE', time: '2026-12-26T05:12:00Z' },
      { number: '968', destination: 'Causeway Bay', minutes: 3, status: 'LIVE', time: '2026-12-26T05:03:00Z' },
      { number: '968', destination: 'Causeway Bay', minutes: 3.2, status: 'TIMETABLE', time: '2026-12-26T05:03:12Z' },
      { number: 'X99', destination: 'Cancelled', minutes: null, status: 'UNVERIFIED', time: null },
      { number: 'A21', destination: 'Airport', minutes: 7, status: 'TIMETABLE', time: '2026-12-26T05:07:00Z' },
      { number: 'N1', destination: 'Night', minutes: -1, status: 'LIVE', time: '2026-12-26T04:59:00Z' },
      { number: '1', destination: 'A', minutes: 20, status: 'LIVE', time: 't1' },
      { number: '2', destination: 'B', minutes: 21, status: 'LIVE', time: 't2' },
      { number: '3', destination: 'C', minutes: 22, status: 'LIVE', time: 't3' },
      { number: '4', destination: 'D', minutes: 23, status: 'LIVE', time: 't4' },
    ];
    const result = normalizeQuickDepartures(input, 6);
    expect(result).toHaveLength(6);
    expect(result.map(row => row.number)).toEqual(['968', 'A21', '104', '1', '2', '3']);
  });
});

describe('pinned stop ETA previews and freshness', () => {
  it('evaluates snapshot freshness with clock-skew guard', () => {
    expect(isSnapshotFresh(10_000, 15_000, 20_000)).toBe(true);
    expect(isSnapshotFresh(10_000, 15_000, 25_000)).toBe(false);
    expect(isSnapshotFresh(100_000, 15_000, 30_000)).toBe(false);
  });

  it('skips fresh pinned stops and flags missing or stale ones', () => {
    storageWindow();
    let now = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    writeEtaSnapshot(pinSnapshotKey('stop-fresh', 'zh'), []);
    now += 20_000;
    writeEtaSnapshot(pinSnapshotKey('stop-newer', 'zh'), []);
    expect(stalePinnedStopIds(['stop-fresh', 'stop-newer', 'stop-missing'], 'zh', 15_000, now)).toEqual([
      'stop-fresh',
      'stop-missing',
    ]);
  });

  it('adjusts countdown minutes by elapsed time and drops buses that departed over a minute ago', () => {
    storageWindow();
    const base = 3_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => base);
    writeEtaSnapshot(pinSnapshotKey('stop-1', 'en'), [
      { number: '74X', operator: 'KMB', minutes: 1, status: 'LIVE', time: 't1' },
      { number: '277X', operator: 'KMB', minutes: 4, status: 'LIVE', time: 't2' },
      { number: '968', operator: 'KMB', minutes: 10, status: 'TIMETABLE', time: 't3' },
    ]);

    expect(readPinnedEtaPreviews('stop-1', 'en', base + 150_000)).toEqual([
      { number: '277X', operator: 'KMB', minutes: 2, live: true },
      { number: '968', operator: 'KMB', minutes: 8, live: false },
    ]);

    const snapshot = readQuickDeparturesSnapshot('stop-1', 'en', 15_000, base + 10_000);
    expect(snapshot?.fresh).toBe(true);
    expect(snapshot?.rows.map(row => ({ number: row.number, minutes: row.minutes }))).toEqual([
      { number: '74X', minutes: 1 },
      { number: '277X', minutes: 4 },
      { number: '968', minutes: 10 },
    ]);

    const stale = readQuickDeparturesSnapshot('stop-1', 'en', 15_000, base + 150_000);
    expect(stale?.fresh).toBe(false);
    expect(stale?.rows.map(row => ({ number: row.number, minutes: row.minutes }))).toEqual([
      { number: '277X', minutes: 2 },
      { number: '968', minutes: 8 },
    ]);
  });

  it('notifies listeners when fetchQuickStopDepartures stores a fresh snapshot', async () => {
    vi.resetModules();
    const { dispatched } = storageWindow();
    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(msg: { id: number }) {
        queueMicrotask(() => {
          this.onmessage?.({
            data: {
              id: msg.id,
              status: 200,
              headers: [['content-type', 'application/json']],
              body: JSON.stringify({
                data: [
                  { number: '74X', operator: 'KMB', destination: 'Kwun Tong', minutes: 4, status: 'LIVE', time: 't1' },
                ],
              }),
            },
          } as MessageEvent);
        });
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker);
    const mod = await import('./quickDepartures');
    const rows = await mod.fetchQuickStopDepartures('stop-notify', 'zh');
    expect(rows).toHaveLength(1);
    expect(dispatched.some(event => event.type === mod.ETA_SNAPSHOT_EVENT)).toBe(true);
  });
});
