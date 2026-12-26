'use client';

import { transportFetch as fetch } from '../../browser/transportClient';

import { useEffect, useRef, useState } from 'react';
import { PlannerIcon } from './PlannerIcon';
import { copy, modeIcon, modeLabel, routeBadgeStyle, routeSignColours, type PlannerLocale } from './plannerUi';
import { operatorName } from '../../data/transportOperators';
import { hongKongTimeLabel } from '../../engine/journeyTime';
import { isNonOperatingDeparture } from '../../domain/departureType';
import { DepartureBadge } from './DepartureBadge';
import type { LiveDeparture } from '../../data/networkTimetable';
import { JointArrivalBoard } from './JointArrivalBoard';
import { groupStationDepartures } from './jointArrivals';
import { useAutoRefresh } from './useAutoRefresh';
import { RefreshStatus } from './RefreshStatus';
import { LegArrivalBoard } from './LegArrivalBoard';
import { routePatternLabel, routeStopLeg, type RoutePattern, type RouteRow } from './routeLookup';
import { readEtaSnapshot, writeEtaSnapshot } from '../../browser/etaSnapshotCache';
import { readPinnedStops, togglePinnedStop } from '../../browser/pinnedStops';

interface Stop { id: string; nameTc: string; nameEn: string; mode: string; lat?: number; lng?: number }
interface Departure extends Pick<LiveDeparture, 'scheduleMatch' | 'addedReason' | 'changedReason' | 'departureType' | 'timingType' | 'timetableTime' | 'deviationMinutes' | 'comparisonBasis' | 'timetableEstimate' | 'projectedArrival'> { id: string; operator: string; networkOperator?: string; number: string; mode: string; destination: string;
  minutes: number | null; time: string | null; routeId: string; patternId: string; stopId: string; remark?: string;
  publishedHeadwayMinutes?: number;
  status: 'LIVE' | 'TIMETABLE' | 'UNVERIFIED' | 'NO_UPCOMING' }

