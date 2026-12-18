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
export function makeListing({ source, id, url, title, price, postalCode, city, propertyType, imageUrl }) {
  const postal = postalCode ? String(postalCode).trim() : null;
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
  };
}

export function absoluteUrl(href, base) {
  if (!href) return null;
  try { return new URL(href, base).toString(); } catch { return null; }
}
