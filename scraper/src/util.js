import { provinceFromPostalCode } from './regions.js';

export function parsePrice(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
  // "€ 295.000", "295 000 €", "295.000,00 €"
  const m = String(value).replace(/\u00a0|\u202f/g, ' ').match(/(\d{1,3}(?:[ .]\d{3})+|\d{4,})(?:,\d{1,2})?/);
  if (!m) return null;
  const n = parseInt(m[1].replace(/[ .]/g, ''), 10);
  return n > 0 ? n : null;
}

export function slugify(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}

// Forme commune de toutes les annonces, quelle que soit la source.
export function makeListing({ source, id, url, title, price, postalCode, city, propertyType, imageUrl, publishedAt }) {
  const postal = postalCode ? String(postalCode).trim() : null;
  const published = parseDate(publishedAt);
  return {
    id: `${source}:${id}`,
    source,
    url,
    title: title ? String(title).trim().slice(0, 300) : null,
    price: parsePrice(price),
    postal_code: postal,
    city: city ? String(city).trim() : null,
    province: provinceFromPostalCode(postal),
    property_type: propertyType,
    image_url: imageUrl || null,
    // Date de mise en ligne quand le site la donne (sinon : date à laquelle on l'a vue).
    ...(published ? { first_seen_at: published } : {}),
  };
}

// Date ISO ou horodatage -> ISO. Ignore les dates illisibles, futures ou absurdes.
export function parseDate(value) {
  if (value == null || value === '') return null;
  let d;
  if (typeof value === 'number') d = new Date(value < 1e12 ? value * 1000 : value);
  else if (/^\d{4}-\d{2}-\d{2}/.test(String(value))) d = new Date(value);
  else return null;
  const t = d.getTime();
  if (!Number.isFinite(t) || t > Date.now() + 3600_000 || t < Date.parse('2000-01-01')) return null;
  return d.toISOString();
}

// Annonces de la semaine écoulée : c'est ce qu'on va chercher et proposer.
export const BACKFILL_DAYS = 7;
export const sinceDate = (days = BACKFILL_DAYS) => new Date(Date.now() - days * 86400_000);

export function absoluteUrl(href, base) {
  if (!href) return null;
  try { return new URL(href, base).toString(); } catch { return null; }
}
