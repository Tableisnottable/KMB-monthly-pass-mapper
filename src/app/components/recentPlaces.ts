import type { PlaceResult } from './PlaceAutocomplete';
import { inMacau } from '../../domain/macau';
export const RECENT_PLACES_KEY = 'transit-compass-recent-places';
export type PlaceRegion = 'hk' | 'macau';

export function validRecentPlaces(value: unknown, region: PlaceRegion = 'hk'): PlaceResult[] {
  if (!Array.isArray(value)) return [];
  return value.filter((place): place is PlaceResult => Boolean(place) && typeof place === 'object'
    && typeof place.id === 'string' && typeof place.name === 'string' && typeof place.address === 'string'
    && typeof place.type === 'string' && typeof place.googleMapsUrl === 'string'
    && typeof place.lat === 'number' && typeof place.lng === 'number' && Number.isFinite(place.lat) && Number.isFinite(place.lng)
    && place.type !== 'location'
    && (region === 'macau' ? inMacau(place.lat, place.lng) : place.lat >= 22.1 && place.lat <= 22.6 && place.lng >= 113.8 && place.lng <= 114.5)).slice(0, 5);
}
function storageKey(region: PlaceRegion) {
  return region === 'macau' ? RECENT_PLACES_KEY + '-macau' : RECENT_PLACES_KEY;
}
export function readRecentPlaces(region: PlaceRegion): PlaceResult[] {
  try { return validRecentPlaces(JSON.parse(localStorage.getItem(storageKey(region)) ?? '[]'), region); } catch { return []; }
}
export function saveRecentPlace(place: PlaceResult, region: PlaceRegion) {
  if (place.type === 'location') return;
  try {
    const places = [place, ...readRecentPlaces(region).filter(p => p.id !== place.id)];
    localStorage.setItem(storageKey(region), JSON.stringify(validRecentPlaces(places, region)));
  } catch { /* Storage can be disabled. */ }
}
