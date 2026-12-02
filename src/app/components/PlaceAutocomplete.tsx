'use client';

import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { transportFetch } from '../../browser/transportClient';
import { copy, type PlannerLocale } from './plannerUi';
import { PlannerIcon } from './PlannerIcon';
import { readRecentPlaces, saveRecentPlace, type PlaceRegion } from './recentPlaces';

export interface PlaceResult {
  id: string;
  name: string;
  nameZh?: string; nameEn?: string;
  addressZh?: string; addressEn?: string;
  address: string;
  lat: number;
  lng: number;
  type: string;
  googleMapsUrl: string;
}

const placeDisplayName = (place: PlaceResult, locale: PlannerLocale) =>
  (locale === 'zh' ? place.nameZh : place.nameEn) || place.name;
const placeDisplayAddress = (place: PlaceResult, locale: PlannerLocale) =>
  (locale === 'zh' ? place.addressZh : place.addressEn) || place.address;

function appendPlaces(previous: PlaceResult[], incoming: PlaceResult[]) {
  const ids = new Set(previous.map(place => place.id));
  return [...previous, ...incoming.filter(place => {
    if (ids.has(place.id)) return false;
    ids.add(place.id);
    return true;
  })].slice(0, 20);
}

export function PlaceAutocomplete({ label, colorClass, onClear, onSelect, onOpen, onUseLocation, locating, selectedPlace, triggerRef, locale = 'zh', region = 'hk' }: {
  label: string;
  colorClass: string;
  onClear: () => void;
  onSelect: (place: PlaceResult) => void;
  onOpen: () => void;
  onUseLocation?: () => void;
  locating?: boolean;
  selectedPlace?: PlaceResult | null;
  triggerRef?: RefObject<HTMLButtonElement>;
  locale?: PlannerLocale;
  region?: PlaceRegion;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const onlineRequest = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [recent, setRecent] = useState<PlaceResult[]>([]);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [online, setOnline] = useState<'idle' | 'loading' | 'done' | 'failed'>('idle');
  const t = (zh: string, en: string) => copy(locale, zh, en);
  const query = value.trim();
  const showRecent = query.length < 2;
  const suggestions = showRecent ? recent : results;
  const placeholder = colorClass === 'via-label' ? t('途經哪裏？', 'Via where?')
    : colorClass === 'origin-label' ? t('由哪裏出發？', 'Where from?') : t('想去哪裏？', 'Where to?');
  const api = region === 'macau' ? '/api/macau?resource=places&lang=' + locale + '&' : '/api/places?lang=' + locale + '&';

  useEffect(() => {
    if (!open || query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await transportFetch(api + 'scope=local&q=' + encodeURIComponent(query), { signal: controller.signal });
        if (!response.ok) throw new Error('Local places unavailable');
        const { data } = await response.json() as { data?: PlaceResult[] };
        if (!controller.signal.aborted) {
          setResults(previous => appendPlaces(previous, data ?? []));
        }
      } catch { /* The full place search is still available. */ }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 150);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, open, query]);

  useEffect(() => {
    if (!open || query.length < 2 || region !== 'hk') return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await transportFetch(api + 'scope=official&q=' + encodeURIComponent(query), { signal: controller.signal });
        if (!response.ok) return;
        const { data } = await response.json() as { data?: PlaceResult[] };
        if (!controller.signal.aborted) setResults(previous => appendPlaces(previous, data ?? []));
      } catch { /* Local results and explicit online search still work. */ }
    }, 450);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [api, open, query, region]);

  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const panel = dialog.current;
    if (!viewport || !panel) return;
    const resize = () => panel.style.setProperty('--place-viewport-height', `${viewport.height}px`);
    resize();
    viewport.addEventListener('resize', resize);
    return () => { viewport.removeEventListener('resize', resize); panel.style.removeProperty('--place-viewport-height'); };
  }, [open]);

  useEffect(() => () => onlineRequest.current?.abort(), []);

  function openPicker() {
    if (!dialog.current || dialog.current.open) return;
    onOpen();
    setRecent(readRecentPlaces(region));
    setValue('');
    setResults([]);
    setActive(-1);
    setLoading(false);
    setOnline('idle');
    dialog.current.showModal();
    input.current?.focus();
    setOpen(true);
  }

  function closePicker() {
    onlineRequest.current?.abort();
    dialog.current?.close();
    setOpen(false);
  }

  function updateValue(text: string) {
    setValue(text);
    if (text.trim() === query) return;
    onlineRequest.current?.abort();
    setResults([]);
    setActive(-1);
    setOnline('idle');
    setLoading(text.trim().length >= 2);
  }

  function choose(place: PlaceResult) {
    saveRecentPlace(place, region);
    closePicker();
    onSelect(place);
  }

  async function searchOnline() {
    if (showRecent || online === 'loading') return;
    const controller = new AbortController();
    onlineRequest.current = controller;
    setOnline('loading');
    try {
      const response = await transportFetch(api + 'q=' + encodeURIComponent(query), { signal: controller.signal });
      if (!response.ok) throw new Error('Place lookup failed');
      const { data, meta } = await response.json() as { data?: PlaceResult[]; meta?: { geocoderUnavailable?: boolean } };
      if (!controller.signal.aborted) {
        setResults(previous => appendPlaces(previous, data ?? []));
        setOnline(meta?.geocoderUnavailable ? 'failed' : 'done');
      }
    } catch { if (!controller.signal.aborted) setOnline('failed'); }
  }

  function selectMap() {
    closePicker();
    const map = document.getElementById(region === 'macau' ? 'macau-map' : 'map');
    map?.focus({ preventScroll: true });
    map?.scrollIntoView({ block: 'nearest' });
  }

  return <div className="place-field">
    <button type="button" ref={triggerRef} className="place-input place-trigger" aria-haspopup="dialog" aria-controls={id + '-dialog'} onClick={openPicker}
      aria-label={selectedPlace ? label + ' · ' + placeDisplayName(selectedPlace, locale) : label + ' · ' + placeholder}>
      <span className={'field-label ' + colorClass}>{label}</span>
      <span className="place-trigger-value">
        <strong>{selectedPlace ? placeDisplayName(selectedPlace, locale) : placeholder}</strong>
        {selectedPlace?.address && <small>{placeDisplayAddress(selectedPlace, locale)}</small>}
      </span>
      <PlannerIcon name="chevron" size={16} />
    </button>
    <dialog ref={dialog} id={id + '-dialog'} className="place-picker" aria-labelledby={id + '-title'}
      onCancel={event => { event.preventDefault(); closePicker(); }}
      onClick={event => { if (event.target === event.currentTarget) closePicker(); }}>
      <div className="place-picker-content">
        <header className="place-picker-header">
          <button type="button" className="place-picker-back" onClick={closePicker} aria-label={t('返回', 'Back')}><PlannerIcon name="back" size={22} /></button>
          <h2 id={id + '-title'}>{label}</h2>
          <span className="place-picker-city">{region === 'macau' ? t('澳門', 'Macao') : t('香港', 'Hong Kong')}</span>
        </header>
        <div className="place-picker-search">
          <PlannerIcon name="search" size={20} />
          <input ref={input} type="search" role="combobox" aria-label={t('搜尋地點', 'Search places')} aria-autocomplete="list"
            aria-expanded={open && suggestions.length > 0} aria-controls={id + '-list'}
            aria-activedescendant={active >= 0 && suggestions[active] ? id + '-place-' + active : undefined}
            placeholder={t('搜尋地點、地址或車站', 'Search place, address or station')} value={value}
            autoComplete="off" maxLength={120} enterKeyHint="search" onChange={event => updateValue(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (!suggestions.length) return;
                const direction = event.key === 'ArrowDown' ? 1 : -1;
                const index = active < 0 ? (direction === 1 ? 0 : suggestions.length - 1) : (active + direction + suggestions.length) % suggestions.length;
                setActive(index);
                document.getElementById(id + '-place-' + index)?.scrollIntoView({ block: 'nearest' });
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                if (suggestions[active]) choose(suggestions[active]);
                else void searchOnline();
              }
            }} />
          {value && <button type="button" className="place-picker-back" onClick={() => { updateValue(''); input.current?.focus(); }}
            aria-label={t('清除搜尋', 'Clear search')}><PlannerIcon name="close" size={17} /></button>}
        </div>
        <div className="place-picker-actions">
          {onUseLocation && <button type="button" disabled={locating} onClick={() => { closePicker(); onUseLocation(); }}>
            <PlannerIcon name="locate" size={17} />{t('我的位置', 'My location')}</button>}
          <button type="button" onClick={selectMap}><PlannerIcon name="pin" size={17} />{t('地圖選點', 'Choose on map')}</button>
          {selectedPlace && <button type="button" onClick={() => { closePicker(); onClear(); }}>
            <PlannerIcon name="close" size={17} />{t('移除地點', 'Remove place')}</button>}
        </div>
        <div className="place-picker-results">
          {showRecent && recent.length > 0 && <p className="place-picker-caption">{t('最近地點', 'Recent places')}</p>}
          <div id={id + '-list'} role="listbox" aria-label={t('地點結果', 'Place results')} hidden={!suggestions.length}>
            {suggestions.map((place, index) => <button type="button" role="option" tabIndex={-1} id={id + '-place-' + index}
              aria-selected={active === index} key={place.id} className="place-picker-option"
              onMouseDown={event => event.preventDefault()} onClick={() => choose(place)}>
              <span className="place-result-icon"><PlannerIcon name={showRecent ? 'clock' : place.type === 'station' ? 'train'
                : place.type === 'bus_stop' ? 'bus' : place.type === 'ferry_terminal' ? 'ferry' : 'pin'} size={20} /></span>
              <span className="place-option-text"><strong>{placeDisplayName(place, locale)}</strong><small>{placeDisplayAddress(place, locale)}</small></span>
              <PlannerIcon name="chevron" size={16} />
            </button>)}
          </div>
          {!showRecent && <div className="place-picker-more">
            {online === 'failed' && <p role="status">{t('網上搜尋暫時無法使用', 'Online search is unavailable')}</p>}
            {online === 'done' && !loading && !results.length && <p role="status">{t('找不到地點', 'No matching places')}</p>}
            {loading && !results.length && <p role="status">{t('搜尋中…', 'Searching…')}</p>}
            {online !== 'done' && <button type="button" disabled={online === 'loading'} onClick={searchOnline}>
              <PlannerIcon name="search" size={18} />{online === 'loading' ? t('網上搜尋中…', 'Searching online…')
                : online === 'failed' ? t('重試網上搜尋', 'Retry online search')
                : results.length ? t('搜尋更多地點', 'Find more places') : t('搜尋地址或地標', 'Search for an address or landmark')}
            </button>}
          </div>}
        </div>
      </div>
    </dialog>
  </div>;
}
