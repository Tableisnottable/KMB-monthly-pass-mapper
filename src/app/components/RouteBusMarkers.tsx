'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import { transportFetch } from '../../browser/transportClient';
import { buildBusTrack, estimatedBusPoint, advanceEstimatedBus } from '../../domain/busMap';
import { copy, type PlannerLocale } from './plannerUi';
import { routeBadgeStyle } from './routeColours';
import { useAutoRefresh } from './useAutoRefresh';

type Coordinate = [number, number];
interface MapStop { lat: number; lng: number; name?: string }
interface EstimatedBus { id: string; position: number; nextStop: number; minutesToNextStop: number; segmentMinutes: number; destination?: string; operator?: string }

export function RouteBusMarkers({ map, patternId, stops, paths, operator, number, locale, onStop }: {
  map: Leaflet.Map; patternId: string; stops: MapStop[]; paths?: Coordinate[][];
  operator: string; number: string; locale: PlannerLocale; onStop: (index: number) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [buses, setBuses] = useState<EstimatedBus[]>([]);
  const [receivedAt, setReceivedAt] = useState(0);
  const [observedAt, setObservedAt] = useState(0);
  const [clock, setClock] = useState(Date.now);
  const markers = useRef(new Map<string, Leaflet.Marker>());
  const control = useRef<HTMLElement>(null);
  const callback = useRef(onStop); callback.current = onStop;
  const track = useMemo(() => paths ? buildBusTrack(paths, stops.map(stop => [stop.lat, stop.lng])) : null, [paths, stops]);
  const polling = useAutoRefresh(enabled ? patternId : '', async signal => {
    const response = await transportFetch('/api/network?' + new URLSearchParams({ resource: 'route-vehicles', pattern: patternId }), { signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Bus ETA estimates unavailable');
    const payload = await response.json() as { data: EstimatedBus[]; meta: { source: string; observedAt: string | null; fetchedAt: string } };
    if (!signal.aborted) {
      const observation = Date.parse(payload.meta?.observedAt ?? '');
      const fetched = Date.parse(payload.meta?.fetchedAt ?? '');
      const valid = payload.meta?.source === 'STOP_ETA_ESTIMATE' && Number.isFinite(observation)
        && Number.isFinite(fetched) && Math.abs(Date.now() - observation) <= 120_000;
      setBuses(valid ? payload.data : []); setObservedAt(valid ? observation : 0);
      setReceivedAt(valid ? fetched : Date.now()); setClock(Date.now());
    }
  }, operator.includes('CTB') ? 60_000 : 30_000);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') setClock(Date.now()); }, 5000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  useEffect(() => {
    let disposed = false;
    import('leaflet').then(L => { if (!disposed && control.current) L.DomEvent.disableClickPropagation(control.current); });
    const current = markers.current;
    return () => { disposed = true; current.forEach(marker => marker.remove()); current.clear(); };
  }, [map]);

  const positions = useMemo(() => enabled && track && clock - observedAt <= 120_000 ? buses.flatMap(bus => {
    const elapsed = Math.max(0, (clock - receivedAt) / 60_000);
    const position = advanceEstimatedBus(bus, elapsed);
    const point = estimatedBusPoint(position, track);
    return point ? [{ bus, point, minutesToNextStop: Math.max(0, bus.minutesToNextStop - elapsed) }] : [];
  }) : [], [enabled, track, buses, clock, receivedAt, observedAt]);

  useEffect(() => {
    let disposed = false;
    import('leaflet').then(L => {
      if (disposed) return;
      const current = markers.current, visible = new Set(positions.map(row => row.bus.id + ':' + (row.bus.operator ?? '')));
      for (const [id, marker] of Array.from(current)) if (!visible.has(id)) { marker.remove(); current.delete(id); }
      for (const row of positions) {
        const id = row.bus.id + ':' + (row.bus.operator ?? '');
        let marker = current.get(id);
        if (!marker) {
          const icon = document.createElement('span'); icon.className = 'route-map-bus-icon';
          const company = row.bus.operator ?? operator.split('+')[0];
          const style = routeBadgeStyle(company, number);
          icon.style.backgroundColor = style.backgroundColor; icon.style.color = style.color;
          if (style.backgroundImage) icon.style.backgroundImage = style.backgroundImage;
          icon.innerHTML = '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="3" width="14" height="16" rx="3"/><path d="M5 11h14M8 19v2m8-2v2M8 15h1m6 0h1M9 6h6"/></svg>';
          const label = document.createElement('strong'); label.textContent = number; icon.append(label);
          const eta = document.createElement('small'); eta.textContent = Math.max(0, Math.ceil(row.minutesToNextStop)) + '′'; icon.append(eta);
          marker = L.marker(row.point, { icon: L.divIcon({ html: icon, className: 'route-map-bus', iconSize: [64, 38], iconAnchor: [32, 19] }),
            zIndexOffset: 500, title: number + ' · ' + copy(locale, '按沿線即時到站時間推算，並非 GPS', 'Estimated from live stop arrivals, not GPS') }).addTo(map);
          current.set(id, marker);
        }
        marker.setLatLng(row.point);
        const countdown = marker.getElement()?.querySelector('small');
        if (countdown) countdown.textContent = Math.max(0, Math.ceil(row.minutesToNextStop)) + '′';
        const popup = document.createElement('section'); popup.className = 'route-map-bus-popup';
        const heading = document.createElement('strong'); heading.textContent = number + ' · ' + copy(locale, '位置推算', 'Estimated position');
        const eta = document.createElement('p'); eta.textContent = copy(locale, '到 ', 'To ') + (stops[row.bus.nextStop]?.name ?? '') + ' · ' + Math.max(0, Math.ceil(row.minutesToNextStop)) + copy(locale, ' 分鐘', ' min');
        const next = document.createElement('button'); next.type = 'button'; next.textContent = copy(locale, '查看下一站', 'Show next stop'); next.onclick = () => callback.current(row.bus.nextStop);
        const note = document.createElement('small'); note.textContent = copy(locale, '依沿線即時到站預測推算，非 GPS 定位', 'Estimated from live stop ETAs, not GPS');
        popup.append(heading, eta, next, note);
        if (marker.getPopup()) marker.setPopupContent(popup); else marker.bindPopup(popup);
      }
    });
    return () => { disposed = true; };
  }, [map, positions, operator, number, stops, locale]);

  return <aside ref={control} className="route-bus-control" aria-label={copy(locale, '巴士位置', 'Bus positions')}>
    <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />{copy(locale, '顯示巴士', 'Show buses')}</label>
    {enabled && <small role="status">{polling.failed ? copy(locale, '即時到站暫不可用', 'Live arrivals unavailable')
      : !paths ? copy(locale, '載入路線…', 'Loading route…') : !track ? copy(locale, '路線位置暫不可用', 'Route positions unavailable')
      : polling.loading && !receivedAt ? copy(locale, '載入即時到站…', 'Loading live arrivals…')
      : positions.length ? copy(locale, `${positions.length} 輛 · 到站推算`, `${positions.length} buses · ETA estimates`)
      : copy(locale, '暫無可連接的沿線預測', 'No linkable stop predictions right now')}
      <span>{copy(locale, '推算位置，並非 GPS', 'Estimated position, not GPS')}</span></small>}
  </aside>;
}
