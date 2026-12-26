'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { ScoredRoute, TransitLeg } from '../../engine/UpgradedScoringEngine';
import type { PlaceResult } from './PlaceAutocomplete';
import { JourneyMap, type MapPickLabel, type MapPickTarget } from './JourneyMap';
import { PlannerIcon } from './PlannerIcon';
import { RouteDetails } from './RouteDetails';
import { hongKongTimeLabel } from '../../engine/journeyTime';
import { copy, fareLabel, hasEndedService, journeyMinutes, totalWalkMinutes, legOperator, modeIcon, modeLabel, routeBadgeStyle, routeSignColours, type JourneyField, type JourneyLocations, type PlannerLocale } from './plannerUi';
import { combinedLegChoices, groupDurationLabel, groupPassFareLabel, groupStudentFareLabel, groupJourneysByStops, type JourneyGroup, type JourneySort } from './journeyGroups';
import { FareComparison } from './FareComparison';
import { KMB_PASS_RULES } from '../../domain/monthlyPass';
import { DepartureBadge } from './DepartureBadge';
import { operatorName } from '../../data/transportOperators';
import type { FareProfile } from '../../domain/journeyFares';
import { QuickTravelOptions, TravelOptionDetails, useTravelOptions } from './QuickTravelOptions';
import type { TravelMode } from '../../domain/travelOptions';
import type { JourneyTimeSelection } from '../../engine/journeyTime';
import type { RouteWeights } from '../../engine/routeWeights';
import { corridorChoices, routeCorridors, type RoutePreferences } from '../../domain/routePreferences';
import { transportFetch } from '../../browser/transportClient';
import type { LiveDeparture } from '../../data/networkTimetable';
import type { JourneyLimits } from '../../domain/journeyLimits';
import type { NavigationStep } from '../../domain/navigationSteps';
import { STUDENT_FARE_SOURCE } from '../../domain/journeyFares';
import { JourneyEndpoints } from './JourneyEndpoints';
import { JourneyNavigation } from './JourneyNavigation';
import { HomeQuickPanel } from './HomeQuickPanel';
import type { PinnedStop } from '../../browser/pinnedStops';
import { comparisonTypes, type ComparisonPreferences } from '../../domain/transportSelection';
const FareProfileContext = createContext<FareProfile>('adult');
const FareLabelContext = createContext<string | undefined>(undefined);

type JourneyEndpointsValue = { origin: PlaceResult; destination: PlaceResult; vias?: PlaceResult[] };
export type NavigationAlternatives = { places: JourneyEndpointsValue; routes: ScoredRoute[]; apply: () => void };
const endpointKey = (points: JourneyEndpointsValue | null) => points
  ? JSON.stringify([points.origin.lat, points.origin.lng, points.destination.lat, points.destination.lng, points.vias?.map(place => [place.lat, place.lng])]) : '';

function WalkTime({ routes, locale }: { routes: ScoredRoute[]; locale: PlannerLocale }) {
  const times = routes.map(totalWalkMinutes), min = Math.min(...times), max = Math.max(...times);
  return <span className="journey-walk-time"><PlannerIcon name="walk" size={16} />{copy(locale, '步行 ', 'Walk ')}{min}{max !== min ? '–' + max : ''} {copy(locale, '分鐘', 'min')}</span>;
}

function CorridorLabels({ route, locale }: { route: ScoredRoute; locale: PlannerLocale }) {
  const ids = routeCorridors(route), choices = Object.values(corridorChoices).flat();
  return ids.length ? <span className="route-corridor-label">{ids.map(id => { const choice = choices.find(row => row[0] === id); return choice?.[locale === 'en' ? 2 : 1]; }).filter(Boolean).join(' · ')}</span> : null;
}

