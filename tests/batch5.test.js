'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch5.db');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const sharp = require('sharp');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all, get, run, setSetting } = require('../server/db');
const crawler = require('../server/crawler');
const products = require('../server/products');
const images = require('../server/image-recipes');
const { generateSiteFiles } = require('../server/site-generator');
const { BUILTIN_TEMPLATES } = require('../server/db');

const PORT = 8792;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch5-test-pass';

function cleanDb() {
  for (const t of ['product_images', 'image_recipes', 'product_site_map', 'products', 'product_sources', 'fingerprints', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs']) {
    run(`DELETE FROM ${t}`);
  }
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_p','Products','demo','active',20,50000,?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, onboarding_status, created_at, updated_at) VALUES ('site_p1','Alpha Brand','alpha-brand.com','acc_p','alpha-brand','manufacturing','pending','registered',?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, onboarding_status, created_at, updated_at) VALUES ('site_p2','Beta Brand','beta-brand.com','acc_p','beta-brand','manufacturing','pending','registered',?,?)", [stamp, stamp]);
  setSetting('lead_endpoint', '');
}

function makeTestImage() {
  return sharp({
    create: { width: 600, height: 600, channels: 4, background: { r: 210, g: 140, b: 60, alpha: 1 } }
  }).composite([{
    input: Buffer.from('<svg width="300" height="300"><rect x="60" y="60" width="180" height="180" fill="#224466"/></svg>'),
    left: 150, top: 150
  }]).png().toBuffer();
}

async function startFixtureServer() {
  const png = await makeTestImage();
  const productHtml = `<!DOCTYPE html><html><head>
    <title>CNC Precision Shaft | Alpha</title>
    <meta name="description" content="Precision shaft for hydraulic pumps and automotive gearboxes.">
    <meta property="og:image" content="http://127.0.0.1:8793/img/shaft.png">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"CNC Precision Shaft","sku":"SHAFT-4140","category":"CNC Parts","description":"4140 steel shaft, tolerance 0.01mm, suitable for hydraulic pumps","image":"http://127.0.0.1:8793/img/shaft.png","offers":{"price":"12.50","priceCurrency":"USD"},"additionalProperty":[{"name":"Material","value":"4140 Steel"},{"name":"Tolerance","value":"0.01 mm"}]}</script>
    </head><body><h1>CNC Precision Shaft</h1>
    <table><tr><th>Hardness</th><td>HRC 28-32</td></tr><tr><th>Length</th><td>12 inch</td></tr></table>
    <a href="/products/valve-body">Valve Body</a>
    </body></html>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nAllow: /\n'); }
    if (req.url === '/img/shaft.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(png); }
    if (req.url === '/products/valve-body') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!DOCTYPE html><html><head><title>Valve Body</title><meta name="description" content="Hydraulic valve body for industrial machinery."></head><body><h1>Valve Body</h1><table><tr><th>Pressure</th><td>3000 psi</td></tr></table></body></html>');
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(productHtml);
  });
  await new Promise((resolve) => server.listen(8793, '127.0.0.1', resolve));
  return server;
}

test('CSV 解析、导入、字段归一化与去重', () => {
  cleanDb();
  const csv = 'sku,title,category,specs,applications,price,images\n' +
    'SKU-1,"Hydraulic Valve, DN25",Valves,"Material: 316L; Length: 10 inch; Weight: 3 lbs","Hydraulics|Marine",USD 45,"http://127.0.0.1:8793/img/shaft.png"\n' +
    'SKU-1,"Hydraulic Valve, DN25",Valves,"Material: 316L",Hydraulics,USD 45,""\n';
  const rows = products.parseCsv(csv);
  assert.equal(rows.length, 2);
  const res = products.importCsv(csv, { sourceName: '自有目录' });
  assert.equal(res.imported, 1);
  const p = products.listProducts({ q: 'SKU-1' }).items[0];
  assert.equal(p.title, 'Hydraulic Valve, DN25');
  assert.equal(p.specs['Length'], '254.0 mm');
  assert.equal(p.specs['Weight'], '1.36 kg');
  assert.deepEqual(p.applications, ['Hydraulics', 'Marine']);
  assert.ok(p.keywords.length >= 2);
});

test('通用公开页面采集：JSON-LD、参数表、图片与站内链接', async () => {
  cleanDb();
  const fixture = await startFixtureServer();
  try {
    const src = crawler.saveSource({ name: '自有站', base_url: 'http://127.0.0.1:8793/' });
    const result = await crawler.crawlSource(src, { allowPrivate: true, maxPages: 4, maxDepth: 2, minDelayMs: 10 });
    assert.ok(result.stats.pages >= 2);
    const saved = products.saveCrawlResults(result.products, src.id);
    assert.ok(saved.length >= 2);
    const shaft = products.listProducts({ q: 'SHAFT-4140' }).items[0];
    assert.ok(shaft);
    assert.equal(shaft.specs['Material'], '4140 Steel');
    assert.equal(shaft.specs['Hardness'], 'HRC 28-32');
    assert.equal(shaft.specs['Length'], '304.8 mm');
    assert.equal(shaft.price_text, '12.50 USD');
    assert.equal(shaft.image_urls[0], 'http://127.0.0.1:8793/img/shaft.png');
    assert.equal(get('SELECT product_count FROM product_sources WHERE id=?', [src.id]).product_count, saved.length);
    assert.equal(crawler.robotsAllowed('http://127.0.0.1:8793/private', 'User-agent: *\nDisallow: /private'), false);
  } finally {
    fixture.close();
  }
});

test('每站确定性图片配方：变体差异、WebP 体积与跨站碰撞检测', async () => {
  cleanDb();
  const fixture = await startFixtureServer();
  try {
    const imgUrl = 'http://127.0.0.1:8793/img/shaft.png';
    const p = products.upsertProduct({
      sku: 'SHAFT-01', title: 'Precision Shaft', category: 'CNC Parts',
      specs: { Material: '4140 Steel' }, applications: ['Hydraulics'], image_urls: [imgUrl]
    }, 'src_test');
    const r1 = images.ensureRecipe('site_p1');
    const r2 = images.ensureRecipe('site_p2');
    assert.notEqual(r1.bg + r1.ratio, r2.bg + r2.ratio);

    const buf = await makeTestImage();
    const v1 = await images.renderVariant(buf, r1);
    const v2 = await images.renderVariant(buf, r2);
    assert.ok(v1.buffer.slice(0, 4).toString('ascii').includes('RIFF'));
    assert.ok(v1.bytes > 100 && v1.bytes < 60000);
    assert.equal(v1.width, r1.max_width);
    const h1 = await images.perceptualHash(v1.buffer);
    const h2 = await images.perceptualHash(v2.buffer);
    assert.notEqual(h1, h2);

    const a = await images.generateForProduct(p, 'site_p1', { allowPrivate: true });
    const b = await images.generateForProduct(p, 'site_p2', { allowPrivate: true });
    assert.equal(a[0].status, 'ready');
    assert.equal(b[0].status, 'ready');
    assert.equal(images.siteImageAssets('site_p1').length, 0); // 尚未映射
    products.mapProduct(p.id, 'site_p1', { angle: 'compliance' });
    products.mapProduct(p.id, 'site_p2', { angle: 'supply' });
    assert.equal(images.siteImageAssets('site_p1').length, 1);
    assert.equal(images.siteImageAssets('site_p2').length, 1);
    const report = images.variantReport();
    assert.equal(report.crossSiteSimilarPairs, 0);
  } finally {
    fixture.close();
  }
});

test('产品映射、关键词部署与生成器图片/规格表/性能门禁', async () => {
  cleanDb();
  const fixture = await startFixtureServer();
  try {
    const p = products.upsertProduct({
      sku: 'VALVE-25', title: 'Hydraulic Valve DN25', category: 'Valves',
      specs: { Material: '316L Stainless', Pressure: '3000 psi' },
      applications: ['Marine', 'Chemical processing'],
      image_urls: ['http://127.0.0.1:8793/img/shaft.png']
    }, 'src_gen');
    const map = products.autoMap({});
    assert.equal(map.mappings, 2);
    const kw = products.deployKeywords('site_p1');
    assert.ok(kw.keywords > 0);
    await images.generateForSite('site_p1', { allowPrivate: true });

    const tpl = BUILTIN_TEMPLATES[0];
    const site = get('SELECT * FROM sites WHERE id=?', ['site_p1']);
    const page = {
      id: 'page_v', site_id: 'site_p1', path: '/products/valve-25', title: 'Hydraulic Valve DN25',
      meta_description: '316L hydraulic valve for marine use', page_type: 'product', product_id: p.id,
      content_json: JSON.stringify({ blocks: [{ h: 'Overview', p: 'Industrial grade valve.' }], faqs: [], links: [] }),
      status: 'approved'
    };
    const out = generateSiteFiles(tpl.config, {}, site, { pages: [page] });
    assert.equal(out.audit.pass, true, out.audit.violations.join('; '));
    const home = out.files.find((f) => f.path === 'index.html').content;
    assert.match(home, /<img src="\/assets\/products\/valve-25-1\.webp"/);
    assert.match(home, /fetchpriority="high"/);
    const detail = out.files.find((f) => f.path === 'products/valve-25/index.html').content;
    assert.match(detail, /<h2>Specifications<\/h2>/);
    assert.match(detail, /316L Stainless/);
    assert.match(detail, /"@type":"Product"/);
    assert.ok(out.files.some((f) => f.path === 'assets/products/valve-25-1.webp' && f.contentType === 'image/webp'));
  } finally {
    fixture.close();
  }
});

function req(urlPath, opts = {}) {
  return fetch(BASE + urlPath, opts).then(async (res) => {
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, headers: res.headers, text, data };
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'server/index.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CLUSTER_ADMIN_PASSWORD: ADMIN_PASSWORD },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('服务启动超时: ' + out)), 12000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes(`http://127.0.0.1:${PORT}`)) { clearTimeout(timer); resolve(child); }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`服务退出 ${code}: ${out}`)); });
  });
}

