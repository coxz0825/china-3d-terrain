/** HTML builders for map & search popups. All external text is escaped. */
import { escapeHtml, formatElevation, formatInteger, formatLngLat, shortKind } from './utils.js';

function pill(text) {
  return `<span class="popup-pill">${escapeHtml(text)}</span>`;
}

function row(label, value, cls = '') {
  if (value === null || value === undefined || value === '') return '';
  return `<div class="popup-row"><span>${escapeHtml(label)}</span><strong class="${cls}">${escapeHtml(
    value,
  )}</strong></div>`;
}

function buildPopup({ eyebrow, title, pills = [], rows = [], note = '', lngLat, source = '', dem = null }) {
  let coordinates = '';
  if (Array.isArray(lngLat)) {
    coordinates = formatLngLat(lngLat[0], lngLat[1]);
  } else if (lngLat) {
    coordinates = formatLngLat(lngLat.lng, lngLat.lat);
  }
  const demRow = Number.isFinite(dem) ? row('地形 DEM', formatElevation(dem), 'cyan') : '';
  return `
    <div class="popup">
      <div class="popup-eyebrow">${escapeHtml(eyebrow)}</div>
      <h3 class="popup-title">${escapeHtml(title)}</h3>
      ${pills.length ? `<div class="popup-sub">${pills.map(pill).join('')}</div>` : ''}
      ${note ? `<p class="popup-note">${escapeHtml(note)}</p>` : ''}
      ${rows.length || demRow ? `<div class="popup-rows">${rows.join('')}${demRow}</div>` : ''}
      ${
        coordinates || source
          ? `<div class="popup-coords"><span>${escapeHtml(coordinates)}</span>${
              source ? `<span class="popup-source">${escapeHtml(source)}</span>` : ''
            }</div>`
          : ''
      }
    </div>`;
}

export function peakPopup(props, lngLat, dem) {
  const famous = Number(props.f) === 1;
  const elevation = formatElevation(props.e, 2);
  return buildPopup({
    eyebrow: famous ? 'SUMMIT · 精选地标' : 'SUMMIT · GeoNames',
    title: props.n,
    pills: ['山峰', famous ? '公开资料校核' : 'GeoNames'],
    rows: [
      row('海拔', elevation, 'accent'),
      row('数据来源', famous ? '精选地标资料' : 'GeoNames 高程记录'),
    ],
    note: props.d || '',
    lngLat,
    dem,
    source: famous ? '精选资料 · 地形 DEM' : 'GeoNames · 地形 DEM',
  });
}

export function rangePopup(props, lngLat, dem) {
  return buildPopup({
    eyebrow: 'MOUNTAIN RANGE',
    title: props.n,
    pills: ['山脉', '精选地标'],
    rows: [
      row('最高峰', props.hp || '—'),
      row('最高海拔', formatElevation(props.he, 2), 'accent'),
    ],
    note: props.d || '',
    lngLat,
    dem,
    source: '精选资料 · 地形 DEM',
  });
}

export function riverPopup(props, info, lngLat, dem) {
  const group = props.g || props.n || '河流';
  const segment = props.s || '';
  const data = info || {};
  const rows = [];
  if (data.length_km) {
    rows.push(
      row('河流长度', `${formatInteger(data.length_km)} km${data.length_note ? `（${data.length_note}）` : ''}`),
    );
  }
  if (data.basin_km2) {
    rows.push(
      row('流域面积', `${formatInteger(data.basin_km2)} km²${data.basin_note ? `（${data.basin_note}）` : ''}`),
    );
  }
  if (data.source) rows.push(row('源头', data.source));
  if (data.mouth) rows.push(row('河口', data.mouth));
  if (Number.isFinite(Number(data.source_elev_m))) rows.push(row('源头高程', formatElevation(data.source_elev_m), 'accent'));
  if (Number.isFinite(Number(data.avg_discharge_m3s))) {
    rows.push(row('年均流量', `${formatInteger(data.avg_discharge_m3s)} m³/s`));
  }
  const pills = ['河流'];
  if (segment && segment !== group) pills.push(`河段 · ${segment}`);
  return buildPopup({
    eyebrow: 'RIVER SYSTEM',
    title: group,
    pills,
    rows,
    note: data.note || '',
    lngLat,
    dem,
    source: 'Natural Earth 水系 · 公开地理资料',
  });
}

export function lakePopup(props, lngLat, dem) {
  return buildPopup({
    eyebrow: 'LAKE',
    title: props.n,
    pills: ['湖泊'],
    rows: [row('湖面高程', formatElevation(props.e, 1), 'accent')],
    note: props.d || '',
    lngLat,
    dem,
    source: 'Natural Earth · 公开地理资料',
  });
}

export function placePopup(props, lookups, lngLat, dem) {
  const kind = Number(props.k);
  const kindLabel = lookups?.kinds?.[String(kind)] || shortKind(kind);
  const province = lookups?.provinces?.[props.p] || '';
  return buildPopup({
    eyebrow: Number(props.k) <= 5 ? 'ADMINISTRATIVE SEAT' : 'POPULATED PLACE',
    title: props.n,
    pills: [kindLabel, ...(province ? [province] : [])],
    rows: [
      row('记录高程', Number(props.e) ? formatElevation(props.e) : '—'),
    ],
    note: '点击位置为居民点，可继续放大查看周边地形；地形与高程由当前地图实时提供。',
    lngLat,
    dem,
    source: 'GeoNames（居民点）· 地形 DEM',
  });
}

export function provincePopup(props, lngLat, dem) {
  return buildPopup({
    eyebrow: 'PROVINCE',
    title: props.name,
    pills: ['省级行政区'],
    note: '省级行政边界来自阿里云 DataV 开放数据，仅用于位置参照。',
    lngLat,
    dem,
    source: '阿里云 DataV · 地形 DEM',
  });
}

export function probePopup(lngLat, dem) {
  return buildPopup({
    eyebrow: 'TERRAIN PROBE',
    title: '地形高程探针',
    pills: ['Terrarium DEM'],
    rows: [row('地表高程', formatElevation(dem, 1), 'accent')],
    note: '点击山峰、山脉、河流、湖泊或村庄，可查看对应的高度与属性。',
    lngLat,
    dem: null,
    source: 'Mapzen / AWS Open Data · Terrarium',
  });
}

export function searchSettlementPopup(item, lngLat, dem, lookups) {
  const region = [item.province, item.city].filter(Boolean).join(' · ');
  return buildPopup({
    eyebrow: Number(item.kindRank) >= 6 ? 'VILLAGE LOCATOR' : 'PLACE LOCATOR',
    title: item.name,
    pills: [item.kindLabel, region].filter(Boolean),
    rows: [
      row('拼音', item.pinyin || '—'),
      row('记录高程', Number(item.elevation) ? formatElevation(item.elevation) : '—'),
    ],
    note: '已定位到 GeoNames 居民点坐标。这里的“村级”指居民点/自然村点位，并非民政部门公布的行政村名录。',
    lngLat,
    dem,
    source: 'GeoNames · 地形 DEM',
  });
}

export function searchHighlightPopup(item, lngLat, dem) {
  const rows = [];
  if (item.subtitle) rows.push(row('属性', item.subtitle));
  return buildPopup({
    eyebrow: `精选地标 · ${item.type || '地理要素'}`,
    title: item.name,
    pills: [item.type, '精选地标'].filter(Boolean),
    rows,
    note: item.note || '',
    lngLat,
    dem,
    source: '精选资料 · 地形 DEM',
  });
}
