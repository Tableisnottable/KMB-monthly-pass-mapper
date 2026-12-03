import { describe, expect, it } from 'vitest';
import {
  buildTimetableSearch,
  findReverseVariant,
  groupSlotsByHour,
  serviceDatePresets,
  type TimetableVariant,
} from './timetableUi';

describe('Timetable UI helpers', () => {
  it('serializes clean query params and omits empty values or today’s default date', () => {
    expect(buildTimetableSearch({
      lang: 'zh',
      operator: 'KMB',
      mode: '',
      route: '1437',
      pattern: 'td:569',
      stop: '',
      position: '0',
      date: '2026-12-03',
      today: '2026-12-03',
    })).toBe('lang=zh&operator=KMB&route=1437&pattern=td%3A569&position=0');

    expect(buildTimetableSearch({
      lang: 'en',
      route: '1437',
      date: '2026-12-05',
      today: '2026-12-03',
    })).toBe('lang=en&route=1437&date=2026-12-05');
  });

  it('groups slots chronologically by HK hour and keeps after-midnight trips after 23:xx', () => {
    const groups = groupSlotsByHour([
      { time: '2026-11-13T15:30:00.000Z', comparisonBasis: 'FIXED' }, // 23:30 HKT on 2026-11-13
      { time: '2026-11-13T15:50:00.000Z', comparisonBasis: 'FREQUENCY' }, // 23:50 HKT on 2026-11-13
      { time: '2026-11-13T16:10:00.000Z', comparisonBasis: 'FREQUENCY' }, // 00:10 HKT on 2026-11-14
    ], '2026-11-13');

    expect(groups.map(group => [group.hourLabel, group.nextDay, group.slots.map(s => s.minute)])).toEqual([
      ['23', false, ['30', '50']],
      ['00', true, ['10']],
    ]);
  });

  it('finds the opposite direction variant cleanly', () => {
    const variants: TimetableVariant[] = [
      { id: 'v1', direction: 'O', origin: ['A'], destination: ['B'], stops: [] },
      { id: 'v2', direction: 'O', origin: ['A'], destination: ['C'], stops: [] },
      { id: 'v3', direction: 'I', origin: ['B'], destination: ['A'], stops: [] },
    ];
    expect(findReverseVariant(variants, 'v1')?.id).toBe('v3');
    expect(findReverseVariant(variants, 'v2')?.id).toBe('v3');
    expect(findReverseVariant(variants.slice(0, 1), 'v1')).toBeUndefined();
  });

  it('computes weekday and weekend service date presets in YYYY-MM-DD', () => {
    // 2026-12-03 is Thursday
    expect(serviceDatePresets('2026-12-03')).toEqual({
      today: '2026-12-03',
      tomorrow: '2026-12-04',
      saturday: '2026-12-05',
      sunday: '2026-12-06',
    });
    // 2026-12-06 is Sunday
    expect(serviceDatePresets('2026-12-06')).toEqual({
      today: '2026-12-06',
      tomorrow: '2026-12-07',
      saturday: '2026-12-12',
      sunday: '2026-12-06',
    });
  });
});
