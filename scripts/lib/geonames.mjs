/**
 * Shared loaders for the GeoNames settlement extract and the Chinese
 * administrative lookup tables.
 *
 * Raw GeoNames data is downloaded into .cache/geonames (see README). Only the
 * derived compact data is committed to the repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export const ROOT = process.cwd();
export const CACHE = path.join(ROOT, '.cache');

/** GeoNames admin1 codes for China -> official Chinese province names. */
export const PROVINCE_NAMES = {
  '01': '安徽省',
  '02': '浙江省',
  '03': '江西省',
  '04': '江苏省',
  '05': '吉林省',
  '06': '青海省',
  '07': '福建省',
  '08': '黑龙江省',
  '09': '河南省',
  '10': '河北省',
  '11': '湖南省',
  '12': '湖北省',
  '13': '新疆维吾尔自治区',
  '14': '西藏自治区',
  '15': '甘肃省',
  '16': '广西壮族自治区',
  '18': '贵州省',
  '19': '辽宁省',
  '20': '内蒙古自治区',
  '21': '宁夏回族自治区',
  '22': '北京市',
  '23': '上海市',
  '24': '山西省',
  '25': '山东省',
  '26': '陕西省',
  '28': '天津市',
  '29': '云南省',
  '30': '广东省',
  '31': '海南省',
  '32': '四川省',
  '33': '重庆市',
};

/** Separate GeoNames country files folded into the China atlas. */
export const EXTRA_COUNTRIES = {
  TW: { provinceCode: '71', provinceName: '台湾省' },
  HK: { provinceCode: '81', provinceName: '香港特别行政区' },
  MO: { provinceCode: '82', provinceName: '澳门特别行政区' },
};

export const SETTLEMENT_COUNTRIES = ['CN', 'TW', 'HK', 'MO'];

export const KIND_LABELS = {
  1: '国家首都',
  2: '省级行政中心',
  3: '地级行政中心',
  4: '县级行政中心',
  5: '乡镇 / 街道驻地',
  6: '居民点',
  7: '农场 / 林场聚落',
  8: '村 / 自然村',
  9: '其他居民点',
};

const KIND_BY_CODE = {
  PPLC: 1,
  PPLA: 2,
  PPLA2: 3,
  PPLA3: 4,
  PPLA4: 5,
  PPLA5: 5,
  PPLL: 6,
  PPLF: 7,
  PPL: 8,
  PPLX: 9,
  PPLH: 9,
  PPLQ: 9,
  PPLW: 9,
  PPLS: 9,
  PPLR: 9,
  PPLG: 9,
  PPLP: 9,
};

export const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const PURE_CJK_RE = /^[\u3400-\u4dbf\u4e00-\u9fff·—\-（）()\s]+$/;

export function kindFromCode(code) {
  return KIND_BY_CODE[code] || 9;
}

export function normalizePinyin(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ü/g, 'u')
    .replace(/v/g, 'u')
    .replace(/[^a-z0-9]/g, '');
}

export function normalizeName(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')');
}

export function round(value, digits = 5) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function loadCities() {
  const file = path.join(CACHE, 'extra', 'cities.json');
  if (!fs.existsSync(file)) return new Map();
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return new Map(rows.map((row) => [String(row.code), row.name]));
}

/**
 * Choose the most useful Chinese exonym from GeoNames alternatenames.
 * Villages prefer names ending in 村/庄/屯..., town seats prefer 镇/乡/街道,
 * and higher-level seats prefer 市/区/县/旗/州/盟.
 */
export function pickDisplayName(alternates, fallbackName, kind) {
  const candidates = String(alternates || '')
    .split(',')
    .map((token) => normalizeName(token))
    .filter((token) => token.length >= 2 && token.length <= 48)
    .filter((token) => CJK_RE.test(token) && PURE_CJK_RE.test(token));

  if (!candidates.length) {
    return { name: String(fallbackName || '').trim(), hasZh: false };
  }

  let best = candidates[0];
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    let score = 0;
    if (kind >= 6 && /(村|庄|屯|寨|组|社区|嘎查|队|营|堡)$/.test(candidate)) score += 8;
    if (kind === 5 && /(镇|乡|街道|苏木|民族乡)$/.test(candidate)) score += 8;
    if (kind <= 4 && /(市|区|县|旗|州|盟|地区)$/.test(candidate)) score += 6;
    if (/[()（）]/.test(candidate)) score -= 2;
    score += Math.min(candidate.length, 14) * 0.2;
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return { name: best, hasZh: true };
}

function parseIntSafe(value) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Read one GeoNames country file and return normalised settlement records.
 * Only feature class P (populated places) is used.
 */
export async function readSettlementsForCountry(country, kind = 'settlement') {
  const file = path.join(CACHE, 'geonames', `${country}.txt`);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing GeoNames source file: ${file}`);
  }
  const records = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line) continue;
    const cols = line.split('\t');
    const featureClass = cols[6];
    const featureCode = cols[7];
    if (kind === 'settlement' && featureClass !== 'P') continue;
    if (kind === 'peak' && featureClass !== 'T') continue;
    if (kind === 'water' && featureClass !== 'H') continue;

    const lat = Number.parseFloat(cols[4]);
    const lon = Number.parseFloat(cols[5]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const countryCode = cols[8] || country;
    const provinceCode = countryCode === 'CN' ? String(cols[10] || '').padStart(2, '0') : EXTRA_COUNTRIES[countryCode]?.provinceCode || '';
    const cityCode = countryCode === 'CN' ? String(cols[11] || '') : '';
    records.push({
      id: cols[0],
      geonameName: cols[1],
      asciiName: cols[2],
      alternates: cols[3],
      lat,
      lon,
      featureClass,
      featureCode,
      countryCode,
      admin1: cols[10],
      admin2: cols[11],
      provinceCode,
      cityCode,
      population: parseIntSafe(cols[14]),
      elevation: parseIntSafe(cols[15]),
      dem: parseIntSafe(cols[16]),
    });
  }
  return records;
}

export async function loadSettlements() {
  const all = [];
  for (const country of SETTLEMENT_COUNTRIES) {
    const raw = await readSettlementsForCountry(country);
    for (const row of raw) {
      if (row.countryCode === 'CN' && !PROVINCE_NAMES[row.admin1]) continue;
      const kind = kindFromCode(row.featureCode);
      const picked = pickDisplayName(row.alternates, row.asciiName || row.geonameName, kind);
      const pinyin = normalizePinyin(row.asciiName || row.geonameName);
      const elevation = row.elevation || row.dem || 0;
      all.push({
        id: row.id,
        name: picked.name,
        hasZh: picked.hasZh,
        pinyin,
        lat: round(row.lat, 6),
        lon: round(row.lon, 6),
        elevation,
        kind,
        featureCode: row.featureCode,
        countryCode: row.countryCode,
        provinceCode: row.provinceCode,
        cityCode: row.cityCode && row.cityCode !== '0' ? row.cityCode : '',
        population: row.population,
      });
    }
  }
  return all;
}

/** Load province and city lookup tables for the search UI. */
export function buildLookups() {
  const provinces = { ...PROVINCE_NAMES };
  for (const info of Object.values(EXTRA_COUNTRIES)) {
    provinces[info.provinceCode] = info.provinceName;
  }
  const cityMap = loadCities();
  const cities = {};
  for (const [code, name] of cityMap.entries()) {
    cities[code] = name;
  }
  return {
    provinces,
    cities,
    kinds: KIND_LABELS,
  };
}
