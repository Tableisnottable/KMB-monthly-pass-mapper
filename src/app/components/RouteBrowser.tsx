'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type * as Leaflet from 'leaflet';
import { transportFetch } from '../../browser/transportClient';
import { LegArrivalBoard } from './LegArrivalBoard';
import { copy, routeBadgeStyle, type PlannerLocale } from './plannerUi';
import { operatorName } from '../../data/transportOperators';
import { routeLineColours, routeLineStyles } from './routeColours';
import { PlannerIcon } from './PlannerIcon';
import { RouteBusMarkers } from './RouteBusMarkers';
import type { LiveDeparture } from '../../data/networkTimetable';
import { hongKongTimeLabel } from '../../engine/journeyTime';
import { DevicePreview } from './DevicePreview';

import { routePatternLabel, routeStopLeg, type RoutePattern, type RouteRow } from './routeLookup';

export function RouteBrowser() {
  const [locale, setLocale] = useState<PlannerLocale>('zh');
  const [query, setQuery] = useState(''), [matches, setMatches] = useState<RouteRow[]>([]);
  const [route, setRoute] = useState<RouteRow | null>(null), [patterns, setPatterns] = useState<RoutePattern[]>([]);
  const [patternId, setPatternId] = useState(''), [stopIndex, setStopIndex] = useState(0);
  const [selectedTrip, setSelectedTrip] = useState<{ board: number; departure: LiveDeparture; key: string } | null>(null);
  const [tripProgress, setTripProgress] = useState<{ position: number; time: string; source: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const nextLocale: PlannerLocale = p.get('lang') === 'en' ? 'en' : 'zh';
    const initialQuery = p.get('q') ?? '';
    const initialRouteId = p.get('route') ?? '';
    setLocale(nextLocale);
    setQuery(initialQuery);
    if (initialRouteId) {
      const controller = new AbortController();
      active.current = controller;
      setLoading(true);
      transportFetch('/api/network?' + new URLSearchParams({ resource: 'route-map', group: '1', route: initialRouteId, lang: nextLocale }), { signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error();
          const payload = await response.json() as { route?: { id: string; operator: string; number: string; mode: string }; patterns?: RoutePattern[] };
          if (controller.signal.aborted || !payload.route || !payload.patterns?.length) return;
          const label = payload.route.number;
          setRoute({ id: payload.route.id, operator: payload.route.operator, number: payload.route.number, nameTc: label, nameEn: label, mode: payload.route.mode });
          setPatterns(payload.patterns);
          setPatternId(payload.patterns[0].id);
          setStopIndex(0);
        })
        .catch(() => {})
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }
    return () => active.current?.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (!query.trim()) { setMatches([]); setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const response = await transportFetch('/api/network?' + new URLSearchParams({ resource: 'routes', group: '1', mode: 'BUS', q: query, limit: '80' }), { signal: controller.signal });
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (!controller.signal.aborted) { setMatches(payload.data); setError(''); }
      } catch { if (!controller.signal.aborted) setError(copy(locale, '搜尋失敗，請重試', 'Search failed. Please retry.')); }
      finally { if (!controller.signal.aborted) setSearching(false); }
    }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, locale]);
  async function choose(row: RouteRow) {
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    setLoading(true); setError(''); setRoute(row); setPatterns([]); setSelectedTrip(null); setTripProgress([]);
    try {
      const response = await transportFetch('/api/network?' + new URLSearchParams({ resource: 'route-map', group: '1', route: row.id, lang: locale }), { signal: controller.signal });
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (!controller.signal.aborted) { setPatterns(payload.patterns); setPatternId(payload.patterns[0]?.id ?? ''); setStopIndex(0); }
    } catch { if (!controller.signal.aborted) setError(copy(locale, '此路線暫無站序資料。', 'Stop details are unavailable for this route.')); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }
  useEffect(() => {
    setTripProgress([]);
    if (!selectedTrip || !patternId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ resource: 'trip-progress', pattern: patternId,
      board: String(selectedTrip.board), time: selectedTrip.departure.time });
    transportFetch('/api/network?' + params, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Trip progress unavailable');
        const payload = await response.json() as { data: { position: number; time: string; source: string }[] };
        if (!controller.signal.aborted) setTripProgress(payload.data);
      }).catch(() => { if (!controller.signal.aborted) setTripProgress([]); });
    return () => controller.abort();
  }, [selectedTrip, patternId]);
  const pattern = patterns.find(item => item.id === patternId), stop = pattern?.stops[stopIndex];
  const [primaryColour, secondaryColour] = routeLineColours(route?.operator ?? '', route?.number);
  const leg = route && pattern && stop ? routeStopLeg(route, pattern, stopIndex) : undefined;
  return <main className="route-browser" lang={locale === 'zh' ? 'zh-HK' : 'en'}>
    <header className="route-browser-header"><a href={locale === 'en' ? '/en' : '/'} aria-label={copy(locale, '返回規劃', 'Back to planner')}><PlannerIcon name="back" size={23} /></a>
      <h1>{copy(locale, '查路線', 'Bus routes')}</h1><DevicePreview locale={locale} />
      <a href={'/routes?lang=' + (locale === 'en' ? 'zh' : 'en')}>{locale === 'en' ? '中' : 'EN'}</a></header>
    <div className="route-browser-layout"><section className="route-browser-controls">
      <label className="route-number-search"><PlannerIcon name="bus" size={22} /><input aria-label={copy(locale, '巴士路線號碼', 'Bus route number')} autoComplete="off" value={query} placeholder={copy(locale, '輸入路線，例如 74X', 'Route number, e.g. 74X')} onChange={event => { setQuery(event.target.value); setRoute(null); setPatterns([]); }} /></label>
      {!route ? <div className="route-number-matches">{matches.map(row => <button type="button" key={row.id} onClick={() => void choose(row)}>
        <strong className="route-badge" style={routeBadgeStyle(row.operator, row.number)}>{row.number}</strong><span>{locale === 'en' ? row.nameEn : row.nameTc}<small>{operatorName(row.operator, locale)}</small></span><PlannerIcon name="chevron" size={17} /></button>)}
        {!query && <p>{copy(locale, '輸入號碼，查看方向、車站及到站時間。', 'Enter a number for directions, stops and arrivals.')}</p>}
        {searching && <p role="status">{copy(locale, '搜尋中…', 'Searching…')}</p>}
        {!!query && !matches.length && !error && !searching && <p>{copy(locale, '暫無相符路線', 'No matching route')}</p>}</div> : <>
        <div className="route-browser-heading"><strong className="route-badge" style={routeBadgeStyle(route.operator, route.number)}>{route.number}</strong><span>{operatorName(route.operator, locale)}</span><button type="button" onClick={() => setRoute(null)}>{copy(locale, '更換', 'Change')}</button></div>
        <label className="route-direction"><span>{copy(locale, '方向', 'Direction')}</span><select value={patternId} onChange={event => { setPatternId(event.target.value); setStopIndex(0); setSelectedTrip(null); }}>{patterns.map(item => <option key={item.id} value={item.id}>{routePatternLabel(item, locale)}</option>)}</select></label>
        <a className="route-timetable-link" href={'/timetables?' + new URLSearchParams({ route: pattern?.routeId ?? route.id, pattern: patternId, lang: locale,
          ...(stop ? { stop: stop.id, position: String(stopIndex) } : {}) })}>{copy(locale, '全日時間表', 'Full-day timetable')} →</a>
        {selectedTrip && <div className="route-selected-trip" role="status">
          <strong>{copy(locale, '已選班次', 'Selected departure')} · {hongKongTimeLabel(selectedTrip.departure.time)}</strong>
          <span>{selectedTrip.departure.timingType === 'LIVE' ? copy(locale, '營辦商即時預測', 'Operator live prediction') : copy(locale, '時間表班次', 'Timetable departure')}</span>
          <button type="button" onClick={() => { setSelectedTrip(null); setTripProgress([]); }}>{copy(locale, '清除', 'Clear')}</button>
          {tripProgress.length > 0 && <small>{copy(locale, '下游站時間以所選班次及時間表車程推算', 'Downstream times are estimated from this departure and published run times')}</small>}
        </div>}
        <ol className="route-browser-stops" role="list" style={{
          '--stop-line': primaryColour, '--stop-line-secondary': secondaryColour ?? primaryColour,
        } as CSSProperties}>{pattern?.stops.map((item, i) => <li data-stop-index={i} key={item.id + ':' + i}>
          <button className="route-stop-button" type="button" aria-expanded={i === stopIndex} onClick={() => setStopIndex(i === stopIndex ? -1 : i)}>
            <span className="route-stop-number">{i + 1}</span>
            <span className="route-stop-details">
              <strong>{item.name}</strong>
              {tripProgress.find(progress => progress.position === i) && <small className="route-stop-projected-time">
                {hongKongTimeLabel(tripProgress.find(progress => progress.position === i)!.time)} · {i === selectedTrip?.board
                  ? copy(locale, '所選班次', 'Selected') : copy(locale, '推算', 'Est.')}
              </small>}
              {item.boarding && i < pattern.stops.length - 1 && <small>{item.fareStatus === 'UNAVAILABLE'
                ? copy(locale, '票價待查', 'Fare unavailable')
                : copy(locale, '車資 ', 'Fare ') + 'HK$' + item.fare.toFixed(1) + (item.fareStatus === 'FULL_FARE' ? copy(locale, ' 上限', ' maximum') : '')}</small>}
            </span>
            <PlannerIcon name="chevron" size={16} />
          </button>
          {i === stopIndex && leg && <LegArrivalBoard key={pattern.id + ':' + i} leg={{ ...leg, selectedDepartureKey: selectedTrip?.board === i ? selectedTrip.key : undefined }} locale={locale} laterConnection={false}
            routeStop={item.boarding && i < pattern.stops.length - 1 ? 'departure' : 'arrival'}
            onSelectDeparture={(departure, key) => { setSelectedTrip({ board: i, departure, key }); setTripProgress([]); }} />}
        </li>)}</ol>
      </>}
      {loading && <p role="status">{copy(locale, '載入中…', 'Loading…')}</p>}{error && <p role="alert">{error}</p>}
    </section><RouteBrowserMap pattern={pattern} selected={stopIndex} route={route} onStop={index => { setStopIndex(index); requestAnimationFrame(() => document.querySelector('[data-stop-index="' + index + '"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }} locale={locale} /></div>
  </main>;
}

function RouteBrowserMap({ pattern, selected, route, onStop, locale }: { pattern?: RoutePattern; selected: number; route: RouteRow | null; onStop: (index: number) => void; locale: PlannerLocale }) {
  const container = useRef<HTMLDivElement>(null), map = useRef<Leaflet.Map | null>(null);
  const callback = useRef(onStop); callback.current = onStop;
  const selectionMarker = useRef<Leaflet.CircleMarker | null>(null);
  const [ready, setReady] = useState(false), [message, setMessage] = useState('');
  const [shape, setShape] = useState<{ pattern: string; paths: [number, number][][] }>();
  useEffect(() => {
    let disposed = false; let observer: ResizeObserver | undefined;
    import('leaflet').then(L => {
      if (disposed || !container.current) return;
      map.current = L.map(container.current).setView([22.33, 114.16], 12);
      const light = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 20, subdomains: 'abcd',
        attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
      }).addTo(map.current);
      let lightLoaded = false, lightErrors = 0;
      light.on('tileload', () => { lightLoaded = true; });
      light.on('tileerror', () => {
        lightErrors += 1;
        if (!lightLoaded && lightErrors >= 3 && map.current) {
          light.remove();
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map.current);
        }
      });
      observer = new ResizeObserver(() => map.current?.invalidateSize()); observer.observe(container.current); setReady(true);
    });
    return () => { disposed = true; observer?.disconnect(); map.current?.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    if (!ready || !map.current || !pattern || !route) return;
    const controller = new AbortController(), current = map.current;
    let layer: Leaflet.LayerGroup | undefined;
    import('leaflet').then(async L => {
      if (controller.signal.aborted) return;
      layer = L.layerGroup().addTo(current);
      const [colour] = routeLineColours(route.operator, route.number);
      pattern.stops.forEach((stop, index) => {
        const label = document.createElement('span'); label.textContent = `${index + 1}. ${stop.name}`;
        const number = document.createElement('span'); number.textContent = String(index + 1);
        number.style.borderColor = colour;
        L.marker([stop.lat, stop.lng], { title: label.textContent, alt: label.textContent,
          icon: L.divIcon({ className: 'route-numbered-map-stop', html: number, iconSize: [24, 24], iconAnchor: [12, 12] }),
        }).bindTooltip(label).on('click', () => callback.current(index)).addTo(layer!);
      });
      current.fitBounds(L.latLngBounds(pattern.stops.map(stop => [stop.lat, stop.lng])), { padding: [30, 30], maxZoom: 15 });
      try {
        const response = await transportFetch('/api/network?' + new URLSearchParams({ resource: 'route-shape', pattern: pattern.id }), { signal: controller.signal });
        if (!response.ok) throw new Error(); const geometry = await response.json();
        if (controller.signal.aborted) return;
        if (geometry.source === 'UNAVAILABLE') throw new Error();
        setShape({ pattern: pattern.id, paths: geometry.paths });
        for (const path of geometry.paths) {
          L.polyline(path, { color: '#fff', weight: 9, interactive: false }).addTo(layer!);
          for (const style of routeLineStyles(route.operator, route.number)) L.polyline(path, { ...style, interactive: false }).addTo(layer!);
        }
        setMessage('');
      } catch { if (!controller.signal.aborted) {
        setShape({ pattern: pattern.id, paths: [] });
        setMessage(copy(locale, '部分路線線形暫不可用', 'Some route geometry is unavailable'));
      } }
    });
    return () => { controller.abort(); layer?.remove(); };
  }, [ready, pattern, route, locale]);
  useEffect(() => {
    const stop = pattern?.stops[selected]; if (!ready || !stop || !map.current) return;
    let disposed = false;
    map.current.panTo([stop.lat, stop.lng]);
    import('leaflet').then(L => { if (disposed || !map.current) return; selectionMarker.current?.remove(); selectionMarker.current = L.circleMarker([stop.lat, stop.lng], { radius: 9, color: '#fff', weight: 3, fillColor: '#1686ce', fillOpacity: 1, interactive: false }).addTo(map.current); });
    return () => { disposed = true; selectionMarker.current?.remove(); };
  }, [ready, pattern, selected]);
  return <section className="route-browser-map" aria-label={copy(locale, '路線地圖', 'Route map')}><div ref={container} />
    {ready && map.current && pattern && route?.mode === 'BUS' && <RouteBusMarkers key={pattern.id + ':' + locale} map={map.current}
      patternId={pattern.id} stops={pattern.stops} paths={shape?.pattern === pattern.id ? shape.paths : undefined}
      operator={route.operator} number={route.number} locale={locale} onStop={onStop} />}
    {message && <p role="status">{message}</p>}
  </section>;
}
