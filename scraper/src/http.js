import { parseRobots, isAllowed, decidingRule } from './robots.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const robotsCache = new Map();

export class BlockedError extends Error {}

async function rawFetch(url, accept) {
  return fetch(url, {
    headers: { 'user-agent': UA, accept, 'accept-language': 'fr-BE,fr;q=0.9,nl;q=0.6' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
}

async function robotsRules(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let rules = [];
  try {
    const r = await rawFetch(origin + '/robots.txt', 'text/plain');
    if (r.ok) rules = parseRobots(await r.text());
  } catch { /* pas de robots.txt lisible : aucune règle */ }
  robotsCache.set(origin, rules);
  return rules;
}

// Télécharge une page en respectant robots.txt. Aucune tentative de contourner une protection anti-robot.
export async function politeFetch(url, { accept = 'text/html', json = false } = {}) {
  const origin = new URL(url).origin;
  const rules = await robotsRules(origin);
  if (!isAllowed(rules, url)) throw new BlockedError(`page interdite aux robots par ${origin}/robots.txt (règle « Disallow: ${decidingRule(rules, url)?.path} »)`);
  const r = await rawFetch(url, json ? 'application/json' : accept);
  if (r.status === 403 || r.status === 429 || r.status === 503) {
    throw new BlockedError(`le site refuse l'accès automatique (code ${r.status})`);
  }
  if (!r.ok) throw new Error(`erreur ${r.status}`);
  const body = await r.text();
  if (json) {
    try { return JSON.parse(body); } catch { throw new BlockedError('réponse inattendue (probablement une page anti-robot)'); }
  }
  return body;
}

export const pause = ms => new Promise(res => setTimeout(res, ms));
