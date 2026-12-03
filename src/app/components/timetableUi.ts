import { hongKongInputValue } from '../../engine/journeyTime';
import type { PlannerLocale } from './plannerUi';

export interface TimetableSlot {
  time: string;
  comparisonBasis: 'FIXED' | 'FREQUENCY' | 'INTERPOLATED';
}

export interface TimetableVariantStop {
  id: string;
  nameTc: string;
  nameEn: string;
  position: number;
  offsetMinutes?: number;
  canBoard: boolean;
}

export interface TimetableVariant {
  id: string;
  direction: string;
  origin: (string | number)[];
  destination: (string | number)[];
  activeOnDate?: boolean;
  entryCount?: number;
  stops: TimetableVariantStop[];
}

export interface HourSlot {
  time: string;
  minute: string;
  hhmm: string;
  nextDay: boolean;
  comparisonBasis: TimetableSlot['comparisonBasis'];
}

export interface HourGroup {
  key: string;
  hourLabel: string;
  nextDay: boolean;
  dayLabel: string;
  slots: HourSlot[];
}

export interface RecentTimetableRoute {
  id: string;
  operator: string;
  number: string;
  nameTc: string;
  nameEn: string;
  mode: string;
}

const RECENT_STORAGE_KEY = 'kmb-timetable-recent-v1';

export function buildTimetableSearch(params: {
  lang: PlannerLocale;
  route?: string;
  pattern?: string;
  stop?: string;
  position?: string;
  operator?: string;
  mode?: string;
  date?: string;
  today?: string;
}): string {
  const query = new URLSearchParams();
  query.set('lang', params.lang);
  if (params.operator) query.set('operator', params.operator);
  if (params.mode) query.set('mode', params.mode);
  if (params.route) query.set('route', params.route);
  if (params.pattern) query.set('pattern', params.pattern);
  if (params.stop) query.set('stop', params.stop);
  if (params.position) query.set('position', params.position);
  if (params.date && params.date !== params.today) query.set('date', params.date);
  return query.toString();
}

export function groupSlotsByHour(slots: TimetableSlot[], serviceDate: string): HourGroup[] {
  const groups: HourGroup[] = [];
  const byKey = new Map<string, HourGroup>();
  for (const slot of slots) {
    const local = hongKongInputValue(new Date(slot.time));
    const datePart = local.slice(0, 10);
    const hourLabel = local.slice(11, 13);
    const minute = local.slice(14, 16);
    const nextDay = datePart !== serviceDate;
    const key = `${datePart}T${hourLabel}`;
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        hourLabel,
        nextDay,
        dayLabel: nextDay ? datePart.slice(5, 10).replace('-', '/') : '',
        slots: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.slots.push({
      time: slot.time,
      minute,
      hhmm: local.slice(11),
      nextDay,
      comparisonBasis: slot.comparisonBasis,
    });
  }
  return groups;
}

export function findReverseVariant(variants: TimetableVariant[], currentId: string): TimetableVariant | undefined {
  if (variants.length < 2) return undefined;
  const currentIndex = variants.findIndex(variant => variant.id === currentId);
  const current = currentIndex >= 0 ? variants[currentIndex] : variants[0];
  const exactReverse = variants.find(variant => variant.id !== current.id
    && variant.origin[0] === current.destination[0]
    && variant.destination[0] === current.origin[0]);
  if (exactReverse) return exactReverse;
  const oppositeDirection = variants.find(variant => variant.id !== current.id && variant.direction !== current.direction);
  if (oppositeDirection) return oppositeDirection;
  return variants[(Math.max(0, currentIndex) + 1) % variants.length];
}

function addUtcDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function serviceDatePresets(todayIso: string) {
  const [year, month, day] = todayIso.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sun, 6 = Sat
  const daysToSat = (6 - weekday + 7) % 7;
  const daysToSun = (7 - weekday) % 7;
  return {
    today: todayIso,
    tomorrow: addUtcDays(todayIso, 1),
    saturday: addUtcDays(todayIso, daysToSat),
    sunday: addUtcDays(todayIso, daysToSun),
  };
}

export function hongKongWeekdayLabel(serviceDate: string, locale: PlannerLocale): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) return '';
  const date = new Date(serviceDate + 'T12:00:00+08:00');
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-HK' : 'zh-HK', {
    timeZone: 'Asia/Hong_Kong',
    weekday: 'short',
  }).format(date);
}

export function loadRecentRoutes(): RecentTimetableRoute[] {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(item => item && typeof item.id === 'string' && typeof item.operator === 'string' && typeof item.number === 'string').slice(0, 6);
  } catch {
    return [];
  }
}

export function saveRecentRoute(route: RecentTimetableRoute): RecentTimetableRoute[] {
  const next = [route, ...loadRecentRoutes().filter(item => item.id !== route.id)].slice(0, 6);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
  return next;
}
