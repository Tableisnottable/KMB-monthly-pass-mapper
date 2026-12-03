import type { Segment, Stop } from '../../engine/UpgradedScoringEngine';
import { copy, type PlannerLocale } from './plannerUi';

export interface RouteRow { id: string; operator: string; number: string; nameTc: string; nameEn: string; mode: string }
export interface RouteStop extends Stop { lat: number; lng: number; boarding: boolean; fare: number; fareStatus: string }
export interface RoutePattern { id: string; routeId: string; index: number; direction: string; special: boolean; stops: RouteStop[] }

export function routePatternLabel(pattern: RoutePattern, locale: PlannerLocale) {
  return `${pattern.stops[0]?.name} → ${pattern.stops.at(-1)?.name}`
    + (pattern.special ? copy(locale, ' · 特別班次', ' · Special service') : '');
}

export function routeStopLeg(route: RouteRow, pattern: RoutePattern, stopIndex: number): Segment {
  return { operator: route.operator.split('+')[0], networkOperator: route.operator, mode: route.mode,
    routeNumber: route.number, networkRouteId: pattern.routeId, networkPatternId: pattern.id, networkPattern: pattern.index,
    boardingIndex: stopIndex, alightingIndex: pattern.stops.length - 1,
    originStop: pattern.stops[stopIndex], destinationStop: pattern.stops.at(-1) };
}
