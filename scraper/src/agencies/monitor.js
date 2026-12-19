import * as cheerio from 'cheerio';
import { politeFetch } from '../http.js';
import { normalizePropertyType } from '../types.js';
import { makeListing } from '../util.js';
import { findCommuneIn } from '../regions.js';
import { createHash } from 'node:crypto';

const FOR_SALE = /(a-vendre|à vendre|a vendre|vente|acheter|te-koop|te koop|kopen|aanbod|nos biens|nos-biens|biens|panden|for-sale|for sale|buy|properties|propriet)/i;
const NOT_LISTING = /(contact|about|a-propos|qui-sommes|over-ons|privacy|vie-privee|cookie|login|connexion|inscription|mentions|legal|blog|news|actualit|nieuws|estimation|estimer|schatting|vacature|jobs|emploi|team|equipe|faq|conditions|voorwaarden|sitemap|zoeken|search|rechercher|recherche|louer|location|te-huur|huren|rent|syndic|gestion|beheer|vendu|verkocht|sold|newsletter|facebook|instagram|linkedin|twitter|youtube|wp-content|\/tag\/|\/category\/)/i;
const DETAIL_WORD = /(detail|bien|property|propert|pand|annonce|object|estate|vendre|vente|te-koop|maison|appartement|huis|woning|terrain|grond|villa|immeuble|studio|duplex|garage)/i;
const FILE = /\.(jpe?g|png|gif|webp|svg|pdf|zip|docx?)$/i;

function sameSite(a, b) {
  const strip = h => h.replace(/^www\./, '');
  return strip(a) === strip(b);
}

