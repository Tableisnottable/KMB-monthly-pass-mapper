export const APP_VERSION = '1.3.0';
export const RELEASE_DATE = '2026-12-26';
export const RELEASE_CHANGES = [
  ['全新 Citymapper 風格淺色介面、可切換比例嘅手機底部面板，以及全站統一簡潔淺色地圖（支援自動退回 OpenStreetMap）。', 'New Citymapper-inspired light interface, adjustable mobile bottom sheet, and unified clean light maps with automatic OpenStreetMap fallback.'],
  ['地圖預設顯示附近港鐵、輕鐵、渡輪、電車及巴士／小巴站，撳站即睇即時到站班次及設為起終點。', 'Maps now display nearby MTR, Light Rail, ferry, tram and bus/minibus stops with 1-tap live departures and endpoint selection.'],
  ['首頁新增快速路線搜尋、收藏車站（每 30 秒自動更新即時倒數）、最近地點及 GPS 附近車站。', 'Home panel adds instant route search, pinned stops with 30-second live ETA refresh, recent places, and GPS nearby stops.'],
  ['官方九巴／城巴／港鐵／輕鐵／專線小巴即時 API 優先由瀏覽器直連並持久化九巴站表，顯著減少等待時間。', 'Official KMB, Citybus, MTR, LRT and GMB live feeds now connect directly from the browser with persistent KMB stop caching for faster arrivals.'],
] as const;
