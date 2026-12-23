'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch4.db');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all, get, run, setSetting } = require('../server/db');
const leads = require('../server/leads');
const gsc = require('../server/gsc');
const { generateSiteFiles } = require('../server/site-generator');

const PORT = 8791;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch4-test-pass';

function cleanDb() {
  for (const t of ['gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs']) {
    run(`DELETE FROM ${t}`);
  }
  run("DELETE FROM settings WHERE key='lead_endpoint'");
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_l','Leads','demo','active',20,50000,?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, onboarding_status, created_at, updated_at) VALUES ('site_l','LeadBrand','lead-brand.com','acc_l','lead-brand','manufacturing','pending','registered',?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, onboarding_status, created_at, updated_at) VALUES ('site_l2','SecondBrand','second-brand.com','acc_l','second-brand','manufacturing','pending','registered',?,?)", [stamp, stamp]);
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

test('线索接收：域名白名单、原生表单字段、蜜罐、去重与限流', () => {
  cleanDb();
  const r1 = leads.capture({
    domain: 'lead-brand.com', page_path: '/cnc-parts?utm=1', company: 'Aurora GmbH',
    name: 'Mark Weber', email: 'Mark@Aurora.de', phone: '+49 30 111', message: 'Need 5000 CNC parts'
  }, { ip: '10.0.0.1', userAgent: 'Mozilla/5.0' });
  assert.equal(r1.ok, true);
  assert.equal(r1.lead.domain, 'lead-brand.com');
  assert.equal(r1.lead.page_path, '/cnc-parts');
  assert.equal(r1.lead.email, 'mark@aurora.de');
  assert.equal(r1.lead.status, 'new');
  assert.equal(r1.lead.site_id, 'site_l');

  // 10 分钟内相同内容自动去重
  const dup = leads.capture({ domain: 'lead-brand.com', page_path: '/cnc-parts', company: 'Aurora GmbH', email: 'mark@aurora.de', phone: '+49 30 111', message: 'Need 5000 CNC parts' }, { ip: '10.0.0.2' });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.lead.id, r1.lead.id);
  assert.equal(get('SELECT COUNT(*) AS n FROM leads').n, 1);

  // 未知域名拒绝
  const bad = leads.capture({ domain: 'evil-spam.com', email: 'a@b.com', message: 'spam' }, { ip: '10.0.0.3' });
  assert.equal(bad.ok, false);
  assert.equal(bad.statusCode, 400);

  // 蜜罐命中入库但不计入有效线索
  const bot = leads.capture({ domain: 'lead-brand.com', website: 'http://bot.example', email: 'bot@example.com', message: 'buy now' }, { ip: '10.0.0.4' });
  assert.equal(bot.ok, true);
  assert.equal(bot.lead.status, 'spam');
  assert.equal(leads.stats().newCount, 1);

  // 邮箱格式校验
  const invalid = leads.capture({ domain: 'lead-brand.com', email: 'not-an-email', message: 'hi' }, { ip: '10.0.0.5' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.statusCode, 400);

  // 单 IP 限流
  for (let i = 0; i < 12; i++) {
    leads.capture({ domain: 'lead-brand.com', email: `u${i}@example.com`, message: `msg ${i}` }, { ip: '10.9.9.9' });
  }
  const limited = leads.capture({ domain: 'lead-brand.com', email: 'over@example.com', message: 'over' }, { ip: '10.9.9.9' });
  assert.equal(limited.ok, false);
  assert.equal(limited.statusCode, 429);
});

test('线索跟进状态、批量更新、CSV 导出与站点维度效果统计', () => {
  cleanDb();
  setSetting('lead_endpoint', 'https://hub.example.com/api/leads/capture');
  const a = leads.capture({ domain: 'lead-brand.com', email: 'a@buyer.com', company: 'Alpha', message: 'RFQ A' }, { ip: '10.1.1.1' }).lead;
  const b = leads.capture({ domain: 'second-brand.com', email: 'b@buyer.com', company: '=CMD|calc', message: 'RFQ B' }, { ip: '10.1.1.2' }).lead;
  assert.equal(leads.listLeads().total, 2);
  assert.equal(leads.listLeads({ siteId: 'site_l' }).total, 1);
  assert.equal(leads.listLeads({ q: 'Alpha' }).total, 1);

  const updated = leads.updateLead(a.id, { status: 'qualified', note: '已报价，等待 PO' });
  assert.equal(updated.status, 'qualified');
  assert.equal(updated.note, '已报价，等待 PO');
  assert.equal(leads.batchUpdate([a.id, b.id], { status: 'contacted' }).changed, 2);
  assert.equal(leads.stats().byStatus.contacted, 2);

  const csv = leads.exportCsv();
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('已联系'));
  assert.ok(csv.includes('"\'=CMD|calc"'), 'CSV 公式注入需加单引号前缀');
  assert.equal(leads.overview().endpoint, 'https://hub.example.com/api/leads/capture');
  assert.equal(leads.setEndpoint('https://leads.example.com/capture'), 'https://leads.example.com/capture');
  assert.throws(() => leads.setEndpoint('javascript:alert(1)'));

  // 站点维度统计：GSC 点击/曝光 × 线索
  gsc.importMetrics('site_l', [
    { date: new Date().toISOString().slice(0, 10), page_path: '/', impressions: 10000, clicks: 200, ctr: 0.02, position: 6 }
  ]);
  const ov = leads.overview({ windowDays: 30 });
  const s1 = ov.bySite.find((s) => s.domain === 'lead-brand.com');
  assert.equal(s1.impressions, 10000);
  assert.equal(s1.clicks, 200);
  assert.equal(s1.leads, 1);
  assert.equal(s1.leadsPer1kClicks, 5);
  assert.equal(ov.totals.leads, 2);
});

