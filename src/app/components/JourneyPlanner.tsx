'use client';
import { DevicePreview } from './DevicePreview';

import { transportFetch as fetch } from '../../browser/transportClient';

import { useEffect, useRef, useState } from 'react';
import type { ScoredRoute } from '../../engine/UpgradedScoringEngine';
import type { PlaceResult } from './PlaceAutocomplete';
import { JourneyPlaceSearch } from './JourneyPlaceSearch';
import { PlannerBoard, type NavigationAlternatives } from './PlannerBoard';
import { PlannerIcon } from './PlannerIcon';
import { RegionSwitcher } from './RegionSwitcher';
import { LiveTransitSearch } from './LiveTransitSearch';
import { appendJourneyVias } from '../../domain/journeyVia';
import { copy, readyJourney, locationVias, type JourneyField, type JourneyLocations, type PlannerLocale } from './plannerUi';
import { type JourneyTimeSelection } from '../../engine/journeyTime';
import type { FareProfile } from '../../domain/journeyFares';
import { JourneyPreferences, defaultCompanies, type SettingsSection, type CompanyPreferences } from './JourneyPreferences';
import { DEFAULT_PREFERENCES, corridorIds, roadLevel, type RoutePreferences } from '../../domain/routePreferences';
import { DEFAULT_WEIGHTS, customWeights, type RouteWeights } from '../../engine/routeWeights';
import { RouteWeightSettings } from './RouteWeightSettings';
import { DEFAULT_CHANGE_MINUTES, defaultComparisons, defaultTransport, type ComparisonPreferences, type TransportPreferences } from '../../domain/transportSelection';
import { activeCity } from '../../domain/cities';
import { useAutoRefresh } from './useAutoRefresh';
import { DEFAULT_LIMITS, type JourneyLimits } from '../../domain/journeyLimits';
import { journeyMatchesEndpoints } from '../../domain/journeyEndpointMatch';
import { PaymentControl } from './PaymentControl';
import { passActive, paymentChoices, paymentProfile, readPaymentPreferences, type OwnedPass, type PaymentChoice } from '../../domain/payment';
import coverageSnapshot from '../../data/transport/manifest.json';
import { encodePlannerSession, PLANNER_SESSION_KEY, readPlannerSession } from './plannerSession';
import { ReleaseNotes } from './ReleaseNotes';
import type { MapPickLabel, MapPickTarget } from './JourneyMap';
import { withinRoutingArea } from '../../domain/routingArea';

interface JourneyMeta {
  source?: string;
  live?: boolean;
  candidates?: number;
  durationMs?: number;
  tooCloseToRide?: boolean;
  originUncovered?: boolean;
  destinationUncovered?: boolean;
}
type PlannerSettings = { companies: CompanyPreferences; transport: TransportPreferences; comparisons: ComparisonPreferences; preferences: RoutePreferences; changeMinutes: number; weights: RouteWeights; limits: JourneyLimits };
const defaultSettings = (): PlannerSettings => ({ companies: defaultCompanies(), transport: defaultTransport(), comparisons: defaultComparisons(), preferences: { ...DEFAULT_PREFERENCES }, changeMinutes: DEFAULT_CHANGE_MINUTES, weights: { ...DEFAULT_WEIGHTS }, limits: { ...DEFAULT_LIMITS } });

