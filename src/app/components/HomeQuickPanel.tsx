'use client';

import { useEffect, useMemo, useState } from 'react';
import type { PlaceResult } from './PlaceAutocomplete';
import { transportFetch } from '../../browser/transportClient';
import { readPinnedStops, togglePinnedStop, type PinnedStop } from '../../browser/pinnedStops';
import {
  ETA_SNAPSHOT_EVENT,
  fetchQuickStopDepartures,
  readPinnedEtaPreviews,
  stalePinnedStopIds,
  type PinnedEtaPreview,
} from '../../browser/quickDepartures';
import { readRecentPlaces } from './recentPlaces';
import { PlannerIcon } from './PlannerIcon';
import { copy, modeIcon, routeBadgeStyle, type PlannerLocale } from './plannerUi';
import type { MapPickLabel, MapPickTarget } from './JourneyMap';
import type { RouteRow } from './routeLookup';

type NearbyCandidate = { id: string; name: string; lat: number; lng: number; mode: string };

export function HomeQuickPanel({
  locale,
  onPickPlace,
  onQuickArrival,
}: {
  locale: PlannerLocale;
  onPickPlace: (lat: number, lng: number, target?: MapPickTarget, label?: MapPickLabel) => void;
  onQuickArrival?: (stop: PinnedStop) => void;
}) {
  const [pinned, setPinned] = useState<PinnedStop[]>([]);
  const [recents, setRecents] = useState<PlaceResult[]>([]);
  const [nearby, setNearby] = useState<NearbyCandidate[]>([]);
  const [nearbyStatus, setNearbyStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [nearbyMessage, setNearbyMessage] = useState('');
  const [routeQuery, setRouteQuery] = useState('');
  const [routeMatches, setRouteMatches] = useState<RouteRow[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);
  const [etaVersion, setEtaVersion] = useState(0);
  const pinnedRefreshKey = pinned.slice(0, 4).map(stop => stop.id).join('|');

  useEffect(() => {
    if (!pinnedRefreshKey) return;
    const targets = pinnedRefreshKey.split('|').filter(Boolean);
    let cancelled = false;
    let running = false;
    let batchController: AbortController | null = null;
    const refreshAll = async () => {
      if (cancelled || running || document.visibilityState === 'hidden' || !navigator.onLine) return;
      const stale = stalePinnedStopIds(targets, locale);
      if (!stale.length) return;
      running = true;
      const controller = new AbortController();
      batchController = controller;
      try {
        await Promise.allSettled(
          stale.map(stopId => fetchQuickStopDepartures(stopId, locale, controller.signal).catch(() => undefined)),
        );
      } finally {
        running = false;
        if (batchController === controller) batchController = null;
        if (!cancelled) setEtaVersion(v => v + 1);
      }
    };
    const resume = () => {
      if (document.visibilityState !== 'hidden' && navigator.onLine) {
        setEtaVersion(v => v + 1);
        void refreshAll();
      } else {
        batchController?.abort();
      }
    };
    void refreshAll();
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        setEtaVersion(v => v + 1);
        void refreshAll();
      }
    }, 30_000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('offline', resume);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', resume);
      batchController?.abort();
    };
  }, [pinnedRefreshKey, locale]);

  useEffect(() => {
    const trimmed = routeQuery.trim();
    if (!trimmed) { setRouteMatches([]); setRouteLoading(false); return; }
    const controller = new AbortController();
    setRouteLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await transportFetch('/api/network?' + new URLSearchParams({ resource: 'routes', group: '1', q: trimmed, limit: '6' }), { signal: controller.signal });
        if (!response.ok) throw new Error();
        const payload = await response.json() as { data?: RouteRow[] };
        if (!controller.signal.aborted) setRouteMatches((payload.data ?? []).slice(0, 6));
      } catch {
        if (!controller.signal.aborted) setRouteMatches([]);
      } finally {
        if (!controller.signal.aborted) setRouteLoading(false);
      }
    }, 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [routeQuery]);

  const pinnedPreviews = useMemo(() => {
    void etaVersion;
    const now = Date.now();
    const byId = new Map<string, PinnedEtaPreview[]>();
    for (const stop of pinned) {
      byId.set(stop.id, readPinnedEtaPreviews(stop.id, locale, now));
    }
    for (const stop of nearby) {
      if (!byId.has(stop.id)) {
        const preview = readPinnedEtaPreviews(stop.id, locale, now);
        if (preview.length) byId.set(stop.id, preview);
      }
    }
    return byId;
  }, [pinned, nearby, locale, etaVersion]);

  useEffect(() => {
    const sync = () => {
      setPinned(readPinnedStops());
      setRecents(readRecentPlaces('hk'));
    };
    const bumpEta = () => setEtaVersion(v => v + 1);
    sync();
    window.addEventListener('transit-compass:pinned-stops-changed', sync);
    window.addEventListener(ETA_SNAPSHOT_EVENT, bumpEta);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('transit-compass:pinned-stops-changed', sync);
      window.removeEventListener(ETA_SNAPSHOT_EVENT, bumpEta);
      window.removeEventListener('storage', sync);
    };
  }, []);

  function findNearby() {
    if (!navigator.geolocation) {
      setNearbyStatus('error');
      setNearbyMessage(copy(locale, '瀏覽器不支援定位。', 'Location is unavailable in this browser.'));
      return;
    }
    setNearbyStatus('loading');
    setNearbyMessage('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const { latitude: lat, longitude: lng } = coords;
      if (lat < 22.1 || lat > 22.6 || lng < 113.8 || lng > 114.5) {
        setNearbyStatus('error');
        setNearbyMessage(copy(locale, '目前位置不在香港範圍內。', 'Your current location is outside Hong Kong.'));
        return;
      }
      try {
        const delta = 0.0045;
        const params = new URLSearchParams({
          resource: 'nearby-stops',
          south: String(lat - delta),
          north: String(lat + delta),
          west: String(lng - delta),
          east: String(lng + delta),
          zoom: '16',
          lang: locale,
          limit: '10',
        });
        const response = await transportFetch('/api/network?' + params);
        if (!response.ok) throw new Error();
        const payload = await response.json() as { data?: NearbyCandidate[] };
        const rows = (payload.data ?? []).slice(0, 6);
        setNearby(rows);
        setNearbyStatus('idle');
        if (!rows.length) setNearbyMessage(copy(locale, '附近 500 米內未有車站。', 'No supported stops found within ~500m.'));
      } catch {
        setNearbyStatus('error');
        setNearbyMessage(copy(locale, '暫時無法載入附近車站。', 'Could not load nearby stops.'));
      }
    }, () => {
      setNearbyStatus('error');
      setNearbyMessage(copy(locale, '無法取得位置，請允許定位權限。', 'Could not get location. Allow location access.'));
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }

  return (
    <div className="home-quick-panel">
      <nav className="home-quick-grid" aria-label={copy(locale, '快速瀏覽', 'Quick browse')}>
        <a href={'/routes?lang=' + locale}>
          <span className="home-quick-icon is-bus"><PlannerIcon name="bus" size={18} /></span>
          <strong>{copy(locale, '巴士路線', 'Bus routes')}</strong>
        </a>
        <a href={'/timetables?mode=SUBWAY&lang=' + locale}>
          <span className="home-quick-icon is-mtr"><PlannerIcon name="train" size={18} /></span>
          <strong>{copy(locale, '港鐵班次', 'MTR')}</strong>
        </a>
        <a href={'/timetables?mode=FERRY&lang=' + locale}>
          <span className="home-quick-icon is-ferry"><PlannerIcon name="ferry" size={18} /></span>
          <strong>{copy(locale, '渡輪', 'Ferries')}</strong>
        </a>
        <a href={'/traffic?lang=' + locale}>
          <span className="home-quick-icon is-alerts"><PlannerIcon name="info" size={18} /></span>
          <strong>{copy(locale, '交通消息', 'Alerts')}</strong>
        </a>
      </nav>

      <div className="home-route-jump">
        <div className="home-route-search">
          <PlannerIcon name="search" size={16} />
          <input
            type="search"
            value={routeQuery}
            onChange={event => setRouteQuery(event.target.value)}
            aria-label={copy(locale, '快速查路線號碼', 'Quick route number search')}
            placeholder={copy(locale, '查巴士／港鐵路線，例如 74X、968', 'Jump to route, e.g. 74X, 968')}
            autoComplete="off"
          />
          {routeQuery && (
            <button type="button" onClick={() => setRouteQuery('')} aria-label={copy(locale, '清除', 'Clear')}>×</button>
          )}
        </div>
        {routeLoading && <p className="home-quick-note" role="status">{copy(locale, '搜尋中…', 'Searching…')}</p>}
        {!routeLoading && routeQuery.trim() && routeMatches.length === 0 && (
          <p className="home-quick-note" role="status">{copy(locale, '搵唔到相符路線。', 'No matching route.')}</p>
        )}
        {routeMatches.length > 0 && (
          <ul className="home-quick-list home-route-results">
            {routeMatches.map(item => (
              <li key={item.id}>
                <a
                  className="home-quick-item"
                  href={'/routes?' + new URLSearchParams({ lang: locale, q: item.number, route: item.id })}
                >
                  <strong className="home-route-pill" style={routeBadgeStyle(item.operator, item.number)}>{item.number}</strong>
                  <span className="home-quick-text">
                    <strong>{locale === 'en' ? item.nameEn : item.nameTc}</strong>
                  </span>
                  <PlannerIcon name="chevron" size={15} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      {pinned.length > 0 && (
        <section className="home-quick-section" aria-label={copy(locale, '收藏車站', 'Saved stops')}>
          <div className="home-quick-heading">
            <h3>{copy(locale, '收藏車站', 'Saved stops')}</h3>
            <span className="home-live-caption"><span className="live-pulse-dot" aria-hidden="true" />{copy(locale, '每 30 秒自動更新', 'Auto 30s')}</span>
          </div>
          <ul className="home-quick-list">
            {pinned.map(stop => {
              const preview = pinnedPreviews.get(stop.id) ?? [];
              return (
                <li key={stop.id}>
                  <button
                    type="button"
                    className="home-quick-item"
                    onClick={() => onQuickArrival?.(stop)}
                  >
                    <span className={'home-stop-dot is-' + stop.mode.toLowerCase()}>
                      <PlannerIcon name={modeIcon(stop.mode)} size={15} />
                    </span>
                    <span className="home-quick-text">
                      <strong>{stop.name}</strong>
                      {preview.length > 0 ? (
                        <span className="home-pinned-etas">
                          {preview.map((row, idx) => (
                            <span key={`${row.number}:${idx}`} className={row.live ? 'is-live' : ''}>
                              {row.number} · {row.minutes}{copy(locale, '分', 'm')}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <small>{copy(locale, '撳開即睇即時到站', 'Tap for live departures')}</small>
                      )}
                    </span>
                    <PlannerIcon name="chevron" size={15} />
                  </button>
                  <button
                    type="button"
                    className="home-unpin-button"
                    aria-label={copy(locale, '取消收藏 ' + stop.name, 'Unpin ' + stop.name)}
                    onClick={() => setPinned(togglePinnedStop(stop).stops)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {recents.length > 0 && (
        <section className="home-quick-section" aria-label={copy(locale, '最近地點', 'Recent places')}>
          <h3>{copy(locale, '最近地點', 'Recent places')}</h3>
          <ul className="home-quick-list">
            {recents.map(place => (
              <li key={place.id}>
                <button
                  type="button"
                  className="home-quick-item"
                  onClick={() => onPickPlace(place.lat, place.lng, 'destination', { name: place.name, address: place.address })}
                >
                  <span className="home-stop-dot is-recent"><PlannerIcon name="clock" size={14} /></span>
                  <span className="home-quick-text">
                    <strong>{place.name}</strong>
                    {place.address && <small>{place.address}</small>}
                  </span>
                  <span className="home-quick-tag">{copy(locale, '設目的地', 'Go')}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="home-quick-section" aria-label={copy(locale, '附近車站', 'Nearby stops')}>
        <div className="home-quick-heading">
          <h3>{copy(locale, '附近車站', 'Nearby stops')}</h3>
          <button type="button" className="home-nearby-button" disabled={nearbyStatus === 'loading'} onClick={findNearby}>
            <PlannerIcon name="locate" size={14} />
            {nearbyStatus === 'loading' ? copy(locale, '定位中…', 'Locating…') : nearby.length ? copy(locale, '重新定位', 'Refresh') : copy(locale, '顯示附近', 'Find nearby')}
          </button>
        </div>
        {nearbyMessage && <p className="home-quick-note" role="status">{nearbyMessage}</p>}
        {nearby.length > 0 && (
          <ul className="home-quick-list">
            {nearby.map(stop => {
              const isPinned = pinned.some(item => item.id === stop.id);
              const preview = pinnedPreviews.get(stop.id) ?? [];
              return (
                <li key={stop.id}>
                  <button
                    type="button"
                    className="home-quick-item"
                    onClick={() => onQuickArrival?.({ ...stop, savedAt: Date.now() })}
                  >
                    <span className={'home-stop-dot is-' + stop.mode.toLowerCase()}>
                      <PlannerIcon name={modeIcon(stop.mode)} size={15} />
                    </span>
                    <span className="home-quick-text">
                      <strong>{stop.name}</strong>
                      {preview.length > 0 ? (
                        <span className="home-pinned-etas">
                          {preview.map((row, idx) => (
                            <span key={`${row.number}:${idx}`} className={row.live ? 'is-live' : ''}>
                              {row.number} · {row.minutes}{copy(locale, '分', 'm')}
                            </span>
                          ))}
                        </span>
                      ) : (
                        <small>{copy(locale, '撳開即睇即時到站', 'Tap for live departures')}</small>
                      )}
                    </span>
                    <PlannerIcon name="chevron" size={15} />
                  </button>
                  <button
                    type="button"
                    className={'home-pin-button' + (isPinned ? ' is-pinned' : '')}
                    aria-pressed={isPinned}
                    aria-label={isPinned ? copy(locale, '取消收藏 ' + stop.name, 'Unpin ' + stop.name) : copy(locale, '收藏 ' + stop.name, 'Save ' + stop.name)}
                    onClick={() => setPinned(togglePinnedStop(stop).stops)}
                  >
                    {isPinned ? '★' : '☆'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {pinned.length === 0 && recents.length === 0 && nearby.length === 0 && (
        <p className="home-quick-tip">
          {copy(locale, '撳「顯示附近」或直接撳地圖上任何港鐵／巴士站，即刻睇到站時間或按 ☆ 收藏。', 'Tap "Find nearby" or any station pin on the map for live arrivals, or tap ☆ to save it.')}
        </p>
      )}
    </div>
  );
}
