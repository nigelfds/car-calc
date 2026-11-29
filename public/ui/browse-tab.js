// The All cars tab: every model in the dataset, one row per family, with a
// search box and body-type filters, and a + on each row that adds the model
// to the comparison. Pure model (browseRows) and a renderer, like the other
// ui/ modules, so the filtering is testable without a DOM.

import { money } from './format.js';
import { escapeHtml } from './escape.js';
import { CAR_IMAGE_DIR } from './image-constants.js';
import { MAX_COMPARE_SLOTS } from './state.js';

// Enough to fill a phone screen several times over without building 151 rows
// of markup on every keystroke. "Show more" adds the next page.
export const BROWSE_PAGE_SIZE = 40;

const normalise = text => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

// One row per family: the cheapest variant stands for it (its price is the
// "from" price, and it is the one + adds to the comparison), with the best
// range and the trim count alongside.
//
// `body` is a body type ('SUV', 'Sedan', 'Hatch', 'Ute'), 'phev' for plug-in
// hybrids, or '' for everything. The query matches make, model or any
// variant name, so "long range" finds every family with a Long Range trim.
export function browseRows(vehicles, families, { query = '', body = '' } = {}) {
  const words = normalise(query).split(/\s+/).filter(Boolean);
  const byFamily = new Map();
  for (const vehicle of vehicles) {
    if (!byFamily.has(vehicle.familyId)) byFamily.set(vehicle.familyId, []);
    byFamily.get(vehicle.familyId).push(vehicle);
  }

  const rows = [];
  for (const [familyId, variants] of byFamily) {
    const first = variants[0];
    const powertrain = first.powertrain ?? 'bev';
    if (body === 'phev' && powertrain !== 'phev') continue;
    if (body && body !== 'phev' && first.bodyType !== body) continue;

    if (words.length) {
      const haystack = normalise([
        first.make, first.model, ...variants.map(v => v.variant)
      ].join(' '));
      if (!words.every(word => haystack.includes(word))) continue;
    }

    const cheapest = variants.reduce((a, b) => (b.listPrice < a.listPrice ? b : a));
    const family = families.find(f => f.id === familyId) ?? null;
    rows.push({
      familyId,
      make: first.make,
      model: first.model,
      bodyType: first.bodyType,
      powertrain,
      fromPrice: cheapest.listPrice,
      cheapestId: cheapest.id,
      variantIds: variants.map(v => v.id),
      trims: variants.length,
      bestRangeKm: Math.max(...variants.map(v => (powertrain === 'phev' ? v.combinedRangeKm ?? v.rangeKm : v.rangeKm) ?? 0)),
      image: family?.image ?? null
    });
  }

  return rows.sort((a, b) =>
    a.make.localeCompare(b.make, 'en-AU') || a.model.localeCompare(b.model, 'en-AU'));
}

// Which family a comparison slot already holds, so the row shows a tick and a
// second tap takes it out again — whichever trim was picked on Compare.
export function familyInCompare(row, compare) {
  return (compare ?? []).find(id => row.variantIds.includes(id)) ?? null;
}

// The + on a row: adds the family's cheapest trim, or takes the family out if
// any of its trims is already in. Returns the next compare list; a full list
// is returned unchanged.
export function toggleCompare(compare, row) {
  const current = (compare ?? []).filter(Boolean);
  const existing = familyInCompare(row, current);
  if (existing) return current.filter(id => id !== existing);
  if (current.length >= MAX_COMPARE_SLOTS) return current;
  return [...current, row.cheapestId];
}

// What opens under a model in All cars: the review summary, then every trim
// with its price, range and boot, and what it costs a month on the reader's
// numbers when they have any (`costFor` returns cardModel costs or null).
// Each trim has its own Compare button, so a reader can pick the trim they
// want rather than the cheapest one the row's + adds.
// The opening sentence of a review summary: enough to say what the car is
// without a paragraph of prose pushing the trims off a phone screen. Splits on
// a full stop followed by a space and a capital, so "$50,040" and "MY27" are
// safe; falls back to the whole text.
export function firstSentence(text) {
  const match = String(text ?? '').match(/^.+?[.!?](?=\s+[A-Z])/s);
  return match ? match[0] : String(text ?? '');
}

