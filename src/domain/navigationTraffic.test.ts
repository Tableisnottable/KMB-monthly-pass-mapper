import { describe, expect, it } from 'vitest';
import type { TrafficNotice } from '../data/trafficAlerts';
import type { Segment } from '../engine/UpgradedScoringEngine';
import { navigationTrafficNotice } from './navigationTraffic';

const now = Date.parse('2026-12-10T02:10:00Z');
const notice: TrafficNotice = {
  id: 'td:example', category: 'BUS', publicTransport: true, sourceName: 'TD', sourceReference: '',
  sourceStatus: '3', sourceUrl: 'https://resource.data.one.gov.hk/td/en/specialtrafficnews.xml',
  sourceReferenceAt: '2026-12-10T02:06:40Z',
  textTc: '臨時巴士站安排：九巴第75X,85,275X號線；城巴第E23,E23A,N23號線；隧巴第N121號線。',
  textEn: 'Temporary bus stop arrangement for KMB Route Nos: 75X, 85, 275X; Citybus Route Nos: E23, E23A, N23.',
};
const bus = (operator: string, routeNumber: string) => ({ operator, mode: 'BUS', routeNumber } as Segment);

describe('GO traffic notices', () => {
  it('matches named operators and whole route numbers, including joint service', () => {
    for (const leg of [bus('KMB', '275X'), bus('CTB', 'E23A'), bus('KMB+CTB', 'N121')]) {
      expect(navigationTrafficNotice([notice], [leg], now)).toBe(notice);
    }
    for (const leg of [bus('KMB', '75'), bus('CTB', '75X'), bus('LWB', 'E23'), bus('KMB', 'N121')]) {
      expect(navigationTrafficNotice([notice], [leg], now)).toBeUndefined();
    }
  });

  it('recognizes an English-only operator label', () => {
    const lwb = { ...notice, textTc: '', textEn: 'Long Win Route A31 is diverted due to road works.' };
    expect(navigationTrafficNotice([lwb], [bus('LWB', 'A31')], now)).toBe(lwb);
  });

  it('ignores stale, cleared, generic road and completed-leg notices', () => {
    const leg = bus('KMB', '85');
    expect(navigationTrafficNotice([notice], [], now)).toBeUndefined();
    expect(navigationTrafficNotice([notice], [leg], now + 1_800_000)).toBeUndefined();
    expect(navigationTrafficNotice([{ ...notice, category: 'ROAD' }], [leg], now)).toBeUndefined();
    expect(navigationTrafficNotice([{ ...notice, textEn: 'The road has re-opened.' }], [leg], now)).toBeUndefined();
  });
});
