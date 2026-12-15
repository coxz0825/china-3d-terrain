/**
 * Runtime configuration for the atlas: data URLs, basemap style and the
 * initial camera. All data is served from the same static origin (GitHub Pages).
 */

export const BASE_URL = new URL(import.meta.env.BASE_URL || './', window.location.href);

export const dataUrl = (relativePath) => new URL(relativePath, BASE_URL).href;

export const FONT_REGULAR = 'Noto Sans Regular';
export const FONT_BOLD = 'Noto Sans Bold';

export const DATA = {
  stats: 'data/stats.json',
  searchMeta: 'data/search-meta.json',
  lookups: 'data/lookups.json',
  highlights: 'data/highlights.json',
  initials: 'data/search/initials.json',
  riverInfo: 'data/river-info.json',
  searchShard: (key) => `data/search/${key}.json`,
  pmtiles: 'data/settlements.pmtiles',
};

export const PMTILES_URL = `pmtiles://${dataUrl(DATA.pmtiles)}`;

export const PROJECT_URL = 'https://github.com/coxz0825/china-3d-terrain';

export const ATTRIBUTION = {
  esri: 'Imagery © <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>',
  osm: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  terrain: '<a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">Terrain Tiles</a> © Mapzen / AWS Open Data',
  geonames: 'Places © <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a> (CC BY 4.0)',
  datav: 'Boundaries © <a href="https://datav.aliyun.com/" target="_blank" rel="noopener noreferrer">Aliyun DataV</a>',
  naturalEarth: 'Rivers &amp; lakes © <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Natural Earth</a>',
};

export const INITIAL_EXAGGERATION = 2;
export const EXAGGERATION_MIN = 0.5;
export const EXAGGERATION_MAX = 8;

export const INITIAL_STATE = {
  basemap: 'satellite',
  exaggeration: INITIAL_EXAGGERATION,
  layers: {
    hillshade: true,
    boundaries: true,
    mountains: true,
    rivers: true,
    places: true,
    // Province-name labels are intentionally off by default: at national
    // overview scale they compete with summits and ranges for space.
    labels: false,
  },
};

export const GROUP_LAYERS = {
  hillshade: ['hillshade'],
  boundaries: [
    'boundary-extra',
    'boundary-prefecture',
    'boundary-province',
    'boundary-country-casing',
    'boundary-country',
  ],
  mountains: ['peak-famous', 'peak-curated', 'peak-high', 'peak-mid', 'peak-low', 'range-major', 'range-minor'],
  rivers: ['river-casing', 'river-line', 'river-label-1', 'river-label-2', 'lake-dots', 'lake-labels'],
  places: ['places-dots-major', 'places-dots-town', 'places-dots-village', 'places-village', 'places-town', 'places-major'],
  labels: ['province-labels'],
};

/**
 * The initial camera fits China into the strip not covered by the side panels.
 * It is also used by the "reset view" button. Latitudes > 0 only.
 */
export function getInitialView() {
  const width = window.innerWidth;
  const height = window.innerHeight;

  if (width <= 980) {
    const compact = width <= 520;
    return {
      center: compact ? [104.1, 33.3] : [104.1, 34.0],
      zoom: compact ? 2.28 : 2.75,
      pitch: compact ? 38 : 42,
      bearing: 0,
    };
  }

  const left = Math.min(352, Math.max(300, width * 0.24)) + 20;
  const right = Math.min(318, Math.max(280, width * 0.22)) + 20;
  const available = Math.max(360, width - left - right);
  // In Web Mercator at zoom z, China's 62° of longitude spans
  // 512 × 2^z × (62 / 360) ≈ 88.18 × 2^z CSS pixels.
  const desired = Math.log2((available * 0.95) / 88.18);
  const zoom = Math.min(4.45, Math.max(width < 1150 ? 2.6 : 2.85, desired));

  return {
    center: [104.35, 35.35],
    zoom,
    pitch: height < 690 ? 42 : 48,
    bearing: -6,
  };
}