export function browseDetailMarkup(variants, family, { costFor = () => null, compare = [] } = {}) {
  const picked = (compare ?? []).filter(Boolean);
  const full = picked.length >= MAX_COMPARE_SLOTS;
  const sorted = [...variants].sort((a, b) => a.listPrice - b.listPrice);
  const costs = sorted.map(v => costFor(v));
  const showCosts = costs.some(Boolean);

  const rows = sorted.map((v, i) => {
    const inCompare = picked.includes(v.id);
    const range = (v.powertrain ?? 'bev') === 'phev'
      ? `${v.rangeKm} / ${v.combinedRangeKm ?? '?'} km`
      : `${v.rangeKm} km`;
    const cost = costs[i];
    return `<tr>
        <th scope="row">${escapeHtml(v.variant ?? '')}</th>
        <td>${money(v.listPrice)}</td>
        ${showCosts ? `<td class="browse-detail__lease">${cost ? money(cost.novated.monthlyCost) : '—'}</td>` : ''}
        <td>${range}</td>
        <td>${v.bootLitresSeatsUp} L</td>
        <td class="browse-detail__act"><button type="button" class="browse-trim-add" data-compare-variant="${escapeHtml(v.id)}"
          aria-pressed="${inCompare}"${!inCompare && full ? ' disabled' : ''}>${inCompare ? 'Added' : 'Compare'}</button></td>
      </tr>`;
  }).join('');

  const isPhev = sorted.some(v => (v.powertrain ?? 'bev') === 'phev');
  return `
    ${family?.summary ? `<p class="browse-detail__summary">${escapeHtml(firstSentence(family.summary))}</p>` : ''}
    <div class="browse-detail__scroll">
      <table class="browse-detail__table">
        <thead><tr>
          <th scope="col">Trim</th><th scope="col">Price</th>
          ${showCosts ? '<th scope="col" class="browse-detail__lease">Lease /mo</th>' : ''}
          <th scope="col">${isPhev ? 'Range, electric / total' : 'Range'}</th><th scope="col">Boot</th>
          <th scope="col"><span class="visually-hidden">Compare</span></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${showCosts ? '<p class="browse-detail__note">Lease per month uses your numbers from Find a car.</p>' : ''}
    ${family?.summary || family?.pros?.length || family?.cons?.length ? `<details class="browse-detail__review">
      <summary>What reviewers say</summary>
      ${family.summary ? `<p>${escapeHtml(family.summary)}</p>` : ''}
      ${family.pros?.length ? `<ul class="pros">${family.pros.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>` : ''}
      ${family.cons?.length ? `<ul class="cons">${family.cons.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul>` : ''}
    </details>` : ''}`;
}

// The trim-level Compare button: adds that exact trim, or takes it out.
export function toggleVariantInCompare(compare, variantId) {
  const current = (compare ?? []).filter(Boolean);
  if (current.includes(variantId)) return current.filter(id => id !== variantId);
  if (current.length >= MAX_COMPARE_SLOTS) return current;
  return [...current, variantId];
}

export function trayText(count) {
  if (count === 0) return '';
  if (count === 1) return '1 car picked. Add another to compare.';
  return `${count} cars picked`;
}

export function renderBrowse(root, { rows, compare = [], limit = BROWSE_PAGE_SIZE, total }) {
  const list = root.querySelector('#browse-list');
  if (!list) return;

  const stats = root.querySelector('#browse-stats');
  if (stats) {
    stats.textContent = rows.length === total
      ? `${total} models`
      : `${rows.length} of ${total} models`;
  }

  const picked = (compare ?? []).filter(Boolean);
  const full = picked.length >= MAX_COMPARE_SLOTS;

  if (rows.length === 0) {
    list.innerHTML = '<p class="skeleton-note">No model matches that. Try a shorter search or another body type.</p>';
  } else {
    list.innerHTML = rows.slice(0, limit).map(row => {
      const inCompare = Boolean(familyInCompare(row, picked));
      const name = `${row.make} ${row.model}`;
      const label = inCompare ? `Remove ${name} from compare` : `Add ${name} to compare`;
      const meta = [
        row.powertrain === 'phev' ? `${row.bodyType} · plug-in hybrid` : row.bodyType,
        `up to ${row.bestRangeKm.toLocaleString('en-AU')} km`,
        `${row.trims} ${row.trims === 1 ? 'trim' : 'trims'}`
      ].join(' · ');
      // The row is the <summary> of a <details>: tapping it opens the trims
      // in place (filled by the caller, see browseDetailMarkup). The + sits
      // outside the <summary> so adding to Compare never also toggles it.
      return `
      <div class="browse-item">
        <details class="browse-card" data-family="${escapeHtml(row.familyId)}">
          <summary class="browse-row">
            ${row.image
              ? `<img class="browse-row__img" src="${CAR_IMAGE_DIR}/${escapeHtml(row.image.file)}" alt="" loading="lazy" width="96" height="64">`
              : '<span class="browse-row__img browse-row__img--none" aria-hidden="true"></span>'}
            <span class="browse-row__main">
              <h3 class="browse-row__name">${escapeHtml(name)}</h3>
              <span class="browse-row__meta">${escapeHtml(meta)}</span>
            </span>
            <span class="browse-row__price"><span>from</span>${money(row.fromPrice)}</span>
          </summary>
          <div class="browse-detail" data-detail-for="${escapeHtml(row.familyId)}"></div>
        </details>
        <button type="button" class="browse-add" data-add-family="${escapeHtml(row.familyId)}"
          aria-pressed="${inCompare}" aria-label="${escapeHtml(label)}"${!inCompare && full ? ' disabled' : ''}></button>
      </div>`;
    }).join('') + (rows.length > limit
      ? `<button type="button" class="browse-more" data-browse-more>Show ${Math.min(BROWSE_PAGE_SIZE, rows.length - limit)} more</button>`
      : '');
  }

  const tray = root.querySelector('#compare-tray');
  if (tray) {
    tray.hidden = picked.length === 0;
    const text = root.querySelector('#compare-tray-text');
    if (text) text.textContent = trayText(picked.length);
  }
}
