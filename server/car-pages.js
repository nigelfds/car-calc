// server/car-pages.js — one static HTML page per car family (/cars/<id>),
// an index of them all (/cars/), and the sitemap that lists them.
//
// The calculator is one client-rendered page, so on its own a search engine
// can only rank the site for "EV calculator" searches. These pages give every
// model a crawlable address of its own, with the text a person searching
// "Kia EV3 novated lease Victoria" is after: drive-away price in Victoria,
// specs, what it costs per month three ways, the family's summary, pros and
// cons, and the sources behind them.
//
// Everything here is computed from the built dataset, so renderSite() calls
// this once and the Express server and the static build (scripts/build-site.js)
// serve the same bytes, exactly as they do for index.html.

import { optionCosts } from '../calc/compare.js';
import { onRoadFor } from '../calc/onroad.js';
import { defaultState } from '../public/ui/state.js';
import { escapeHtml as esc } from '../public/ui/escape.js';
import { money } from '../public/ui/format.js';

export const SITE_ORIGIN = 'https://carcalc.fyi';
const CARS_PATH = '/cars/';

export const carPath = familyId => `/cars/${familyId}`;

const isPhev = vehicle => vehicle.powertrain === 'phev';
const num = value => Math.round(value).toLocaleString('en-AU');
const kmOrDash = value => (Number.isFinite(value) && value > 0 ? `${num(value)} km` : '–');

// The name a person would search for. A family can span several model names
// (Ioniq 5 and Ioniq 5 N, Q6 and SQ6 Sportback): the shortest is the base
// model, and the variant table shows the rest. A plug-in hybrid family says
// so, which also keeps the Mercedes GLC and GLC plug-in hybrid pages apart.
export function familyName(vehicles) {
  const { make } = vehicles[0];
  const model = vehicles.map(v => v.model).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
  return `${make} ${model}${vehicles.some(isPhev) ? ' plug-in hybrid' : ''}`;
}

const variantName = (vehicle, base) =>
  (vehicle.model === base.model ? vehicle.variant : `${vehicle.model} ${vehicle.variant}`);

// The example the monthly figures use: the calculator's own defaults, so the
// numbers here are exactly what a visitor sees before changing anything.
function exampleInputs(rates) {
  return defaultState(rates);
}

