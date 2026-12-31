import { NextRequest, NextResponse } from 'next/server';
import { queryNearbyStops } from '../../../data/nearbyStopsIndex';
import { normalizeTransitQuery } from '../../../data/networkPlaceSearch';
import { networkStops } from '../../../data/networkStops';

/** Stop lookup and viewport pin queries only need stop coordinates, without fares or routing indexes. */
export function stopsResponse(params: URLSearchParams) {
  const resource = params.get('resource');
  if (resource === 'nearby-stops') {
    const south = Number(params.get('south')), north = Number(params.get('north'));
    const west = Number(params.get('west')), east = Number(params.get('east'));
    if (![south, north, west, east].every(Number.isFinite) || north <= south || east <= west) {
      return NextResponse.json({ error: 'Valid viewport bounds required.' }, { status: 400 });
    }
    const zoom = Number(params.get('zoom') ?? '15');
    const locale = params.get('lang') === 'en' ? 'en' : 'zh';
    const cap = Math.min(120, Math.max(10, Number(params.get('limit')) || 60));
    const majorOnly = !Number.isFinite(zoom) || zoom < 15;
    return NextResponse.json({
      data: queryNearbyStops({ south, north, west, east, majorOnly, cap, locale }),
    }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }
  const query = (params.get('q') ?? '').trim().toLowerCase();
  if (query.length > 120) return NextResponse.json({ error: 'Query is too long.' }, { status: 400 });
  const mode = params.get('mode');
  const limit = Math.min(500, Math.max(1, Number(params.get('limit')) || 50));
  const needle = normalizeTransitQuery(query);
  const data = networkStops.map((s, index) => ({ s, index })).filter(({ s }) =>
    (!query || s[0].toLowerCase() === query || [s[1], s[2]].some(text => normalizeTransitQuery(text).includes(needle))) && (!mode || s[6] === mode));
  const isRail = (s: typeof networkStops[number]) => s[6] === 'SUBWAY' || s[6] === 'LIGHT_RAIL';
  data.sort((a, b) => Number(isRail(b.s)) - Number(isRail(a.s)) || a.s[2].length - b.s[2].length);
  return NextResponse.json({ data: data.slice(0, limit).map(({ s }) => ({ id: s[0], nameTc: s[1], nameEn: s[2],
    lat: s[3], lng: s[4], mode: s[6] })), total: data.length });
}

export function GET(request: NextRequest) { return stopsResponse(request.nextUrl.searchParams); }
