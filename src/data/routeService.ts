import type { NetworkPattern, NetworkRoute, NetworkStop } from './transportNetwork';

/** Match the public service across TD imports, even when the route record changes. */
export function matchesBusService(pattern: NetworkPattern, routes: NetworkRoute[], stops: NetworkStop[],
  operator: string, number: string, direction: string, origin: string, destination: string) {
  const route = routes[pattern.r];
  return route[1] === operator && route[2] === number && route[5] === 'BUS' && pattern.d === direction
    && stops[pattern.s[0]][0] === origin && stops[pattern.s.at(-1)!][0] === destination;
}

export function routeServiceKey(operator: string, number: string, mode: string, id: string) {
  return JSON.stringify([operator, number.toUpperCase(), mode, mode === 'BUS' ? '' : id]);
}

export function isSpecialBusPattern(operator: string, routeId: string, pattern?: NetworkPattern) {
  return Boolean(pattern?.longWinServiceId) || (operator === 'KMB' && (routeId === '8393' || routeId === '1000715'));
}
