import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Protocol } from 'pmtiles';
import './style.css';
import {
  DATA,
  EXAGGERATION_MAX,
  EXAGGERATION_MIN,
  FONT_BOLD,
  FONT_REGULAR,
  GROUP_LAYERS,
  INITIAL_STATE,
  PEAK_ICON_SVG,
  PROJECT_URL,
  buildStyle,
  dataUrl,
  getInitialView,
} from './config.js';
import { SearchIndex } from './search.js';
import { updateScaleUI } from './scale.js';
import * as popups from './popups.js';
import { clamp, escapeHtml, formatElevation, formatInteger } from './utils.js';

// MapLibre GL JS v6 loads its worker from a real URL. Vite must emit and
// resolve that worker itself; without this the map never finishes loading.
maplibregl.setWorkerUrl(workerUrl);

/* ==========================================================================
   DOM references & state
   ========================================================================== */

const byId = (id) => document.getElementById(id);

const els = {
  loadingScreen: byId('loadingScreen'),
  searchCard: byId('searchCard'),
  searchInput: byId('searchInput'),
  searchClear: byId('searchClear'),
  searchResults: byId('searchResults'),
  quickRow: byId('quickRow'),
  layerCard: byId('layerCard'),
  layerToggles: byId('layerToggles'),
  basemapSwitch: byId('basemapSwitch'),
  basemapButtons: Array.from(document.querySelectorAll('.seg-btn[data-basemap]')),
  layerCheckboxes: Array.from(document.querySelectorAll('#layerToggles input[data-layer]')),
  stretchSlider: byId('stretchSlider'),
  exagValue: byId('exagValue'),
  exagValueDock: byId('exagValueDock'),
  exagButtons: Array.from(document.querySelectorAll('.dock-ticks button[data-exag]')),
  metricFrame: byId('metricFrame'),
  metricLabel: byId('metricLabel'),
  imperialFrame: byId('imperialFrame'),
  imperialLabel: byId('imperialLabel'),
  scaleRatio: byId('scaleRatio'),
  spanEW: byId('spanEW'),
  spanNS: byId('spanNS'),
  verticalGauge: byId('verticalGauge'),
  verticalBar: byId('verticalBar'),
  verticalTicks: byId('verticalTicks'),
  verticalRatio: byId('verticalRatio'),
  verticalInner: document.querySelector('#verticalGauge .vg-inner'),
  coordLon: byId('coordLon'),
  coordLat: byId('coordLat'),
  coordElev: byId('coordElev'),
  compassBtn: byId('compassBtn'),
  compassRose: byId('compassRose'),
  zoomInBtn: byId('zoomInBtn'),
  zoomOutBtn: byId('zoomOutBtn'),
  resetViewBtn: byId('resetViewBtn'),
  fullscreenBtn: byId('fullscreenBtn'),
  infoBtn: byId('infoBtn'),
  mobileInfoBtn: byId('mobileInfoBtn'),
  mobileScaleToggle: byId('mobileScaleToggle'),
  infoModal: byId('infoModal'),
  toast: byId('toast'),
  statSettlements: byId('statSettlements'),
  statChinese: byId('statChinese'),
  statPeaks: byId('statPeaks'),
  statRivers: byId('statRivers'),
  modalStatSettlements: byId('modalStatSettlements'),
  modalStatPeaks: byId('modalStatPeaks'),
  modalStatRivers: byId('modalStatRivers'),
  modalStatRanges: byId('modalStatRanges'),
};

const state = {
  basemap: INITIAL_STATE.basemap,
  exaggeration: INITIAL_STATE.exaggeration,
  layers: { ...INITIAL_STATE.layers },
  mapLoaded: false,
  pointer: null,
  terrainWarningShown: false,
};

let map = null;
let searchIndex = null;
let activePopup = null;
let selectionToken = 0;
let loadingHidden = false;
let toastTimer = 0;
let currentSearchItems = [];
let activeSearchIndex = -1;
let searchDebounce = 0;
let searchSeq = 0;
let lookups = { provinces: {}, cities: {}, kinds: {} };
let riverInfo = {};
let preModalFocus = null;
let scaleRaf = 0;
let terrainRaf = 0;

const EMPTY_FEATURES = { type: 'FeatureCollection', features: [] };

const INTERACTIVE_LAYERS = [
  'places-village',
  'places-town',
  'places-major',
  'peak-famous',
  'peak-curated',
  'peak-high',
  'peak-mid',
  'peak-low',
  'range-major',
  'range-minor',
  'river-label-1',
  'river-label-2',
  'lake-labels',
  'lake-dots',
  'river-line',
  'places-dots-major',
  'places-dots-town',
  'places-dots-village',
  'province-labels',
];

// Ranges allowed to label the national overview. The rest appear once the
// viewer has zoomed in far enough (range-minor, minzoom 5.2).
// On a phone the whole-country overview is too small for range/summit labels;
// cities, rivers and boundaries still annotate it, and summits appear as soon
// as the user zooms in slightly.
const SUMMIT_OVERVIEW_MIN_ZOOM = window.innerWidth <= 520 ? 3.0 : 2.3;

const MAJOR_RANGES = [
  '喜马拉雅山脉',
  '喀喇昆仑山脉',
  '昆仑山脉',
  '天山山脉',
  '阿尔泰山脉',
  '祁连山脉',
  '冈底斯山脉',
  '念青唐古拉山脉',
  '唐古拉山脉',
  '巴颜喀拉山脉',
  '横断山脉',
  '秦岭',
  '大兴安岭',
];

const PEAK_LABEL = [
  'format',
  ['get', 'n'],
  { 'font-scale': 1 },
  ' ',
  {},
  ['to-string', ['get', 'e']],
  { 'font-scale': 0.8, 'text-color': '#ffd58f' },
  ' m',
  { 'font-scale': 0.8, 'text-color': '#ffd58f' },
];

/* ==========================================================================
   Small async helpers
   ========================================================================== */

