import type * as Leaflet from 'leaflet';

export type BasemapStyle = 'light' | 'street';

export function createBasemapLayer(L: typeof Leaflet, style: BasemapStyle): Leaflet.TileLayer {
  return style === 'light'
    ? L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
        maxZoom: 20,
        subdomains: 'abcd',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      })
    : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
}

/** Attaches the clean light basemap and automatically falls back to OSM if initial tiles fail. */
export function attachBasemapWithFallback(
  L: typeof Leaflet,
  map: Leaflet.Map,
  options?: { onError?: (hasError: boolean) => void; onFallback?: () => void },
): Leaflet.TileLayer {
  const light = createBasemapLayer(L, 'light').addTo(map);
  let loaded = false;
  let errors = 0;
  light.on('tileload', () => {
    loaded = true;
    options?.onError?.(false);
  });
  light.on('tileerror', () => {
    errors += 1;
    if (!loaded && errors >= 3) {
      light.remove();
      const street = createBasemapLayer(L, 'street').addTo(map);
      street.on('tileload', () => options?.onError?.(false));
      street.on('tileerror', () => options?.onError?.(true));
      options?.onFallback?.();
    } else {
      options?.onError?.(true);
    }
  });
  return light;
}