test('静态站生成：表单直连接收端、蜜罐字段与首页性能预算', () => {
  cleanDb();
  setSetting('lead_endpoint', 'https://hub.example.com/api/leads/capture');
  const tpl = get("SELECT config_json FROM templates WHERE id='manufacturing'");
  const site = get('SELECT * FROM sites WHERE id=?', ['site_l']);
  const out = generateSiteFiles(JSON.parse(tpl.config_json), {}, site, { pages: [] });
  const home = out.files.find((f) => f.path === 'index.html');
  assert.ok(home.content.includes('action="https://hub.example.com/api/leads/capture"'));
  assert.ok(home.content.includes('name="website"'));
  assert.ok(home.content.includes('name="page_path" value="/"'));
  assert.ok(home.content.includes('name="phone"'));
  assert.equal(out.audit.pass, true, out.audit.violations.join('; '));
  assert.ok(out.audit.homeBytes <= 13312);
  setSetting('lead_endpoint', '');
});

test('HTTP 端到端：公网无鉴权接收 + 后台鉴权查询/导出/更新', async (t) => {
  cleanDb();
  const child = await startServer();
  t.after(() => { try { child.kill('SIGTERM'); } catch {} });

  // 未登录访问管理接口应 401
  const unauth = await req('/api/leads');
  assert.equal(unauth.status, 401);

  // 公网原生表单提交（无需鉴权）
  const form = new URLSearchParams({
    domain: 'lead-brand.com', page_path: '/products/cnc', company: 'Nordic Tooling',
    name: 'Eva Lin', email: 'eva@nordic-tooling.se', phone: '+46 8 123',
    message: 'Need OEM quotation for 2,000 units'
  });
  const captured = await req('/api/leads/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Origin': 'https://lead-brand.com', 'X-Forwarded-For': '203.0.113.10' },
    body: form.toString()
  });
  assert.equal(captured.status, 200);
  assert.ok(captured.headers.get('content-type').includes('text/html'));
  assert.ok(captured.text.includes('Inquiry received'));
  assert.equal(captured.headers.get('access-control-allow-origin'), 'https://lead-brand.com');

  // 未登记 Origin 不给 CORS 放行
  const cors = await req('/api/leads/capture', { method: 'OPTIONS', headers: { Origin: 'https://attacker.example' } });
  assert.equal(cors.status, 204);
  assert.equal(cors.headers.get('access-control-allow-origin'), null);

  // JSON 提交 + 未知域名拒绝
  const jsonLead = await req('/api/leads/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.11' },
    body: JSON.stringify({ domain: 'second-brand.com', email: 'ops@second.com', message: 'Distributor inquiry' })
  });
  assert.equal(jsonLead.status, 200);
  assert.equal(jsonLead.data.ok, true);
  const unknown = await req('/api/leads/capture', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain: 'unknown.example', email: 'a@b.com', message: 'x' })
  });
  assert.equal(unknown.status, 400);

  // 管理员登录
  const login = await req('/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: ADMIN_PASSWORD })
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const list = await req('/api/leads', { headers: { Cookie: cookie } });
  assert.equal(list.status, 200);
  assert.equal(list.data.total, 2);
  assert.equal(list.data.stats.newCount, 2);

  const ov = await req('/api/leads/overview?windowDays=30', { headers: { Cookie: cookie } });
  assert.equal(ov.status, 200);
  assert.equal(ov.data.bySite.length, 2);
  assert.equal(ov.data.totals.leads, 2);

  const csv = await req('/api/leads/export.csv?status=new', { headers: { Cookie: cookie } });
  assert.equal(csv.status, 200);
  assert.ok(csv.headers.get('content-type').includes('text/csv'));
  assert.ok(csv.headers.get('content-disposition').includes('attachment'));
  assert.ok(csv.text.includes('Nordic Tooling'));

  const firstId = list.data.items[0].id;
  const patched = await req(`/api/leads/${firstId}`, {
    method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'qualified', note: '已通过资质审核' })
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.item.status, 'qualified');

  const batch = await req('/api/leads/batch', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: list.data.items.map((x) => x.id), status: 'contacted' })
  });
  assert.equal(batch.data.changed, 2);

  const cfg = await req('/api/leads/config', {
    method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://hub.example.com/api/leads/capture' })
  });
  assert.equal(cfg.data.endpoint, 'https://hub.example.com/api/leads/capture');
});

test.after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.CLUSTER_DB_PATH + suffix); } catch {}
  }
});
