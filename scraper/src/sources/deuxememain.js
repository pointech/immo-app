import { politeFetch } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { postalCodeFromCity } from '../regions.js';
import { makeListing, absoluteUrl } from '../util.js';

// Catégorie "Immobilier" de 2ememain (annonces de particuliers surtout).
export const SEARCH_URL = 'https://www.2ememain.be/lrp/api/search?l1CategoryId=1032&limit=100&offset=0&sortBy=SORT_INDEX&sortOrder=DECREASING&viewOptions=list-view';


const RENTAL = /louer|location|te huur|huren|\bkot\b|colocation|vakantie|vacances/i;

export function parse(json) {
  const items = Array.isArray(json?.listings) ? json.listings : [];
  return items.map(it => {
    const url = absoluteUrl(it.vipUrl, 'https://www.2ememain.be/');
    if (!it.itemId || !url) return null;
    if (RENTAL.test(`${it.vipUrl} ${it.title}`)) return null;   // on ne garde que les ventes
    const city = it.location?.cityName;
    const pic = it.pictures?.[0];
    const cents = it.priceInfo?.priceCents;
    return makeListing({
      source: '2ememain',
      id: it.itemId,
      url,
      title: it.title,
      price: cents ? cents / 100 : null,
      postalCode: it.location?.postalCode || postalCodeFromCity(city),
      city,
      propertyType: normalizePropertyType(it.vipUrl?.split('/')[3], it.title),
      imageUrl: absoluteUrl(pic?.mediumUrl || pic?.largeUrl || it.imageUrls?.[0], 'https://www.2ememain.be/'),
      publishedAt: it.date ?? it.publishedAt ?? it.startDateTime,
    });
  }).filter(Boolean);
}

// Page de résultats normale (l'API interne /lrp/api/search est interdite par robots.txt) :
// les annonces sont dans les données JSON intégrées à la page.
export const PAGE_URL = 'https://www.2ememain.be/l/immo/';
export function parsePage(html) {
  const m = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/) || html.match(/window\.__[A-Z_]+__\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/);
  if (!m) return [];
  let data; try { data = JSON.parse(m[1]); } catch { return []; }
  const stack = [data];
  while (stack.length) {
    const v = stack.pop();
    if (Array.isArray(v)) { if (v.length && v[0]?.itemId && v[0]?.vipUrl) return parse({ listings: v }); v.forEach(x => stack.push(x)); }
    else if (v && typeof v === 'object') Object.values(v).forEach(x => stack.push(x));
  }
  return [];
}

export default {
  id: '2ememain',
  label: '2ememain (particuliers)',
  async fetchListings() {
    return parsePage(await politeFetch(PAGE_URL));
  },
};
