import { politeFetch, pause } from '../http.js';
import { normalizePropertyType, PROPERTY_TYPES } from '../types.js';
import { makeListing, slugify } from '../util.js';

// Catégories de recherche Immoweb pour chaque type de bien de l'application.
const CATEGORIES = {
  house: ['maison'],
  apartment: ['appartement'],
  land: ['terrain'],
  investment: ['immeuble-de-rapport'],
  commercial: ['commerce', 'bureau'],
  garage: ['garage'],
  other: [],
};

export function searchUrl(category, page = 1) {
  return `https://www.immoweb.be/fr/search-results/${category}/a-vendre?countries=BE&page=${page}&orderBy=newest`;
}

export function parse(json) {
  const results = Array.isArray(json?.results) ? json.results : [];
  return results.map(r => {
    const p = r.property ?? {};
    const loc = p.location ?? {};
    const type = normalizePropertyType(p.subtype, p.type);
    const pic = r.media?.pictures?.[0];
    const id = r.id;
    if (!id) return null;
    const url = `https://www.immoweb.be/fr/annonce/${slugify(p.subtype || p.type)}/a-vendre/${slugify(loc.locality)}/${loc.postalCode ?? 'x'}/${id}`;
    const label = PROPERTY_TYPES[type] ?? 'Bien';
    return makeListing({
      source: 'immoweb',
      id,
      url,
      title: p.title || `${label} à ${loc.locality ?? ''}`,
      price: r.price?.mainValue ?? r.price?.mainDisplayPrice,
      postalCode: loc.postalCode,
      city: loc.locality,
      propertyType: type,
      imageUrl: pic?.mediumUrl || pic?.smallUrl || pic?.largeUrl,
    });
  }).filter(Boolean);
}

export default {
  id: 'immoweb',
  label: 'Immoweb',
  async fetchListings(wantedTypes) {
    const cats = [...new Set(wantedTypes.flatMap(t => CATEGORIES[t] ?? []))];
    const all = [];
    for (const cat of cats) {
      all.push(...parse(await politeFetch(searchUrl(cat), { json: true })));
      await pause(3000);
    }
    return all;
  },
};