async function fetchJson(path) {
  const response = await fetch(dataUrl(path), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
  return response.json();
}

function loadImageFromSvg(svg) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('无法载入 SVG 图标'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function showToast(message, duration = 3400) {
  if (!els.toast) return;
  window.clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add('is-show');
  toastTimer = window.setTimeout(() => els.toast.classList.remove('is-show'), duration);
}

function terrainElevation(lngLat) {
  if (!map || !state.mapLoaded) return null;
  try {
    // MapLibre returns terrain elevations already multiplied by the current
    // vertical exaggeration; divide it back out for real-world metres.
    const elevation = map.queryTerrainElevation(lngLat);
    if (!Number.isFinite(elevation)) return null;
    // Before all DEM tiles arrive, queryTerrainElevation reports 0 in places
    // where no tile has loaded yet. Surface "—" for that ambiguous zero while
    // still showing useful non-zero local values as soon as they exist.
    if (elevation === 0 && typeof map.isSourceLoaded === 'function' && !map.isSourceLoaded('terrain-dem')) {
      return null;
    }
    return elevation / (Number(state.exaggeration) || 1);
  } catch {
    return null;
  }
}

/* ==========================================================================
   Boot & map creation
   ========================================================================== */

async function init() {
  searchIndex = new SearchIndex();
  bindUiEvents();
  bindSearchEvents();

  if (window.matchMedia('(max-width: 980px)').matches && els.layerCard) {
    els.layerCard.open = false;
  }

  try {
    const protocol = new Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
  } catch (error) {
    console.warn('[atlas] PMTiles protocol registration warning:', error?.message || error);
  }

  try {
    const view = getInitialView();
    map = new maplibregl.Map({
      container: 'map',
      style: buildStyle(),
      center: view.center,
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      minZoom: 2,
      maxZoom: 19,
      maxPitch: 75,
      hash: true,
      attributionControl: false,
      canvasContextAttributes: { antialias: true, powerPreference: 'high-performance' },
      localIdeographFontFamily: '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif',
      trackResize: true,
    });
  } catch (error) {
    showFatal(error);
    return;
  }

  window.__atlas = { map, state, searchIndex };

  map.addControl(
    new maplibregl.AttributionControl({
      compact: true,
      customAttribution: `<a href="${PROJECT_URL}" target="_blank" rel="noopener noreferrer">华夏山川 · 开源项目</a>`,
    }),
    'bottom-right',
  );
  map.addControl(new maplibregl.LogoControl({ maxWidth: 78 }), 'bottom-left');

  // MapLibre expands the compact attribution once on creation. Collapse it to
  // its "i" button by default; users can still open it for full credits.
  const attributionEl = document.querySelector('.maplibregl-ctrl-attrib');
  attributionEl?.classList.remove('maplibregl-compact-show');
  attributionEl?.removeAttribute('open');

  map.on('load', handleMapLoad);
  map.on('error', handleMapError);

  loadStaticData();
  syncExaggerationUI();
  applyStatsPlaceholders();

  searchIndex.ready.catch((error) => {
    console.warn('[atlas] search index not ready:', error?.message || error);
  });

  window.setTimeout(hideLoading, 15000);
  window.setTimeout(() => scheduleUIUpdate(), 400);
  // A slow, cheap heartbeat keeps the point elevation and vertical ruler in
  // sync as DEM tiles trickle in after camera stops (and after long flights).
  window.setInterval(() => scheduleUIUpdate(), 1500);
}

function showFatal(error) {
  console.error('[atlas] fatal:', error);
  if (!els.loadingScreen) return;
  els.loadingScreen.innerHTML = `
    <div class="loading-inner">
      <div class="loading-eyebrow">WEBGL REQUIRED</div>
      <div class="loading-title">无法启动三维地图</div>
      <p class="loading-sub">请使用支持 WebGL 2 的现代浏览器（Chrome、Edge、Firefox 或 Safari），并确认已开启硬件加速后刷新页面。</p>
    </div>`;
}

function hideLoading() {
  if (loadingHidden) return;
  loadingHidden = true;
  document.body.classList.add('is-ready');
  els.loadingScreen?.classList.add('is-hidden');
  window.setTimeout(() => {
    if (els.loadingScreen) els.loadingScreen.style.display = 'none';
  }, 900);
}

async function handleMapLoad() {
  try {
    await addMapImages();
  } catch (error) {
    console.warn('[atlas] image icons unavailable:', error?.message || error);
  }

  try {
    addOverlayLayers();
    state.mapLoaded = true;
    setBasemap(state.basemap);
    applyTerrainNow();
    applyLayerVisibility();
    bindMapPointerEvents();
    bindMapHoverEvents();
    map.on('click', handleMapClick);
    scheduleUIUpdate();
    map.once('idle', hideLoading);
    // Imagery and DEM tiles may still be streaming when the style is ready.
    // Reveal the controls after a short grace period instead of holding the
    // whole atlas hostage to every last tile.
    window.setTimeout(hideLoading, 4200);
  } catch (error) {
    console.error('[atlas] layer setup failed:', error);
    showToast('地图图层初始化出现问题，部分功能可能不可用。', 6000);
    window.setTimeout(hideLoading, 600);
  }
}

function handleMapError(event) {
  const sourceId = event?.sourceId || '';
  const message = event?.error?.message || '';
  if (sourceId === 'terrain-dem' && !state.terrainWarningShown) {
    state.terrainWarningShown = true;
    window.setTimeout(() => {
      showToast('部分高程瓦片加载失败，地形可能不完整；请检查网络后刷新。', 5200);
    }, 1200);
  }
  if (message && !/abort|failed to fetch/i.test(message)) {
    console.warn(`[atlas] map warning${sourceId ? ` (${sourceId})` : ''}: ${message}`);
  }
}

/* ==========================================================================
   Static data (stats, lookups, river facts)
   ========================================================================== */

async function loadStaticData() {
  const [statsResult, lookupsResult, riverResult] = await Promise.allSettled([
    fetchJson(DATA.stats),
    fetchJson(DATA.lookups),
    fetchJson(DATA.riverInfo),
  ]);

  if (lookupsResult.status === 'fulfilled') lookups = lookupsResult.value;
  if (riverResult.status === 'fulfilled') riverInfo = riverResult.value;

  if (statsResult.status === 'fulfilled') {
    const stats = statsResult.value;
    setText(els.statSettlements, formatInteger(stats.settlements));
    setText(els.statChinese, formatInteger(stats.settlementsWithChineseName));
    setText(els.statPeaks, formatInteger(stats.peaks));
    setText(els.statRivers, formatInteger(stats.riverSegments));
    setText(els.modalStatSettlements, formatInteger(stats.settlements));
    setText(els.modalStatPeaks, formatInteger(stats.peaks));
    setText(els.modalStatRivers, formatInteger(stats.riverSegments));
    setText(els.modalStatRanges, formatInteger(stats.ranges));
  } else {
    console.warn('[atlas] stats unavailable:', statsResult.reason?.message || statsResult.reason);
  }

  if (lookupsResult.status === 'rejected') console.warn('[atlas] lookups unavailable');
  if (riverResult.status === 'rejected') console.warn('[atlas] river info unavailable');
}

function setText(element, text) {
  if (element) element.textContent = text;
}

function applyStatsPlaceholders() {
  for (const element of [
    els.statSettlements,
    els.statChinese,
    els.statPeaks,
    els.statRivers,
    els.modalStatSettlements,
    els.modalStatPeaks,
    els.modalStatRivers,
    els.modalStatRanges,
  ]) {
    if (element && !element.textContent.trim()) element.textContent = '—';
  }
}

/* ==========================================================================
   Map images & overlay layers
   ========================================================================== */

async function addMapImages() {
  if (!map.hasImage('peak-icon')) {
    const image = await loadImageFromSvg(PEAK_ICON_SVG);
    map.addImage('peak-icon', image, { pixelRatio: 2 });
  }
}

function addOverlayLayers() {
  // --- Administrative boundaries -----------------------------------------
  map.addLayer({
    id: 'boundary-extra',
    type: 'line',
    source: 'extra',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#f3d4a2',
      'line-opacity': 0.55,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 6, 1.0, 10, 1.4],
      'line-dasharray': [2, 2],
    },
  });

  map.addLayer({
    id: 'boundary-prefecture',
    type: 'line',
    source: 'prefectures',
    minzoom: 5.2,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#f5e8d4',
      'line-opacity': 0.36,
      'line-width': ['interpolate', ['linear'], ['zoom'], 5.2, 0.35, 9, 0.65, 14, 1.15],
      'line-dasharray': [2, 2.4],
    },
  });

  map.addLayer({
    id: 'boundary-province',
    type: 'line',
    source: 'provinces',
    minzoom: 2.0,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#f3d2a0',
      'line-opacity': 0.64,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.65, 7, 1.1, 12, 1.9],
      'line-dasharray': [5, 2.5],
    },
  });

  map.addLayer({
    id: 'boundary-country-casing',
    type: 'line',
    source: 'outline',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': 'rgba(6, 15, 27, 0.72)',
      'line-opacity': 0.85,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 2.2, 8, 4.4, 14, 6],
    },
  });

  map.addLayer({
    id: 'boundary-country',
    type: 'line',
    source: 'outline',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#ffe2ae',
      'line-opacity': 0.94,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.1, 8, 2.1, 14, 2.8],
    },
  });

  // --- Rivers & lakes ------------------------------------------------------
  map.addLayer({
    id: 'river-casing',
    type: 'line',
    source: 'rivers',
    minzoom: 2.0,
    maxzoom: 11.6,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': 'rgba(4, 20, 35, 0.82)',
      'line-opacity': 0.7,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.8, 8, 3.2, 12, 5.2],
    },
  });

  map.addLayer({
    id: 'river-line',
    type: 'line',
    source: 'rivers',
    minzoom: 2.0,
    maxzoom: 11.6,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#47c5fb',
      'line-opacity': 0.86,
      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.7, 8, 1.45, 12, 2.4],
      'line-blur': 0.12,
    },
  });

  map.addLayer({
    id: 'lake-dots',
    type: 'circle',
    source: 'lakes',
    minzoom: 4.4,
    maxzoom: 12,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4.4, 2, 9, 3.2],
      'circle-color': '#73d5ff',
      'circle-opacity': 0.82,
      'circle-stroke-color': 'rgba(5, 22, 38, 0.9)',
      'circle-stroke-width': 0.9,
      'circle-pitch-alignment': 'map',
    },
  });

  // --- Mountain range labels ----------------------------------------------
  // Major ranges label the overview and are allowed to overlap; minor ranges
  // join at higher zoom and participate in normal collision detection.
  addRangeLayer({
    id: 'range-minor',
    filter: ['!', ['in', ['get', 'n'], ['literal', MAJOR_RANGES]]],
    minzoom: 5.2,
    size: ['interpolate', ['linear'], ['zoom'], 5.2, 11, 8.4, 14],
    allowOverlap: false,
  });
  addRangeLayer({
    id: 'range-major',
    filter: ['in', ['get', 'n'], ['literal', MAJOR_RANGES]],
    minzoom: SUMMIT_OVERVIEW_MIN_ZOOM,
    size: ['interpolate', ['linear'], ['zoom'], 3, 11.2, 4.4, 15, 7, 18],
    allowOverlap: true,
  });

  // --- Settlement markers (PMTiles source layer "places") ------------------
  // Only higher-order seats are dotted at overview zoom: drawing all 12.5k
  // township dots over the whole country turns eastern China into speckle.
  map.addLayer({
    id: 'places-dots-major',
    type: 'circle',
    source: 'places',
    'source-layer': 'places',
    filter: ['<=', ['get', 'k'], 3],
    minzoom: 2.0,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 2.3, 2.2, 6, 3.2, 11, 4.5],
      'circle-color': '#ffe7b4',
      'circle-opacity': 0.95,
      'circle-stroke-color': 'rgba(7, 17, 30, 0.9)',
      'circle-stroke-width': 1,
      'circle-pitch-alignment': 'map',
    },
  });

  map.addLayer({
    id: 'places-dots-town',
    type: 'circle',
    source: 'places',
    'source-layer': 'places',
    filter: ['all', ['>=', ['get', 'k'], 4], ['<=', ['get', 'k'], 5]],
    minzoom: 5.8,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5.8, 1.7, 10, 2.2, 14, 2.7],
      'circle-color': '#f5ebd8',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 5.8, 0.78, 10, 0.62],
      'circle-stroke-color': 'rgba(7, 17, 30, 0.86)',
      'circle-stroke-width': 0.8,
      'circle-pitch-alignment': 'map',
    },
  });

  map.addLayer({
    id: 'places-dots-village',
    type: 'circle',
    source: 'places',
    'source-layer': 'places',
    filter: ['>=', ['get', 'k'], 6],
    minzoom: 9.5,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9.5, 1.2, 13, 1.8, 17, 2.4],
      'circle-color': '#e4f0ff',
      'circle-opacity': ['interpolate', ['linear'], ['zoom'], 9.5, 0.68, 14, 0.5],
      'circle-stroke-color': 'rgba(7, 17, 30, 0.85)',
      'circle-stroke-width': 0.6,
      'circle-pitch-alignment': 'map',
    },
  });

  // Layer order is meaningful for symbol collision priority: layers added
  // later are placed first. Villages yield to towns, towns to cities, and
  // major cities yield to summits and province labels.
  map.addLayer({
    id: 'places-village',
    type: 'symbol',
    source: 'places',
    'source-layer': 'places',
    filter: ['>=', ['get', 'k'], 6],
    minzoom: 10,
    layout: {
      'text-field': ['get', 'n'],
      'text-font': [FONT_REGULAR],
      'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10.2, 14, 11.4, 18, 12.8],
      'text-max-width': 9,
      'text-padding': 3,
      'text-optional': false,
      'symbol-sort-key': ['get', 'o'],
      'text-letter-spacing': 0.02,
    },
    paint: {
      'text-color': '#e8f0fc',
      'text-halo-color': 'rgba(5, 14, 26, 0.94)',
      'text-halo-width': 1.35,
      'text-halo-blur': 0.3,
    },
  });

  map.addLayer({
    id: 'places-town',
    type: 'symbol',
    source: 'places',
    'source-layer': 'places',
    filter: ['all', ['>=', ['get', 'k'], 4], ['<=', ['get', 'k'], 5]],
    minzoom: 6.1,
    layout: {
      'text-field': ['get', 'n'],
      'text-font': [FONT_REGULAR],
      'text-size': ['interpolate', ['linear'], ['zoom'], 6.1, 9.8, 10, 11.6, 14, 13],
      'text-max-width': 9,
      'text-padding': 3,
      'text-optional': false,
      'symbol-sort-key': ['get', 'o'],
    },
    paint: {
      'text-color': '#f5efe3',
      'text-halo-color': 'rgba(5, 14, 26, 0.94)',
      'text-halo-width': 1.45,
      'text-halo-blur': 0.35,
    },
  });

  map.addLayer({
    id: 'places-major',
    type: 'symbol',
    source: 'places',
    'source-layer': 'places',
    filter: ['<=', ['get', 'k'], 3],
    minzoom: 2.1,
    layout: {
      'text-field': ['get', 'n'],
      'text-font': [FONT_BOLD],
      'text-size': ['interpolate', ['linear'], ['zoom'], 3.2, 10.2, 6, 12.4, 10, 14],
      'text-max-width': 10,
      'text-padding': 4,
      'text-optional': false,
      'symbol-sort-key': ['get', 'o'],
      'text-letter-spacing': 0.02,
    },
    paint: {
      'text-color': '#fff8ea',
      'text-halo-color': 'rgba(5, 14, 26, 0.96)',
      'text-halo-width': 1.6,
      'text-halo-blur': 0.4,
    },
  });

  // --- River & lake labels -------------------------------------------------
  addRiverLabelLayer('river-label-2', 2, 5.2);
  addRiverLabelLayer('river-label-1', 1, 2.1);

  map.addLayer({
    id: 'lake-labels',
    type: 'symbol',
    source: 'lakes',
    minzoom: 5.0,
    maxzoom: 12,
    layout: {
      'text-field': ['get', 'n'],
      'text-font': [FONT_REGULAR],
      'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 9, 12],
      'text-padding': 3,
      'text-max-width': 8,
      'symbol-sort-key': ['-', ['get', 'e']],
    },
    paint: {
      'text-color': '#b8ecff',
      'text-halo-color': 'rgba(3, 16, 29, 0.94)',
      'text-halo-width': 1.45,
      'text-halo-blur': 0.3,
    },
  });

  // --- Peaks: low → mid → high → famous (highest collision priority) ------
  addPeakLayer({
    id: 'peak-low',
    filter: ['all', ['==', ['get', 'f'], 0], ['<', ['get', 'e'], 3500]],
    minzoom: 8.4,
    icon: false,
    textSize: ['interpolate', ['linear'], ['zoom'], 8.4, 9.4, 12, 10.8, 16, 12.2],
    textColor: '#f2e8d6',
  });

  addPeakLayer({
    id: 'peak-mid',
    filter: ['all', ['==', ['get', 'f'], 0], ['>=', ['get', 'e'], 3500], ['<', ['get', 'e'], 6000]],
    minzoom: 6.2,
    icon: true,
    iconSize: ['interpolate', ['linear'], ['zoom'], 6.2, 0.5, 10, 0.64, 14, 0.75],
    textSize: ['interpolate', ['linear'], ['zoom'], 6.2, 9.8, 10, 11, 14, 12.6],
    textColor: '#f7eedc',
  });

  addPeakLayer({
    id: 'peak-high',
    filter: ['all', ['==', ['get', 'f'], 0], ['>=', ['get', 'e'], 6000]],
    minzoom: 4.4,
    icon: true,
    iconSize: ['interpolate', ['linear'], ['zoom'], 4.4, 0.58, 8, 0.72, 12, 0.84],
    textSize: ['interpolate', ['linear'], ['zoom'], 4.4, 10, 8, 11.6, 12, 13.2],
    textColor: '#fff4df',
  });

  // Curated summits below 7,000 m appear from zoom 5.8; the 7,000ers are the
  // only summits competing with ranges/cities on the national overview.
  addPeakLayer({
    id: 'peak-curated',
    filter: ['all', ['==', ['get', 'f'], 1], ['<', ['get', 'e'], 7000]],
    minzoom: 5.8,
    icon: true,
    iconSize: ['interpolate', ['linear'], ['zoom'], 5.8, 0.56, 10, 0.72, 14, 0.86],
    textSize: ['interpolate', ['linear'], ['zoom'], 5.8, 10.2, 10, 12, 14, 13.4],
    textColor: '#fff5e3',
  });

  addPeakLayer({
    id: 'peak-famous',
    filter: ['all', ['==', ['get', 'f'], 1], ['>=', ['get', 'e'], 7000]],
    minzoom: SUMMIT_OVERVIEW_MIN_ZOOM,
    icon: true,
    iconSize: ['interpolate', ['linear'], ['zoom'], 3, 0.56, 6, 0.72, 12, 0.88],
    textSize: ['interpolate', ['linear'], ['zoom'], 3, 10.2, 6, 12.2, 12, 14.2],
    textColor: '#fff9ed',
    bold: true,
  });

  // --- Province names (satellite basemap only) -----------------------------
  map.addLayer({
    id: 'province-labels',
    type: 'symbol',
    source: 'provinces',
    minzoom: 3.0,
    maxzoom: 6.6,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': [FONT_BOLD],
      'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10.5, 5, 13.4],
      'text-letter-spacing': 0.2,
      'text-max-width': 8,
      'text-padding': 5,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': 'rgba(255, 246, 228, 0.7)',
      'text-halo-color': 'rgba(7, 17, 30, 0.9)',
      'text-halo-width': 1.35,
      'text-halo-blur': 0.7,
    },
  });

  // --- Focus marker (search/probe) ----------------------------------------
  const focusColor = ['match', ['get', 't'], 'probe', '#7bdcff', '#ffd590'];
  map.addLayer({
    id: 'focus-glow',
    type: 'circle',
    source: 'focus',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 9, 10, 16, 16, 24],
      'circle-color': focusColor,
      'circle-opacity': 0.16,
      'circle-blur': 0.5,
      'circle-pitch-alignment': 'map',
    },
  });
  map.addLayer({
    id: 'focus-ring',
    type: 'circle',
    source: 'focus',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 6, 10, 9, 16, 13],
      'circle-color': 'rgba(0, 0, 0, 0)',
      'circle-stroke-color': focusColor,
      'circle-stroke-width': 1.7,
      'circle-stroke-opacity': 0.95,
      'circle-pitch-alignment': 'map',
    },
  });
  map.addLayer({
    id: 'focus-dot',
    type: 'circle',
    source: 'focus',
    paint: {
      'circle-radius': 3.2,
      'circle-color': focusColor,
      'circle-stroke-color': 'rgba(7, 17, 30, 0.9)',
      'circle-stroke-width': 1.2,
      'circle-pitch-alignment': 'map',
    },
  });
}

