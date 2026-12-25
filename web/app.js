import config from './config.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { findCommune, postalCodesAround, distanceKm } from './zones.js';
import { mergeDuplicates } from './dedupe.js';
import { matches } from './match.js';

const REGIONS = {
  'bruxelles': 'Bruxelles', 'brabant-wallon': 'Brabant wallon', 'brabant-flamand': 'Brabant flamand',
  'anvers': 'Anvers', 'limbourg': 'Limbourg', 'liege': 'Liège', 'namur': 'Namur', 'hainaut': 'Hainaut',
  'luxembourg': 'Luxembourg', 'flandre-occidentale': 'Flandre occidentale', 'flandre-orientale': 'Flandre orientale',
};
const TYPES = {
  house: 'Maison', apartment: 'Appartement', land: 'Terrain', investment: 'Immeuble de rapport',
  commercial: 'Commerce / bureau', garage: 'Garage / parking', other: 'Autre',
};
const SOURCES = { immoweb: 'Immoweb', immovlan: 'Immovlan', zimmo: 'Zimmo', '2ememain': '2ememain', notaire: 'Notaires' };

const $ = sel => document.querySelector(sel);
const euro = new Intl.NumberFormat('fr-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const when = new Intl.DateTimeFormat('fr-BE', { dateStyle: 'short', timeStyle: 'short' });

function say(text, kind = 'info') {
  const el = $('#message');
  el.textContent = text;
  el.className = `message ${kind}`;
  el.hidden = !text;
  if (text && kind !== 'error') setTimeout(() => { if (el.textContent === text) el.hidden = true; }, 5000);
}

// Pour comprendre une erreur d'accès : avec quel rôle la base reçoit-elle la demande ?
async function roleHint(error) {
  if (!error || error.code !== '42501') return '';
  try {
    const { data } = await db.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return ' [aucune session : reconnectez-vous]';
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return ` [rôle : ${payload.role ?? '?'}]`;
  } catch { return ' [rôle : illisible]'; }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) {
  say("L'application n'est pas encore configurée (adresse de la base de données manquante).", 'error');
  throw new Error('config manquante');
}

// Horloge de l'appareil décalée ? On se cale sur l'heure du serveur, sinon la connexion
// expire aussitôt (le jeton paraît périmé et chaque demande part sans identité).
let clockOffsetMs = 0;
try {
  const r = await fetch(`manifest.webmanifest?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
  const server = Date.parse(r.headers.get('date'));
  if (server && Math.abs(Date.now() - server) > 60_000) {
    clockOffsetMs = Date.now() - server;
    const deviceNow = Date.now.bind(Date);
    Date.now = () => deviceNow() - clockOffsetMs;
  }
} catch { /* hors ligne : on garde l'heure de l'appareil */ }

// On garde seulement https://xxxx.supabase.co, même si l'adresse copiée contient /rest/v1/.
// Connexion gardée en mémoire ET dans le navigateur : si le navigateur efface ou bloque son
// stockage (extension, protection contre le pistage…), la connexion tient quand même.
const memory = new Map();
const sessionStorageAdapter = {
  getItem: k => (memory.has(k) ? memory.get(k) : (() => { try { return localStorage.getItem(k); } catch { return null; } })()),
  setItem: (k, v) => { memory.set(k, v); try { localStorage.setItem(k, v); } catch { /* mémoire seule */ } },
  removeItem: k => { memory.delete(k); try { localStorage.removeItem(k); } catch { /* rien */ } },
};
const db = createClient(new URL(config.SUPABASE_URL.trim()).origin, config.SUPABASE_ANON_KEY.trim(), {
  auth: {
    storage: sessionStorageAdapter,
    // Verrou simple : évite les blocages du verrou entre onglets de certains navigateurs.
    lock: async (_name, _timeout, fn) => fn(),
  },
});
let user = null;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// L'app est ouverte : on retire la pastille rouge de l'icône.
function clearBadge() {
  navigator.clearAppBadge?.().catch(() => {});
  window.caches?.delete('immo-badge').catch(() => {});
}
clearBadge();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') clearBadge(); });

// ---------- Navigation ----------
function showLogin(message) {
  user = null;
  $('#tabs').hidden = true;
  document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== 'screen-login'; });
  if (message) say(message, 'error');
}

// Sans session valide, la base refuse tout : on renvoie vers la connexion au lieu d'afficher des erreurs.
let lastSession = null;

function tokenPayload(session) {
  try { return JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch { return {}; }
}

// Décalage (en minutes) entre l'horloge de l'appareil et celle du serveur, mesuré sur le jeton reçu.
function clockSkewMinutes(session) {
  const iat = tokenPayload(session).iat;
  return iat ? Math.round((Date.now() / 1000 - iat) / 60) : 0;
}

function storageWorks() {
  try { localStorage.setItem('immo-test', '1'); const ok = localStorage.getItem('immo-test') === '1'; localStorage.removeItem('immo-test'); return ok; }
  catch { return false; }
}

async function hasSession() {
  let { data, error } = await db.auth.getSession();
  if (data.session) return true;
  // Session perdue juste après la connexion : on la remet à partir de celle reçue du serveur.
  if (lastSession && lastSession.expires_at * 1000 > Date.now()) {
    const restored = await db.auth.setSession({ access_token: lastSession.access_token, refresh_token: lastSession.refresh_token });
    if (restored.data?.session) return true;
    error = restored.error ?? error;
  }
  const skew = lastSession ? clockSkewMinutes(lastSession) : 0;
  let why = 'Votre session a expiré. Reconnectez-vous avec votre e-mail et votre mot de passe.';
  if (Math.abs(skew) >= 2) {
    why = `L'horloge de cet appareil est décalée de ${Math.abs(skew)} minute(s) ${skew > 0 ? 'en avance' : 'en retard'}, ce qui fait expirer la connexion aussitôt. Réglez l'heure automatiquement (Windows : Paramètres > Heure et langue > Régler l'heure automatiquement), puis reconnectez-vous.`;
  } else if (!storageWorks()) {
    why = 'Ce navigateur bloque l’enregistrement de la connexion (stockage du site désactivé). Autorisez les cookies et données de site pour pointech.github.io, puis reconnectez-vous.';
  } else if (lastSession) {
    why += ` [diagnostic : ${error?.message ?? 'session absente'}, expire ${new Date(lastSession.expires_at * 1000).toLocaleTimeString('fr-BE')}, maintenant ${new Date().toLocaleTimeString('fr-BE')}]`;
  }
  showLogin(why);
  return false;
}

async function show(screen) {
  if (!(await hasSession())) return;
  document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== `screen-${screen}`; });
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.screen === screen));
  if (screen === 'news') loadNews();
  if (screen === 'criteria') loadCriteria();
  if (screen === 'settings') loadSettings();
}
$('#tabs').addEventListener('click', e => { if (e.target.dataset.screen) show(e.target.dataset.screen); });

