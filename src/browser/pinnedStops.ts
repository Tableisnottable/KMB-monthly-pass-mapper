export interface PinnedStop {
  id: string;
  name: string;
  mode: string;
  lat: number;
  lng: number;
  savedAt: number;
}

export const PINNED_STOPS_KEY = 'transit-compass-pinned-stops-v1';
export const MAX_PINNED_STOPS = 8;

function validPinnedStops(value: unknown): PinnedStop[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PinnedStop =>
    Boolean(item) && typeof item === 'object'
    && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 120
    && typeof item.name === 'string' && item.name.length > 0
    && typeof item.mode === 'string'
    && typeof item.lat === 'number' && Number.isFinite(item.lat) && item.lat >= 22.1 && item.lat <= 22.6
    && typeof item.lng === 'number' && Number.isFinite(item.lng) && item.lng >= 113.8 && item.lng <= 114.5
    && typeof item.savedAt === 'number' && Number.isFinite(item.savedAt),
  ).slice(0, MAX_PINNED_STOPS);
}

export function readPinnedStops(): PinnedStop[] {
  try {
    return validPinnedStops(JSON.parse(localStorage.getItem(PINNED_STOPS_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function togglePinnedStop(stop: Omit<PinnedStop, 'savedAt'>): { pinned: boolean; stops: PinnedStop[] } {
  const current = readPinnedStops();
  const exists = current.some(item => item.id === stop.id);
  const next = exists
    ? current.filter(item => item.id !== stop.id)
    : [{ ...stop, savedAt: Date.now() }, ...current].slice(0, MAX_PINNED_STOPS);
  try {
    localStorage.setItem(PINNED_STOPS_KEY, JSON.stringify(validPinnedStops(next)));
    window.dispatchEvent(new CustomEvent('transit-compass:pinned-stops-changed'));
  } catch { /* Storage may be disabled or full. */ }
  return { pinned: !exists, stops: next };
}
