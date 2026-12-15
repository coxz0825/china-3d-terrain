/**
 * Build public/data/settlements.pmtiles from the GeoNames settlement extract.
 *
 * Tiling strategy
 *   z3–z9   only administrative seats (kinds 1–5) for a readable overview
 *   z10–z11 all 917k settlements, overzoomed by MapLibre for village detail
 *
 * The script writes an MBTiles SQLite database using Node's built-in
 * node:sqlite, then invokes the go-pmtiles binary to create the final archive.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import vtpbf from 'vt-pbf';
import { loadSettlements, ROOT } from './lib/geonames.mjs';

const OUT_DIR = path.join(ROOT, 'public', 'data');
const WORK_DIR = path.join(ROOT, '.cache', 'processed');
const MBTILES = path.join(WORK_DIR, 'settlements.mbtiles');
const PMTILES = path.join(OUT_DIR, 'settlements.pmtiles');
const PMTILES_CLI = path.join(ROOT, '.cache', 'tools', 'pmtiles', 'pmtiles.exe');
const EXTENT = 4096;
// z2 matters for phone overviews: MapLibre cannot use z3 tiles while the
// camera is below zoom 3, so without z2 the whole-country mobile view has no
// city labels at all.
const LOW_ZOOMS = [2, 3, 4, 5, 6, 7, 8, 9];
const DETAIL_ZOOMS = [10, 11];
const MAX_ZOOM = 11;
const MIN_ZOOM = 2;
const BATCH_SIZE = 800;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

if (fs.existsSync(MBTILES)) fs.rmSync(MBTILES);
if (fs.existsSync(`${MBTILES}-journal`)) fs.rmSync(`${MBTILES}-journal`);

const started = Date.now();
const log = (...args) => console.log(...args);
log('Loading settlements...');
const all = await loadSettlements();
const low = all.filter((s) => s.kind <= 5);
log(`  total ${all.length.toLocaleString()} | seats ${low.length.toLocaleString()}`);

let minLon = Infinity;
let maxLon = -Infinity;
let minLat = Infinity;
let maxLat = -Infinity;
for (const s of all) {
  if (s.lon < minLon) minLon = s.lon;
  if (s.lon > maxLon) maxLon = s.lon;
  if (s.lat < minLat) minLat = s.lat;
  if (s.lat > maxLat) maxLat = s.lat;
}
const bounds = [minLon, minLat, maxLon, maxLat];
const center = [104, 35, 4];

const db = new DatabaseSync(MBTILES);
db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
db.exec('CREATE TABLE metadata (name TEXT, value TEXT);');
db.exec('CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);');

const meta = {
  name: 'China settlements (GeoNames)',
  description: 'Populated places of China from GeoNames, tiled for the China 3D Terrain Atlas.',
  format: 'pbf',
  bounds: bounds.join(','),
  center: `${center[0]},${center[1]},${center[2]}`,
  minzoom: String(MIN_ZOOM),
  maxzoom: String(MAX_ZOOM),
  type: 'overlay',
  version: '2',
  json: JSON.stringify({
    vector_layers: [
      {
        id: 'places',
        description: 'GeoNames populated places',
        minzoom: MIN_ZOOM,
        maxzoom: MAX_ZOOM,
        fields: { n: 'String', k: 'Number', e: 'Number', o: 'Number', p: 'String' },
      },
    ],
  }),
};
const metaStmt = db.prepare('INSERT INTO metadata (name, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(meta)) metaStmt.run(key, value);

function tileCoords(lon, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  const nx = ((lon + 180) / 360) * n;
  const ny = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const px = Math.max(0, Math.min(EXTENT - 1, Math.round((nx - x) * EXTENT)));
  const py = Math.max(0, Math.min(EXTENT - 1, Math.round((ny - y) * EXTENT)));
  return { x, y, nx: x, ny: y, px, py };
}

function kindPriority(s) {
  // Lower sort key wins collisions: seats before villages, Chinese names before romanised, shorter names first.
  const nameLength = Math.min(Array.from(s.name || '').length, 39);
  return s.kind * 1000 + nameLength + (s.hasZh ? 0 : 100);
}

let totalTiles = 0;
let totalFeatures = 0;
const tileStmt = db.prepare('INSERT INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?)');

function emitZoom(z, points) {
  const n = 2 ** z;
  const tiles = new Map();
  for (const s of points) {
    const t = tileCoords(s.lon, s.lat, z);
    if (t.x < 0 || t.x >= n || t.y < 0 || t.y >= n) continue;
    const key = `${t.x}/${t.y}`;
    let bucket = tiles.get(key);
    if (!bucket) {
      bucket = [];
      tiles.set(key, bucket);
    }
    bucket.push({
      geometry: [[t.px, t.py]],
      type: 1,
      tags: {
        n: s.name,
        k: s.kind,
        e: s.elevation || 0,
        o: kindPriority(s),
        p: s.provinceCode || '',
      },
      id: Number(s.id) || undefined,
    });
  }

  db.exec('BEGIN');
  let inBatch = 0;
  for (const [key, features] of tiles.entries()) {
    const [xs, ys] = key.split('/');
    const x = Number(xs);
    const ny = Number(ys);
    const tile = { features, numPoints: features.length, numLines: 0, numPolygons: 0 };
    const raw = vtpbf.fromGeojsonVt({ places: tile }, { version: 2, extent: EXTENT });
    const gz = zlib.gzipSync(raw, { level: 6 });
    tileStmt.run(z, x, n - 1 - ny, gz);
    totalTiles += 1;
    totalFeatures += features.length;
    inBatch += 1;
    if (inBatch >= BATCH_SIZE) {
      db.exec('COMMIT; BEGIN');
      inBatch = 0;
    }
  }
  db.exec('COMMIT');
  log(`  z${z}: ${tiles.size.toLocaleString()} tiles, ${points.length.toLocaleString()} features`);
  tiles.clear();
}

for (const z of LOW_ZOOMS) emitZoom(z, low);
for (const z of DETAIL_ZOOMS) emitZoom(z, all);
db.exec('CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);');
db.close();

log(`MBTiles written: ${(fs.statSync(MBTILES).size / 1048576).toFixed(1)} MB, ${totalTiles.toLocaleString()} tile-features, ${totalFeatures.toLocaleString()} point instances`);

if (!fs.existsSync(PMTILES_CLI)) {
  throw new Error(`pmtiles CLI not found at ${PMTILES_CLI}. See README for setup or run: pmtiles convert`);
}
if (fs.existsSync(PMTILES)) fs.rmSync(PMTILES);
log('Converting MBTiles -> PMTiles...');
const output = execFileSync(PMTILES_CLI, ['convert', MBTILES, PMTILES], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
if (output.trim()) log(output.trim().split('\n').slice(-12).join('\n'));
log(`PMTiles written: ${(fs.statSync(PMTILES).size / 1048576).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)}s`);
