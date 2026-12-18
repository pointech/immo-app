import * as cheerio from 'cheerio';
import { politeFetch } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { makeListing, absoluteUrl } from '../util.js';

// Recherche "à vendre", les plus récentes d'abord.
const SEARCH = { filter: { status: { in: ['FOR_SALE'] } }, sorting: [{ type: 'RECENTLY_PUBLISHED', order: 'DESC' }] };
export const SEARCH_URL = 'https://www.zimmo.be/fr/rechercher/?search=' + encodeURIComponent(Buffer.from(JSON.stringify(SEARCH)).toString('base64'));

// Liens d'annonce : /fr/<commune>-<code postal>/a-vendre/<type>/<id>/
const DETAIL = /\/fr\/([a-z0-9-]+)-(\d{4})\/a-vendre\/([a-z0-9-]+)\/([A-Za-z0-9]+)\/?/;

export function parse(html, baseUrl = 'https://www.zimmo.be/') {
  const $ = cheerio.load(html);
  const seen = new Map();
  $('a[href*="/a-vendre/"]').each((_, a) => {
    const href = $(a).attr('href');
    const m = href?.match(DETAIL);
    if (!m || seen.has(m[4])) return;
    const card = $(a).closest('article, li, .property-item, [data-code]').first();
    const scope = card.length ? card : $(a).parent();
    const text = scope.text().replace(/\s+/g, ' ');
    const priceText = text.match(/€\s*(\d{1,3}(?:[ .\u00a0]\d{3})+)|(\d{1,3}(?:[ .\u00a0]\d{3})+)\s*€/);
    const img = scope.find('img').first();
    const city = m[1].replace(/-/g, ' ');
    seen.set(m[4], makeListing({
      source: 'zimmo',
      id: m[4],
      url: absoluteUrl(href, baseUrl),
      title: scope.find('h2, h3, .property-item_title').first().text().trim() || `${m[3]} à ${city}`,
      price: priceText ? (priceText[1] || priceText[2]) : null,
      postalCode: m[2],
      city,
      propertyType: normalizePropertyType(m[3]),
      imageUrl: img.attr('data-src') || img.attr('src') || null,
    }));
  });
  return [...seen.values()];
}

export default {
  id: 'zimmo',
  label: 'Zimmo',
  async fetchListings() {
    return parse(await politeFetch(SEARCH_URL), SEARCH_URL);
  },
};
