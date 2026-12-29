'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch7.db');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { all, get, run, BUILTIN_TEMPLATES } = require('../server/db');
const evidence = require('../server/evidence');
const products = require('../server/products');
const factChecker = require('../server/fact-check');
const pipeline = require('../server/content-pipeline');
const images = require('../server/image-recipes');
const { generateSiteFiles } = require('../server/site-generator');
const { generateProfile, SKELETONS } = require('../server/design');
const i18n = require('../server/i18n');
const { seedTechDocuments } = require('./doc-fixtures');

const PORT = 8798;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch7-test-pass';

function cleanDb() {
  for (const t of ['fingerprints', 'gsc_metrics', 'leads', 'evidence_items', 'site_entities', 'product_images', 'product_site_map', 'products', 'product_sources',
    'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs', 'ai_providers', 'image_recipes', 'site_documents']) {
    run(`DELETE FROM ${t}`);
  }
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_b7','B7','demo','active',20,50000,?,?)", [stamp, stamp]);
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, template_id, lang, status, onboarding_status, created_at, updated_at)
       VALUES ('site_b7','Nordic Valve','nordic-valve.de','acc_b7','nordic-valve','manufacturing','de','pending','registered',?,?)`, [stamp, stamp]);
}

async function req(urlPath, opts = {}) {
  const res = await fetch(BASE + urlPath, opts);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, data };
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

function seedEvidence() {
  const entity = evidence.upsertEntity('site_b7', {
    legal_name: 'Nordic Valve GmbH', registration_no: 'HRB-123456',
    address: 'Industriestrasse 12, Düsseldorf', phone: '+49 211 8000 000',
    email: 'sales@nordic-valve.de', year_established: '2008',
    factory_area: '12,000 m²', employees: '180', export_markets: 'DACH, Benelux',
    cert_numbers: ['ISO 9001:2015', 'TUV-2024-88421']
  });
  const items = [
    { kind: 'factory', title: 'Werk Düsseldorf', slug: 'werk-duesseldorf', summary: 'Eigene Fertigung mit 12,000 m²',
      body: 'Die Fertigung deckt Drehen, Fräsen und Montage ab.\n\nPrüfstände gewährleisten die Abnahme nach Zeichnung.',
      facts: [{ label: 'Werkfläche', value: '12,000 m²', source: 'Werkdokument' }, { label: 'Mitarbeiter', value: '180', source: 'Personalakte' }] },
    { kind: 'quality', title: 'Qualitätssicherung', slug: 'qualitaetssicherung', summary: 'Eingangs- und Endprüfung',
      body: 'Jede Charge wird nach ISO 9001:2015 geprüft.',
      facts: [{ label: 'Standard', value: 'ISO 9001:2015', source: 'Zertifikat' }] },
    { kind: 'certification', title: 'Zertifikate', slug: 'zertifikate', summary: 'Nachweise und Prüfberichte',
      body: 'Zertifikat TUV-2024-88421 liegt vor.',
      facts: [{ label: 'Zertifikat', value: 'TUV-2024-88421', source: 'TÜV' }] },
    { kind: 'case_study', title: 'Referenzfalleedback', slug: 'referenzfall', summary: 'Ventile für Chemieanlage',
      body: 'Lieferung von 2500 Einheiten mit 16 MPa Prüfdruck.',
      facts: [{ label: 'Prüfdruck', value: '16 MPa', source: 'Abnahmebericht' }] },
    { kind: 'author', title: 'Technisches Team', slug: 'team', summary: 'Verantwortliche Ingenieure',
      body: 'Dipl.-Ing. M. Weber verantwortet die technische Freigabe.',
      facts: [{ label: 'Gründung', value: '2008', source: 'Handelsregister' }] }
  ].map((x) => evidence.upsertEvidence('site_b7', x));
  return { entity, items };
}

test('E-E-A-T：独立主体、五类证据页、入口链接、sitemap 与性能门禁', () => {
  cleanDb();
  const { entity, items } = seedEvidence();
  assert.equal(entity.legal_name, 'Nordic Valve GmbH');
  assert.equal(items.length, 5);
  const site = get('SELECT * FROM sites WHERE id=?', ['site_b7']);
  const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'manufacturing');
  const built = generateSiteFiles(tpl.config, {}, site, { profile: generateProfile(site) });
  const paths = built.files.filter((f) => f.path.endsWith('index.html')).map((f) => f.path);
  for (const p of ['/factory', '/quality', '/certifications', '/cases', '/authors', '/evidence']) {
    assert.ok(built.files.some((f) => f.path === p.replace(/^\//, '') + '/index.html'), `缺少证据页 ${p}`);
  }
  const factory = built.files.find((f) => f.path === 'factory/index.html').content;
  assert.ok(factory.includes('Nordic Valve GmbH'));
  assert.ok(factory.includes('HRB-123456'));
  assert.ok(factory.includes('12,000 m²'));
  assert.ok(factory.includes('ISO 9001:2015'));
  assert.ok(factory.includes('application/ld+json'));
  assert.ok(factory.includes('"legalName":"Nordic Valve GmbH"'));
  const home = built.files.find((f) => f.path === 'index.html').content;
  assert.ok(home.includes('href="/evidence"'));
  const sitemap = built.files.find((f) => f.path === 'sitemap-1.xml').content;
  for (const p of ['/factory', '/quality', '/certifications', '/cases', '/authors', '/evidence']) {
    assert.ok(sitemap.includes(`https://nordic-valve.de${p}<`), `sitemap 缺少 ${p}`);
  }
  assert.equal(built.audit.pass, true, built.audit.violations.join(';'));
  assert.equal(built.audit.jsBytes, 0);

  // 10 语种 × 6 骨架 + 证据页全部通过性能门禁
  const stamp = new Date().toISOString();
  let maxBytes = 0, fail = 0;
  for (const l of i18n.LANGUAGES) {
    const sid = 'site_b7_' + l.code;
    run("INSERT OR IGNORE INTO sites (id,name,domain,account_id,project_name,template_id,lang,status,onboarding_status,created_at,updated_at) VALUES (?,?,?,'acc_b7',?,'manufacturing',?,'pending','registered',?,?)",
      [sid, l.name, l.code + '-valve.com', sid, l.code, stamp, stamp]);
    const s = get('SELECT * FROM sites WHERE id=?', [sid]);
    evidence.upsertEntity(sid, { legal_name: l.name + ' Valve GmbH', registration_no: 'HRB-123456', address: 'Industriestrasse 12, Düsseldorf' });
    evidence.upsertEvidence(sid, { kind: 'factory', title: 'Werk', slug: 'werk', summary: 'Fertigung',
      body: 'Eigene Fertigung mit 12,000 m² Fläche und 180 Mitarbeitern.', facts: [{ label: 'Fläche', value: '12,000 m²' }] });
    for (const sk of Object.keys(SKELETONS)) {
      const { audit } = generateSiteFiles(tpl.config, {}, s, { profile: generateProfile(s, { skeleton: sk }) });
      maxBytes = Math.max(maxBytes, audit.homeBytes);
      if (!audit.pass) fail++;
    }
  }
  assert.equal(fail, 0, `60 组语种骨架存在 ${fail} 组性能门禁失败`);
  assert.ok(maxBytes <= 13312, `最大首页 ${maxBytes} B 超预算`);
});

