'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch10.db');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all } = require('../server/db');
const { BUILTIN_TEMPLATES } = require('../server/templates-data');
const { SKELETONS, ephemeralProfile } = require('../server/design');
const { generateSiteFiles } = require('../server/site-generator');

// 动态分配空闲端口，避免固定 8789 与并发测试/残留进程冲突
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}
let PORT = 0;
const BASE = () => `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch10-test-pass';

function renderTemplate(tpl, skeleton) {
  const site = { id: null, name: tpl.name, domain: `${tpl.id}.preview.example.com`, lang: 'en', template_id: tpl.id };
  const profile = ephemeralProfile(site);
  if (skeleton) {
    profile.skeleton = skeleton;
    profile.components = { ...profile.components, ...SKELETONS[skeleton], sectionOrder: [...SKELETONS[skeleton].order] };
  }
  const result = generateSiteFiles(tpl.config, {}, site, { profile });
  return { html: result.files.find((f) => f.path === 'index.html').content, audit: result.audit };
}

async function startServer() {
  PORT = await freePort();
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

test('B10-1 10 套内置模板 × 6 套骨架全部通过性能与 0 JS 门禁', () => {
  assert.equal(BUILTIN_TEMPLATES.length, 10);
  assert.equal(all('SELECT COUNT(*) AS n FROM templates WHERE builtin=1')[0].n, 10);
  for (const tpl of BUILTIN_TEMPLATES) {
    for (const sk of Object.keys(SKELETONS)) {
      const { audit } = renderTemplate(tpl, sk);
      assert.equal(audit.pass, true, `${tpl.id}/${sk} 门禁失败: ${audit.violations.join(';')}`);
      assert.ok(audit.cssBytes <= 5120, `${tpl.id}/${sk} CSS 超限`);
      assert.equal(audit.jsBytes, 0);
    }
  }
});

test('B10-2 安全鞋模板具备分类菜单、Hero 双按钮、买家关注点、场景、认证与 FAQ', () => {
  const tpl = BUILTIN_TEMPLATES.find((t) => t.id === 'safety-footwear');
  assert.ok(tpl, '存在安全鞋模板');
  for (const sk of Object.keys(SKELETONS)) {
    const { html } = renderTemplate(tpl, sk);
    assert.match(html, /<details class="\w+-drop">/, '分类菜单');
    assert.match(html, /EN ISO 20345:2022/, '认证标准');
    assert.match(html, /ASTM F2413-18/, '目标市场标准');
    assert.match(html, /id="concerns"/, '买家关注点');
    assert.match(html, /id="use-cases"/, '使用场景');
    assert.match(html, /id="products"/, '产品卡（含规格与 MOQ）');
    assert.match(html, /id="proof"/, '信任证据');
    assert.match(html, /id="faq"/, 'FAQ');
    assert.equal((html.match(/class="\w+-(?:cta|btn2)"/g) || []).length >= 3, true, 'Hero 双按钮与导航/表单 CTA');
    assert.match(html, /300 pairs/, 'MOQ 与混码');
    assert.match(html, /<form class="\w+-form"/, '询盘表单');
  }
});

test('B10-3 10 套模板配置均含完整营销字段', () => {
  for (const tpl of BUILTIN_TEMPLATES) {
    const c = tpl.config;
    assert.ok(c.nav?.length >= 3, `${tpl.id} 分类菜单`);
    assert.ok(c.heroBadge && c.heroTitle && c.heroSubtitle, `${tpl.id} Hero 文案`);
    assert.ok(c.heroPoints?.length >= 3, `${tpl.id} Hero 信任点`);
    assert.ok(c.heroPrimary?.label && c.heroSecondary?.label, `${tpl.id} Hero 双按钮`);
    assert.ok(c.concerns?.length >= 3, `${tpl.id} 买家关注点`);
    assert.ok(c.useCases?.length >= 3, `${tpl.id} 使用场景`);
    assert.ok(c.products?.length >= 3, `${tpl.id} 产品`);
    assert.ok(c.certs?.length >= 3, `${tpl.id} 认证`);
    assert.ok(c.proof?.length >= 2, `${tpl.id} 信任证据`);
    assert.ok(c.faq?.length >= 2, `${tpl.id} FAQ`);
    assert.ok(c.cta?.title, `${tpl.id} 转化标题`);
    assert.ok(c.contact?.email && c.contact?.responseTime, `${tpl.id} 联系方式与响应承诺`);
  }
});

test('B10-4 模板列表与预览接口返回 10 套模板', async () => {
  const child = await startServer();
  try {
    const res = await fetch(BASE() + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD })
    });
    assert.equal(res.status, 200);
    const auth = res.headers.get('set-cookie').split(';')[0];
    const list = await fetch(BASE() + '/api/templates', { headers: { Cookie: auth } });
    const j = await list.json();
    assert.equal(j.items.length, 10);
    assert.ok(j.items.some((t) => t.id === 'safety-footwear'));

    const preview = await fetch(BASE() + '/api/templates/safety-footwear/preview', { headers: { Cookie: auth } });
    assert.equal(preview.status, 200);
    const body = await preview.text();
    assert.match(body, /EN ISO 20345:2022/);
    assert.ok(Buffer.byteLength(body) <= 13312);
  } finally {
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      child.kill();
      setTimeout(resolve, 3000).unref();
    });
  }
});