function addRangeLayer({ id, filter, minzoom, size, allowOverlap }) {
  map.addLayer({
    id,
    type: 'symbol',
    source: 'ranges',
    filter,
    minzoom,
    maxzoom: allowOverlap ? 9.2 : 8.4,
    layout: {
      'text-field': ['get', 'n'],
      'text-font': [FONT_BOLD],
      'text-size': size,
      'text-letter-spacing': 0.22,
      'text-allow-overlap': allowOverlap,
      'text-ignore-placement': allowOverlap,
      'text-padding': 3,
      'symbol-sort-key': ['-', ['get', 'he']],
    },
    paint: {
      'text-color': 'rgba(255, 225, 176, 0.84)',
      'text-halo-color': 'rgba(45, 29, 10, 0.7)',
      'text-halo-width': 1.7,
      'text-halo-blur': allowOverlap ? 1.3 : 0.5,
    },
  });
}

function addRiverLabelLayer(id, tier, minzoom) {
  map.addLayer({
    id,
    type: 'symbol',
    source: 'river-labels',
    filter: ['==', ['get', 'tier'], tier],
    minzoom,
    maxzoom: 11.4,
    layout: {
      'text-field': ['get', 'g'],
      'text-font': [FONT_REGULAR],
      'text-size': ['interpolate', ['linear'], ['zoom'], 3.4, 10.4, 6, 12.2, 10, 14.8],
      'text-letter-spacing': 0.08,
      // The seven tier-1 rivers are part of the atlas' core annotation and
      // always label; secondary rivers participate in collision detection.
      'text-allow-overlap': tier === 1,
      'text-ignore-placement': tier === 1,
      'text-padding': tier === 1 ? 2 : 4,
      'text-max-width': 8,
    },
    paint: {
      'text-color': '#9fe4ff',
      'text-halo-color': 'rgba(3, 16, 29, 0.95)',
      'text-halo-width': 1.65,
      'text-halo-blur': 0.3,
    },
  });
}

