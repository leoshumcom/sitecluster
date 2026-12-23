'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch6.db');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all, get, run } = require('../server/db');
const i18n = require('../server/i18n');
const { generateSiteFiles, mergeConfig, L } = require('../server/site-generator');
const pipeline = require('../server/content-pipeline');
const { generateProfile, SKELETONS } = require('../server/design');
const { BUILTIN_TEMPLATES } = require('../server/db');

const PORT = 8795;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch6-test-pass';

function cleanDb() {
  for (const t of ['gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs', 'ai_providers']) {
    run(`DELETE FROM ${t}`);
  }
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_i18n','I18N','demo','active',20,50000,?,?)", [stamp, stamp]);
}

function makeSite(code, domain = `${code}-brand.com`) {
  const stamp = new Date().toISOString();
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, template_id, lang, status, onboarding_status, created_at, updated_at)
       VALUES (?,?,?,?,?,'manufacturing',?,'pending','registered',?,?)`,
    [`site_${code}`, `${code.toUpperCase()} Brand`, domain, 'acc_i18n', `${code}-brand`, code, stamp, stamp]);
  return get('SELECT * FROM sites WHERE id=?', [`site_${code}`]);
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

test('语种清单：10 个指定语种、词典完整、RTL 与一致性检测', () => {
  assert.deepEqual(i18n.LANGUAGES.map((l) => l.code), ['en', 'es', 'fr', 'ar', 'ru', 'pt', 'de', 'ja', 'hi', 'ko']);
  assert.equal(i18n.langInfo('ar').dir, 'rtl');
  assert.equal(i18n.langInfo('de').htmlLang, 'de-DE');
  assert.equal(i18n.normalizeLang('de-DE'), 'de');
  assert.equal(i18n.normalizeLang('xx'), null);
  const keys = Object.keys(i18n.dictFor('en'));
  for (const l of i18n.LANGUAGES) {
    const d = i18n.dictFor(l.code);
    for (const k of keys) assert.ok(d[k] && typeof d[k] === 'string', `${l.code} 缺少词典键 ${k}`);
    assert.ok(i18n.localKeywordTemplate(l.code).pillar?.length);
    assert.ok(i18n.localOutlineData(l.code).heads?.length >= 3);
    assert.ok(i18n.localAnswerData(l.code).variants?.length >= 2);
  }
  assert.equal(i18n.checkLanguageConsistency('Wir liefern präzise Produkte mit Zertifikat und Lieferzeit für die Industrie.', 'de').ok, true);
  assert.equal(i18n.checkLanguageConsistency('We supply precision products with quality certification and fast delivery.', 'de').ok, false);
  assert.equal(i18n.checkLanguageConsistency('当社は高精度な製品を認証済みの品質で産業向けに供給します。', 'ja').ok, true);
  assert.equal(i18n.checkLanguageConsistency('نحن نورد منتجات عالية الدقة مع شهادات الجودة والتسليم.', 'ar').ok, true);
});

test('生成器：10 语种外壳、html lang/dir/og:locale 与性能门禁', () => {
  cleanDb();
  const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'manufacturing');
  for (const l of i18n.LANGUAGES) {
    const site = makeSite(l.code);
    const cfg = mergeConfig(tpl.config, {}, site);
    assert.equal(cfg.lang, l.htmlLang);
    assert.equal(cfg.dir, l.dir);
    assert.equal(cfg.ogLocale, l.ogLocale);
    for (const sk of Object.keys(SKELETONS)) {
      const profile = generateProfile(site, { skeleton: sk });
      const { files, audit } = generateSiteFiles(tpl.config, {}, site, { profile });
      const home = files.find((f) => f.path === 'index.html').content;
      assert.ok(home.includes(`<html lang="${l.htmlLang}" dir="${l.dir}">`), l.code);
      assert.ok(home.includes(`og:locale" content="${l.ogLocale}"`), l.code);
      assert.ok(home.includes(L(cfg).submit), `${l.code} 表单按钮未本地化`);
      assert.ok(home.includes(L(cfg).products), `${l.code} 产品标题未本地化`);
      assert.equal(audit.pass, true, `${l.code}/${sk} 性能门禁失败: ${audit.violations.join(';')}`);
      assert.equal(audit.jsBytes, 0);
    }
  }
});

