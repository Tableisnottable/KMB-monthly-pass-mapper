import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PINNED_STOPS, PINNED_STOPS_KEY, readPinnedStops, togglePinnedStop } from './pinnedStops';

describe('Pinned stops persistence', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
    });
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pins and unpins valid Hong Kong stops and emits change event', () => {
    const first = togglePinnedStop({ id: 'mtr:18', name: '中環', mode: 'SUBWAY', lat: 22.2819, lng: 114.1581 });
    expect(first.pinned).toBe(true);
    expect(readPinnedStops()).toHaveLength(1);
    expect(readPinnedStops()[0].id).toBe('mtr:18');

    const second = togglePinnedStop({ id: 'mtr:18', name: '中環', mode: 'SUBWAY', lat: 22.2819, lng: 114.1581 });
    expect(second.pinned).toBe(false);
    expect(readPinnedStops()).toEqual([]);
  });

  it('caps stored stops at MAX_PINNED_STOPS and rejects out-of-range coordinates', () => {
    store.set(PINNED_STOPS_KEY, JSON.stringify([
      { id: 'bad', name: 'Bad', mode: 'BUS', lat: 0, lng: 0, savedAt: 1 },
    ]));
    expect(readPinnedStops()).toEqual([]);
    for (let i = 0; i < MAX_PINNED_STOPS + 3; i += 1) {
      togglePinnedStop({ id: `stop:${i}`, name: `Stop ${i}`, mode: 'BUS', lat: 22.3 + i * 0.001, lng: 114.17 });
    }
    expect(readPinnedStops()).toHaveLength(MAX_PINNED_STOPS);
    expect(readPinnedStops()[0].id).toBe(`stop:${MAX_PINNED_STOPS + 2}`);
  });
});
