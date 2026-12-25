import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOverpass, overpassQuery, normalizeWebsite } from '../src/agencies/discover.js';
import { findListingsPage, extractListingLinks } from '../src/agencies/monitor.js';
import { matches } from '../src/match.js';
import { buildPayload } from '../src/notify.js';

test('OpenStreetMap : agences avec site web seulement', () => {
  const out = parseOverpass({ elements: [
    { type: 'node', id: 1, lat: 50.74, lon: 3.21, tags: { office: 'estate_agent', name: 'Immo Mouscron', website: 'www.immo-mouscron.be', 'addr:street': 'Grand Place', 'addr:housenumber': '1', 'addr:postcode': '7700', 'addr:city': 'Mouscron' } },
    { type: 'way', id: 2, center: { lat: 50.8, lon: 3.27 }, tags: { shop: 'estate_agent', name: 'Vastgoed Kortrijk', 'contact:website': 'https://vastgoed-kortrijk.be/nl' } },
    { type: 'node', id: 3, lat: 1, lon: 1, tags: { office: 'estate_agent', name: 'Sans site' } },
  ] });
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { id: 'osm:node/1', name: 'Immo Mouscron', website: 'https://www.immo-mouscron.be/', lat: 50.74, lng: 3.21, address: 'Grand Place 1, 7700 Mouscron', origin: 'osm' });
  assert.equal(out[1].lat, 50.8);
  assert.match(overpassQuery([{ lat: 50.74, lng: 3.21, km: 10 }]), /around:10000,50.74,3.21/);
  assert.equal(normalizeWebsite('pas un site'), null);
});

const home = `<nav><a href="/fr/contact">Contact</a><a href="/fr/a-louer">À louer</a>
  <a href="/fr/a-vendre">Acheter</a><a href="https://facebook.com/x">FB</a></nav>`;

test('page « à vendre » trouvée depuis l’accueil', () => {
  assert.equal(findListingsPage(home, 'https://www.agence.be/'), 'https://www.agence.be/fr/a-vendre');
  assert.equal(findListingsPage('<a href="/fr/contact">x</a>', 'https://www.agence.be/'), null);
});

const page = `
  <nav><a href="/fr/a-vendre">À vendre</a><a href="/fr/contact">Contact</a><a href="/fr/a-vendre?page=2">2</a></nav>
  <div class="property-card"><a href="/fr/bien/maison-mouscron/123456"><h3>Maison 3 chambres</h3></a><p>7700 Mouscron</p><p>€ 265.000</p><img src="/img/1.jpg"></div>
  <div class="property-card"><a href="/fr/bien/appartement-courtrai/123457?utm_source=x">Appartement</a><p>Prix sur demande</p></div>
  <div class="property-card"><a href="/fr/bien/maison-lauwe/123458">Maison</a><p>Vendu</p></div>
  <footer><a href="/fr/vie-privee">Vie privée</a><a href="/docs/brochure-123.pdf">PDF</a></footer>`;

const agency = { id: 'osm:node/1', name: 'Immo Mouscron' };

test('annonces lues sur la page de l’agence', () => {
  const out = extractListingLinks(page, 'https://www.agence.be/fr/a-vendre', agency);
  assert.equal(out.length, 2);
  assert.equal(out[0].url, 'https://www.agence.be/fr/bien/maison-mouscron/123456');
  assert.equal(out[0].price, 265000);
  assert.equal(out[0].postal_code, '7700');
  assert.equal(out[0].province, 'hainaut');
  assert.equal(out[0].property_type, 'house');
  assert.equal(out[0].title, 'Immo Mouscron : Maison 3 chambres');
  assert.equal(out[0].image_url, 'https://www.agence.be/img/1.jpg');
  assert.equal(out[0].agency_id, 'osm:node/1');
  assert.match(out[0].id, /^agence:osm:node\/1:[0-9a-f]{16}$/);
  assert.equal(out[1].url, 'https://www.agence.be/fr/bien/appartement-courtrai/123457', 'paramètres de suivi retirés');
  assert.equal(out[1].property_type, 'apartment');
  // même lien = même identifiant d'une heure à l'autre
  assert.equal(extractListingLinks(page, 'https://www.agence.be/fr/a-vendre', agency)[0].id, out[0].id);
});