test('事实核验：密度、编造标准号/证书号/规格数值硬拦截与本地初稿注入', async () => {
  cleanDb();
  seedEvidence();
  const okText = 'Wir fertigen Ventile nach ISO 9001:2015. Prüfdruck 16 MPa, Werkfläche 12,000 m², Zertifikat TUV-2024-88421, 180 Mitarbeiter, 2500 Einheiten.';
  const ok = factChecker.checkFacts({ siteId: 'site_b7', pageType: 'article', text: okText });
  assert.equal(ok.passed, true, JSON.stringify(ok.warnings));
  assert.ok(ok.per100Words >= 1.0);

  const fakeStd = factChecker.checkFacts({ siteId: 'site_b7', pageType: 'article', text: okText + ' Zusätzlich nach ASTM A276 und DIN 933 gefertigt.' });
  assert.equal(fakeStd.passed, false);
  assert.ok(fakeStd.unverifiedStandards.includes('ASTM A276') || fakeStd.unverifiedStandards.length >= 1);

  const fakeCert = factChecker.checkFacts({ siteId: 'site_b7', pageType: 'article', text: okText + ' Report No. SGS-99887766 liegt vor.' });
  assert.equal(fakeCert.passed, false);
  assert.ok(fakeCert.unverifiedCerts.length >= 1);

  const fluff = factChecker.checkFacts({ siteId: 'site_b7', pageType: 'article',
    text: 'We provide high quality competitive solutions for global buyers with excellent service and trusted partnerships across many industries worldwide.' });
  assert.equal(fluff.passed, false);
  assert.ok(fluff.warnings.some((w) => w.includes('事实密度')));

  // 无主数据站点不因密度硬拦，但编造标准号仍会被拦（一旦有任何事实来源）
  assert.equal(factChecker.factDensity('Material 316L, 16 MPa, 12 mm, ISO 9001:2015, 180 pcs, 2500 sets.').passed, true);

  // 内容管线集成：英语站本地初稿应注入真实事实并通过核验（德语站需 AI Key）
  const stamp = new Date().toISOString();
  run("INSERT INTO sites (id,name,domain,account_id,project_name,template_id,lang,status,onboarding_status,created_at,updated_at) VALUES ('site_b7_en','Nordic Valve','nordic-valve.com','acc_b7','nordic-valve-en','manufacturing','en','pending','registered',?,?)", [stamp, stamp]);
  evidence.upsertEntity('site_b7_en', {
    legal_name: 'Nordic Valve GmbH', registration_no: 'HRB-123456', factory_area: '12,000 m²',
    address: 'Hafenstrasse 8, Hamburg, Germany', phone: '+49 40 5550188', email: 'export@nordic-valve.example',
    year_established: '1998', export_markets: 'Europe, Middle East, North America',
    employees: '180', cert_numbers: ['ISO 9001:2015', 'TUV-2024-88421']
  });
  evidence.upsertEvidence('site_b7_en', { kind: 'quality', title: 'Quality Control', slug: 'quality',
    summary: 'Pressure and dimensional inspection records archived for every production batch.',
    body: 'Every batch is pressure tested at 16 MPa under ISO 9001:2015 before release. Dimensional readings, material certificates and the responsible production line are linked to the batch number so that buyers can reconcile each shipment with its inspection report.',
    facts: [
      { label: 'Test Pressure', value: '16 MPa' }, { label: 'Standard', value: 'ISO 9001:2015' },
      { label: 'Tolerance', value: '+/-0.02 mm' }, { label: 'Sampling', value: 'AQL 1.0' },
      { label: 'Traceability', value: 'batch-level QC record' }, { label: 'Lead Time', value: '21 days' }
    ] });
  for (let i = 1; i <= 4; i++) {
    const prod = products.upsertProduct({
      sku: `NV-VALVE-${i}`, title: `Nordic Industrial Valve Series ${i}`,
      specs: { Pressure: `${10 + i * 5} MPa`, Material: ['316L', '4140', '6061-T6', 'brass'][i - 1],
        Diameter: `${50 + i * 15} mm`, Tolerance: '+/-0.02 mm', Weight: `${2 + i} kg` },
      moq: `${i * 20} pcs`, lead_time: `${15 + i} days`, certifications: ['ISO 9001:2015'],
      applications: ['construction', 'food processing', 'aerospace']
    }, 'src_b7');
    if (prod) products.mapProduct(prod.id, 'site_b7_en');
  }
  seedTechDocuments('site_b7_en', 'NV');
  const kw = await pipeline.expandKeywords('site_b7_en', { targetCount: 8, useAi: false });
  assert.ok(kw.inserted >= 8);
  const sm = await pipeline.buildSitemap('site_b7_en', { maxPages: 10 });
  assert.ok(sm.created >= 8);
  const draft = await pipeline.draftBatch('site_b7_en', { limit: 8, useAi: false });
  assert.ok(draft.passed >= 2, `本地初稿通过 ${draft.passed}/${draft.attempted}`);
  assert.ok(draft.failed >= 1, '90 分门禁必须拦截重复页');
  assert.ok(draft.results.some((r) => r.factCheck && r.factCheck.hasSource === true && r.factCheck.passed === true));
});