function addPeakLayer({ id, filter, minzoom, icon, iconOverlap = false, iconSize, textSize, textColor, bold = false }) {
  const layout = {
    'text-field': PEAK_LABEL,
    'text-font': [bold ? FONT_BOLD : FONT_REGULAR],
    'text-size': textSize,
    'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
    'text-radial-offset': 0.62,
    'text-justify': 'auto',
    'text-optional': true,
    'text-padding': 3,
    'text-max-width': 10,
    'symbol-sort-key': ['-', ['get', 'e']],
  };
  if (icon) {
    layout['icon-image'] = 'peak-icon';
    layout['icon-size'] = iconSize;
    layout['icon-anchor'] = 'bottom';
    layout['icon-allow-overlap'] = iconOverlap;
  }
  map.addLayer({
    id,
    type: 'symbol',
    source: 'peaks',
    filter,
    minzoom,
    layout,
    paint: {
      'text-color': textColor || '#f8efe0',
      'text-halo-color': 'rgba(24, 16, 8, 0.95)',
      'text-halo-width': 1.4,
      'text-halo-blur': 0.35,
    },
  });
}

/* ==========================================================================
   Layer visibility, basemap, terrain
   ========================================================================== */

function applyLayerVisibility() {
  if (!map) return;
  for (const [group, layerIds] of Object.entries(GROUP_LAYERS)) {
    const groupVisible = Boolean(state.layers[group]);
    for (const id of layerIds) {
      if (!map.getLayer(id)) continue;
      let visible = groupVisible;
      if (id === 'province-labels') visible = groupVisible && state.basemap === 'satellite';
      map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
    }
  }
}

