'use client';

import { transportFetch as fetch } from '../../browser/transportClient';

import { useEffect, useMemo, useRef, useState } from 'react';
import { copy, modeIcon, routeBadgeStyle, type PlannerLocale } from './plannerUi';
import { PlannerIcon } from './PlannerIcon';
import { LegArrivalBoard } from './LegArrivalBoard';
import { hongKongInputValue, hongKongTimeLabel } from '../../engine/journeyTime';
import type { publishedTimetableSlots, routeTimetable } from '../../data/networkTimetable';
import type { residentsRoutes, residentsDirectoryMeta } from '../../data/residentsServices';
import type { Segment } from '../../engine/UpgradedScoringEngine';
import {
  buildTimetableSearch,
  findReverseVariant,
  groupSlotsByHour,
  hongKongWeekdayLabel,
  loadRecentRoutes,
  saveRecentRoute,
  serviceDatePresets,
  type RecentTimetableRoute,
} from './timetableUi';

interface Company { id: string; nameEn: string; nameTc: string; urls: string[]; routeCount: number; timetablePatterns: number; scheduleRecords: number; liveArrivals: boolean; officialDocuments?: boolean }
interface RouteResult { id: string; operator: string; number: string; nameTc: string; nameEn: string; mode: string; routeIds?: string[] }
type Timetable = ReturnType<typeof routeTimetable> & { slots: ReturnType<typeof publishedTimetableSlots>; company?: Company; residentDocument?: typeof residentsRoutes[number]; meta: { importedOn: string; source: string; operatorSchedule?: string } };
type ResidentsData = { resident: typeof residentsRoutes[number]; meta: typeof residentsDirectoryMeta };

const MODE_FILTERS = [
  { id: '', zh: '全部', en: 'All' },
  { id: 'BUS', zh: '巴士', en: 'Bus' },
  { id: 'MINIBUS', zh: '小巴', en: 'Minibus' },
  { id: 'SUBWAY', zh: '港鐵', en: 'MTR' },
  { id: 'LIGHT_RAIL', zh: '輕鐵', en: 'Light Rail' },
  { id: 'FERRY', zh: '渡輪', en: 'Ferry' },
] as const;

const POPULAR_NUMBERS = ['1A', '74X', '104', 'A21', '968', 'NR331'] as const;

