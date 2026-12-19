// Même bien vu sur plusieurs sites (ex. Immoweb + l'agence) : même code postal, même prix, type compatible.
// On garde une seule carte, avec la date où on l'a vu pour la première fois.
export function mergeDuplicates(rows, sourceName = l => l.source) {
  const groups = [];
  const byKey = new Map();
  for (const r of rows) {
    const l = r.listing;
    const key = l.postal_code && l.price ? `${l.postal_code}|${l.price}` : null;
    const same = key && (byKey.get(key) ?? []).find(g => g.type === 'other' || l.property_type === 'other' || g.type === l.property_type);
    if (same) {
      same.items.push(r);
      if (same.type === 'other') same.type = l.property_type;
      continue;
    }
    const g = { type: l.property_type, items: [r] };
    groups.push(g);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), g]);
  }
  return groups.map(g => {
    const score = ({ listing: l }) => (l.image_url ? 2 : 0) + (l.city ? 1 : 0) + (l.source === 'agence' ? 0.5 : 0);
    const main = [...g.items].sort((a, b) => score(b) - score(a))[0];
    const seen = g.items.reduce((min, r) => (r.created_at < min ? r.created_at : min), g.items[0].created_at);
    const others = g.items.filter(r => r !== main).map(r => ({ name: sourceName(r.listing), url: r.listing.url }));
    return { listing: { ...main.listing, image_url: main.listing.image_url ?? g.items.find(r => r.listing.image_url)?.listing.image_url }, seen, others };
  }).sort((a, b) => (a.seen < b.seen ? 1 : a.seen > b.seen ? -1 : 0));   // les plus récents d'abord
}

