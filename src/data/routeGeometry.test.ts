import { networkStops } from './transportNetwork';
import { matchesBusService } from './routeService';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodePolyline, evaluateStreetPath, followTrack, hasWalkableGeometry, sliceAlignment, transitGeometry, routeOnStreets } from './routeGeometry';
import { networkPatterns, networkRoutes, networkStopIndex, railFare } from './transportNetwork';
import { DEFAULT_PREFERENCES } from '../domain/routePreferences';
import manifest from './alignments/manifest.json';
afterEach(() => vi.unstubAllGlobals());
describe('Physical route geometry', () => {
  it('decodes geographic polylines without reversing latitude and longitude', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[38.5,-120.2],[40.7,-120.95],[43.252,-126.453]]);
  });
  it('retains road bends while clipping ordered boarding and alighting stops', () => {
    const line: [number, number][] = [[22.3,114.1],[22.301,114.1],[22.301,114.102],[22.303,114.102]];
    const path = sliceAlignment(line, [[22.3005,114.1],[22.302,114.102]], 0, 1)!;
    expect(path).toHaveLength(4); expect(path[1]).toEqual(line[1]); expect(path[2]).toEqual(line[2]);
  });
  it('does not bridge disconnected railway tracks with a straight segment', () => {
    const graph = { points: [[22.3,114.1],[22.301,114.1],[22.32,114.1],[22.321,114.1]] as [number, number][], adjacent: [[[1,.1]],[[0,.1]],[[3,.1]],[[2,.1]]] as [number, number][][] };
    expect(followTrack(graph, [22.3,114.1], [22.321,114.1], .1)).toBeNull();
  });
  it('rejects a walking path with a long straight segment across water', () => {
    expect(hasWalkableGeometry([[22.24, 114.12], [22.24, 114.126]])).toBe(false);
    expect(hasWalkableGeometry([[22.24, 114.12], [22.2405, 114.121], [22.241, 114.122]])).toBe(true);
  });
  it('chooses a continuous walking alternative over a direct water-crossing chord', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ code: 'Ok', waypoints: [{ distance: 0 }, { distance: 0 }], routes: [
      { distance: 620, duration: 400, geometry: { coordinates: [[114.12, 22.24], [114.126, 22.24]] } },
      { distance: 900, duration: 700, geometry: { coordinates: [[114.12, 22.24], [114.121, 22.241], [114.122, 22.242], [114.123, 22.242], [114.124, 22.242], [114.125, 22.241], [114.126, 22.24]] } },
    ] }));
    vi.stubGlobal('fetch', fetcher);
    const result = await routeOnStreets([[22.24, 114.12], [22.24, 114.126]], 'foot');
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('alternatives=3');
    expect(result).toMatchObject({ source: 'OSM_FOOT', distanceMetres: 900 });
  });
  it('rejects even a densely drawn ferry in a walking response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'Ok', routes: [{ distance: 120, duration: 80,
      geometry: { coordinates: [[114.18, 22.3], [114.1805, 22.3005], [114.181, 22.301]] },
      legs: [{ steps: [{ mode: 'walking', distance: 20 }, { mode: 'ferry', distance: 100 }] }],
    }] })));
    expect(await routeOnStreets([[22.3, 114.18], [22.301, 114.181]], 'foot')).toEqual({ paths: [], source: 'UNAVAILABLE' });
  });
  it('retains distinct valid pedestrian alternatives and rejects driving steps', async () => {
    const valid = (lng: number, duration: number) => ({ distance: 180, duration,
      geometry: { coordinates: [[114.2, 22.31], [lng, 22.3105], [114.201, 22.311]] },
      legs: [{ steps: [{ mode: 'walking', distance: 180 }] }] });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'Ok', routes: [
      { ...valid(114.2005, 30), legs: [{ steps: [{ mode: 'driving', distance: 180 }] }] },
      valid(114.2006, 150), valid(114.2007, 180), valid(114.2007, 180),
    ] })));
    const result = await routeOnStreets([[22.31, 114.2], [22.311, 114.201]], 'foot');
    expect(result.durationSeconds).toBe(150);
    expect(result.alternatives).toHaveLength(1);
    expect(result.alternatives![0].durationSeconds).toBe(180);
  });
  it('accepts a long straight footpath with complete walking instructions', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ code: 'Ok', routes: [{ distance: 700, duration: 560,
      geometry: { coordinates: [[114.23, 22.42], [114.235, 22.424]] },
      legs: [{ steps: [{ mode: 'walking', distance: 700 }, { mode: 'walking', distance: 0 }] }],
    }] }));
    vi.stubGlobal('fetch', fetcher);
    const result = await routeOnStreets([[22.42, 114.23], [22.424, 114.235]], 'foot');
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('steps=true');
    expect(result).toMatchObject({ source: 'OSM_FOOT', durationSeconds: 560, distanceMetres: 700 });
  });
  it('does not use partial walking instructions to approve an unexplained gap', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'Ok', routes: [{ distance: 700, duration: 560,
      geometry: { coordinates: [[114.24, 22.42], [114.245, 22.424]] },
      legs: [{ steps: [{ mode: 'walking', distance: 10 }] }],
    }] })));
    expect((await routeOnStreets([[22.42, 114.24], [22.424, 114.245]], 'foot')).source).toBe('UNAVAILABLE');
  });
  it('keeps verified long walking detours instead of imposing a distance-ratio cap', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'Ok', routes: [{ distance: 9000, duration: 7200,
      geometry: { coordinates: [[114.25, 22.42], [114.255, 22.424]] },
      legs: [{ steps: [{ mode: 'walking', distance: 9000 }] }],
    }] })));
    expect(await routeOnStreets([[22.42, 114.25], [22.424, 114.255]], 'foot'))
      .toMatchObject({ source: 'OSM_FOOT', distanceMetres: 9000, durationSeconds: 7200 });
  });
  it('enforces Must and Ban road rules and gives preferred road matches a ranking bonus', () => {
    const route = [[[22.3, 114.1], [22.3, 114.101]]] as [number, number][][];
    const otherRoute = [[[22.31, 114.11], [22.31, 114.111]]] as [number, number][][];
    const geometry = new Map([['cht', route], ['ehc', otherRoute]]);
    expect(evaluateStreetPath(route, { ...DEFAULT_PREFERENCES, roads: { cht: 'must' } }, geometry).allowed).toBe(true);
    expect(evaluateStreetPath(otherRoute, { ...DEFAULT_PREFERENCES, roads: { cht: 'must' } }, geometry).allowed).toBe(false);
    expect(evaluateStreetPath(route, { ...DEFAULT_PREFERENCES, roads: { cht: 'ban' } }, geometry).allowed).toBe(false);
    expect(evaluateStreetPath(route, { ...DEFAULT_PREFERENCES, roads: { cht: 'prefer' } }, geometry).preferenceCost).toBe(-120);
    expect(evaluateStreetPath(otherRoute, { ...DEFAULT_PREFERENCES, roads: { cht: 'prefer' } }, geometry).preferenceCost).toBe(0);
  });
  it.each([
    ['CTB', 'A23', '1', '1408', '929'],
    ['LWB', 'A31', '1', '9659', '10000034'],
    ['KMB', '44', '2', '10000161', '9464'],
  ])('uses detailed official road alignments for %s %s', async (operator, number, direction, from, to) => {
    const i = networkPatterns.findIndex(p => matchesBusService(p, networkRoutes, networkStops, operator, number, direction, from, to));
    expect(i).toBeGreaterThanOrEqual(0);
    const p = networkPatterns[i];
    const result = await transitGeometry(i, 0, p.s.length - 1);
    expect(result.source).toBe('TD_CSDI'); expect(result.paths[0].length).toBeGreaterThan(p.s.length * 3);
  });
  it('uses actual Airport Express tracks rather than joining stations with chords', async () => {
    const i = networkPatterns.findIndex(p => networkRoutes[p.r][2] === 'AEL');
    const result = await transitGeometry(i, 0, networkPatterns[i].s.length - 1);
    expect(result.source).toBe('OSM_TRACK'); expect(result.paths.flat().length).toBeGreaterThan(100);
  });
  it('returns no geometry when the street router fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await routeOnStreets([[22.337,114.15],[22.338,114.152]], true);
    expect(result).toEqual({ paths: [], source: 'UNAVAILABLE' });
  });
  it('retains real cycling duration and distance from the bike router', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ code: 'Ok', waypoints: [{ distance: 0 }, { distance: 0 }], routes: [{ distance: 180, duration: 61,
      geometry: { coordinates: [[114.17, 22.4], [114.171, 22.401]] } }] }));
    vi.stubGlobal('fetch', fetcher);
    const result = await routeOnStreets([[22.4, 114.17], [22.401, 114.171]], 'bike');
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/routed-bike/route/v1/cycling/');
    expect(result).toMatchObject({ source: 'OSM_BIKE', durationSeconds: 61, distanceMetres: 180 });
  });
  it('keeps every alignment chunk below the requested 1 MB limit', () => {
    for (const files of Object.values(manifest.files)) for (const file of files) {
      const path = resolve('src/data/alignments', file);
      expect(statSync(path).size).toBeLessThan(1_000_000); expect(Array.isArray(JSON.parse(readFileSync(path, 'utf8')))).toBe(true);
    }
  });
});
describe('Published normal adult fares', () => {
  it('includes Airport Express adult Octopus fares in both directions', () => {
    const hk = networkStopIndex('mtr:44')!, airport = networkStopIndex('mtr:47')!;
    expect(railFare(hk, airport)).toBe(120); expect(railFare(airport, hk)).toBe(120);
  });
  it('includes Light Rail adult Octopus fares', () => {
    expect(railFare(networkStopIndex('lrt:920')!, networkStopIndex('lrt:295')!)).toBeGreaterThan(0);
  });
});
