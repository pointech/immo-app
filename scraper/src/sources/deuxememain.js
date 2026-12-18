import { politeFetch } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { postalCodeFromCity } from '../regions.js';
import { makeListing, absoluteUrl, sinceDate } from '../util.js';
import { pause } from '../http.js';

// Catégorie "Immobilier" de 2ememain (annonces de particuliers surtout).
export const SEARCH_URL = 'https://www.2ememain.be/lrp/api/search?l1CategoryId=1032&limit=100&offset=0&sortBy=SORT_INDEX&sortOrder=DECREASING&viewOptions=list-view';

// Recherche autour d'une zone (code postal + rayon), page par page.
export function searchUrl({ zip, km } = {}, offset = 0) {
  const u = new URL(SEARCH_URL);
  u.searchParams.set('offset', String(offset));
  if (zip) {
    u.searchParams.set('postcode', String(zip));
    u.searchParams.set('distanceMeters', String(Math.max(3, Number(km) || 0) * 1000));
  }
  return u.toString();
}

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

export default {
  id: '2ememain',
  label: '2ememain (particuliers)',
  async fetchListings(_types, { zones = [] } = {}) {
    if (!zones.length) return parse(await politeFetch(SEARCH_URL, { json: true }));
    const since = sinceDate().getTime();
    const all = [];
    for (const zone of zones.slice(0, 6)) {
      for (let offset = 0; offset < 400; offset += 100) {
        const json = await politeFetch(searchUrl(zone, offset), { json: true });
        const raw = Array.isArray(json?.listings) ? json.listings.length : 0;
        const items = parse(json);
        all.push(...items);
        await pause(2000);
        const dated = items.filter(l => l.first_seen_at);
        if (raw < 100 || (dated.length && dated.every(l => Date.parse(l.first_seen_at) < since))) break;
      }
    }
    return all;
  },
};
