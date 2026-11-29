// "Your numbers" on a phone: the form folds into a one-line summary above the
// results, and tapping it opens the form as a full-screen sheet. From 900px
// the same <section> is a sticky rail beside the results and none of this
// opening and closing applies (see .numbers-sheet in styles.css).

import { escapeHtml } from './escape.js';

const WIDE_QUERY = '(min-width: 900px)';

const compactMoney = n => {
  if (n >= 1000 && n % 1000 === 0) return `$${n / 1000}k`;
  if (n >= 1000) return `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `$${n}`;
};

// The few numbers that shape every result, as short phrases. Salary first,
// because it is the one a reader most needs to check is theirs.
export function summaryParts(state) {
  const parts = [];
  if (typeof state.grossSalary === 'number' && state.grossSalary > 0) {
    parts.push({ value: compactMoney(state.grossSalary), label: 'salary' });
  } else {
    parts.push({ value: 'No', label: 'salary yet' });
  }
  const years = state.termMonths / 12;
  parts.push({ value: String(years), label: years === 1 ? 'year' : 'years' });
  if (typeof state.annualKm === 'number') {
    parts.push({ value: state.annualKm.toLocaleString('en-AU'), label: 'km' });
  }
  if (state.savings > 0) parts.push({ value: compactMoney(state.savings), label: 'saved' });
  if (state.employerOffersNovated === false) parts.push({ value: 'No', label: 'novated' });
  return parts;
}

export function renderNumbersSummary(root, state) {
  const target = root.querySelector('#numbers-summary-text');
  if (!target) return;
  target.innerHTML = summaryParts(state)
    .map(p => `<span><b>${escapeHtml(p.value)}</b> ${escapeHtml(p.label)}</span>`)
    .join('');
}

function isWide() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(WIDE_QUERY).matches;
}

export function bindNumbersSheet(root, { onClose } = {}) {
  const sheet = root.querySelector('#about');
  const opener = root.querySelector('#numbers-open');
  if (!sheet) return { open() {}, close() {} };
  let returnFocus = null;

  function open(focusId) {
    const target = focusId ? root.querySelector(`#${focusId}`) : null;
    if (target && 'open' in target) target.open = true;

    if (isWide()) {
      // The rail is always on screen; just bring the section into view.
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      target?.querySelector?.('summary')?.focus?.();
      return;
    }
    returnFocus = root.activeElement;
    sheet.classList.add('is-open');
    root.body?.classList.add('sheet-open');
    opener?.setAttribute('aria-expanded', 'true');
    if (target) {
      target.scrollIntoView?.({ block: 'start' });
      target.querySelector?.('summary')?.focus?.();
    } else {
      sheet.querySelector('input:not([type="hidden"]), button')?.focus?.();
    }
  }

  function close() {
    if (!sheet.classList.contains('is-open')) return;
    sheet.classList.toggle('is-open', false);
    root.body?.classList.toggle('sheet-open', false);
    opener?.setAttribute('aria-expanded', 'false');
    (returnFocus && root.contains?.(returnFocus) ? returnFocus : opener)?.focus?.();
    returnFocus = null;
    onClose?.();
  }

  root.addEventListener('click', event => {
    const openButton = event.target.closest?.('[data-open-numbers], #numbers-open');
    if (openButton) {
      open(openButton.dataset.focus);
      return;
    }
    if (event.target.closest?.('[data-close-numbers]')) close();
  });

  sheet.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
  });

  // A tablet rotating past 900px with the sheet open: the rail takes over.
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    window.matchMedia(WIDE_QUERY).addEventListener?.('change', e => { if (e.matches) close(); });
  }

  return { open, close };
}
