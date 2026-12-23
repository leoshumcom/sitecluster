'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch8.db');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { run, get } = require('../server/db');
const ai = require('../server/ai');
const images = require('../server/image-recipes');

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch8-test-pass';

function resetAi() {
  run("DELETE FROM settings WHERE key IN ('ai_routes','ai_providers_seeded')");
  run('DELETE FROM ai_providers');
  run('DELETE FROM image_recipes');
  ai.seedProviders();
}

async function req(urlPath, opts = {}) {
  const res = await fetch(BASE + urlPath, opts);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, text };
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

test('B8-1 预设区分文本/图片模型，删除预设后重启不复活', () => {
  resetAi();
  const items = ai.listProviders();
  assert.ok(items.some((p) => p.kind === 'text' && p.id === 'deepseek'));
  assert.ok(items.some((p) => p.kind === 'image' && p.id === 'openai-image'));
  assert.equal(ai.deleteProvider('deepseek'), true);
  assert.equal(ai.deleteProvider('openai-image'), true);
  ai.seedProviders();
  assert.equal(get('SELECT id FROM ai_providers WHERE id=?', ['deepseek']), undefined);
  assert.equal(get('SELECT id FROM ai_providers WHERE id=?', ['openai-image']), undefined);
});

test('B8-2 模型保存/删除与路由按类型校验', () => {
  resetAi();
  const t = ai.saveProvider({ id: 't_local', name: '文本测试', kind: 'text', baseUrl: 'https://t.example/v1', model: 't-1', apiKey: 'sk-text' });
  const i = ai.saveProvider({ id: 'i_local', name: '图片测试', kind: 'image', baseUrl: 'https://i.example/v1', model: 'i-1', apiKey: 'sk-image' });
  assert.equal(t.kind, 'text');
  assert.equal(i.kind, 'image');
  ai.setRoutes({ expand: 't_local', image: 'i_local', draft: 'i_local' });
  const routes = ai.getRoutes();
  assert.equal(routes.expand, 't_local');
  assert.equal(routes.image, 'i_local');
  assert.equal(routes.draft, '', '文本任务不能路由到图片模型');
  ai.deleteProvider('i_local');
  assert.equal(ai.getRoutes().image, '', '删除模型后自动清理路由');
});

test('B8-3 文本与图片解析隔离，chat 拒绝图片模型', async () => {
  resetAi();
  ai.saveProvider({ id: 't_only', name: 'T', kind: 'text', baseUrl: 'https://t.example/v1', model: 't-1', apiKey: 'sk-t', isDefault: true });
  ai.saveProvider({ id: 'i_only', name: 'I', kind: 'image', baseUrl: 'https://i.example/v1', model: 'i-1', apiKey: 'sk-i', isDefault: true });
  assert.equal(ai.resolveProvider('draft', 'text').id, 't_only');
  assert.equal(ai.resolveProvider('image', 'image').id, 'i_only');
  assert.equal(ai.hasConfiguredProvider('text'), true);
  assert.equal(ai.hasConfiguredProvider('image'), true);
  await assert.rejects(() => ai.chat({ providerId: 'i_only', user: 'hi' }), /未配置可用的文本模型/);
});

test('B8-4 图片模型调用 images/generations 与 images/edits', async () => {
  resetAi();
  const calls = [];
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      calls.push({ url: req.url, method: req.method, contentType: req.headers['content-type'] || '' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: Buffer.from('fake-image-bytes').toString('base64') }] }));
    });
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const port = mock.address().port;
  try {
    ai.saveProvider({
      id: 'i_mock', name: 'Mock Image', kind: 'image',
      baseUrl: `http://127.0.0.1:${port}/v1`, model: 'mock-image-1', apiKey: 'sk-mock', isDefault: true
    });
    const bufs = await ai.generateImage({ prompt: 'clean product photo' });
    assert.equal(bufs.toString(), 'fake-image-bytes');
    const edited = await ai.generateImage({ prompt: 'remove logo', sourceBuffer: Buffer.from('source-png') });
    assert.equal(edited.toString(), 'fake-image-bytes');
    assert.equal(calls[0].url, '/v1/images/generations');
    assert.equal(calls[1].url, '/v1/images/edits');
    assert.match(calls[1].contentType, /multipart\/form-data/);
  } finally {
    mock.close();
  }
});

test('B8-5 图片配方支持 AI 增强开关与提示词', () => {
  resetAi();
  const stamp = new Date().toISOString();
  run("INSERT OR IGNORE INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_b8','B8','demo','active',20,50000,?,?)", [stamp, stamp]);
  run("INSERT OR IGNORE INTO sites (id, name, domain, account_id, project_name, template_id, lang, status, onboarding_status, created_at, updated_at) VALUES ('s_b8','B8 Site','b8.example.com','acc_b8','b8','manufacturing','en','pending','registered',?,?)", [stamp, stamp]);
  const r1 = images.updateRecipe('s_b8', { ai_enabled: 1, ai_prompt: 'Remove watermark only' });
  assert.equal(r1.ai_enabled, 1);
  assert.equal(r1.ai_prompt, 'Remove watermark only');
  const r2 = images.updateRecipe('s_b8', { ai_enabled: 0 });
  assert.equal(r2.ai_enabled, 0);
});

test('B8-6 HTTP 接口区分模型类型并允许删除预设', async () => {
  resetAi();
  const child = await startServer();
  try {
    const res = await fetch(BASE + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD })
    });
    assert.equal(res.status, 200);
    const auth = res.headers.get('set-cookie').split(';')[0];

    const r = await req('/api/ai/providers', { headers: { Cookie: auth } });
    assert.equal(r.status, 200);
    assert.equal(r.data.configured, false);
    assert.equal(r.data.imageConfigured, false);
    assert.ok(r.data.items.some((p) => p.kind === 'image'));

    const saved = await req('/api/ai/providers', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: auth },
      body: JSON.stringify({ name: 'HTTP Image', kind: 'image', baseUrl: 'http://127.0.0.1:1/v1', model: 'img-1', apiKey: 'sk-http', isDefault: true })
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.item.kind, 'image');
    const r2 = await req('/api/ai/providers', { headers: { Cookie: auth } });
    assert.equal(r2.data.imageConfigured, true);
    assert.equal(r2.data.configured, false);

    const del = await req('/api/ai/providers/deepseek', { method: 'DELETE', headers: { Cookie: auth } });
    assert.equal(del.status, 200);
    assert.equal(del.data.ok, true);
    const r3 = await req('/api/ai/providers', { headers: { Cookie: auth } });
    assert.equal(r3.data.items.some((p) => p.id === 'deepseek'), false);
  } finally {
    child.kill();
  }
});