function RouteSymbols({ route, locale, choices, compact = false }: { route: ScoredRoute; locale: PlannerLocale; choices?: TransitLeg[][]; compact?: boolean }) {
  return <span className="route-symbols">{(choices ?? route.legs.map(leg => [leg])).map((legs, index) => <span className="leg-symbol-group" key={index}>
    {index > 0 && <span className="leg-separator">·</span>}
    {(compact ? legs.slice(0, 6) : legs).map((leg, option) => <span className="leg-route-choice" key={option}>{option > 0 && <span className="leg-alternative-divider">/</span>}
    {leg.mode === 'WALK' ? <PlannerIcon name="walk" size={21} /> : <span className="route-badge route-stop-plate" title={operatorName(legOperator(leg), locale) + ' · ' + leg.routeNumber + (routeSignColours(legOperator(leg), leg.routeNumber).verified ? '' : ' · ' + copy(locale, '公司顏色未核實', 'Company colour not verified'))} style={routeBadgeStyle(legOperator(leg), leg.routeNumber)}>
      <span className="route-badge-icon"><PlannerIcon name={modeIcon(leg.mode)} size={18} /></span>
      <strong>{leg.routeNumber || modeLabel(leg.mode, locale)}</strong>
    </span>}</span>)}{compact && legs.length > 6 && <small className="combined-more-services">+{legs.length - 6}</small>}
  </span>)}</span>;
}

function JourneyRow({ route, locale, onSelect, selected = false }: { route: ScoredRoute; locale: PlannerLocale; onSelect: () => void; selected?: boolean }) {
  const profile = useContext(FareProfileContext);
  const selectedLabel = useContext(FareLabelContext);
  const first = route.legs[0];
  const ended = hasEndedService(route);
  const live = first?.realtimeEta?.isLive && Number.isFinite(first.realtimeEta.etaMinutes);
  const isWalk = route.legs.every(leg => leg.mode === 'WALK');
  const selectedPrice = profile === 'adult' ? fareLabel(route, locale) : profile === 'pass' ? groupPassFareLabel({ id: route.id, routes: [route] }, locale) : profile === 'student' ? groupStudentFareLabel({ id: route.id, routes: [route] }, locale) : copy(locale, '票價未核實', 'Fare unverified');
  return <button type="button" className={'route-option' + (ended ? ' ended' : '') + (selected ? ' is-selected' : '')} onClick={onSelect} aria-pressed={selected}
    aria-label={journeyMinutes(route) + ' minute journey, ' + route.legs.map(leg => leg.routeNumber || leg.mode).join(', ') + ', ' + copy(locale, '步行 ', 'Walk ') + totalWalkMinutes(route) + ' min, ' + copy(locale, '普通成人 ', 'Normal adult ') + fareLabel(route, locale) + ', ' + copy(locale, '所選 ', 'Selected ') + (selectedLabel ?? profile) + ' ' + selectedPrice}>
    {selected && <span className="route-selected-label"><PlannerIcon name="pin" size={13} />{copy(locale, '已選', 'Selected')}</span>}
    <span className="route-option-top"><RouteSymbols route={route} locale={locale} /><span className="route-duration">{live && !ended && <span className="live-pulse-dot" aria-hidden="true" />}{journeyMinutes(route)}<small>min</small></span></span>
    <span className="route-option-meta">
      {route.departureTime && route.arrivalTime && <span className="route-clock-line">{hongKongTimeLabel(route.departureTime)} → {hongKongTimeLabel(route.arrivalTime)} <small>HKT</small></span>}
      <WalkTime routes={[route]} locale={locale} /><CorridorLabels route={route} locale={locale} />
    </span>
    <FareComparison routes={[route]} locale={locale} profile={profile} selectedLabel={selectedLabel} />
    <span className="route-service-line">{ended ? <span className="service-ended">{copy(locale, '暫無班次', 'No upcoming service')}</span>
      : isWalk ? copy(locale, '全程步行', 'Walk all the way')
        : live ? <><span className="live-pulse-dot" aria-hidden="true" /><span>{copy(locale, '約 ', 'in ')}{Math.max(0, Math.ceil(first.realtimeEta!.etaMinutes))} {copy(locale, '分鐘到站', 'min from')} {first.originStop?.name}</span><DepartureBadge departure={first.liveDepartures?.[0] ?? { status: 'LIVE' }} locale={locale} /></>
          : first?.serviceStatus === 'UNVERIFIED' ? <span>{copy(locale, '班次未能核實 · 時間估算', 'Service unverified · estimated times')}</span>
            : first?.departureTime ? <span><DepartureBadge departure={first.liveDepartures?.[0] ?? { status: 'TIMETABLE' }} locale={locale} /> {copy(locale, '上車 ', 'Board at ')}{hongKongTimeLabel(first.departureTime)}</span>
              : <span>{copy(locale, '班距約 ', 'Every ')}{first?.scheduledIntervalMinutes ?? 12} min</span>}</span>
  </button>;
}

