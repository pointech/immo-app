// Recherche des agences immobilières autour des zones, sur OpenStreetMap (carte publique et gratuite).

const OVERPASS = 'https://overpass-api.de/api/interpreter';

export function overpassQuery(zones) {
  const parts = zones.flatMap(z => {
    const r = Math.round(Math.max(z.km || 0, 3) * 1000);
    return [
      `nwr["office"="estate_agent"](around:${r},${z.lat},${z.lng});`,
      `nwr["shop"="estate_agent"](around:${r},${z.lat},${z.lng});`,
    ];
  });
  return `[out:json][timeout:90];(${parts.join('')});out center tags;`;
}

export function normalizeWebsite(url) {
  if (!url) return null;
  let u = String(url).trim().split(/[;\s]/)[0];
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const parsed = new URL(u);
    if (!parsed.hostname.includes('.')) return null;
    parsed.hash = '';
    return parsed.toString();
  } catch { return null; }
}

export function parseOverpass(json) {
  const out = new Map();
  for (const el of json?.elements ?? []) {
    const t = el.tags ?? {};
    const website = normalizeWebsite(t.website || t['contact:website'] || t.url);
    if (!t.name || !website) continue;          // sans site web, rien à surveiller
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
    const city = [t['addr:postcode'], t['addr:city']].filter(Boolean).join(' ');
    out.set(`osm:${el.type}/${el.id}`, {
      id: `osm:${el.type}/${el.id}`,
      name: t.name.trim(),
      website,
      lat, lng,
      address: [street, city].filter(Boolean).join(', ') || null,
      origin: 'osm',
    });
  }
  return [...out.values()];
}

export async function discoverAgencies(zones) {
  if (!zones.length) return [];
  const r = await fetch(OVERPASS, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'immo-alertes/1.0 (usage personnel)' },
    body: 'data=' + encodeURIComponent(overpassQuery(zones)),
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) throw new Error(`OpenStreetMap a répondu ${r.status}`);
  return parseOverpass(await r.json());
}
