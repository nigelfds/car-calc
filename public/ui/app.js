// public/ui/app.js — boots the whole app: fetches the dataset once, wires
// state to the DOM, and keeps the verdict, chart, shortlist and URL in
// sync. Ranking and filtering are local and deterministic (calc/rank.js,
// ui/cars.js) so they can run on every keystroke or drag with no network
// call. After the one /dataset.json fetch at boot this file makes no network
// calls at all: the free-text parse and the verdict explanation that used
// them are currently unwired (see the note where maybeExplain used to be).

import { defaultState, toQueryString, fromQueryString, normaliseCompare, MAX_COMPARE_SLOTS } from './state.js';
import { renderInputs, bindPresets, syncPresets, renderEchoes } from './sections.js';
import { verdictAt, renderVerdict, renderRatesPanel, debounce } from './slider.js';
import { renderChart } from './crossover-chart.js';
import {
  filterVehicles, cardModel, renderCards, datasetStats, datasetStatsLine, diagnoseEmptyFilters
} from './cars.js';
import { rankVehicles, bracketAroundPrice } from '../../calc/rank.js';
import { fbtCliff } from '../../calc/compare.js';
import {
  optionEntryPoint, representativeProfile, purchasingPowerSeries, cheapestPrice
} from '../../calc/capacity.js';
import { money } from './format.js';
import { applyTab, bindTabs } from './tabs.js';
import { bindAutocomplete } from './autocomplete.js';
import { renderSlots, renderComparison, renderBench, renderCompareCosts } from './compare-tab.js';
import { renderNumbersSummary, bindNumbersSheet } from './numbers-sheet.js';
import { bindHelpTips } from './help-tips.js';
import { bindHelp } from './help.js';
import {
  browseRows, renderBrowse, toggleCompare, browseDetailMarkup, toggleVariantInCompare, BROWSE_PAGE_SIZE
} from './browse-tab.js';
import { comparisonRows } from '../../calc/spec-compare.js';

// purchasingPowerSeries measures ~2.4ms for these 25 points — it bisects 40
// probe prices per option rather than costing all 114 real cars at every
// budget, which is why it beats the ~17ms cost series it replaced. Still
// routed through the debounce below: 25 points is a deliberate ceiling, and a
// raw 'input' event stream should never drive a recompute directly.
const BUDGET_RANGE = { min: 300, max: 2700, step: 100 };
const RECOMPUTE_DEBOUNCE_MS = 80;

// I4: renderChart's viewport pick (>=900px desktop line chart, <900px
// mobile winner band) has to re-run on a real window resize or a phone
// rotation — render() only runs on a state change, so without this the
// chart would be stuck in whichever representation happened to be current
// at the last recompute. resize/orientationchange can fire in bursts
// (dragging a window edge), so this goes through the same debounce
// primitive as the slider, just with its own, slightly longer window —
// there's no drag-smoothness reason to keep this one at 80ms.
const RESIZE_DEBOUNCE_MS = 150;

// Below this the comparison drops to two columns and benches the third car.
// Matches the breakpoint in styles.css; a phone cannot show three columns of
// "$61,170" and a row label without one of them being a lie about its width.
const COMPARE_TWO_UP_MAX_PX = 700;

// Sentence form — "A novated lease reaches up to $61,802 of car". From
// ui/labels.js, alongside the other two shapes the page needs.

// The fields inside the collapsible preference block. Listed rather than derived
// so that adding a filter to the block without adding it here is a visible
// omission rather than a silent one — the cost of missing it is a shared link
// whose shortlist is being narrowed by a control the reader cannot see.
const TUNING_FIELDS = ['savings', 'deposit', 'annualKm', 'leaseStartDate'];

const PREFERENCE_FIELDS = [
  'bodyTypes', 'minBootLitres', 'minRangeKm', 'seats',
  'includePhev', 'minElectricRangeKm', 'phevBatterySharePct'
];

// Arrays compare by contents; everything else by value. bodyTypes is the only
// array among the preference fields, and `[] !== []` would open the disclosure on
// every load without this.
const same = (a, b) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((value, i) => value === b[i])
    : a === b;

