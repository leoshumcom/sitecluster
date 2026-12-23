'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch9.db');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all } = require('../server/db');

const PORT = 8790;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_PASSWORD = 'batch9-test-pass';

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

test('B9-1 模板预览接口输出真实首页与门禁元数据', async () => {
  const templates = all('SELECT id FROM templates ORDER BY builtin DESC, created_at ASC');
  assert.ok(templates.length >= 4, '至少 4 套内置模板');
  const child = await startServer();
  const profilesBefore = all('SELECT COUNT(*) AS n FROM design_profiles')[0].n;
  try {
    const res = await fetch(BASE + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: ADMIN_PASSWORD })
    });
    assert.equal(res.status, 200);
    const auth = res.headers.get('set-cookie').split(';')[0];

    for (const { id } of templates) {
      const meta = await fetch(`${BASE}/api/templates/${id}/preview?meta=1`, { headers: { Cookie: auth } });
      assert.equal(meta.status, 200);
      const m = await meta.json();
      assert.equal(m.id, id);
      assert.ok(m.skeleton);
      assert.equal(m.audit.pass, true, `${id} 性能门禁应通过`);

      const html = await fetch(`${BASE}/api/templates/${id}/preview`, { headers: { Cookie: auth } });
      assert.equal(html.status, 200);
      assert.match(html.headers.get('content-type'), /text\/html/);
      const body = await html.text();
      assert.match(body, /^<!DOCTYPE html>/);
      assert.match(body, /<style>/);
      assert.match(body, /application\/ld\+json/);
      assert.equal((body.match(/<script(?![^>]*application\/ld\+json)/g) || []).length, 0, '无可执行 JS');
    }

    const missing = await fetch(`${BASE}/api/templates/not-exist/preview`, { headers: { Cookie: auth } });
    assert.equal(missing.status, 404);
    assert.equal(all('SELECT COUNT(*) AS n FROM design_profiles')[0].n, profilesBefore, '预览不写设计指纹表');
  } finally {
    child.kill();
  }
});
