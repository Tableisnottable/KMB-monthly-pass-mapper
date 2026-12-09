import routes from './transport/routes-0.json';
import type { NetworkRoute } from './transportNetwork';
import { residentsRoutes } from './residentsServices';
import { compareRouteResults } from './routeOrder';
import { isSpecialBusPattern, routeServiceKey } from './routeService';

// Preserve GTFS schedules and company metadata when a directory entry overlaps.
const networkRoutes = routes as NetworkRoute[];
const scheduledNumbers = new Set(networkRoutes.map(route => route[2].toUpperCase()));
export const timetableRoutes = [
  ...networkRoutes.map(r => ({ id: r[0], operator: r[1], number: r[2], nameTc: r[3], nameEn: r[4], mode: r[5] })),
  ...residentsRoutes.filter(r => !scheduledNumbers.has(r.number)).map(r => ({
    id: r.id, operator: 'RESIDENTS', number: r.number, nameTc: r.nameTc, nameEn: r.nameEn, mode: 'BUS',
  })),
].sort(compareRouteResults);

export function isResidentsService(route: { number: string }) { return /^(NR|HR|KR)\d/i.test(route.number); }
export function searchTimetableRoutes(query = '', operator: string | null = null, mode: string | null = null) {
  const needle = query.trim().toLowerCase();
  const matches = timetableRoutes.filter(r => (!operator || (operator === 'RESIDENTS' ? isResidentsService(r) : r.operator === operator))
    && (!mode || r.mode === mode) && (!needle || [r.number, r.nameTc, r.nameEn].join(' ').toLowerCase().includes(needle)));
  return matches.sort((a, b) => Number(b.number.toLowerCase() === needle) - Number(a.number.toLowerCase() === needle));
}

const routeGroups = new Map<string, typeof timetableRoutes>();
for (const route of timetableRoutes) {
  const key = routeServiceKey(route.operator, route.number, route.mode, route.id);
  const group = routeGroups.get(key);
  if (group) group.push(route);
  else routeGroups.set(key, [route]);
}

export function searchTimetableRouteGroups(query = '', operator: string | null = null, mode: string | null = null) {
  const groups = new Map<string, typeof timetableRoutes[number]>();
  for (const match of searchTimetableRoutes(query, operator, mode)) {
    const key = routeServiceKey(match.operator, match.number, match.mode, match.id);
    if (!groups.has(key)) groups.set(key, match);
  }
  return Array.from(groups.values(), match => {
    const variants = routeGroups.get(routeServiceKey(match.operator, match.number, match.mode, match.id))!;
    const primary = variants.find(route => !isSpecialBusPattern(route.operator, route.id, '')) ?? variants[0];
    return { ...primary, routeIds: variants.map(route => route.id) };
  });
}
