'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copy, type PlannerLocale } from './plannerUi';
import { PlannerIcon } from './PlannerIcon';

export function DevicePreview({ locale }: { locale: PlannerLocale }) {
  const [embedded, setEmbedded] = useState(true);
  const [device, setDevice] = useState<'phone' | 'tablet' | null>(null);
  const [url, setUrl] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { setEmbedded(window.self !== window.top); }, []);
  useEffect(() => {
    if (device && !dialog.current?.open) dialog.current?.showModal();
    if (!device) dialog.current?.close();
  }, [device]);
  if (embedded) return null;
  return <>
    <button className="device-preview-toggle" type="button" onClick={() => { setUrl(window.location.href); setDevice('phone'); }}
      aria-label={copy(locale, '手機及平板預覽', 'Phone and tablet preview')}><PlannerIcon name="monitor" size={20} /><span>{copy(locale, '畫面', 'View')}</span></button>
    {createPortal(<dialog className="device-preview-dialog" ref={dialog} aria-labelledby={titleId} onCancel={() => setDevice(null)} onClose={() => setDevice(null)}>
      <header><strong id={titleId}>{copy(locale, '畫面預覽', 'Display preview')}</strong>
        <div role="group" aria-label={copy(locale, '裝置畫面', 'Device view')}>
          <button type="button" onClick={() => setDevice(null)}>{copy(locale, '電腦', 'Desktop')}</button>
          <button type="button" aria-pressed={device === 'phone'} onClick={() => setDevice('phone')}>{copy(locale, '手機', 'Phone')}</button>
          <button type="button" aria-pressed={device === 'tablet'} onClick={() => setDevice('tablet')}>{copy(locale, '平板 / iPad', 'Tablet / iPad')}</button>
        </div>
        <button type="button" onClick={() => setDevice(null)} aria-label={copy(locale, '關閉畫面預覽', 'Close display preview')}><PlannerIcon name="close" size={22} /></button>
      </header>
      {device && <iframe src={url} title={copy(locale, '裝置畫面預覽', 'Device screen preview')} className={'device-preview-frame is-' + device} />}
    </dialog>, document.body)}
  </>;
}
