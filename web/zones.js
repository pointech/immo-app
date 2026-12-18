// Zones de recherche : une commune + un rayon en km, transformés en liste de codes postaux.

export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// rows : [[code postal, commune, latitude, longitude], ...]
export function findCommune(rows, text) {
  const q = normalize(text);
  if (!q) return null;
  // Code postal seul : on prend la commune la plus centrale de ce code (souvent la ville principale).
  if (/^\d{4}$/.test(q)) {
    const same = rows.filter(r => r[0] === q);
    if (!same.length) return null;
    const lat = same.reduce((t, r) => t + r[2], 0) / same.length;
    const lng = same.reduce((t, r) => t + r[3], 0) / same.length;
    return same.sort((a, b) => distanceKm(lat, lng, a[2], a[3]) - distanceKm(lat, lng, b[2], b[3]))[0];
  }
  // "8930 Lauwe" (choix dans la liste) ou "Lauwe"
  const m = q.match(/^(\d{4}) (.+)$/);
  if (m) return rows.find(r => r[0] === m[1] && normalize(r[1]) === m[2]) ?? null;
  return rows.find(r => normalize(r[1]) === q)
    ?? rows.find(r => normalize(r[1]).startsWith(q))
    ?? null;
}

export function distanceKm(lat1, lng1, lat2, lng2) {
  const rad = x => x * Math.PI / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

export function postalCodesAround(rows, zone) {
  const codes = new Set([zone.zip]);
  for (const [zip, , lat, lng] of rows) {
    if (distanceKm(zone.lat, zone.lng, lat, lng) <= zone.km) codes.add(zip);
  }
  return [...codes].sort();
}
