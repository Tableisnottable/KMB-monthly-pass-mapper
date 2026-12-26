'use client';

import { useEffect, useState } from 'react';
import type { PlaceResult } from './PlaceAutocomplete';
import { transportFetch } from '../../browser/transportClient';
import { readPinnedStops, togglePinnedStop, type PinnedStop } from '../../browser/pinnedStops';
import { readRecentPlaces } from './recentPlaces';
import { PlannerIcon } from './PlannerIcon';
import { copy, modeIcon, type PlannerLocale } from './plannerUi';
import type { MapPickLabel, MapPickTarget } from './JourneyMap';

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

  useEffect(() => {
    const sync = () => {
      setPinned(readPinnedStops());
      setRecents(readRecentPlaces('hk'));
    };
    sync();
    window.addEventListener('transit-compass:pinned-stops-changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('transit-compass:pinned-stops-changed', sync);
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

      {pinned.length > 0 && (
        <section className="home-quick-section" aria-label={copy(locale, '收藏車站', 'Saved stops')}>
          <h3>{copy(locale, '收藏車站', 'Saved stops')}</h3>
          <ul className="home-quick-list">
            {pinned.map(stop => (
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
                    <small>{copy(locale, '撳開即睇即時到站', 'Tap for live departures')}</small>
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
            ))}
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
                      <small>{copy(locale, '撳開即睇即時到站', 'Tap for live departures')}</small>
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
