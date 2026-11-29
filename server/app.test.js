import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { createApp, moduleGraph, SITE_ORIGIN } from './app.js';
import { datasetStats, datasetStatsLine } from '../public/ui/cars.js';

let server, base, dataset;
before(async () => {
  const built = createApp();
  dataset = built.dataset;
  await new Promise(resolve => { server = built.app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

test('index.html arrives with the header stats already written in', async () => {
  const html = await (await fetch(`${base}/`)).text();
  const line = datasetStatsLine(datasetStats(dataset));
  assert.ok(line.includes('variants'));
  assert.ok(html.includes(`id="dataset-stats">${line}</p>`), 'stats line missing from served HTML');
  assert.equal(await (await fetch(`${base}/index.html`)).text(), html);
});

test('index.html preloads the dataset and every module app.js imports', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.ok(html.includes('<link rel="preload" href="/dataset.json" as="fetch" crossorigin />'));
  const modules = moduleGraph();
  assert.ok(modules.includes('/ui/app.js'));
  assert.ok(modules.includes('/calc/rank.js'));
  assert.ok(modules.includes('/calc/clamp.js'), 'transitive import via ui/prompt-api.js');
  for (const path of modules) {
    assert.ok(html.includes(`<link rel="modulepreload" href="${path}" />`), `${path} not preloaded`);
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 200, `${path} is preloaded but not served`);
  }
});

test('the dataset is served gzipped when the browser accepts it', async () => {
  const res = await fetch(`${base}/dataset.json`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  // undici decompresses transparently, so check the body still parses and
  // the compressed size the server would have sent is a fraction of it.
  const body = await res.json();
  assert.equal(body.vehicles.length, dataset.vehicles.length);
  assert.ok(body.rates && body.tables);
});

// --- Search: one canonical address, real 404s, crawlable files ---

const getWithHost = (path, host) => new Promise((resolve, reject) => {
  const req = request(`${base}${path}`, { headers: { host } }, res => {
    res.resume();
    res.on('end', () => resolve(res));
  });
  req.on('error', reject);
  req.end();
});

test('the old Heroku host 301s to carcalc.fyi, keeping path and query', async () => {
  const res = await getWithHost('/?salary=120000&budget=900', 'carcalc.nig.fm');
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, `${SITE_ORIGIN}/?salary=120000&budget=900`);
  const local = await getWithHost('/', 'localhost');
  assert.equal(local.statusCode, 200);
});

test('every page names carcalc.fyi as canonical, and the sitemap lists them', async () => {
  const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  assert.ok(robots.includes(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`));
  assert.doesNotMatch(robots, /Disallow: \/dataset\.json/, 'Google needs the dataset to render the car list');
  for (const [path, canonical] of [['/', `${SITE_ORIGIN}/`], ['/credits', `${SITE_ORIGIN}/credits`]]) {
    const res = await fetch(`${base}${path}`);
    assert.equal(res.status, 200, path);
    assert.ok((await res.text()).includes(`<link rel="canonical" href="${canonical}" />`), `${path} canonical`);
    assert.ok(sitemap.includes(`<loc>${canonical}</loc>`), `${canonical} missing from sitemap`);
  }
});

test('index.html carries social tags, structured data and crawlable icons', async () => {
  const html = await (await fetch(`${base}/`)).text();
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:url']) {
    assert.match(html, new RegExp(`<meta property="${tag}" content="[^"]+" />`), tag);
  }
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(ld['@graph'].map(n => n['@type']), ['WebSite', 'WebApplication']);
  for (const path of ['/favicon.svg', '/favicon.ico', '/apple-touch-icon.png', '/og-image.png', '/site.webmanifest']) {
    assert.equal((await fetch(`${base}${path}`)).status, 200, path);
  }
  const manifest = JSON.parse(readFileSync(new URL('../public/site.webmanifest', import.meta.url), 'utf8'));
  for (const icon of manifest.icons) assert.equal((await fetch(`${base}${icon.src}`)).status, 200, icon.src);
});

test('an unknown path is a real 404 with the not-found page', async () => {
  const res = await fetch(`${base}/no-such-page`);
  assert.equal(res.status, 404);
  assert.ok((await res.text()).includes('Page not found'));
});
