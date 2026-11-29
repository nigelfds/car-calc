const ARRAY_FIELDS = new Set(['bodyTypes', 'compare']);
const STRING_FIELDS = new Set(['leaseStartDate', 'freeText', 'tab']);
// Declared for the same reason as NUMERIC_FIELDS below: fromQueryString sends
// anything unlisted through Number(), and Number('false') is NaN — the toggle
// would silently reset every time a shared link was opened.
const BOOLEAN_FIELDS = new Set(['includePhev', 'employerOffersNovated']);

// Declared explicitly rather than inferred from defaultState()'s runtime
// values: minBootLitres, minRangeKm and seats default to null (no filter
// applied), so `typeof value === 'number'` would silently misclassify them
// as non-numeric the moment a null default is legitimate. Keeping this list
// next to defaultState() keeps the state shape and its types in one place.
// Clearing one of these has no meaning, so blank must not be a value the model
// uses. A car is always driven some distance; a plug-in hybrid always does some
// share of that on battery. The old behaviour wrote '' and moved on, and ''
// is not nullish — so every `?? default` downstream was bypassed and
// Math.max(0, '') quietly became 0. Blanking annualKm meant a car free to run,
// which changed which car the shortlist recommended; blanking the battery share
// meant a plug-in hybrid burning petrol for every kilometre.
//
// Deliberately NOT every numeric field. Blank is meaningful for the optional
// filters (minBootLitres, minRangeKm, minElectricRangeKm all default to null
// and read "any"), and for grossSalary, where blank is caught by
// hasValidSalary in ui/app.js and asks the user for a number rather than
// inventing one.
export const DEFAULT_ON_BLANK_FIELDS = new Set(['annualKm', 'phevBatterySharePct']);

export const NUMERIC_FIELDS = new Set([
  'grossSalary', 'monthlyBudget', 'termMonths', 'savings', 'annualKm',
  'deposit', 'leaseRatePct', 'loanRatePct', 'adminFeeAnnual',
  'opportunityRatePct', 'residualPctOverride',
  'electricityCentsPerKwh', 'otherRunningCostsAnnual',
  'minBootLitres', 'minRangeKm', 'seats',
  'phevBatterySharePct', 'minElectricRangeKm', 'petrolCentsPerLitre'
]);

// A written-down date is wrong the day after it is committed, and this one had
// been: it shipped as 2026-07-25 and was three days in the past by the time
// anyone noticed. Computed instead, and computed a month out rather than for
// today — a lease does not start the afternoon you first read about one, there
// is a quote, a credit approval and a dealer in between, and a start date in
// the past is not a thing the user can act on.
//
// Built from local date parts rather than toISOString(): that is UTC, and would
// hand a Melbourne reader yesterday's date for the first ten hours of every
// day. `new Date(y, m, d + 30)` rolls month and year over by itself.
export function defaultLeaseStart(today = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30);
  const pad = value => String(value).padStart(2, '0');
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
}

export const TABS = ['find', 'browse', 'compare'];
export const MAX_COMPARE_SLOTS = 3;

// A slot's *position* is meaningful — clearing slot 2 must not promote slot 3
// into it — so an empty slot round-trips through the URL as an empty segment
// ("a,,c"). Trailing empties carry no such information, and an all-empty array
// must collapse to [] or toQueryString's default comparison fails to drop it
// and every visitor gets a "?compare=,," glued to their address bar.
export function normaliseCompare(ids) {
  const slots = (ids ?? [])
    .slice(0, MAX_COMPARE_SLOTS)
    .map(id => (typeof id === 'string' ? id.trim() : ''));
  while (slots.length > 0 && slots[slots.length - 1] === '') slots.pop();
  return slots;
}

