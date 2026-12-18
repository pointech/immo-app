import * as cheerio from 'cheerio';
import { politeFetch, pause } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { makeListing, absoluteUrl } from '../util.js';

const TYPES = {
  house: 'maison', apartment: 'appartement', land: 'terrain', investment: 'immeuble-de-rapport',
  commercial: 'commerce,bureau,industrie', garage: 'garage', other: '',
};

export function searchUrl(wantedTypes) {
  const t = [...new Set(wantedTypes.map(x => TYPES[x]).filter(Boolean))].join(',');
  return `https://immovlan.be/fr/immobilier?transactiontypes=a-vendre${t ? '&propertytypes=' + t : ''}&sortby=zoekbu&sortdirection=descending&noindex=1`;
}

// Liens d'annonce : /fr/detail/<type>/a-vendre/<code postal>/<commune>/<id>
const DETAIL = /\/detail\/([^/]+)\/a-vendre\/(\d{4})\/([^/]+)\/([a-z0-9]+)/i;

export function parse(html, baseUrl = 'https://immovlan.be/') {
  const $ = cheerio.load(html);
  const seen = new Map();
  $('a[href*="/detail/"]').each((_, a) => {
    const href = $(a).attr('href');
    const m = href?.match(DETAIL);
    if (!m || seen.has(m[4])) return;
    const card = $(a).closest('article, li, .card, [data-id]').first();
    const scope = card.length ? card : $(a).parent();
    const text = scope.text().replace(/\s+/g, ' ');
    const priceText = text.match(/(\d{1,3}(?:[ .\u00a0]\d{3})+)\s*€|€\s*(\d{1,3}(?:[ .\u00a0]\d{3})+)/);
    const img = scope.find('img').first();
    const city = decodeURIComponent(m[3]).replace(/-/g, ' ');
    seen.set(m[4], makeListing({
      source: 'immovlan',
      id: m[4],
      url: absoluteUrl(href, baseUrl),
      title: scope.find('h2, h3, .card-title').first().text().trim() || $(a).text().trim() || `${m[1]} à ${city}`,
      price: priceText ? (priceText[1] || priceText[2]) : null,
      postalCode: m[2],
      city,
      propertyType: normalizePropertyType(m[1]),
      imageUrl: img.attr('data-src') || img.attr('src') || null,
    }));
  });
  return [...seen.values()];
}

export default {
  id: 'immovlan',
  label: 'Immovlan (et Logic-Immo)',
  async fetchListings(wantedTypes) {
    const url = searchUrl(wantedTypes);
    const html = await politeFetch(url);
    await pause(2000);
    return parse(html, url);
  },
};
