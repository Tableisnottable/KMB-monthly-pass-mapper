import { describe, expect, it } from 'vitest';
import { addLongWinSpecialServices } from './longWinSpecialServices';
import type { NetworkPattern, NetworkRoute, NetworkStop } from './transportNetwork';

describe('Long Win special service imports', () => {
  it('replaces only the matching fallback when TD publishes a separate route record', () => {
    const routes: NetworkRoute[] = ['regular', 'new-record'].map(id => [id, 'LWB', 'E32A', '', '', 'BUS']);
    const stops: NetworkStop[] = ['10347', '9628', 'other', '9473', '13348', '9612', '9474', '9631', '9610']
      .map(id => [id, '', '', 0, 0, '', 'BUS']);
    const make = (id: string, r: number, d: string, s: number[]): NetworkPattern => ({
      id, r, d, s, t: [0, 5, 10, 15, 20], p: s.map(() => 0), a: s.map(() => 0), w: [[1, 400, 400, 0, 20]],
    });
    const patterns = [make('ordinary-in', 0, '1', [0, 1, 2, 3, 4]), make('ordinary-out', 0, '2', [4, 6, 2, 7, 0])];
    const refresh = () => addLongWinSpecialServices(routes, patterns, stops, id => id === 1);
    refresh();
    expect(patterns.some(p => p.id === 'lwb:E32A:I:2')).toBe(true);
    const official = make('renumbered', 1, '1', [0, 1, 5, 3, 4]);
    patterns.push(official);
    refresh();
    refresh();
    expect(patterns.filter(p => p.s.includes(5))).toEqual([official]);
    expect(official.longWinServiceId).toBe('lwb:E32A:I:2');
    expect(official.w).toEqual([[1, 400, 400, 0, 20]]);
    expect(patterns.filter(p => p.s.includes(8)).map(p => p.id)).toEqual(['lwb:E32A:O:4']);
  });
});