export function JourneyPlanner({ initialRoutes, locale = 'zh' }: { initialRoutes: ScoredRoute[]; locale?: PlannerLocale }) {
  const [routes, setRoutes] = useState(initialRoutes);
  const [searching, setSearching] = useState(false);
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<JourneyMeta | null>(null);
  const [searched, setSearched] = useState(false);
  const [time, setTime] = useState<JourneyTimeSelection>({ mode: 'now', value: '' });
  const [payment, setPayment] = useState<PaymentChoice>('adult-octopus');
  const [passes, setPasses] = useState<OwnedPass[]>([]);
  const [paymentLoaded, setPaymentLoaded] = useState(false);
  const [dataUpdateAvailable, setDataUpdateAvailable] = useState(false);
  const fareProfile: FareProfile = payment === 'kmb-pass' && !passes.some(pass => pass.id === 'kmb' && passActive(pass)) ? 'unverified' : paymentProfile(payment);
  const paymentRow = paymentChoices.find(row => row[0] === payment)!;
  const selectedFareLabel = copy(locale, paymentRow[1], paymentRow[2]);
  const [companies, setCompanies] = useState(defaultCompanies);
  const [transport, setTransport] = useState(defaultTransport);
  const [comparisons, setComparisons] = useState(defaultComparisons);
  const [preferences, setPreferences] = useState<RoutePreferences>({ ...DEFAULT_PREFERENCES });
  const [changeMinutes, setChangeMinutes] = useState(DEFAULT_CHANGE_MINUTES);
  const [weights, setWeights] = useState<RouteWeights>({ ...DEFAULT_WEIGHTS });
  const [limits, setLimits] = useState<JourneyLimits>({ ...DEFAULT_LIMITS });
  const [arrivalsOpen, setArrivalsOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [draft, setDraft] = useState<PlannerSettings>(defaultSettings);
  const [places, setPlaces] = useState<JourneyLocations>({ origin: null, destination: null });
  const [viaKeys, setViaKeys] = useState<string[]>([]);
  const nextViaKey = useRef(0);
  const [activeField, setActiveField] = useState<JourneyField>('origin');
  const [mapPickField, setMapPickField] = useState<JourneyField | null>(null);
  const [endpoints, setEndpoints] = useState<{ origin: PlaceResult; destination: PlaceResult; vias?: PlaceResult[] } | null>(null);
  const activeSearch = useRef<AbortController | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [restored, setRestored] = useState(false);
  const restoreSearch = useRef(false);
  useEffect(() => {
    try {
      const saved = readPlannerSession(localStorage.getItem(PLANNER_SESSION_KEY), defaultSettings());
      if (saved) {
        setPlaces(saved.places); setTime(saved.time);
        setCompanies(saved.settings.companies); setTransport(saved.settings.transport); setComparisons(saved.settings.comparisons);
        setPreferences(saved.settings.preferences); setWeights(saved.settings.weights); setLimits(saved.settings.limits); setChangeMinutes(saved.settings.changeMinutes);
        const keys = locationVias(saved.places).map(() => 'via-' + nextViaKey.current++); setViaKeys(keys);
        setActiveField(saved.places.origin ? 'destination' : 'origin');
        if (saved.searched && saved.places.origin && saved.places.destination && readyJourney(saved.places)) {
          setRoutes(saved.routes); setSearched(true); setRestored(true);
          setEndpoints({ origin: saved.places.origin, destination: saved.places.destination, vias: saved.places.vias?.filter((value): value is PlaceResult => Boolean(value)) });
          restoreSearch.current = true;
        }
      }
    } catch { /* The planner still works with storage disabled. */ }
    setSessionLoaded(true);
  }, []);
  useEffect(() => {
    if (!sessionLoaded) return;
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(PLANNER_SESSION_KEY, encodePlannerSession({ places, time, routes, searched,
        settings: { companies, transport, comparisons, preferences, changeMinutes, weights, limits } })); } catch { /* Storage may be full or blocked. */ }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [sessionLoaded, places, time, routes, searched, companies, transport, comparisons, preferences, changeMinutes, weights, limits]);
  useEffect(() => {
    if (!sessionLoaded || !restoreSearch.current || !places.origin || !places.destination) return;
    restoreSearch.current = false;
    void handleSearch(places.origin, places.destination, undefined, true).then(() => setRestored(false)).catch(() => {});
  }, [sessionLoaded]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void fetch('/api/journey?operation=warm&phase=preview').catch(() => {}); }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const arrivalsDialog = useRef<HTMLDialogElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const labelLookups = useRef(new Map<string, AbortController>());
  useEffect(() => () => activeSearch.current?.abort(), []);
  useEffect(() => { try { const saved = readPaymentPreferences(localStorage.getItem('compass-payment-v1')); setPayment(saved.payment); setPasses(saved.passes); } catch { /* Storage may be blocked. */ } setPaymentLoaded(true); }, []);
  useEffect(() => { if (paymentLoaded) try { localStorage.setItem('compass-payment-v1', JSON.stringify({ payment, passes })); } catch { /* Preferences still work for this session. */ } }, [payment, passes, paymentLoaded]);
  useEffect(() => () => { for (const controller of Array.from(labelLookups.current.values())) controller.abort(); }, []);
  useEffect(() => { if (menuOpen) menuDialog.current?.showModal(); else menuDialog.current?.close(); }, [menuOpen]);
  useEffect(() => { if (arrivalsOpen) arrivalsDialog.current?.showModal(); else arrivalsDialog.current?.close(); }, [arrivalsOpen]);
  useEffect(() => { if (settingsSection) { if (!settingsDialog.current?.open) settingsDialog.current?.showModal(); } else settingsDialog.current?.close(); }, [settingsSection]);

  function openSettings(section: SettingsSection) {
    setDraft({ companies: { ...companies }, transport: { ...transport }, comparisons: { ...comparisons }, preferences: { ...preferences }, changeMinutes, weights: { ...weights }, limits: { ...limits } });
    setSettingsSection(section);
  }
  function applySettings(value: typeof draft) {
    const changed = JSON.stringify(value) !== JSON.stringify({ companies, transport, comparisons, preferences, changeMinutes, weights, limits });
    setTransport(value.transport); setComparisons(value.comparisons);
    setCompanies(value.companies); setPreferences(value.preferences); setChangeMinutes(value.changeMinutes); setWeights(value.weights); setSettingsSection(null);
    setLimits(value.limits);
    if (changed) { resetJourney(); if (places.origin && places.destination && readyJourney(places)) void handleSearch(places.origin, places.destination, value); }
  }

  function resetJourney() {
    setRefining(false);
    activeSearch.current?.abort(); activeSearch.current = null;
    setSearching(false); setRoutes([]); setMeta(null); setSearched(false); setError(null); setEndpoints(null);
  }

  function journeyQuery(origin: PlaceResult, destination: PlaceResult, vias: PlaceResult[], searchTime: JourneyTimeSelection, applied: PlannerSettings) {
    const params = new URLSearchParams({ fromLat: String(origin.lat), fromLon: String(origin.lng), toLat: String(destination.lat), toLon: String(destination.lng), lang: locale });
    appendJourneyVias(params, vias);
    params.set('timeMode', searchTime.mode);
    params.set('operators', Object.entries(applied.companies).filter(([, level]) => level !== 'ban').map(([id]) => id).join(','));
    params.set('requiredOperators', Object.entries(applied.companies).filter(([, level]) => level === 'must').map(([id]) => id).join(','));
    params.set('modes', Object.entries(applied.transport).filter(([, level]) => level !== 'ban').map(([id]) => id).join(','));
    params.set('requiredModes', Object.entries(applied.transport).filter(([, level]) => level === 'must').map(([id]) => id).join(','));
    params.set('walkComparison', String(applied.comparisons.walk));
    params.set('weights', JSON.stringify(applied.weights));
    params.set('preferences', JSON.stringify(applied.preferences));
    params.set('changeMinutes', String(applied.changeMinutes));
    params.set('limits', JSON.stringify(applied.limits));
    if (searchTime.mode !== 'now') params.set('time', searchTime.value + ':00+08:00');
    return params;
  }

  async function handleSearch(origin: PlaceResult, destination: PlaceResult, applied = { companies, transport, comparisons, preferences, changeMinutes, weights, limits }, background = false, signal?: AbortSignal, vias: PlaceResult[] = locationVias(places).filter((p): p is PlaceResult => Boolean(p))) {
    if (background && activeSearch.current) return;
    activeSearch.current?.abort();
    const controller = new AbortController();
    activeSearch.current = controller;
    if (!background) { setSearching(true); setError(null); setRoutes([]); setMeta(null); setSearched(false); setEndpoints({ origin, destination, vias }); }
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true });
    const timeout = window.setTimeout(() => controller.abort(), 60_000);
    try {
      const params = journeyQuery(origin, destination, vias, time, applied);
      if (!background) {
        const previewParams = new URLSearchParams(params); previewParams.set('phase', 'preview');
        try {
          const firstResponse = await fetch('/api/journey?' + previewParams, { cache: 'no-store', signal: controller.signal });
          const first = await firstResponse.json() as { data?: ScoredRoute[]; meta?: JourneyMeta };
          if (activeSearch.current !== controller) return;
          const valid = first.data?.filter(route => journeyMatchesEndpoints(route, origin, destination)) ?? [];
          if (firstResponse.ok && valid.length) { setRoutes(valid); setMeta(first.meta ?? null); setSearched(true); setSearching(false); }
        } catch { if (controller.signal.aborted) return; }
        setRefining(true);
      }
      const response = await fetch('/api/journey?' + params, { cache: 'no-store', signal: controller.signal });
      const payload = await response.json() as { data?: ScoredRoute[]; meta?: JourneyMeta; error?: string };
      if (!response.ok || !Array.isArray(payload.data)) throw new Error(payload.error ?? copy(locale, '暫時無法搜尋行程。', 'Journey search is temporarily unavailable.'));
      if (activeSearch.current !== controller) return;
      const matchingRoutes = payload.data.filter(route => journeyMatchesEndpoints(route, origin, destination));
      setRoutes(matchingRoutes); setMeta(payload.meta ?? null); setSearched(true);
      if (payload.data.length && !matchingRoutes.length) throw new Error(copy(locale,
        '路線資料與所選地點不符，已停止顯示錯誤路線。請重新搜尋。',
        'The route data did not match your selected places, so it was hidden. Please search again.'));
    } catch (err) {
      if (activeSearch.current !== controller) return;
      if (background) throw err;
      setError(controller.signal.aborted
        ? copy(locale, '路線搜尋逾時，請再試一次。', 'Journey search timed out. Please try again.')
        : err instanceof Error ? err.message : copy(locale, '搜尋失敗，請再試一次。', 'Search failed. Please try again.'));
    } finally {
      window.clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      if (activeSearch.current === controller) { setSearching(false); setRefining(false); activeSearch.current = null; }
    }
  }

  async function replanFromPosition(position: GeolocationPosition, destination: PlaceResult, vias: PlaceResult[], signal: AbortSignal): Promise<NavigationAlternatives | null> {
    const { latitude: lat, longitude: lng } = position.coords;
    if (!withinRoutingArea(lat, lng)) throw new Error(copy(locale, '目前位置超出規劃範圍。', 'Your current location is outside the routing area.'));
    const origin: PlaceResult = { id: 'current-location', name: copy(locale, '我的位置', 'My location'), address: '', lat, lng, type: 'location', googleMapsUrl: '' };
    const now = { mode: 'now', value: '' } as const;
    if (signal.aborted) return null;
    activeSearch.current?.abort();
    const controller = new AbortController();
    activeSearch.current = controller;
    setRefining(false);
    setSearching(false);
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = window.setTimeout(cancel, 60_000);
    try {
      const params = journeyQuery(origin, destination, vias, now, { companies, transport, comparisons, preferences, changeMinutes, weights, limits });
      const response = await fetch('/api/journey?' + params, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error(copy(locale, '重新規劃失敗，請再試。', 'Could not replan. Try again.'));
      const payload = await response.json() as { data?: ScoredRoute[]; meta?: JourneyMeta };
      if (controller.signal.aborted || activeSearch.current !== controller) return null;
      const matchingRoutes = payload.data?.filter(route => journeyMatchesEndpoints(route, origin, destination)) ?? [];
      const available = matchingRoutes.filter(route => !route.legs.some(leg => leg.serviceEnded));
      if (!available.length) return null;
      const next = { origin, destination, vias };
      return { places: next, routes: available, apply: () => {
        setPlaces(next);
        setEndpoints(next);
        setViaKeys(vias.map(() => 'via-' + nextViaKey.current++));
        setTime(now);
        setRoutes(matchingRoutes);
        setMeta(payload.meta ?? null);
        setError(null);
        setSearched(true);
      } };
    } catch (error) {
      if (signal.aborted || activeSearch.current !== controller) return null;
      if (controller.signal.aborted) throw new Error(copy(locale, '重新規劃逾時，請再試。', 'Replanning timed out. Try again.'));
      throw error;
    } finally {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      if (activeSearch.current === controller) activeSearch.current = null;
    }
  }

  const refreshKey = searched && time.mode === 'now' && endpoints ? JSON.stringify([endpoints.origin.id, endpoints.vias?.map(p => p.id), endpoints.destination.id, companies, transport, comparisons, preferences, changeMinutes, weights, limits, locale]) : '';
  const journeyRefresh = useAutoRefresh(refreshKey, signal => handleSearch(endpoints!.origin, endpoints!.destination, undefined, true, signal, endpoints!.vias ?? []), 120_000, false);
  useAutoRefresh('source-version', async signal => {
    const response = await window.fetch('/api/sources', { signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Source version unavailable');
    const payload = await response.json();
    if (!signal.aborted && payload.coverage?.importedOn > coverageSnapshot.importedOn) setDataUpdateAvailable(true);
  }, 6 * 3600_000);

  function selectPlace(field: JourneyField, place: PlaceResult) {
    resetJourney();
    const index = field.startsWith('via:') ? Number(field.slice(4)) : -1;
    const next: JourneyLocations = index >= 0
      ? { ...places, vias: locationVias(places).map((value, i) => i === index ? place : value) }
      : { ...places, [field]: place };
    setPlaces(next);
    const pending = locationVias(next).findIndex(value => !value);
    setActiveField(pending >= 0 ? `via:${pending}` : 'destination');
    if (next.origin && next.destination && readyJourney(next)) void handleSearch(next.origin, next.destination, undefined, false, undefined, next.vias as PlaceResult[]);
  }

  function editPlace(field: JourneyField) {
    resetJourney();
    setPlaces(current => field.startsWith('via:')
      ? { ...current, vias: locationVias(current).map((value, i) => i === Number(field.slice(4)) ? null : value) }
      : { ...current, [field]: null });
    setActiveField(field);
  }

  async function resolveMapLabel(place: PlaceResult) {
    const controller = new AbortController(); labelLookups.current.set(place.id, controller);
    try {
      const response = await fetch('/api/place-label?' + new URLSearchParams({ lat: String(place.lat), lon: String(place.lng), lang: locale }), { signal: controller.signal });
      if (!response.ok) return;
      const data = await response.json() as { name: string; address: string };
      if (!data.name || controller.signal.aborted) return;
      const rename = (value: PlaceResult | null | undefined) => value?.id === place.id ? { ...value, name: data.name, address: data.address } : value;
      setPlaces(current => ({ ...current, origin: rename(current.origin)!, destination: rename(current.destination)!, vias: current.vias?.map(value => rename(value) ?? null) }));
      setEndpoints(current => current ? { origin: rename(current.origin)!, destination: rename(current.destination)!, vias: current.vias?.map(value => rename(value)!) } : current);
    } catch { /* Keep readable map-point labels when reverse lookup is offline. */ }
    finally { labelLookups.current.delete(place.id); }
  }

  function setWaypoints(vias: (PlaceResult | null)[], keys: string[], active: JourneyField) {
    resetJourney(); setViaKeys(keys);
    const next = { ...places, vias }; setPlaces(next); setActiveField(active);
    if (next.origin && next.destination && readyJourney(next)) void handleSearch(next.origin, next.destination, undefined, false, undefined, vias as PlaceResult[]);
  }

  function swap() {
    resetJourney();
    const next = { ...places, origin: places.destination, destination: places.origin, vias: [...locationVias(places)].reverse() };
    setPlaces(next); setViaKeys([...viaKeys].reverse());
    if (next.origin && next.destination && readyJourney(next)) void handleSearch(next.origin, next.destination, undefined, false, undefined, next.vias as PlaceResult[]);
  }

  function addVia() { setWaypoints([...locationVias(places), null], [...viaKeys, 'via-' + nextViaKey.current++], `via:${locationVias(places).length}`); }
  function removeVia(index: number) {
    setWaypoints(locationVias(places).filter((_, i) => i !== index), viaKeys.filter((_, i) => i !== index), 'destination');
  }
  function moveVia(index: number, direction: number) {
    const vias = [...locationVias(places)], keys = [...viaKeys], target = index + direction;
    if (target < 0 || target >= vias.length) return;
    [vias[index], vias[target]] = [vias[target], vias[index]];
    [keys[index], keys[target]] = [keys[target], keys[index]];
    setWaypoints(vias, keys, `via:${target}`);
  }

  function pickMapPoint(lat: number, lng: number, field: MapPickTarget = activeField, label?: MapPickLabel) {
    setMapPickField(null);
    const name = label?.name ?? (field === 'new-via' || field.startsWith('via:') ? copy(locale, '地圖所選途經點', 'Via selected on map') : field === 'origin' ? copy(locale, '地圖所選起點', 'Start selected on map') : copy(locale, '地圖所選目的地', 'Destination selected on map'));
    const place: PlaceResult = { id: 'map-' + lat + ',' + lng + '-' + Date.now(), name,
      address: label?.address ?? copy(locale, '正在查找街道及鄰近地標…', 'Finding the street and nearby landmarks…'), lat, lng, type: 'map', googleMapsUrl: '' };
    if (field === 'new-via') setWaypoints([...locationVias(places), place], [...viaKeys, 'via-' + nextViaKey.current++], 'destination');
    else selectPlace(field, place);
    if (!label) void resolveMapLabel(place);
  }

  const uncovered = meta?.originUncovered || meta?.destinationUncovered;
  const allClosed = routes.length > 0 && routes.every(route => route.legs.some(leg => leg.serviceEnded));
  const notice = uncovered
    ? copy(locale, (meta?.originUncovered ? '起點' : '目的地') + '附近沒有可規劃的公共交通站點。', 'No supported public transport stops were found near your ' + (meta?.originUncovered ? 'origin' : 'destination') + '.')
    : meta?.tooCloseToRide ? copy(locale, '兩個地點很接近，步行即可到達。', 'These places are close enough to walk between.')
      : allClosed ? copy(locale, '行程有已收班的路段，請留意服務狀態。', 'These options contain ended services. Check service status before travelling.')
        : searched && routes.length === 0 ? copy(locale, '未找到符合設定的公共交通路線。請放寬篩選或更改時間。', 'No transit route matches these settings. Try changing the filters or time.') : null;
  const noTransitRoutes = searched && routes.length === 0 && !uncovered && !meta?.tooCloseToRide;
  const emptyHint = searching ? copy(locale, '正在搜尋…', 'Thinking…') : searched ? copy(locale, '未找到可規劃的公共交通路線', 'No supported transit journey found')
    : activeField.startsWith('via:') ? copy(locale, '點選地圖設定途經點', 'Click the map to set Via') : activeField === 'origin' ? copy(locale, '點選地圖設定起點', 'Click the map to set Start') : copy(locale, '點選地圖設定目的地', 'Click the map to set End');

  const filterSections: [SettingsSection, string, string, number | string][] = [
    ['companies', '交通方式', 'Transport', Object.values(companies).filter(level => level !== 'normal').length + Object.values(transport).filter(level => level !== 'normal').length + Object.values(comparisons).filter(value => !value).length],
    ['roads', '道路', 'Roads', corridorIds.filter(id => roadLevel(preferences, id) !== 'normal').length],
    ['changes', '時間上限', 'Time limits', (Object.keys(DEFAULT_LIMITS) as (keyof JourneyLimits)[]).filter(key => limits[key] !== DEFAULT_LIMITS[key]).length + (changeMinutes === DEFAULT_CHANGE_MINUTES ? 0 : 1)],
    ['importance', '重要性', 'Importance', customWeights(weights) ? copy(locale, '自訂', 'Custom') : 0],
  ];
  const settingsChanged = filterSections.some(([, , , count]) => Boolean(count));
  const home = !places.origin && !places.destination && !locationVias(places).length;
  const searchPanel = <section className={'planner-toolbar' + (home ? ' planner-home' : '')} id="journey" aria-label={copy(locale, '規劃行程', 'Plan a journey')}>
    <div className="planner-toolbar-top"><h1 className="sr-only">{copy(locale, activeCity.nameTc, activeCity.nameEn)}</h1>
      <RegionSwitcher current="hong-kong" locale={locale} /><PaymentControl value={payment} onChange={setPayment} passes={passes} onPasses={setPasses} locale={locale} /></div>
    {home && <nav className="planner-home-shortcuts" aria-label={copy(locale, '交通捷徑', 'Transport shortcuts')}>
      <button type="button" onClick={() => setMapPickField('origin')}><PlannerIcon name="layers" />{copy(locale, '地圖', 'Map')}</button>
      <a href={'/routes?lang=' + locale}><PlannerIcon name="bus" />{copy(locale, '巴士', 'Buses')}</a>
      <a href={'/timetables?mode=SUBWAY&lang=' + locale}><PlannerIcon name="train" />{copy(locale, '港鐵', 'MTR')}</a>
      <a href={'/timetables?mode=FERRY&lang=' + locale}><PlannerIcon name="ferry" />{copy(locale, '渡輪', 'Ferries')}</a>
      <a href={'/traffic?lang=' + locale}><PlannerIcon name="info" />{copy(locale, '交通消息', 'Alerts')}</a>
    </nav>}
    <JourneyPlaceSearch places={places} viaKeys={viaKeys} onViaAdd={addVia} onViaRemove={removeVia} onViaMove={moveVia} onInput={editPlace} onSelect={selectPlace} onFocus={setActiveField} onMap={setMapPickField}
      onSwap={swap} onSearch={() => { if (places.origin && places.destination && readyJourney(places)) void handleSearch(places.origin, places.destination); }}
      searching={searching} locale={locale} time={time} onTimeChange={value => { resetJourney(); setTime(value); }} />
    <div className="planner-filter-bar" role="group" aria-label={copy(locale, '行程篩選器', 'Journey filters')}>
      {filterSections.map(([id, zh, en, count]) => <button type="button" key={id} className={count ? 'filter-chip is-active' : 'filter-chip'}
        aria-haspopup="dialog" onClick={() => openSettings(id)}>{copy(locale, zh, en)}{Boolean(count) && <small>{count}</small>}<PlannerIcon name="chevron" size={12} /></button>)}
      <button type="button" className="filter-reset" disabled={!settingsChanged} onClick={() => applySettings(defaultSettings())}>{copy(locale, '重設', 'Reset')}</button>
    </div>
    {refining && <p className="search-refining" role="status">{copy(locale, '正在補齊路線及即時班次…', 'Adding routes and live departures…')}</p>}
    {error && <p className="planner-notice notice-error" role="alert">{error}</p>}
    {notice && <p className="planner-notice notice-warning" role="status"><span>{notice}</span>{noTransitRoutes && settingsChanged && <button type="button" className="notice-action" onClick={() => applySettings(defaultSettings())}>{copy(locale, '不限篩選重搜', 'Try all routes')}</button>}</p>}
    {dataUpdateAvailable && <p className="planner-notice notice-warning" role="status">{copy(locale, '有新交通、票價或時間表資料。', 'Updated transport, fare or timetable data is available.')} <button type="button" onClick={() => window.location.reload()}>{copy(locale, '重新載入以使用新資料', 'Reload to use updated data')}</button></p>}
    {journeyRefresh.failed && <p className="planner-notice notice-warning" role="status">{copy(locale, '行程自動更新失敗；保留的時間可能已過時，將自動重試。', 'Journey refresh failed. Retained times may be stale; retrying automatically.')}</p>}
    {restored && <p className="planner-notice" role="status">{copy(locale, '已恢復行程 · 正在更新時間', 'Journey restored · refreshing times')}</p>}
  </section>;

  return <main className="compass-app" lang={locale === 'en' ? 'en' : 'zh-HK'}>
    <a className="planner-skip-link" href="#journey">{copy(locale, '跳至行程規劃', 'Skip to journey planner')}</a>
    <header className="app-header">
      <div className="header-brand-group">
        <button type="button" className="header-menu-button" onClick={() => setMenuOpen(true)} aria-label={copy(locale, '開啟選單', 'Open menu')}><PlannerIcon name="menu" size={24} /></button>
        <a className="app-brand" href={locale === 'en' ? '/en' : '/'} aria-label="Transit Compass HK"><span className="brand-symbol"><PlannerIcon name="arrow" size={20} /></span><span>Transit Compass</span></a>
        <ReleaseNotes locale={locale} />
      </div>
      <nav className="header-actions" aria-label={copy(locale, '主選單', 'Main navigation')}>
        <DevicePreview locale={locale} />
        <a href={locale === 'en' ? '/' : '/en'} className="language-button" aria-label={locale === 'en' ? '繁體中文' : 'English'}>{locale === 'en' ? '中' : 'EN'}</a>
        <a href={'/routes?lang=' + locale} aria-label={copy(locale, '查路線', 'Bus routes')} title={copy(locale, '查路線', 'Bus routes')}><PlannerIcon name="bus" size={21} /></a>
        <button type="button" onClick={() => setArrivalsOpen(true)} aria-label={copy(locale, '到站時間', 'Live arrivals')} title={copy(locale, '到站時間', 'Live arrivals')}><PlannerIcon name="clock" size={21} /></button>
        <a className="get-somewhere" href={locale === 'en' ? '/en' : '/'}><PlannerIcon name="monitor" size={23} /><span>{copy(locale, '帶我去目的地', 'Get Me Somewhere')}</span></a>
      </nav>
    </header>
    <PlannerBoard changeMinutes={changeMinutes} limits={limits} routes={routes} searchPanel={searchPanel} emptyHint={emptyHint} endpoints={endpoints}
      places={places} onMapPick={pickMapPoint} mapPickField={mapPickField} onCancelMapPick={() => setMapPickField(null)} onReplan={replanFromPosition}
      locale={locale} fareProfile={fareProfile} selectedFareLabel={selectedFareLabel} preferences={preferences} time={time} weights={weights} comparisons={comparisons} />
    <dialog className="menu-dialog" ref={menuDialog} onCancel={() => setMenuOpen(false)} onClose={() => setMenuOpen(false)}>
      <div className="dialog-heading"><strong>Transit Compass HK</strong><button type="button" onClick={() => setMenuOpen(false)} aria-label={copy(locale, '關閉選單', 'Close menu')}><PlannerIcon name="close" size={22} /></button></div>
      <nav aria-label={copy(locale, '更多選項', 'More options')}><a href={'/routes?lang=' + locale}>{copy(locale, '查巴士路線', 'Browse bus routes')}</a><a href={locale === 'en' ? '/en' : '/'}>{copy(locale, '規劃行程', 'Get Me Somewhere')}</a><button type="button" onClick={() => { setMenuOpen(false); setArrivalsOpen(true); }}>{copy(locale, '到站時間', 'Live arrivals')}</button><a href={'/timetables?lang=' + locale}>{copy(locale, '營辦商及班次時間表', 'Companies & timetables')}</a><a href="/traffic">{copy(locale, '道路交通消息', 'Road traffic')}</a><a href="/updates">{copy(locale, '巴士服務消息', 'Bus service updates')}</a><a href={'/install?lang=' + locale}>{copy(locale, '安裝 App', 'Install app')}</a><a href={locale === 'en' ? '/' : '/en'}>{locale === 'en' ? '繁體中文' : 'English'}</a></nav>
      <div className="menu-footnote"><a href="/coverage">{copy(locale, '交通資料涵蓋範圍', 'Transport coverage')}</a><p><a href="/api/sources">{copy(locale, '資料來源及鳴謝', 'Data sources & attribution')}</a></p><p>{copy(locale, '獨立交通規劃原型。鐵路、巴士、小巴、電車、渡輪及步行。車程及票價為估算。', 'Independent transit prototype. Rail, buses, minibuses, trams, ferries and walking. Times and fares are estimates.')}</p></div>
    </dialog>
    <dialog className="settings-dialog" ref={settingsDialog} aria-labelledby="journey-settings-title" onCancel={() => setSettingsSection(null)} onClose={() => setSettingsSection(null)}>
      <div className="dialog-heading"><h2 id="journey-settings-title">{copy(locale, '行程設定', 'Journey settings')}</h2><button type="button" onClick={() => setSettingsSection(null)} aria-label={copy(locale, '取消並關閉設定', 'Cancel and close settings')}><PlannerIcon name="close" size={22} /></button></div>
      <nav className="settings-sections" aria-label={copy(locale, '設定類別', 'Settings sections')}>{filterSections.map(([id, zh, en]) => <button type="button" key={id} aria-pressed={settingsSection === id} onClick={() => { setSettingsSection(id); settingsDialog.current?.querySelector('.settings-content')?.scrollTo({ top: 0 }); }}><PlannerIcon name={id === 'companies' ? 'bus' : id === 'roads' ? 'layers' : id === 'changes' ? 'clock' : 'signal'} size={18} />{copy(locale, zh, en)}</button>)}</nav>
      <div className="settings-content">{settingsSection === 'importance' ? <RouteWeightSettings value={draft.weights} onChange={value => setDraft({ ...draft, weights: value })} locale={locale} />
        : settingsSection && <JourneyPreferences section={settingsSection} companies={draft.companies} onCompanies={value => setDraft({ ...draft, companies: value })}
          transport={draft.transport} onTransport={value => setDraft({ ...draft, transport: value })}
          comparisons={draft.comparisons} onComparisons={value => setDraft({ ...draft, comparisons: value })}
          limits={draft.limits} onLimits={value => setDraft({ ...draft, limits: value })}
          corridors={draft.preferences} onCorridors={value => setDraft({ ...draft, preferences: value })} changeMinutes={draft.changeMinutes} onChangeMinutes={value => setDraft({ ...draft, changeMinutes: value })} locale={locale} />}</div>
      <footer className="settings-footer"><button type="button" className="settings-reset" onClick={() => setDraft(defaultSettings())}>{copy(locale, '重設所有設定', 'Reset all settings')}</button>
        <button type="button" className="settings-apply" disabled={draft.limits.change !== null && draft.limits.change < draft.changeMinutes} onClick={() => applySettings(draft)}>{places.origin && places.destination ? copy(locale, '套用並搜尋', 'Apply & search') : copy(locale, '套用設定', 'Apply settings')}</button></footer>
    </dialog>
    <dialog className="arrivals-dialog" ref={arrivalsDialog} onCancel={() => setArrivalsOpen(false)} onClose={() => setArrivalsOpen(false)}>
      <div className="dialog-heading"><h2>{copy(locale, '查詢車站到站時間', 'Station arrivals')}</h2><button type="button" onClick={() => setArrivalsOpen(false)} aria-label={copy(locale, '關閉到站時間', 'Close arrivals')}><PlannerIcon name="close" size={22} /></button></div><LiveTransitSearch locale={locale} />
    </dialog>
  </main>;
}
