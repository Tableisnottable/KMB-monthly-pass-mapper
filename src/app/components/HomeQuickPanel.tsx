'use client';

import { useEffect, useState } from 'react';
import type { PlaceResult } from './PlaceAutocomplete';
import { readPinnedStops, togglePinnedStop, type PinnedStop } from '../../browser/pinnedStops';
import { readRecentPlaces } from './recentPlaces';
import { PlannerIcon } from './PlannerIcon';
import { copy, modeIcon, type PlannerLocale } from './plannerUi';
import type { MapPickLabel, MapPickTarget } from './JourneyMap';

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

      {pinned.length === 0 && recents.length === 0 && (
        <p className="home-quick-tip">
          {copy(locale, '撳地圖上任何港鐵／巴士站，即刻睇到站時間或按 ☆ 收藏。', 'Tap any station pin on the map to see live arrivals or tap ☆ to save it.')}
        </p>
      )}
    </div>
  );
}