function setBasemap(value) {
  if (value !== 'satellite' && value !== 'street') return;
  state.basemap = value;
  if (map) {
    if (map.getLayer('basemap-sat')) {
      map.setLayoutProperty('basemap-sat', 'visibility', value === 'satellite' ? 'visible' : 'none');
    }
    if (map.getLayer('basemap-street')) {
      map.setLayoutProperty('basemap-street', 'visibility', value === 'street' ? 'visible' : 'none');
    }
    applyLayerVisibility();
    updateHillshadeStrength();
  }
  for (const button of els.basemapButtons) {
    button.classList.toggle('is-active', button.dataset.basemap === value);
  }
  document.body.dataset.basemap = value;
}

function updateHillshadeStrength() {
  if (!map || !map.getLayer('hillshade')) return;
  const base = state.basemap === 'street' ? 0.18 : 0.34;
  const strength = clamp(base + (state.exaggeration - 1) * 0.035, 0.12, 0.78);
  map.setPaintProperty('hillshade', 'hillshade-exaggeration', strength);
}

function applyTerrainNow() {
  if (!map || !state.mapLoaded) return;
  try {
    map.setTerrain({ source: 'terrain-dem', exaggeration: state.exaggeration });
  } catch (error) {
    console.warn('[atlas] could not set terrain:', error?.message || error);
  }
  updateHillshadeStrength();
}

function scheduleTerrainUpdate() {
  if (terrainRaf) return;
  terrainRaf = window.requestAnimationFrame(() => {
    terrainRaf = 0;
    applyTerrainNow();
    scheduleUIUpdate();
  });
}

function setExaggeration(value) {
  if (!Number.isFinite(value)) return;
  state.exaggeration = Math.round(clamp(value, EXAGGERATION_MIN, EXAGGERATION_MAX) * 10) / 10;
  syncExaggerationUI();
  scheduleTerrainUpdate();
  scheduleUIUpdate();
}

function syncExaggerationUI() {
  const value = state.exaggeration;
  const label = value.toFixed(1);
  if (els.exagValue) els.exagValue.textContent = label;
  if (els.exagValueDock) els.exagValueDock.textContent = label;
  if (els.stretchSlider) {
    els.stretchSlider.value = String(value);
    els.stretchSlider.setAttribute('aria-valuetext', `${label} 倍`);
  }
  for (const button of els.exagButtons) {
    const preset = Number(button.dataset.exag);
    button.classList.toggle('is-active', Math.abs(preset - value) < 0.051);
    button.setAttribute('aria-pressed', String(Math.abs(preset - value) < 0.051));
  }
}

