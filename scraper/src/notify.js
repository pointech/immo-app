import * as webpush from 'web-push';
import { PROPERTY_TYPES } from './types.js';

const fmt = new Intl.NumberFormat('fr-BE');

export function describe(listing) {
  const type = PROPERTY_TYPES[listing.property_type] ?? 'Bien';
  const where = listing.city ? ` à ${listing.city}` : '';
  const price = listing.price ? ` · ${fmt.format(listing.price)} €` : '';
  return `${type}${where}${price}`;
}

// Construit le message de notification pour un utilisateur.
export function buildPayload(listings) {
  if (listings.length === 1) {
    const l = listings[0];
    const from = l.agency_name ?? l.source;
    return { title: l.agency_name ? `Nouveau chez ${l.agency_name}` : 'Nouveau bien trouvé', body: `${describe(l)} (${from})`, url: l.url, tag: l.id, image: l.image_url, count: 1 };
  }
  const lines = listings.slice(0, 3).map(describe);
  if (listings.length > 3) lines.push(`… et ${listings.length - 3} autres`);
  return { title: `${listings.length} nouveaux biens trouvés`, body: lines.join('\n'), url: './', tag: 'nouveautes', count: listings.length };
}

export function configurePush({ publicKey, privateKey, subject }) {
  webpush.setVapidDetails(subject, publicKey, privateKey);
}

// Envoie à tous les téléphones de l'utilisateur. Renvoie les abonnements expirés à supprimer.
export async function sendToSubscriptions(subscriptions, payload) {
  const expired = [];
  let sent = 0;
  for (const s of subscriptions) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 6 * 3600 },
      );
      sent++;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) expired.push(s.endpoint);
      else console.warn(`Notification non envoyée (${e.statusCode ?? e.message})`);
    }
  }
  return { sent, expired };
}
