import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browseRows, toggleCompare, familyInCompare, renderBrowse, trayText, browseDetailMarkup, toggleVariantInCompare, firstSentence, BROWSE_PAGE_SIZE } from './browse-tab.js';

const fleet = [
  { id: 'ev5-air', familyId: 'kia-ev5', make: 'Kia', model: 'EV5', variant: 'Air', bodyType: 'SUV', listPrice: 56000, rangeKm: 400 },
  { id: 'ev5-gt', familyId: 'kia-ev5', make: 'Kia', model: 'EV5', variant: 'GT-Line Long Range', bodyType: 'SUV', listPrice: 72000, rangeKm: 500 },
  { id: 'dolphin', familyId: 'byd-dolphin', make: 'BYD', model: 'Dolphin', variant: 'Dynamic', bodyType: 'Hatch', listPrice: 34000, rangeKm: 340 },
  { id: 'shark', familyId: 'byd-shark', make: 'BYD', model: 'Shark 6', variant: 'Premium', bodyType: 'Ute', powertrain: 'phev', listPrice: 58000, rangeKm: 100, combinedRangeKm: 800 },
  { id: 'citroen', familyId: 'citroen-e-c3', make: 'Citroën', model: 'ë-C3', variant: 'Shine', bodyType: 'Hatch', listPrice: 38000, rangeKm: 300 }
];
const families = [{ id: 'kia-ev5', image: { file: 'kia-ev5.webp' } }];

test('one row per family, sorted by make then model', () => {
  const rows = browseRows(fleet, families);
  assert.deepEqual(rows.map(r => r.familyId), ['byd-dolphin', 'byd-shark', 'citroen-e-c3', 'kia-ev5']);
});

test('a family row carries its from price, cheapest trim, best range and trim count', () => {
  const ev5 = browseRows(fleet, families).find(r => r.familyId === 'kia-ev5');
  assert.equal(ev5.fromPrice, 56000);
  assert.equal(ev5.cheapestId, 'ev5-air');
  assert.equal(ev5.bestRangeKm, 500);
  assert.equal(ev5.trims, 2);
  assert.equal(ev5.image.file, 'kia-ev5.webp');
});

test('a plug-in hybrid row quotes its combined range', () => {
  const shark = browseRows(fleet, families).find(r => r.familyId === 'byd-shark');
  assert.equal(shark.bestRangeKm, 800);
});

test('search matches make, model and variant names, word by word', () => {
  assert.deepEqual(browseRows(fleet, families, { query: 'byd' }).map(r => r.familyId), ['byd-dolphin', 'byd-shark']);
  assert.deepEqual(browseRows(fleet, families, { query: 'long range' }).map(r => r.familyId), ['kia-ev5']);
  assert.deepEqual(browseRows(fleet, families, { query: 'kia gt' }).map(r => r.familyId), ['kia-ev5']);
  assert.deepEqual(browseRows(fleet, families, { query: 'kia dolphin' }), []);
});

test('search ignores accents', () => {
  assert.deepEqual(browseRows(fleet, families, { query: 'citroen e-c3' }).map(r => r.familyId), ['citroen-e-c3']);
});

test('body filter narrows by body type, and phev picks plug-in hybrids', () => {
  assert.deepEqual(browseRows(fleet, families, { body: 'Hatch' }).map(r => r.familyId), ['byd-dolphin', 'citroen-e-c3']);
  assert.deepEqual(browseRows(fleet, families, { body: 'phev' }).map(r => r.familyId), ['byd-shark']);
});

test('+ adds the cheapest trim, and a second tap removes whichever trim is in', () => {
  const ev5 = browseRows(fleet, families).find(r => r.familyId === 'kia-ev5');
  assert.deepEqual(toggleCompare([], ev5), ['ev5-air']);
  assert.deepEqual(toggleCompare(['dolphin', 'ev5-gt'], ev5), ['dolphin']);
  assert.equal(familyInCompare(ev5, ['ev5-gt']), 'ev5-gt');
});

