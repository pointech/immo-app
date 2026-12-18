import config from './config.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { findCommune, postalCodesAround } from './zones.js';

const REGIONS = {
  'bruxelles': 'Bruxelles', 'brabant-wallon': 'Brabant wallon', 'brabant-flamand': 'Brabant flamand',
  'anvers': 'Anvers', 'limbourg': 'Limbourg', 'liege': 'Liège', 'namur': 'Namur', 'hainaut': 'Hainaut',
  'luxembourg': 'Luxembourg', 'flandre-occidentale': 'Flandre occidentale', 'flandre-orientale': 'Flandre orientale',
};
const TYPES = {
  house: 'Maison', apartment: 'Appartement', land: 'Terrain', investment: 'Immeuble de rapport',
  commercial: 'Commerce / bureau', garage: 'Garage / parking', other: 'Autre',
};
const SOURCES = { immoweb: 'Immoweb', immovlan: 'Immovlan', zimmo: 'Zimmo', '2ememain': '2ememain' };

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

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

if (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY) {
  say("L'application n'est pas encore configurée (adresse de la base de données manquante).", 'error');
  throw new Error('config manquante');
}

// On garde seulement https://xxxx.supabase.co, même si l'adresse copiée contient /rest/v1/.
const db = createClient(new URL(config.SUPABASE_URL.trim()).origin, config.SUPABASE_ANON_KEY.trim());
let user = null;

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- Navigation ----------
function show(screen) {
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
  if (error) say('Connexion impossible : e-mail ou mot de passe incorrect, ou compte pas encore confirmé.', 'error');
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
async function loadNews() {
  const { data, error } = await db.from('matches')
    .select('created_at, listing:listings(*)')
    .order('created_at', { ascending: false }).limit(100);
  if (error) return say(`Impossible de charger les biens : ${error.message}`, 'error');
  const items = data.filter(m => m.listing);
  $('#news-empty').hidden = items.length > 0;
  $('#news-list').innerHTML = items.map(({ listing: l, created_at }) => `
    <li><a href="${esc(l.url)}" target="_blank" rel="noopener">
      ${l.image_url ? `<img src="${esc(l.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<div class="noimg">🏠</div>'}
      <div class="info">
        <strong>${l.price ? euro.format(l.price) : 'Prix non communiqué'}</strong>
        <span>${esc(TYPES[l.property_type] ?? 'Bien')}${l.city ? ' · ' + esc(l.postal_code ?? '') + ' ' + esc(l.city) : ''}</span>
        <small>${esc(SOURCES[l.source] ?? l.source)} · trouvé le ${when.format(new Date(created_at))}</small>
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
  if (i !== undefined) { zones.splice(Number(i), 1); renderZones(); }
});
$('#zone-add-btn').addEventListener('click', async () => {
  const rows = await loadCommunes();
  const c = findCommune(rows, $('#zone-city').value);
  if (!c) return say('Commune introuvable. Choisissez-la dans la liste proposée.', 'error');
  zones.push({ name: `${c[1]} (${c[0]})`, zip: c[0], lat: c[2], lng: c[3], km: Number($('#zone-km').value) });
  $('#zone-city').value = '';
  renderZones();
  say('Zone ajoutée. Pensez à enregistrer.');
});

async function loadCriteria() {
  const { data, error } = await db.from('preferences').select('*').eq('user_id', user.id).maybeSingle();
  if (error) say(`Impossible de charger vos critères : ${error.message}`, 'error');
  // Les listes s'affichent toujours, même si la base ne répond pas.
  const p = { regions: [], postal_codes: [], zones: [], property_types: [], price_min: null, price_max: null, sources: Object.keys(SOURCES), ...(data ?? {}) };
  await loadCommunes().catch(() => {});
  zones = Array.isArray(p.zones) ? [...p.zones] : [];
  renderZones();
  const fromZones = zoneCodes();
  chips($('#regions'), REGIONS, 'regions', p.regions);
  chips($('#types'), TYPES, 'property_types', p.property_types);
  chips($('#sources'), SOURCES, 'sources', p.sources);
  const f = $('#criteria-form');
  f.postal_codes.value = p.postal_codes.filter(c => !fromZones.has(c)).join(', ');
  f.price_min.value = p.price_min ?? '';
  f.price_max.value = p.price_max ?? '';
}

$('#criteria-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const postal = String(f.get('postal_codes') || '').split(/[\s,;]+/).filter(Boolean);
  const bad = postal.filter(c => !/^\d{4}$/.test(c));
  if (bad.length) return say(`Code postal invalide : ${bad.join(', ')} (4 chiffres attendus).`, 'error');
  const num = v => (v === '' || v == null ? null : Math.max(0, parseInt(v, 10)));
  const sources = f.getAll('sources');
  if (!sources.length) return say('Gardez au moins un site coché.', 'error');
  const { error } = await db.from('preferences').upsert({
    user_id: user.id,
    regions: f.getAll('regions'),
    postal_codes: [...new Set([...postal, ...zoneCodes()])].sort(),
    zones,
    property_types: f.getAll('property_types'),
    price_min: num(f.get('price_min')),
    price_max: num(f.get('price_max')),
    sources,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
  say(error ? `Enregistrement impossible : ${error.message}` : 'Critères enregistrés. Ils seront utilisés à la prochaine recherche (toutes les heures).', error ? 'error' : 'info');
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