test('图片场景与角度：10 套确定性配方产生不同感知哈希，跨站撞图为 0', async () => {
  cleanDb();
  const src = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 180, g: 120, b: 60, alpha: 1 } } })
    .composite([{ input: Buffer.from('<svg width="600" height="600"><rect x="180" y="180" width="240" height="240" fill="#334155"/></svg>') }])
    .png().toBuffer();
  const hashes = [];
  for (let i = 0; i < images.RECIPE_POOL.length; i++) {
    const recipe = { ...images.RECIPE_POOL[i], max_width: 800 };
    const v = await images.renderVariant(src, recipe);
    assert.equal(v.width, 800);
    assert.ok(v.bytes > 500 && v.bytes < 120000);
    assert.ok(v.buffer.subarray(0, 4).toString('ascii').includes('RIFF'));
    hashes.push(await images.perceptualHash(v.buffer));
  }
  let minDist = 64;
  for (let i = 0; i < hashes.length; i++) {
    for (let j = i + 1; j < hashes.length; j++) {
      minDist = Math.min(minDist, images.hammingDistance(hashes[i], hashes[j]));
    }
  }
  assert.ok(minDist > 3, `最小 pHash 距离仅 ${minDist}，场景/角度变体区分不足`);
  assert.equal((await images.renderVariant(src, { ...images.RECIPE_POOL[1], angle_deg: 2 })).width, 800);
});

