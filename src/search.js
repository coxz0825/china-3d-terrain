/**
 * Local, sharded settlement search.
 *
 * Shards are keyed by the first letter of the GeoNames pinyin. For Chinese
 * input, a compact first-character → shard map tells the client which shards
 * to fetch. This keeps a 917k-place index out of the initial page load while
 * still supporting village-level search entirely from GitHub Pages.
 */
import { DATA, dataUrl } from './config.js';
import { CJK_RE, kindBadge, normalizeNameQuery, normalizePinyin, shortKind } from './utils.js';

const HIGHLIGHT_BADGE = {
  省级行政区: '省',
  山峰: '峰',
  山脉: '脉',
  河流: '河',
  湖泊: '湖',
};

const HIGHLIGHT_ALIASES = {
  珠穆朗玛峰: ['珠峰', 'Everest'],
  乔戈里峰: ['K2'],
  冈仁波齐峰: ['冈仁波齐', 'Kailash'],
  纳木错: ['纳木措'],
  羊卓雍错: ['羊湖'],
  玛旁雍错: ['玛法木错'],
  色林错: ['奇林错'],
  横断山脉: ['横断山'],
  喜马拉雅山脉: ['喜马拉雅'],
  雅鲁藏布江: ['雅江'],
  澜沧江: ['湄公河'],
  怒江: ['萨尔温江'],
  长江: ['扬子江'],
};

const BAD_CITY_NAMES = new Set(['市辖区', '县', '省直辖县级行政区划', '自治区直辖县级行政区划']);