// C3: a missing/blank (sections.js deliberately writes '' rather than 0 —
// see NUMERIC_FIELDS.has(field) && raw !== '' there) or non-positive salary
// must never reach the calc engine. netIncome (calc/tax.js) floors taxable
// income at zero, so a salary of '' or 0 makes the fall in take-home pay
// from packaging a car read as zero — every car looks free and the total
// can go negative (a lease "costing" -$11,463). That's a domain rule
// (calc/tax.js) this branch is deliberately not touching — the fix is to
// never call the engine with a salary that can't produce a real answer.
function hasValidSalary(state) {
  return typeof state.grossSalary === 'number' &&
    Number.isFinite(state.grossSalary) &&
    state.grossSalary > 0;
}

function buildInputs(state) {
  return {
    grossSalary: state.grossSalary,
    savings: state.savings,
    termMonths: state.termMonths,
    annualKm: state.annualKm,
    leaseStartDate: state.leaseStartDate,
    leaseRatePct: state.leaseRatePct,
    loanRatePct: state.loanRatePct,
    adminFeeAnnual: state.adminFeeAnnual,
    opportunityRatePct: state.opportunityRatePct,
    residualPctOverride: state.residualPctOverride,
    deposit: state.deposit,
    // I5: these flow from data/rates.json via defaultState (or the rates
    // panel's edits) rather than being hardcoded in calc/compare.js.
    electricityCentsPerKwh: state.electricityCentsPerKwh,
    otherRunningCostsAnnual: state.otherRunningCostsAnnual,
    petrolCentsPerLitre: state.petrolCentsPerLitre,
    // Ignored for every BEV; the dominant term for a PHEV.
    phevBatterySharePct: state.phevBatterySharePct
  };
}

// Reflects state into every [data-field] element without touching
// listeners. renderInputs (ui/sections.js) binds its listeners once, at
// boot; two elements share data-field="monthlyBudget" (the Section 1
// number input and the Section 2 budget slider), so whenever a value
// changes from anywhere else — a parse, a rates-panel reset, the *other*
// element — this is what keeps both showing the same number. Skips
// whichever element currently has focus so it doesn't fight the user
// mid-type or mid-drag.
function syncFieldInputs(root, state) {
  for (const input of root.querySelectorAll('[data-field]')) {
    const field = input.dataset.field;
    if (!(field in state)) continue;
    const value = state[field];
    if (value === null || value === undefined) continue;
    if (root.activeElement === input) continue;
    if (input.type === 'checkbox' && !Array.isArray(value)) {
      if (input.checked !== Boolean(value)) input.checked = Boolean(value);
      continue;
    }
    if (String(input.value) !== String(value)) input.value = value;
  }
}

export function start(root = document) {
  return fetch('/dataset.json')
    .then(res => res.json())
    .then(dataset => boot(root, dataset))
    .catch(err => console.error('Could not load /dataset.json', err));
}

