import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routeVehicleEstimates, matchVehicleSequences } from './routeVehicleEstimates';
import { networkPatterns, networkRoutes, networkStops } from './transportNetwork';
import { getKmbRouteEta, getKmbStops, type KmbStopEtaRecord } from './hkTransitApi';
import { getStaticKmbServices } from './kmbRouteStopsStatic';

vi.mock('./hkTransitApi', () => ({ getKmbRouteEta: vi.fn(), getKmbStops: vi.fn(), getCitybusEta: vi.fn() }));
vi.mock('./kmbRouteStopsStatic', () => ({ getStaticKmbServices: vi.fn() }));
vi.mock('./multimodalLive', () => ({ busDestinationMatches: (_index: number, name: string) => name === 'Correct terminus' }));

beforeEach(() => { vi.clearAllMocks(); });

describe('Route-map stop ETA evidence', () => {
  it('validates coordinates at every stop, direction and order', () => {
    const stops = [{ lat: 22.3, lng: 114.1 }, { lat: 22.31, lng: 114.1 }, { lat: 22.32, lng: 114.1 }];
    const provider = stops.map((stop, index) => ({ stop: String(index), name_tc: '', name_en: '', lat: stop.lat, long: stop.lng }));
    const sequence = { direction: 'I', serviceType: '2', stops: provider.map((stop, i) => ({ stop: stop.stop, seq: i + 1 })) };
    expect(matchVehicleSequences(stops, [sequence], provider)).toHaveLength(1);
    expect(matchVehicleSequences(stops, [{ ...sequence, stops: [...sequence.stops].reverse() }], provider)).toEqual([]);
    expect(matchVehicleSequences(stops, [sequence], provider.map((stop, i) => i === 1 ? { ...stop, lat: 23 } : stop))).toEqual([]);
  });

  it('uses the matched bulk service feed and rejects scheduled, stale, cancelled and wrong-destination rows', async () => {
    const index = networkPatterns.findIndex(pattern => networkRoutes[pattern.r][1] === 'KMB' && pattern.s.length > 3);
    const pattern = networkPatterns[index], route = networkRoutes[pattern.r];
    vi.mocked(getKmbStops).mockResolvedValue(pattern.s.map((stop, i) => ({ stop: 'provider-' + i, name_tc: '', name_en: '', lat: networkStops[stop][3], long: networkStops[stop][4] })));
    vi.mocked(getStaticKmbServices).mockImplementation((_route, bound) => bound === 'inbound' ? [{ serviceType: '2', stops: pattern.s.map((_, i) => ({ stop: 'provider-' + i, seq: i + 1 })) }] : []);
    const now = Date.now(), approach = Math.max(0.5, pattern.t[1] - pattern.t[0]) / 2;
    const downstream = approach + Math.max(0.5, pattern.t[2] - pattern.t[1]);
    const live = [approach, downstream].map((minutes, i): KmbStopEtaRecord => ({ route: route[2], dir: 'I', seq: i + 2,
      dest_tc: 'Correct terminus', dest_en: '', eta: new Date(now + minutes * 60_000).toISOString(),
      rmk_tc: '', data_timestamp: new Date(now).toISOString(), service_type: 2 }));
    vi.mocked(getKmbRouteEta).mockResolvedValue(live.flatMap(row => [row,
      { ...row, rmk_tc: '原定班次' }, { ...row, rmk_tc: '已取消' },
      { ...row, dest_tc: 'Short turn' }, { ...row, data_timestamp: new Date(now - 180_000).toISOString() },
      { ...row, service_type: 1 }, { ...row, dir: 'O' },
    ]));
    const result = await routeVehicleEstimates(index);
    expect(getKmbRouteEta).toHaveBeenCalledTimes(1);
    expect(getKmbRouteEta).toHaveBeenCalledWith(route[2], '2');
    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toMatchObject({ operator: 'KMB', nextStop: 1 });
    expect(result.meta).toMatchObject({ source: 'STOP_ETA_ESTIMATE', gpsAvailable: false });
    expect(result.meta.observedAt).toBe(new Date(now).toISOString());
  });
});
