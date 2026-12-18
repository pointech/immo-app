import { readFileSync } from 'node:fs';

// Provinces belges (+ Bruxelles) et leurs tranches de codes postaux.
export const PROVINCES = {
  'bruxelles': 'Bruxelles-Capitale',
  'brabant-wallon': 'Brabant wallon',
  'brabant-flamand': 'Brabant flamand',
  'anvers': 'Anvers',
  'limbourg': 'Limbourg',
  'liege': 'Liège',
  'namur': 'Namur',
  'hainaut': 'Hainaut',
  'luxembourg': 'Luxembourg',
  'flandre-occidentale': 'Flandre occidentale',
  'flandre-orientale': 'Flandre orientale',
};

export function provinceFromPostalCode(postalCode) {
  const n = parseInt(String(postalCode ?? '').trim(), 10);
  if (!Number.isFinite(n) || n < 1000 || n > 9999) return null;
  if (n < 1300) return 'bruxelles';
  if (n < 1500) return 'brabant-wallon';
  if (n < 2000) return 'brabant-flamand';
  if (n < 3000) return 'anvers';
  if (n < 3500) return 'brabant-flamand';
  if (n < 4000) return 'limbourg';
  if (n < 5000) return 'liege';
  if (n < 6000) return 'namur';
  if (n < 6600) return 'hainaut';
  if (n < 7000) return 'luxembourg';
  if (n < 8000) return 'hainaut';
  if (n < 9000) return 'flandre-occidentale';
  return 'flandre-orientale';
}

export function normalizeName(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

let cityIndex;
function loadCityIndex() {
  if (cityIndex) return cityIndex;
  const rows = JSON.parse(readFileSync(new URL('./data/postcodes.json', import.meta.url), 'utf8'));
  cityIndex = new Map();
  for (const [zip, city] of rows) {
    const key = normalizeName(city);
    if (!cityIndex.has(key)) cityIndex.set(key, zip);
  }
  return cityIndex;
}

// Retrouve le code postal d'une commune à partir de son nom (utile quand le site ne le donne pas).
export function postalCodeFromCity(city) {
  if (!city) return null;
  const idx = loadCityIndex();
  const key = normalizeName(city);
  if (idx.has(key)) return idx.get(key);
  // "Liège (Angleur)" ou "Gent - Sint-Amandsberg" : on essaie la première partie
  const first = normalizeName(String(city).split(/[(,\/-]/)[0]);
  return idx.get(first) ?? null;
}

// Cherche un nom de commune belge dans des textes (adresse de la page, titre, texte de la fiche).
// Renvoie { zip, city } ou null. Les noms les plus longs passent d'abord ("Mouscron" avant "Mons").
let nameList;
export function findCommuneIn(...texts) {
  if (!nameList) {
    const rows = JSON.parse(readFileSync(new URL('./data/postcodes.json', import.meta.url), 'utf8'));
    const seen = new Map();
    for (const [zip, city] of rows) {
      const key = normalizeName(city);
      if (key.length >= 4 && !seen.has(key)) seen.set(key, { zip, city });
    }
    nameList = [...seen].sort((a, b) => b[0].length - a[0].length);
  }
  for (const t of texts) {
    const hay = ` ${normalizeName(t)} `;
    if (hay.length < 6) continue;
    for (const [key, v] of nameList) if (hay.includes(` ${key} `)) return v;
  }
  return null;
}
