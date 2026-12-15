/**
 * Build the local, sharded search index from GeoNames settlements.
 * Output: public/data/search/{a..z,other}.json, initials.json, search-meta.json
 *         public/data/lookups.json
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pinyin as toPinyin } from 'pinyin-pro';
import { buildLookups, CJK_RE, loadSettlements, normalizePinyin, round, ROOT } from './lib/geonames.mjs';

const SEARCH_DIR = path.join(ROOT, 'public', 'data', 'search');
const DATA_DIR = path.join(ROOT, 'public', 'data');
fs.mkdirSync(SEARCH_DIR, { recursive: true });

const settlements = await loadSettlements();

const shards = new Map();
const initials = new Map();
for (const s of settlements) {
  // GeoNames' asciiname and the Chinese exonym we choose do not always refer
  // to the same reading, which used to scatter a single Chinese initial across
  // many shards. Transliterate the displayed name itself so that e.g. every
  // 小… village lives in the "x" shard and searches load one file.
  let pinyin = s.pinyin || '';
  if (s.hasZh) {
    const generated = normalizePinyin(
      toPinyin(s.name, { toneType: 'none', type: 'array', v: true }).join(' '),
    );
    if (generated) pinyin = generated;
  }
  const key = /^[a-z]$/.test(pinyin[0] || '') ? pinyin[0] : 'other';
  if (!shards.has(key)) shards.set(key, []);
  shards.get(key).push([
    s.name,
    pinyin,
    round(s.lat, 5),
    round(s.lon, 5),
    s.elevation || 0,
    s.kind,
    s.provinceCode || '',
    s.cityCode || '',
  ]);

  const firstChar = Array.from(s.name)[0] || '';
  if (CJK_RE.test(firstChar)) {
    if (!initials.has(firstChar)) initials.set(firstChar, new Set());
    initials.get(firstChar).add(key);
  }
}

const meta = {
  generatedAt: new Date().toISOString(),
  source: 'GeoNames (CC BY 4.0)',
  totalSettlements: settlements.length,
  withChineseName: settlements.filter((s) => s.hasZh).length,
  withPinyin: settlements.filter((s) => s.pinyin).length,
  hint: '支持中文村名开头或拼音开头，例如：小赵庄 / xiaozhao',
  shards: {},
};

let rawBytes = 0;
let gzipBytes = 0;
for (const key of [...'abcdefghijklmnopqrstuvwxyz', 'other']) {
  const rows = shards.get(key) || [];
  rows.sort((a, b) => {
    if (a[5] !== b[5]) return a[5] - b[5];
    if (a[2] !== b[2]) return b[2] - a[2];
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  });
  const text = JSON.stringify(rows);
  const out = path.join(SEARCH_DIR, `${key}.json`);
  fs.writeFileSync(out, text);
  rawBytes += Buffer.byteLength(text);
  gzipBytes += zlib.gzipSync(text).length;
  meta.shards[key] = rows.length;
}

const initialsObject = Object.fromEntries(
  [...initials.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'zh-Hans-CN'))
    .map(([char, keys]) => [char, [...keys].sort().join('')]),
);
fs.writeFileSync(path.join(SEARCH_DIR, 'initials.json'), JSON.stringify(initialsObject));
fs.writeFileSync(path.join(DATA_DIR, 'search-meta.json'), JSON.stringify(meta, null, 2));
fs.writeFileSync(path.join(DATA_DIR, 'lookups.json'), JSON.stringify(buildLookups(), null, 2));

const byKind = {};
for (const s of settlements) byKind[s.kind] = (byKind[s.kind] || 0) + 1;
fs.mkdirSync(path.join(ROOT, '.cache', 'processed'), { recursive: true });
fs.writeFileSync(path.join(ROOT, '.cache', 'processed', 'settlement-stats.json'), JSON.stringify({
  total: settlements.length,
  withZh: meta.withChineseName,
  byKind,
  byCountry: settlements.reduce((acc, s) => {
    acc[s.countryCode] = (acc[s.countryCode] || 0) + 1;
    return acc;
  }, {}),
}, null, 2));

console.log(`Settlements: ${settlements.length.toLocaleString()} | Chinese names: ${meta.withChineseName.toLocaleString()}`);
console.log(`Shards: ${Object.entries(meta.shards).filter(([, n]) => n).map(([k, n]) => `${k}:${n}`).join(' ')}`);
console.log(`Initial characters: ${initials.size} | raw ${(rawBytes / 1048576).toFixed(1)} MB | gzip ${(gzipBytes / 1048576).toFixed(1)} MB`);
console.log('By kind:', byKind);
console.log('Sample 15:', settlements.slice(0, 0).concat(
  [7, 7000, 70000, 200000, 400000, 600000, 800000, 900000].map((i) => settlements[i]).filter(Boolean).map((s) =>
    `${s.name} [${s.kind}] ${s.provinceCode} ${s.lat},${s.lon} ${s.pinyin}`,
  ),
).join('\n           '));
