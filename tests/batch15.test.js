'use strict';

const fs = require('node:fs');
const path = require('node:path');
const TEST_DB = path.join(__dirname, '..', 'data', 'test-batch15.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + suffix, { force: true });
process.env.CLUSTER_DB_PATH = TEST_DB;

const test = require('node:test');
const assert = require('node:assert/strict');
const { run, now, get, all } = require('../server/db');
const pipeline = require('../server/content-pipeline');
const planner = require('../server/keyword-planner');
const docs = require('../server/site-documents');
const factChecker = require('../server/fact-check');
const assets = require('../server/assets');
const mailer = require('../server/mailer');
const leads = require('../server/leads');
const growth = require('../server/growth');
const ai = require('../server/ai');

let seq = 0;
function seedSite(domain = `g15-${++seq}.example.com`) {
  const id = `site_${seq}_${domain.split('.')[0]}`;
  const stamp = now();
  run(`INSERT OR IGNORE INTO accounts (id, name, mode, status, created_at, updated_at)
       VALUES ('acc_g15', 'G15', 'demo', 'active', ?, ?)`, [stamp, stamp]);
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, template_id, lang, status, created_at, updated_at)
       VALUES (?, ?, ?, 'acc_g15', ?, 'manufacturing', 'en', 'pending', ?, ?)`, [id, domain, domain, id, stamp, stamp]);
  return id;
}

async function withFetchMock(fn, handler) {
  const orig = global.fetch;
  global.fetch = handler;
  try { return await fn(); } finally { global.fetch = orig; }
}

test('G8-1 Ahrefs / Semrush / 中文 CSV 表头与千分位数值真实解析', () => {
  const ahrefs = '\uFEFFKeyword,Volume,KD,Intent,Parent topic\n"precision cnc machining","2,400",38,Commercial,CNC\n"custom valve parts",12K,54,Informational,Valves\n"no volume term",,,"","Valves"\n';
  const rows = pipeline.parseKeywordRows(ahrefs);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].keyword, 'precision cnc machining');
  assert.equal(rows[0].volume, 2400);
  assert.equal(rows[0].difficulty, 38);
  assert.equal(rows[0].intent, 'commercial');
  assert.equal(rows[0].cluster, 'CNC');
  assert.equal(rows[1].volume, 12000);
  assert.equal(rows[2].volume, 0, '空搜索量不得伪造');

  const semrush = 'Keyword;Search Volume;KD %;Intent\n"industrial ball valve";"1,800";"KD 42%";Transactional\n';
  const sRows = pipeline.parseKeywordRows(semrush);
  assert.equal(sRows[0].volume, 1800);
  assert.equal(sRows[0].difficulty, 42);
  assert.equal(sRows[0].intent, 'transactional');

  const zh = '关键词,月搜索量,难度,主题\n"安全阀 供应商","1.2M",35,"阀门"\n';
  const zRows = pipeline.parseKeywordRows(zh);
  assert.equal(zRows[0].volume, 1200000);
  assert.equal(zRows[0].cluster, '阀门');
});

test('G8-2 Google Keyword Planner 凭据加密与真实 API 拉取导入', async () => {
  planner.clearCredentials();
  const status = planner.saveCredentials({
    clientId: '123456.apps.googleusercontent.com', clientSecret: 'sec', refreshToken: 'ref',
    developerToken: 'devtok', customerId: '123-456-7890', loginCustomerId: '9876543210'
  });
  assert.equal(status.configured, true);
  assert.equal(status.customerId, '1234567890');

  const siteId = seedSite('gkp.example.com');
  const seen = [];
  const r = await withFetchMock(async () => planner.generateKeywordIdeas({
    seeds: ['industrial valve', 'ball valve'], language: 'de', geoTargetIds: ['2276'], limit: 50
  }), async (url, opts) => {
    if (url.includes('oauth2.googleapis.com')) {
      seen.push({ url, headers: opts.headers, body: String(opts.body) });
      return { ok: true, json: async () => ({ access_token: 'fake-token' }) };
    }
    seen.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    return {
      ok: true,
      json: async () => ({
        results: [
          { text: 'hochdruck kugelhahn', keywordIdeaMetrics: { avgMonthlySearches: '6600', competitionIndex: '58', competition: 'MEDIUM' } },
          { text: 'industrielles ventil', keywordIdeaMetrics: { avgMonthlySearches: '1900', competition: 'LOW' } }
        ]
      })
    };
  });
  assert.equal(seen.length, 2);
  assert.match(seen[1].url, /googleads\.googleapis\.com\/v18\/customers\/1234567890:generateKeywordIdeas/);
  assert.equal(seen[1].headers['developer-token'], 'devtok');
  assert.equal(seen[1].headers['login-customer-id'], '9876543210');
  assert.equal(seen[1].body.keywordSeed.keywords.length, 2);
  assert.equal(seen[1].body.geoTargetConstants[0], 'geoTargetConstants/2276');
  assert.equal(r.rows[0].volume, 6600);
  assert.equal(r.rows[0].difficulty, 58);
  assert.equal(r.rows[1].difficulty, 20);

  const imp = pipeline.importKeywords(siteId, r.rows, { metricsSource: 'verified' });
  assert.equal(imp.inserted, 2);
  planner.clearCredentials();
  assert.equal(planner.credentialsStatus().configured, false);
});

test('G8-3 人工上传资料进入事实白名单、主题排序与 AI 深度提示词', async () => {
  const siteId = seedSite('docs.example.com');
  const doc = docs.upsertDocument(siteId, {
    title: 'Valve Inspection Dossier', category: 'spec', fileName: 'dossier.txt',
    text: [
      'Test Pressure: 24 MPa',
      'Body Material: Duplex 2205',
      'Hydrostatic hold duration: 30 minutes per batch under EN 10204 3.1.',
      'Seat leakage acceptance is recorded at both ambient and elevated temperature against the signed drawing.'
    ].join('\n\n')
  });
  const facts = docs.extractDocumentFacts(doc.content_text, 'document.spec');
  assert.ok(facts.some((f) => f.value.includes('24 MPa')));
  const allowed = factChecker.allowedSet(siteId);
  assert.equal(allowed.measurements.has('24mpa'), true, '上传资料中的数值必须进入对账白名单');

  const a = { title: 'high pressure valve specifications', path: '/specs', site_id: siteId };
  const b = { title: 'packaging carton logistics', path: '/cartons', site_id: siteId };
  const pool = [
    { value: '24 MPa hydrostatic shell test', source: 'document.spec.L1' },
    { value: 'corrugated carton edge crush 12 kN', source: 'document.spec.L2' }
  ];
  const ra = pipeline.rankFactsForPage(pool, a, ['Pressure test'], 'k1');
  const rb = pipeline.rankFactsForPage(pool, b, ['Carton packaging'], 'k2');
  assert.match(ra[0].value, /24 MPa/);
  assert.match(rb[0].value, /carton/);

  // AI 路径注入上传资料摘录并使用 6000 token 预算
  await pipeline.importKeywords(siteId, [{ keyword: 'high pressure valve specifications', volume: 2400, metrics_source: 'verified', page_type: 'pillar', cluster: 'valves' }]);
  await pipeline.buildSitemap(siteId, { maxPages: 2 });
  const page = get("SELECT * FROM pages WHERE site_id=? AND path<>'/'", [siteId]);
  ai.saveProvider({ id: 'mock_text', name: 'Mock', kind: 'text', vendor: 'openai-compatible', baseUrl: 'https://mock.local/v1', model: 'mock', apiKey: 'k', status: 'active', isDefault: true });
  let captured = null;
  const origFetch = global.fetch;
  global.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    captured = { url, body };
    const payload = JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        blocks: [
          { h: 'Pressure test', p: 'The shell is held at 24 MPa for 30 minutes under EN 10204 3.1 and the gauge reading is logged against the batch number.' },
          { h: 'Material traceability', p: 'Duplex 2205 heat numbers are reconciled with the mill certificate and the signed purchase order before machining starts.' },
          { h: 'Acceptance criteria', p: 'Seat leakage acceptance is recorded at ambient and elevated temperature against the confirmed drawing.' }
        ],
        faqs: [{ q: 'What test pressure is used?', a: 'Each shell is held at 24 MPa for 30 minutes under EN 10204 3.1.' }]
      }) } }]
    });
    return { ok: true, text: async () => payload, json: async () => JSON.parse(payload) };
  };
  try {
    const d = await pipeline.draftPage(page.id, { useAi: true });
    assert.equal(d.engine, 'ai');
    assert.ok(captured.body.max_tokens >= 6000, 'AI 深度正文需 6000 token 预算');
    assert.match(captured.body.messages[1].content, /Uploaded document excerpts/);
    assert.match(captured.body.messages[1].content, /Hydrostatic hold duration/);
  } finally { global.fetch = origFetch; ai.deleteProvider('mock_text'); }
});

test('G8-4 跨站深度审计拦截不同主体下的产品/图片/资料复用', () => {
  const s1 = seedSite('brand-a.example.com');
  const s2 = seedSite('brand-b.example.com');
  run("INSERT INTO site_entities (site_id, legal_name, registration_no, phone, email, address, cert_numbers_json, created_at, updated_at) VALUES (?,'Alpha GmbH', 'HRB-1', '+49 1', 'a@alpha.example', 'Street 1', '[]', ?, ?)", [s1, now(), now()]);
  run("INSERT INTO site_entities (site_id, legal_name, registration_no, phone, email, address, cert_numbers_json, created_at, updated_at) VALUES (?,'Beta GmbH', 'HRB-2', '+49 2', 'b@beta.example', 'Street 2', '[]', ?, ?)", [s2, now(), now()]);
  run("INSERT INTO products (id, sku, title, summary, specs_json, applications_json, certifications_json, created_at, updated_at) VALUES ('p_shared','SKU-COMMON','Shared Valve','', '{\"Pressure\":\"16 MPa\"}', '[]', '[]', ?, ?)", [now(), now()]);
  run("INSERT INTO product_site_map (site_id, product_id, status, created_at, updated_at) VALUES (?,?, 'approved', ?, ?)", [s1, 'p_shared', now(), now()]);
  run("INSERT INTO product_site_map (site_id, product_id, status, created_at, updated_at) VALUES (?,?, 'approved', ?, ?)", [s2, 'p_shared', now(), now()]);
  run("INSERT INTO product_images (id, product_id, site_id, recipe_id, phash, status, created_at, updated_at) VALUES ('i1','p_shared',?,'r','abcdef1234567890','ready',?,?)", [s1, now(), now()]);
  run("INSERT INTO product_images (id, product_id, site_id, recipe_id, phash, status, created_at, updated_at) VALUES ('i2','p_shared',?,'r','abcdef1234567890','ready',?,?)", [s2, now(), now()]);
  const para = 'Every production batch is pressure tested to the documented hold duration and the dimensional readings are archived against the heat number for later reconciliation with the shipment.';
  docs.upsertDocument(s1, { title: 'A Quality', category: 'quality', text: para });
  docs.upsertDocument(s2, { title: 'B Quality', category: 'quality', text: para });

  const a = assets.auditCrossSiteAssets();
  assert.equal(a.passed, false);
  assert.ok(a.risks.some((r) => r.dimension === 'products' && r.level === 'critical'));
  assert.ok(a.risks.some((r) => r.dimension === 'images' && r.level === 'critical'));
  assert.ok(a.risks.some((r) => r.dimension === 'documents' && r.level === 'critical'));
});

test('G8-5 询盘按域名投递 sales@domain 并抄送统一邮箱', async () => {
  const s1 = seedSite('abc.example.com');
  const s2 = seedSite('xyz.example.com');
  assert.equal(mailer.resolveLeadEmail(s1), 'sales@abc.example.com');
  assert.equal(mailer.resolveLeadEmail(s2), 'sales@xyz.example.com');
  run("UPDATE sites SET lead_email=? WHERE id=?", ['inquiry@abc.example.com', s1]);
  assert.equal(mailer.resolveLeadEmail(s1), 'inquiry@abc.example.com');

  mailer.saveConfig({ mode: 'webhook', ccEmail: 'central@group.example.com', webhookUrl: 'https://mail.example.com/send' });
  const sent = [];
  const lead = leads.capture({ domain: 'xyz.example.com', company: 'Acme', email: 'buyer@acme.example', message: 'Need 5000 valves' }, { ip: '1.2.3.4' });
  assert.equal(lead.ok, true);
  const res = await withFetchMock(async () => mailer.notifyLead(lead.lead), async (url, opts) => {
    sent.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200 };
  });
  assert.equal(res.status, 'sent');
  assert.equal(res.to, 'sales@xyz.example.com');
  assert.equal(res.cc, 'central@group.example.com');
  assert.equal(sent[0].body.to, 'sales@xyz.example.com');
  assert.match(sent[0].body.subject, /xyz\.example\.com/);
  assert.equal(get('SELECT COUNT(*) n FROM lead_notifications WHERE lead_id=?', [lead.lead.id]).n, 1);
  // 幂等：重复调用不重复发信
  const again = await mailer.notifyLead(lead.lead);
  assert.equal(again.skipped, true);
  mailer.saveConfig({ mode: 'off' });
});

test('G8-6 GSC 查询分页截断可见、抓取错误接口失败不静默为 0', async () => {
  const siteId = seedSite('gsc.example.com');
  const first = Array.from({ length: 25000 }, (_, i) => ({
    keys: [`kw ${i}`, `/p${i}`], impressions: 100, clicks: 2, ctr: 0.02, position: 8
  }));
  const second = [{ keys: ['tail kw', '/tail'], impressions: 50, clicks: 1, ctr: 0.02, position: 9 }];
  const calls = [];
  await withFetchMock(async () => growth.syncGscGrowth(siteId, { days: 14, accessToken: 't', cred: { clientId: 'c', refreshToken: 'r' } }), async (url, opts) => {
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('searchAnalytics/query')) {
      const qCalls = calls.filter((c) => c.url.includes('searchAnalytics/query') && c.body?.dimensions?.includes('query'));
      const startRow = qCalls.length - 1;
      return { ok: true, json: async () => ({ rows: startRow === 0 ? first : second }) };
    }
    if (url.includes('/sitemaps')) return { ok: true, json: async () => ({ sitemap: [{ path: '/sitemap.xml', contents: { submitted: 800, indexed: 600 }, status: 'success' }] }) };
    if (url.includes('urlCrawlErrorsCounts')) return { ok: false, status: 404 };
    return { ok: true, json: async () => ({ rows: [] }) };
  });
  const qCalls = calls.filter((c) => c.url.includes('searchAnalytics/query') && c.body?.dimensions?.includes('query'));
  assert.equal(qCalls.length, 2);
  assert.equal(qCalls[0].body.startRow, 0);
  assert.equal(qCalls[1].body.startRow, 25000);
  const cov = growth.indexCoverage(siteId);
  assert.equal(cov.queryPages, 2);
  assert.equal(cov.crawlErrors, null, '抓取错误接口不可用时不得静默显示 0');
  assert.match(cov.crawlErrorsError, /404/);
  assert.equal(cov.coveragePct, 75);
});
