import { matchesBusService } from './routeService';
import type { NetworkPattern, NetworkRoute, NetworkStop } from './transportNetwork';

// Verified against the Long Win route-stop and getSchedule feeds on 2026-12-03.
// The weekday service calendar is inherited from the corresponding TD pattern.
const services = [
  { id: 'lwb:E32A:I:2', tdDirection: '1', origin: '10347', destination: '13348', after: '9628', before: '9473',
    replacement: '9612', departures: [390, 450], providerStop: '4F936D92E963B126', seq: 16, direction: 'I', bound: 'inbound', serviceType: '2' },
  { id: 'lwb:E32A:O:4', tdDirection: '2', origin: '13348', destination: '10347', after: '9474', before: '9631',
    replacement: '9610', departures: [1050, 1080], providerStop: '190BE384606CC1B5', seq: 7, direction: 'O', bound: 'outbound', serviceType: '4' },
] as const;

export function longWinE32AScheduleSource(inbound: boolean) {
  return 'https://search.kmb.hk/KMBWebSite/Function/FunctionRequest.ashx?action=getSchedule&route=E32A&serviceType=1&bound=' + (inbound ? '2' : '1');
}

export function longWinSpecialService(patternId: string) {
  return services.find(service => service.id === patternId);
}

export function addLongWinSpecialServices(routes: NetworkRoute[], patterns: NetworkPattern[], stops: NetworkStop[], isWeekdayService: (id: number) => boolean) {
  for (const service of services) {
    // TD can publish the special under a different route record from the regular service.
    const variants = patterns.filter(pattern => matchesBusService(pattern, routes, stops,
      'LWB', 'E32A', service.tdDirection, service.origin, service.destination));
    const replacement = stops.findIndex(stop => stop[0] === service.replacement);
    if (replacement < 0) continue;
    const published = variants.filter(pattern => pattern.id !== service.id && pattern.s.includes(replacement));
    if (published.length) {
      for (const pattern of published) pattern.longWinServiceId = service.id;
      const fallback = patterns.findIndex(pattern => pattern.id === service.id);
      if (fallback >= 0) patterns.splice(fallback, 1);
      continue;
    }
    if (variants.some(pattern => pattern.id === service.id)) continue;
    const base = variants.find(pattern => {
      const after = pattern.s.findIndex(stop => stops[stop][0] === service.after);
      return after >= 0 && pattern.s.findIndex(stop => stops[stop][0] === service.before) > after + 1;
    });
    if (!base) continue;
    const after = base.s.findIndex(stop => stops[stop][0] === service.after);
    const before = base.s.findIndex(stop => stops[stop][0] === service.before);
    const s = [...base.s.slice(0, after + 1), replacement, ...base.s.slice(before)];
    const weekdays = new Set(base.w.map(window => window[0]).filter(isWeekdayService));
    if (!weekdays.size) continue;
    const replace = (values: number[], value: number) => [...values.slice(0, after + 1), value, ...values.slice(before)];
    patterns.push({ id: service.id, longWinServiceId: service.id, r: base.r, d: base.d, s,
      t: replace(base.t, (base.t[after] + base.t[before]) / 2),
      p: replace(base.p, 0), a: replace(base.a, 0),
      w: Array.from(weekdays).flatMap(id => service.departures.map(time => [id, time, time, 0, base.t.at(-1)!])),
    });
  }
}
