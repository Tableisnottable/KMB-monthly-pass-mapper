import { afterEach, describe, expect, it, vi } from 'vitest';
import { readEtaSnapshot, writeEtaSnapshot } from './etaSnapshotCache';

function storageWindow() {
  const values = new Map<string, string>();
  const localStorage = {
    get length() { return values.size; },
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => Array.from(values.keys())[index] ?? null,
  };
  vi.stubGlobal('window', { localStorage });
  return values;
}

afterEach(() => vi.unstubAllGlobals());

describe('device ETA snapshots', () => {
  it('stores and reads a recent snapshot on this device', () => {
    storageWindow();
    const savedAt = writeEtaSnapshot('stop:123:zh', [{ route: '38' }]);
    expect(readEtaSnapshot('stop:123:zh')).toEqual({ data: [{ route: '38' }], savedAt });
  });

  it('removes snapshots older than fifteen minutes', () => {
    const values = storageWindow();
    values.set('transit-compass:eta:v1:stop:123:zh', JSON.stringify({ data: [], savedAt: Date.now() - 15 * 60_000 - 1 }));
    expect(readEtaSnapshot('stop:123:zh')).toBeNull();
    expect(values.size).toBe(0);
  });

  it('keeps only the twelve most recently stored entries', () => {
    const values = storageWindow();
    for (let index = 0; index < 13; index++) writeEtaSnapshot(`stop:${index}`, []);
    expect(values.size).toBe(12);
    expect(readEtaSnapshot('stop:0')).toBeNull();
    expect(readEtaSnapshot('stop:12')).not.toBeNull();
  });
});