test('内容工厂：关键词与大纲跟随站点语种，无 AI Key 阻断非英语正文', async () => {
  cleanDb();
  const de = makeSite('de');
  const kw = await pipeline.expandKeywords(de.id, { seed: 'CNC Frästeile', targetCount: 20, useAi: false });
  assert.equal(kw.engine, 'local');
  const rows = all('SELECT * FROM keyword_clusters WHERE site_id=?', [de.id]);
  assert.ok(rows.length >= 20);
  assert.ok(rows.every((r) => r.language === 'de'));
  assert.ok(rows.some((r) => /für|und|Hersteller|Lieferant|Spezifikationen/.test(r.keyword)));
  const sm = await pipeline.buildSitemap(de.id, {});
  assert.ok(sm.created >= 20);
  const first = get('SELECT * FROM pages WHERE site_id=? AND path<>?', [de.id, '/']);
  const outline = JSON.parse(first.outline_json);
  assert.ok(outline.sections[0].includes('Spezifikationen') || outline.sections[0].includes('Auswahlkriterien'));
  assert.ok(outline.faqs.every((f) => /Mindestbestellmenge|Lieferanten|Zertifikate/.test(f.q)));
  const draft = await pipeline.draftPage(first.id, { useAi: false });
  assert.equal(draft.status, 'failed');
  assert.equal(draft.engine, 'none');
  assert.ok(draft.languageCheck.reason.includes('AI Key'));
});

test('API 端到端：语种必填、创建锁定、非英语需 Key、感谢页跟随语种', async () => {
  cleanDb();
  let server;
  try {
    server = await startServer();
    const login = await req('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];

    const langs = await req('/api/i18n/languages', { headers: { Cookie: cookie } });
    assert.equal(langs.status, 200);
    assert.equal(langs.data.items.length, 10);
    assert.equal(langs.data.aiConfigured, false);
    assert.equal(langs.data.items.filter((l) => l.selectable).length, 1);

    // 不传语种 → 400
    const noLang = await req('/api/sites', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'No Lang', domain: 'nolang.com' })
    });
    assert.equal(noLang.status, 400);
    assert.ok(noLang.data.error.includes('语种'));

    // 无 AI Key 建德语站 → 400
    const deBlocked = await req('/api/sites', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'DE', domain: 'de-blocked.com', lang: 'de' })
    });
    assert.equal(deBlocked.status, 400);
    assert.ok(deBlocked.data.error.includes('AI 模型') && deBlocked.data.error.includes('Key'));

    // 英语站可建
    const enOk = await req('/api/sites', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'EN', domain: 'en-brand.com', lang: 'en' })
    });
    assert.equal(enOk.status, 201);
    assert.equal(enOk.data.item.lang, 'en');
    const enId = enOk.data.item.id;

    // 创建后语种锁定，PATCH 与 config.lang 均不可改
    const locked = await req(`/api/sites/${enId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ lang: 'de' })
    });
    assert.equal(locked.status, 400);
    const bypass = await req(`/api/sites/${enId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ config: { lang: 'de' } })
    });
    assert.equal(bypass.status, 200);
    assert.equal(bypass.data.item.lang, 'en');

    // 配一个 AI provider 后建德语站，验证感谢页与表单本地化
    const aiOk = await req('/api/ai/providers', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Mock', vendor: 'openai-compatible', apiKey: 'sk-test', model: 'gpt-4o-mini', isDefault: true })
    });
    assert.equal(aiOk.status, 200);
    const deOk = await req('/api/sites', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'DE Brand', domain: 'de-brand.com', lang: 'de' })
    });
    assert.equal(deOk.status, 201);
    assert.equal(deOk.data.item.lang, 'de');

    await req('/api/leads/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ endpoint: `${BASE}/api/leads/capture` })
    });
    const capture = await req('/api/leads/capture', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '203.0.113.9' },
      body: 'domain=de-brand.com&page_path=/kontakt&company=Test+GmbH&email=buyer@example.de&message=Anfrage'
    });
    assert.equal(capture.status, 200);
    assert.ok(capture.text.includes('<html lang="de-DE"'));
    assert.ok(capture.text.includes('Anfrage erhalten'));
  } finally {
    if (server) server.kill();
  }
});
