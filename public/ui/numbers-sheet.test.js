import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryParts, renderNumbersSummary } from './numbers-sheet.js';
import { toggleHelpTip } from './help-tips.js';
import { helpCountsMarkup } from './help.js';

const base = { grossSalary: 100000, termMonths: 60, annualKm: 15000, savings: 0, employerOffersNovated: true };

test('the summary line names salary, term and distance', () => {
  assert.deepEqual(summaryParts(base), [
    { value: '$100k', label: 'salary' },
    { value: '5', label: 'years' },
    { value: '15,000', label: 'km' }
  ]);
});

test('the summary adds savings and a missing novated scheme only when set', () => {
  const parts = summaryParts({ ...base, grossSalary: 92500, termMonths: 12, savings: 20000, employerOffersNovated: false });
  assert.deepEqual(parts.map(p => `${p.value} ${p.label}`), ['$92.5k salary', '1 year', '15,000 km', '$20k saved', 'No novated']);
});

test('the summary says when no salary is entered', () => {
  assert.equal(summaryParts({ ...base, grossSalary: '' })[0].label, 'salary yet');
});

test('renderNumbersSummary escapes and writes the parts', () => {
  const target = { innerHTML: '' };
  renderNumbersSummary({ querySelector: () => target }, base);
  assert.match(target.innerHTML, /<b>\$100k<\/b> salary/);
});

test('a help tip shows and hides its note and keeps aria-expanded in step', () => {
  const note = { hidden: true };
  const attrs = { 'aria-controls': 'tip-x', 'aria-expanded': 'false' };
  const button = { getAttribute: k => attrs[k], setAttribute: (k, v) => { attrs[k] = v; } };
  const root = { querySelector: sel => (sel === '#tip-x' ? note : null) };
  toggleHelpTip(root, button);
  assert.equal(note.hidden, false);
  assert.equal(attrs['aria-expanded'], 'true');
  toggleHelpTip(root, button);
  assert.equal(note.hidden, true);
  assert.equal(attrs['aria-expanded'], 'false');
});

test('the help screen lists brands, models and variants', () => {
  const html = helpCountsMarkup({ brands: 46, models: 151, variants: 349 });
  assert.match(html, /<dt>brands<\/dt><dd>46<\/dd>/);
  assert.match(html, /<dt>variants<\/dt><dd>349<\/dd>/);
});