test('+ does nothing once three cars are picked', () => {
  const ev5 = browseRows(fleet, families).find(r => r.familyId === 'kia-ev5');
  assert.deepEqual(toggleCompare(['a', 'b', 'c'], ev5), ['a', 'b', 'c']);
});

test('the tray says how many are picked', () => {
  assert.equal(trayText(0), '');
  assert.match(trayText(1), /Add another/);
  assert.equal(trayText(2), '2 cars picked');
});

function fakeRoot() {
  const els = {
    '#browse-list': { innerHTML: '' },
    '#browse-stats': { textContent: '' },
    '#compare-tray': { hidden: true },
    '#compare-tray-text': { textContent: '' }
  };
  return { els, querySelector: sel => els[sel] ?? null };
}

test('renderBrowse marks picked families and disables + when the comparison is full', () => {
  const root = fakeRoot();
  const rows = browseRows(fleet, families);
  renderBrowse(root, { rows, compare: ['ev5-gt', 'dolphin', 'shark'], total: rows.length });
  const html = root.els['#browse-list'].innerHTML;
  assert.match(html, /data-add-family="kia-ev5"\s+aria-pressed="true"/);
  assert.match(html, /data-add-family="citroen-e-c3"\s+aria-pressed="false"[^>]*disabled/);
  assert.equal(root.els['#compare-tray'].hidden, false);
  assert.equal(root.els['#compare-tray-text'].textContent, '3 cars picked');
  assert.equal(root.els['#browse-stats'].textContent, '4 models');
});

test('renderBrowse pages long lists and says how many match', () => {
  const many = Array.from({ length: BROWSE_PAGE_SIZE + 5 }, (_, i) => ({
    id: `v${i}`, familyId: `f${String(i).padStart(3, '0')}`, make: 'Make', model: `M${String(i).padStart(3, '0')}`,
    variant: 'Base', bodyType: 'SUV', listPrice: 40000, rangeKm: 400
  }));
  const root = fakeRoot();
  const rows = browseRows(many, []);
  renderBrowse(root, { rows: rows.slice(0, 44), total: 60 });
  const html = root.els['#browse-list'].innerHTML;
  assert.equal((html.match(/class="browse-card"/g) ?? []).length, BROWSE_PAGE_SIZE);
  assert.match(html, /Show 4 more/);
  assert.equal(root.els['#browse-stats'].textContent, '44 of 60 models');
  assert.equal(root.els['#compare-tray'].hidden, true);
});

test('renderBrowse says so when nothing matches', () => {
  const root = fakeRoot();
  renderBrowse(root, { rows: [], total: 4 });
  assert.match(root.els['#browse-list'].innerHTML, /No model matches/);
});

test('each model row opens in place, and its + sits outside the summary', () => {
  const root = fakeRoot();
  const rows = browseRows(fleet, families);
  renderBrowse(root, { rows, total: rows.length });
  const html = root.els['#browse-list'].innerHTML;
  assert.match(html, /<details class="browse-card" data-family="kia-ev5">/);
  assert.match(html, /<\/summary>\s*<div class="browse-detail" data-detail-for="kia-ev5"><\/div>/);
  assert.match(html, /<\/details>\s*<button type="button" class="browse-add" data-add-family="kia-ev5"/);
});

test('the detail lists every trim cheapest first, with lease per month when costed', () => {
  const ev5 = fleet.filter(v => v.familyId === 'kia-ev5').map(v => ({ ...v, bootLitresSeatsUp: 500 })).reverse();
  const html = browseDetailMarkup(ev5, { summary: 'Roomy SUV.', pros: ['Big boot'], cons: [] }, {
    costFor: v => ({ novated: { monthlyCost: v.listPrice / 70 } }),
    compare: ['ev5-gt']
  });
  assert.ok(html.indexOf('Air') < html.indexOf('GT-Line'));
  assert.match(html, /Roomy SUV\./);
  assert.match(html, /Lease \/mo/);
  assert.match(html, /\$800/);
  assert.match(html, /data-compare-variant="ev5-gt"\s+aria-pressed="true">Added/);
  assert.match(html, /What reviewers say/);
});

