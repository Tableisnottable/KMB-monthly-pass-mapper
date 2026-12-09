export interface StopEta {
  minutes: number;
  destination?: string;
  operator?: string;
}
export interface EstimatedBus {
  id: string;
  position: number;
  nextStop: number;
  minutesToNextStop: number;
  destination?: string;
  operator?: string;
}

/** Match increasing downstream ETAs, using each observation once per stop. */
export function linkStopEtas(stops: StopEta[][], segmentMinutes: number[]): EstimatedBus[] {
  const chains: { id: string; head: number; last: number; minutes: number; firstMinutes: number;
    destination?: string; operator?: string }[] = [];
  for (let stopIndex = 0; stopIndex < stops.length; stopIndex++) {
    const segment = segmentMinutes[stopIndex];
    const candidates = chains.filter(chain => chain.last === stopIndex - 1);
    const used = new Set<typeof chains[number]>();
    const rows = stops[stopIndex].filter(row => Number.isFinite(row.minutes) && row.minutes >= 0)
      .slice().sort((a, b) => a.minutes - b.minutes);
    for (const eta of rows) {
      const expected = candidates.filter(chain => !used.has(chain)
        && eta.destination === chain.destination && eta.operator === chain.operator)
        .map(chain => ({ chain, delta: eta.minutes - chain.minutes }))
        .filter(({ delta }) => segment > 0 && delta >= Math.max(0.1, segment * 0.3 - 0.5)
          && delta <= segment * 2 + 1)
        .sort((a, b) => Math.abs(a.delta - segment) - Math.abs(b.delta - segment));
      const linked = expected[0]?.chain;
      if (linked) {
        linked.last = stopIndex;
        linked.minutes = eta.minutes;
        used.add(linked);
      } else {
        // Origin observations consume downstream matches but are not moving buses.
        chains.push({ id: `eta-${stopIndex}-${chains.length}`, head: stopIndex, last: stopIndex,
          minutes: eta.minutes, firstMinutes: eta.minutes, destination: eta.destination, operator: eta.operator });
      }
    }
  }
  return chains.filter(chain => chain.head > 0 && chain.last > chain.head
    && segmentMinutes[chain.head] > 0 && chain.firstMinutes <= segmentMinutes[chain.head])
    .map(chain => ({ id: chain.id,
      position: chain.head - chain.firstMinutes / segmentMinutes[chain.head],
      nextStop: chain.head, minutesToNextStop: chain.firstMinutes,
      destination: chain.destination, operator: chain.operator }));
}
