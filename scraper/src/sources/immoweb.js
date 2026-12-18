import { politeFetch, pause } from '../http.js';
import { normalizePropertyType, PROPERTY_TYPES } from '../types.js';
import { makeListing, slugify } from '../util.js';

// Le robots.txt d'Immoweb interdit les adresses contenant "orderBy" : on n'impose donc pas de tri,
// et on lit plusieurs pages d'une petite zone (codes postaux) pour couvrir la semaine.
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
const MAX_PAGES = 8;          // 30 annonces par page
const MAX_REQUESTS = 30;      // par recherche horaire, pour rester discret
const CODES_PER_SEARCH = 40;

export function searchUrl(category, page = 1, postalCodes = []) {
  const codes = postalCodes.length ? `&postalCodes=${postalCodes.map(c => 'BE-' + c).join(',')}` : '';
  // robots.txt interdit aussi "countries=" : la zone se donne seulement par codes postaux.
  return `https://www.immoweb.be/fr/search-results/${category}/a-vendre?page=${page}${codes}`;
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
      publishedAt: r.publication?.creationDate ?? r.creationDate ?? r.publication?.publicationDate,
    });
  }).filter(Boolean);
}

// Faut-il lire la page suivante ? Oui tant que la page est pleine (pas de tri par date possible).
export function needNextPage(items) {
  return items.length >= 20;
}

export default {
  id: 'immoweb',
  label: 'Immoweb',
  async fetchListings(wantedTypes, { postalCodes = [] } = {}) {
    const cats = [...new Set(wantedTypes.flatMap(t => CATEGORIES[t] ?? []))];
    const groups = [];
    for (let i = 0; i < postalCodes.length; i += CODES_PER_SEARCH) groups.push(postalCodes.slice(i, i + CODES_PER_SEARCH));
    if (!groups.length) groups.push([]);
    const all = [];
    let requests = 0;
    for (const cat of cats) {
      for (const codes of groups) {
        for (let page = 1; page <= (codes.length ? MAX_PAGES : 1) && requests < MAX_REQUESTS; page++) {
          requests++;
          const items = parse(await politeFetch(searchUrl(cat, page, codes), { json: true }));
          all.push(...items);
          await pause(3000);
          if (!needNextPage(items)) break;
        }
      }
    }
    return all;
  },
};
