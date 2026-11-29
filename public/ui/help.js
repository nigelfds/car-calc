// The help screen behind the header's "How it works": what the site does,
// what it covers, the full disclaimer, and the way to the rates. A native
// <dialog>, so focus trapping, Escape and the backdrop come from the browser.

import { escapeHtml } from './escape.js';

export function helpCountsMarkup(stats) {
  return [
    [stats.brands, 'brands'],
    [stats.models, 'models'],
    [stats.variants, 'variants']
  ].map(([n, label]) => `<div><dt>${label}</dt><dd>${escapeHtml(String(n))}</dd></div>`).join('');
}

export function bindHelp(root, { stats, onOpenRates } = {}) {
  const dialog = root.querySelector('#help-dialog');
  if (!dialog) return;

  const counts = root.querySelector('#help-counts');
  if (counts && stats) counts.innerHTML = helpCountsMarkup(stats);
  const updated = root.querySelector('#help-updated');
  if (updated && stats?.updated) updated.textContent = `Data last updated ${stats.updated}.`;

  root.addEventListener('click', event => {
    if (event.target.closest?.('[data-open-help]')) {
      if (!dialog.open) dialog.showModal?.();
      return;
    }
    if (event.target.closest?.('[data-close-help]')) {
      dialog.close?.();
      return;
    }
    if (event.target.closest?.('[data-open-rates]')) {
      dialog.close?.();
      onOpenRates?.();
    }
  });

  // A click on the backdrop lands on the <dialog> element itself.
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
}
