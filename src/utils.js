/** Shared formatting, geometry and text helpers. */

export const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInteger(value) {
  if (!Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-US').format(Number(value));
}

export function formatElevation(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `${new Intl.NumberFormat('en-US', {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(Number(value))} m`;
}

/** Format a longitude/latitude pair with hemisphere letters. */
export function formatLngLat(lng, lat, digits = 5) {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return '—';
  const lon = `${Math.abs(lng).toFixed(digits)}°${lng >= 0 ? 'E' : 'W'}`;
  const la = `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'}`;
  return `${lon}，${la}`;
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

export function normalizeNameQuery(value) {
  return String(value || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')');
}

export function haversineMeters(lon1, lat1, lon2, lat2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatMetricDistance(meters, digitsForSmall = 0) {
  if (!Number.isFinite(meters)) return '—';
  const abs = Math.abs(meters);
  if (abs >= 1000) {
    const km = meters / 1000;
    const digits = km >= 100 ? 0 : km >= 10 ? 1 : 2;
    return `${km.toLocaleString('en-US', { maximumFractionDigits: digits })} km`;
  }
  return `${Number(meters.toFixed(digitsForSmall)).toLocaleString('en-US')} m`;
}

/** Choose the largest 1/2/5 × 10^n value that is <= maxValue. */
export function niceValue(maxValue) {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 1;
  const exponent = Math.floor(Math.log10(maxValue));
  const base = 10 ** exponent;
  for (const factor of [5, 2, 1]) {
    if (factor * base <= maxValue) return factor * base;
  }
  return base;
}

export function niceMetricDistance(maxMeters) {
  const value = niceValue(maxMeters);
  return { meters: value, label: formatMetricDistance(value) };
}

export function niceImperialDistance(maxMeters) {
  const MILES = 1609.344;
  const FEET = 0.3048;
  if (maxMeters >= MILES) {
    const maxMiles = maxMeters / MILES;
    const miles = niceValue(maxMiles);
    const label = `${miles.toLocaleString('en-US', { maximumFractionDigits: 2 })} mi`;
    return { meters: miles * MILES, label };
  }
  const maxFeet = maxMeters / FEET;
  const feet = niceValue(maxFeet);
  return { meters: feet * FEET, label: `${feet.toLocaleString('en-US')} ft` };
}

export function formatShareRatio(denominator) {
  if (!Number.isFinite(denominator) || denominator <= 0) return '1 : —';
  return `1 : ${Math.round(denominator).toLocaleString('en-US')}`;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function shortKind(kind) {
  return (
    {
      1: '首都',
      2: '省会',
      3: '地市',
      4: '县区',
      5: '乡镇',
      6: '居民点',
      7: '农场',
      8: '村庄',
      9: '居民点',
    }[kind] || '居民点'
  );
}

export function kindBadge(kind) {
  return (
    {
      1: '都',
      2: '省',
      3: '市',
      4: '县',
      5: '镇',
      6: '居',
      7: '场',
      8: '村',
      9: '点',
    }[kind] || '点'
  );
}
