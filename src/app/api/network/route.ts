import { NextRequest, NextResponse } from 'next/server';
import { networkPatterns, networkRoutes, networkStops, networkStop, normalAdultFare, sameServiceRouteIndices, transportCoverage } from '../../../data/transportNetwork';
import { transitGeometry } from '../../../data/routeGeometry';
import { enrichJourneyArrivals, enrichTerminalArrivals, notificationTargets } from '../../../data/multimodalLive';
import type { Route } from '../../../engine/UpgradedScoringEngine';
import { getRateLimiter } from '../../../lib/cloudflare';
import { normalizeTransitQuery } from '../../../data/networkPlaceSearch';
import { operatorInfo, transportOperators } from '../../../data/transportOperators';
import { hongKongServiceDate, nextPublishedDeparture, publishedDeparturesAround, publishedTimetableSlots, routeTimetable, runMinutesNearPrediction, upcomingPublishedDepartures } from '../../../data/networkTimetable';
import { isResidentsService, timetableRoutes } from '../../../data/timetableCatalog';
import { residentsDirectoryMeta, residentsOperator, residentsRoute, residentsRoutes } from '../../../data/residentsServices';
import { departureTimingType, departureType } from '../../../domain/departureType';
import { catalogueResponse } from './catalogue';
import { routeVehicleEstimates } from '../../../data/routeVehicleEstimates';

