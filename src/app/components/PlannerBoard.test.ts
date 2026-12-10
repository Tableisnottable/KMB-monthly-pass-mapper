import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlannerBoard } from './PlannerBoard';
import { scoreRoutes } from '../../engine/UpgradedScoringEngine';
import { DEFAULT_WEIGHTS } from '../../engine/routeWeights';
import { DEFAULT_PREFERENCES } from '../../domain/routePreferences';
import { defaultComparisons } from '../../domain/transportSelection';

vi.mock('./JourneyMap', () => ({ JourneyMap: () => null }));

describe('Journey card live countdown', () => {
  it.each([[5.931483333333335, 6], [0.1, 1], [-0.5, 0]])('displays %s minutes as %s whole minutes', (minutes, expected) => {
    const routes = scoreRoutes([{ id: 'eta-display', legs: [{
      operator: 'KMB', mode: 'BUS', routeNumber: '44', journeyTimeMinutes: 20,
      originStop: { id: 'start', name: 'Test stop', lat: 22.3, lng: 114.1 },
      destinationStop: { id: 'end', name: 'End stop', lat: 22.31, lng: 114.1 },
      realtimeEta: { isLive: true, etaMinutes: minutes, dataTime: new Date().toISOString(), source: 'DATAGOVHK' },
    }] }]);
    const html = renderToStaticMarkup(createElement(PlannerBoard, {
      routes, searchPanel: null, endpoints: null, places: { origin: null, destination: null },
      onMapPick() {}, mapPickField: null, onCancelMapPick() {}, onReplan: async () => false,
      locale: 'zh', fareProfile: 'adult', preferences: DEFAULT_PREFERENCES,
      time: { mode: 'now', value: '' }, weights: DEFAULT_WEIGHTS, comparisons: defaultComparisons(),
    }));
    expect(html).toContain('約 ' + expected + ' 分鐘到站');
    expect(html).not.toContain('5.931483333333335');
  });
});
