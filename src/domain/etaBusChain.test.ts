import { describe, expect, it } from 'vitest';
import { linkStopEtas } from './etaBusChain';

describe('Linking live stop ETAs into estimated buses', () => {
  it('links increasing downstream ETAs and excludes buses still at the origin', () => {
    const buses = linkStopEtas([[{ minutes: 8 }], [{ minutes: 2 }, { minutes: 14 }], [{ minutes: 6 }, { minutes: 18 }]], [0, 6, 4]);
    expect(buses).toHaveLength(1);
    expect(buses[0].nextStop).toBe(1);
    expect(buses[0].position).toBeCloseTo(2 / 3);
  });
  it('keeps simultaneous buses distinct and consumes every prediction at most once', () => {
    const buses = linkStopEtas([[], [{ minutes: 4 }, { minutes: 4 }], [{ minutes: 8 }, { minutes: 8 }]], [0, 6, 4]);
    expect(buses).toHaveLength(2);
    expect(new Set(buses.map(bus => bus.id)).size).toBe(2);
  });
  it('does not bridge missing stops or display single unmatched observations', () => {
    expect(linkStopEtas([[], [{ minutes: 1 }], [], [{ minutes: 8 }]], [0, 4, 4, 4])).toEqual([]);
  });
  it('does not join different companies or destinations', () => {
    expect(linkStopEtas([[], [{ minutes: 1, operator: 'KMB', destination: 'A' }],
      [{ minutes: 5, operator: 'CTB', destination: 'A' }, { minutes: 5, operator: 'KMB', destination: 'B' }]], [0, 4, 4])).toEqual([]);
  });
  it('does not move buses with declining ETAs or predictions beyond the approach segment', () => {
    expect(linkStopEtas([[], [{ minutes: 2 }], [{ minutes: 0 }]], [0, 6, 4])).toEqual([]);
    expect(linkStopEtas([[], [{ minutes: 20 }], [{ minutes: 24 }]], [0, 6, 4])).toEqual([]);
  });
});