function cleanUrl(href, base) {
  try {
    const u = new URL(href, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    return u;
  } catch { return null; }
}

// Photo d'une fiche : images "paresseuses" (data-src, srcset…), <picture> ou image de fond.
export function cardImage($, scope) {
  const firstOf = v => String(v ?? '').split(',')[0].trim().split(/\s+/)[0];
  const ok = v => v && !/^data:|\.svg(\?|$)|placeholder|blank|spacer|lazy\.|loader/i.test(v);
  for (const el of scope.find('img, source').toArray()) {
    const e = $(el);
    for (const attr of ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-srcset', 'srcset', 'src']) {
      const v = attr.includes('srcset') ? firstOf(e.attr(attr)) : e.attr(attr);
      if (ok(v)) return v;
    }
  }
  for (const el of scope.find('[style*="url("]').addBack('[style*="url("]').toArray()) {
    const m = ($(el).attr('style') || '').match(/url\((['"]?)([^'")]+)\1\)/);
    if (m && ok(m[2])) return m[2];
  }
  for (const el of scope.find('[data-bg], [data-background], [data-background-image]').toArray()) {
    const v = $(el).attr('data-bg') || $(el).attr('data-background') || $(el).attr('data-background-image');
    if (ok(v)) return v;
  }
  return null;
}

// Complète une annonce depuis sa fiche détaillée : photo (og:image), prix, commune.
export function parseDetail(html) {
  const $ = cheerio.load(html);
  const meta = k => $(`meta[property="${k}"], meta[name="${k}"]`).attr('content')?.trim() || null;
  let price = meta('product:price:amount') || meta('og:price:amount');
  let image = meta('og:image') || meta('twitter:image');
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const stack = [JSON.parse($(el).text())];
      while (stack.length) {
        const v = stack.pop();
        if (Array.isArray(v)) { stack.push(...v); continue; }
        if (!v || typeof v !== 'object') continue;
        if (!price && v.offers?.price) price = String(v.offers.price);
        if (!price && v.price && /^\d/.test(String(v.price))) price = String(v.price);
        if (!image && v.image) image = typeof v.image === 'string' ? v.image : (v.image.url || v.image[0]?.url || v.image[0]);
        stack.push(...Object.values(v).filter(x => x && typeof x === 'object'));
      }
    } catch { /* JSON illisible : ignoré */ }
  });
  if (!price) {
    const text = $('main, article, body').first().text().replace(/\s+/g, ' ');
    const m = text.match(/(?:prix|prijs|price)[^€\d]{0,30}(?:€\s*)?(\d{1,3}(?:[ .\u00a0]\d{3})+)/i);
    if (m) price = m[1];
  }
  const title = meta('og:title') || $('h1').first().text().replace(/\s+/g, ' ').trim() || null;
  return { image, price, title, place: findCommuneIn(title, meta('og:description'), $('h1').first().text()) };
}

// Trouve la page "à vendre" à partir de la page d'accueil de l'agence.
export function findListingsPage(html, baseUrl) {
  const $ = cheerio.load(html);
  const host = new URL(baseUrl).hostname;
  let best = null;
  $('a[href]').each((_, a) => {
    const u = cleanUrl($(a).attr('href'), baseUrl);
    if (!u || !sameSite(u.hostname, host)) return;
    const text = $(a).text().replace(/\s+/g, ' ').trim().toLowerCase();
    const hay = `${u.pathname} ${u.search} ${text}`;
    if (!FOR_SALE.test(hay) || /louer|location|huur|rent|vendu|verkocht|sold/i.test(hay)) return;
    let score = 1;
    if (/a-vendre|à vendre|te-koop|te koop|for-sale/i.test(hay)) score += 3;
    if (/vente|kopen|acheter|buy/i.test(hay)) score += 2;
    if (u.pathname.split('/').filter(Boolean).length <= 3) score += 1;
    if (!best || score > best.score) best = { score, url: u.toString() };
  });
  return best?.url ?? null;
}

export function linkId(agencyId, url) {
  return `${agencyId}:${createHash('sha1').update(url).digest('hex').slice(0, 16)}`;
}

// Liens qui ressemblent à des fiches de biens, avec ce qu'on peut lire autour (prix, code postal, titre).
export function extractListingLinks(html, pageUrl, agency) {
  const $ = cheerio.load(html);
  const page = new URL(pageUrl);
  const found = new Map();
  $('a[href]').each((_, a) => {
    const u = cleanUrl($(a).attr('href'), pageUrl);
    if (!u || !sameSite(u.hostname, page.hostname)) return;
    const path = u.pathname.replace(/\/+$/, '');
    const url = u.toString();
    if (path === page.pathname.replace(/\/+$/, '') || FILE.test(path)) return;
    if (/[?&](page|p|offset|sort|order)=/i.test(u.search) || /\/page\/\d+/.test(path)) return;
    if (NOT_LISTING.test(path)) return;
    const segments = path.split('/').filter(Boolean);
    const hasId = /\d{3,}/.test(path + u.search);
    const looksDetail = DETAIL_WORD.test(path) && segments.length >= 2;
    if (!(hasId || looksDetail) || segments.length === 0) return;
    if (found.has(url)) return;

    const card = $(a).closest('article, li, [class*="card"], [class*="item"], [class*="property"], [class*="bien"], [class*="estate"]').first();
    const scope = card.length ? card : $(a).parent();
    const text = scope.find('*').addBack().contents().filter((_, n) => n.type === 'text')
      .map((_, n) => $(n).text()).get().join(' ').replace(/\s+/g, ' ').trim();
    if (/vendu|verkocht|sold|sous option|onder optie|louer|à louer|te huur/i.test(text) && !/a vendre|à vendre|te koop/i.test(text)) return;
    const price = text.match(/(\d{1,3}(?:[ .\u00a0]\d{3})+)\s*€|€\s*(\d{1,3}(?:[ .\u00a0]\d{3})+)/);
    const postal = text.match(/\b([1-9]\d{3})\s+([A-ZÀ-Ü][\wÀ-ü'-]+(?:[ -][A-ZÀ-Ü][\wÀ-ü'-]+)?)/);
    const title = (scope.find('h1, h2, h3, h4').first().text() || $(a).attr('title') || $(a).text()).replace(/\s+/g, ' ').trim();
    // Situation : code postal + commune dans le texte, sinon un nom de commune dans l'adresse ou le titre.
    const place = postal ? null : findCommuneIn(decodeURIComponent(path).replace(/[-_/]/g, ' '), title, text);
    const imgUrl = cardImage($, scope);

    const listing = makeListing({
      source: 'agence',
      id: linkId(agency.id, url),
      url,
      title: title ? `${agency.name} : ${title}` : agency.name,
      price: price ? (price[1] || price[2]) : null,
      postalCode: postal?.[1] ?? place?.zip ?? null,
      city: postal?.[2] ?? place?.city ?? null,
      propertyType: normalizePropertyType(path, title),
      imageUrl: imgUrl ? (cleanUrl(imgUrl, pageUrl)?.toString() ?? null) : null,
    });
    listing.agency_id = agency.id;
    listing.agency_name = agency.name;
    found.set(url, listing);
  });
  return [...found.values()];
}

// Lit la page "à vendre" d'une agence. Renvoie la page utilisée et les annonces trouvées.
export async function readAgency(agency) {
  let listingsUrl = agency.listings_url;
  if (!listingsUrl) {
    const home = await politeFetch(agency.website);
    listingsUrl = findListingsPage(home, agency.website) ?? agency.website;
    if (listingsUrl === agency.website) {
      return { listingsUrl, items: extractListingLinks(home, agency.website, agency) };
    }
  }
  const html = await politeFetch(listingsUrl);
  return { listingsUrl, items: extractListingLinks(html, listingsUrl, agency) };
}