export function TimetableBrowser({
  locale = 'zh',
  initialRoute = '',
  initialPattern = '',
  initialStop = '',
  initialPosition = '',
  initialCompany = '',
  initialMode = '',
  initialDate = '',
  onUrlSync,
}: {
  locale?: PlannerLocale;
  initialRoute?: string;
  initialPattern?: string;
  initialStop?: string;
  initialPosition?: string;
  initialCompany?: string;
  initialMode?: string;
  initialDate?: string;
  onUrlSync?: (search: string) => void;
}) {
  const today = hongKongInputValue().slice(0, 10);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [company, setCompany] = useState(initialCompany);
  const [mode, setMode] = useState(initialMode);
  const [query, setQuery] = useState('');
  const [routes, setRoutes] = useState<RouteResult[]>([]);
  const [routeId, setRouteId] = useState(initialRoute);
  const [date, setDate] = useState(/^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today);
  const [pattern, setPattern] = useState(initialPattern);
  const [stop, setStop] = useState(initialStop);
  const [position, setPosition] = useState(initialPosition);
  const [timetable, setTimetable] = useState<Timetable | null>(null);
  const [residentsData, setResidentsData] = useState<ResidentsData | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [routeError, setRouteError] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [upcomingOnly, setUpcomingOnly] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [recentRoutes, setRecentRoutes] = useState<RecentTimetableRoute[]>([]);
  const prevQueryRef = useRef(query);
  const localeRef = useRef(locale);
  localeRef.current = locale;

  useEffect(() => {
    setRecentRoutes(loadRecentRoutes());
  }, []);

  useEffect(() => {
    const tick = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    const search = buildTimetableSearch({
      lang: locale,
      operator: company,
      mode,
      route: routeId,
      pattern,
      stop,
      position,
      date,
      today,
    });
    if (window.location.search.replace(/^\?/, '') !== search) {
      window.history.replaceState(null, '', '/timetables?' + search);
    }
    onUrlSync?.(search);
  }, [locale, company, mode, routeId, pattern, stop, position, date, today, onUrlSync]);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/network?resource=operators', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (!controller.signal.aborted) setCompanies(payload.data);
    }).catch(() => {
      if (!controller.signal.aborted) setRouteError(copy(localeRef.current, '無法載入營辦商。', 'Could not load companies.'));
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const queryChanged = prevQueryRef.current !== query;
    prevQueryRef.current = query;
    const delay = queryChanged ? 200 : 0;
    setRouteLoading(true);
    setRouteError('');
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ resource: 'routes', group: '1', operator: company, q: query, limit: '100', offset: String(offset) });
      if (mode) params.set('mode', mode);
      fetch('/api/network?' + params, { signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error();
        const payload = await response.json();
        if (controller.signal.aborted) return;
        setRoutes(previous => offset ? [...previous, ...payload.data] : payload.data);
        setTotal(payload.total);
      }).catch(() => {
        if (!controller.signal.aborted) setRouteError(copy(localeRef.current, '無法載入路線，請重試。', 'Could not load routes. Please try again.'));
      }).finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });
    }, delay);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [company, mode, query, offset]);

  useEffect(() => {
    if (!routeId || !date) { setTimetable(null); setResidentsData(null); setLoading(false); setError(''); return; }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ resource: routeId.startsWith('residents:') ? 'residents' : 'timetable', route: routeId, date, group: '1' });
    if (pattern) params.set('pattern', pattern);
    if (stop) params.set('stop', stop);
    if (position) params.set('position', position);
    fetch('/api/network?' + params, { signal: controller.signal }).then(async response => {
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      if (!controller.signal.aborted) {
        if (payload.resident) {
          setResidentsData(payload);
          setTimetable(null);
          setRecentRoutes(saveRecentRoute({
            id: payload.resident.id,
            operator: 'RESIDENTS',
            number: payload.resident.number,
            nameTc: payload.resident.nameTc,
            nameEn: payload.resident.nameEn,
            mode: 'BUS',
          }));
        } else {
          setTimetable(payload);
          setResidentsData(null);
          setRecentRoutes(saveRecentRoute({
            id: payload.route[0],
            operator: payload.route[1],
            number: payload.route[2],
            nameTc: payload.route[3],
            nameEn: payload.route[4],
            mode: payload.route[5],
          }));
        }
      }
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : copy(localeRef.current, '時間表載入失敗。', 'Could not load timetable.'));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [routeId, date, pattern, stop, position]);

  function selectRoute(route: RecentTimetableRoute) {
    setRouteId(route.id);
    setPattern('');
    setStop('');
    setPosition('');
  }

  async function jumpToRouteNumber(number: string) {
    setCompany('');
    setMode('');
    setQuery(number);
    setOffset(0);
    try {
      const response = await fetch('/api/network?' + new URLSearchParams({ resource: 'routes', group: '1', q: number, limit: '20' }));
      if (!response.ok) return;
      const payload = await response.json() as { data: RouteResult[] };
      const exact = payload.data.find(item => item.number.toUpperCase() === number.toUpperCase()) ?? payload.data[0];
      if (exact) selectRoute(exact);
    } catch {
      // Fallback leaves query populated so the route list displays results.
    }
  }

  function selectVariant(id: string) {
    const variant = timetable?.variants.find(item => item.id === id);
    if (!variant) return;
    setRouteId(variant.routeId);
    setPattern(variant.id);
    setStop('');
    setPosition('');
  }

  const selectedVariant = timetable?.variants.find(variant => variant.id === timetable.selectedPattern);
  const reverseVariant = timetable ? findReverseVariant(timetable.variants, timetable.selectedPattern) : undefined;
  const currentStop = selectedVariant?.stops[timetable?.boardingIndex ?? 0];
  const isToday = date === today;
  const datePresets = useMemo(() => serviceDatePresets(today), [today]);
  const weekdayLabel = hongKongWeekdayLabel(date, locale);

  const nextSlot = useMemo(() => {
    if (!timetable || !isToday) return undefined;
    return timetable.slots.find(slot => Date.parse(slot.time) >= nowMs);
  }, [timetable, isToday, nowMs]);

  const activeHeadway = useMemo(() => {
    if (!timetable || !isToday) return undefined;
    return timetable.entries.find(entry => entry.kind === 'FREQUENCY' && Date.parse(entry.start) <= nowMs && nowMs < Date.parse(entry.end));
  }, [timetable, isToday, nowMs]);

  const visibleSlots = useMemo(() => {
    if (!timetable) return [];
    if (!isToday || !upcomingOnly) return timetable.slots;
    return timetable.slots.filter(slot => Date.parse(slot.time) >= nowMs);
  }, [timetable, isToday, upcomingOnly, nowMs]);

  const fixedCount = visibleSlots.filter(slot => slot.comparisonBasis === 'FIXED').length;
  const estimateCount = visibleSlots.length - fixedCount;

  const hourGroups = useMemo(() => {
    if (!timetable) return [];
    return groupSlotsByHour(visibleSlots, timetable.serviceDate);
  }, [timetable, visibleSlots]);

  const liveLeg: Segment | undefined = timetable && selectedVariant && currentStop && isToday && timetable.company?.liveArrivals ? {
    operator: timetable.route[1].split('+')[0],
    networkOperator: timetable.route[1],
    mode: timetable.route[5],
    routeNumber: timetable.route[2],
    networkRouteId: timetable.route[0],
    networkPatternId: selectedVariant.id,
    boardingIndex: timetable.boardingIndex,
    alightingIndex: selectedVariant.stops.length - 1,
    originStop: {
      id: currentStop.id,
      name: locale === 'en' ? currentStop.nameEn : currentStop.nameTc,
    },
    destinationStop: {
      id: String(selectedVariant.destination[0]),
      name: String(selectedVariant.destination[locale === 'en' ? 2 : 1]),
    },
  } : undefined;

  const name = (item: Pick<Company, 'nameEn' | 'nameTc'>) => item[locale === 'en' ? 'nameEn' : 'nameTc'];
  const stopName = (tuple: (string | number)[]) => String(tuple[locale === 'en' ? 2 : 1]);
  const minutesUntilNext = nextSlot ? Math.max(0, Math.ceil((Date.parse(nextSlot.time) - nowMs) / 60000)) : undefined;

  return <div className="timetable-browser">
    <section className="timetable-company-summary" aria-label={copy(locale, '政府資料營辦商', 'Companies in government data')}>
      <h2>{copy(locale, '政府資料提供的營辦商及網絡', 'Companies and networks in government data')}</h2>
      <p>{copy(locale, '小巴、渡輪、跨境及居民服務在來源中可能以服務組別列出，並非每家公司的獨立名單。', 'Minibus, ferry, cross-boundary and residents’ services may be grouped by the source rather than listed as individual companies.')}</p>
      <details><summary>{copy(locale, '查看全部 ', 'View all ')}{companies.length}{copy(locale, ' 個營辦商／網絡', ' companies / networks')}</summary>
        <div className="timetable-company-list">{companies.map(item => <div key={item.id}>
          <strong>{name(item)}</strong><span>{item.routeCount} {copy(locale, '條路線／變體', 'routes / variants')}</span>
          <small>{item.officialDocuments ? copy(locale, '官方班次、車費及服務條件文件', 'Official schedule, fare and service condition documents') : item.timetablePatterns ? item.scheduleRecords.toLocaleString() + ' ' + copy(locale, '筆時間表／班距記錄', 'schedule / headway records') : copy(locale, '未提供完整班次表', 'Full timetable not published')}
            {item.liveArrivals ? ' · ' + copy(locale, '可用即時到站', 'Available live arrivals') : ''}</small>
          <a href={item.urls[0]} target="_blank" rel="noreferrer">{copy(locale, '官方營辦商／服務資料 ↗', 'Official company / service information ↗')}</a>
        </div>)}</div>
      </details>
    </section>
    <div className="timetable-layout">
      <section className="timetable-route-picker" aria-label={copy(locale, '選擇路線', 'Choose route')}>
        <div className="timetable-mode-chips" role="group" aria-label={copy(locale, '交通工具類別', 'Transport mode')}>
          {MODE_FILTERS.map(item => <button type="button" key={item.id || 'ALL'} aria-pressed={mode === item.id}
            onClick={() => { setMode(item.id); setOffset(0); }}>
            {locale === 'en' ? item.en : item.zh}
          </button>)}
        </div>
        <label>{copy(locale, '公司／網絡', 'Company / network')}<select aria-label={copy(locale, '公司／網絡', 'Company / network')} value={company}
          onChange={event => { setCompany(event.target.value); setOffset(0); }}>
          <option value="">{copy(locale, '全部營辦商', 'All companies')}</option>{companies.map(item => <option key={item.id} value={item.id}>{name(item)} ({item.routeCount})</option>)}
        </select></label>
        <label>{copy(locale, '路線號碼或目的地', 'Route number or destination')}
          <div className="timetable-search-box">
            <input aria-label={copy(locale, '路線號碼或目的地', 'Route number or destination')} value={query}
              placeholder={copy(locale, '例如 A23、44、NR331、機場', 'e.g. A23, 44, NR331, Airport')}
              onChange={event => { setQuery(event.target.value); setOffset(0); }} />
            {query && <button type="button" className="timetable-search-clear" aria-label={copy(locale, '清除搜尋', 'Clear search')}
              onClick={() => { setQuery(''); setOffset(0); }}>×</button>}
          </div>
        </label>
        <p className="timetable-count">{total.toLocaleString()} {copy(locale, '條符合路線', 'matching routes')}{routeLoading ? ' · ' + copy(locale, '更新中…', 'Updating…') : ''}</p>
        <p className="timetable-note">{copy(locale, '按路線號碼排序：1、2、2A…10…A10、A11…NR2、NR10', 'Route number order: 1, 2, 2A…10…A10, A11…NR2, NR10')}</p>
        {routeError && <p role="alert">{routeError}</p>}
        <div className="timetable-route-list" aria-busy={routeLoading}>{routes.map(route => <button type="button" key={route.id} aria-pressed={route.routeIds?.includes(routeId) ?? route.id === routeId}
          onClick={() => selectRoute(route)}>
          <span className="route-badge route-stop-plate" style={routeBadgeStyle(route.operator, route.number)}><span className="route-badge-icon"><PlannerIcon name={modeIcon(route.mode)} size={18} /></span><strong>{route.number || route.operator}</strong></span>
          <span>{locale === 'en' ? route.nameEn : route.nameTc}<small>{name(companies.find(item => item.id === route.operator) ?? { nameEn: route.operator, nameTc: route.operator })}{(route.routeIds?.length ?? 0) > 1 && ' · ' + copy(locale, '多個服務方向', 'Service variants')}{route.operator === 'RESIDENTS' && <span className="timetable-pdf-tag">PDF</span>}</small></span>
        </button>)}</div>
        {routeLoading && <p role="status" className="timetable-note">{copy(locale, '正在載入路線…', 'Loading routes…')}</p>}
        {!routeLoading && routes.length < total && <button className="all-results-button" type="button" onClick={() => setOffset(routes.length)}>{copy(locale, '載入更多路線', 'Load more routes')}</button>}
      </section>
      <section className="timetable-panel" aria-label={copy(locale, '完整班次時間表', 'Full service timetable')}>
        <div className="timetable-date-controls">
          <label>{copy(locale, '服務日期（香港時間）', 'Service date (Hong Kong time)')}{weekdayLabel && <span className="timetable-weekday"> · {weekdayLabel}</span>}
            <input type="date" aria-label={copy(locale, '服務日期', 'Service date')} value={date} disabled={routeId.startsWith('residents:')}
              onInput={event => setDate(event.currentTarget.value)} onChange={event => setDate(event.target.value)} />
          </label>
          {!routeId.startsWith('residents:') ? <div className="timetable-date-presets" role="group" aria-label={copy(locale, '常用服務日期', 'Quick service dates')}>
            <button type="button" aria-pressed={date === datePresets.today} onClick={() => setDate(datePresets.today)}>{copy(locale, '今日', 'Today')}</button>
            <button type="button" aria-pressed={date === datePresets.tomorrow} onClick={() => setDate(datePresets.tomorrow)}>{copy(locale, '聽日', 'Tomorrow')}</button>
            <button type="button" aria-pressed={date === datePresets.saturday} onClick={() => setDate(datePresets.saturday)}>{copy(locale, '星期六', 'Sat')}</button>
            <button type="button" aria-pressed={date === datePresets.sunday} onClick={() => setDate(datePresets.sunday)}>{copy(locale, '星期日', 'Sun')}</button>
          </div> : <p className="timetable-note">{copy(locale, '居民巴士日期及服務時段以運輸署官方 PDF 文件為準。', 'Residents’ service operating days follow the official TD PDF document.')}</p>}
        </div>
        {!routeId && <div className="timetable-empty-state">
          <p>{copy(locale, '喺左邊揀一條路線，或試下以下常用／最近睇過嘅路線，查看全部已公布班次及班距。', 'Choose a route on the left, or pick a recent or popular route below to view full published departures and headways.')}</p>
          {recentRoutes.length > 0 && <div className="timetable-quick-section">
            <strong>{copy(locale, '最近瀏覽', 'Recently viewed')}</strong>
            <div className="timetable-quick-chips">{recentRoutes.map(item => <button type="button" key={item.id} onClick={() => selectRoute(item)}>
              <span className="route-badge" style={routeBadgeStyle(item.operator, item.number)}>{item.number}</span>
              <span>{locale === 'en' ? item.nameEn : item.nameTc}</span>
            </button>)}</div>
          </div>}
          <div className="timetable-quick-section">
            <strong>{copy(locale, '熱門路線捷徑', 'Quick route shortcuts')}</strong>
            <div className="timetable-quick-chips">{POPULAR_NUMBERS.map(number => <button type="button" key={number} onClick={() => void jumpToRouteNumber(number)}>
              <strong>{number}</strong>
            </button>)}</div>
          </div>
        </div>}
        {loading && <p role="status">{copy(locale, '正在載入時間表…', 'Loading timetable…')}</p>}
        {error && <p role="alert">{error}</p>}
        {residentsData && <>
          <h2><span className="route-badge route-stop-plate" style={routeBadgeStyle('RESIDENTS', residentsData.resident.number)}><span className="route-badge-icon"><PlannerIcon name="bus" size={18} /></span><strong>{residentsData.resident.number}</strong></span> {copy(locale, '居民巴士服務', 'Residents’ service')}</h2>
          <h3>{residentsData.resident[locale === 'en' ? 'nameEn' : 'nameTc']}</h3>
          <p>{copy(locale, '地區：', 'District: ')}{residentsData.resident[locale === 'en' ? 'districtEn' : 'districtTc']}</p>
          <p className="timetable-note">{copy(locale, '此服務以運輸署官方文件列出班次、車費、營辦商及乘搭條件；日期及適用乘客以文件為準。未有可核實的逐站座標及機讀日曆，因此暫不納入自動行程規劃或即時到站。', 'The TD document lists schedules, fares, operator and boarding conditions. Check the document for applicable dates and passenger eligibility. Verified stop coordinates and machine-readable calendars are not available in this directory, so these services are not yet used for automatic journey planning or live arrivals.')}</p>
          <p><a className="residents-document-link" href={residentsData.resident[locale === 'en' ? 'documentUrlEn' : 'documentUrlTc']} target="_blank" rel="noreferrer">{copy(locale, '開啟官方班次、車費及服務詳情（PDF） ↗', 'Open official timetable, fares and service details (PDF) ↗')}</a></p>
          <div className="residents-documents"><strong>{copy(locale, '官方服務文件', 'Official service documents')}</strong><p>{copy(locale, '查看完整班次、車費及乘搭條件：', 'View full schedules, fares and boarding conditions:')}</p>
            <a href={residentsData.resident.documentUrlTc} target="_blank" rel="noreferrer">中文 PDF ↗</a>
            <a href={residentsData.resident.documentUrlEn} target="_blank" rel="noreferrer">English PDF ↗</a>
          </div>
          <p className="timetable-note">{copy(locale, '目錄匯入日期：', 'Directory imported: ')}{residentsData.meta.importedOn} · <a href={residentsData.resident[locale === 'en' ? 'sourceUrlEn' : 'sourceUrlTc']} target="_blank" rel="noreferrer">{copy(locale, '運輸署核准路線目錄 ↗', 'TD approved service directory ↗')}</a></p>
        </>}
        {timetable && <>
          <h2><span className="route-badge route-stop-plate" style={routeBadgeStyle(timetable.route[1], timetable.route[2])}><span className="route-badge-icon"><PlannerIcon name={modeIcon(timetable.route[5])} size={18} /></span><strong>{timetable.route[2] || timetable.route[1]}</strong></span> {timetable.company ? name(timetable.company) : timetable.route[1]}</h2>
          {timetable.residentDocument && <p className="timetable-note"><a href={timetable.residentDocument[locale === 'en' ? 'documentUrlEn' : 'documentUrlTc']} target="_blank" rel="noreferrer">{copy(locale, '運輸署官方班次、車費及乘搭條件（PDF） ↗', 'TD official schedule, fares and boarding conditions (PDF) ↗')}</a></p>}
          <div className="timetable-variant-row">
            <label>{copy(locale, '方向／服務變體', 'Direction / service variant')}
              <select aria-label={copy(locale, '方向／服務變體', 'Direction / service variant')} value={timetable.selectedPattern}
                onChange={event => selectVariant(event.target.value)}>
                {timetable.variants.map(variant => <option key={variant.id} value={variant.id}>
                  {stopName(variant.origin)} → {stopName(variant.destination)}
                  {variant.special ? copy(locale, ' · 特別班次', ' · Special service') : ''}
                  {variant.activeOnDate === false ? copy(locale, '（當日無班次）', ' (No service on date)') : ''}
                </option>)}
              </select>
            </label>
            {reverseVariant && <button type="button" className="timetable-reverse-button"
              onClick={() => selectVariant(reverseVariant.id)}>
              ⇄ {copy(locale, '調轉方向', 'Reverse')}
            </button>}
          </div>
          <label>{copy(locale, '車站', 'Stop')}<select value={timetable.boardingIndex} onChange={event => { setStop(''); setPosition(event.target.value); }}>
            {selectedVariant?.stops.map(item => <option key={item.position} value={item.position}>
              {item.position + 1}. {locale === 'en' ? item.nameEn : item.nameTc}
              {typeof item.offsetMinutes === 'number' && item.offsetMinutes > 0 ? ` (+${item.offsetMinutes} ${copy(locale, '分鐘', 'min')})` : ''}
              {!item.canBoard ? copy(locale, '（只供落客）', ' (Alighting only)') : ''}
            </option>)}
          </select></label>
          <p className="timetable-note">{copy(locale, '包括跨午夜班次。班距及沿途到站時間按時間表推算。', 'Includes after-midnight trips. Headway and downstream times are estimated from the timetable.')}</p>
          {liveLeg && <details className="timetable-live-section" open>
            <summary>{copy(locale, '即時到站及班次預報', 'Live arrivals & departures')}</summary>
            <LegArrivalBoard key={(selectedVariant?.id ?? timetable.selectedPattern) + ':' + timetable.boardingIndex} leg={liveLeg} locale={locale} laterConnection={false}
              routeStop={currentStop?.canBoard ? 'departure' : 'arrival'} />
          </details>}
          {!timetable.timetablePublished ? <p role="status">{copy(locale, '此來源未提供完整班次時間表，請查閱營辦商資料或即時到站。', 'This source does not publish a full timetable. Check operator information or live arrivals.')}</p>
            : !timetable.calendarCovered ? <p role="status">{copy(locale, '此日期超出已匯入的服務日曆範圍。', 'This date is outside the imported service calendar coverage.')}</p>
              : !timetable.entries.length ? <p role="status">{copy(locale, '所選服務日沒有已公布班次。', 'No published service on this service date.')}</p> : <>
                {isToday && <div className={'timetable-next-card' + (nextSlot ? '' : ' is-ended')}>
                  {nextSlot ? <>
                    <div>
                      <small>{currentStop?.canBoard ? copy(locale, '下一班參考開出時間', 'Next reference departure') : copy(locale, '下一班參考到站時間', 'Next reference arrival')}</small>
                      <strong>{hongKongInputValue(new Date(nextSlot.time)).slice(11)}</strong>
                      <span className="timetable-next-countdown">
                        {minutesUntilNext === 0 ? copy(locale, '即將開出', 'Due now') : copy(locale, `約 ${minutesUntilNext} 分鐘後`, `In ~${minutesUntilNext} min`)}
                      </span>
                    </div>
                    <div className="timetable-next-meta">
                      <span>{nextSlot.comparisonBasis === 'FIXED' ? copy(locale, '原定班次', 'Scheduled') : copy(locale, '時間表估算', 'Timetable estimate')}</span>
                      {activeHeadway && <span>{copy(locale, '現行班距：每 ', 'Current headway: every ')}{activeHeadway.headwayMinutes} {copy(locale, '分鐘', 'min')}</span>}
                    </div>
                  </> : <div>
                    <small>{copy(locale, '今日時間表狀態', 'Today’s schedule status')}</small>
                    <strong>{copy(locale, '今日時間表已無餘下班次', 'No remaining times in today’s timetable')}</strong>
                  </div>}
                </div>}
                <div className="timetable-toolbar">
                  <span className="timetable-slot-count">
                    {fixedCount > 0 && copy(locale, `${fixedCount} 個公布時間`, `${fixedCount} published times`)}
                    {fixedCount > 0 && estimateCount > 0 && ' · '}
                    {estimateCount > 0 && copy(locale, `${estimateCount} 個推算時間`, `${estimateCount} estimated times`)}
                  </span>
                  <div className="timetable-toolbar-actions">
                    {isToday && <button type="button" aria-pressed={upcomingOnly} onClick={() => setUpcomingOnly(value => !value)}>
                      {copy(locale, '只看未開出', 'Upcoming only')}
                    </button>}
                    <div className="timetable-view-switch" role="group" aria-label={copy(locale, '顯示模式', 'View mode')}>
                      <button type="button" aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')}>{copy(locale, '時段網格', 'Hour grid')}</button>
                      <button type="button" aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}>{copy(locale, '詳細列表', 'List')}</button>
                    </div>
                  </div>
                </div>
                {viewMode === 'grid' ? <>
                  <p className="timetable-note timetable-legend">
                    <span><i className="legend-fixed" /> {copy(locale, '實框：原定固定班次', 'Solid: scheduled departure')}</span>
                    <span><i className="legend-estimate" /> {copy(locale, '虛線：按班距／站間推算', 'Dashed: headway / interpolated estimate')}</span>
                  </p>
                  {hourGroups.length === 0 ? <p role="status" className="timetable-note">{copy(locale, '今日時間表已無餘下班次。', 'No remaining times in today’s timetable.')}</p>
                    : <div className="timetable-hour-grid">{hourGroups.map(group => <div key={group.key} className="timetable-hour-row">
                      <div className="timetable-hour-label">
                        <strong>{group.hourLabel}</strong>
                        {group.nextDay && <small>{group.dayLabel}</small>}
                      </div>
                      <div className="timetable-hour-minutes">{group.slots.map(slot => {
                        const slotMs = Date.parse(slot.time);
                        const isPast = isToday && slotMs < nowMs;
                        const isNext = isToday && nextSlot?.time === slot.time;
                        const isEstimate = slot.comparisonBasis !== 'FIXED';
                        return <span key={slot.time}
                          className={'timetable-minute-pill' + (isPast ? ' is-past' : '') + (isNext ? ' is-next' : '') + (isEstimate ? ' is-estimate' : '')}
                          title={`${slot.nextDay ? group.dayLabel + ' ' : ''}${slot.hhmm} · ${isEstimate ? copy(locale, '時間表估算', 'Timetable estimate') : copy(locale, '原定班次', 'Scheduled')}`}>
                          <time dateTime={slot.time}>{slot.minute}</time>
                        </span>;
                      })}</div>
                    </div>)}</div>}
                </> : <table className="timetable-table"><thead><tr>
                  <th>{selectedVariant?.stops[timetable.boardingIndex]?.canBoard ? copy(locale, '開出（HKT）', 'Departure (HKT)') : copy(locale, '到站（HKT）', 'Arrival (HKT)')}</th>
                  <th>{copy(locale, '班次', 'Trip')}</th>
                </tr></thead><tbody>{visibleSlots.map(slot => {
                  const local = hongKongInputValue(new Date(slot.time));
                  const nextDay = local.slice(0, 10) !== timetable.serviceDate;
                  const slotMs = Date.parse(slot.time);
                  const isPast = isToday && slotMs < nowMs;
                  const isNext = isToday && nextSlot?.time === slot.time;
                  return <tr key={slot.time} className={(isPast ? 'is-past ' : '') + (isNext ? 'is-next' : '')}>
                    <td><time dateTime={slot.time}>{nextDay && local.slice(5, 10).replace('-', '/') + ' '}{local.slice(11)}</time></td>
                    <td>{slot.comparisonBasis === 'FIXED' ? copy(locale, '原定班次', 'Scheduled') : copy(locale, '時間表估算', 'Timetable estimate')}{isNext && <span className="timetable-next-tag">{copy(locale, '下一班', 'Next')}</span>}</td>
                  </tr>;
                })}</tbody></table>}
                <details><summary>{copy(locale, '原始時間表及班距', 'Published times and headways')}</summary>
                <table className="timetable-table"><thead><tr><th>{copy(locale, '出發（HKT）', 'Departure (HKT)')}</th><th>{copy(locale, '班次資料', 'Service')}</th></tr></thead>
                  <tbody>{timetable.entries.map(entry => <tr key={entry.id}>
                    <td>{hongKongTimeLabel(entry.start)}{entry.startMinute >= 1440 && <small> +{Math.floor(entry.startMinute / 1440)}d</small>}
                      {entry.kind === 'FREQUENCY' && <> – {hongKongTimeLabel(entry.end)}{entry.endMinute >= 1440 && <small> +{Math.floor(entry.endMinute / 1440)}d</small>}</>}</td>
                    <td>{entry.kind === 'FREQUENCY' ? copy(locale, '每 ', 'Every ') + entry.headwayMinutes + ' min' : copy(locale, '指定班次', 'Scheduled departure')}
                      {entry.estimatedStopTime && <small>{copy(locale, '中途站時間估算', 'Estimated intermediate stop time')}</small>}
                      {entry.calendarAdded && <span className="added-departure">{copy(locale, '（新增）', '(Added)')}</span>}</td>
                  </tr>)}</tbody></table>
                </details>
              </>}
          {timetable.meta.operatorSchedule && <p className="timetable-note"><a href={timetable.meta.operatorSchedule} target="_blank" rel="noreferrer">{copy(locale, '龍運官方時間表 ↗', 'Official Long Win timetable ↗')}</a></p>}
          <p className="timetable-note">{copy(locale, '運輸署時間表匯入日期：', 'TD timetable imported: ')}{timetable.meta.importedOn} · <a href={timetable.meta.source} target="_blank" rel="noreferrer">{copy(locale, '政府原始資料 ↗', 'Government source ↗')}</a></p>
        </>}
      </section>
    </div>
  </div>;
}