function groupFamilies(dataset) {
  const byFamily = new Map();
  for (const vehicle of dataset.vehicles) {
    if (!byFamily.has(vehicle.familyId)) byFamily.set(vehicle.familyId, []);
    byFamily.get(vehicle.familyId).push(vehicle);
  }
  const familyById = new Map(dataset.families.map(f => [f.id, f]));
  return [...byFamily.entries()].map(([id, vehicles]) => {
    vehicles.sort((a, b) => a.listPrice - b.listPrice);
    return {
      id,
      family: familyById.get(id) ?? { id },
      vehicles,
      name: familyName(vehicles),
      bodyType: vehicles[0].bodyType,
      phev: vehicles.some(isPhev),
      minPrice: vehicles[0].listPrice,
      maxPrice: vehicles[vehicles.length - 1].listPrice,
      maxRange: Math.max(...vehicles.map(v => (isPhev(v) ? v.combinedRangeKm ?? 0 : v.rangeKm ?? 0)))
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Shared page chrome -----------------------------------------------------

function head({ title, description, canonical, image, jsonLd }) {
  const img = image ?? `${SITE_ORIGIN}/og-image.png`;
  return `<!doctype html>
<html lang="en-AU">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}" />
  <meta name="theme-color" content="#ffffff" />
  <link rel="canonical" href="${esc(canonical)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Car Calc" />
  <meta property="og:locale" content="en_AU" />
  <meta property="og:url" content="${esc(canonical)}" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(description)}" />
  <meta property="og:image" content="${esc(img)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
  <link rel="icon" href="/favicon.ico" sizes="48x48" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="manifest" href="/site.webmanifest" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Inter+Tight:wght@500;600;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/styles.css" />
  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
</head>
<body>
  <header class="site-header">
    <div class="site-header__inner">
      <a class="brand" href="/" aria-label="Car Calc, open the calculator">
        <img class="brand__logo" src="/logo.svg" alt="" width="34" height="34" />
        <span class="brand__name">Car Calc</span>
      </a>
      <span class="region-pill">Victoria</span>
      <nav class="car-page-nav" aria-label="Site">
        <a href="/">Calculator</a>
        <a href="${CARS_PATH}">All models</a>
      </nav>
    </div>
  </header>
`;
}

function foot() {
  return `  <footer class="site-footer">
    <div class="site-footer__inner">
      <p class="site-footer__disclaimer"><strong>General information only.</strong> Estimates for Victorian
        buyers, based on published rates. Not personal financial, tax or credit advice, and a real quote
        will differ.</p>
      <div class="site-footer__meta">
        <p class="site-footer__colophon">© 2026 Nigel Fernandes · Built in Melbourne ·
          <a href="${CARS_PATH}">All models</a> · <a href="/credits">Photo credits</a></p>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}

const breadcrumbLd = items => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url }))
});

// ---- One family -------------------------------------------------------------

function specRows(group) {
  const base = group.vehicles[0];
  return group.vehicles.map(v => {
    const range = isPhev(v)
      ? `${kmOrDash(v.rangeKm)} electric<br><span class="car-page__muted">${kmOrDash(v.combinedRangeKm)} total</span>`
      : kmOrDash(v.rangeKm);
    return `<tr>
          <th scope="row">${esc(variantName(v, base))}</th>
          <td>${money(v.listPrice)}</td>
          <td>${money(v.driveAway)}</td>
          <td>${range}</td>
          <td>${Number.isFinite(v.batteryKwh) ? `${v.batteryKwh} kWh` : '–'}</td>
          <td>${Number.isFinite(v.bootLitresSeatsUp) ? `${num(v.bootLitresSeatsUp)} L` : '–'}</td>
          <td>${v.seats ?? '–'}</td>
          <td>${v.towKg ? `${num(v.towKg)} kg` : 'Not rated'}</td>
        </tr>`;
  }).join('\n        ');
}

function costRows(group) {
  const base = group.vehicles[0];
  return group.vehicles.map(v => `<tr>
          <th scope="row">${esc(variantName(v, base))}</th>
          <td class="car-page__lease">${money(v.costs.novated.monthlyCost)}</td>
          <td class="car-page__loan">${money(v.costs.loan.monthlyCost)}</td>
          <td class="car-page__cash">${money(v.driveAway)} <span class="car-page__muted">then ${money(v.costs.upfront.monthlyCost)}/mo</span></td>
        </tr>`).join('\n        ');
}

function related(group, groups) {
  // Same body type, nearest in price: the cars someone looking at this one
  // is most likely weighing it against. Also what links every page to others.
  return groups
    .filter(g => g.id !== group.id && g.bodyType === group.bodyType && g.phev === group.phev)
    .sort((a, b) => Math.abs(a.minPrice - group.minPrice) - Math.abs(b.minPrice - group.minPrice))
    .slice(0, 6)
    .sort((a, b) => a.minPrice - b.minPrice);
}

function renderFamilyPage(group, groups, inputs) {
  const { family, vehicles, name } = group;
  const url = SITE_ORIGIN + carPath(group.id);
  const cheapest = vehicles.reduce((a, b) => (a.driveAway <= b.driveAway ? a : b));
  const rangeWord = group.phev ? 'total range' : 'range';
  const count = vehicles.length === 1 ? '1 variant' : `${vehicles.length} variants`;
  const fromLease = Math.min(...vehicles.map(v => v.costs.novated.monthlyCost));
  const image = family.image ? `${SITE_ORIGIN}/images/cars/${family.image.file}` : null;

  const title = `${name} price, range and novated lease cost in Victoria | Car Calc`;
  const description = `${name}: from ${money(cheapest.driveAway)} drive-away in Victoria, `
    + `up to ${num(group.maxRange)} km ${rangeWord}, ${count}. `
    + `Monthly cost by novated lease, car loan or cash, with specs, pros and cons.`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbLd([['Car Calc', `${SITE_ORIGIN}/`], ['All models', SITE_ORIGIN + CARS_PATH], [name, url]]),
      {
        '@type': 'Car',
        name,
        url,
        brand: { '@type': 'Brand', name: vehicles[0].make },
        model: vehicles[0].model,
        bodyType: group.bodyType,
        vehicleSeatingCapacity: vehicles[0].seats,
        ...(image ? { image } : {}),
        description: family.summary,
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'AUD',
          lowPrice: group.minPrice,
          highPrice: group.maxPrice,
          offerCount: vehicles.length,
          areaServed: { '@type': 'State', name: 'Victoria, Australia' }
        }
      }
    ]
  };

  const list = (items, cls) => (items?.length
    ? `<ul class="car-page__list car-page__list--${cls}">${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`
    : '');

  const relatedLinks = related(group, groups).map(g =>
    `<li><a href="${carPath(g.id)}">${esc(g.name)}</a> <span class="car-page__muted">from ${money(g.minPrice)}</span></li>`).join('');

  return head({ title, description, canonical: url, image, jsonLd }) + `
  <main class="car-page">
    <nav class="car-page__crumbs" aria-label="Breadcrumb">
      <a href="/">Car Calc</a> <span aria-hidden="true">›</span>
      <a href="${CARS_PATH}">All models</a> <span aria-hidden="true">›</span>
      <span aria-current="page">${esc(name)}</span>
    </nav>

    <section class="credits-panel car-page__hero">
      <div class="car-page__hero-text">
        <p class="car-page__kicker">${esc(group.bodyType)} · ${group.phev ? 'Plug-in hybrid' : 'Electric'} · ${count}</p>
        <h1>${esc(name)}</h1>
        <dl class="car-page__facts">
          <div><dt>Drive-away in Victoria</dt><dd>from ${money(cheapest.driveAway)}</dd></div>
          <div><dt>Novated lease</dt><dd>from ${money(fromLease)}/mo</dd></div>
          <div><dt>${group.phev ? 'Total range' : 'Range'}</dt><dd>up to ${num(group.maxRange)} km</dd></div>
        </dl>
        <p class="car-page__cta">
          <a class="button button--primary" href="/?tab=compare&amp;compare=${encodeURIComponent(cheapest.id)}">Compare it with your numbers</a>
          <a class="button" href="/">Find what you can afford</a>
        </p>
      </div>
      ${family.image ? `<figure class="car-page__photo">
        <img src="/images/cars/${esc(family.image.file)}" alt="${esc(name)}" width="900" height="600" />
        <figcaption>Photo: ${esc(family.image.author)} · ${esc(family.image.licence)} · <a href="${esc(family.image.source)}" rel="nofollow noopener">source</a></figcaption>
      </figure>` : ''}
    </section>

    ${family.summary ? `<section class="credits-panel">
      <h2>Overview</h2>
      <p class="car-page__summary">${esc(family.summary)}</p>
    </section>` : ''}

    <section class="credits-panel">
      <h2>What it costs each month</h2>
      <p class="car-page__note">On a ${money(inputs.grossSalary)} salary over ${inputs.termMonths / 12} years
        and ${num(inputs.annualKm)} km a year, with charging, registration, servicing and tyres included in
        every column. A novated lease comes out of your pay before tax. Cash means paying the drive-away
        price up front, then the running costs.</p>
      <div class="car-page__scroll">
      <table class="car-page__table">
        <thead><tr><th scope="col">Variant</th><th scope="col">Novated lease</th><th scope="col">Car loan</th><th scope="col">Cash</th></tr></thead>
        <tbody>
        ${costRows(group)}
        </tbody>
      </table>
      </div>
      <p class="car-page__note"><a href="/">Change the salary, term or distance in the calculator</a> to see your own figures.</p>
    </section>

    <section class="credits-panel">
      <h2>Prices and specs</h2>
      <div class="car-page__scroll">
      <table class="car-page__table">
        <thead><tr><th scope="col">Variant</th><th scope="col">List price</th><th scope="col">Drive-away (Vic)</th><th scope="col">Range</th><th scope="col">Battery</th><th scope="col">Boot</th><th scope="col">Seats</th><th scope="col">Towing</th></tr></thead>
        <tbody>
        ${specRows(group)}
        </tbody>
      </table>
      </div>
      <p class="car-page__note">Drive-away adds Victorian stamp duty, registration and luxury car tax
        where it applies, before any dealer delivery charge. Boot is with the seats up.</p>
    </section>

    ${family.pros?.length || family.cons?.length ? `<section class="credits-panel car-page__procon">
      <div><h2>Good</h2>${list(family.pros, 'pros')}</div>
      <div><h2>Not so good</h2>${list(family.cons, 'cons')}</div>
    </section>` : ''}

    ${relatedLinks ? `<section class="credits-panel">
      <h2>Similar ${group.phev ? 'plug-in hybrids' : 'electric cars'}</h2>
      <ul class="car-page__related">${relatedLinks}</ul>
    </section>` : ''}

    ${family.sources?.length ? `<section class="credits-panel car-page__sources">
      <h2>Sources</h2>
      <p class="car-page__note">Prices and specs checked ${esc(family.sourcedAt ?? vehicles[0].sourcedAt ?? '')}.</p>
      <ul>${family.sources.map(s => `<li><a href="${esc(s)}" rel="nofollow noopener">${esc(s.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a></li>`).join('')}</ul>
    </section>` : ''}
  </main>
` + foot();
}

// ---- The index of every model -----------------------------------------------

function renderIndexPage(groups) {
  const url = SITE_ORIGIN + CARS_PATH;
  const byMake = new Map();
  for (const g of groups) {
    const make = g.vehicles[0].make;
    if (!byMake.has(make)) byMake.set(make, []);
    byMake.get(make).push(g);
  }
  const makes = [...byMake.keys()].sort((a, b) => a.localeCompare(b));
  const title = 'Every electric car and plug-in hybrid on sale in Victoria | Car Calc';
  const description = `Prices, range and monthly novated lease costs for ${groups.length} electric and `
    + `plug-in hybrid models from ${makes.length} brands, worked out for Victorian buyers.`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      breadcrumbLd([['Car Calc', `${SITE_ORIGIN}/`], ['All models', url]]),
      {
        '@type': 'CollectionPage',
        name: 'All models',
        url,
        description,
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: groups.length,
          itemListElement: groups.map((g, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE_ORIGIN + carPath(g.id), name: g.name }))
        }
      }
    ]
  };

  const sections = makes.map(make => `<section class="car-index__make">
        <h2>${esc(make)}</h2>
        <ul>${byMake.get(make).map(g => `<li><a href="${carPath(g.id)}">${esc(g.name)}</a>
          <span class="car-page__muted">${esc(g.bodyType)} · from ${money(g.minPrice)} · up to ${num(g.maxRange)} km</span></li>`).join('')}</ul>
      </section>`).join('\n      ');

  return head({ title, description, canonical: url, jsonLd }) + `
  <main class="car-page">
    <nav class="car-page__crumbs" aria-label="Breadcrumb">
      <a href="/">Car Calc</a> <span aria-hidden="true">›</span> <span aria-current="page">All models</span>
    </nav>
    <section class="credits-panel">
      <h1>Every electric car and plug-in hybrid in Victoria</h1>
      <p class="credits-intro">${groups.length} models from ${makes.length} brands, each with its drive-away price in
        Victoria and what it costs per month on a novated lease, a car loan or cash.
        <a href="/">Use the calculator</a> to see which ones your budget reaches.</p>
      <div class="car-index">
      ${sections}
      </div>
    </section>
  </main>
` + foot();
}

// ---- Sitemap ----------------------------------------------------------------

export function renderSitemap(paths) {
  const urls = paths.map(p => `  <url>\n    <loc>${SITE_ORIGIN}${p}</loc>\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

// Returns { pages: Map<urlPath, html>, sitemapXml }. URL paths are what the
// browser asks for: '/cars/' for the index, '/cars/<id>' for each family.
export function renderCarPages(dataset, rates, tables) {
  const inputs = exampleInputs(rates);
  const groups = groupFamilies({
    families: dataset.families,
    vehicles: dataset.vehicles.map(v => ({
      ...v,
      driveAway: onRoadFor(v, tables).total,
      costs: optionCosts({ vehicle: v, inputs }, tables)
    }))
  });

  const pages = new Map();
  pages.set(CARS_PATH, renderIndexPage(groups));
  for (const g of groups) pages.set(carPath(g.id), renderFamilyPage(g, groups, inputs));

  const sitemapXml = renderSitemap(['/', CARS_PATH, ...groups.map(g => carPath(g.id)), '/credits']);
  return { pages, sitemapXml, groups };
}