test('HTTP 端到端：登录、采集源、CSV 导入、映射、配方与图片生成', async () => {
  cleanDb();
  const child = await startServer();
  try {
    const login = await req('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: ADMIN_PASSWORD }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const H = { 'content-type': 'application/json', cookie };

    const ov = await req('/api/products/overview', { headers: H });
    assert.equal(ov.status, 200);
    assert.equal(ov.data.recipes, 2);

    const imp = await req('/api/products/import', { method: 'POST', headers: H, body: JSON.stringify({ csv: 'sku,title,specs\nE2E-1,End To End Part,"Weight: 2 lbs"' }) });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.imported, 1);

    const src = await req('/api/products/sources', { method: 'POST', headers: H, body: JSON.stringify({ name: 'TestCatalog', base_url: 'https://example.com/products' }) });
    assert.equal(src.status, 200);
    assert.ok(src.data.source.id);

    const map = await req('/api/products/map', { method: 'POST', headers: H, body: JSON.stringify({}) });
    assert.equal(map.status, 200);
    assert.equal(map.data.mappings, 2);

    const rec = await req('/api/image-recipes/site_p1', { method: 'PATCH', headers: H, body: JSON.stringify({ bg: '#eef2f5', ratio: '4:3', quality: 72 }) });
    assert.equal(rec.status, 200);
    assert.equal(rec.data.recipe.bg, '#eef2f5');
    assert.equal(rec.data.recipe.version, 2);

    const gen = await req('/api/image-recipes/generate', { method: 'POST', headers: H, body: JSON.stringify({ siteId: 'site_p1' }) });
    assert.equal(gen.status, 200);
    const html = await req('/');
    assert.equal(html.status, 200);
    assert.match(html.text, /data-view="products"/);
  } finally {
    child.kill('SIGTERM');
  }
});
