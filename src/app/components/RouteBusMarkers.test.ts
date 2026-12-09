import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RouteBusMarkers } from './RouteBusMarkers';

describe('Route bus map controls', () => {
  it('keeps unverified vehicle markers off until the user requests them', () => {
    const html = renderToStaticMarkup(createElement(RouteBusMarkers, {
      map: {} as never, patternId: 'td:1', stops: [], operator: 'KMB', number: '1', locale: 'en', onStop: vi.fn(),
    }));

    expect(html).toContain('Show buses');
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
    expect(html).not.toContain('Not live GPS');
  });
});