async function fetchJson(path) {
  const response = await fetch(dataUrl(path), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}：${path}`);
  return response.json();
}

function highlightMatch(highlight, query) {
  const q = query.toLowerCase();
  if (highlight.name.toLowerCase().includes(q)) return true;
  const aliases = HIGHLIGHT_ALIASES[highlight.name] || [];
  return aliases.some((alias) => alias.toLowerCase().includes(q));
}

function highlightRank(highlight, query) {
  const q = query.toLowerCase();
  const name = highlight.name.toLowerCase();
  let score = 0;
  if (name === q) score -= 600;
  else if (name.startsWith(q)) score -= 300;
  else score -= 80;
  const aliases = HIGHLIGHT_ALIASES[highlight.name] || [];
  if (aliases.some((alias) => alias.toLowerCase() === q)) score -= 520;
  if (highlight.type === '省级行政区') score -= 30;
  score += highlight.name.length;
  return score;
}

function settlementRank(entry, query, latinQuery) {
  const name = entry[0];
  const pinyin = entry[1];
  const kind = entry[5];
  let score = 0;
  if (name === query) score -= 1200;
  if (latinQuery) {
    if (pinyin === latinQuery) score -= 900;
    else score -= 100;
  }
  if (kind <= 3) score -= 360;
  else if (kind <= 5) score -= 170;
  else if (kind === 7 || kind === 6) score -= 30;
  else if (kind === 8) score += 20;
  score += Math.min(Array.from(name).length, 24) * 2;
  return score;
}

export class SearchIndex {
  constructor() {
    this.highlights = [];
    this.lookups = { provinces: {}, cities: {}, kinds: {} };
    this.initials = {};
    this.meta = {};
    this.shardCache = new Map();
    this.ready = this.init();
  }

  async init() {
    const [highlights, lookups, initials, meta] = await Promise.all([
      fetchJson(DATA.highlights),
      fetchJson(DATA.lookups),
      fetchJson(DATA.initials),
      fetchJson(DATA.searchMeta),
    ]);
    this.highlights = Array.isArray(highlights) ? highlights : [];
    this.lookups = lookups;
    this.initials = initials;
    this.meta = meta;
    return this;
  }

  async loadShard(key) {
    if (this.shardCache.has(key)) return this.shardCache.get(key);
    const promise = fetchJson(DATA.searchShard(key)).catch((error) => {
      this.shardCache.delete(key);
      throw error;
    });
    this.shardCache.set(key, promise);
    return promise;
  }

  searchHighlights(rawQuery) {
    const query = normalizeNameQuery(rawQuery);
    if (!query) return [];
    const seen = new Set();
    return this.highlights
      .filter((item) => highlightMatch(item, query))
      .sort((a, b) => highlightRank(a, query) - highlightRank(b, query))
      .filter((item) => {
        const key = `${item.name}|${item.type}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6)
      .map((item) => this.decorateHighlight(item));
  }

  decorateHighlight(item) {
    return {
      kind: 'highlight',
      name: item.name,
      type: item.type,
      subtitle: item.subtitle || item.type,
      note: item.note || '',
      lat: item.lat,
      lon: item.lon,
      zoom: item.zoom,
      pitch: item.pitch,
      badge: HIGHLIGHT_BADGE[item.type] || '标',
      id: `highlight:${item.type}:${item.name}`,
    };
  }

  findHighlight(name) {
    const item = this.highlights.find((entry) => entry.name === name);
    return item ? this.decorateHighlight(item) : null;
  }

  decorateSettlement(entry) {
    const [name, pinyin, lat, lon, elevation, kind, provinceCode, cityCode] = entry;
    const province = this.lookups.provinces?.[provinceCode] || '';
    let city = this.lookups.cities?.[cityCode] || '';
    if (BAD_CITY_NAMES.has(city)) city = '';
    const kindLabel = this.lookups.kinds?.[String(kind)] || '居民点';
    return {
      kind: 'settlement',
      name,
      pinyin,
      lat,
      lon,
      elevation,
      kindRank: kind,
      kindLabel,
      shortKind: shortKind(kind),
      badge: kindBadge(kind),
      provinceCode,
      province,
      city,
      id: `settlement:${name}:${lat}:${lon}:${kind}`,
    };
  }

  /**
   * Search settlements by name prefix (Chinese) or pinyin prefix (Latin).
   * Highlight features (peaks, ranges, rivers, lakes, provinces) match by
   * substring and are always merged in.
   */
  async search(rawQuery) {
    await this.ready;
    const query = normalizeNameQuery(rawQuery);
    const highlightItems = this.searchHighlights(query);

    if (query.length < 2) {
      return {
        highlights: highlightItems,
        settlements: [],
        hint: '至少输入 2 个字符',
      };
    }

    const hasCJK = CJK_RE.test(query);
    const latinQuery = hasCJK ? '' : normalizePinyin(rawQuery);
    let keys = [];

    if (hasCJK) {
      const first = Array.from(query)[0];
      const initials = this.initials[first] || '';
      keys = Array.from(new Set(initials.split('').filter((ch) => /^[a-z]$/.test(ch))));
      if (!keys.length) {
        return { highlights: highlightItems, settlements: [], hint: '' };
      }
    } else {
      if (!latinQuery) {
        return { highlights: highlightItems, settlements: [], hint: '' };
      }
      keys = [/^[a-z]$/.test(latinQuery[0]) ? latinQuery[0] : 'other'];
    }

    let shards;
    try {
      shards = await Promise.all(keys.map((key) => this.loadShard(key)));
    } catch (error) {
      throw new Error('村名索引加载失败，请检查网络后重试。');
    }

    const ranked = [];
    const seen = new Set();
    for (const shard of shards) {
      for (const entry of shard) {
        if (hasCJK) {
          if (!entry[0] || !entry[0].startsWith(query)) continue;
        } else if (!entry[1] || !entry[1].startsWith(latinQuery)) {
          continue;
        }
        const score = settlementRank(entry, query, latinQuery);
        const dedupeKey = `${entry[0]}|${entry[2]}|${entry[3]}|${entry[5]}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        ranked.push({ entry, score });
      }
    }

    ranked.sort((a, b) => a.score - b.score || a.entry[0].length - b.entry[0].length);
    const settlements = ranked.slice(0, 18).map(({ entry }) => this.decorateSettlement(entry));

    return { highlights: highlightItems, settlements, hint: '' };
  }
}