/* ==========================================================================
   Scale & point readout
   ========================================================================== */

function scheduleUIUpdate() {
  if (scaleRaf) return;
  scaleRaf = window.requestAnimationFrame(() => {
    scaleRaf = 0;
    refreshReadouts();
  });
}

function refreshReadouts() {
  if (!map || !state.mapLoaded) return;
  updateScaleUI(map, state, {
    metricFrame: els.metricFrame,
    metricLabel: els.metricLabel,
    imperialFrame: els.imperialFrame,
    imperialLabel: els.imperialLabel,
    scaleRatio: els.scaleRatio,
    spanEW: els.spanEW,
    spanNS: els.spanNS,
    verticalGauge: els.verticalGauge,
    verticalBar: els.verticalBar,
    verticalTicks: els.verticalTicks,
    verticalRatio: els.verticalRatio,
    verticalInner: els.verticalInner,
    exagValue: els.exagValue,
  });

  let point;
  if (state.pointer) {
    try {
      point = map.unproject([state.pointer.x, state.pointer.y]);
    } catch {
      point = null;
    }
  }
  if (!point) point = map.getCenter();

  if (els.coordLon) {
    els.coordLon.textContent = `${Math.abs(point.lng).toFixed(5)}°${point.lng >= 0 ? 'E' : 'W'}`;
  }
  if (els.coordLat) {
    els.coordLat.textContent = `${Math.abs(point.lat).toFixed(5)}°${point.lat >= 0 ? 'N' : 'S'}`;
  }
  const elevation = terrainElevation(point);
  if (els.coordElev) {
    els.coordElev.textContent = elevation === null ? '—' : formatElevation(Math.round(elevation));
  }
  if (els.compassRose) {
    // Bearing is the compass direction at the top of the map; rotate the rose
    // by the opposite amount so its N keeps pointing at true north.
    els.compassRose.style.transform = `rotate(${(-map.getBearing()).toFixed(1)}deg)`;
  }
}

/* ==========================================================================
   Map pointer, hover & click interactions
   ========================================================================== */

function bindMapPointerEvents() {
  const canvas = map.getCanvas();
  map.on('mousemove', (event) => {
    state.pointer = { x: event.point.x, y: event.point.y };
    scheduleUIUpdate();
  });
  canvas.addEventListener('mouseleave', () => {
    state.pointer = null;
    scheduleUIUpdate();
  });
  map.on('move', scheduleUIUpdate);
  map.on('moveend', scheduleUIUpdate);
  map.on('resize', scheduleUIUpdate);
  map.on('idle', scheduleUIUpdate);
  // Terrain tiles arrive independently of camera events; refresh the elevation
  // readout and popups as soon as DEM data lands.
  map.on('sourcedata', (event) => {
    if (event.sourceId === 'terrain-dem') scheduleUIUpdate();
  });
}

function bindMapHoverEvents() {
  for (const layerId of INTERACTIVE_LAYERS) {
    if (!map.getLayer(layerId)) continue;
    map.on('mouseenter', layerId, () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', layerId, () => {
      map.getCanvas().style.cursor = '';
    });
  }
}

function setFocus(lngLatLike, type = 'probe') {
  if (!map) return;
  const source = map.getSource('focus');
  if (!source) return;
  const lng = Array.isArray(lngLatLike) ? lngLatLike[0] : lngLatLike.lng;
  const lat = Array.isArray(lngLatLike) ? lngLatLike[1] : lngLatLike.lat;
  source.setData({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { t: type },
        geometry: { type: 'Point', coordinates: [lng, lat] },
      },
    ],
  });
}

function clearFocus() {
  const source = map?.getSource('focus');
  if (source) source.setData(EMPTY_FEATURES);
}

function removeActivePopup() {
  if (!activePopup) return;
  const popup = activePopup;
  activePopup = null;
  popup.remove();
}

function openPopupAt(lngLat, html) {
  if (!map) return null;
  removeActivePopup();
  const popup = new maplibregl.Popup({
    closeButton: true,
    closeOnClick: false,
    focusAfterOpen: false,
    maxWidth: '340px',
    offset: 16,
    className: 'atlas-popup',
  })
    .setLngLat(lngLat)
    .setHTML(html)
    .addTo(map);
  activePopup = popup;
  popup.on('close', () => {
    if (activePopup === popup) {
      activePopup = null;
      clearFocus();
    }
  });
  return popup;
}

function handleMapClick(event) {
  if (!map || !state.mapLoaded) return;
  const lngLat = event.lngLat;
  const dem = terrainElevation(lngLat);
  let feature = null;

  const availableLayers = INTERACTIVE_LAYERS.filter((id) => map.getLayer(id));
  if (availableLayers.length) {
    const box = [
      [event.point.x - 4, event.point.y - 4],
      [event.point.x + 4, event.point.y + 4],
    ];
    try {
      feature = map.queryRenderedFeatures(box, { layers: availableLayers })[0] || null;
    } catch (error) {
      console.warn('[atlas] query failed:', error?.message || error);
    }
  }

  selectionToken += 1;
  if (feature) {
    const html = featurePopupHtml(feature, lngLat, dem);
    if (html) {
      setFocus(lngLat, 'probe');
      openPopupAt(lngLat, html);
      return;
    }
  }

  setFocus(lngLat, 'probe');
  openPopupAt(lngLat, popups.probePopup(lngLat, dem));
}

function featurePopupHtml(feature, lngLat, dem) {
  const props = feature.properties || {};
  switch (feature.source) {
    case 'places':
      return popups.placePopup(props, lookups, lngLat, dem);
    case 'peaks':
      return popups.peakPopup(props, lngLat, dem);
    case 'ranges':
      return popups.rangePopup(props, lngLat, dem);
    case 'rivers':
    case 'river-labels':
      return popups.riverPopup(props, riverInfo[props.g], lngLat, dem);
    case 'lakes':
      return popups.lakePopup(props, lngLat, dem);
    case 'provinces':
      return popups.provincePopup(props, lngLat, dem);
    default:
      return null;
  }
}

/* ==========================================================================
   Search UI
   ========================================================================== */

