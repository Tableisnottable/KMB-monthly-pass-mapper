import manifest from './kmbRouteStops/manifest.json';
import part0 from './kmbRouteStops/routes-0.json';
import part1 from './kmbRouteStops/routes-1.json';
import part2 from './kmbRouteStops/routes-2.json';
import part3 from './kmbRouteStops/routes-3.json';

export interface StaticKmbRouteStop {
  seq: number;
  stop: string;
}

const routeStopByKey = new Map<string, Map<string, StaticKmbRouteStop[]>>();
for (const route of [part0, part1, part2, part3].flatMap(part => part.routes)) {
  const key = `${route.route}|${route.bound}`;
  const services = routeStopByKey.get(key) ?? new Map<string, StaticKmbRouteStop[]>();
  services.set('serviceType' in route ? String(route.serviceType) : '1', route.stops);
  routeStopByKey.set(key, services);
}

export const STATIC_KMB_ROUTE_STOPS_GENERATED_AT = manifest.generatedAt;

export function getStaticKmbRouteStops(
  route: string,
  bound: 'inbound' | 'outbound',
  serviceType = '1',
): StaticKmbRouteStop[] | undefined {
  return routeStopByKey.get(`${route}|${bound}`)?.get(serviceType);
}

export function getStaticKmbStopVariants(route: string, bound: 'inbound' | 'outbound') {
  return Array.from(routeStopByKey.get(`${route}|${bound}`)?.values() ?? []);
}

export function getStaticKmbServices(route: string, bound: 'inbound' | 'outbound') {
  return Array.from(routeStopByKey.get(`${route}|${bound}`) ?? [], ([serviceType, stops]) => ({ serviceType, stops }));
}
