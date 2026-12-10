import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RouteWeightSettings } from './RouteWeightSettings';
import { DEFAULT_WEIGHTS, weightFromPercent } from '../../engine/routeWeights';

describe('Importance percentage buttons', () => {
  it.each(['en', 'zh'] as const)('renders five choices per setting and six selected 100%% defaults in %s', locale => {
    const html = renderToStaticMarkup(createElement(RouteWeightSettings, { value: DEFAULT_WEIGHTS, onChange() {}, locale }));
    const primary = html.slice(0, html.indexOf('<details>'));
    expect(primary.match(/<output>100%<\/output>/g)).toHaveLength(6);
    expect(primary.match(/role="group"/g)).toHaveLength(6);
    expect(primary.match(/aria-pressed="true">100%/g)).toHaveLength(6);
    for (const percent of [0, 50, 100, 150, 200]) expect(primary.match(new RegExp('>' + percent + '%</button>', 'g'))).toHaveLength(6);
    expect(primary).not.toContain('type="range"');
    expect(html).toContain(locale === 'en' ? '100% Normal' : '100% 正常');
  });
  it.each([0, 50, 150, 200])('selects the saved %s%% choice independently', percent => {
    const html = renderToStaticMarkup(createElement(RouteWeightSettings, {
      value: { ...DEFAULT_WEIGHTS, walk: weightFromPercent('walk', percent) }, onChange() {}, locale: 'zh',
    }));
    const primary = html.slice(0, html.indexOf('<details>'));
    expect(primary.match(/aria-pressed="true">100%/g)).toHaveLength(5);
    expect(primary).toContain('aria-pressed="true">' + percent + '%</button>');
  });
});