function bindSearchEvents() {
  if (!els.searchInput || !els.searchResults) return;

  els.searchInput.addEventListener('input', () => {
    const query = els.searchInput.value;
    els.searchClear.hidden = !query;
    window.clearTimeout(searchDebounce);
    if (!query.trim()) {
      searchSeq += 1;
      hideSearchResults();
      return;
    }
    searchDebounce = window.setTimeout(() => runSearch(query), 160);
  });

  els.searchInput.addEventListener('focus', () => {
    if (els.searchInput.value.trim() && els.searchResults.hidden) {
      window.clearTimeout(searchDebounce);
      searchDebounce = window.setTimeout(() => runSearch(els.searchInput.value), 80);
    }
  });

  els.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      if (currentSearchItems.length && els.searchResults.hidden) {
        event.preventDefault();
        showCurrentSearchResults();
      } else if (currentSearchItems.length) {
        event.preventDefault();
        setActiveSearchIndex(activeSearchIndex + 1);
      }
    } else if (event.key === 'ArrowUp') {
      if (currentSearchItems.length && !els.searchResults.hidden) {
        event.preventDefault();
        setActiveSearchIndex(activeSearchIndex - 1);
      }
    } else if (event.key === 'Enter') {
      if (currentSearchItems.length && !els.searchResults.hidden) {
        event.preventDefault();
        chooseSearchItem(activeSearchIndex >= 0 ? activeSearchIndex : 0);
      }
    } else if (event.key === 'Escape') {
      hideSearchResults();
    }
  });

  els.searchClear?.addEventListener('click', () => {
    els.searchInput.value = '';
    els.searchClear.hidden = true;
    searchSeq += 1;
    hideSearchResults();
    els.searchInput.focus();
  });

  els.searchResults.addEventListener('click', (event) => {
    const button = event.target.closest('.result-item');
    if (!button) return;
    const index = Number(button.dataset.index);
    if (Number.isInteger(index)) chooseSearchItem(index);
  });

  for (const chip of els.quickRow?.querySelectorAll('.quick-chip') || []) {
    chip.addEventListener('click', () => {
      const name = chip.dataset.highlight;
      if (!name) return;
      closeScaleSheet();
      selectHighlightByName(name);
    });
  }
}

function closeScaleSheet() {
  if (!document.body.classList.contains('show-scale')) return;
  document.body.classList.remove('show-scale');
  els.mobileScaleToggle?.setAttribute('aria-expanded', 'false');
}

async function runSearch(rawQuery) {
  if (!searchIndex) return;
  const query = rawQuery.trim();
  if (!query) {
    hideSearchResults();
    return;
  }
  // The scale sheet sits above the map on phones; a search dropdown must win.
  closeScaleSheet();
  const seq = ++searchSeq;
  showSearchState('正在检索村名索引…', 'loading');

  try {
    const result = await searchIndex.search(query);
    if (seq !== searchSeq) return;
    currentSearchItems = [...result.highlights, ...result.settlements];
    activeSearchIndex = currentSearchItems.length ? 0 : -1;

    if (!currentSearchItems.length) {
      const hint = result.hint || '试试输入完整村名的开头或拼音，例如 小赵庄 / xiaozhao。';
      showSearchState(`未找到与“${escapeHtml(query)}”匹配的居民点。${escapeHtml(hint)}`, 'empty');
      return;
    }

    const total = searchIndex.meta?.totalSettlements
      ? formatInteger(searchIndex.meta.totalSettlements)
      : '917,351';
    els.searchResults.innerHTML =
      currentSearchItems.map((item, index) => searchResultHtml(item, index)).join('') +
      `<div class="search-footer">共 ${total} 个居民点 · 支持中文村名开头 / 拼音开头匹配 · 数据来自 GeoNames（CC BY 4.0）</div>`;
    showCurrentSearchResults();
    setActiveSearchIndex(0, false);
  } catch (error) {
    if (seq !== searchSeq) return;
    console.warn('[atlas] search failed:', error?.message || error);
    showSearchState(`村名索引加载失败，请检查网络后重试。<br><span class="search-error-detail">${escapeHtml(
      error?.message || '未知错误',
    )}</span>`, 'error');
  }
}

function searchResultHtml(item, index) {
  if (item.kind === 'highlight') {
    const subtitle = item.subtitle || item.type || '';
    return `
      <button class="result-item" type="button" role="option" id="search-option-${index}" data-index="${index}" aria-selected="false">
        <span class="result-badge kind-highlight">${escapeHtml(item.badge || '标')}</span>
        <span class="result-main">
          <strong>${escapeHtml(item.name)}</strong>
          <small>${escapeHtml(subtitle)}</small>
        </span>
        <span class="result-meta">${escapeHtml(item.type || '')}</span>
      </button>`;
  }
  const region = [item.province, item.city].filter(Boolean).join(' · ');
  const subtitle = [item.kindLabel, region].filter(Boolean).join(' · ');
  const meta = item.elevation ? formatElevation(item.elevation) : '';
  return `
    <button class="result-item" type="button" role="option" id="search-option-${index}" data-index="${index}" aria-selected="false">
      <span class="result-badge kind-${item.kindRank}">${escapeHtml(item.badge)}</span>
      <span class="result-main">
        <strong>${escapeHtml(item.name)}</strong>
        <small>${escapeHtml(subtitle)}</small>
      </span>
      <span class="result-meta">${escapeHtml(meta)}</span>
    </button>`;
}

function showCurrentSearchResults() {
  if (!currentSearchItems.length) return;
  els.searchResults.hidden = false;
  els.searchInput.setAttribute('aria-expanded', 'true');
}

function showSearchState(html, variant = '') {
  currentSearchItems = [];
  activeSearchIndex = -1;
  els.searchResults.hidden = false;
  els.searchInput.setAttribute('aria-expanded', 'true');
  els.searchInput.removeAttribute('aria-activedescendant');
  const stateClass = variant === 'error' ? ' is-error' : variant === 'loading' ? ' is-loading' : '';
  els.searchResults.innerHTML = `<div class="search-state${stateClass}">${html}</div>`;
}

function hideSearchResults() {
  els.searchResults.hidden = true;
  els.searchResults.innerHTML = '';
  els.searchInput.setAttribute('aria-expanded', 'false');
  els.searchInput.removeAttribute('aria-activedescendant');
  currentSearchItems = [];
  activeSearchIndex = -1;
}

function setActiveSearchIndex(index, scroll = true) {
  if (!currentSearchItems.length) return;
  const next = (index + currentSearchItems.length) % currentSearchItems.length;
  activeSearchIndex = next;
  const options = Array.from(els.searchResults.querySelectorAll('.result-item'));
  for (const option of options) {
    const active = Number(option.dataset.index) === next;
    option.classList.toggle('is-active', active);
    option.setAttribute('aria-selected', String(active));
  }
  els.searchInput.setAttribute('aria-activedescendant', `search-option-${next}`);
  if (scroll) options[next]?.scrollIntoView({ block: 'nearest' });
}