// ---------- Connexion ----------
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const { error } = await db.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  if (!error) return;
  const why = /confirm/i.test(error.message)
    ? 'votre adresse e-mail n’est pas encore confirmée. Cliquez le lien dans l’e-mail reçu de Supabase.'
    : /invalid/i.test(error.message) ? 'e-mail ou mot de passe incorrect.' : error.message;
  say(`Connexion impossible : ${why}`, 'error');
});

$('#signup-btn').addEventListener('click', async () => {
  const form = $('#login-form');
  if (!form.reportValidity()) return;
  const f = new FormData(form);
  const { data, error } = await db.auth.signUp({
    email: f.get('email'), password: f.get('password'),
    options: { emailRedirectTo: location.href.split('#')[0] },
  });
  if (error) return say(`Création du compte impossible : ${error.message}`, 'error');
  if (!data.session) say('Compte créé ! Ouvrez l’e-mail de confirmation que vous venez de recevoir, puis revenez vous connecter.', 'info');
});

$('#logout-btn').addEventListener('click', () => db.auth.signOut());

let authReady = false;
db.auth.onAuthStateChange((_event, session) => {
  if (session) lastSession = session;
  const next = session?.user ?? null;
  if (authReady && next?.id === user?.id) return;
  authReady = true;
  user = next;
  $('#tabs').hidden = !user;
  if (!user) { document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== 'screen-login'; }); return; }
  // Les appels à la base se font hors de ce rappel (recommandation Supabase).
  setTimeout(() => ensurePreferences().then(created => show(created ? 'criteria' : 'news')), 0);
});