test('HTTP 端到端：主体与证据 CRUD、事实核验扫描、场景配方接口与证据页预览', async () => {
  cleanDb();
  let child;
  try {
    child = await startServer();
    const login = await req('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: ADMIN_PASSWORD }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const H = { 'Content-Type': 'application/json', Cookie: cookie };

    const ent = await req('/api/sites/site_b7/entity', { method: 'PATCH', headers: H, body: JSON.stringify({ legal_name: 'Nordic Valve GmbH', registration_no: 'HRB-123456', address: 'Industriestrasse 12', cert_numbers: 'ISO 9001:2015; TUV-2024-88421' }) });
    assert.equal(ent.status, 200);
    assert.equal(ent.data.entity.legal_name, 'Nordic Valve GmbH');
    assert.equal(ent.data.entity.cert_numbers.length, 2);

    const ev = await req('/api/sites/site_b7/evidence', { method: 'POST', headers: H, body: JSON.stringify({ kind: 'factory', title: 'Werk Düsseldorf', slug: 'werk', summary: '12,000 m² Fertigung', body: 'Eigene Fertigung.', facts: [{ label: 'Fläche', value: '12,000 m²' }] }) });
    assert.equal(ev.status, 201);
    assert.equal(ev.data.item.facts.length, 1);
    const evId = ev.data.item.id;

    const ov = await req('/api/evidence/overview', { headers: H });
    assert.equal(ov.data.totalItems, 1);
    assert.equal(ov.data.entityCount, 1);
    const recipes = await req('/api/image-recipes', { headers: H });
    assert.ok(recipes.data.scenes.includes('workshop'));
    assert.ok(recipes.data.cameras.includes('closeup'));
    assert.ok(recipes.data.pool.every((r) => r.scene && r.camera));

    const preview = await req('/api/sites/site_b7/preview?page=/factory', { headers: H });
    assert.equal(preview.status, 200);
    assert.ok(preview.text.includes('Werk Düsseldorf'));
    assert.ok(preview.text.includes('HRB-123456'));

    const fc = await req('/api/sites/site_b7/fact-check', { method: 'POST', headers: H, body: '{}' });
    assert.equal(fc.status, 200);
    const del = await req(`/api/evidence/${evId}`, { method: 'DELETE', headers: H });
    assert.equal(del.data.ok, true);
    const after = await req('/api/sites/site_b7/evidence', { headers: H });
    assert.equal(after.data.items.length, 0);
  } finally {
    if (child) child.kill('SIGTERM');
  }
});
