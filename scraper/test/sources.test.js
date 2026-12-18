import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as immoweb from '../src/sources/immoweb.js';
import * as immovlan from '../src/sources/immovlan.js';
import * as zimmo from '../src/sources/zimmo.js';
import * as deuxememain from '../src/sources/deuxememain.js';

test('Immoweb : lecture des résultats', () => {
  const out = immoweb.parse({ results: [{
    id: 21000001,
    property: { type: 'HOUSE', subtype: 'VILLA', title: 'Belle villa', location: { postalCode: '5000', locality: 'Namur' } },
    price: { mainValue: 450000 },
    media: { pictures: [{ mediumUrl: 'https://img/1.jpg' }] },
  }, { property: {} }] });
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], {
    id: 'immoweb:21000001', source: 'immoweb',
    url: 'https://www.immoweb.be/fr/annonce/villa/a-vendre/namur/5000/21000001',
    title: 'Belle villa', price: 450000, postal_code: '5000', city: 'Namur', province: 'namur',
    property_type: 'house', image_url: 'https://img/1.jpg',
  });
  assert.deepEqual(immoweb.parse({}), []);
  assert.doesNotMatch(immoweb.searchUrl('maison'), /countries|orderBy/);
});

test('Immovlan : lecture de la page de résultats', () => {
  const html = `<div>
    <article class="list-view-item"><h2 class="card-title"><a href="/fr/detail/appartement/a-vendre/4000/liege/rbu12345">Appartement 2 ch.</a></h2>
      <img data-src="https://img/a.jpg"><p class="list-item-price">239.000 €</p>
      <a href="/fr/detail/appartement/a-vendre/4000/liege/rbu12345">voir</a></article>
    <article class="list-view-item"><a href="https://immovlan.be/fr/detail/maison/a-vendre/1300/wavre/vbd999">Maison</a><p>Prix sur demande</p></article>
  </div>`;
  const out = immovlan.parse(html);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'immovlan:rbu12345');
  assert.equal(out[0].url, 'https://immovlan.be/fr/detail/appartement/a-vendre/4000/liege/rbu12345');
  assert.equal(out[0].price, 239000);
  assert.equal(out[0].property_type, 'apartment');
  assert.equal(out[0].province, 'liege');
  assert.equal(out[0].image_url, 'https://img/a.jpg');
  assert.equal(out[1].price, null);
  assert.equal(out[1].province, 'brabant-wallon');
  assert.match(immovlan.searchUrl(['house', 'commercial']), /propertytypes=maison,commerce,bureau,industrie/);
});

test('Zimmo : lecture de la page de résultats', () => {
  const html = `<li class="property-item"><a href="/fr/gent-9000/a-vendre/maison/L5X9K/">Maison</a><span>€ 365.000</span></li>`;
  const out = zimmo.parse(html);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'zimmo:L5X9K');
  assert.equal(out[0].postal_code, '9000');
  assert.equal(out[0].province, 'flandre-orientale');
  assert.equal(out[0].price, 365000);
  assert.equal(out[0].property_type, 'house');
});

test('2ememain : ventes seulement, code postal retrouvé par la commune', () => {
  const out = deuxememain.parse({ listings: [
    { itemId: 'm1', title: 'Maison 3 façades', vipUrl: '/v/immo/maisons-a-vendre/m1-maison', priceInfo: { priceCents: 29500000 }, location: { cityName: 'Namur' }, pictures: [{ mediumUrl: '//images.2dehands.com/1.jpg' }] },
    { itemId: 'm2', title: 'Appartement à louer', vipUrl: '/v/immo/appartements-a-louer/m2', priceInfo: { priceCents: 90000 }, location: { cityName: 'Liège' } },
  ] });
  assert.equal(out.length, 1);
  assert.equal(out[0].price, 295000);
  assert.equal(out[0].postal_code, '5000');
  assert.equal(out[0].province, 'namur');
  assert.equal(out[0].property_type, 'house');
  assert.equal(out[0].image_url, 'https://images.2dehands.com/1.jpg');
});

test('Semaine écoulée : dates, recherche par codes postaux et pages suivantes', async () => {
  const { parseDate, sinceDate } = await import('../src/util.js');
  assert.equal(parseDate('2026-12-15T10:00:00Z'), '2026-12-15T10:00:00.000Z');
  assert.equal(parseDate('Hier'), null);
  assert.equal(parseDate('2999-01-01'), null);

  assert.match(immoweb.searchUrl('maison', 2, ['7700', '8500']), /a-vendre\?page=2&postalCodes=BE-7700,BE-8500$/);
  const recent = new Date(Date.now() - 86400_000).toISOString();
  const old = new Date(Date.now() - 10 * 86400_000).toISOString();
  const [l] = immoweb.parse({ results: [{ id: 1, property: { type: 'HOUSE', location: { postalCode: '7700', locality: 'Mouscron' } }, publication: { creationDate: recent } }] });
  assert.equal(l.first_seen_at, new Date(recent).toISOString());
  const page = d => Array.from({ length: 30 }, () => ({ first_seen_at: d }));
  assert.equal(immoweb.needNextPage(page(recent)), true);
  assert.equal(immoweb.needNextPage(page(recent).slice(0, 5)), false);
  assert.ok(sinceDate() < new Date());

  assert.match(immovlan.searchUrl(['house'], 2), /&page=2$/);
  assert.doesNotMatch(immovlan.searchUrl(['house']), /sort/);
  const next = '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: { searchRequestAndResponse: { listings: [{ itemId: 'm9', title: 'Maison à vendre', vipUrl: '/v/immo/maisons-a-vendre/m9-maison', location: { cityName: 'Mouscron' } }] } } } }) + '</script>';
  assert.equal(deuxememain.parsePage(next)[0].id, '2ememain:m9');
});

test('Notaires : lecture des fiches immo.notaire.be', async () => {
  const notaire = await import('../src/sources/notaire.js');
  const html = `<div class="property-card"><a href="/fr/lappartement-1-chambre-au-3e-etage/a-vendre/32-oorlogsinvalidenlaan-8434-middelkerke/185193"><h3>L'appartement 1 chambre</h3></a><p>Vente online · 149.000 €</p></div>`;
  const [l] = notaire.parse(html, 'https://immo.notaire.be/fr/biens-a-vendre');
  assert.equal(l.id, 'notaire:185193');
  assert.equal(l.postal_code, '8434');
  assert.equal(l.city, 'Middelkerke');
  assert.equal(l.price, 149000);
  assert.equal(l.property_type, 'apartment');
  assert.match(l.title, /^\[Vente online\]/);
  assert.equal(notaire.searchUrl('hainaut', 2), 'https://immo.notaire.be/fr/biens-a-vendre-dans-la-province/hainaut?province=WHT&page=2');
});
