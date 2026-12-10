import type { ScoredRoute, Segment, Stop } from '../engine/UpgradedScoringEngine';
import { haversineKm } from '../engine/journeyHelpers';

export interface NavigationStep {
  id: string; kind: 'walk' | 'board' | 'ride' | 'alight' | 'arrive';
  legIndex: number; from: Stop; to: Stop; minutes?: number; viaIndex?: number;
}
const distance = (a: Stop, b: Stop) => a.lat === undefined || a.lng === undefined || b.lat === undefined || b.lng === undefined
  ? Infinity : haversineKm(a.lat, a.lng, b.lat, b.lng) * 1000;

export function navigationSteps(route: ScoredRoute, places: { origin: Stop | null; destination: Stop | null }): NavigationStep[] {
  const steps: NavigationStep[] = [];
  let previous = places.origin ?? route.legs[0]?.originStop;
  const vias = route.viaStops ?? (route.via && route.viaLegIndex !== undefined
    ? [{ stop: route.via, legIndex: route.viaLegIndex }] : []);
  function visitVias(legIndex: number) {
    let hasVia = false;
    vias.forEach((via, viaIndex) => {
      if (via.legIndex !== legIndex) return;
      if (previous && distance(previous, via.stop) > 40) {
        steps.push({ id: 'via-' + viaIndex, kind: 'walk', legIndex, viaIndex, from: previous, to: via.stop });
        hasVia = true;
      }
      previous = via.stop;
    });
    return hasVia;
  }
  route.legs.forEach((leg, legIndex) => {
    if (!leg.originStop || !leg.destinationStop) return;
    const viaWalk = visitVias(legIndex);
    if (!previous) previous = leg.originStop;
    if (distance(previous, leg.originStop) > 40) steps.push({ id: `access-${legIndex}`, kind: 'walk', legIndex,
      from: previous, to: leg.originStop, minutes: viaWalk ? undefined : leg.accessWalkMinutes ?? (legIndex ? 3 : route.originWalkMinutes) });
    if (leg.mode === 'WALK') steps.push({ id: `walk-${legIndex}`, kind: 'walk', legIndex,
      from: leg.originStop, to: leg.destinationStop, minutes: leg.journeyTimeMinutes });
    else {
      steps.push({ id: `board-${legIndex}`, kind: 'board', legIndex, from: leg.originStop, to: leg.originStop });
      steps.push({ id: `ride-${legIndex}`, kind: 'ride', legIndex, from: leg.originStop, to: leg.destinationStop, minutes: leg.journeyTimeMinutes });
      steps.push({ id: `alight-${legIndex}`, kind: 'alight', legIndex, from: leg.destinationStop, to: leg.destinationStop });
    }
    previous = leg.destinationStop;
  });
  const finalViaWalk = visitVias(route.legs.length);
  const destination = places.destination ?? previous;
  if (previous && destination) {
    if (distance(previous, destination) > 40) steps.push({ id: 'egress', kind: 'walk', legIndex: route.legs.length - 1,
      from: previous, to: destination, minutes: finalViaWalk ? undefined : route.destinationWalkMinutes });
    steps.push({ id: 'arrive', kind: 'arrive', legIndex: route.legs.length - 1, from: destination, to: destination });
  }
  return steps;
}

export function navigationDistance(position: { latitude: number; longitude: number; accuracy: number } | null, target: Stop): number | undefined {
  if (!position || !Number.isFinite(position.latitude) || !Number.isFinite(position.longitude) || !Number.isFinite(position.accuracy)
    || position.accuracy < 0 || position.accuracy > 60 || !Number.isFinite(target.lat) || !Number.isFinite(target.lng)
    || Math.abs(position.latitude) > 90 || Math.abs(position.longitude) > 180 || Math.abs(target.lat!) > 90 || Math.abs(target.lng!) > 180) return undefined;
  return haversineKm(position.latitude, position.longitude, target.lat!, target.lng!) * 1000;
}

interface NavigationFix {
  timestamp: number;
  coords: { latitude: number; longitude: number; accuracy: number; speed?: number | null };
}
export interface NavigationEvidence {
  stepId: string;
  last: NavigationFix;
  boardingStopSeen: boolean;
  since?: number;
}

/** Advance from fresh, repeated location evidence. Boarding is inferred from sustained onward motion. */
export function navigationProgress(step: NavigationStep, leg: Segment | undefined, fix: NavigationFix,
  previous: NavigationEvidence | null, now: number) {
  const gap = navigationDistance(fix.coords, step.to);
  if (gap === undefined || !Number.isFinite(fix.timestamp) || now - fix.timestamp > 30_000 || fix.timestamp > now + 5000 || step.kind === 'arrive') {
    return { advance: false, evidence: null };
  }
  const prior = previous?.stepId === step.id && fix.timestamp - previous.last.timestamp <= 30_000 ? previous : null;
  if (prior && fix.timestamp <= prior.last.timestamp) return { advance: false, evidence: prior };
  const evidence: NavigationEvidence = { stepId: step.id, last: fix, boardingStopSeen: prior?.boardingStopSeen ?? false };
  const elapsed = prior ? (fix.timestamp - prior.last.timestamp) / 1000 : 0;
  const movement = prior ? haversineKm(prior.last.coords.latitude, prior.last.coords.longitude, fix.coords.latitude, fix.coords.longitude) * 1000 : 0;
  const reportedSpeed = fix.coords.speed;
  const speed = typeof reportedSpeed === 'number' && Number.isFinite(reportedSpeed) && reportedSpeed >= 0
    ? reportedSpeed : elapsed > 0 ? movement / elapsed : undefined;
  let eligible = gap <= (step.kind === 'walk' ? 40 : 70);
  let duration = 2000;
  if (step.kind === 'board') {
    evidence.boardingStopSeen ||= gap <= 60;
    const destinationGap = leg?.destinationStop ? navigationDistance(fix.coords, leg.destinationStop) : undefined;
    const rideDistance = leg?.destinationStop ? distance(step.from, leg.destinationStop) : Infinity;
    eligible = evidence.boardingStopSeen && gap >= 100 && speed !== undefined && speed >= 2.5 && speed <= 55
      && destinationGap !== undefined && destinationGap + 50 < rideDistance;
    duration = 8000;
  } else if (step.kind === 'alight') {
    eligible &&= speed !== undefined && speed <= 2;
    duration = 8000;
  }
  evidence.since = eligible ? prior?.since ?? fix.timestamp : undefined;
  return { advance: evidence.since !== undefined && fix.timestamp - evidence.since >= duration, evidence };
}