import { isSpecialBusPattern } from '../../../data/routeService';
import { longWinE32AScheduleSource } from '../../../data/longWinSpecialServices';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const limiter = await getRateLimiter();
  if (limiter && !(await limiter.limit({ key: 'network:' + (request.headers.get('cf-connecting-ip') ?? 'unknown') })).success) {
    return NextResponse.json({ error: 'Too many transport lookups.' }, { status: 429 });
  }
  const p = request.nextUrl.searchParams, resource = p.get('resource') ?? 'coverage';
  if (resource === 'coverage') return NextResponse.json(transportCoverage);
  if (resource === 'route-vehicles') {
    const index = networkPatterns.findIndex(pattern => pattern.id === p.get('pattern'));
    if (index < 0) return NextResponse.json({ error: 'Unknown direction.' }, { status: 404 });
    return NextResponse.json(await routeVehicleEstimates(index), { headers: { 'Cache-Control': 'no-store' } });
  }
  if (resource === 'route-map') {
    const routeIndex = networkRoutes.findIndex(route => route[0] === p.get('route'));
    if (routeIndex < 0) return NextResponse.json({ error: 'Unknown route.' }, { status: 404 });
    const route = networkRoutes[routeIndex], locale = p.get('lang') === 'en' ? 'en' : 'zh';
    const group = p.get('group') === '1' ? sameServiceRouteIndices(routeIndex) : [routeIndex];
    return NextResponse.json({ route: { id: route[0], operator: route[1], number: route[2], mode: route[5] },
      patterns: group.flatMap(routeIndex => networkPatterns.flatMap((pattern, index) => {
        if (pattern.r !== routeIndex) return [];
        const id = networkRoutes[routeIndex][0];
        return [{ id: pattern.id, routeId: id, index, direction: pattern.d, special: isSpecialBusPattern(route[1], id, pattern),
          stops: pattern.s.map((stop, position) => ({ ...networkStop(stop, locale),
            boarding: pattern.p[position] === 0 && position < pattern.s.length - 1,
            ...normalAdultFare(routeIndex, stop, pattern.s.at(-1)!) })) }];
      })) }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }
  if (resource === 'trip-progress') {
    const index = networkPatterns.findIndex(pattern => pattern.id === p.get('pattern'));
    const pattern = networkPatterns[index], board = Number(p.get('board')), time = p.get('time');
    const timestamp = time ? Date.parse(time) : NaN;
    if (!pattern || networkRoutes[pattern.r][5] !== 'BUS' || !Number.isInteger(board) || board < 0
      || board >= pattern.s.length - 1 || !Number.isFinite(timestamp)) {
      return NextResponse.json({ error: 'Choose a valid bus departure.' }, { status: 400 });
    }
    const prediction = new Date(timestamp);
    return NextResponse.json({ data: pattern.s.slice(board).map((stop, offset) => ({
      position: board + offset, stopId: networkStops[stop][0],
      time: new Date(timestamp + runMinutesNearPrediction(pattern, board, board + offset, prediction) * 60_000).toISOString(),
      source: offset === 0 ? 'SELECTED_DEPARTURE' : 'TIMETABLE_ESTIMATE',
    })) }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (resource === 'route-shape') {
    const index = networkPatterns.findIndex(pattern => pattern.id === p.get('pattern'));
    if (index < 0) return NextResponse.json({ error: 'Unknown direction.' }, { status: 404 });
    return NextResponse.json(await transitGeometry(index, 0, networkPatterns[index].s.length - 1), { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }
  if (resource === 'operators') {
    const residentPatterns = networkPatterns.filter(pattern => isResidentsService({ number: networkRoutes[pattern.r][2] }));
    return NextResponse.json({ data: [...transportOperators.map(operator => ({ ...operator,
    routeCount: networkRoutes.filter(route => route[1] === operator.id).length,
    timetablePatterns: networkPatterns.filter(pattern => networkRoutes[pattern.r][1] === operator.id && pattern.w.length > 0).length,
    scheduleRecords: networkPatterns.filter(pattern => networkRoutes[pattern.r][1] === operator.id).reduce((sum, pattern) => sum + pattern.w.length, 0),
    liveArrivals: ['KMB', 'LWB', 'CTB', 'KMB+CTB', 'LWB+CTB', 'MTR', 'LRT', 'GMB'].includes(operator.id),
    })), { ...residentsOperator, routeCount: timetableRoutes.filter(isResidentsService).length,
      timetablePatterns: residentPatterns.filter(pattern => pattern.w.length > 0).length,
      scheduleRecords: residentPatterns.reduce((sum, pattern) => sum + pattern.w.length, 0) }] }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }
  if (resource === 'residents') {
    const resident = residentsRoute(p.get('route') ?? '');
    return resident ? NextResponse.json({ resident, meta: residentsDirectoryMeta }, { headers: { 'Cache-Control': 'public, max-age=3600' } })
      : NextResponse.json({ error: 'Unknown residents’ service.' }, { status: 404 });
  }
  if (resource === 'pattern-stops') {
    const pattern = networkPatterns.find(pattern => pattern.id === p.get('pattern'));
    const board = Number(p.get('board')), alight = Number(p.get('alight'));
    if (!pattern || p.get('board') === null || p.get('alight') === null || !Number.isInteger(board) || !Number.isInteger(alight)
      || board < 0 || alight >= pattern.s.length || board >= alight) return NextResponse.json({ error: 'Choose a valid stop interval.' }, { status: 400 });
    const locale = p.get('lang') === 'en' ? 'en' : 'zh';
    return NextResponse.json({ data: pattern.s.slice(board, alight + 1).map(stop => networkStop(stop, locale)), stopCount: alight - board });
  }
  if (resource === 'notification-target') {
    const index = networkPatterns.findIndex(pattern => pattern.id === p.get('pattern')), pattern = networkPatterns[index];
    const board = Number(p.get('board')), alight = Number(p.get('alight'));
    if (!pattern || p.get('board') === null || p.get('alight') === null || !Number.isInteger(board) || !Number.isInteger(alight) || board < 0 || alight >= pattern.s.length || board >= alight || pattern.p[board] !== 0) return NextResponse.json({ error: 'Invalid boarding interval' }, { status: 400 });
    const route = networkRoutes[pattern.r];
    try { return NextResponse.json({ data: await notificationTargets({ operator: route[1].split('+')[0], networkOperator: route[1], routeNumber: route[2], mode: route[5], networkPattern: index, boardingIndex: board, alightingIndex: alight, originStop: networkStop(pattern.s[board]), destinationStop: networkStop(pattern.s[alight]) }) }); }
    catch { return NextResponse.json({ error: 'Notification stop lookup unavailable' }, { status: 502 }); }
  }
  if (resource === 'timetable') {
    try {
      const position = p.get('position');
      const data = routeTimetable(p.get('route') ?? '', p.get('date') ?? hongKongServiceDate(), p.get('pattern') ?? undefined,
        p.get('stop') ?? undefined, position === null ? undefined : position.trim() ? Number(position) : NaN, p.get('group') === '1');
      const variant = data.variants.find(item => item.id === data.selectedPattern);
      const operatorSchedule = data.route[1] === 'LWB' && data.route[2] === 'E32A'
        ? longWinE32AScheduleSource(variant?.origin[0] === '10347') : undefined;
      return NextResponse.json({ ...data, slots: publishedTimetableSlots(data.entries), company: operatorInfo(data.route[1]), residentDocument: residentsRoutes.find(route => route.number === data.route[2]), meta: { timezone: 'Asia/Hong_Kong',
        importedOn: transportCoverage.importedOn,
        source: transportCoverage.sources['td-gtfs-en.zip'], operatorSchedule,
        frequencyEndExclusive: true, allPublishedWindows: true } }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid timetable lookup.' }, { status: 400 }); }
  }
  const query = (p.get('q') ?? '').trim().toLowerCase();
  const operator = p.get('operator'), mode = p.get('mode');
  const limit = Math.min(500, Math.max(1, Number(p.get('limit')) || 50));
  if (query.length > 120) return NextResponse.json({ error: 'Query is too long.' }, { status: 400 });
  if (resource === 'routes') return catalogueResponse(p);
  if (resource === 'nearby-stops') {
    const south = Number(p.get('south')), north = Number(p.get('north'));
    const west = Number(p.get('west')), east = Number(p.get('east'));
    if (![south, north, west, east].every(Number.isFinite) || north <= south || east <= west) {
      return NextResponse.json({ error: 'Valid viewport bounds required.' }, { status: 400 });
    }
    const zoom = Number(p.get('zoom') ?? '15');
    const locale = p.get('lang') === 'en' ? 'en' : 'zh';
    const cap = Math.min(120, Math.max(10, Number(p.get('limit')) || 60));
    const majorOnly = !Number.isFinite(zoom) || zoom < 15;
    const priority: Record<string, number> = { SUBWAY: 0, FERRY: 1, LIGHT_RAIL: 2, TRAM: 3, CABLE_CAR: 4, BUS: 5, MINIBUS: 6 };
    const centerLat = (south + north) / 2, centerLng = (west + east) / 2;
    const cosLat = Math.cos(centerLat * Math.PI / 180);
    const matches: { stop: typeof networkStops[number]; rank: number; dist: number }[] = [];
    for (const stop of networkStops) {
      const lat = stop[3], lng = stop[4];
      if (lat < south || lat > north || lng < west || lng > east) continue;
      const rank = priority[stop[6]] ?? 7;
      if (majorOnly && rank > 4) continue;
      const dLat = lat - centerLat, dLng = (lng - centerLng) * cosLat;
      matches.push({ stop, rank, dist: dLat * dLat + dLng * dLng });
    }
    matches.sort((a, b) => a.rank - b.rank || a.dist - b.dist);
    return NextResponse.json({
      data: matches.slice(0, cap).map(({ stop }) => ({
        id: stop[0],
        name: locale === 'en' ? stop[2] || stop[1] : stop[1] || stop[2],
        nameTc: stop[1],
        nameEn: stop[2],
        lat: stop[3],
        lng: stop[4],
        mode: stop[6],
      })),
    }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
  }
  if (resource === 'stops') {
    const needle = normalizeTransitQuery(query);
    const data = networkStops.map((s, index) => ({ s, index })).filter(({ s }) =>
      (!query || s[0].toLowerCase() === query || [s[1], s[2]].some(text => normalizeTransitQuery(text).includes(needle))) && (!mode || s[6] === mode));
    const isRail = (s: typeof networkStops[number]) => s[6] === 'SUBWAY' || s[6] === 'LIGHT_RAIL';
    data.sort((a, b) => Number(isRail(b.s)) - Number(isRail(a.s)) || a.s[2].length - b.s[2].length);
    return NextResponse.json({ data: data.slice(0, limit).map(({ s }) => ({ id: s[0], nameTc: s[1], nameEn: s[2],
      lat: s[3], lng: s[4], mode: s[6] })), total: data.length });
  }
  if (resource !== 'departures') return NextResponse.json({ error: 'resource must be coverage, operators, routes, stops, timetable, residents or departures.' }, { status: 400 });
  const stop = p.get('stop'), stopIndex = networkStops.findIndex(s => s[0] === stop);
  if (stopIndex < 0) return NextResponse.json({ error: 'Unknown transport stop.' }, { status: 400 });
  const includeHistory = p.get('history') === 'true';
  const routeStop = p.get('scope') === 'route-stop';
  if (routeStop) {
    const pattern = networkPatterns.find(item => item.id === p.get('pattern'));
    const board = p.get('board');
    if (!pattern || !board?.trim() || !Number.isInteger(Number(board)) || pattern.s[Number(board)] !== stopIndex
      || networkRoutes[pattern.r][0] !== p.get('route')) {
      return NextResponse.json({ error: 'Choose a stop on this route direction.' }, { status: 400 });
    }
  }
  if (includeHistory && !p.get('route')) return NextResponse.json({ error: 'A route is required to look up past timetable shifts.' }, { status: 400 });
  const now = new Date(), locale = p.get('lang') === 'en' ? 'en' : 'zh';
  const terminalLookup = !routeStop && includeHistory && p.get('terminal') === 'true';
  const candidates: Route[] = [];
  const canBoard = (pattern: typeof networkPatterns[number], position: number) => position < pattern.s.length - 1 && pattern.p[position] === 0;
  networkPatterns.forEach((pattern, index) => {
    const r = networkRoutes[pattern.r], rail = r[5] === 'SUBWAY' || r[5] === 'LIGHT_RAIL';
    if ((!terminalLookup && p.get('pattern') && pattern.id !== p.get('pattern')) || (p.get('route') && r[0] !== p.get('route'))) return;
    if (terminalLookup && pattern.s[0] !== stopIndex) return;
    pattern.s.forEach((s, position) => {
      if (s !== stopIndex || (terminalLookup && position !== 0) || (!routeStop && !canBoard(pattern, position))) return;
      if (p.get('board') !== null && position !== Number(p.get('board'))) return;
      const next = rail || routeStop || includeHistory ? undefined : nextPublishedDeparture(index, position, now);
      const dest = pattern.s.length - 1;
      candidates.push({ id: pattern.id, originWalkMinutes: 0, legs: [{
        id: pattern.id, operator: r[1] === 'KMB+CTB' ? 'KMB' : r[1] === 'LWB+CTB' ? 'LWB' : r[1], networkOperator: r[1], mode: r[5], routeNumber: r[2],
        originStop: networkStop(s, locale), destinationStop: networkStop(pattern.s[dest], locale),
        networkPattern: index, boardingIndex: position, alightingIndex: dest,
        scheduledDepartureMinutes: next ? Math.ceil(next.minutes) : undefined, serviceStatus: rail ? 'UNVERIFIED' : 'TIMETABLE',
        publishedHeadwayMinutes: next?.publishedHeadwayMinutes,
        departureTime: next?.time,
        serviceEnded: !rail && !next,
      }] });
    });
  });
  const unique = candidates.sort((a, b) => (a.legs![0].scheduledDepartureMinutes ?? Infinity) - (b.legs![0].scheduledDepartureMinutes ?? Infinity)).filter((r, i, all) => all.findIndex(other => {
    const left = other.legs![0], right = r.legs![0];
    return includeHistory ? left.networkPattern === right.networkPattern && left.boardingIndex === right.boardingIndex
      : networkPatterns[left.networkPattern!].r === networkPatterns[right.networkPattern!].r && left.destinationStop!.id === right.destinationStop!.id;
  }) === i);
  const liveCandidates = routeStop ? unique.filter(r => {
    const leg = r.legs![0];
    const pattern = networkPatterns[leg.networkPattern!];
    return canBoard(pattern, leg.boardingIndex!) || leg.boardingIndex === pattern.s.length - 1;
  }) : unique;
  if (!includeHistory && liveCandidates.length) {
    const terminal = liveCandidates.filter(r => {
      const leg = r.legs![0], pattern = networkPatterns[leg.networkPattern!];
      return routeStop && leg.boardingIndex === pattern.s.length - 1;
    });
    const ordinary = liveCandidates.filter(r => !terminal.includes(r));
    if (ordinary.length) await enrichJourneyArrivals(ordinary, now, routeStop ? 'route-stop' : 'journey');
    if (terminal.length) await enrichTerminalArrivals(terminal, now);
  }
  return NextResponse.json({ data: unique.flatMap(r => {
    const leg = r.legs![0];
    const pattern = networkPatterns[leg.networkPattern!], route = networkRoutes[pattern.r];
    const base = { operator: leg.networkOperator ?? leg.operator, networkOperator: leg.networkOperator ?? leg.operator,
      company: operatorInfo(leg.networkOperator ?? leg.operator),
      routeId: route[0], patternId: pattern.id, stopId: stop, number: leg.routeNumber, mode: leg.mode,
      destination: leg.destinationStop!.name, minutes: leg.realtimeEta?.etaMinutes ?? leg.scheduledDepartureMinutes ?? null,
      publishedHeadwayMinutes: leg.publishedHeadwayMinutes,
      status: leg.serviceEnded ? 'NO_UPCOMING' : leg.serviceStatus };
    const observed = leg.liveDepartures ?? [];
    const terminalStop = networkStops[pattern.s.at(-1)!];
    // Append only beyond the provider's preview. A timetable row must not
    // reintroduce a departure that may already have moved or been cancelled.
    const previewEnd = Math.max(now.getTime() - 1, ...observed.flatMap(row => [Date.parse(row.time),
      ...(departureType(row) === 'CHANGED' && row.timetableTime ? [Date.parse(row.timetableTime)] : [])]).filter(Number.isFinite));
    const cancelled = new Set((leg.departureNotices ?? []).flatMap(row => row.time ? [Date.parse(row.time)] : []));
    const observedTimes = new Set(observed.map(row => Date.parse(row.time)).filter(Number.isFinite));
    const historical = includeHistory && (routeStop || leg.mode !== 'SUBWAY' && leg.mode !== 'LIGHT_RAIL')
      ? publishedDeparturesAround(leg.networkPattern!, leg.boardingIndex ?? 0, now, 24 * 60, 0, routeStop)
        .filter(row => row.pastSchedule && row.comparisonBasis === 'FIXED'
          && !observedTimes.has(Date.parse(row.time)) && !cancelled.has(Date.parse(row.time)))
      : [];
    const upcoming = (includeHistory ? [] : routeStop
      ? publishedDeparturesAround(leg.networkPattern!, leg.boardingIndex ?? 0, now, 0, Infinity, true)
      : leg.mode === 'SUBWAY' || leg.mode === 'LIGHT_RAIL' ? []
      : upcomingPublishedDepartures(leg.networkPattern!, leg.boardingIndex ?? 0, now))
      .filter(row => Date.parse(row.time) > previewEnd && !cancelled.has(Date.parse(row.time)));
    const estimates = [...historical, ...upcoming];
    const departures = [...observed, ...estimates].map((departure, index) => ({ ...base, ...departure,
      ...(routeStop && departure.timetableEstimate ? { destinationTc: terminalStop[1], destinationEn: terminalStop[2] } : {}),
      company: operatorInfo(departure.operator ?? base.operator), networkOperator: base.operator,
      id: `${r.id}:${departure.timetableEstimate ? 'estimate' : 'live'}:${index}`, departureType: departureType(departure), timingType: departureTimingType(departure), status: departureTimingType(departure) === 'SCHEDULED' ? 'TIMETABLE' : 'LIVE' }));
    const fallback = !routeStop && !includeHistory && !departures.length && !cancelled.has(Date.parse(leg.departureTime ?? '')) ? [{ ...base, id: r.id,
      departureType: base.status === 'TIMETABLE' ? 'SCHEDULED' : undefined,
      timingType: base.status === 'TIMETABLE' ? 'SCHEDULED' : undefined,
      time: leg.departureTime ?? (base.minutes === null ? null : new Date(now.getTime() + base.minutes * 60000).toISOString()), scheduleMatch: 'UNVERIFIED',
      timetableEstimate: base.status === 'TIMETABLE' || undefined }] : [];
    return [...departures, ...fallback, ...(leg.departureNotices ?? []).map((notice, index) => ({ ...base, ...notice,
      id: `${r.id}:cancelled:${index}`, status: 'UNVERIFIED', minutes: null, time: notice.time ?? null,
      scheduleMatch: 'UNVERIFIED', company: operatorInfo(notice.operator ?? base.operator) }))];
  }).sort((a,b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity)), meta: { fetchedAt: now.toISOString(), stop: networkStop(stopIndex, locale) } },
  { headers: { 'Cache-Control': 'no-store' } });
}
