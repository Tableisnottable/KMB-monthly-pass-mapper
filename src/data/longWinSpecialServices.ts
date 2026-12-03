import type { NetworkPattern, NetworkRoute, NetworkStop } from './transportNetwork';

// Verified against the Long Win route-stop and getSchedule feeds on 2026-12-03.
// The weekday service calendar is inherited from the corresponding TD pattern.
const services = [
  { id: 'lwb:E32A:I:2', origin: '10347', destination: '13348', after: '9628', before: '9473',
    replacement: '9612', departures: [390, 450], providerStop: '4F936D92E963B126', seq: 16, direction: 'I', bound: 'inbound', serviceType: '2' },
  { id: 'lwb:E32A:O:4', origin: '13348', destination: '10347', after: '9474', before: '9631',
    replacement: '9610', departures: [1050, 1080], providerStop: '190BE384606CC1B5', seq: 7, direction: 'O', bound: 'outbound', serviceType: '4' },
] as const;

export function longWinE32AScheduleSource(inbound: boolean) {
  return 'https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx?action=getSchedule&route=E32A&serviceType=1&bound=' + (inbound ? '2' : '1');
}

export function longWinSpecialService(patternId: string) {
  return services.find(service => service.id === patternId);
}

export function addLongWinSpecialServices(routes: NetworkRoute[], patterns: NetworkPattern[], stops: NetworkStop[], isWeekdayService: (id: number) => boolean) {
  const routeIndex = routes.findIndex(route => route[1] === 'LWB' && route[2] === 'E32A');
  if (routeIndex < 0) return;
  for (const service of services) {
    const base = patterns.find(pattern => pattern.r === routeIndex
      && stops[pattern.s[0]][0] === service.origin && stops[pattern.s.at(-1)!][0] === service.destination);
    if (!base) continue;
    const after = base.s.findIndex(stop => stops[stop][0] === service.after);
    const before = base.s.findIndex(stop => stops[stop][0] === service.before);
    const replacement = stops.findIndex(stop => stop[0] === service.replacement);
    if (after < 0 || before <= after + 1 || replacement < 0) continue;
    const s = [...base.s.slice(0, after + 1), replacement, ...base.s.slice(before)];
    if (patterns.some(pattern => pattern.r === routeIndex && pattern.s.length === s.length
      && pattern.s.every((stop, position) => stop === s[position]))) continue;
    const weekdays = new Set(base.w.map(window => window[0]).filter(isWeekdayService));
    if (!weekdays.size) continue;
    const replace = (values: number[], value: number) => [...values.slice(0, after + 1), value, ...values.slice(before)];
    patterns.push({ id: service.id, r: routeIndex, d: base.d, s,
      t: replace(base.t, (base.t[after] + base.t[before]) / 2),
      p: replace(base.p, 0), a: replace(base.a, 0),
      w: Array.from(weekdays).flatMap(id => service.departures.map(time => [id, time, time, 0, base.t.at(-1)!])),
    });
  }
}