function chooseSearchItem(index) {
  const item = currentSearchItems[index];
  if (!item) return;
  els.searchInput.value = item.name;
  els.searchClear.hidden = false;
  hideSearchResults();
  els.searchInput.blur();
  focusItem(item);
}

async function selectHighlightByName(name) {
  if (!searchIndex) return;
  try {
    await searchIndex.ready;
    const item = searchIndex.findHighlight(name);
    if (!item) {
      showToast(`未找到精选地标：${name}`);
      return;
    }
    focusItem(item);
  } catch {
    showToast('地标数据尚未加载完成，请稍后再试。', 3000);
  }
}

function focusItem(item) {
  if (!map) return;
  const target = [item.lon, item.lat];
  const token = ++selectionToken;
  // The camera is about to travel somewhere new; stop showing the old hover
  // position in the point readout until the pointer moves again.
  state.pointer = null;
  const isSettlement = item.kind === 'settlement';
  const zoom = isSettlement
    ? item.kindRank <= 2
      ? 9.2
      : item.kindRank === 3
        ? 9.8
        : item.kindRank === 4
          ? 10.9
          : item.kindRank === 5
            ? 12.0
            : 13.5
    : item.zoom || 8;
  const pitch = isSettlement ? 62 : item.pitch ?? 48;
  const builder = (dem) =>
    isSettlement
      ? popups.searchSettlementPopup(item, target, dem, lookups)
      : popups.searchHighlightPopup(item, target, dem);

  setFocus(target, 'search');
  openPopupAt(target, builder(terrainElevation(target)));
  map.flyTo({
    center: target,
    zoom,
    pitch,
    bearing: 0,
    speed: 1.65,
    curve: 1.32,
    essential: true,
  });

  const refreshDem = () => {
    if (token !== selectionToken) return;
    const dem = terrainElevation(target);
    if (activePopup && Number.isFinite(dem)) {
      activePopup.setHTML(builder(dem));
    }
    scheduleUIUpdate();
  };
  map.once('moveend', refreshDem);
  // DEM tiles may arrive slightly after the camera settles.
  map.once('idle', refreshDem);
}

/* ==========================================================================
   UI events
   ========================================================================== */

function bindUiEvents() {
  if (els.stretchSlider) {
    els.stretchSlider.min = String(EXAGGERATION_MIN);
    els.stretchSlider.max = String(EXAGGERATION_MAX);
    els.stretchSlider.addEventListener('input', () => setExaggeration(Number(els.stretchSlider.value)));
  }
  for (const button of els.exagButtons) {
    button.addEventListener('click', () => setExaggeration(Number(button.dataset.exag)));
  }

  for (const button of els.basemapButtons) {
    button.addEventListener('click', () => setBasemap(button.dataset.basemap));
  }

  for (const checkbox of els.layerCheckboxes) {
    checkbox.addEventListener('change', () => {
      const key = checkbox.dataset.layer;
      if (!(key in state.layers)) return;
      state.layers[key] = checkbox.checked;
      applyLayerVisibility();
    });
  }

  els.compassBtn?.addEventListener('click', () => {
    map?.easeTo({ bearing: 0, duration: 520 });
  });
  els.zoomInBtn?.addEventListener('click', () => map?.zoomIn({ duration: 450 }));
  els.zoomOutBtn?.addEventListener('click', () => map?.zoomOut({ duration: 450 }));
  els.resetViewBtn?.addEventListener('click', resetView);
  els.fullscreenBtn?.addEventListener('click', toggleFullscreen);
  els.infoBtn?.addEventListener('click', openInfoModal);
  els.mobileInfoBtn?.addEventListener('click', openInfoModal);

  els.infoModal?.querySelectorAll('[data-close-modal]').forEach((element) => {
    element.addEventListener('click', closeInfoModal);
  });

  els.mobileScaleToggle?.addEventListener('click', () => {
    const open = document.body.classList.toggle('show-scale');
    els.mobileScaleToggle.setAttribute('aria-expanded', String(open));
    // The scale sheet occupies the space below the search stack; collapse the
    // layer card so the two sheets never fight for the same room.
    if (open && els.layerCard) els.layerCard.open = false;
    scheduleUIUpdate();
  });

  els.layerCard?.addEventListener('toggle', () => {
    if (els.layerCard.open) closeScaleSheet();
  });

  document.addEventListener('pointerdown', (event) => {
    if (els.searchResults?.hidden) return;
    if (event.target.closest('#searchCard')) return;
    if (event.target.closest('#searchResults')) return;
    hideSearchResults();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!els.infoModal.hidden) {
        closeInfoModal();
        return;
      }
      if (!els.searchResults.hidden) {
        hideSearchResults();
        els.searchInput.blur();
        return;
      }
      if (document.body.classList.contains('show-scale')) {
        document.body.classList.remove('show-scale');
        els.mobileScaleToggle?.setAttribute('aria-expanded', 'false');
      }
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      els.searchInput?.focus();
      els.searchInput?.select();
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 980) {
      document.body.classList.remove('show-scale');
      els.mobileScaleToggle?.setAttribute('aria-expanded', 'false');
    }
    scheduleUIUpdate();
  });

  document.addEventListener('fullscreenchange', () => {
    const isFullscreen = Boolean(document.fullscreenElement);
    const label = isFullscreen ? '退出全屏' : '全屏';
    els.fullscreenBtn?.setAttribute('aria-label', label);
    els.fullscreenBtn?.setAttribute('title', label);
    window.setTimeout(() => {
      map?.resize();
      scheduleUIUpdate();
    }, 80);
  });
}

function resetView() {
  if (!map) return;
  state.pointer = null;
  const view = getInitialView();
  map.flyTo({
    center: view.center,
    zoom: view.zoom,
    pitch: view.pitch,
    bearing: view.bearing,
    speed: 1.1,
    curve: 1.4,
    essential: true,
  });
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast('当前浏览器不允许进入全屏模式。');
  }
}

function openInfoModal() {
  if (!els.infoModal || !els.infoModal.hidden) return;
  hideSearchResults();
  preModalFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  els.infoModal.hidden = false;
  window.setTimeout(() => els.infoModal.querySelector('.modal-close')?.focus(), 30);
}

function closeInfoModal() {
  if (!els.infoModal || els.infoModal.hidden) return;
  els.infoModal.hidden = true;
  if (preModalFocus) {
    preModalFocus.focus({ preventScroll: true });
    preModalFocus = null;
  }
}

/* ==========================================================================
   Start
   ========================================================================== */

init().catch((error) => {
  console.error('[atlas] initialization failed:', error);
  showFatal(error);
});