export function defaultState(rates) {
  return {
    grossSalary: 100000,
    monthlyBudget: 900,
    termMonths: 60,
    savings: 0,
    annualKm: rates.defaultAnnualKm,
    leaseStartDate: defaultLeaseStart(),
    deposit: 0,
    leaseRatePct: rates.leaseRatePct,
    loanRatePct: rates.loanRatePct,
    adminFeeAnnual: rates.adminFeeAnnual,
    opportunityRatePct: rates.opportunityRatePct,
    // I5: these used to be hardcoded inside calc/compare.js (RATE_DEFAULTS)
    // instead of flowing from data/rates.json, so neither an edit to the
    // data file nor an edit in the rates panel ever reached the engine.
    electricityCentsPerKwh: rates.electricityCentsPerKwh,
    otherRunningCostsAnnual: rates.otherRunningCostsAnnual,
    // Only consulted for a PHEV (see optionCosts, calc/compare.js) — a BEV
    // never burns petrol, so this rate is inert for the rest of the fleet.
    petrolCentsPerLitre: rates.petrolCentsPerLitre,
    residualPctOverride: null,
    // A novated lease needs an employer who offers salary packaging. Sole
    // traders, most casuals and plenty of small employers have no such scheme,
    // and the page used to recommend a lease to all of them without ever
    // asking. Defaulted true because it is the common case among the people
    // this tool is for, and because defaulting it false would hide the option
    // that most often wins from someone who does in fact have it.
    employerOffersNovated: true,
    bodyTypes: [],
    minBootLitres: null,
    minRangeKm: null,
    seats: null,
    // Plug-in hybrids are opt-in: they are not EVs, they do not get the FBT
    // exemption, and including them silently would change every answer on
    // the page for a user who never asked for them.
    includePhev: false,
    // Only consulted for a PHEV. 50% is a starting point, not a claim — the
    // control exists precisely because the honest answer is personal.
    phevBatterySharePct: 50,
    // Filters on electric-only range. Meaningless for a BEV, where it would
    // duplicate minRangeKm, so the control is hidden with the rest.
    minElectricRangeKm: null,
    freeText: '',
    // Which tab is showing. In the URL so a comparison can be linked to
    // directly, which is also what lets step 3 hand cars over later.
    tab: 'find',
    // Up to three vehicle ids, by slot. Specs only — nothing here reads the
    // reader's salary, so a shared comparison link carries no income.
    compare: []
  };
}

const same = (a, b) =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((v, i) => v === b[i])
    : a === b;

// While the Compare tab is showing, only `tab` and `compare` are ever
// written out — every Find-tab field (salary, budget, term, savings, rates,
// preference filters) is omitted outright, not merely defaulted away. That
// is what makes "a compare link carries none of your income" true: without
// this gate, toQueryString serialises the whole state object regardless of
// which tab is active, so ?grossSalary=187500&tab=compare&compare=... was a
// perfectly reachable URL.
//
// This only changes what gets WRITTEN. fromQueryString below still reads
// every field present in the query string no matter what `tab` says, so a
// legacy or hand-built link that carries both keeps working — it is only
// this tab's own outbound links that stay clean. And because state.js never
// deletes the Find-tab fields from the in-memory state object, switching back
// to the Find tab (which calls this function again with tab: 'find') writes
// them straight back into the URL from what's already held in memory.
// The All cars tab is held to the same rule: it lists the dataset and says
// nothing about the reader, so a link to it carries only the tab and whatever
// comparison is being built up.
export function toQueryString(state, defaults) {
  const params = new URLSearchParams();
  const compareOnly = state.tab === 'compare' || state.tab === 'browse';
  for (const [key, raw] of Object.entries(state)) {
    if (compareOnly && key !== 'tab' && key !== 'compare') continue;
    const value = key === 'compare' ? normaliseCompare(raw) : raw;
    if (value === null || value === '' || same(value, defaults[key])) continue;
    params.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function fromQueryString(search, defaults) {
  const params = new URLSearchParams(search);
  const state = { ...defaults };

  for (const key of Object.keys(defaults)) {
    if (!params.has(key)) continue;
    const raw = params.get(key);

    if (ARRAY_FIELDS.has(key)) {
      const parts = raw ? raw.split(',') : [];
      state[key] = key === 'compare' ? normaliseCompare(parts) : parts;
    } else if (STRING_FIELDS.has(key)) {
      // A tab value that names no panel would leave the page blank, so an
      // unrecognised one falls back rather than routing nowhere.
      state[key] = key === 'tab' && !TABS.includes(raw) ? defaults[key] : raw;
    } else if (BOOLEAN_FIELDS.has(key)) {
      state[key] = raw === 'true';
    } else {
      const parsed = Number(raw);
      state[key] = Number.isFinite(parsed) ? parsed : defaults[key];
    }
  }
  return state;
}
