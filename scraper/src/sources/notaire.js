import * as cheerio from 'cheerio';
import { politeFetch, pause } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { provinceFromPostalCode } from '../regions.js';
import { makeListing, absoluteUrl } from '../util.js';

// immo.notaire.be : les biens vendus par les notaires belges (gré à gré et ventes online Biddit).
const BASE = 'https://immo.notaire.be';
const PROVINCE_PAGES = {
  'bruxelles': ['bruxelles-capitale', 'BXL'], 'brabant-wallon': ['brabant-wallon', 'WBR'],
  'brabant-flamand': ['brabant-flamand', 'VBR'], 'anvers': ['anvers', 'VAN'], 'limbourg': ['limbourg', 'VLI'],
  'liege': ['liege', 'WLG'], 'namur': ['namur', 'WNA'], 'hainaut': ['hainaut', 'WHT'],
  'luxembourg': ['luxembourg', 'WLX'], 'flandre-occidentale': ['flandre-occidentale', 'VWV'],
  'flandre-orientale': ['flandre-orientale', 'VOV'],
};

export function searchUrl(province, page = 1) {
  const p = PROVINCE_PAGES[province];
  const base = p ? `${BASE}/fr/biens-a-vendre-dans-la-province/${p[0]}?province=${p[1]}` : `${BASE}/fr/biens-a-vendre`;
  return page > 1 ? `${base}${base.includes('?') ? '&' : '?'}page=${page}` : base;
}

// Fiches : /fr/<titre>/a-vendre/<rue>-<code postal>-<commune>/<id>
const DETAIL = /\/fr\/([^/]+)\/a-vendre\/([^/]+)\/(\d+)\/?$/;

export function parse(html, pageUrl = BASE + '/') {
  const $ = cheerio.load(html);
  const seen = new Map();
  $('a[href*="/a-vendre/"]').each((_, a) => {
    const url = absoluteUrl($(a).attr('href'), pageUrl);
    const m = url && new URL(url).pathname.match(DETAIL);
    if (!m || seen.has(m[3])) return;
    const place = decodeURIComponent(m[2]).match(/(?:^|-)([1-9]\d{3})-(.+)$/);
    const card = $(a).closest('article, li, [class*="card"], [class*="property"], [class*="item"]').first();
    const scope = card.length ? card : $(a).parent();
    const text = scope.text().replace(/\s+/g, ' ');
    const price = text.match(/(\d{1,3}(?:[ .\u00a0]\d{3})+)\s*€|€\s*(\d{1,3}(?:[ .\u00a0]\d{3})+)/);
    const title = (scope.find('h2, h3, h4').first().text() || $(a).attr('title') || $(a).text() || m[1].replace(/-/g, ' ')).replace(/\s+/g, ' ').trim();
    const online = /vente online|biddit|ench[eè]re/i.test(text);
    const img = scope.find('img').first();
    seen.set(m[3], makeListing({
      source: 'notaire',
      id: m[3],
      url,
      title: (online ? '[Vente online] ' : '') + title,
      price: price ? (price[1] || price[2]) : null,
      postalCode: place?.[1] ?? null,
      city: place ? place[2].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : null,
      propertyType: normalizePropertyType(m[1], title),
      imageUrl: absoluteUrl(img.attr('data-src') || img.attr('src'), pageUrl),
    }));
  });
  return [...seen.values()];
}

export default {
  id: 'notaire',
  label: 'Notaires (immo.notaire.be, Biddit)',
  async fetchListings(_types, { postalCodes = [], regions = [] } = {}) {
    const provinces = [...new Set([...regions, ...postalCodes.map(provinceFromPostalCode)].filter(p => PROVINCE_PAGES[p]))];
    const all = new Map();
    for (const prov of provinces.length ? provinces : [null]) {
      for (let page = 1; page <= 3; page++) {
        const url = searchUrl(prov, page);
        const items = parse(await politeFetch(url), url);
        await pause(2000);
        const before = all.size;
        for (const l of items) all.set(l.id, l);
        if (!items.length || all.size === before) break;
      }
    }
    return [...all.values()];
  },
};
