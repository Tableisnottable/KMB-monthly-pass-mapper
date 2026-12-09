import { networkPatterns, networkRoutes, networkStops } from './transportNetwork';
import { getCitybusEta, getKmbRouteEta, getKmbStops, type TransitStopRecord } from './hkTransitApi';
import { getStaticCitybusRouteStops, getStaticCitybusStops } from './citybusStopsStatic';
import { getStaticKmbServices } from './kmbRouteStopsStatic';
import { busDestinationMatches } from './multimodalLive';
import { isNonOperatingDeparture, providerMarksScheduled } from '../domain/departureType';
import { linkStopEtas, type StopEta } from '../domain/etaBusChain';
import { haversineKm } from '../engine/journeyHelpers';

interface ProviderSequence {
  direction: string;
  serviceType: string;
  stops: { stop: string; seq: number }[];
}

/** Every stop must fit in order. Equal stop counts alone cannot identify a branch. */
export function matchVehicleSequences(stops: { lat: number; lng: number }[], sequences: ProviderSequence[], providerStops: TransitStopRecord[]) {
  const byId = new Map(providerStops.map(stop => [stop.stop, stop]));
  const matches = sequences.flatMap(sequence => {
    if (sequence.stops.length !== stops.length) return [];
    const gaps = sequence.stops.map((row, index) => {
      const point = byId.get(row.stop), expected = stops[index];
      return point ? haversineKm(Number(point.lat), Number(point.long), expected.lat, expected.lng) : Infinity;
    });
    return gaps.every(gap => gap <= 0.15) ? [{ ...sequence, score: gaps.reduce((sum, gap) => sum + gap, 0) }] : [];
  }).sort((a, b) => a.score - b.score);
  return matches.filter(match => match.direction === matches[0].direction && match.score <= matches[0].score + 0.01);
}

export async function routeVehicleEstimates(index: number) {
  const pattern = networkPatterns[index], route = networkRoutes[pattern.r], number = route[2];
  const stops = pattern.s.map(stop => ({ lat: networkStops[stop][3], lng: networkStops[stop][4] }));
  const predictions: StopEta[][] = stops.map(() => []);
  const operators = route[1].split('+').filter(operator => ['CTB', 'KMB', 'LWB'].includes(operator));
  const referenceTime = Date.now();
  let oldestObservation = Infinity;
  await Promise.allSettled(operators.map(async operator => {
    const citybus = operator === 'CTB';
    const sequences = (['inbound', 'outbound'] as const).flatMap(bound => {
      const direction = bound === 'outbound' ? 'O' : 'I';
      if (citybus) {
        const rows = getStaticCitybusRouteStops(number, bound);
        return rows ? [{ direction, serviceType: '1', stops: rows.map(row => ({ stop: row.stop, seq: Number(row.seq) })) }] : [];
      }
      return getStaticKmbServices(number, bound).map(service => ({ direction, ...service }));
    });
    const mapping = matchVehicleSequences(stops, sequences, citybus ? getStaticCitybusStops() : await getKmbStops());
    for (const sequence of mapping) {
      const bulk = citybus ? [] : await getKmbRouteEta(number, sequence.serviceType);
      let cursor = 0;
      // Citybus has no bulk route ETA endpoint. Limit concurrent stop requests.
      await Promise.all(Array.from({ length: citybus ? Math.min(4, stops.length) : 1 }, async () => {
        while (cursor < stops.length) {
          const position = cursor++, stop = sequence.stops[position];
          try {
            const rows = citybus ? await getCitybusEta(stop.stop, number) : bulk;
            for (const row of rows) {
              const remark = [row.rmk_tc, row.rmk_en, 'remarks_tc' in row ? row.remarks_tc : '', 'remarks_en' in row ? row.remarks_en : ''].filter(Boolean).join(' · ');
              const observation = Date.parse(row.data_timestamp ?? '');
              const now = Date.now(), minutes = (Date.parse(row.eta ?? '') - referenceTime) / 60_000;
              if (row.route !== number || row.dir !== sequence.direction || Number(row.seq) !== stop.seq
                || 'service_type' in row && row.service_type !== undefined && String(row.service_type) !== sequence.serviceType
                || !Number.isFinite(observation) || Math.abs(now - observation) > 120_000
                || !Number.isFinite(minutes) || minutes < 0 || minutes > 120
                || isNonOperatingDeparture({ remark }) || providerMarksScheduled(remark)
                || !busDestinationMatches(index, row.dest_tc, row.dest_en)) continue;
              oldestObservation = Math.min(oldestObservation, observation);
              predictions[position].push({ minutes, destination: pattern.id, operator });
            }
          } catch { /* A failed stop cannot provide evidence for a vehicle. */ }
        }
      }));
    }
  }));
  const segmentMinutes = stops.map((_, position) => position === 0 ? 0
    : Math.max(0.5, pattern.t[position] - pattern.t[position - 1]));
  return { data: linkStopEtas(predictions, segmentMinutes).map(bus => ({ ...bus,
    destination: networkStops[pattern.s.at(-1)!][1], segmentMinutes: segmentMinutes[bus.nextStop],
  })), meta: { source: Number.isFinite(oldestObservation) ? 'STOP_ETA_ESTIMATE' : 'UNAVAILABLE', gpsAvailable: false,
    fetchedAt: new Date(referenceTime).toISOString(), observedAt: Number.isFinite(oldestObservation) ? new Date(oldestObservation).toISOString() : null } };
}
