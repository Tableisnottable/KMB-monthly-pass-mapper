'use client';

import { transportFetch as fetch } from '../../browser/transportClient';

import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import type { ScoredRoute } from '../../engine/UpgradedScoringEngine';
import type { PlaceResult } from './PlaceAutocomplete';
import { copy, locationVias, legOperator, routeBadgeStyle, routeColor, type JourneyField, type JourneyLocations, type PlannerLocale } from './plannerUi';
import { PlannerIcon } from './PlannerIcon';
import type { TravelOption } from '../../domain/travelOptions';
import { routeLineStyles } from './routeColours';
import { useLiveLocation } from './useLiveLocation';
import { appendJourneyVias } from '../../domain/journeyVia';
import type { RoutePreferences } from '../../domain/routePreferences';
import { readPinnedStops, togglePinnedStop, type PinnedStop } from '../../browser/pinnedStops';
import { readEtaSnapshot, writeEtaSnapshot } from '../../browser/etaSnapshotCache';

type MapState = { map: Leaflet.Map; L: typeof Leaflet; routeLayer: Leaflet.LayerGroup; locationLayer: Leaflet.LayerGroup; stopsLayer: Leaflet.LayerGroup; tileLayer?: Leaflet.TileLayer };
type NearbyStop = { id: string; name: string; lat: number; lng: number; mode: string };
type QuickDeparture = { number?: string; operator?: string; destination?: string; destinationTc?: string; destinationEn?: string; minutes: number | null; status: string; time: string | null };
const nearbyModeLabel = (mode: string, locale: PlannerLocale) =>
  mode === 'SUBWAY' ? copy(locale, '港鐵站', 'MTR station')
  : mode === 'LIGHT_RAIL' ? copy(locale, '輕鐵站', 'Light Rail stop')
  : mode === 'FERRY' ? copy(locale, '渡輪碼頭', 'Ferry pier')
  : mode === 'TRAM' ? copy(locale, '電車站', 'Tram stop')
  : mode === 'CABLE_CAR' ? copy(locale, '纜車站', 'Peak Tram station')
  : mode === 'MINIBUS' ? copy(locale, '小巴站', 'Minibus stop')
  : copy(locale, '巴士站', 'Bus stop');
const nearbyModeBadge = (mode: string) =>
  mode === 'SUBWAY' ? 'M'
  : mode === 'LIGHT_RAIL' ? 'L'
  : mode === 'FERRY' ? 'F'
  : mode === 'TRAM' ? 'T'
  : mode === 'CABLE_CAR' ? 'P'
  : '';
type BasemapStyle = 'light' | 'street';
const createBasemap = (L: typeof Leaflet, style: BasemapStyle) =>
  style === 'light'
    ? L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 20,
        subdomains: 'abcd',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
const fitPadding = (element: HTMLDivElement | null): Leaflet.PointTuple => [
  Math.min(55, (element?.clientWidth ?? 550) * .1), Math.min(55, (element?.clientHeight ?? 550) * .12),
];