function boot(root, dataset) {
  const { vehicles, families, rates, tables } = dataset;
  // Step 2's ceiling is an EV ceiling and stays one whatever the PHEV toggle
  // says: the whole point of the median profile is that it is stable while
  // the user drags the slider, and it is the FBT-exempt case the headline
  // number describes. A PHEV's real cost is worked out per car in step 3.
  const bevOnly = vehicles.filter(v => (v.powertrain ?? 'bev') === 'bev');
  const profile = representativeProfile(bevOnly);
  const defaults = defaultState(rates);
  let state = fromQueryString(location.search, defaults);
  // I4: the last series painted, so a resize/orientation change can ask the
  // chart to re-pick its representation (mobile band vs desktop lines)
  // without waiting for the next state-driven recompute — see the resize
  // listener bound near the bottom of boot().
  let lastSeries = null;
  // I4 companion: the cliff belongs to the same snapshot as lastSeries, so a
  // resize repaint redraws the marker instead of dropping it.
  let lastCliff = null;
  let lastEntry = null;

  const budgetOutput = root.querySelector('#budgetSliderValue');

  const BAND_LABEL = {
    at: 'At your budget',
    below: 'Just under your budget',
    above: 'If you stretched'
  };

  function renderShortlist(verdict) {
    const matches = filterVehicles(vehicles, state);

    // The ceiling: the dearest car the recommended way of paying reaches.
    // Section 3 is framed entirely around it, so section 2's recommendation
    // and section 3's cars tell one story rather than two. It is now a single
    // number from the capacity model rather than a car's price.
    const anchorPrice = verdict?.maxSpend > 0 ? verdict.maxSpend : null;

    // Ranked over every preference-match, not just the affordable ones — the
    // "if you stretched" card is deliberately above the ceiling, and could
    // not be found in an affordability-filtered pool.
    //
    // Every variant goes in, not one per family: collapsing first threw away
    // the trims the price bands are made of. A family whose cheap trim scores
    // best would be represented only by that trim, so its expensive trim could
    // never be the stretch card, and bands went unfilled. bracketAroundPrice
    // does its own de-duplication, per band, where it can see the prices.
    const ranked = rankVehicles(matches, state, matches.length);

    const bands = anchorPrice !== null ? bracketAroundPrice(ranked, anchorPrice) : [];
    // Real figures here, unlike step 2's typical-EV profile: each card is
    // costed from its own consumption, insurance and depreciation curve.
    const context = { inputs: buildInputs(state), tables, monthlyBudget: state.monthlyBudget };

    const cards = bands.map(({ band, entry }) => ({
      ...cardModel(entry.vehicle, families, context),
      band,
      bandLabel: BAND_LABEL[band],
      winningOption: verdict.winner,
      reason: entry.reasons[0],
      otherTrimsText: entry.otherTrims
        ? `${entry.otherTrims.count} other ${entry.otherTrims.count === 1 ? 'trim' : 'trims'} from ${money(entry.otherTrims.fromPrice)}`
        : null
    }));

    // An empty list has distinct causes and distinct fixes, and "try relaxing
    // one" left the reader to bisect five filters by hand. diagnoseEmptyFilters
    // (ui/cars.js) drops each active filter in turn and reports the one that
    // alone brings the list back, with the value that would work — computed
    // from the data rather than guessed, so it stays right as the dataset
    // changes.
    //
    // The plug-in hybrid toggle is one of the filters it considers, and it keeps
    // its own wording: every ute in the dataset is a PHEV, so ticking Ute alone
    // matches nothing, and "ease the exclusion of plug-in hybrids" is a worse
    // sentence than naming the checkbox the reader has to tick.
    const diagnosis = matches.length === 0
      ? diagnoseEmptyFilters(vehicles, state)
      : null;

    function noMatchMessage() {
      if (!diagnosis) {
        return 'No car in the dataset matches these preferences, and no single change brings ' +
          'the list back — try easing two of them.';
      }
      if (diagnosis.field === 'includePhev') {
        return 'Every car matching these preferences is a plug-in hybrid. Tick "Include plug-in hybrids" in step 1 to see them.';
      }
      const cars = `${diagnosis.count} ${diagnosis.count === 1 ? 'car' : 'cars'}`;
      return diagnosis.suggestion
        ? `Nothing matches all of these. Easing the ${diagnosis.label} to ${diagnosis.suggestion} gives you ${cars}.`
        : `Nothing matches all of these. Easing the ${diagnosis.label} gives you ${cars}.`;
    }

    const emptyMessage = matches.length === 0
      ? noMatchMessage()
      : `Nothing in the dataset is reachable on ${money(state.monthlyBudget)}/mo. Raise the budget, or add savings to make buying outright an option.`;
    renderCards(root, cards, emptyMessage);

    const count = root.querySelector('#cars-count');
    if (count) {
      count.textContent = cards.length
        ? `${cards.length} ${cards.length === 1 ? 'pick' : 'picks'} from ${vehicles.length} variants`
        : '';
    }
  }

  // Which car is off-screen on a phone. View state only — never in the URL,
  // because it is an artefact of the viewport rather than of the comparison.
  let benchIndex = 2;

  function compareSlots() {
    const slots = normaliseCompare(state.compare);
    while (slots.length < MAX_COMPARE_SLOTS) slots.push('');
    return slots;
  }

  function pickedVehicles() {
    const slots = compareSlots();
    // An id from a shared link that names no car in the dataset leaves its
    // slot empty rather than throwing — the dataset changes, links outlive it.
    return slots.map(id => vehicles.find(v => v.id === id) ?? null).filter(Boolean);
  }

  // Renders the comparison table and bench for whichever cars are picked and
  // whatever the viewport currently is. Split out from renderCompareTab below
  // because this is the only part of the tab that depends on the viewport —
  // a resize or rotation never changes which cars are picked, so it has no
  // business rebuilding the slot inputs (see the resize listener, and
  // renderCompareTab's own comment, for why that used to matter).
  function renderCompareBody() {
    const picked = pickedVehicles();
    const twoUp = typeof window !== 'undefined' && window.innerWidth <= COMPARE_TWO_UP_MAX_PX;
    const bench = twoUp && picked.length === 3 ? benchIndex : null;

    renderComparison(root, { vehicles: picked, families, tables, benchIndex: bench });
    // Monthly costs on the reader's own Find a car numbers. Never in a shared
    // link: the URL for this tab carries the cars, not the income.
    const costContext = hasValidSalary(state)
      ? { inputs: buildInputs(state), tables, monthlyBudget: state.monthlyBudget }
      : null;
    renderCompareCosts(root, {
      cards: costContext ? picked.map(v => cardModel(v, families, costContext)) : [],
      monthlyBudget: state.monthlyBudget,
      isExample: !(state.touched ?? []).includes('grossSalary')
    });
    renderBench(root, {
      vehicles: picked,
      benchIndex: bench,
      // Only worth building when there is a bench to describe: renderBench
      // (ui/compare-tab.js) returns before ever reading `model` whenever
      // benchIndex is null, so a three-up desktop view — where bench is
      // always null — would otherwise run comparisonRows a second time for
      // nothing, on top of the one renderComparison runs internally.
      model: bench !== null && picked.length >= 2 ? comparisonRows(picked, tables) : { groups: [] }
    });
  }

  // A slot's own <input> can hold a query the reader is still typing, and
  // that text exists only in the DOM — state.compare carries a *committed*
  // id per slot, never a draft. renderSlots has no way to know about an
  // uncommitted query, and rebuilds every slot's markup from the committed
  // ids alone, so a render triggered by something else — a sibling slot
  // committing its own pick is the one path that actually happens today —
  // would otherwise throw an unrelated, half-typed search away. Captured
  // before the rebuild and restored after, so it survives.
  function captureSlotDrafts() {
    const drafts = new Map();
    for (const input of root.querySelectorAll('.compare-slot__input')) {
      if (!input.value) continue;
      const slot = input.closest('[data-slot]');
      if (!slot) continue;
      drafts.set(Number(slot.dataset.slot), {
        value: input.value,
        focused: root.activeElement === input,
        selectionStart: input.selectionStart,
        selectionEnd: input.selectionEnd
      });
    }
    return drafts;
  }

  function restoreSlotDrafts(drafts) {
    for (const [index, draft] of drafts) {
      const input = root.querySelector(`[data-slot="${index}"] .compare-slot__input`);
      // Absent when that slot itself just committed a car in this same
      // pass — a filled slot has no input to restore a draft into.
      if (!input) continue;
      input.value = draft.value;
      if (draft.focused) {
        input.focus();
        input.setSelectionRange(draft.selectionStart, draft.selectionEnd);
      }
    }
  }

  function renderCompareTab() {
    const slots = compareSlots();
    const drafts = captureSlotDrafts();
    renderSlots(root, { slots, vehicles });
    restoreSlotDrafts(drafts);
    renderCompareBody();
  }

  // The full recompute-and-repaint pass. Deliberately routed through
  // `debounce` (see below) for every DOM-driven change — a budget-slider
  // drag above all, since that's the control most likely to fire a burst of
  // raw 'input' events — so it never runs straight off one.
  function render() {
    history.replaceState(null, '', location.pathname + toQueryString(state, defaults));
    syncFieldInputs(root, state);
    // After syncFieldInputs, both of these: the presets read the inputs it has
    // just written, and the echoes restate the state those inputs now show.
    syncPresets(root);
    renderEchoes(root, state, money);
    if (budgetOutput) budgetOutput.textContent = money(state.monthlyBudget);

    // The battery-share control is meaningless without a plug-in hybrid to
    // apply it to, so it only exists once the toggle is on.
    const phevOptions = root.querySelector('#phev-options');
    if (phevOptions) phevOptions.hidden = !state.includePhev;

    // A lease the reader cannot get is still worth plotting — it says what the
    // option would reach, which is the sort of thing that informs a payroll
    // conversation — but it must not read as an available answer. One class on
    // the section, and the chart's lease line and the shortlist's novated rows
    // both dim (see styles.css). Cheaper and less fragile than teaching two
    // renderers to draw a "greyed" variant of themselves.
    root.querySelector('#afford')?.classList
      .toggle('novated-unavailable', !state.employerOffersNovated);
    root.querySelector('#cars')?.classList
      .toggle('novated-unavailable', !state.employerOffersNovated);

    const inputs = buildInputs(state);
    const salaryReady = hasValidSalary(state);

    // Neither the engine nor the chart is called at all when the salary
    // isn't a real number yet — not called-then-discarded, so there is no
    // window where a bogus $-11,463 "novated lease is free" figure ever
    // reaches the DOM (see hasValidSalary's comment for why).
    // Everything on the page is real arithmetic on a $100,000 default until the
    // reader has told us otherwise. Read off `touched` rather than comparing the
    // salary against the default value: someone who deliberately types 100000 has
    // entered their salary, and their result should not be labelled an example.
    const isExample = !(state.touched ?? []).includes('grossSalary');

    const verdict = salaryReady
      ? {
        ...verdictAt({
          budgetMonthly: state.monthlyBudget, inputs, profile,
          employerOffersNovated: state.employerOffersNovated
        }, tables),
        isExample
      }
      : { winner: null, maxSpend: 0, options: {}, insufficientInput: true };
    renderVerdict(root, verdict);
    renderNumbersSummary(root, state);

    // purchasingPowerSeries/renderChart both assume a non-empty `points` array
    // — an empty series
    // would crash renderWinnerBand's `series.points[0].budget` on mobile,
    // not degrade gracefully. So this simply skips the recompute+repaint
    // while the salary is invalid, leaving whatever the chart last showed
    // (always a legitimate render — defaultState()'s salary is valid, so
    // the very first render() at boot always succeeds) rather than ever
    // asking the chart to paint zero/negative-cost points.
    if (salaryReady) {
      // Computed over the same preference-filtered pool the chart is drawn
      // from, so the cars it names are cars the user could actually be shown.
      const pool = filterVehicles(vehicles, state);
      // Unlike the profile, this one does follow the toggle. It is the price
      // of the cheapest car that can actually be bought, and it is what
      // places the "a loan reaches nothing below $X" marker on the chart —
      // if a cheaper PHEV is on the shortlist, that marker would otherwise
      // contradict the card sitting right beneath it.
      //
      // Falls back to the whole fleet when the preferences match nothing:
      // cheapestPrice([]) is 0, and a zero floor switches the floor off
      // entirely (see maxAffordablePrice, calc/capacity.js), so the chart went
      // straight back to plotting $3,379 of capacity at $300/mo above a
      // shortlist reading "no car matches these preferences". An impossible
      // filter narrows what you can be shown; it does not make cars cheaper.
      const floorPrice = cheapestPrice(pool.length > 0 ? pool : vehicles);
      const series = purchasingPowerSeries(
        { inputs, profile, floorPrice, budgetRange: BUDGET_RANGE }, tables
      );
      lastSeries = series;
      lastCliff = fbtCliff({ vehicles: pool, inputs }, tables);
      // Where the car-loan line can first appear. Loan only: the other two
      // lines start at or near the left edge on realistic inputs, so a badge
      // on each would be clutter rather than explanation.
      lastEntry = optionEntryPoint({ vehicles: pool, inputs, option: 'loan' }, tables);
      // I7: pass the current budget through so both the desktop line chart
      // and the mobile winner band can mark the user's own position, not
      // just where the cheapest option changes.
      renderChart(root, series, state.monthlyBudget, lastCliff, lastEntry);
    }

    renderRatesPanel(root, state, onRatesChange, rates);

    renderShortlist(verdict);

    applyTab(root, state.tab);
    // Gated: this runs on every debounced budget-slider frame on the Find
    // tab too, and rebuilding an 18-row x 3-column table nobody is looking
    // at on every drag frame is exactly the kind of waste this file's other
    // recompute paths are built to avoid (see the purchasingPowerSeries note
    // above).
    if (state.tab === 'compare') renderCompareTab();
    if (state.tab === 'browse') renderBrowseTab();
  }

  // All cars: search text, body filter and page length are view state, kept
  // out of the URL like the compare bench.
  let browseQuery = '';
  let browseBody = '';
  let browseLimit = BROWSE_PAGE_SIZE;
  const familyCount = new Set(vehicles.map(v => v.familyId)).size;

  function currentBrowseRows() {
    return browseRows(vehicles, families, { query: browseQuery, body: browseBody });
  }

  // Models the reader has opened, so a rebuild (a + tap, a search) keeps
  // them open rather than snapping every row shut.
  const openFamilies = new Set();
  // Which trim's full specs each open model is showing. Cheapest by default.
  const specTrim = new Map();

  function fillBrowseDetail(familyId) {
    const target = root.querySelector(`[data-detail-for="${CSS.escape(familyId)}"]`);
    if (!target) return;
    const costContext = hasValidSalary(state)
      ? { inputs: buildInputs(state), tables, monthlyBudget: state.monthlyBudget }
      : null;
    target.innerHTML = browseDetailMarkup(
      vehicles.filter(v => v.familyId === familyId),
      families.find(f => f.id === familyId) ?? null,
      {
        costFor: costContext ? v => cardModel(v, families, costContext).costs : () => null,
        compare: normaliseCompare(state.compare),
        // The same rows the Compare tab builds, for one car at a time.
        specsFor: v => comparisonRows([v], tables),
        selectedId: specTrim.get(familyId) ?? null
      }
    );
  }

  function renderBrowseTab() {
    renderBrowse(root, {
      rows: currentBrowseRows(),
      compare: normaliseCompare(state.compare),
      limit: browseLimit,
      total: familyCount
    });
    for (const familyId of openFamilies) {
      const card = root.querySelector(`.browse-card[data-family="${CSS.escape(familyId)}"]`);
      if (!card) continue;
      card.open = true;
      fillBrowseDetail(familyId);
    }
  }

  function setTab(tab) {
    state = { ...state, tab };
    render();
    // The chart skips painting while its panel is hidden, so coming back to
    // Find a car needs one repaint with a real width to measure against.
    if (tab === 'find') repaintChart();
    if (typeof window !== 'undefined') window.scrollTo?.({ top: 0 });
  }

  function repaintChart() {
    if (lastSeries) renderChart(root, lastSeries, state.monthlyBudget, lastCliff, lastEntry);
  }

  const debouncedRender = debounce(render, RECOMPUTE_DEBOUNCE_MS);

  function onFieldChange(next) {
    state = next;
    debouncedRender();
  }

  function onRatesChange(next) {
    state = next;
    debouncedRender();
  }

  // The plain-English verdict explanation is gone with the free-text box that
  // triggered it. It had also broken silently in the capacity rework: it read
  // lastVerdict.vehicle, and the verdict no longer names a car. Its server
  // route (/api/explain) and the Anthropic SDK have since been removed too, so
  // bringing it back means a new route and a caller written against the
  // current verdict shape — see git history for the old one.

  // A getter, not `state` itself — see renderInputs's own doc comment
  // (ui/sections.js). onFieldChange below reassigns this closure's local
  // `state`; renderInputs must read it live, at event time, or a second
  // field edited after the first discards the first (C1).
  renderInputs(root, () => state, onFieldChange, defaults);
  // Bound once, at boot, like renderInputs's own listeners. The buttons drive
  // their inputs rather than state directly, so this needs nothing from the
  // closure.
  bindPresets(root);

  bindTabs(root, setTab);

  // Buttons elsewhere on the page that switch tab: "Browse all cars" on
  // Compare, and the compare tray on All cars.
  root.addEventListener('click', event => {
    const go = event.target.closest?.('[data-go-tab]');
    if (go) setTab(go.dataset.goTab);
  });

  root.querySelector('#browse-search')?.addEventListener('input', event => {
    browseQuery = event.target.value;
    browseLimit = BROWSE_PAGE_SIZE;
    renderBrowseTab();
  });

  root.querySelector('#browse-filters')?.addEventListener('click', event => {
    const chip = event.target.closest?.('[data-body]');
    if (!chip) return;
    browseBody = chip.dataset.body;
    browseLimit = BROWSE_PAGE_SIZE;
    for (const other of root.querySelectorAll('#browse-filters [data-body]')) {
      other.setAttribute('aria-pressed', other === chip ? 'true' : 'false');
    }
    renderBrowseTab();
  });

  // 'toggle' does not bubble, so this listens in the capture phase.
  root.querySelector('#browse-list')?.addEventListener('toggle', event => {
    const card = event.target;
    if (!card.classList?.contains('browse-card')) return;
    const familyId = card.dataset.family;
    if (card.open) {
      openFamilies.add(familyId);
      fillBrowseDetail(familyId);
    } else {
      openFamilies.delete(familyId);
    }
  }, true);

  root.querySelector('#browse-list')?.addEventListener('click', event => {
    const specButton = event.target.closest?.('[data-spec-variant]');
    if (specButton) {
      const card = specButton.closest('.browse-card');
      specTrim.set(card.dataset.family, specButton.dataset.specVariant);
      fillBrowseDetail(card.dataset.family);
      root.querySelector(`[data-spec-variant="${CSS.escape(specButton.dataset.specVariant)}"]`)?.focus();
      return;
    }
    const trim = event.target.closest?.('[data-compare-variant]');
    if (trim) {
      const id = trim.dataset.compareVariant;
      state = { ...state, compare: normaliseCompare(toggleVariantInCompare(normaliseCompare(state.compare), id)) };
      render();
      root.querySelector(`[data-compare-variant="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    if (event.target.closest?.('[data-browse-more]')) {
      browseLimit += BROWSE_PAGE_SIZE;
      renderBrowseTab();
      return;
    }
    const add = event.target.closest?.('[data-add-family]');
    if (!add) return;
    const row = currentBrowseRows().find(r => r.familyId === add.dataset.addFamily);
    if (!row) return;
    state = { ...state, compare: normaliseCompare(toggleCompare(normaliseCompare(state.compare), row)) };
    render();
    // The list was rebuilt; keep focus on the same row's button.
    root.querySelector(`[data-add-family="${CSS.escape(row.familyId)}"]`)?.focus();
  });

  bindHelpTips(root);
  const sheet = bindNumbersSheet(root);

  // Folded on a phone, open on a wide screen. The chart cannot measure itself
  // while folded, so it repaints whenever it opens.
  const chartDisclosure = root.querySelector('#chart-disclosure');
  if (chartDisclosure) {
    if (typeof window !== 'undefined' && window.matchMedia?.('(min-width: 900px)').matches) {
      chartDisclosure.open = true;
    }
    chartDisclosure.addEventListener('toggle', () => {
      if (chartDisclosure.open) repaintChart();
    });
  }

  bindAutocomplete(root, {
    getVehicles: () => vehicles,
    onSelect: (slotIndex, vehicleId) => {
      const slots = compareSlots();
      slots[slotIndex] = vehicleId;
      state = { ...state, compare: normaliseCompare(slots) };
      // Picking commits straight away: the slot and the comparison both
      // repaint on the spot, with no Apply button in between.
      render();
    }
  });

  // Every chip is tappable and every tap does something: tapping the benched
  // chip brings it back on screen and benches the right-hand (second, by
  // index) of the two cars that were visible; tapping a visible chip benches
  // it directly, bringing whichever car was benched on screen in its place.
  // That makes every pair of the three cars reachable — a chip's own index
  // is unaffected by which position on screen it happens to land in, since
  // "visible" just means "every index except benchIndex", read out in a
  // fixed left-to-right order. Never renderCompareTab(): swapping the bench
  // never changes which cars are picked, so there is nothing here for the
  // slot inputs to be rebuilt over (see renderCompareBody's own comment).
  root.querySelector('#compare-bench')?.addEventListener('click', event => {
    const chip = event.target.closest?.('[data-bench-index]');
    if (!chip) return;
    const tapped = Number(chip.dataset.benchIndex);
    benchIndex = tapped === benchIndex
      ? [0, 1, 2].filter(i => i !== benchIndex)[1]
      : tapped;
    renderCompareBody();
  });

  // The preference block is collapsed by default (item 25) — every filter in it
  // is optional, and on a phone it was most of what stood between the reader and
  // their first number. But a collapsed block must never hide a filter that is
  // actively shaping the shortlist, which is exactly what a shared link does: open
  // ?minBootLitres=550 and the reason four fifths of the fleet vanished would be
  // behind a closed disclosure.
  //
  // Once, at boot, not in render(): after this the disclosure is the reader's to
  // open and close, and reasserting it on every recompute would fight them.
  const prefs = root.querySelector('#prefs');
  if (prefs && PREFERENCE_FIELDS.some(field => !same(state[field], defaults[field]))) {
    prefs.open = true;
  }
  // Same rule for the fine-tuning block: a shared link that sets a deposit
  // or a distance shows it.
  const tuning = root.querySelector('#tuning');
  if (tuning && TUNING_FIELDS.some(field => !same(state[field], defaults[field]))) {
    tuning.open = true;
  }

  // Written once at boot: the dataset is fetched once and never changes
  // during a session, so this does not belong in render().
  const statsEl = root.querySelector('#dataset-stats');
  const stats = datasetStats({ vehicles, families });
  if (statsEl) statsEl.textContent = datasetStatsLine(stats);

  bindHelp(root, {
    stats,
    // "Rates we assume" in the help screen: the rates live at the foot of
    // Your numbers, so open that (the sheet on a phone) and unfold them.
    onOpenRates: () => {
      sheet.open();
      const rates = root.querySelector('#rates-panel details');
      if (rates) {
        rates.open = true;
        rates.scrollIntoView?.({ block: 'start' });
        rates.querySelector('summary')?.focus();
      }
    }
  });

  const slider = root.querySelector('#budgetSlider');
  if (slider) {
    // I7: public/index.html previously hardcoded the slider's max (3000)
    // independently of BUDGET_RANGE.max (2700, the highest budget the chart
    // actually samples) — the two could drift, and had: dragging past
    // $2,700 put the user off the plotted range with no indication. Deriving
    // the slider's bounds from BUDGET_RANGE here, rather than hardcoding
    // both, keeps them unable to disagree.
    slider.min = String(BUDGET_RANGE.min);
    slider.max = String(BUDGET_RANGE.max);

    // A separate, cheap listener purely for the live $ readout — never the
    // expensive recompute. renderInputs's own 'input' listener on this same
    // element (bound above) is what carries the debounced recompute.
    slider.addEventListener('input', () => {
      if (budgetOutput) budgetOutput.textContent = money(Number(slider.value));
    });
  }

  // I4: render() only runs on a state change, so without this the chart
  // stays stuck in whichever representation (mobile band / desktop lines)
  // was current at the last recompute — a window resize or a phone
  // rotation never triggers a state change. Re-picking the representation
  // doesn't need a full recompute, just another call to renderChart with
  // the series already on hand.
  const rerenderChartForViewport = debounce(() => {
    repaintChart();
    // The comparison picks two-up or three-up from the viewport too, and like
    // the chart it only re-runs on a state change without this. Deliberately
    // renderCompareBody(), never renderCompareTab(): a resize never changes
    // which cars are picked, so it has no business rebuilding the slot
    // inputs — doing that used to destroy whatever the reader was still
    // typing into a slot the moment a resize fired, which on a phone is most
    // resizes: focusing a slot input opens the on-screen keyboard, and that
    // itself fires `resize`. Also gated on the tab actually showing, for the
    // same reason render() gates the heavier compare-tab work below — no
    // point repainting a hidden panel's table on every Find-tab resize.
    if (state.tab === 'compare') renderCompareBody();
  }, RESIZE_DEBOUNCE_MS);

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', rerenderChartForViewport);
    window.addEventListener('orientationchange', rerenderChartForViewport);
  }



  render();
}

// This file is the page's entry point (loaded via <script type="module"
// src="ui/app.js">), not a module under test — no test file imports it, so
// running boot() on load here is safe and matches how index.html wires it.
if (typeof document !== 'undefined') {
  start();
}