test('critères pour une annonce d’agence', () => {
  const l = { source: 'agence', agency_id: 'osm:node/1', property_type: 'other', price: null };
  assert.ok(matches(l, { agencies: ['osm:node/1'], property_types: ['house'], regions: ['liege'] }), 'type inconnu et région ignorée');
  assert.ok(!matches(l, { agencies: ['osm:node/2'] }));
  assert.ok(!matches({ ...l, property_type: 'land' }, { agencies: ['osm:node/1'], property_types: ['house'] }));
  assert.ok(!matches({ ...l, price: 500000 }, { agencies: ['osm:node/1'], price_max: 300000 }));
  const n = buildPayload([{ ...l, id: 'a', agency_name: 'Immo Mouscron', url: 'https://x' }]);
  assert.equal(n.title, 'Nouveau chez Immo Mouscron');
});

test('Agence : commune retrouvée dans le texte ou dans l’adresse de la fiche', async () => {
  const { extractListingLinks } = await import('../src/agencies/monitor.js');
  const html = `<ul>
    <li class="item"><a href="/a-vendre/maison-4-chambres-12345">Maison 4 chambres</a><p>7700 Mouscron</p></li>
    <li class="item"><a href="/fr/a-vendre/maison/menen/67890">Belle maison</a></li>
  </ul>`;
  const out = extractListingLinks(html, 'https://agence.test/a-vendre', { id: 'osm:1', name: 'Test' });
  assert.equal(out[0].city, 'Mouscron');
  assert.equal(out[0].postal_code, '7700');
  assert.equal(out[1].postal_code, '8930');
});

test('Agence : photo "paresseuse" et fiche détaillée (photo, prix)', async () => {
  const { extractListingLinks, parseDetail } = await import('../src/agencies/monitor.js');
  const html = `<ul>
    <li class="property"><a href="/fr/bien/maison-12345"><picture><source data-srcset="/img/a.webp 1x, /img/a2.webp 2x"><img src="data:image/gif;base64,R0"></picture>Maison</a></li>
    <li class="property"><a href="/fr/bien/appartement-67890"><div style="background-image: url('https://cdn.test/b.jpg')"></div>Appartement</a></li>
  </ul>`;
  const out = extractListingLinks(html, 'https://agence.test/fr/a-vendre', { id: 'osm:2', name: 'Test' });
  assert.equal(out[0].image_url, 'https://agence.test/img/a.webp');
  assert.equal(out[1].image_url, 'https://cdn.test/b.jpg');

  const d = parseDetail(`<html><head><meta property="og:image" content="https://cdn.test/c.jpg"><meta property="og:title" content="Maison 3 chambres à Mouscron">
    <script type="application/ld+json">{"@type":"Product","offers":{"price":"289000","priceCurrency":"EUR"}}</script></head><body><h1>Maison</h1></body></html>`);
  assert.equal(d.image, 'https://cdn.test/c.jpg');
  assert.equal(d.price, '289000');
  assert.equal(d.place.zip, '7700');
  assert.equal(parseDetail('<body><main>Prix : 245.000 €</main></body>').price, '245.000');
});

test('Agence : un bien hors de vos zones est ignoré, même chez une agence cochée', () => {
  const prefs = { agencies: ['osm:1'], regions: [], postal_codes: ['7700', '8930'], property_types: ['house', 'apartment'] };
  const l = (pc, type = 'house') => ({ source: 'agence', agency_id: 'osm:1', postal_code: pc, province: null, property_type: type, price: null });
  assert.equal(matches(l('1742'), prefs), false);
  assert.equal(matches(l('2321', 'apartment'), prefs), false);
  assert.equal(matches(l('7700'), prefs), true);
  assert.equal(matches(l(null), prefs), true);   // commune inconnue : on garde
});
