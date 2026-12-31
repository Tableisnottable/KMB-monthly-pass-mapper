import { describe, expect, it } from 'vitest';
import { buildNearbyStopsIndex, nearbyNetworkStops, queryNearbyStops } from './nearbyStopsIndex';
import { networkStops } from './networkStops';
import type { NetworkStop } from './transportNetwork';

function bruteForceNearbyStops(
  stops: readonly NetworkStop[],
  params: { south: number; north: number; west: number; east: number; majorOnly: boolean; cap: number; locale: 'zh' | 'en' },
) {
  const priority: Record<string, number> = { SUBWAY: 0, FERRY: 1, LIGHT_RAIL: 2, TRAM: 3, CABLE_CAR: 4, BUS: 5, MINIBUS: 6 };
  const centerLat = (params.south + params.north) / 2;
  const centerLng = (params.west + params.east) / 2;
  const cosLat = Math.cos((centerLat * Math.PI) / 180);
  const matches: { stop: NetworkStop; rank: number; dist: number; index: number }[] = [];
  stops.forEach((stop, index) => {
    const lat = stop[3];
    const lng = stop[4];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (lat < params.south || lat > params.north || lng < params.west || lng > params.east) return;
    const rank = priority[stop[6]] ?? 7;
    if (params.majorOnly && rank > 4) return;
    const dLat = lat - centerLat;
    const dLng = (lng - centerLng) * cosLat;
    matches.push({ stop, rank, dist: dLat * dLat + dLng * dLng, index });
  });
  matches.sort((a, b) => a.rank - b.rank || a.dist - b.dist || a.index - b.index);
  return matches.slice(0, params.cap).map(({ stop }) => ({
    id: stop[0],
    name: params.locale === 'en' ? stop[2] || stop[1] : stop[1] || stop[2],
    nameTc: stop[1],
    nameEn: stop[2],
    lat: stop[3],
    lng: stop[4],
    mode: stop[6],
  }));
}

describe('nearbyStopsIndex', () => {
  it('matches linear scan across HK viewports, cell boundaries, and out-of-bounds queries', () => {
    const boxes = [
      { south: 22.275, north: 22.325, west: 114.15, east: 114.19, majorOnly: true, cap: 45, locale: 'en' as const },
      { south: 22.30, north: 22.31, west: 114.165, east: 114.175, majorOnly: false, cap: 40, locale: 'zh' as const },
      { south: 22.319, north: 22.321, west: 114.168, east: 114.171, majorOnly: false, cap: 10, locale: 'zh' as const },
      { south: 22.20, north: 22.22, west: 114.00, east: 114.04, majorOnly: false, cap: 60, locale: 'en' as const },
      { south: -90, north: 90, west: -180, east: 180, majorOnly: true, cap: 120, locale: 'zh' as const },
      { south: 35.0, north: 36.0, west: 139.0, east: 140.0, majorOnly: false, cap: 60, locale: 'en' as const },
    ];
    for (const box of boxes) {
      expect(queryNearbyStops(box)).toEqual(bruteForceNearbyStops(networkStops, box));
    }
  });

  it('handles empty datasets, non-finite coordinates, and exact boundary stops safely', () => {
    const emptyIndex = buildNearbyStopsIndex([]);
    expect(queryNearbyStops({ south: 22.2, north: 22.4, west: 114.1, east: 114.3, majorOnly: false, cap: 60, locale: 'en' }, emptyIndex)).toEqual([]);

    const customStops: NetworkStop[] = [
      ['bad', '無效', 'Invalid', Number.NaN, 114.17, '', 'BUS'],
      ['edge', '邊界站', 'Boundary Stop', 22.30, 114.16, '', 'BUS'],
      ['rail', '中環', '', 22.2819, 114.1582, '', 'SUBWAY'],
    ];
    const index = buildNearbyStopsIndex(customStops);
    const results = queryNearbyStops({ south: 22.28, north: 22.30, west: 114.15, east: 114.16, majorOnly: false, cap: 20, locale: 'en' }, index);
    expect(results.map(r => r.id)).toEqual(['rail', 'edge']);
    expect(results[0].name).toBe('中環');
  });

  it('finds nearby walkable stops sorted by walk time without loading the routing graph', () => {
    const central = nearbyNetworkStops({ lat: 22.2819, lng: 114.1582 }, 0.6);
    expect(central.length).toBeGreaterThan(0);
    for (let i = 1; i < central.length; i++) {
      expect(central[i].walk).toBeGreaterThanOrEqual(central[i - 1].walk);
    }
    expect(nearbyNetworkStops({ lat: 0, lng: 0 }, 0.6)).toEqual([]);
  });
});