/**
 * Build the MapLibre style. Both raster basemaps are present at once so that
 * switching imagery never reloads terrain, overlays or the PMTiles source.
 */
export function buildStyle() {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      'basemap-sat': {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 19,
        attribution: ATTRIBUTION.esri,
      },
      'basemap-street': {
        type: 'raster',
        tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 19,
        attribution: ATTRIBUTION.osm,
      },
      'terrain-dem': {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 15,
        encoding: 'terrarium',
        attribution: ATTRIBUTION.terrain,
      },

      places: {
        type: 'vector',
        url: PMTILES_URL,
        attribution: ATTRIBUTION.geonames,
      },
      provinces: {
        type: 'geojson',
        data: dataUrl('data/china-provinces.geojson'),
        attribution: ATTRIBUTION.datav,
      },
      prefectures: {
        type: 'geojson',
        data: dataUrl('data/china-prefectures.geojson'),
      },
      outline: {
        type: 'geojson',
        data: dataUrl('data/china-outline.geojson'),
      },
      extra: {
        type: 'geojson',
        data: dataUrl('data/china-extra.geojson'),
      },
      peaks: {
        type: 'geojson',
        data: dataUrl('data/peaks.geojson'),
      },
      ranges: {
        type: 'geojson',
        data: dataUrl('data/ranges.geojson'),
      },
      rivers: {
        type: 'geojson',
        data: dataUrl('data/rivers.geojson'),
        attribution: ATTRIBUTION.naturalEarth,
      },
      'river-labels': {
        type: 'geojson',
        data: dataUrl('data/river-labels.geojson'),
      },
      lakes: {
        type: 'geojson',
        data: dataUrl('data/lakes.geojson'),
      },
      focus: {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': '#07111e' },
      },
      {
        id: 'basemap-sat',
        type: 'raster',
        source: 'basemap-sat',
        paint: {
          'raster-fade-duration': 260,
          'raster-opacity': 1,
          'raster-contrast': 0.04,
          'raster-saturation': 0.02,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'basemap-street',
        type: 'raster',
        source: 'basemap-street',
        layout: { visibility: 'none' },
        paint: {
          'raster-fade-duration': 200,
          'raster-opacity': 1,
          'raster-contrast': -0.06,
          'raster-saturation': -0.15,
          'raster-resampling': 'linear',
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'terrain-dem',
        paint: {
          'hillshade-exaggeration': 0.34,
          'hillshade-illumination-direction': 315,
          'hillshade-illumination-anchor': 'viewport',
          'hillshade-shadow-color': '#08131f',
          'hillshade-highlight-color': '#fff2dc',
          'hillshade-accent-color': '#45301a',
        },
      },
    ],
    sky: {
      'sky-color': '#0c2238',
      'horizon-color': '#a7c0d4',
      'fog-color': '#dbe8f2',
      'sky-horizon-blend': 0.52,
      'horizon-fog-blend': 0.55,
      'fog-ground-blend': 0.82,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.65, 8, 0.16, 12, 0],
    },
  };
}

/** Small triangular peak marker, drawn as a crisp inline SVG. */
export const PEAK_ICON_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
  <defs>
    <linearGradient id="peakFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fffaf0"/>
      <stop offset="0.5" stop-color="#ffe4b0"/>
      <stop offset="1" stop-color="#d7a25e"/>
    </linearGradient>
  </defs>
  <path d="M24 6 43.5 40.5H4.5Z" fill="url(#peakFill)" stroke="#2b1c0d" stroke-width="3" stroke-linejoin="round"/>
  <path d="m24 6 7.2 13.2L24 24.5l-7.6-7.4Z" fill="#fffdf7" opacity="0.96"/>
  <path d="m16.4 17.1 7.6 7.4-6.2 5.3-6.2-4.1Z" fill="#e9dfcb" opacity="0.52"/>
</svg>`;