async function ensurePreferences() {
  const { data } = await db.from('preferences').select('user_id').eq('user_id', user.id).maybeSingle();
  if (data) return false;
  await db.from('preferences').insert({ user_id: user.id });
  say('Bienvenue ! Choisissez vos régions et types de biens, puis activez les notifications dans Réglages.');
  return true;
}

// ---------- Nouveautés ----------
// Titre de l'annonce (souvent : chambres, surface, rue), sans le nom de l'agence devant.
function detail(l) {
  const t = String(l.title ?? '').replace(/^[^:]{1,60} : /, '').trim();
  return t && t.toLowerCase() !== String(l.title ?? '').split(' : ')[0].toLowerCase() ? t.slice(0, 140) : '';
}
function sourceName(l) {
  return l.source === 'agence' ? (l.title ?? 'Agence').split(' : ')[0] : (SOURCES[l.source] ?? l.source);
}

async function loadNews() {
  const { data, error } = await db.from('matches')
    .select('created_at, listing:listings(*)')
    .order('created_at', { ascending: false }).limit(1000);
  if (error) return say(`Impossible de charger les biens : ${error.message}`, 'error');
  // Critères actuels : un bien qui n'y correspond plus disparaît tout de suite (la recherche fait le ménage ensuite).
  const { data: prefs } = await db.from('preferences').select('*').eq('user_id', user.id).maybeSingle();
  const items = mergeDuplicates(data.filter(m => m.listing && (!prefs || matches(m.listing, prefs))), sourceName);
  $('#news-empty').hidden = items.length > 0;
  $('#news-count').textContent = items.length ? `${items.length} biens, les plus récents d'abord` : '';
  // Sections : arrivés aujourd'hui, puis cette semaine, puis plus anciens (pour voir le flux d'arrivage).
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 6);
  const sections = [
    ['Biens du jour', items.filter(i => new Date(i.seen) >= today)],
    ['Biens de la semaine', items.filter(i => new Date(i.seen) < today && new Date(i.seen) >= weekAgo)],
    ['Plus anciens', items.filter(i => new Date(i.seen) < weekAgo)],
  ];
  $('#news-list').innerHTML = sections.map(([name, list]) => (list.length || name === 'Biens du jour'
    ? `<li class="section"><h3>${name} <span>${list.length}</span></h3>${list.length ? '' : '<p class="muted">Rien de nouveau aujourd\'hui pour l\'instant.</p>'}</li>` + card(list)
    : '')).join('');
}

