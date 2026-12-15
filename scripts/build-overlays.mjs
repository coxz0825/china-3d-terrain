/**
 * Build map overlays: administrative boundaries, peak/range/ river/lake data
 * and the highlight search index.
 *
 * Sources: Aliyun DataV boundaries, Natural Earth 10m rivers & lakes,
 * GeoNames peaks and curated mountain/river facts (see scripts/lib/geo-content.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { CURATED_LAKES, CURATED_PEAKS, CURATED_RANGES, RIVER_INFO, RIVER_LABELS, RIVER_RULES } from './lib/geo-content.mjs';
import { CJK_RE, ROOT, normalizeName, readSettlementsForCountry, round, SETTLEMENT_COUNTRIES } from './lib/geonames.mjs';

const DATA_DIR = path.join(ROOT, 'public', 'data');
const CACHE_DIR = path.join(ROOT, '.cache');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(CACHE_DIR, 'datav'), { recursive: true });

const log = (...args) => console.log(...args);

async function fetchText(url, cacheFile) {
  if (fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 50) {
    return fs.readFileSync(cacheFile, 'utf8');
  }
  log('  downloading', url);
  const res = await fetch(url, { headers: { 'User-Agent': 'china-3d-terrain-data-builder' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  fs.writeFileSync(cacheFile, text);
  return text;
}

function featureCollection(features) {
  return { type: 'FeatureCollection', features };
}

function roundCoords(value, digits = 4) {
  if (typeof value[0] === 'number') return value.map((v) => Number(v.toFixed(digits)));
  return value.map((part) => roundCoords(part, digits));
}

function centroidOfGeometry(geometry) {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  const visit = (coords) => {
    if (typeof coords[0] === 'number') {
      sumX += coords[0];
      sumY += coords[1];
      count += 1;
    } else {
      coords.forEach(visit);
    }
  };
  visit(geometry.coordinates);
  if (!count) return null;
  return [sumX / count, sumY / count];
}

function pickPeakName(alternates, fallback) {
  const candidates = String(alternates || '')
    .split(',')
    .map((token) => normalizeName(token))
    .filter((token) => token.length >= 2 && token.length <= 36)
    .filter((token) => CJK_RE.test(token) && /^[\u3400-\u4dbf\u4e00-\u9fff·—\-（）()\s]+$/.test(token));
  if (!candidates.length) return null;
  const withSuffix = candidates.filter((c) => /(峰|山|顶|岭|岗|尖|岳|雪山|山群|群峰)$/.test(c));
  const pool = withSuffix.length ? withSuffix : candidates;
  pool.sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  return pool[0];
}

function isDupPeak(lat, lon, name, curated) {
  const nameNorm = normalizeName(name);
  for (const p of curated) {
    if (normalizeName(p.n) === nameNorm) return true;
    if (Math.abs(p.lat - lat) < 0.018 && Math.abs(p.lon - lon) < 0.022) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 1. Administrative boundaries (Aliyun DataV)
// ---------------------------------------------------------------------------
log('Fetching DataV boundaries...');
const DATAV_BASE = 'https://geo.datav.aliyun.com/areas_v3/bound';
const countryFull = JSON.parse(await fetchText(`${DATAV_BASE}/100000_full.json`, path.join(CACHE_DIR, 'datav', '100000_full.json')));
const countryOutline = JSON.parse(await fetchText(`${DATAV_BASE}/100000.json`, path.join(CACHE_DIR, 'datav', '100000.json')));

const provinceFeatures = [];
for (const f of countryFull.features) {
  if (!f.properties?.name) continue;
  provinceFeatures.push({
    type: 'Feature',
    properties: {
      name: f.properties.name,
      adcode: f.properties.adcode,
      center: f.properties.center || f.properties.centroid || null,
    },
    geometry: f.geometry,
  });
}
fs.writeFileSync(path.join(DATA_DIR, 'china-provinces.geojson'), JSON.stringify(featureCollection(provinceFeatures)));

const extraFeatures = countryFull.features
  .filter((f) => !f.properties?.name)
  .map((f) => ({ type: 'Feature', properties: { name: '南海诸岛及南海断续线', adcode: f.properties?.adcode || '100000_JD' }, geometry: f.geometry }));
fs.writeFileSync(path.join(DATA_DIR, 'china-extra.geojson'), JSON.stringify(featureCollection(extraFeatures)));

const outlineFeatures = countryOutline.features.map((f) => ({
  type: 'Feature',
  properties: { name: f.properties?.name || '中华人民共和国' },
  geometry: f.geometry,
}));
fs.writeFileSync(path.join(DATA_DIR, 'china-outline.geojson'), JSON.stringify(featureCollection(outlineFeatures)));

const provinceCodes = provinceFeatures.map((f) => String(f.properties.adcode));
const prefectureFeatures = [];
for (const code of provinceCodes) {
  if (code === '710000') continue; // province-level Taiwan fallback; no district dataset on DataV
  const url = `${DATAV_BASE}/${code}_full.json`;
  try {
    const json = JSON.parse(await fetchText(url, path.join(CACHE_DIR, 'datav', `${code}_full.json`)));
    for (const f of json.features) {
      if (!f.properties?.name) continue;
      prefectureFeatures.push({
        type: 'Feature',
        properties: {
          name: f.properties.name,
          adcode: f.properties.adcode,
          level: f.properties.level || '',
          parent: f.properties.parent?.adcode || '',
        },
        geometry: f.geometry,
      });
    }
  } catch (error) {
    log('  warning: failed to fetch', code, error.message);
  }
}
fs.writeFileSync(path.join(DATA_DIR, 'china-prefectures.geojson'), JSON.stringify(featureCollection(prefectureFeatures)));
log(`  provinces ${provinceFeatures.length}, prefectures/districts ${prefectureFeatures.length}, extra features ${extraFeatures.length}`);

// ---------------------------------------------------------------------------
// 2. Peaks: curated landmarks + GeoNames secondary peaks
// ---------------------------------------------------------------------------
log('Building peaks...');
const peakFeatures = [];
for (const p of CURATED_PEAKS) {
  peakFeatures.push({
    type: 'Feature',
    properties: { n: p.n, e: p.e, f: 1, src: '精选', d: p.d || '' },
    geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
  });
}
const curatedPeaks = CURATED_PEAKS;
let geoNamesPeakCount = 0;
const seenPeakKey = new Set();
for (const country of SETTLEMENT_COUNTRIES) {
  const rows = await readSettlementsForCountry(country, 'peak');
  for (const row of rows) {
    if (!['MT', 'MTS', 'PK', 'PKS'].includes(row.featureCode)) continue;
    if (row.lat < 17 || row.lat > 55 || row.lon < 72 || row.lon > 136) continue;
    const name = pickPeakName(row.alternates, row.asciiName);
    if (!name) continue;
    if (isDupPeak(row.lat, row.lon, name, curatedPeaks)) continue;
    const elevation = row.elevation > 0 ? row.elevation : row.dem;
    if (!elevation || elevation > 8900) continue;
    const key = `${name}|${row.lat.toFixed(2)}|${row.lon.toFixed(2)}`;
    if (seenPeakKey.has(key)) continue;
    seenPeakKey.add(key);
    geoNamesPeakCount += 1;
    peakFeatures.push({
      type: 'Feature',
      properties: { n: name, e: elevation, f: 0, src: 'GeoNames' },
      geometry: { type: 'Point', coordinates: [round(row.lon, 5), round(row.lat, 5)] },
    });
  }
}
fs.writeFileSync(path.join(DATA_DIR, 'peaks.geojson'), JSON.stringify(featureCollection(peakFeatures)));
log(`  peaks ${peakFeatures.length} (curated ${CURATED_PEAKS.length}, GeoNames ${geoNamesPeakCount})`);

// ---------------------------------------------------------------------------
// 3. Mountain ranges (curated label anchors)
// ---------------------------------------------------------------------------
const rangeFeatures = CURATED_RANGES.map((r) => ({
  type: 'Feature',
  properties: { n: r.n, hp: r.hp, he: r.he, d: r.d || '' },
  geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
}));
fs.writeFileSync(path.join(DATA_DIR, 'ranges.geojson'), JSON.stringify(featureCollection(rangeFeatures)));
log(`  ranges ${rangeFeatures.length}`);

// ---------------------------------------------------------------------------
// 4. Rivers (Natural Earth 10m) + labels + metadata
// ---------------------------------------------------------------------------
log('Building rivers...');
const neRivers = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'ne', 'ne_10m_rivers_lake_centerlines.geojson'), 'utf8'));
const riverFeatures = [];
const riverGroupFeatures = new Map();
for (const f of neRivers.features) {
  if (f.properties?.featurecla !== 'River') continue;
  const name = f.properties?.name;
  if (!name) continue;
  const centroid = centroidOfGeometry(f.geometry);
  if (!centroid) continue;
  for (const rule of RIVER_RULES) {
    if (!rule.names.includes(name)) continue;
    const bbox = rule.bbox;
    if (centroid[0] < bbox[0] || centroid[0] > bbox[2] || centroid[1] < bbox[1] || centroid[1] > bbox[3]) continue;
    const props = { g: rule.g, s: rule.s || rule.g };
    const feature = {
      type: 'Feature',
      properties: props,
      geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates, 4) },
    };
    riverFeatures.push(feature);
    riverGroupFeatures.set(rule.g, (riverGroupFeatures.get(rule.g) || 0) + 1);
    break;
  }
}
fs.writeFileSync(path.join(DATA_DIR, 'rivers.geojson'), JSON.stringify(featureCollection(riverFeatures)));

const riverLabelFeatures = [];
const presentRiverGroups = new Set(riverGroupFeatures.keys());
for (const label of RIVER_LABELS) {
  if (!presentRiverGroups.has(label.g)) continue;
  riverLabelFeatures.push({
    type: 'Feature',
    properties: { g: label.g, tier: label.tier },
    geometry: { type: 'Point', coordinates: [label.lon, label.lat] },
  });
}
fs.writeFileSync(path.join(DATA_DIR, 'river-labels.geojson'), JSON.stringify(featureCollection(riverLabelFeatures)));

const riverInfo = {};
for (const [group] of riverGroupFeatures) {
  if (RIVER_INFO[group]) riverInfo[group] = RIVER_INFO[group];
}
fs.writeFileSync(path.join(DATA_DIR, 'river-info.json'), JSON.stringify(riverInfo, null, 2));
log(`  river segments ${riverFeatures.length} in ${riverGroupFeatures.size} groups: ${[...riverGroupFeatures.entries()].map(([g, n]) => `${g}:${n}`).join(' ')}`);
const missingLabels = RIVER_LABELS.filter((l) => !presentRiverGroups.has(l.g)).map((l) => l.g);
if (missingLabels.length) log('  labels without geometry:', [...new Set(missingLabels)].join(', '));

// ---------------------------------------------------------------------------
// 5. Lakes (selected Natural Earth lakes, label anchors + curated facts)
// ---------------------------------------------------------------------------
log('Building lakes...');
const neLakes = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'ne', 'ne_10m_lakes.geojson'), 'utf8'));
const lakeFeatures = [];
for (const f of neLakes.features) {
  const meta = CURATED_LAKES[f.properties?.name];
  if (!meta) continue;
  const centroid = centroidOfGeometry(f.geometry);
  if (!centroid) continue;
  if (centroid[0] < 73 || centroid[0] > 136 || centroid[1] < 17 || centroid[1] > 55) continue;
  lakeFeatures.push({
    type: 'Feature',
    properties: { n: meta.n, e: meta.e, d: meta.d || '' },
    geometry: { type: 'Point', coordinates: [round(centroid[0], 3), round(centroid[1], 3)] },
  });
}
fs.writeFileSync(path.join(DATA_DIR, 'lakes.geojson'), JSON.stringify(featureCollection(lakeFeatures)));
log(`  lakes ${lakeFeatures.length}`);

// ---------------------------------------------------------------------------
// 6. Highlight search index & stats
// ---------------------------------------------------------------------------
const highlights = [];
for (const f of provinceFeatures) {
  const center = f.properties.center;
  if (!Array.isArray(center) || center.length < 2) continue;
  highlights.push({
    name: f.properties.name,
    type: '省级行政区',
    subtitle: '省级行政区',
    note: `${f.properties.name}，中国省级行政区。点击地图上的山峰、河流与村庄可继续探索。`,
    lon: center[0],
    lat: center[1],
    zoom: 5.3,
    pitch: 45,
  });
}
for (const p of CURATED_PEAKS) {
  highlights.push({
    name: p.n,
    type: '山峰',
    subtitle: `山峰 · ${p.e.toLocaleString('en-US')} m`,
    note: p.d || '',
    lon: p.lon,
    lat: p.lat,
    zoom: 12.2,
    pitch: 65,
  });
}
for (const r of CURATED_RANGES) {
  highlights.push({
    name: r.n,
    type: '山脉',
    subtitle: `山脉 · 最高峰 ${r.hp} ${r.he.toLocaleString('en-US')} m`,
    note: r.d || '',
    lon: r.lon,
    lat: r.lat,
    zoom: 6.3,
    pitch: 52,
  });
}
for (const label of RIVER_LABELS) {
  if (!presentRiverGroups.has(label.g)) continue;
  const info = RIVER_INFO[label.g];
  highlights.push({
    name: label.g,
    type: '河流',
    subtitle: info?.length_km ? `河流 · 约 ${info.length_km.toLocaleString('en-US')} km` : '河流',
    note: info?.note || '',
    lon: label.lon,
    lat: label.lat,
    zoom: 7.2,
    pitch: 48,
  });
}
for (const f of lakeFeatures) {
  highlights.push({
    name: f.properties.n,
    type: '湖泊',
    subtitle: `湖泊 · 湖面约 ${f.properties.e.toLocaleString('en-US')} m`,
    note: f.properties.d || '',
    lon: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
    zoom: 9.5,
    pitch: 42,
  });
}
fs.writeFileSync(path.join(DATA_DIR, 'highlights.json'), JSON.stringify(highlights));

const searchMeta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'search-meta.json'), 'utf8'));
const stats = {
  generatedAt: new Date().toISOString(),
  settlements: searchMeta.totalSettlements,
  settlementsWithChineseName: searchMeta.withChineseName,
  provinces: provinceFeatures.length,
  prefectures: prefectureFeatures.length,
  peaks: peakFeatures.length,
  curatedPeaks: CURATED_PEAKS.length,
  ranges: rangeFeatures.length,
  riverSegments: riverFeatures.length,
  riverGroups: riverGroupFeatures.size,
  lakes: lakeFeatures.length,
  highlights: highlights.length,
};
fs.writeFileSync(path.join(DATA_DIR, 'stats.json'), JSON.stringify(stats, null, 2));
fs.writeFileSync(path.join(CACHE_DIR, 'processed', 'overlay-stats.json'), JSON.stringify({ ...stats, riverGroupFeatures: Object.fromEntries(riverGroupFeatures) }, null, 2));

log('Stats:', JSON.stringify(stats));
for (const file of ['china-provinces.geojson', 'china-prefectures.geojson', 'china-outline.geojson', 'china-extra.geojson', 'peaks.geojson', 'ranges.geojson', 'rivers.geojson', 'lakes.geojson', 'highlights.json']) {
  const p = path.join(DATA_DIR, file);
  log(`  ${file}: ${(fs.statSync(p).size / 1024).toFixed(0)} KB`);
}
