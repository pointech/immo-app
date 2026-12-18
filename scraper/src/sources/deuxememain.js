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
    });
  }).filter(Boolean);
}

export default {
  id: '2ememain',
  label: '2ememain (particuliers)',
  async fetchListings() {
    return parse(await politeFetch(SEARCH_URL, { json: true }));
  },
};
