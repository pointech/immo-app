import { createClient } from '@supabase/supabase-js';
import { SOURCES, ALWAYS_ON } from './sources/index.js';
import { matches } from './match.js';
import { PROPERTY_TYPES } from './types.js';
import { BlockedError } from './http.js';
import { buildPayload, configurePush, sendToSubscriptions } from './notify.js';
import { generateVAPIDKeys } from 'web-push';
import { discoverAgencies } from './agencies/discover.js';
import { readAgency, parseDetail } from './agencies/monitor.js';
import { politeFetch, pause } from './http.js';
import { parsePrice, absoluteUrl } from './util.js';
import { provinceFromPostalCode } from './regions.js';
import { sinceDate } from './util.js';

const env = process.env;

// Résumé lisible dans GitHub (annotations) : permet de vérifier chaque recherche sans ouvrir la base.
const report = [];
function annotate() {
  if (!env.GITHUB_ACTIONS || !report.length) return;
  const text = report.join('\n').slice(0, 60000);
  console.log('::notice title=Résumé de la recherche::' + text.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A'));
}
const DRY_RUN = !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY;
const ALL_TYPES = Object.keys(PROPERTY_TYPES);

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

async function runSources(sourceIds, wantedTypes, area = {}) {
  const listings = new Map();
  const statuses = [];
  for (const src of SOURCES.filter(s => sourceIds.includes(s.id))) {
    const status = { source: src.id, last_run_at: new Date().toISOString(), ok: false, found: 0, message: null };
    try {
      const found = await src.fetchListings(wantedTypes, area);
      for (const l of found) listings.set(l.id, l);
      for (const l of found.slice(0, 2)) report.push(`  ex. ${l.property_type} ${l.postal_code ?? '?'} ${l.city ?? ''} ${l.price ?? '?'}€ ${l.url}`);
      status.ok = found.length > 0;
      status.found = found.length;
      status.message = found.length ? null : "aucune annonce lue (le site a peut-être changé)";
    } catch (e) {
      status.message = e instanceof BlockedError ? e.message : `erreur : ${e.message}`;
    }
    console.log(`${src.label}: ${status.ok ? status.found + ' annonces' : status.message}`);
    report.push(`[${src.id}] ${status.ok ? status.found + ' annonces' : 'KO : ' + status.message}`);
    statuses.push(status);
  }
  return { listings: [...listings.values()], statuses };
}

// Clés de notification : créées automatiquement la première fois et gardées dans la base.
async function vapidKeys(db) {
  const { data, error } = await db.from('app_settings').select('key, value').in('key', ['vapid_public_key', 'vapid_private_key']);
  if (error) throw error;
  const found = Object.fromEntries(data.map(r => [r.key, r.value]));
  if (found.vapid_public_key && found.vapid_private_key) {
    return { publicKey: found.vapid_public_key, privateKey: found.vapid_private_key };
  }
  const keys = generateVAPIDKeys();
  const { error: insErr } = await db.from('app_settings').upsert([
    { key: 'vapid_public_key', value: keys.publicKey },
    { key: 'vapid_private_key', value: keys.privateKey },
  ]);
  if (insErr) throw insErr;
  console.log('Clés de notification créées.');
  return keys;
}

// ---------- Agences ----------
const SCAN_EVERY_MS = 7 * 24 * 3600 * 1000;

async function scanNewZones(db, prefs) {
  const zones = new Map();
  for (const p of prefs) for (const z of p.zones ?? []) zones.set(`${z.zip}:${z.km}`, z);
  if (!zones.size) return;
  const { data } = await db.from('app_settings').select('value').eq('key', 'agency_scan').maybeSingle();
  const scanned = data ? JSON.parse(data.value) : {};
  const now = Date.now();
  const todo = [...zones].filter(([k]) => !scanned[k] || now - Date.parse(scanned[k]) > SCAN_EVERY_MS);
  if (!todo.length) return;
  const found = await discoverAgencies(todo.map(([, z]) => z));
  if (found.length) {
    const { error } = await db.from('agencies').upsert(found, { onConflict: 'id' });
    if (error) throw error;
  }
  for (const [k] of todo) scanned[k] = new Date(now).toISOString();
  await db.from('app_settings').upsert({ key: 'agency_scan', value: JSON.stringify(scanned) });
  console.log(`Agences : ${found.length} trouvée(s) sur OpenStreetMap autour de ${todo.length} zone(s).`);
  report.push(`[osm] ${found.length} agence(s) trouvée(s) autour de ${todo.length} zone(s)`);
}

async function runAgencies(db, prefs) {
  const listings = [];
  const baseline = new Set();
  try {
    await scanNewZones(db, prefs);
  } catch (e) {
    console.warn(`Recherche d'agences impossible : ${e.message}`);
    report.push(`[osm] KO : ${e.message}`);
  }
  const ids = [...new Set(prefs.flatMap(p => p.agencies ?? []))];
  if (!ids.length) return { listings, baseline };
  const { data: agencies, error } = await db.from('agencies').select('*').in('id', ids);
  if (error) { console.warn(`Agences : ${error.message}`); return { listings, baseline }; }

  for (const agency of agencies) {
    const firstTime = !agency.ok;
    const update = { last_run_at: new Date().toISOString(), ok: false, message: null };
    try {
      const { listingsUrl, items } = await readAgency(agency);
      update.listings_url = listingsUrl;
      update.ok = items.length > 0;
      update.message = items.length ? `${items.length} annonce(s) lue(s)` : 'aucune annonce lisible sur la page';
      for (const l of items) { listings.push(l); if (firstTime) baseline.add(l.id); }
    } catch (e) {
      update.message = e instanceof BlockedError ? e.message : `erreur : ${e.message}`;
    }
    await db.from('agencies').update(update).eq('id', agency.id);
    console.log(`Agence ${agency.name} : ${update.message}`);
    report.push(`[agence] ${agency.name} (${update.listings_url ?? agency.website}) : ${update.ok ? '' : 'KO '}${update.message}`);
    await new Promise(r => setTimeout(r, 1000));
  }
  return { listings, baseline };
}

// Agences et notaires : si la liste ne montre ni photo ni prix, on lit la fiche du bien (quelques-unes par heure).
const DETAIL_PER_RUN = 40;
async function enrichFromDetail(freshOnes, knownOnes) {
  const need = l => (l.source === 'agence' || l.source === 'notaire') && (!l.image_url || l.price == null);
  const todo = [...freshOnes.filter(need), ...knownOnes.filter(need)].slice(0, DETAIL_PER_RUN);
  let done = 0;
  for (const l of todo) {
    try {
      const d = parseDetail(await politeFetch(l.url));
      l.image_url = l.image_url ?? absoluteUrl(d.image, l.url);
      l.price = l.price ?? parsePrice(d.price);
      if (!l.postal_code && d.place) Object.assign(l, { postal_code: d.place.zip, city: d.place.city, province: provinceFromPostalCode(d.place.zip) });
      done++;
    } catch (e) { /* fiche illisible ou interdite : on garde ce qu'on a */ }
    await pause(1000);
  }
  if (todo.length) report.push(`fiches détaillées lues : ${done}/${todo.length} (photo, prix)`);
}

async function main() {
  if (DRY_RUN) {
    console.log('Mode test (pas de base de données) : on lit seulement les sites.');
    const { listings } = await runSources(SOURCES.map(s => s.id), ALL_TYPES);
    for (const l of listings.slice(0, 20)) console.log(JSON.stringify(l));
    return;
  }

  const db = createClient(new URL(env.SUPABASE_URL.trim()).origin, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const vapid = await vapidKeys(db);

  const { data: prefs, error: prefErr } = await db.from('preferences').select('*');
  if (prefErr) throw prefErr;
  if (!prefs.length) { console.log('Aucun utilisateur configuré pour le moment.'); report.push('aucun utilisateur configuré'); return; }

  const wantedTypes = prefs.some(p => !p.property_types?.length) ? ALL_TYPES
    : [...new Set(prefs.flatMap(p => p.property_types))];
  const wantedSources = [...new Set([...ALWAYS_ON, ...prefs.flatMap(p => p.sources?.length ? p.sources : SOURCES.map(s => s.id))])];

  const { data: previous } = await db.from('source_status').select('source, ok, found');
  const everOk = new Set((previous ?? []).filter(s => s.ok || s.found > 0).map(s => s.source));

  // Zone de recherche : les codes postaux de tous les utilisateurs (sinon toute la Belgique).
  const allHaveCodes = prefs.every(p => p.postal_codes?.length && !p.regions?.length);
  const area = {
    postalCodes: allHaveCodes ? [...new Set(prefs.flatMap(p => p.postal_codes))].sort() : [],
    regions: [...new Set(prefs.flatMap(p => p.regions ?? []))],
    zones: [...new Map(prefs.flatMap(p => p.zones ?? []).map(z => [`${z.zip}:${z.km}`, z])).values()],
  };
  // Si la zone ou les types changent, la recherche ramène d'un coup les annonces de la semaine :
  // on les affiche dans l'application mais sans notification (sinon avalanche).
  const scope = JSON.stringify([area.postalCodes, area.zones.map(z => `${z.zip}:${z.km}`).sort(), [...wantedTypes].sort(), [...wantedSources].sort()]);
  const { data: prevScope } = await db.from('app_settings').select('value').eq('key', 'search_scope').maybeSingle();
  const scopeChanged = prevScope?.value !== scope;
  if (scopeChanged) report.push('zone de recherche nouvelle ou modifiée : annonces de la semaine ajoutées sans notification');

  const { listings: siteListings, statuses } = await runSources(wantedSources, wantedTypes, area);
  const agencyRun = await runAgencies(db, prefs);
  const listings = [...new Map([...siteListings, ...agencyRun.listings].map(l => [l.id, l])).values()];

  // Quelles annonces sont vraiment nouvelles ?
  const known = new Set();
  for (const ids of chunk(listings.map(l => l.id), 200)) {
    const { data, error } = await db.from('listings').select('id').in('id', ids);
    if (error) throw error;
    data.forEach(r => known.add(r.id));
  }
  // Ce qu'on sait déjà de chaque annonce connue (photo, prix… complétés lors d'une recherche précédente).
  const stored = new Map();
  for (const ids of chunk(listings.filter(l => known.has(l.id)).map(l => l.id), 200)) {
    const { data, error } = await db.from('listings').select('id, image_url, price, postal_code, city, province, title').in('id', ids);
    if (error) throw error;
    data.forEach(r => stored.set(r.id, r));
  }
  for (const l of listings) {
    const old = stored.get(l.id);
    if (old) for (const k of ['image_url', 'price', 'postal_code', 'city', 'province']) l[k] = l[k] ?? old[k];
  }
  await enrichFromDetail(listings.filter(l => !known.has(l.id)), listings.filter(l => known.has(l.id)));
  const fresh = listings.filter(l => !known.has(l.id));
  for (const rows of chunk(fresh, 200)) {
    const now = new Date().toISOString();
    const clean = rows.map(({ agency_name, ...row }) => ({ ...row, first_seen_at: row.first_seen_at ?? now }));
    const { error } = await db.from('listings').upsert(clean, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
  }
  // Annonces déjà connues : on met à jour ce qu'on lit (prix, commune…) sans toucher à leur date.
  for (const rows of chunk(listings.filter(l => known.has(l.id)), 200)) {
    const clean = rows.map(({ agency_name, first_seen_at, ...row }) => row);
    const { error } = await db.from('listings').upsert(clean, { onConflict: 'id' });
    if (error) console.warn(`Mise à jour des annonces : ${error.message}`);
  }
  console.log(`${fresh.length} nouvelles annonces sur ${listings.length} lues.`);
  report.push(`${fresh.length} nouvelles annonces sur ${listings.length} lues`);

  // Première lecture réussie d'une source : on enregistre sans notifier (sinon avalanche de notifications).
  // Pareil pour la première lecture d'une agence : ces annonces servent de point de départ.
  // Les annonces portail ne notifient que si elles sont vraiment récentes (moins de 2 jours quand la date est connue).
  const recent = l => !l.first_seen_at || Date.now() - Date.parse(l.first_seen_at) < 48 * 3600_000;
  const notifiable = fresh.filter(l => (l.source === 'agence'
    ? !agencyRun.baseline.has(l.id)
    : everOk.has(l.source) && !scopeChanged && recent(l)));

  const notifiableIds = new Set(notifiable.map(l => l.id));

  let subs = [];
  if (notifiable.length) {
    const { data, error } = await db.from('push_subscriptions').select('*');
    if (error) throw error;
    subs = data;
  }
  configurePush({ ...vapid, subject: env.VAPID_SUBJECT || 'https://github.com/pointech/immo-app' });

  // On propose toutes les annonces de la semaine écoulée qui correspondent aux critères,
  // y compris celles déjà en base (critères modifiés depuis). Pour les agences, la première lecture
  // apparaît aussi dans l'application (sans notification).
  const freshIds = new Set(fresh.map(l => l.id));
  const pool = new Map();
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db.from('listings').select('*')
      .gte('first_seen_at', sinceDate().toISOString())
      .order('first_seen_at', { ascending: false }).range(from, from + 999);
    if (error) throw error;
    data.forEach(l => pool.set(l.id, l));
    if (data.length < 1000) break;
  }
  for (const l of fresh) pool.set(l.id, { ...l, ...(pool.get(l.id) ?? {}) });
  const firstSeen = new Map([...pool.values()].map(l => [l.id, l.first_seen_at]));

  for (const p of prefs) {
    // Ménage : on retire les biens déjà proposés qui ne correspondent plus aux critères
    // (critères modifiés, ou règle de tri corrigée depuis).
    let removed = 0;
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await db.from('matches').select('listing_id, listing:listings(*)')
        .eq('user_id', p.user_id).order('listing_id').range(from, from + 999);
      if (error) { console.warn(`Ménage : ${error.message}`); break; }
      const stale = data.filter(m => m.listing && !matches(m.listing, p)).map(m => m.listing_id);
      for (const ids of chunk(stale, 200)) {
        const { error: delErr } = await db.from('matches').delete().eq('user_id', p.user_id).in('listing_id', ids);
        if (!delErr) removed += ids.length;
      }
      if (data.length < 1000) break;
    }
    if (removed) report.push(`ménage : ${removed} bien(s) retiré(s) car hors de vos critères`);

    const mine = [...pool.values()].filter(l => matches(l, p));
    if (!mine.length) continue;
    // Date affichée dans l'application = mise en ligne (ou première vue) de l'annonce.
    const now = new Date().toISOString();
    const rows = mine.map(l => ({ user_id: p.user_id, listing_id: l.id, created_at: firstSeen.get(l.id) ?? now }));
    for (const part of chunk(rows, 500)) {
      const { error } = await db.from('matches').upsert(part, { onConflict: 'user_id,listing_id', ignoreDuplicates: true });
      if (error) throw error;
    }

    const toNotify = mine.filter(l => freshIds.has(l.id) && notifiableIds.has(l.id));
    let sent = 0;
    if (toNotify.length && p.notifications_enabled) {
      const result = await sendToSubscriptions(subs.filter(s => s.user_id === p.user_id), buildPayload(toNotify));
      sent = result.sent;
      if (result.expired.length) await db.from('push_subscriptions').delete().in('endpoint', result.expired);
      if (sent) {
        await db.from('matches').update({ notified: true })
          .eq('user_id', p.user_id).in('listing_id', toNotify.map(l => l.id));
      }
    }
    console.log(`Utilisateur ${p.user_id.slice(0, 8)}… : ${mine.length} biens correspondants, ${sent} notification(s) envoyée(s).`);
    report.push(`utilisateur : ${mine.length} biens correspondants sur 7 jours, ${toNotify.length} nouveaux, ${sent} notification(s)`);
  }

  await db.from('source_status').upsert(statuses, { onConflict: 'source' });
  await db.from('app_settings').upsert({ key: 'search_scope', value: scope });
  await db.rpc('purge_old_listings');
}

main()
  .catch(e => { console.error(e); report.push(`ERREUR : ${e.message}`); process.exitCode = 1; })
  .finally(annotate);
