'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { handleApi } = require('./api');
const { log } = require('./db');
const { initAuth, isAuthenticated, handleAuth } = require('./auth');
const { queue } = require('./queue');
const scheduler = require('./scheduler');
const { handleCaptureRequest } = require('./leads');
const { seedDemo } = require('../scripts/seed-demo');

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(filePath).pipe(res);
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, time: new Date().toISOString(), queue: queue.stats() }));
    return;
  }
  // 公网线索表单接收端：无管理员鉴权，仅接收已登记域名的表单/JSON
  if (url.pathname === '/api/leads/capture' && (req.method === 'POST' || req.method === 'OPTIONS')) {
    await handleCaptureRequest(req, res);
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    try {
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readJson(req) : {};
      if (await handleAuth(req, res, url, body)) return;
      if (!isAuthenticated(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '未登录，请先登录' }));
        return;
      }
      await handleApi(req, res, url, body);
    } catch (err) {
      log({ level: 'error', scope: 'api', action: 'request.error', message: err.message, detail: { path: url.pathname, method: req.method } });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message || '服务器内部错误' }));
      }
    }
    return;
  }
  serveStatic(req, res, url.pathname);
});

seedDemo().catch((err) => log({ level: 'error', scope: 'system', action: 'seed.fail', message: err.message }));
const authInfo = initAuth();
log({ level: 'info', scope: 'system', action: 'server.start', message: `站群控制台启动，监听 ${HOST}:${PORT}` });

queue.start(Number(process.env.CLUSTER_WORKERS) || 3);
scheduler.start();

server.listen(PORT, HOST, () => {
  console.log(`B2B 站群统一管理系统已启动: http://${HOST}:${PORT}`);
  if (authInfo.passwordSource === 'generated') {
    console.log(`首次启动已生成管理员密码: ${authInfo.password}（同时保存在 data/.admin_password）`);
  }
});

function shutdown() {
  scheduler.stop();
  queue.stop();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