function JourneyChoiceGroup({ group, locale, onSelect, onPreview, selectedId }: { group: JourneyGroup; locale: PlannerLocale; onSelect: (route: ScoredRoute) => void; onPreview: (route: ScoredRoute) => void; selectedId?: string }) {
  const profile = useContext(FareProfileContext);
  const selectedLabel = useContext(FareLabelContext);
  const best = group.routes[0];
  const selectedRoute = group.routes.find(route => route.id === selectedId);
  if (group.routes.length === 1) return <JourneyRow route={best} locale={locale} onSelect={() => onSelect(best)} selected={Boolean(selectedRoute)} />;
  const choices = combinedLegChoices(group);
  return <details className={'combined-journeys' + (selectedRoute ? ' is-selected' : '')}>
    <summary className="combined-journey-summary" onClick={() => onPreview(selectedRoute ?? best)}>
      <span className="journey-card-labels"><span className="combined-card-label"><PlannerIcon name="layers" size={13} />{copy(locale, '合併路線', 'Combined routes')}</span>
        {selectedRoute && <span className="route-selected-label"><PlannerIcon name="pin" size={13} />{copy(locale, '已選', 'Selected')}</span>}</span>
      <span className="route-option-top"><span className="combined-option-count">{group.routes.length} {copy(locale, '個行程', 'journeys')}</span>
        <span className="route-duration">{groupDurationLabel(group)}<small>min</small></span></span>
      <span className="combined-route-symbols">{choices ? <RouteSymbols route={best} locale={locale} choices={choices} compact />
        : group.routes.map((route, index) => <span className="combined-complete-path" key={route.id}>{index > 0 && <small>{copy(locale, '或', 'or')}</small>}<RouteSymbols route={route} locale={locale} /></span>)}</span>
      <span className="route-option-meta">
        {best.departureTime && best.arrivalTime && <span className="route-clock-line">{copy(locale, '首選 ', 'Top option ')}{hongKongTimeLabel(best.departureTime)} → {hongKongTimeLabel(best.arrivalTime)} <small>HKT</small></span>}
        <WalkTime routes={group.routes} locale={locale} /><CorridorLabels route={best} locale={locale} />
      </span>
      <FareComparison routes={group.routes} locale={locale} profile={profile} selectedLabel={selectedLabel} />
      <span className="combined-stop-pair">{best.legs[0].originStop?.name} → {best.legs.at(-1)?.destinationStop?.name}</span>
      {selectedRoute && <span className="combined-selected-journey">{copy(locale, '地圖行程：', 'Map journey: ')}{selectedRoute.legs.map(leg => leg.routeNumber || modeLabel(leg.mode, locale)).join(' → ')}</span>}
      <span className="combined-expand-label">{copy(locale, '選擇行程', 'Choose journey')}<PlannerIcon name="chevron" size={13} /></span>
    </summary>
    <div className="combined-journey-options" role="group" aria-label={copy(locale, '選擇完整行程', 'Choose a complete journey')}>
      {group.routes.map(route => <JourneyRow key={route.id} route={route} locale={locale} onSelect={() => onSelect(route)} selected={route.id === selectedId} />)}
    </div>
  </details>;
}

function JourneySortControl({ value, onChange, fareBasis, onFareBasis, locale }: { value: JourneySort; onChange: (value: JourneySort) => void; fareBasis: 'adult' | 'selected'; onFareBasis: (value: 'adult' | 'selected') => void; locale: PlannerLocale }) {
  return <label className="journey-sort"><span>{copy(locale, '排序', 'Sort by')}</span>
    <select aria-label={copy(locale, '行程排序', 'Sort journeys')} value={value === 'cheapest' ? 'cheapest:' + fareBasis : value} onChange={event => {
      const [sort, fare] = event.target.value.split(':'); if (fare) onFareBasis(fare as 'adult' | 'selected'); onChange(sort as JourneySort);
    }}>
      <option value="recommended">{copy(locale, '建議排序', 'Recommended')}</option>
      <option value="fastest">{copy(locale, '最快', 'Fastest')}</option>
      <option value="cheapest:selected">{copy(locale, '所選付款最便宜', 'Cheapest selected fare')}</option>
      <option value="cheapest:adult">{copy(locale, '普通成人最便宜', 'Cheapest normal adult')}</option>
      <option value="transfers">{copy(locale, '最少轉乘', 'Fewest transfers')}</option>
      <option value="walking">{copy(locale, '最少步行', 'Least walking')}</option>
    </select>
  </label>;
}

