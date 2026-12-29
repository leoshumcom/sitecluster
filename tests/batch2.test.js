'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch2.db');
const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all, get, run } = require('../server/db');
const { SKELETONS, generateProfile, getActiveProfile, renderProfileCss } = require('../server/design');
const { simHash, hamming, structureHash, compareHtml, checkPage, storeFingerprint } = require('../server/similarity');
const { generateSiteFiles, auditFiles } = require('../server/site-generator');
const pipeline = require('../server/content-pipeline');
const evidence = require('../server/evidence');
const products = require('../server/products');
const gsc = require('../server/gsc');
const ai = require('../server/ai');
const { seedTechDocuments } = require('./doc-fixtures');

function cleanDb() {
  for (const t of ['fingerprints', 'gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs', 'site_entities', 'evidence_items', 'products', 'product_site_map', 'product_sources', 'product_images', 'site_documents']) run(`DELETE FROM ${t}`);
  run("DELETE FROM settings WHERE key LIKE 'ai_%'");
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_t','Test','demo','active',20,50000,?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, created_at, updated_at) VALUES ('site_t','TestBrand','test-brand.com','acc_t','test-brand','manufacturing','pending',?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, created_at, updated_at) VALUES ('site_o','OtherBrand','other-brand.com','acc_t','other-brand','manufacturing','pending',?,?)", [stamp, stamp]);
  evidence.upsertEntity('site_t', { legal_name: 'TestBrand Industrial GmbH', registration_no: 'HRB-99881',
    address: 'Industriestrasse 12, Stuttgart, Germany', phone: '+49 711 5550190', email: 'sales@testbrand.example',
    year_established: '2004', factory_area: '12,000 m2', employees: '120', export_markets: 'EU, North America, Asia',
    cert_numbers: ['ISO 9001:2015'] });
  evidence.upsertEvidence('site_t', { kind: 'quality', title: 'Factory Test Procedure', slug: 'factory-test',
    summary: 'Incoming material, in-process and pre-shipment inspection records archived per batch.',
    body: 'Every production batch is checked against the confirmed drawing before shipment. Inspection records link material certificates, dimensional readings and pressure test results to the batch number and responsible production line. Customers can request the complete report with the shipment documents.',
    facts: [
      { label: 'Test Pressure', value: '16 MPa' }, { label: 'Tolerance', value: '+/-0.02 mm' },
      { label: 'Inspection Standard', value: 'ISO 9001:2015' }, { label: 'Sampling', value: 'AQL 1.0' },
      { label: 'Traceability', value: 'batch-level QC record' }, { label: 'Lead Time', value: '18 days' }
    ] });
  const p1 = products.upsertProduct({ sku: 'TB-CNC-100', title: 'Precision CNC Machined Housing',
    specs: { Tolerance: '+/-0.02 mm', Material: '6061-T6', Pressure: '16 MPa', Surface: 'Ra 1.6 um', Diameter: '120 mm' },
    moq: '50 pcs', lead_time: '18 days', certifications: ['ISO 9001:2015'], applications: ['aerospace', 'medical device'] }, 'src_b2');
  const p2 = products.upsertProduct({ sku: 'TB-CNC-200', title: 'Stainless Steel Valve Body',
    specs: { Tolerance: '+/-0.01 mm', Material: '316L', Pressure: '25 MPa', Weight: '4.2 kg', Diameter: '85 mm' },
    moq: '100 pcs', lead_time: '21 days', certifications: ['ISO 9001:2015'], applications: ['food processing', 'construction'] }, 'src_b2');
  const seeded = [p1, p2].filter(Boolean);
  for (let i = 3; i <= 10; i++) {
    const p = products.upsertProduct({
      sku: `TB-CNC-${i}00`, title: `Precision CNC Component Series ${i}`,
      specs: { Tolerance: `+/-0.0${i} mm`, Material: ['6061-T6', '316L', '4140', 'Ti-6Al-4V'][i % 4],
        Pressure: `${10 + i} MPa`, Diameter: `${60 + i * 7} mm`, Finish: `Ra ${i / 10} um` },
      moq: `${i * 25} pcs`, lead_time: `${14 + i} days`, certifications: ['ISO 9001:2015'],
      applications: ['aerospace', 'medical device', 'robotics', 'renewable energy']
    }, 'src_b2');
    if (p) seeded.push(p);
  }
  for (const p of seeded) products.mapProduct(p.id, 'site_t');
  seedTechDocuments('site_t', 'TB');
}

