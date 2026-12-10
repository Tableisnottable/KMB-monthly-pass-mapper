'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScoredRoute } from '../../engine/UpgradedScoringEngine';
import type { JourneyLocations, PlannerLocale } from './plannerUi';
import { copy, legOperator, modeIcon, routeBadgeStyle } from './plannerUi';
import { PlannerIcon } from './PlannerIcon';
import { hongKongTimeLabel } from '../../engine/journeyTime';
import { useLiveLocation } from './useLiveLocation';
import { navigationDistance, navigationProgress, navigationSteps, type NavigationEvidence, type NavigationStep } from '../../domain/navigationSteps';
import { LegArrivalBoard } from './LegArrivalBoard';
import { JourneyNotificationControl } from './JourneyNotificationControl';

export function JourneyNavigation({ route, places, locale, onStop, onPosition, onMap, onReplan }: {
  route: ScoredRoute; places: JourneyLocations; locale: PlannerLocale; onStop: () => void;
  onPosition: (position: GeolocationPosition | null) => void;
  onMap: () => void;
  onReplan: (position: GeolocationPosition, step: NavigationStep, signal: AbortSignal) => Promise<boolean>;
}) {
  const steps = useMemo(() => navigationSteps(route, places), [route, places]);
  const [stepIndex, setStep] = useState(0), [clock, setClock] = useState(Date.now);
  const current = steps[stepIndex], leg = current ? route.legs[current.legIndex] : undefined;
  const arrival = current?.kind === 'arrive';
  const gps = useLiveLocation(Boolean(current && !arrival));
  const [loaded, setLoaded] = useState(false);
  const proximity = useRef<NavigationEvidence | null>(null);
  const replanRequest = useRef<AbortController | null>(null);
  const [replanning, setReplanning] = useState(false);
  const [replanMessage, setReplanMessage] = useState('');
  useEffect(() => () => replanRequest.current?.abort(), []);
  const storageKey = 'compass-go-step:' + route.id;
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
      if (saved && Date.now() - saved.updated < 86400000 && Number.isInteger(saved.step) && saved.step >= 0 && saved.step < steps.length) setStep(saved.step);
    } catch { /* Manual progress remains available. */ }
    setLoaded(true);
  }, [storageKey]);
  useEffect(() => { if (loaded) try { sessionStorage.setItem(storageKey, JSON.stringify({ step: stepIndex, updated: Date.now() })); } catch {} }, [loaded, stepIndex, storageKey]);
  useEffect(() => { onPosition(gps.position); }, [gps.position, onPosition]);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const freshPosition = gps.status === 'live' && gps.position && clock - gps.position.timestamp <= 30_000 ? gps.position : null;
  const distance = current ? navigationDistance(freshPosition?.coords ?? null, current.to) : undefined;
  useEffect(() => {
    if (!loaded || replanning || !current || gps.status !== 'live' || !gps.position) { proximity.current = null; return; }
    const progress = navigationProgress(current, leg, gps.position, proximity.current, Date.now());
    proximity.current = progress.evidence;
    if (progress.advance) {
      setStep(index => Math.min(index + 1, steps.length - 1)); proximity.current = null;
    }
  }, [current, leg, stepIndex, gps.position, gps.status, steps.length, replanning, loaded]);
  const title = (step: NavigationStep) => step.kind === 'walk' ? copy(locale, '步行至 ', 'Walk to ') + step.to.name
    : step.kind === 'board' ? copy(locale, '在此上車：', 'Board at ') + step.from.name
    : step.kind === 'ride' ? copy(locale, '乘車至 ', 'Ride to ') + step.to.name
    : step.kind === 'alight' ? copy(locale, '在此下車：', 'Alight at ') + step.to.name
    : copy(locale, '已到達 ', 'Arrived at ') + step.to.name;
  const action = current?.kind === 'board' ? copy(locale, '我已上車', 'I’m on board')
    : current?.kind === 'ride' ? copy(locale, '已到下車站', 'Reached my stop')
    : current?.kind === 'alight' ? copy(locale, '我已下車', 'I’ve alighted') : copy(locale, '已到這裡', 'I’m here');
  const arrivalTime = Date.parse(route.arrivalTime ?? '');
  function clearProgress() { try { sessionStorage.removeItem(storageKey); } catch { /* Storage is optional. */ } }
  function end() { replanRequest.current?.abort(); clearProgress(); onStop(); }
  async function findAlternatives() {
    if (!current || replanRequest.current) return;
    if (gps.status !== 'live' || !gps.position || Date.now() - gps.position.timestamp > 30_000
      || navigationDistance(gps.position.coords, current.to) === undefined) {
      setReplanMessage(copy(locale, '等 GPS 準確定位後再試。', 'Wait for an accurate GPS fix, then try again.'));
      return;
    }
    const controller = new AbortController();
    replanRequest.current = controller;
    setReplanning(true);
    setReplanMessage('');
    try {
      const found = await onReplan(gps.position, current, controller.signal);
      if (found) clearProgress();
      else if (!controller.signal.aborted) setReplanMessage(copy(locale, '暫時搵唔到新路線。', 'No alternative found right now.'));
    } catch (error) {
      if (!controller.signal.aborted) setReplanMessage(error instanceof Error ? error.message : copy(locale, '重新規劃失敗。', 'Could not replan.'));
    } finally {
      replanRequest.current = null;
      if (!controller.signal.aborted) setReplanning(false);
    }
  }
  return <section className="journey-navigation" aria-label={copy(locale, '行程導航', 'Journey navigation')}>
    <header><span className="navigation-go">GO</span><strong>{arrival ? copy(locale, '已到達', 'You have arrived') : `${stepIndex + 1} / ${steps.length}`}</strong>
      <button type="button" className="navigation-map-toggle" onClick={onMap}><PlannerIcon name="pin" size={17} />{copy(locale, '地圖', 'Map')}</button>
      <button type="button" onClick={end}>{copy(locale, '結束', 'End')}</button></header>
    <div className="navigation-progress" role="progressbar" aria-label={copy(locale, '行程進度', 'Journey progress')} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={arrival ? steps.length : stepIndex}><span style={{ width: `${(arrival ? steps.length : stepIndex) / Math.max(1, steps.length) * 100}%` }} /></div>
    {current && <div className="navigation-instruction" aria-live="polite"><PlannerIcon name={current.kind === 'walk' ? 'walk' : current.kind === 'arrive' ? 'pin' : modeIcon(leg?.mode)} size={32} /><div>
      {leg && current.kind !== 'walk' && current.kind !== 'arrive' && <span className="navigation-route-badge" style={routeBadgeStyle(legOperator(leg), leg.routeNumber)}>{leg.routeNumber}</span>}
      <strong>{title(current)}</strong>
      {current.minutes !== undefined && <small>{Math.ceil(current.minutes)} min</small>}
      {current.kind === 'board' && leg?.mode === 'SUBWAY' && <small>
        <a className="departure-timetable-link" href="https://www.pokeguide.com/" target="_blank" rel="noreferrer">{copy(locale, '用 Pokeguide 查車廂及車門', 'Find carriage and door in Pokeguide')} ↗</a>
      </small>}
      {distance !== undefined && <small>{copy(locale, '直線約 ', 'About ')}{Math.round(distance)} m{copy(locale, '', ' straight-line')}</small>}
      {current.kind === 'ride' && distance !== undefined && distance < 250 && <b className="navigation-near-stop">{copy(locale, '即將到站 · 準備下車', 'Your stop is near · prepare to alight')}</b>}
    </div></div>}
    <div className="navigation-timing"><span>{copy(locale, '預計到達 ', 'Arrive ')}{Number.isFinite(arrivalTime) ? hongKongTimeLabel(route.arrivalTime!) : '—'}</span>
      <strong>{Number.isFinite(arrivalTime) ? Math.max(0, Math.ceil((arrivalTime - clock) / 60000)) + ' min' : '—'}</strong></div>
    {!arrival && <p role="status">{distance !== undefined ? copy(locale, 'GPS 自動更新', 'GPS auto progress') : gps.status === 'denied' ? copy(locale, '請允許定位，或按下一步繼續', 'Allow location, or continue using the buttons')
      : gps.status === 'paused' ? copy(locale, 'GPS 已暫停', 'GPS paused') : gps.status === 'unavailable' ? copy(locale, 'GPS 暫不可用，可手動繼續', 'GPS unavailable · continue manually') : copy(locale, '正在等候準確定位…', 'Waiting for an accurate location…')}</p>}
    {!arrival ? <div className="navigation-step-actions"><button type="button" disabled={!stepIndex || replanning} onClick={() => setStep(index => Math.max(0, index - 1))}>{copy(locale, '上一步', 'Back')}</button><button type="button" className="navigation-next" disabled={replanning} onClick={() => setStep(index => Math.min(index + 1, steps.length - 1))}>{action}<PlannerIcon name="arrow" size={18} /></button></div>
      : <button type="button" className="navigation-next" onClick={end}>{copy(locale, '完成行程', 'Finish journey')}</button>}
    {!arrival && <button className="navigation-replan" type="button" disabled={replanning} onClick={() => void findAlternatives()}>
      <PlannerIcon name="swap" size={17} />{replanning ? copy(locale, '正在重新規劃…', 'Finding alternatives…') : copy(locale, '從目前位置重新規劃', 'Replan from my location')}
    </button>}
    {replanMessage && <p role="status">{replanMessage}</p>}
    {(current?.kind === 'board' || current?.kind === 'walk') && leg && leg.mode !== 'WALK' && leg.networkPatternId &&
      <details className="journey-notification-settings" key={'notifications:' + leg.id}><summary>{copy(locale, '背景到站通知', 'Background arrival alerts')}</summary>
        <JourneyNotificationControl leg={leg} locale={locale} />
      </details>}
    {current?.kind === 'board' && leg && <LegArrivalBoard key={'arrivals:' + leg.id} leg={leg} locale={locale} laterConnection={false} />}
    <ol className="navigation-step-list" aria-label={copy(locale, '行程步驟', 'Journey steps')}>{steps.map((item, index) => <li key={item.id} className={index < stepIndex ? 'is-complete' : index === stepIndex ? 'is-current' : ''} aria-current={index === stepIndex ? 'step' : undefined}>
      <span>{index < stepIndex ? '✓' : index + 1}</span><div><strong>{title(item)}</strong>{item.kind === 'board' && <small>{route.legs[item.legIndex].routeNumber}</small>}</div>
    </li>)}</ol>
  </section>;
}