export function PlannerBoard({ routes: sourceRoutes, searchPanel, emptyHint, endpoints, places, onMapPick, mapPickField, onCancelMapPick, onReplan, fareProfile, selectedFareLabel, preferences, time, weights, comparisons, changeMinutes = 3, limits, locale = 'zh' }: {
  routes: ScoredRoute[];
  searchPanel: ReactNode;
  emptyHint?: string;
  endpoints: JourneyEndpointsValue | null;
  places: JourneyLocations;
  onMapPick: (lat: number, lng: number, target?: MapPickTarget, label?: MapPickLabel) => void;
  mapPickField: JourneyField | null;
  onCancelMapPick: () => void;
  onReplan: (position: GeolocationPosition, destination: PlaceResult, vias: PlaceResult[], signal: AbortSignal) => Promise<NavigationAlternatives | null>;
  locale?: PlannerLocale;
  fareProfile: FareProfile;
  selectedFareLabel?: string;
  preferences: RoutePreferences;
  time: JourneyTimeSelection;
  weights: RouteWeights;
  comparisons: ComparisonPreferences;
  changeMinutes?: number; limits?: JourneyLimits;
}) {
  const [overrides, setOverrides] = useState<Record<string, ScoredRoute>>({});
  const [selecting, setSelecting] = useState(false);
  const [departureError, setDepartureError] = useState('');
  const selectionRequest = useRef<AbortController | null>(null);
  useEffect(() => { selectionRequest.current?.abort(); setOverrides({}); setDepartureError(''); setSelecting(false); }, [endpoints, time, preferences, weights, limits, changeMinutes]);
  useEffect(() => () => selectionRequest.current?.abort(), []);
  const routes = sourceRoutes.map(route => overrides[route.id] ?? route);
  const [selectedId, setSelectedId] = useState('');
  const [navigation, setNavigation] = useState<{ route: ScoredRoute; places: JourneyLocations; viewKey: string; trip: number } | null>(null);
  const [alternatives, setAlternatives] = useState<{ trip: number; result: NavigationAlternatives } | null>(null);
  const tripSequence = useRef(0);
  const [navigationPosition, setNavigationPosition] = useState<GeolocationPosition | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [viewLoaded, setViewLoaded] = useState(false);
  const viewRestored = useRef(false);
  const viewKey = endpointKey(endpoints);
  const activeNavigation = navigation?.viewKey === viewKey ? navigation : null;
  const activeAlternatives = activeNavigation && alternatives?.trip === activeNavigation.trip ? alternatives.result : null;
  const navigating = activeNavigation !== null;
  useEffect(() => {
    setNavigation(current => current?.viewKey === viewKey ? current : null);
    setNavigationPosition(null);
  }, [viewKey]);
  useEffect(() => {
    if (!viewKey || !sourceRoutes.length || viewRestored.current) return;
    viewRestored.current = true;
    try {
      const saved = JSON.parse(sessionStorage.getItem('compass-journey-view') ?? 'null');
      if (saved?.key === viewKey && sourceRoutes.some(route => route.id === saved.selectedId)) {
        setSelectedId(saved.selectedId); setShowDetails(Boolean(saved.showDetails));
      }
    } catch { /* Optional view restoration. */ }
    setViewLoaded(true);
  }, [viewKey, sourceRoutes]);
  useEffect(() => {
    if (viewLoaded && viewKey) try { sessionStorage.setItem('compass-journey-view', JSON.stringify({ key: viewKey, selectedId, showDetails })); } catch {}
  }, [viewLoaded, viewKey, selectedId, showDetails]);
  const [showMap, setShowMap] = useState(false);
  const [sheetSize, setSheetSize] = useState<'half' | 'map' | 'full'>('half');
  const [focusStop, setFocusStop] = useState<PinnedStop | null>(null);
  const [showAllRoutes, setShowAllRoutes] = useState(false);
  const [sort, setSort] = useState<JourneySort>('recommended');
  const [sortFare, setSortFare] = useState<'adult' | 'selected'>('selected');
  const comparisonModes = comparisonTypes.filter(type => comparisons[type.id]).map(type => type.id);
  const travel = useTravelOptions(endpoints ?? { origin: null, destination: null }, comparisonModes, preferences);
  const [travelMode, setTravelMode] = useState<TravelMode | null>(null);
  const [travelAlternative, setTravelAlternative] = useState(0);
  const baseTravel = travel.options.find(option => option.mode === travelMode && option.available);
  const travelChoices = baseTravel ? [baseTravel, ...(baseTravel.alternatives ?? [])] : [];
  const selectedTravel = travelChoices[travelAlternative] ?? baseTravel;
  const fasterWalk = travel.options.find(option => option.mode === 'walk' && option.available
    && routes.some(route => route.legs.some(leg => leg.mode !== 'WALK'))
    && routes.filter(route => route.legs.some(leg => leg.mode !== 'WALK')).every(route => (option.minutes ?? Infinity) < journeyMinutes(route)));
  const sidebar = useRef<HTMLDivElement>(null);
  useEffect(() => { setSelectedId(current => routes.some(route => route.id === current) ? current : routes.find(route => route.legs.some(leg => leg.mode !== 'WALK'))?.id ?? ''); }, [sourceRoutes]);
  const previousTravelKey = useRef('');
  useEffect(() => {
    setTravelMode(null); setTravelAlternative(0);
    if (previousTravelKey.current && previousTravelKey.current !== travel.key) setShowDetails(false);
    previousTravelKey.current = travel.key;
  }, [travel.key]);
  const selected = routes.find(route => route.id === selectedId) ?? routes.find(route => route.legs.some(leg => leg.mode !== 'WALK')) ?? routes[0];
  const recommended = routes.filter(route => !hasEndedService(route));
  const ended = routes.filter(hasEndedService);
  const recommendedGroups = groupJourneysByStops(recommended, sort, sortFare === 'adult' ? 'adult' : fareProfile, preferences);
  const endedGroups = groupJourneysByStops(ended, sort, sortFare === 'adult' ? 'adult' : fareProfile, preferences);
  const mapPlaces = endpoints ?? places;
  async function selectDeparture(index: number, departure: LiveDeparture, key: string) {
    if (!selected) return;
    selectionRequest.current?.abort();
    const controller = new AbortController(); selectionRequest.current = controller;
    setSelecting(true); setDepartureError('');
    const payload = { ...selected, legs: selected.legs.map(({ path, ...leg }) => leg) };
    const params = new URLSearchParams({ operation: 'retime', route: JSON.stringify(payload), departure: JSON.stringify(departure),
      leg: String(index), key, changeMinutes: String(changeMinutes), weights: JSON.stringify(weights), timeMode: time.mode, time: time.value });
    if (limits) params.set('limits', JSON.stringify(limits));
    try {
      const response = await transportFetch('/api/journey?' + params, { signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not select departure.');
      if (controller.signal.aborted) return;
      const updated = result.data as ScoredRoute;
      updated.legs.forEach((leg, i) => { leg.path = selected.legs[i].path; });
      setOverrides(current => ({ ...current, [selected.id]: updated }));
    } catch (error) {
      if (!controller.signal.aborted) setDepartureError(copy(locale, '這班車未能接續行程，請選另一班或檢查時間限制。', error instanceof Error ? error.message : 'Choose another departure.'));
    } finally { if (!controller.signal.aborted) setSelecting(false); }
  }
  function choose(route: ScoredRoute) {
    setTravelMode(null);
    setSelectedId(route.id); setShowDetails(true);
    sidebar.current?.scrollTo({ top: 0, behavior: 'instant' });
  }
  function preview(route: ScoredRoute) {
    setTravelMode(null);
    setSelectedId(route.id);
  }
  function startNavigation(route: ScoredRoute) {
    setAlternatives(null);
    setNavigation({ route, places: mapPlaces, viewKey, trip: ++tripSequence.current });
    setShowMap(false);
    sidebar.current?.scrollTo({ top: 0 });
  }
  function stopNavigation() {
    if (activeNavigation && routes.some(route => route.id === activeNavigation.route.id)) {
      setSelectedId(activeNavigation.route.id);
    } else {
      setShowDetails(false);
    }
    setNavigation(null);
    setAlternatives(null);
    setNavigationPosition(null);
    setShowMap(false);
  }
  async function replan(position: GeolocationPosition, step: NavigationStep, signal: AbortSignal) {
    const destination = activeNavigation?.places.destination;
    if (!activeNavigation || !destination) return false;
    const { route, places: journeyPlaces } = activeNavigation;
    const vias = (journeyPlaces.vias ?? (journeyPlaces.via ? [journeyPlaces.via] : [])).filter((place, index): place is PlaceResult => {
      const marker = route.viaStops?.[index] ?? (index === 0 && route.viaLegIndex !== undefined ? { legIndex: route.viaLegIndex } : undefined);
      return !!place && (!marker || marker.legIndex > step.legIndex ||
        (marker.legIndex === step.legIndex && step.viaIndex !== undefined && index >= step.viaIndex));
    });
    setAlternatives(null);
    const result = await onReplan(position, destination, vias, signal);
    if (!result || signal.aborted) return false;
    setAlternatives({ trip: activeNavigation.trip, result });
    return true;
  }
  function switchNavigation(route: ScoredRoute) {
    if (!activeNavigation || !activeAlternatives) return;
    try {
      sessionStorage.removeItem('compass-go-step:' + activeNavigation.route.id);
      sessionStorage.removeItem('compass-go-step:' + route.id);
    } catch { /* Storage is optional. */ }
    const { places: next, apply } = activeAlternatives;
    apply();
    setAlternatives(null);
    setNavigation({ route, places: next, viewKey: endpointKey(next), trip: ++tripSequence.current });
    setSelectedId(route.id);
    setShowDetails(true);
    setShowMap(false);
    sidebar.current?.scrollTo({ top: 0 });
  }
  const cycleSheet = () => setSheetSize(current => current === 'half' ? 'map' : current === 'map' ? 'full' : 'half');
  const sheetLabel = sheetSize === 'half' ? copy(locale, '放大地圖', 'Expand map') : sheetSize === 'map' ? copy(locale, '展開清單', 'Expand list') : copy(locale, '重設版面', 'Reset sheet');
  return <FareProfileContext.Provider value={fareProfile}><FareLabelContext.Provider value={selectedFareLabel}><div className={'planner-layout' + (navigating ? ' is-navigating' : '') + (sheetSize === 'map' ? ' sheet-map' : sheetSize === 'full' ? ' sheet-full' : '')}>{searchPanel}<button type="button" className="mobile-sheet-handle" onClick={cycleSheet} aria-label={sheetLabel}><span /></button><div className={'planner-workspace' + (showMap ? ' map-visible' : '')}>
    <div className="planner-sidebar-scroll" ref={sidebar}>
      {activeNavigation && <JourneyNavigation key={activeNavigation.trip} route={activeNavigation.route} places={activeNavigation.places}
        locale={locale} onStop={stopNavigation} onPosition={setNavigationPosition} onMap={() => setShowMap(true)} onReplan={replan} />}
      {activeAlternatives && <section className="navigation-alternatives" aria-labelledby="navigation-alternatives-heading">
        <h2 id="navigation-alternatives-heading">{copy(locale, '改行另一條路線', 'Switch routes')}</h2>
        <div className="route-list">{activeAlternatives.routes.slice(0, 5).map(route =>
          <JourneyRow key={route.id} route={route} locale={locale} onSelect={() => switchNavigation(route)} />)}</div>
        <button type="button" className="navigation-replan" onClick={() => setAlternatives(null)}>{copy(locale, '繼續原有路線', 'Keep current route')}</button>
      </section>}
      {!navigating && (showDetails && selectedTravel ? <>
        {travelChoices.length > 1 && <div className="walking-alternatives" role="group" aria-label={copy(locale, '步行方案', 'Walking options')}>{travelChoices.map((option, index) => <button type="button" key={index} aria-pressed={option === selectedTravel} onClick={() => setTravelAlternative(index)}><PlannerIcon name="walk" size={18} /><span>{copy(locale, '方案 ', 'Option ') + (index + 1)}<strong>{option.minutes} min</strong><small>{Math.round(option.distanceMetres ?? 0)} m</small></span></button>)}</div>}
        <TravelOptionDetails key={travel.key + selectedTravel.mode} option={selectedTravel} places={mapPlaces} locale={locale} time={time} profile={fareProfile}
        onBack={() => { setShowDetails(false); setTravelMode(null); }} onMap={() => setShowMap(true)} /></> : showDetails && selected ? <section className="trip-panel" id="journey-details" aria-label={copy(locale, '行程詳情', 'Journey details')}>
        <div className="trip-heading"><button type="button" className="all-results-button" onClick={() => { setShowDetails(false); sidebar.current?.scrollTo({ top: 0 }); }}><span>{copy(locale, '所有行程結果', 'All journey results')}</span><PlannerIcon name="chevron" size={14} /></button><JourneyEndpoints places={mapPlaces} originFallback={selected.legs[0]?.originStop?.name} destinationFallback={selected.legs.at(-1)?.destinationStop?.name} /></div>
        <div className="trip-summary"><RouteSymbols route={selected} locale={locale} /><span className="trip-walk"><PlannerIcon name="walk" size={17} />{selected.legs.every(leg => leg.mode === 'WALK') ? journeyMinutes(selected) : selected.walkTransferTimeMinutes} min</span><span className="route-duration">{journeyMinutes(selected)}<small>min</small></span></div>
        <div className="trip-fare-comparison"><FareComparison routes={[selected]} locale={locale} profile={fareProfile} selectedLabel={selectedFareLabel} /></div>
        <button type="button" className="start-journey-go" disabled={selecting} onClick={() => startNavigation(selected)}>GO <PlannerIcon name="arrow" size={22} /></button>
        <button type="button" className="mobile-map-toggle" onClick={() => setShowMap(true)}><PlannerIcon name="monitor" size={15} />{copy(locale, '顯示地圖', 'Show Map')}</button>
        {overrides[selected.id] && <div className="departure-selection-note" role="status">{copy(locale, '已更新行程時間', 'Journey times updated')} <button type="button" disabled={selecting} onClick={() => { setOverrides(current => { const next = { ...current }; delete next[selected.id]; return next; }); setDepartureError(''); }}>{copy(locale, '重設', 'Reset')}</button></div>}
        {departureError && <p className="departure-selection-error" role="alert">{departureError}</p>}
        <RouteDetails onSelectDeparture={selectDeparture} selectingDeparture={selecting} minimumChange={changeMinutes} route={selected} locale={locale} weights={weights} profile={fareProfile} selectedFareLabel={selectedFareLabel} />
      </section> : <>
        <button type="button" className="mobile-map-toggle" onClick={() => setShowMap(true)}><PlannerIcon name="monitor" size={15} />{copy(locale, '顯示地圖', 'Show Map')}</button>
        <section className="results-pane" id="routes" aria-label={copy(locale, '行程選擇', 'Journey options')}>
          {endpoints && comparisonModes.length > 0 && <><QuickTravelOptions options={travel.options} modes={comparisonModes} loading={travel.loading} locale={locale} onChoose={option => { setTravelMode(option.mode); setTravelAlternative(0); setShowDetails(true); sidebar.current?.scrollTo({ top: 0 }); }} />
            <p className="quick-mode-note">{copy(locale, '按道路／路徑估算，非即時交通；「—」表示未有可用路徑。', 'Road/path estimates, not live traffic. “—” means no route is available.')}</p></>}
          {fasterWalk && <button type="button" className="faster-walk-option" onClick={() => { setTravelMode('walk'); setTravelAlternative(0); setShowDetails(true); sidebar.current?.scrollTo({ top: 0 }); }}><PlannerIcon name="walk" size={22} /><span>{copy(locale, '步行比公共交通快', 'Walking is faster than transit')}<strong>{fasterWalk.minutes} min</strong></span><PlannerIcon name="arrow" size={18} /></button>}
          {routes.length > 0 ? <>
            {recommendedGroups.length > 0 && <div className="route-group"><div className="route-group-heading"><h2>{copy(locale, '建議', 'Suggested')}</h2><JourneySortControl value={sort} onChange={setSort} fareBasis={sortFare} onFareBasis={setSortFare} locale={locale} /></div><div className="route-list">{(showAllRoutes ? recommendedGroups : recommendedGroups.slice(0, 12)).map(group => <JourneyChoiceGroup key={group.id} group={group} locale={locale} onSelect={choose} onPreview={preview} selectedId={selected?.id} />)}</div>
              {recommendedGroups.length > 12 && <button type="button" className="more-journeys" onClick={() => setShowAllRoutes(value => !value)}>{showAllRoutes ? copy(locale, '顯示較少路線', 'Show fewer options') : copy(locale, '顯示全部 ', 'Show all ') + recommendedGroups.length + copy(locale, ' 組行程', ' journey groups')}</button>}</div>}
            {endedGroups.length > 0 && <div className="route-group"><div className="route-group-heading"><h2>{copy(locale, '暫無班次', 'No upcoming service')}</h2>{recommendedGroups.length === 0 && <JourneySortControl value={sort} onChange={setSort} fareBasis={sortFare} onFareBasis={setSortFare} locale={locale} />}</div><div className="route-list">{endedGroups.map(group => <JourneyChoiceGroup key={group.id} group={group} locale={locale} onSelect={choose} onPreview={preview} selectedId={selected?.id} />)}</div></div>}
            <details className="route-notes"><summary>{copy(locale, '票價及資料說明', 'Fare and data notes')}</summary>
            <p className="route-estimate-note">{copy(locale, '車程及票價為估算，路線按你的權重排列。', 'Times and fares are estimates. Routes use your weighted ranking.')} <a href="/coverage">{copy(locale, '交通資料涵蓋範圍', 'Transport coverage')}</a></p>
            <p className="route-estimate-note">{copy(locale, '月票價假設已有有效九巴月票及足夠每日乘車額，不包括購買月票費用。無月票價為普通成人車費。', 'Pass fares assume a valid KMB Monthly Pass and sufficient daily rides; the pass purchase price is separate. Without-pass fares are normal adult fares.')} <a href={KMB_PASS_RULES.sourceUrl} target="_blank" rel="noreferrer">{copy(locale, '九巴月票條款', 'KMB pass terms')}</a></p>
            <p className="route-estimate-note">{copy(locale, '學生價假設有效學生身分八達通，採用港鐵公布的學生起訖票價。其他公司未核實的學生優惠不作假設，暫採成人價。機場快綫不適用學生乘車優惠。', 'Student fares assume valid Student Octopus status and use published MTR student OD fares. Unverified student offers on other operators use adult fares. The Student Travel Scheme does not cover Airport Express.')} <a href={STUDENT_FARE_SOURCE} target="_blank" rel="noreferrer">{copy(locale, '學生乘車優惠', 'Student scheme')}</a></p>
            </details>
          </> : !endpoints && !places.origin && !places.destination ? <HomeQuickPanel locale={locale} onPickPlace={onMapPick} onQuickArrival={stop => { setFocusStop(stop); setShowMap(true); }} /> : <p className="map-instruction" role="status">{emptyHint}</p>}
        </section>
      </>)}
    </div>
    <div className={'map-pane' + (mapPickField ? ' endpoint-map-expanded' : '')}>
      <JourneyMap navigating={navigating} followPosition={navigationPosition}
        focusStop={focusStop} onFocusStopHandled={() => setFocusStop(null)}
        pickTarget={mapPickField} onCancelPick={onCancelMapPick}
        route={activeNavigation?.route ?? (selectedTravel ? undefined : selected)} travel={navigating ? undefined : selectedTravel}
        places={activeNavigation?.places ?? mapPlaces} onPick={(lat, lng, target, label) => { if (!navigating) { onMapPick(lat, lng, target, label); setShowMap(false); } }}
        locale={locale} preferences={preferences} />
      <button type="button" className="mobile-close-map" onClick={() => setShowMap(false)}><PlannerIcon name="back" size={17} />{copy(locale, '返回行程', 'Back to journeys')}</button>
    </div>
  </div></div></FareLabelContext.Provider></FareProfileContext.Provider>;
}