test('独立设计骨架：六套产出互不相同且无平台标记', () => {
  cleanDb();
  const site = get('SELECT * FROM sites WHERE id=?', ['site_t']);
  const outputs = new Set();
  const prefixes = new Set();
  const skeletons = new Set();
  for (const key of Object.keys(SKELETONS)) {
    const p = generateProfile(site, { salt: key, skeleton: key });
    assert.equal(p.skeleton, key);
    skeletons.add(p.skeleton);
    prefixes.add(p.components.classPrefix);
    const { files } = generateSiteFiles({}, {}, site, { profile: p });
    const html = files.find((f) => f.path === 'index.html').content;
    outputs.add(html);
    assert.doesNotMatch(html, /SiteCluster|generator|Built with/i);
    assert.ok(Buffer.byteLength(html) < 13312);
    assert.ok(Buffer.byteLength(renderProfileCss(p)) < 4096);
  }
  assert.equal(outputs.size, 6);
  assert.equal(prefixes.size, 6);
  assert.equal(skeletons.size, 6);
});

test('双层相似度：SimHash、结构指纹、跨站与站内检测', () => {
  cleanDb();
  const a = '<html><body><h1>CNC Machining Supplier</h1><p>Precision parts for automotive OEMs with ISO 9001.</p></body></html>';
  const b = '<html><body><h1>CNC Machining Supplier</h1><p>Precision parts for automotive OEMs with ISO 9001.</p></body></html>';
  const c = '<html><body><section><div><span>Freight forwarding and overseas warehouse solutions for B2B shippers.</span></div></section></body></html>';
  assert.equal(hamming(simHash(a), simHash(b)), 0);
  assert.equal(structureHash(a), structureHash(b));
  assert.notEqual(structureHash(a), structureHash(c));
  assert.ok(compareHtml(a, b).score > 0.99);
  assert.ok(compareHtml(a, c).score < 0.4);
  storeFingerprint({ siteId: 'site_o', scope: 'site', html: a });
  const cross = checkPage({ siteId: 'site_t', html: a });
  assert.equal(cross.crossPass, false);
  assert.equal(cross.crossSite.siteId, 'site_o');
  storeFingerprint({ siteId: 'site_t', pageId: 'pg_1', scope: 'page', html: b });
  const intra = checkPage({ siteId: 'site_t', pageId: 'pg_2', html: b });
  assert.equal(intra.intraPass, false);
});

