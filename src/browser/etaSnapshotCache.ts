const PREFIX = 'transit-compass:eta:v1:';
const MAX_AGE_MS = 15 * 60_000;
const MAX_ENTRIES = 12;

export interface EtaSnapshot<T> {
  data: T;
  savedAt: number;
}

/** Small, device-local ETA snapshots let a returning user see the last board immediately. */
export function readEtaSnapshot<T>(key: string): EtaSnapshot<T> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const snapshot = JSON.parse(raw) as EtaSnapshot<T>;
    if (!snapshot || !Number.isFinite(snapshot.savedAt) || Date.now() - snapshot.savedAt > MAX_AGE_MS) {
      window.localStorage.removeItem(PREFIX + key);
      return null;
    }
    return snapshot;
  } catch {
    return null;
  }
}

export function writeEtaSnapshot<T>(key: string, data: T): number {
  const savedAt = Date.now();
  if (typeof window === 'undefined') return savedAt;
  try {
    const storageKey = PREFIX + key;
    window.localStorage.setItem(storageKey, JSON.stringify({ data, savedAt }));
    const keys = Array.from({ length: window.localStorage.length }, (_, index) => window.localStorage.key(index))
      .filter((item): item is string => typeof item === 'string' && item.startsWith(PREFIX));
    for (const oldKey of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) window.localStorage.removeItem(oldKey);
  } catch {
    // Storage may be disabled or full. Live ETA fetching must continue normally.
  }
  return savedAt;
}
