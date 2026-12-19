import { test } from 'node:test';
import assert from 'node:assert/strict';
import { provinceFromPostalCode, postalCodeFromCity } from '../src/regions.js';
import { normalizePropertyType } from '../src/types.js';
import { matches } from '../src/match.js';
import { parseRobots, isAllowed } from '../src/robots.js';
import { parsePrice } from '../src/util.js';
import { buildPayload } from '../src/notify.js';

test('province à partir du code postal', () => {
  assert.equal(provinceFromPostalCode('1000'), 'bruxelles');
  assert.equal(provinceFromPostalCode('1300'), 'brabant-wallon');
  assert.equal(provinceFromPostalCode('3000'), 'brabant-flamand');
  assert.equal(provinceFromPostalCode('3500'), 'limbourg');
  assert.equal(provinceFromPostalCode('4000'), 'liege');
  assert.equal(provinceFromPostalCode('5000'), 'namur');
  assert.equal(provinceFromPostalCode('6000'), 'hainaut');
  assert.equal(provinceFromPostalCode('6700'), 'luxembourg');
  assert.equal(provinceFromPostalCode('7000'), 'hainaut');
  assert.equal(provinceFromPostalCode('8000'), 'flandre-occidentale');
  assert.equal(provinceFromPostalCode('9000'), 'flandre-orientale');
  assert.equal(provinceFromPostalCode('abc'), null);
});

test('code postal à partir de la commune', () => {
  assert.equal(postalCodeFromCity('Namur'), '5000');
  assert.equal(postalCodeFromCity('LIÈGE'), '4000');
  assert.equal(postalCodeFromCity('Ville imaginaire'), null);
});

test('types de biens', () => {
  assert.equal(normalizePropertyType('HOUSE'), 'house');
  assert.equal(normalizePropertyType('VILLA'), 'house');
  assert.equal(normalizePropertyType('APARTMENT'), 'apartment');
  assert.equal(normalizePropertyType('PENTHOUSE', 'APARTMENT'), 'apartment');
  assert.equal(normalizePropertyType('APARTMENT_BLOCK'), 'investment');
  assert.equal(normalizePropertyType('immeuble-de-rapport'), 'investment');
  assert.equal(normalizePropertyType('terrain'), 'land');
  assert.equal(normalizePropertyType('garage'), 'garage');
  assert.equal(normalizePropertyType('OFFICE'), 'commercial');
  assert.equal(normalizePropertyType('woning'), 'house');
  assert.equal(normalizePropertyType('???'), 'other');
});

test('prix', () => {
  assert.equal(parsePrice('€ 295.000'), 295000);
  assert.equal(parsePrice('295 000 €'), 295000);
  assert.equal(parsePrice('1.250.000,00 €'), 1250000);
  assert.equal(parsePrice(349000), 349000);
  assert.equal(parsePrice('Prix sur demande'), null);
});

const listing = { source: 'immoweb', property_type: 'house', province: 'liege', postal_code: '4020', price: 250000 };

test('critères : région, type, prix, source', () => {
  assert.ok(matches(listing, { regions: ['liege'], property_types: ['house', 'apartment'] }));
  assert.ok(!matches(listing, { regions: ['namur'], property_types: ['house'] }));
  assert.ok(matches(listing, { regions: ['namur'], postal_codes: ['4020'] }));
  assert.ok(!matches(listing, { property_types: ['land'] }));
  assert.ok(!matches(listing, { price_max: 200000 }));
  assert.ok(matches(listing, { price_min: 200000, price_max: 300000 }));
  assert.ok(!matches(listing, { sources: ['zimmo'] }));
  assert.ok(matches(listing, {}), 'aucun critère = tout');
  assert.ok(matches({ ...listing, price: null }, { price_max: 100000 }), 'prix inconnu : on garde');
});

test('robots.txt', () => {
  const rules = parseRobots(`User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nDisallow: /*?q=\nAllow: /private/ok\n`);
  assert.ok(isAllowed(rules, 'https://x.be/fr/search'));
  assert.ok(!isAllowed(rules, 'https://x.be/private/a'));
  assert.ok(isAllowed(rules, 'https://x.be/private/ok/1'));
  assert.ok(!isAllowed(rules, 'https://x.be/search?q=1'));
  assert.ok(isAllowed([], 'https://x.be/anything'));
});

test('message de notification', () => {
  const l = { id: 'a:1', source: 'immoweb', property_type: 'house', city: 'Liège', price: 250000, url: 'https://e/1' };
  const one = buildPayload([l]);
  assert.equal(one.title, 'Nouveau bien trouvé');
  assert.match(one.body, /Maison à Liège · 250.000 €/);
  assert.equal(one.url, 'https://e/1');
  const many = buildPayload([l, l, l, l, l]);
  assert.equal(many.title, '5 nouveaux biens trouvés');
  assert.match(many.body, /et 2 autres/);
});

test('App : doublons fusionnés (même code postal, même prix), plus récents d’abord', async () => {
  const { mergeDuplicates } = await import('../../web/dedupe.js');
  const r = (id, source, pc, price, type, t, img = null) => ({ created_at: t, listing: { id, source, url: 'u' + id, postal_code: pc, price, property_type: type, image_url: img } });
  const out = mergeDuplicates([
    r(1, 'immoweb', '7700', 250000, 'house', '2026-12-18T18:00:00Z'),
    r(2, 'agence', '7700', 250000, 'other', '2026-12-18T17:00:00Z', 'img'),
    r(3, 'immoweb', '7700', 250000, 'apartment', '2026-12-18T19:00:00Z'),
    r(4, 'notaire', '7711', null, 'house', '2026-12-17T10:00:00Z'),
  ]);
  assert.deepEqual(out.map(o => o.listing.id), [3, 2, 4]);
  assert.equal(out[1].seen, '2026-12-18T17:00:00Z');
  assert.deepEqual(out[1].others.map(o => o.name), ['immoweb']);
});
