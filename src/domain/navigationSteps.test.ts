import { describe, expect, it } from 'vitest';
import { navigationDistance, navigationProgress, navigationSteps, type NavigationStep } from './navigationSteps';
import type { ScoredRoute } from '../engine/UpgradedScoringEngine';

const start = { id: 'start', name: 'Start', lat: 22.3, lng: 114.1 };
const board = { id: 'board', name: 'Board', lat: 22.301, lng: 114.1 };
const alight = { id: 'alight', name: 'Alight', lat: 22.31, lng: 114.1 };
const end = { id: 'end', name: 'End', lat: 22.311, lng: 114.1 };
const route = { id: 'test', originWalkMinutes: 3, destinationWalkMinutes: 3, legs: [{
  id: 'bus', operator: 'KMB', routeNumber: '44', mode: 'BUS', originStop: board, destinationStop: alight, journeyTimeMinutes: 15,
}] } as ScoredRoute;

describe('GO step construction', () => {
  it('includes access walk, boarding, ride, alighting and the final walk', () => {
    expect(navigationSteps(route, { origin: start, destination: end }).map(step => step.kind))
      .toEqual(['walk', 'board', 'ride', 'alight', 'walk', 'arrive']);
  });
  it('includes transfer walks and keeps each boarding associated with its leg', () => {
    const onward = { ...route, legs: [...route.legs, { ...route.legs[0], id: 'bus-2', originStop: end, destinationStop: start }] };
    const steps = navigationSteps(onward, { origin: board, destination: start });
    expect(steps.filter(step => step.kind === 'board').map(step => step.legIndex)).toEqual([0, 1]);
    expect(steps.filter(step => step.kind === 'walk')).toHaveLength(1);
  });
  it('does not duplicate walking-only legs or announce arrival before their completion', () => {
    const walk = { ...route, legs: [{ ...route.legs[0], mode: 'WALK', originStop: start, destinationStop: end }] };
    expect(navigationSteps(walk, { origin: start, destination: end }).map(step => step.kind)).toEqual(['walk', 'arrive']);
  });
  it('guides passengers through a via point before walking to the next boarding stop', () => {
    const via = { id: 'via', name: 'Via', lat: 22.312, lng: 114.101 };
    const onward = { ...route, viaStops: [{ stop: via, legIndex: 1 }],
      legs: [...route.legs, { ...route.legs[0], id: 'bus-2', originStop: end, destinationStop: start }] };
    const walks = navigationSteps(onward, { origin: board, destination: start }).filter(step => step.kind === 'walk');
    expect(walks.map(step => [step.from.id, step.to.id, step.viaIndex])).toEqual([['alight', 'via', 0], ['via', 'end', undefined]]);
  });
  it('rejects inaccurate and absent GPS fixes for automatic proximity progress', () => {
    expect(navigationDistance({ latitude: board.lat, longitude: board.lng, accuracy: 5 }, board)).toBe(0);
    expect(navigationDistance({ latitude: board.lat, longitude: board.lng, accuracy: 500 }, board)).toBeUndefined();
    expect(navigationDistance(null, board)).toBeUndefined();
  });
});

describe('GPS navigation progress', () => {
  const now = 1_800_000_000_000;
  const fix = (lat: number, seconds = 0, speed: number | null = null, accuracy = 5) => ({
    timestamp: now + seconds * 1000, coords: { latitude: lat, longitude: board.lng, accuracy, speed },
  });
  const step = (kind: NavigationStep['kind']): NavigationStep => ({
    id: kind + '-0', kind, legIndex: 0, from: board, to: kind === 'board' ? board : alight,
  });
  it.each(['walk', 'ride'] as const)('advances %s only after repeated nearby fixes', kind => {
    const first = navigationProgress(step(kind), route.legs[0], fix(alight.lat), null, now);
    expect(first.advance).toBe(false);
    expect(navigationProgress(step(kind), route.legs[0], fix(alight.lat, 2), first.evidence, now + 2000).advance).toBe(true);
  });
  it('requires seeing the boarding stop and sustained onward vehicle movement', () => {
    const boarding = step('board');
    let progress = navigationProgress(boarding, route.legs[0], fix(board.lat), null, now);
    progress = navigationProgress(boarding, route.legs[0], fix(22.3025, 10, 8), progress.evidence, now + 10_000);
    expect(progress.advance).toBe(false);
    expect(navigationProgress(boarding, route.legs[0], fix(22.3032, 18, 8), progress.evidence, now + 18_000).advance).toBe(true);
    expect(navigationProgress(boarding, route.legs[0], fix(22.3032, 18, 8), null, now + 18_000).advance).toBe(false);
  });
  it('does not infer boarding from waiting, walking or movement away from the destination', () => {
    const boarding = step('board');
    const first = navigationProgress(boarding, route.legs[0], fix(board.lat), null, now);
    for (const [lat, speed] of [[board.lat, 0], [22.3025, 1.4], [22.2995, 8]]) {
      const second = navigationProgress(boarding, route.legs[0], fix(lat, 10, speed), first.evidence, now + 10_000);
      expect(navigationProgress(boarding, route.legs[0], fix(lat, 20, speed), second.evidence, now + 20_000).advance).toBe(false);
    }
  });
  it('requires a sustained stop near the destination before advancing alighting', () => {
    const alighting = step('alight');
    const fast = navigationProgress(alighting, route.legs[0], fix(alight.lat, 0, 8), null, now);
    expect(fast.evidence?.since).toBeUndefined();
    const stopped = navigationProgress(alighting, route.legs[0], fix(alight.lat, 2, 0), fast.evidence, now + 2000);
    expect(navigationProgress(alighting, route.legs[0], fix(alight.lat, 10, 0), stopped.evidence, now + 10_000).advance).toBe(true);
  });
  it('rejects stale, future and inaccurate fixes, and ignores repeated or out-of-order fixes', () => {
    const walking = step('walk');
    const first = navigationProgress(walking, route.legs[0], fix(alight.lat), null, now);
    for (const bad of [fix(alight.lat, -31), fix(alight.lat, 6), fix(alight.lat, 0, null, 100), fix(alight.lat, 0, null, -1), fix(100)]) {
      expect(navigationProgress(walking, route.legs[0], bad, first.evidence, now)).toEqual({ advance: false, evidence: null });
    }
    for (const seconds of [0, -1]) {
      expect(navigationProgress(walking, route.legs[0], fix(alight.lat, seconds), first.evidence, now)).toEqual({ advance: false, evidence: first.evidence });
    }
  });
  it('resets proximity after leaving the stop, long GPS gaps or step changes', () => {
    const walking = step('walk');
    const first = navigationProgress(walking, route.legs[0], fix(alight.lat), null, now);
    const away = navigationProgress(walking, route.legs[0], fix(board.lat, 1), first.evidence, now + 1000);
    expect(navigationProgress(walking, route.legs[0], fix(alight.lat, 4), away.evidence, now + 4000).advance).toBe(false);
    expect(navigationProgress(walking, route.legs[0], fix(alight.lat, 31), first.evidence, now + 31_000).advance).toBe(false);
    expect(navigationProgress(step('ride'), route.legs[0], fix(alight.lat, 4), first.evidence, now + 4000).advance).toBe(false);
    expect(navigationProgress(step('arrive'), route.legs[0], fix(alight.lat, 4), first.evidence, now + 4000).advance).toBe(false);
  });
});