test('内容管线：扩词 → 站点地图 → 初稿 → 审核 → 多页生成与性能门禁', async () => {
  cleanDb();
  const e = await pipeline.expandKeywords('site_t', { seed: 'CNC machining parts', language: 'en', targetCount: 20, useAi: false });
  assert.equal(e.engine, 'local');
  assert.equal(e.inserted, 20);
  const s = await pipeline.buildSitemap('site_t', { maxPages: 20 });
  assert.equal(s.created, 20);
  const pages = all('SELECT * FROM pages WHERE site_id=?', ['site_t']);
  assert.equal(pages.length, 21); // 首页 + 20 页
  const d = await pipeline.draftBatch('site_t', { limit: 20, useAi: false });
  // 主题相关事实池扩容后产能提升，但 90 分门禁不得放水：所有通过页必须真实达到 90 分
  assert.ok(d.passed >= 16, `本地引擎初稿通过率过低: ${d.passed}/${d.attempted}`);
  assert.ok(d.results.filter((r) => r.status === 'review').every((r) => r.quality?.score >= 90), '通过页必须达到 90 分门禁');
  const r = pipeline.reviewPages('site_t', { action: 'publish' });
  assert.ok(r.changed >= 15);
  assert.equal(get('SELECT page_count FROM sites WHERE id=?', ['site_t']).page_count, r.changed);

  const site = get('SELECT * FROM sites WHERE id=?', ['site_t']);
  const approved = all("SELECT * FROM pages WHERE site_id=? AND status='published'", ['site_t']);
  const out = generateSiteFiles({}, {}, site, { pages: approved });
  assert.equal(out.audit.pass, true);
  assert.equal(out.audit.jsBytes, 0);
  assert.ok(out.audit.homeBytes < 13312);
  assert.ok(out.audit.cssBytes < 4096);
  assert.ok(out.files.some((f) => f.path === 'sitemap.xml'));
  assert.ok(out.files.some((f) => f.path === 'sitemap-1.xml'));
  assert.ok(out.files.length > approved.length);
  const one = out.files.find((f) => f.path.endsWith('.html') && f.path !== 'index.html');
  assert.match(one.content, /application\/ld\+json/);
  assert.match(one.content, /BreadcrumbList/);
  assert.match(one.content, /<h2>/);
  assert.match(one.content, /来源：/, '本地引擎正文必须带已核验来源');
  assert.ok(one.content.length > 4000, '详情页应包含真实正文内容');
});

test('性能门禁能拦截超限 HTML 与外部 JS', () => {
  cleanDb();
  const p = generateProfile(get('SELECT * FROM sites WHERE id=?', ['site_t']));
  const bad = auditFiles([{ path: 'index.html', content: 'x'.repeat(14000) }, { path: 'app.js', content: 'alert(1)' }], [{ path: '/', bytes: 14000 }], p);
  assert.equal(bad.pass, false);
  assert.ok(bad.violations.some((v) => v.includes('13312')));
  assert.ok(bad.violations.some((v) => v.includes('JS')));
});

test('GSC 导入与按簇诊断生成动作', () => {
  cleanDb();
  const rows = [
    { date: '2026-12-18', page_path: '/cnc-guide', impressions: 3000, clicks: 12, ctr: 0.004, position: 11.2 },
    { date: '2026-12-19', page_path: '/cnc-guide', impressions: 3200, clicks: 14, ctr: 0.0044, position: 10.8 },
    { date: '2026-12-19', page_path: '/zero-page', impressions: 10, clicks: 0, ctr: 0, position: 60 }
  ];
  const imp = gsc.importMetrics('site_t', rows);
  assert.equal(imp.imported, 3);
  const d = gsc.diagnose('site_t', { windowDays: 30 });
  assert.equal(d.summary.impressions, 6210);
  assert.equal(d.summary.clicks, 26);
  assert.ok(d.actions.some((a) => a.type === 'rewrite_title'));
  assert.ok(d.actions.some((a) => a.type === 'rebuild_or_prune'));
  assert.ok(d.clusters.length >= 1);
});

test('AI 供应商加密存储、路由与本地回退判定', () => {
  cleanDb();
  const p = ai.saveProvider({ id: 'deepseek', apiKey: 'sk-test-abcdefghijklmnop', model: 'deepseek-chat', isDefault: true });
  assert.equal(p.has_key, true);
  assert.equal(p.key_masked.includes('abcdefghijkl'), false);
  assert.equal(ai.hasConfiguredProvider(), true);
  ai.setRoutes({ expand: 'deepseek', draft: '' });
  assert.equal(ai.resolveProvider('expand').id, 'deepseek');
  const raw = get('SELECT api_key_enc FROM ai_providers WHERE id=?', ['deepseek']);
  assert.notEqual(raw.api_key_enc, 'sk-test-abcdefghijklmnop');
  ai.deleteProvider('deepseek');
});

test.after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.CLUSTER_DB_PATH + suffix); } catch {}
  }
});
