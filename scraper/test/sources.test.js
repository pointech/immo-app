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
  assert.match(immoweb.searchUrl('maison'), /search-results\/maison\/a-vendre\?countries=BE/);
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
