import { describe, expect, it } from 'vitest';
import { normalizeQuickDepartures, type QuickDeparture } from './quickDepartures';

describe('normalizeQuickDepartures', () => {
  it('filters non-operating rows, sorts by minutes, deduplicates, and caps results', () => {
    const input: QuickDeparture[] = [
      { number: '104', destination: 'Kennedy Town', minutes: 12, status: 'LIVE', time: '2026-12-26T05:12:00Z' },
      { number: '968', destination: 'Causeway Bay', minutes: 3, status: 'LIVE', time: '2026-12-26T05:03:00Z' },
      { number: '968', destination: 'Causeway Bay', minutes: 3.2, status: 'TIMETABLE', time: '2026-12-26T05:03:12Z' },
      { number: 'X99', destination: 'Cancelled', minutes: null, status: 'UNVERIFIED', time: null },
      { number: 'A21', destination: 'Airport', minutes: 7, status: 'TIMETABLE', time: '2026-12-26T05:07:00Z' },
      { number: 'N1', destination: 'Night', minutes: -1, status: 'LIVE', time: '2026-12-26T04:59:00Z' },
      { number: '1', destination: 'A', minutes: 20, status: 'LIVE', time: 't1' },
      { number: '2', destination: 'B', minutes: 21, status: 'LIVE', time: 't2' },
      { number: '3', destination: 'C', minutes: 22, status: 'LIVE', time: 't3' },
      { number: '4', destination: 'D', minutes: 23, status: 'LIVE', time: 't4' },
    ];
    const result = normalizeQuickDepartures(input, 6);
    expect(result).toHaveLength(6);
    expect(result.map(row => row.number)).toEqual(['968', 'A21', '104', '1', '2', '3']);
  });
});