test('the detail leaves out the lease column with no costs', () => {
  const html = browseDetailMarkup(fleet.slice(0, 1), null);
  assert.doesNotMatch(html, /Lease \/mo/);
});

test('a trim Compare button adds or removes that exact trim', () => {
  assert.deepEqual(toggleVariantInCompare(['dolphin'], 'ev5-gt'), ['dolphin', 'ev5-gt']);
  assert.deepEqual(toggleVariantInCompare(['dolphin', 'ev5-gt'], 'ev5-gt'), ['dolphin']);
  assert.deepEqual(toggleVariantInCompare(['a', 'b', 'c'], 'ev5-gt'), ['a', 'b', 'c']);
});

test('the detail opens with the first sentence of the review and keeps the rest behind a disclosure', () => {
  assert.equal(firstSentence('From $50,040 before on-roads. Reviewers like it.'), 'From $50,040 before on-roads.');
  assert.equal(firstSentence('No full stop here'), 'No full stop here');
  const html = browseDetailMarkup(fleet.slice(0, 1).map(v => ({ ...v, bootLitresSeatsUp: 500 })), { summary: 'One. Two.' });
  assert.match(html, /browse-detail__summary">One\.<\/p>/);
  assert.match(html, /What reviewers say<\/summary>\s*<p>One\. Two\.<\/p>/);
});

test('the detail carries the same spec rows as Compare, for the chosen trim', () => {
  const trims = [
    { ...fleet[0], bootLitresSeatsUp: 513, bootLitresSeatsDown: 1300, seats: 5, towKg: 1500, warrantyYears: 7 },
    { ...fleet[1], bootLitresSeatsUp: 513, bootLitresSeatsDown: 1300, seats: 5, towKg: 1800, warrantyYears: 7 }
  ];
  const fakeSpecs = v => ({ groups: [
    { key: 'practicality', label: 'Practicality', rows: [
      { key: 'towKg', label: 'Braked towing', format: 'integer', unit: 'kg', values: [v.towKg], caveats: [] }
    ] }
  ] });
  let html = browseDetailMarkup(trims, null, { specsFor: fakeSpecs, selectedId: 'ev5-gt',
    costFor: () => ({ novated: { monthlyCost: 900 }, loan: { monthlyCost: 1500 }, upfront: { detail: { driveAway: 60000 } } }) });
  assert.match(html, /Full specs/);
  assert.match(html, /data-spec-variant="ev5-gt"\s+aria-pressed="true"/);
  assert.match(html, /Braked towing<\/dt>\s*<dd>1,800 kg/);
  assert.match(html, /Novated lease, per month<\/dt><dd>\$900/);
  // Defaults to the cheapest trim when none is chosen.
  html = browseDetailMarkup(trims, null, { specsFor: fakeSpecs });
  assert.match(html, /Braked towing<\/dt>\s*<dd>1,500 kg/);
});

test('a family sold in two bodies shows under each, priced from that body', () => {
  const taycan = [
    { id: 't-sedan', familyId: 'porsche-taycan', make: 'Porsche', model: 'Taycan', variant: 'RWD', bodyType: 'Sedan', listPrice: 181200, rangeKm: 500 },
    { id: 't-ct', familyId: 'porsche-taycan', make: 'Porsche', model: 'Taycan', variant: '4 Cross Turismo', bodyType: 'Wagon', listPrice: 204100, rangeKm: 506 }
  ];
  const [all] = browseRows(taycan, [], {});
  assert.equal(all.bodyType, 'Sedan / Wagon');
  assert.equal(all.fromPrice, 181200);
  assert.equal(all.trims, 2);
  const [wagon] = browseRows(taycan, [], { body: 'Wagon' });
  assert.equal(wagon.bodyType, 'Wagon');
  assert.equal(wagon.fromPrice, 204100);
  assert.equal(wagon.cheapestId, 't-ct');
  assert.equal(wagon.trims, 1);
  assert.deepEqual(wagon.variantIds, ['t-sedan', 't-ct']);
  assert.equal(browseRows(taycan, [], { body: 'SUV' }).length, 0);
});
