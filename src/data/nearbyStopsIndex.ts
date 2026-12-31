import { networkStops } from './networkStops';
import type { NetworkStop } from './transportNetwork';
import { haversineKm } from '../engine/journeyHelpers';

const CELLS_PER_DEGREE = 50; // 0.02° cells (~2.2 km in Hong Kong)
const MODE_PRIORITY: Record<string, number> = {
  SUBWAY: 0,
  FERRY: 1,
  LIGHT_RAIL: 2,
  TRAM: 3,
  CABLE_CAR: 4,
  BUS: 5,
  MINIBUS: 6,
};

interface IndexedStop {
  stop: NetworkStop;
  rank: number;
  index: number;
}

interface SpatialGrid {
  cells: Map<number, IndexedStop[]>;
  minLatCell: number;
  maxLatCell: number;
  minLngCell: number;
  maxLngCell: number;
}

export interface NearbyStopsIndex {
  all: SpatialGrid;
  major: SpatialGrid;
}

export interface NearbyStopResult {
  id: string;
  name: string;
  nameTc: string;
  nameEn: string;
  lat: number;
  lng: number;
  mode: string;
}

function cellCoord(value: number): number {
  return Math.floor(value * CELLS_PER_DEGREE);
}

function cellKey(latCell: number, lngCell: number): number {
  return (latCell + 10_000) * 32_768 + (lngCell + 10_000);
}

function createGrid(): SpatialGrid {
  return {
    cells: new Map(),
    minLatCell: Infinity,
    maxLatCell: -Infinity,
    minLngCell: Infinity,
    maxLngCell: -Infinity,
  };
}

function insertIntoGrid(grid: SpatialGrid, latCell: number, lngCell: number, entry: IndexedStop): void {
  if (latCell < grid.minLatCell) grid.minLatCell = latCell;
  if (latCell > grid.maxLatCell) grid.maxLatCell = latCell;
  if (lngCell < grid.minLngCell) grid.minLngCell = lngCell;
  if (lngCell > grid.maxLngCell) grid.maxLngCell = lngCell;
  const key = cellKey(latCell, lngCell);
  const bucket = grid.cells.get(key);
  if (bucket) bucket.push(entry);
  else grid.cells.set(key, [entry]);
}

/** Build dual-tier (all stops & major hubs) spatial grid index for fast viewport queries. */
export function buildNearbyStopsIndex(stops: readonly NetworkStop[]): NearbyStopsIndex {
  const all = createGrid();
  const major = createGrid();
  for (let index = 0; index < stops.length; index++) {
    const stop = stops[index];
    const lat = stop[3];
    const lng = stop[4];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const rank = MODE_PRIORITY[stop[6]] ?? 7;
    const entry: IndexedStop = { stop, rank, index };
    const latCell = cellCoord(lat);
    const lngCell = cellCoord(lng);
    insertIntoGrid(all, latCell, lngCell, entry);
    if (rank <= 4) insertIntoGrid(major, latCell, lngCell, entry);
  }
  return { all, major };
}

let defaultIndex: NearbyStopsIndex | null = null;
function getDefaultIndex(): NearbyStopsIndex {
  return (defaultIndex ??= buildNearbyStopsIndex(networkStops));
}

/** Query stops within viewport bounds, prioritised by transport mode then distance to center. */
export function queryNearbyStops(
  params: {
    south: number;
    north: number;
    west: number;
    east: number;
    majorOnly: boolean;
    cap: number;
    locale: 'zh' | 'en';
  },
  index: NearbyStopsIndex = getDefaultIndex(),
): NearbyStopResult[] {
  const { south, north, west, east, majorOnly, cap, locale } = params;
  const grid = majorOnly ? index.major : index.all;
  if (!grid.cells.size) return [];
  const startLat = Math.max(grid.minLatCell, cellCoord(south));
  const endLat = Math.min(grid.maxLatCell, cellCoord(north));
  const startLng = Math.max(grid.minLngCell, cellCoord(west));
  const endLng = Math.min(grid.maxLngCell, cellCoord(east));
  if (startLat > endLat || startLng > endLng) return [];

  const centerLat = (south + north) / 2;
  const centerLng = (west + east) / 2;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const matches: { entry: IndexedStop; dist: number }[] = [];

  for (let latCell = startLat; latCell <= endLat; latCell++) {
    for (let lngCell = startLng; lngCell <= endLng; lngCell++) {
      const bucket = grid.cells.get(cellKey(latCell, lngCell));
      if (!bucket) continue;
      for (const entry of bucket) {
        const lat = entry.stop[3];
        const lng = entry.stop[4];
        if (lat < south || lat > north || lng < west || lng > east) continue;
        const dLat = lat - centerLat;
        const dLng = (lng - centerLng) * cosLat;
        matches.push({ entry, dist: dLat * dLat + dLng * dLng });
      }
    }
  }

  matches.sort((a, b) => a.entry.rank - b.entry.rank || a.dist - b.dist || a.entry.index - b.entry.index);
  return matches.slice(0, cap).map(({ entry: { stop } }) => ({
    id: stop[0],
    name: locale === 'en' ? stop[2] || stop[1] : stop[1] || stop[2],
    nameTc: stop[1],
    nameEn: stop[2],
    lat: stop[3],
    lng: stop[4],
    mode: stop[6],
  }));
}

const WALK_SPEED_KM_PER_MIN = 5 / 60;
let walkGrid: Map<string, number[]> | null = null;

function getWalkGrid(): Map<string, number[]> {
  if (walkGrid) return walkGrid;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < networkStops.length; i++) {
    const s = networkStops[i];
    const key = `${Math.floor(s[3] * 250)}:${Math.floor(s[4] * 250)}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(i);
    else grid.set(key, [i]);
  }
  walkGrid = grid;
  return grid;
}

/** Find stops within radiusKm of a point with estimated walk minutes, sorted nearest first. */
export function nearbyNetworkStops(point: { lat: number; lng: number }, radiusKm = 0.9): { index: number; walk: number }[] {
  const grid = getWalkGrid();
  const latCell = Math.floor(point.lat * 250);
  const lngCell = Math.floor(point.lng * 250);
  const range = Math.ceil(radiusKm / 0.4) + 1;
  const found: { index: number; walk: number }[] = [];
  for (let x = -range; x <= range; x++) {
    for (let y = -range; y <= range; y++) {
      for (const index of grid.get(`${latCell + x}:${lngCell + y}`) ?? []) {
        const s = networkStops[index];
        const km = haversineKm(point.lat, point.lng, s[3], s[4]);
        if (km <= radiusKm) found.push({ index, walk: Math.max(1, Math.ceil((km * 1.2) / WALK_SPEED_KM_PER_MIN)) });
      }
    }
  }
  return found.sort((a, b) => a.walk - b.walk);
}