export type MapPickTarget = JourneyField | 'new-via';
export type MapPickLabel = { name: string; address: string; stopId?: string; stopMode?: string };
export function JourneyMap({ route, travel, places, onPick, locale, preferences, followPosition, navigating = false, pickTarget, onCancelPick, focusStop, onFocusStopHandled }: {
  route?: ScoredRoute; travel?: TravelOption; places: JourneyLocations; locale: PlannerLocale; preferences?: RoutePreferences;
  onPick: (lat: number, lng: number, target?: MapPickTarget, label?: MapPickLabel) => void;
  followPosition?: GeolocationPosition | null; navigating?: boolean; pickTarget?: JourneyField | null; onCancelPick?: () => void;
  focusStop?: PinnedStop | null; onFocusStopHandled?: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const state = useRef<MapState | null>(null);
  const journeyBounds = useRef<Leaflet.LatLngBounds | null>(null);
  const { origin, destination } = places;
  const onMapPick = useRef(onPick);
  useEffect(() => { onMapPick.current = onPick; }, [onPick]);
  const [ready, setReady] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ lat: number; lng: number; label?: MapPickLabel } | null>(null);
  const [pinEtaOpen, setPinEtaOpen] = useState(false);
  const [pinEtaLoading, setPinEtaLoading] = useState(false);
  const [pinEtaError, setPinEtaError] = useState(false);
  const [pinEtas, setPinEtas] = useState<QuickDeparture[]>([]);
  const [pinEtaSaved, setPinEtaSaved] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const pinEtaAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    const sync = () => setPinnedIds(readPinnedStops().map(item => item.id));
    sync();
    window.addEventListener('transit-compass:pinned-stops-changed', sync);
    return () => window.removeEventListener('transit-compass:pinned-stops-changed', sync);
  }, []);
  useEffect(() => {
    pinEtaAbort.current?.abort();
    setPinEtaOpen(false);
    setPinEtaLoading(false);
    setPinEtaError(false);
    setPinEtas([]);
    setPinEtaSaved(false);
    return () => pinEtaAbort.current?.abort();
  }, [pendingPin?.lat, pendingPin?.lng, pendingPin?.label?.stopId]);
  async function loadPinEtas(stopId: string, forceOpen = false) {
    if (!forceOpen && pinEtaOpen && pinEtas.length) { setPinEtaOpen(false); return; }
    pinEtaAbort.current?.abort();
    const controller = new AbortController();
    pinEtaAbort.current = controller;
    setPinEtaOpen(true);
    setPinEtaError(false);
    const cacheKey = `pin:${stopId}:${locale}`;
    const cached = readEtaSnapshot<QuickDeparture[]>(cacheKey);
    if (cached?.data.length) {
      const elapsed = Math.max(0, Date.now() - cached.savedAt) / 60_000;
      setPinEtas(cached.data.map(row => ({
        ...row,
        minutes: row.minutes !== null ? Math.max(0, Math.ceil(row.minutes - elapsed)) : null,
      })));
      setPinEtaSaved(true);
    } else {
      setPinEtaSaved(false);
    }
    setPinEtaLoading(true);
    try {
      const response = await fetch('/api/network?' + new URLSearchParams({ resource: 'departures', stop: stopId, lang: locale }), { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Departures unavailable');
      const payload = await response.json() as { data?: QuickDeparture[] };
      if (controller.signal.aborted) return;
      const rows = (payload.data ?? [])
        .filter(row => row.minutes !== null && Number.isFinite(row.minutes) && row.minutes >= 0 && (row.status === 'LIVE' || row.status === 'TIMETABLE'))
        .sort((a, b) => (a.minutes ?? 999) - (b.minutes ?? 999));
      const seen = new Set<string>();
      const uniqueRows = rows.filter(row => {
        const key = `${row.number ?? ''}:${row.destination ?? ''}:${Math.round(row.minutes ?? 0)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, 6);
      setPinEtas(uniqueRows);
      setPinEtaSaved(false);
      writeEtaSnapshot(cacheKey, uniqueRows);
    } catch {
      if (!controller.signal.aborted && !cached?.data.length) setPinEtaError(true);
    } finally {
      if (!controller.signal.aborted) setPinEtaLoading(false);
    }
  }
  useEffect(() => {
    if (!focusStop || !ready || !state.current || navigating) return;
    state.current.map.setView([focusStop.lat, focusStop.lng], 16, { animate: true });
    setPendingPin({
      lat: focusStop.lat,
      lng: focusStop.lng,
      label: { name: focusStop.name, address: nearbyModeLabel(focusStop.mode, locale), stopId: focusStop.id, stopMode: focusStop.mode },
    });
    window.setTimeout(() => void loadPinEtas(focusStop.id, true), 0);
    onFocusStopHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusStop, ready, navigating]);
  const closePicker = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setPendingPin(null);
    if (pickTarget) closePicker.current?.focus();
  }, [pickTarget]);
  const navigationActive = useRef(navigating);
  useEffect(() => { navigationActive.current = navigating; if (navigating) setPendingPin(null); }, [navigating]);
  const [message, setMessage] = useState('');
  const [tileError, setTileError] = useState(false);
  const [basemap, setBasemap] = useState<BasemapStyle>('light');
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const gps = useLiveLocation(gpsEnabled && !navigating);
  const position = navigating ? followPosition : gps.position;
  const gpsCentered = useRef(false);
  const navigationCentered = useRef(false);
  useEffect(() => { if (!navigating) navigationCentered.current = false; }, [navigating]);
  useEffect(() => { if (origin?.type === 'location') setGpsEnabled(true); }, [origin?.id, origin?.type]);
  const [geometryStatus, setGeometryStatus] = useState<'loading' | 'ready' | 'partial' | 'error'>('loading');
  const [estimatedRoad, setEstimatedRoad] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let resize: ResizeObserver | undefined;
    import('leaflet').then(L => {
      if (cancelled || !container.current) return;
      const map = L.map(container.current, { zoomControl: false, scrollWheelZoom: true }).setView([22.303, 114.164], 14);
      map.on('click', (event: Leaflet.LeafletMouseEvent) => {
        if (!navigationActive.current) setPendingPin({ lat: event.latlng.lat, lng: event.latlng.lng });
      });
      const tiles = createBasemap(L, 'light').addTo(map);
      let lightErrors = 0;
      let lightLoaded = false;
      tiles.on('tileload', () => { lightLoaded = true; setTileError(false); });
      tiles.on('tileerror', () => {
        lightErrors += 1;
        if (!lightLoaded && lightErrors >= 3) {
          setBasemap('street');
        } else {
          setTileError(true);
        }
      });
      L.control.zoom({ position: 'bottomright' }).addTo(map);
      state.current = { map, L, routeLayer: L.layerGroup().addTo(map), locationLayer: L.layerGroup().addTo(map), stopsLayer: L.layerGroup().addTo(map), tileLayer: tiles };
      resize = new ResizeObserver(() => {
        map.invalidateSize();
        if (!navigationCentered.current && journeyBounds.current && container.current?.clientWidth && container.current.clientHeight) {
          map.fitBounds(journeyBounds.current, { padding: fitPadding(container.current), maxZoom: 15, animate: false });
        }
      });
      resize.observe(container.current);
      setReady(true);
    }).catch(() => setMessage(copy(locale, '地圖載入失敗，請重新整理。', 'The map could not load. Please refresh.')));
    return () => { cancelled = true; resize?.disconnect(); state.current?.map.remove(); state.current = null; };
    // Map creation happens once; subsequent language changes do not reset the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const current = state.current;
    if (!ready || !current) return;
    setTileError(false);
    current.tileLayer?.remove();
    const tiles = createBasemap(current.L, basemap).addTo(current.map);
    tiles.on('tileerror', () => setTileError(true));
    tiles.on('tileload', () => setTileError(false));
    current.tileLayer = tiles;
  }, [ready, basemap]);

  useEffect(() => {
    const current = state.current;
    if (!ready || !current) return;
    const { L, map, stopsLayer } = current;
    if (navigating) { stopsLayer.clearLayers(); return; }
    let controller: AbortController | null = null;
    let timer: number | undefined;
    const loadStops = () => {
      const zoom = map.getZoom();
      if (zoom < 13) { stopsLayer.clearLayers(); return; }
      const b = map.getBounds();
      controller?.abort();
      controller = new AbortController();
      const params = new URLSearchParams({
        resource: 'nearby-stops',
        south: String(b.getSouth()),
        north: String(b.getNorth()),
        west: String(b.getWest()),
        east: String(b.getEast()),
        zoom: String(zoom),
        lang: locale,
        limit: zoom >= 16 ? '90' : '45',
      });
      fetch('/api/network?' + params, { signal: controller.signal })
        .then(async response => response.ok ? response.json() as Promise<{ data?: NearbyStop[] }> : null)
        .then(payload => {
          if (!payload?.data || controller?.signal.aborted) return;
          stopsLayer.clearLayers();
          for (const stop of payload.data) {
            const code = nearbyModeBadge(stop.mode);
            const major = Boolean(code);
            const safeTitle = stop.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const marker = L.marker([stop.lat, stop.lng], {
              icon: L.divIcon({
                className: 'map-stop-pin-wrap',
                html: `<span class="map-stop-pin is-${stop.mode.toLowerCase()}" title="${safeTitle}">${code}</span>`,
                iconSize: major ? [22, 22] : [12, 12],
                iconAnchor: major ? [11, 11] : [6, 6],
              }),
              zIndexOffset: major ? 200 : 10,
            });
            marker.on('click', event => {
              L.DomEvent.stopPropagation(event);
              if (!navigationActive.current) {
                setPendingPin({
                  lat: stop.lat,
                  lng: stop.lng,
                  label: { name: stop.name, address: nearbyModeLabel(stop.mode, locale), stopId: stop.id, stopMode: stop.mode },
                });
              }
            });
            marker.addTo(stopsLayer);
          }
        })
        .catch(() => { /* Nearby pins are an enhancement; map remains usable. */ });
    };
    const scheduleLoad = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(loadStops, 180);
    };
    loadStops();
    map.on('moveend', scheduleLoad);
    return () => {
      if (timer) window.clearTimeout(timer);
      controller?.abort();
      map.off('moveend', scheduleLoad);
    };
  }, [ready, locale, navigating]);

  useEffect(() => {
    if (!pendingPin || !ready || !state.current) return;
    const { lat, lng } = pendingPin, { L, map } = state.current;
    const marker = L.marker([lat, lng], { icon: L.divIcon({ className: 'map-pending-pin', html: '<span>●</span>', iconSize: [32, 42], iconAnchor: [16, 38] }), interactive: false }).addTo(map);
    if (pendingPin.label?.name) {
      const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPendingPin(null); };
      document.addEventListener('keydown', escape);
      return () => { marker.remove(); document.removeEventListener('keydown', escape); };
    }
    const controller = new AbortController();
    void fetch('/api/place-label?' + new URLSearchParams({ lat: String(lat), lon: String(lng), lang: locale }), { signal: controller.signal })
      .then(async response => response.ok ? response.json() as Promise<MapPickLabel> : null)
      .then(label => { if (label?.name && !controller.signal.aborted) setPendingPin(current => current?.lat === lat && current?.lng === lng ? { ...current, label } : current); })
      .catch(() => {});
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setPendingPin(null); };
    document.addEventListener('keydown', escape);
    return () => { controller.abort(); marker.remove(); document.removeEventListener('keydown', escape); };
  }, [ready, pendingPin?.lat, pendingPin?.lng, Boolean(pendingPin?.label?.name), locale]);

  useEffect(() => {
    const current = state.current;
    if (!ready || !current) return;
    const { L, map, routeLayer } = current;
    routeLayer.clearLayers();
    journeyBounds.current = null;
    const points: Leaflet.LatLngTuple[] = [];
    function point(lat?: number, lng?: number): Leaflet.LatLngTuple | null {
      return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
    }
    function mark(p: Leaflet.LatLngTuple, label: string, color: string) {
      const text = document.createElement('span'); text.textContent = label;
      L.circleMarker(p, { radius: 4, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1, interactive: false })
        .bindTooltip(text, { direction: 'top' }).addTo(routeLayer);
      points.push(p);
    }
    function flag(place: PlaceResult, label: string) {
      const p: Leaflet.LatLngTuple = [place.lat, place.lng];
      const text = document.createElement('span'); text.className = 'map-endpoint-flag'; text.textContent = label;
      const width = locale === 'zh' ? 60 : 46;
      L.marker(p, { icon: L.divIcon({ html: text, className: 'map-flag-icon', iconSize: [width, 39], iconAnchor: [width / 2, 39] }), interactive: false }).addTo(routeLayer);
      points.push(p);
    }
    if (route) {
      route.legs.forEach(leg => {
        const a = point(leg.originStop?.lat, leg.originStop?.lng);
        const b = point(leg.destinationStop?.lat, leg.destinationStop?.lng);
        if (!a || !b) return;
        mark(a, leg.originStop?.name ?? '', routeColor(legOperator(leg), leg.routeNumber));
        mark(b, leg.destinationStop?.name ?? '', routeColor(legOperator(leg), leg.routeNumber));
      });
    }
    if (origin) flag(origin, copy(locale, '起點', 'Start'));
    locationVias(places).forEach((via, i) => { if (via) flag(via, copy(locale, '途經', 'Via') + ' ' + (i + 1)); });
    if (destination) flag(destination, copy(locale, '目的地', 'End'));
    function fit() {
      if (points.length) {
        journeyBounds.current = L.latLngBounds(points);
        if (!navigationCentered.current && container.current?.clientWidth && container.current.clientHeight) map.fitBounds(journeyBounds.current, { padding: fitPadding(container.current), maxZoom: 15 });
      }
    }
    fit();
    if (travel) {
      const color = travel.mode === 'taxi' ? '#b77d00' : travel.mode === 'drive' ? '#4a59a4' : travel.mode === 'cycle' ? '#197daf' : '#72827d';
      for (const path of travel.paths) {
        L.polyline(path, { color: '#fff', weight: 8, interactive: false }).addTo(routeLayer);
        L.polyline(path, { color, weight: 4, dashArray: travel.mode === 'walk' ? '5 7' : undefined, interactive: false }).addTo(routeLayer);
        points.push(...path);
      }
      fit(); return;
    }
    if (!route || !origin || !destination) return;
    const controller = new AbortController();
    setGeometryStatus('loading');
    setEstimatedRoad(false);
    const params = new URLSearchParams({ fromLat: String(origin.lat), fromLon: String(origin.lng), toLat: String(destination.lat), toLon: String(destination.lng) });
    const markers = route.viaStops ?? (route.via && route.viaLegIndex !== undefined ? [{ stop: route.via, legIndex: route.viaLegIndex }] : []);
    appendJourneyVias(params, markers.map(m => ({ lat: m.stop.lat!, lng: m.stop.lng! })));
    markers.forEach(m => params.append('viaIndex', String(m.legIndex)));
    if (route.legs.every(l => l.mode === 'WALK')) {
      params.set('walk', 'true');
      if (preferences) params.set('preferences', JSON.stringify(preferences));
    }
    else params.set('legs', route.legs.map(l => l.mode === 'WALK' ? `w:${l.originStop!.lat}:${l.originStop!.lng}:${l.destinationStop!.lat}:${l.destinationStop!.lng}` : `${l.networkPattern}:${l.boardingIndex}:${l.alightingIndex}`).join(','));
    const timeout = window.setTimeout(() => { setGeometryStatus('error'); controller.abort(); }, 45000);
    fetch('/api/journey-geometry?' + params, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Geometry unavailable');
      const payload = await response.json() as { pieces: { legIndex: number; walk: boolean; paths: [number, number][][]; source: string }[]; missing: number };
      if (controller.signal.aborted) return;
      for (const piece of payload.pieces) {
        if (piece.source === 'UNAVAILABLE') continue;
        const leg = route!.legs[piece.legIndex];
        const color = piece.walk ? '#72827d' : routeColor(leg ? legOperator(leg) : '', leg?.routeNumber);
        for (const path of piece.paths) {
          if (path.length < 2 || path.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) continue;
          L.polyline(path, { color: '#fff', weight: piece.walk ? 6 : 9, opacity: .9, interactive: false }).addTo(routeLayer);
          if (piece.walk) L.polyline(path, { color, weight: 3, dashArray: '5 7', lineCap: 'round', interactive: false }).addTo(routeLayer);
          else for (const style of routeLineStyles(leg ? legOperator(leg) : '', leg?.routeNumber)) {
            L.polyline(path, { ...style, interactive: false }).addTo(routeLayer);
          }
          points.push(...path);
        }
      }
      setEstimatedRoad(payload.pieces.some(piece => piece.source === 'OSM_ROAD'));
      setGeometryStatus(payload.missing ? 'partial' : 'ready'); fit();
    }).catch(() => { if (!controller.signal.aborted) setGeometryStatus('error'); })
      .finally(() => window.clearTimeout(timeout));
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [ready, route, travel, origin, destination, places.vias, places.via, locale, preferences]);

  useEffect(() => {
    const current = state.current;
    if (!ready || !current) return;
    current.locationLayer.clearLayers();
    if (!position) return;
    const { latitude, longitude, accuracy } = position.coords;
    const point: Leaflet.LatLngTuple = [latitude, longitude];
    if (Number.isFinite(accuracy) && accuracy > 0) current.L.circle(point, { radius: Math.min(accuracy, 10000), color: '#3478e5', weight: 1, fillOpacity: .12, interactive: false }).addTo(current.locationLayer);
    current.L.circleMarker(point, { radius: 8, color: '#fff', weight: 3, fillColor: '#3478e5', fillOpacity: 1, interactive: false })
      .bindTooltip(copy(locale, '你的位置', 'Your live location')).addTo(current.locationLayer);
    if (navigating) {
      if (navigationCentered.current) current.map.panTo(point, { animate: false });
      else { current.map.setView(point, 16); navigationCentered.current = true; }
    } else if (!gpsCentered.current) {
      current.map.setView(point, 16);
      gpsCentered.current = true;
    }
  }, [ready, position, locale, navigating]);
  function locate() { gpsCentered.current = false; setGpsEnabled(value => !value); }

  const pickLabel = pickTarget === 'origin' ? copy(locale, '選擇起點', 'Choose start')
    : pickTarget === 'destination' ? copy(locale, '選擇目的地', 'Choose destination') : copy(locale, '選擇途經點', 'Choose via point');
  return <section className="journey-map" id="map" tabIndex={-1} role={pickTarget ? 'dialog' : undefined} aria-modal={pickTarget ? true : undefined}
    aria-label={pickTarget ? pickLabel : copy(locale, '行程地圖', 'Journey map')}
    onKeyDown={event => { if (pickTarget && event.key === 'Escape') { event.preventDefault(); onCancelPick?.(); } }}>
    <div className="map-canvas" ref={container} />
    {pickTarget && <div className="endpoint-map-bar">
      <button type="button" ref={closePicker} onClick={onCancelPick} aria-label={copy(locale, '取消地圖選點', 'Cancel map selection')}><PlannerIcon name="back" /></button>
      <div><strong>{pickLabel}</strong><small>{copy(locale, '點選地圖上的位置', 'Tap a location on the map')}</small></div>
    </div>}
    {pendingPin && !navigating && <div className="map-selection-sheet" aria-label={copy(locale, '使用所選地點', 'Use selected place')}>
      <header><div><strong>{pendingPin.label?.name ?? copy(locale, '地圖所選地點', 'Selected location')}</strong><small>{pendingPin.label?.address ?? copy(locale, '正在查找地點名稱…', 'Finding place name…')}</small></div>
        <button type="button" aria-label={copy(locale, '取消選點', 'Cancel map selection')} onClick={() => setPendingPin(null)}>×</button></header>
      <div>{(pickTarget ? [[pickTarget, '確認位置', 'Confirm location']] as const : [['origin', '設為起點', 'Start here'], ['destination', '設為目的地', 'Go here'], ['new-via', '加入途經點', 'Add via']] as const).map(([target, zh, en]) => <button type="button" key={target} onClick={() => {
        onMapPick.current(pendingPin.lat, pendingPin.lng, target, pendingPin.label); setPendingPin(null);
      }}>{copy(locale, zh, en)}</button>)}</div>
      {pendingPin.label?.stopId && !pickTarget && <div className="map-pin-eta-panel">
        <div className="map-pin-eta-actions">
          <button type="button" className="map-pin-eta-toggle" onClick={() => void loadPinEtas(pendingPin.label!.stopId!)}>
            <PlannerIcon name="clock" size={14} />{pinEtaOpen ? copy(locale, '收起即時班次', 'Hide live departures') : copy(locale, '查看即時班次', 'Live departures')}
          </button>
          <button type="button" className={'map-pin-star-button' + (pinnedIds.includes(pendingPin.label.stopId) ? ' is-pinned' : '')}
            aria-pressed={pinnedIds.includes(pendingPin.label.stopId)}
            aria-label={pinnedIds.includes(pendingPin.label.stopId) ? copy(locale, '取消收藏車站', 'Unpin stop') : copy(locale, '收藏車站', 'Save stop')}
            onClick={() => togglePinnedStop({
              id: pendingPin.label!.stopId!,
              name: pendingPin.label!.name,
              mode: pendingPin.label!.stopMode ?? 'BUS',
              lat: pendingPin.lat,
              lng: pendingPin.lng,
            })}>
            {pinnedIds.includes(pendingPin.label.stopId) ? '★' : '☆'}
          </button>
        </div>
        {pinEtaOpen && (
          <>
            {pinEtaSaved && pinEtaLoading && <p className="map-pin-eta-note" role="status">{copy(locale, '顯示上次紀錄，更新中…', 'Showing saved arrivals, updating…')}</p>}
            {pinEtaLoading && !pinEtas.length
              ? <p className="map-pin-eta-note" role="status">{copy(locale, '正在查詢到站時間…', 'Loading arrivals…')}</p>
              : pinEtaError ? <p className="map-pin-eta-note" role="status">{copy(locale, '暫時無法載入到站時間。', 'Could not load arrivals right now.')}</p>
              : pinEtas.length ? <ul className="map-pin-eta-list" aria-label={copy(locale, '最近班次', 'Next departures')}>
                {pinEtas.map((row, idx) => <li key={`${row.number ?? ''}:${row.time ?? ''}:${idx}`}>
                  <span className="map-pin-eta-route" style={row.operator ? routeBadgeStyle(row.operator, row.number) : undefined}>{row.number || nearbyModeBadge(pendingPin.label?.stopMode ?? '')}</span>
                  <span className="map-pin-eta-dest">{(locale === 'en' ? row.destinationEn || row.destination || row.destinationTc : row.destinationTc || row.destination || row.destinationEn) || ''}</span>
                  <strong className={row.status === 'LIVE' ? 'is-live' : ''}>{Math.max(0, Math.ceil(row.minutes ?? 0))} {copy(locale, '分', 'min')}</strong>
                </li>)}
              </ul> : <p className="map-pin-eta-note" role="status">{copy(locale, '暫無即將開出班次。', 'No upcoming departures right now.')}</p>}
          </>
        )}
      </div>}
    </div>}
    <div className="map-tools">{!navigating && <button className={'map-tool' + (gpsEnabled ? ' gps-active' : '')} onClick={locate} disabled={!ready} aria-pressed={gpsEnabled} aria-label={gpsEnabled ? copy(locale, '停止即時 GPS', 'Stop live GPS') : copy(locale, '顯示即時 GPS', 'Show live GPS')}><PlannerIcon name="locate" size={20} /></button>}
      <button type="button" className={'map-tool' + (basemap === 'street' ? ' is-active' : '')} disabled={!ready} onClick={() => setBasemap(value => value === 'light' ? 'street' : 'light')} title={basemap === 'light' ? copy(locale, '切換詳細街道圖', 'Switch to street map') : copy(locale, '切換簡潔淺色地圖', 'Switch to clean light map')} aria-label={basemap === 'light' ? copy(locale, '切換詳細街道圖', 'Switch to street map') : copy(locale, '切換簡潔淺色地圖', 'Switch to clean light map')}><PlannerIcon name="layers" size={19} /></button>
      <button className="map-tool" aria-label={copy(locale, '返回香港全境', 'Reset Hong Kong map')} onClick={() => state.current?.map.setView([22.303, 114.164], 14)}><PlannerIcon name="compass" size={20} /></button></div>
    {!ready && !message && <div className="map-loading"><span className="planner-spinner" />{copy(locale, '正在載入地圖…', 'Loading the map…')}</div>}
    {gpsEnabled && !navigating && <div className="map-gps-status" role="status">{gps.status === 'live' ? copy(locale, '即時 GPS · 精確度約 ', 'Live GPS · accuracy about ') + Math.round(gps.position?.coords.accuracy ?? 0) + ' m'
      : gps.status === 'denied' ? copy(locale, 'GPS 權限被拒，請在瀏覽器設定允許定位。', 'GPS permission denied. Allow location in browser settings.')
        : gps.status === 'unavailable' ? copy(locale, '暫時無法取得 GPS，請檢查定位設定。', 'GPS unavailable. Check your location settings.')
          : gps.status === 'paused' ? copy(locale, 'GPS 已暫停；返回 App 後恢復。', 'GPS paused; resumes when you return.') : copy(locale, '正在取得即時 GPS…', 'Finding live GPS…')}
      <small>{copy(locale, '只在此畫面顯示，不會上傳或儲存 GPS 軌跡；App 轉到背景時暫停。', 'Shown on this map only; no GPS trail is uploaded or saved. Pauses in the background.')}</small></div>}
    {(message || tileError) && <div className="map-message" role="status">{tileError ? copy(locale, '底圖暫時無法載入，路線仍可在左側查看。', 'Map tiles are unavailable. Your route details are still available.') : message}<button onClick={() => { setMessage(''); setTileError(false); }} aria-label={copy(locale, '關閉提示', 'Dismiss message')}><PlannerIcon name="close" size={14} /></button></div>}
    {travel && <div className="map-caption" role="status"><PlannerIcon name="info" size={12} /><span>{copy(locale, 'OpenStreetMap 路徑及時間估算 · 非即時交通', 'OpenStreetMap route and time estimates · not live traffic')}</span></div>}
    {!travel && route && <div className="map-caption" role="status"><PlannerIcon name="info" size={12} /><span>{geometryStatus === 'loading'
      ? copy(locale, '正在載入實際路徑…', 'Loading roads and tracks…')
      : geometryStatus === 'ready' ? estimatedRoad
        ? copy(locale, '部分道路路徑由 OpenStreetMap 估算', 'Some road paths are estimated using OpenStreetMap')
        : copy(locale, '運輸署道路線形 · OpenStreetMap 軌道及步行路徑', 'TD road alignments · OpenStreetMap tracks and footpaths')
        : copy(locale, '部分路徑暫未能載入；該段連線已隱藏。', 'Some paths are unavailable; those lines are hidden.')}</span></div>}
  </section>;
}