function card(list) {
  return list.map(({ listing: l, seen, others }) => `
    <li><a href="${esc(l.url)}" target="_blank" rel="noopener">
      ${l.image_url ? `<img src="${esc(l.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg">🏠</div>'}
      <div class="info">
        <strong>${l.price ? euro.format(l.price) : 'Prix non communiqué'}</strong>
        <span>${esc(TYPES[l.property_type] ?? 'Bien')} · 📍 ${l.city || l.postal_code ? esc([l.postal_code, l.city].filter(Boolean).join(' ')) : 'commune non indiquée'}</span>
        ${detail(l) ? `<span class="detail">${esc(detail(l))}</span>` : ''}
        <small>👁 Vu le ${when.format(new Date(seen))} · ${esc(sourceName(l))}${others.length ? ` (aussi sur ${esc([...new Set(others.map(o => o.name))].join(', '))})` : ''}</small>
      </div>
    </a></li>`).join('');
}

// ---------- Critères ----------
function chips(container, options, name, selected) {
  container.innerHTML = Object.entries(options).map(([value, label]) => `
    <label class="chip"><input type="checkbox" name="${name}" value="${value}" ${selected.includes(value) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('');
}

// ---------- Zones (commune + rayon) ----------
let communes = null;
let zones = [];
async function loadCommunes() {
  if (communes) return communes;
  communes = await fetch('postcodes.json').then(r => r.json());
  const names = [...new Map(communes.map(r => [`${r[0]} ${r[1]}`, r])).keys()];
  $('#communes').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
  return communes;
}
function zoneCodes(list = zones) {
  return new Set(communes ? list.flatMap(z => postalCodesAround(communes, z)) : []);
}
function renderZones() {
  $('#zone-list').innerHTML = zones.map((z, i) => {
    const n = communes ? postalCodesAround(communes, z).length : 0;
    return `<li><div>${esc(z.name)} ${z.km ? `+ ${z.km} km` : '(commune seule)'}<small>${n} code(s) postal(aux)</small></div>
      <button type="button" data-remove="${i}" aria-label="Retirer">Retirer</button></li>`;
  }).join('');
}
$('#zone-list').addEventListener('click', e => {
  const i = e.target.dataset.remove;
  if (i !== undefined) { zones.splice(Number(i), 1); renderZones(); renderAgencies(); }
});
$('#zone-add-btn').addEventListener('click', async () => {
  const rows = await loadCommunes();
  const c = findCommune(rows, $('#zone-city').value);
  if (!c) return say('Commune introuvable. Choisissez-la dans la liste proposée.', 'error');
  const typed = $('#zone-city').value.trim().replace(/^\d{4}\s+/, '');
  const label = typed && !/^\d{4}$/.test(typed) ? typed : c[1];
  zones.push({ name: `${label} (${c[0]})`, zip: c[0], lat: c[2], lng: c[3], km: Number($('#zone-km').value) });
  $('#zone-city').value = '';
  renderZones();
  renderAgencies();
  say('Zone ajoutée. Pensez à enregistrer.');
});

// ---------- Agences ----------
let agencyChoice = new Set();
let agencyRows = [];

function nearestZoneKm(a) {
  if (a.lat == null || a.lng == null) return null;
  const d = zones.map(z => ({ d: distanceKm(z.lat, z.lng, a.lat, a.lng), max: Math.max(z.km || 0, 3) }));
  const inside = d.filter(x => x.d <= x.max).map(x => x.d);
  return inside.length ? Math.min(...inside) : null;
}

function renderAgencies() {
  const shown = agencyRows
    .map(a => ({ ...a, dist: nearestZoneKm(a) }))
    .filter(a => a.dist != null || agencyChoice.has(a.id) || (a.origin === 'manual' && a.added_by === user.id))
    .sort((x, y) => (agencyChoice.has(y.id) - agencyChoice.has(x.id)) || ((x.dist ?? 0) - (y.dist ?? 0)));
  $('#agencies-hint').textContent = !zones.length
    ? 'Ajoutez une zone ci-dessus (ex. Mouscron + 10 km) : les agences autour apparaîtront ici après la prochaine recherche horaire.'
    : shown.length ? `${shown.length} agence(s) autour de vos zones. Cochez celles à surveiller.`
    : 'Aucune agence pour l’instant : la liste se remplit à la prochaine recherche horaire (au plus tard dans une heure).';
  $('#agency-list').innerHTML = shown.map(a => {
    const status = a.last_run_at ? (a.ok ? `✅ ${esc(a.message ?? '')}` : `⚠️ ${esc(a.message ?? 'problème')}`) : '';
    return `<li><label><input type="checkbox" name="agencies" value="${esc(a.id)}" ${agencyChoice.has(a.id) ? 'checked' : ''}>
      <span><b>${esc(a.name)}</b>
      <small>${a.address ? esc(a.address) + ' · ' : ''}${a.dist != null ? a.dist.toFixed(1).replace('.', ',') + ' km' : 'ajoutée à la main'}</small>
      <small><a href="${esc(a.website)}" target="_blank" rel="noopener">${esc(new URL(a.website).hostname)}</a>${status ? ' · ' + status : ''}</small></span></label></li>`;
  }).join('');
}

async function loadAgencies() {
  const { data, error } = await db.from('agencies').select('*');
  if (error) {
    agencyRows = [];
    $('#agencies-hint').textContent = 'Les agences ne sont pas encore activées dans la base (texte agencies.sql à exécuter dans Supabase).';
    $('#agency-list').innerHTML = '';
    return;
  }
  agencyRows = data;
  renderAgencies();
}

$('#agency-list').addEventListener('change', e => {
  if (e.target.name !== 'agencies') return;
  if (e.target.checked) agencyChoice.add(e.target.value); else agencyChoice.delete(e.target.value);
});

$('#agency-add-btn').addEventListener('click', async () => {
  const name = $('#agency-name').value.trim();
  let url = $('#agency-url').value.trim();
  if (!name || !url) return say('Indiquez le nom et l’adresse du site de l’agence.', 'error');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let website;
  try { website = new URL(url).toString(); } catch { return say('Adresse du site invalide.', 'error'); }
  const row = { id: `manual:${website}`, name, website, origin: 'manual', added_by: user.id };
  const { error } = await db.from('agencies').insert(row);
  if (error && error.code !== '23505') return say(`Ajout impossible : ${error.message}`, 'error');
  agencyChoice.add(row.id);
  $('#agency-name').value = ''; $('#agency-url').value = '';
  await loadAgencies();
  say('Agence ajoutée et cochée. Pensez à enregistrer.');
});

async function loadCriteria() {
  const { data, error } = await db.from('preferences').select('*').eq('user_id', user.id).maybeSingle();
  if (error) say(`Impossible de charger vos critères : ${error.message}${await roleHint(error)}`, 'error');
  // Les listes s'affichent toujours, même si la base ne répond pas.
  const p = { regions: [], postal_codes: [], zones: [], property_types: [], price_min: null, price_max: null, sources: Object.keys(SOURCES), ...(data ?? {}) };
  await loadCommunes().catch(() => {});
  zones = Array.isArray(p.zones) ? [...p.zones] : [];
  renderZones();
  const fromZones = zoneCodes();
  agencyChoice = new Set(p.agencies ?? []);
  loadAgencies();
  chips($('#regions'), REGIONS, 'regions', p.regions);
  chips($('#types'), TYPES, 'property_types', p.property_types);
  const { notaire, ...pickable } = SOURCES;   // notaires : toujours inclus
  chips($('#sources'), pickable, 'sources', p.sources);
  const f = $('#criteria-form');
  f.postal_codes.value = p.postal_codes.filter(c => !fromZones.has(c)).join(', ');
  f.price_min.value = p.price_min ?? '';
  f.price_max.value = p.price_max ?? '';
}

$('#criteria-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (!(await hasSession())) return;
  const f = new FormData(e.target);
  const postal = String(f.get('postal_codes') || '').split(/[\s,;]+/).filter(Boolean);
  const bad = postal.filter(c => !/^\d{4}$/.test(c));
  if (bad.length) return say(`Code postal invalide : ${bad.join(', ')} (4 chiffres attendus).`, 'error');
  const num = v => (v === '' || v == null ? null : Math.max(0, parseInt(v, 10)));
  const sources = f.getAll('sources');
  if (!sources.length) return say('Gardez au moins un site coché.', 'error');
  const row = {
    user_id: user.id,
    regions: f.getAll('regions'),
    postal_codes: [...new Set([...postal, ...zoneCodes()])].sort(),
    zones,
    agencies: [...agencyChoice],
    property_types: f.getAll('property_types'),
    price_min: num(f.get('price_min')),
    price_max: num(f.get('price_max')),
    sources,
    updated_at: new Date().toISOString(),
  };
  let { error } = await db.from('preferences').upsert(row, { onConflict: 'user_id' });
  if (error && /agencies/.test(error.message)) {
    // Base pas encore mise à jour pour les agences : on enregistre le reste.
    delete row.agencies;
    ({ error } = await db.from('preferences').upsert(row, { onConflict: 'user_id' }));
  }

  say(error ? `Enregistrement impossible : ${error.message}${await roleHint(error)}` : 'Critères enregistrés. Ils seront utilisés à la prochaine recherche (toutes les heures).', error ? 'error' : 'info');
});

// ---------- Notifications ----------
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const isInstalled = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyToBytes(base64) {
  const padded = (base64 + '='.repeat((4 - base64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function vapidPublicKey() {
  const { data } = await db.from('app_settings').select('value').eq('key', 'vapid_public_key').maybeSingle();
  return data?.value ?? null;
}

async function currentSubscription() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function loadSettings() {
  $('#account-email').textContent = `Connecté : ${user.email}`;
  const btn = $('#push-btn');
  const status = $('#push-status');
  $('#ios-help').hidden = !(isIos && !isInstalled);
  if (!pushSupported) {
    status.textContent = isIos && !isInstalled
      ? "Ajoutez d'abord l'application à votre écran d'accueil (voir ci-dessous)."
      : 'Ce navigateur ne permet pas les notifications. Utilisez Chrome (Android) ou Safari (iPhone).';
    btn.hidden = true;
  } else {
    const sub = await currentSubscription();
    if (Notification.permission === 'denied') {
      status.textContent = 'Les notifications sont bloquées dans les réglages du téléphone pour cette application.';
      btn.hidden = true;
    } else if (sub) {
      status.textContent = '✅ Notifications activées sur cet appareil.';
      btn.textContent = 'Désactiver sur cet appareil';
      btn.hidden = false;
    } else {
      status.textContent = 'Les notifications ne sont pas encore activées sur cet appareil.';
      btn.textContent = 'Activer les notifications';
      btn.hidden = false;
    }
  }
  loadSourceStatus();
}

$('#push-btn').addEventListener('click', async () => {
  try {
    const existing = await currentSubscription();
    if (existing) {
      await db.from('push_subscriptions').delete().eq('endpoint', existing.endpoint);
      await existing.unsubscribe();
      say('Notifications désactivées sur cet appareil.');
    } else {
      // Sur iPhone, la demande d'autorisation doit venir tout de suite après le toucher du bouton.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return say('Vous avez refusé les notifications.', 'error');
      const vapidKey = await vapidPublicKey();
      if (!vapidKey) return say("Les notifications seront disponibles après la première recherche automatique (au plus tard dans une heure).", 'error');
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(vapidKey) });
      const json = sub.toJSON();
      const { error } = await db.from('push_subscriptions').upsert(
        { user_id: user.id, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth },
        { onConflict: 'endpoint' },
      );
      if (error) throw error;
      reg.showNotification('Immo Alertes', { body: 'Les notifications sont activées. Vous serez prévenu des nouveaux biens.', icon: 'icons/icon-192.png' });
      say('Notifications activées !');
    }
  } catch (err) {
    say(`Problème avec les notifications : ${err.message}`, 'error');
  }
  loadSettings();
});

async function loadSourceStatus() {
  const { data } = await db.from('source_status').select('*');
  const byId = Object.fromEntries((data ?? []).map(s => [s.source, s]));
  $('#source-status').innerHTML = Object.entries(SOURCES).map(([id, label]) => {
    const s = byId[id];
    if (!s) return `<li><span>⏳</span><div><b>${label}</b><small>Pas encore cherché</small></div></li>`;
    return `<li><span>${s.ok ? '✅' : '⚠️'}</span><div><b>${label}</b><small>${s.ok
      ? `${s.found} annonces lues`
      : esc(s.message ?? 'Problème')} · ${when.format(new Date(s.last_run_at))}</small></div></li>`;
  }).join('');
}
