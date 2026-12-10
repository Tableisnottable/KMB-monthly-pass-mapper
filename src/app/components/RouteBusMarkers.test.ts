import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RouteBusMarkers } from './RouteBusMarkers';
import { useAutoRefresh } from './useAutoRefresh';

vi.mock('./useAutoRefresh', () => ({ useAutoRefresh: vi.fn() }));

describe('Automatic route bus map markers', () => {
  it.each([['KMB', 30_000], ['KMB+CTB', 60_000]])('automatically loads %s buses without a floating switch', (operator, interval) => {
    vi.mocked(useAutoRefresh).mockClear();
    const html = renderToStaticMarkup(createElement(RouteBusMarkers, {
      map: {} as never, patternId: 'td:1', stops: [], operator, number: '1', locale: 'en', onStop: vi.fn(),
    }));

    expect(html).toBe('');
    expect(useAutoRefresh).toHaveBeenCalledWith('td:1', expect.any(Function), interval, true);
  });
});