export function LiveTransitSearch({ locale = 'zh' }: { locale?: PlannerLocale }) {
  const [query, setQuery] = useState('');
  const [stops, setStops] = useState<Stop[]>([]);
  const [routes, setRoutes] = useState<RouteRow[]>([]);
  const [route, setRoute] = useState<RouteRow | null>(null);
  const [selected, setSelected] = useState<Stop | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setPinnedIds(readPinnedStops().map(item => item.id));
    sync();
    window.addEventListener('transit-compass:pinned-stops-changed', sync);
    return () => window.removeEventListener('transit-compass:pinned-stops-changed', sync);
  }, []);
  const [departures, setDepartures] = useState<Departure[]>([]);
  const [snapshotAt, setSnapshotAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function search() {
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    setLoading(true); setSelected(null); setDepartures([]); setSnapshotAt(null); setMessage('');
    setRoute(null); setRoutes([]); setStops([]);
    const term = query.trim();
    try {
      if (/^[a-z]*\d+[a-z]*$/i.test(term)) {
        const params = new URLSearchParams({ resource: 'routes', exact: '1', group: '1', limit: '100', q: term });
        const response = await fetch('/api/network?' + params, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const payload = await response.json() as { data: RouteRow[] };
        if (active.current !== controller || controller.signal.aborted) return;
        if (payload.data.length) { setRoutes(payload.data); return; }
      }
      const response = await fetch('/api/network?resource=stops&limit=12&q=' + encodeURIComponent(term), { signal: controller.signal });
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (active.current !== controller) return;
      setStops(payload.data);
      if (!payload.data.length) setMessage(copy(locale, '找不到路線或車站。', 'No matching routes or stops.'));
    } catch { if (!controller.signal.aborted) setMessage(copy(locale, '搜尋失敗，請再試一次。', 'Search failed. Please try again.')); }
    finally { if (active.current === controller) setLoading(false); }
  }
  function choose(stop: Stop) {
    active.current?.abort(); setLoading(false);
    const key = `stop:${stop.id}:${locale}`;
    const snapshot = readEtaSnapshot<Departure[]>(key);
    const elapsedMinutes = snapshot ? Math.max(0, (Date.now() - snapshot.savedAt) / 60_000) : 0;
    setSelected(stop);
    setDepartures(snapshot?.data.map(row => ({ ...row, minutes: row.minutes === null ? null : Math.max(0, Math.ceil(row.minutes - elapsedMinutes)) })) ?? []);
    setSnapshotAt(snapshot?.savedAt ?? null);
    setMessage('');
  }
  const polling = useAutoRefresh(selected ? selected.id + ':' + locale : '', async signal => {
    const response = await fetch('/api/network?resource=departures&lang=' + locale + '&stop=' + encodeURIComponent(selected!.id), { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Departures unavailable');
    const payload = await response.json();
    if (!signal.aborted) {
      setDepartures(payload.data);
      setSnapshotAt(writeEtaSnapshot(`stop:${selected!.id}:${locale}`, payload.data));
      setMessage(payload.data.length ? '' : copy(locale, '時間表內暫無即將開出的班次。', 'No upcoming departures in the published timetable.'));
    }
  });
  return <div className="station-lookup">
    <form className="station-search" onSubmit={event => { event.preventDefault(); void search(); }}>
      <input aria-label={copy(locale, '路線號碼或車站', 'Route number or stop')} value={query} placeholder={copy(locale, '例如 38、中環、梅窩', 'Try 38, Central or Mui Wo')}
        onChange={event => setQuery(event.target.value)} />
      <button type="submit" disabled={loading || !query.trim()}>{copy(locale, '搜尋', 'Search')}</button>
    </form>
    {route ? <RouteArrivals key={route.id + ':' + locale} route={route} locale={locale} onBack={() => setRoute(null)} />
      : !selected ? <div className="station-matches">{routes.map(row => <button type="button" key={row.id} onClick={() => setRoute(row)}>
        <strong className="route-badge" style={routeBadgeStyle(row.operator, row.number)}>{row.number}</strong>
        <span>{locale === 'en' ? row.nameEn : row.nameTc}<small>{operatorName(row.operator, locale)}</small></span>
        <PlannerIcon name="chevron" size={14} />
      </button>)}{stops.map(stop => <button type="button" key={stop.id} onClick={() => void choose(stop)}>
      <PlannerIcon name={modeIcon(stop.mode)} size={19} /><span>{locale === 'en' ? stop.nameEn : stop.nameTc}<small>{locale === 'en' ? stop.nameTc : stop.nameEn}</small></span><PlannerIcon name="chevron" size={14} />
    </button>)}</div> : <>
      <button type="button" className="all-results-button" onClick={() => { active.current?.abort(); setLoading(false); setSelected(null); setMessage(''); }}>{copy(locale, '← 所有站點', '← All stops')}</button>
      <div className="station-selected-heading">
        <h3>{locale === 'en' ? selected.nameEn : selected.nameTc}</h3>
        {typeof selected.lat === 'number' && typeof selected.lng === 'number' && (
          <button type="button" className={'map-pin-star-button' + (pinnedIds.includes(selected.id) ? ' is-pinned' : '')}
            aria-pressed={pinnedIds.includes(selected.id)}
            aria-label={pinnedIds.includes(selected.id) ? copy(locale, '取消收藏車站', 'Unpin stop') : copy(locale, '收藏車站', 'Save stop')}
            onClick={() => togglePinnedStop({
              id: selected.id,
              name: locale === 'en' ? selected.nameEn || selected.nameTc : selected.nameTc || selected.nameEn,
              mode: selected.mode,
              lat: selected.lat!,
              lng: selected.lng!,
            })}>
            {pinnedIds.includes(selected.id) ? '★' : '☆'}
          </button>
        )}
      </div>
      {snapshotAt !== null && (!polling.updatedAt || polling.failed || polling.loading) && <p className="eta-cache-note" role="status">{polling.loading
        ? copy(locale, `顯示此裝置上次資料 · ${Math.max(0, Math.floor((Date.now() - snapshotAt) / 1000))} 秒前，正在更新`, `Showing saved arrivals · ${Math.max(0, Math.floor((Date.now() - snapshotAt) / 1000))}s ago, updating`)
        : polling.failed ? copy(locale, '顯示此裝置上次資料 · 即時更新失敗', 'Showing saved arrivals · live refresh failed')
          : !polling.updatedAt ? copy(locale, '顯示此裝置上次資料', 'Showing saved arrivals') : ''}</p>}
      <div className="station-departures">{groupStationDepartures(departures).map(group => {
        const row = group.first, displayOperator = group.jointOperator ?? row.operator;
        return <div key={group.id}>
        <span className="route-badge route-stop-plate" title={operatorName(displayOperator, locale) + (routeSignColours(displayOperator, row.number).verified ? '' : ' · ' + copy(locale, '公司顏色未核實', 'Company colour not verified'))} style={routeBadgeStyle(displayOperator, row.number)}><span className="route-badge-icon"><PlannerIcon name={modeIcon(row.mode)} size={18} /></span><strong>{row.number || modeLabel(row.mode, locale)}</strong></span>
        <span>{row.destination}<small>{operatorName(displayOperator, locale)} · {isNonOperatingDeparture(row) ? <DepartureBadge departure={row} locale={locale} /> : row.status === 'NO_UPCOMING' ? copy(locale, '暫無已公布班次', 'No upcoming published service') : row.status === 'UNVERIFIED' ? copy(locale, '服務未能核實', 'Service unverified') : <DepartureBadge departure={row} locale={locale} />}</small>
          <a className="departure-timetable-link" href={'/timetables?' + new URLSearchParams({ lang: locale, route: row.routeId, pattern: row.patternId, stop: row.stopId })}>{copy(locale, '完整班次時間表', 'Full timetable')}</a></span>
        <strong>{row.status === 'NO_UPCOMING' ? '—' : row.minutes === null ? '—' : row.minutes + ' min'}{row.time && <small>{hongKongTimeLabel(row.time)} HKT</small>}</strong>
        <JointArrivalBoard operator={group.jointOperator ?? row.networkOperator ?? row.operator} routeNumber={row.number}
          stopName={locale === 'en' ? selected.nameEn : selected.nameTc} locale={locale}
          historyQuery={{ route: row.routeId, pattern: row.patternId, stop: row.stopId }}
          cancellations={group.rows.filter(item => isNonOperatingDeparture(item)).map(item => ({ departureType: item.departureType === 'MISSED' ? 'MISSED' : 'CANCELLED', operator: item.operator, remark: item.remark ?? '', time: item.time ?? undefined }))}
          departures={group.rows.flatMap(item => !isNonOperatingDeparture(item) && (item.status === 'LIVE' || item.status === 'TIMETABLE') && item.time !== null && item.minutes !== null
            ? [{ time: item.time, minutes: item.minutes, operator: item.operator, remark: item.remark,
                timetableTime: item.timetableTime, deviationMinutes: item.deviationMinutes, comparisonBasis: item.comparisonBasis, timetableEstimate: item.timetableEstimate, projectedArrival: item.projectedArrival,
                scheduleMatch: item.scheduleMatch, addedReason: item.addedReason, changedReason: item.changedReason, timingType: item.timingType ?? (item.status === 'TIMETABLE' ? 'SCHEDULED' : 'LIVE'), departureType: item.departureType ?? (item.status === 'TIMETABLE' ? 'SCHEDULED' : undefined) }] : [])} scheduledTime={row.status === 'TIMETABLE' ? row.time ?? undefined : undefined} />
      </div>;
      })}</div>
      <button type="button" className="all-results-button" disabled={polling.loading} onClick={polling.refresh}>{polling.loading ? copy(locale, '更新中…', 'Updating…') : copy(locale, '更新班次', 'Refresh departures')}</button>
      <RefreshStatus {...polling} locale={locale} />
    </>}
    {(loading || polling.loading) && <p role="status">{copy(locale, '正在載入…', 'Loading…')}</p>}
    {message && <p role="status">{message}</p>}
    <p className="station-data-note"><a href={'/timetables?lang=' + locale}>{copy(locale, '時間表', 'Timetables')}</a> · <a href="/coverage">{copy(locale, '資料來源', 'Coverage')}</a></p>
  </div>;
}

function RouteArrivals({ route, locale, onBack }: { route: RouteRow; locale: PlannerLocale; onBack: () => void }) {
  const [patterns, setPatterns] = useState<RoutePattern[]>([]);
  const [patternId, setPatternId] = useState('');
  const [stopIndex, setStopIndex] = useState(-1);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ resource: 'route-map', group: '1', route: route.id, lang: locale });
    fetch('/api/network?' + params, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const payload = await response.json() as { patterns: RoutePattern[] };
      if (controller.signal.aborted) return;
      setPatterns(payload.patterns);
      setPatternId(payload.patterns[0]?.id ?? '');
      setStatus(payload.patterns.length ? 'ready' : 'error');
    }).catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => controller.abort();
  }, [route.id, locale]);

  const pattern = patterns.find(item => item.id === patternId);
  const stop = pattern?.stops[stopIndex];
  return <>
    <button type="button" className="all-results-button" onClick={onBack}>{copy(locale, '← 路線結果', '← Routes')}</button>
    <h3><span className="route-badge" style={routeBadgeStyle(route.operator, route.number)}>{route.number}</span> {operatorName(route.operator, locale)}</h3>
    {status === 'loading' && <p role="status">{copy(locale, '正在載入…', 'Loading…')}</p>}
    {status === 'error' && <p role="status">{copy(locale, '此路線暫無站序資料。', 'Stop details are unavailable for this route.')}</p>}
    {pattern && <div className="station-route-selectors">
      <label className="route-direction"><span>{copy(locale, '方向', 'Direction')}</span>
        <select value={patternId} onChange={event => { setPatternId(event.target.value); setStopIndex(-1); }}>
          {patterns.map(item => <option key={item.id} value={item.id}>{routePatternLabel(item, locale)}</option>)}
        </select>
      </label>
      <label className="route-direction"><span>{copy(locale, '車站', 'Stop')}</span>
        <select value={stopIndex} onChange={event => setStopIndex(Number(event.target.value))}>
          <option value={-1} disabled>{copy(locale, '選擇車站', 'Choose a stop')}</option>
          {pattern.stops.map((item, index) => <option key={index} value={index}>{index + 1}. {item.name}</option>)}
        </select>
      </label>
    </div>}
    {pattern && stop && <LegArrivalBoard key={pattern.id + ':' + stopIndex} leg={routeStopLeg(route, pattern, stopIndex)}
      locale={locale} laterConnection={false} routeStop={stop.boarding ? 'departure' : 'arrival'} />}
  </>;
}
