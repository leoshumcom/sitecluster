'use strict';

const { assetKey } = require('./blake3');
const { get, run, log, now } = require('./db');

const API_BASE = 'https://api.cloudflare.com/client/v4';
const ACCOUNT_GATES = new Map();
const CIRCUIT_FAILURES = 10;
const CIRCUIT_MS = 5 * 60 * 1000;

async function throttleAccount(accountId, perMinute) {
  const limit = Math.max(10, Number(perMinute) || 60);
  const acc = get('SELECT circuit_until FROM accounts WHERE id=?', [accountId]);
  if (acc?.circuit_until && acc.circuit_until > now()) {
    throw new CloudflareError(`账户风控熔断中，冷却至 ${acc.circuit_until}`, { status: 429 });
  }
  const t = Date.now();
  let gate = ACCOUNT_GATES.get(accountId);
  if (!gate || t - gate.windowStart >= 60000) gate = { windowStart: t, count: 0 };
  if (gate.count >= limit) {
    const wait = Math.max(50, Math.min(15000, 60000 - (t - gate.windowStart)));
    await new Promise((r) => setTimeout(r, wait));
    gate = { windowStart: Date.now(), count: 0 };
  }
  gate.count++;
  ACCOUNT_GATES.set(accountId, gate);
  run('UPDATE accounts SET api_calls_today=api_calls_today+1, last_api_call_at=? WHERE id=?', [now(), accountId]);
}

function recordApiResult(accountId, ok, status) {
  if (!accountId) return;
  if (ok || status === 429) {
    run('UPDATE accounts SET fail_streak=0 WHERE id=?', [accountId]);
    return;
  }
  const acc = get('SELECT fail_streak FROM accounts WHERE id=?', [accountId]);
  const streak = (acc?.fail_streak || 0) + 1;
  if (streak >= CIRCUIT_FAILURES) {
    const until = new Date(Date.now() + CIRCUIT_MS).toISOString();
    run('UPDATE accounts SET fail_streak=0, circuit_until=?, updated_at=? WHERE id=?', [until, now(), accountId]);
    log({ level: 'warn', scope: 'account', targetId: accountId, action: 'account.circuit',
      message: `连续 ${streak} 次非限流 API 失败，触发熔断 5 分钟` });
  } else {
    run('UPDATE accounts SET fail_streak=?, updated_at=? WHERE id=?', [streak, now(), accountId]);
  }
}

class CloudflareError extends Error {
  constructor(message, { status = 0, errors = [], path = '' } = {}) {
    super(message);
    this.name = 'CloudflareError';
    this.status = status;
    this.errors = errors;
    this.path = path;
  }
}

class CloudflareClient {
  constructor(token, { accountId = '', perMinute = 60 } = {}) {
    this.token = token;
    this.accountId = accountId;
    this.perMinute = perMinute;
  }

  async request(method, path, { body, headers = {}, query, timeoutMs = 25000 } = {}) {
    if (!this.token) throw new CloudflareError('未配置 Cloudflare API Token', { path });
    if (this.accountId) await throttleAccount(this.accountId, this.perMinute);
    let url = `${API_BASE}${path}`;
    if (query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }
    const reqHeaders = { Authorization: `Bearer ${this.token}`, ...headers };
    let payload;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetch(url, { method, headers: reqHeaders, body: payload, signal: controller.signal });
      } catch (err) {
        throw new CloudflareError(`请求 Cloudflare 失败: ${err.message}`, { path });
      } finally {
        clearTimeout(timer);
      }

      let data = null;
      try {
        data = await response.json();
      } catch {
        throw new CloudflareError(`Cloudflare 返回非 JSON 响应 (HTTP ${response.status})`, { status: response.status, path });
      }
      if (!response.ok || data.success === false) {
        const errors = Array.isArray(data.errors) ? data.errors : [];
        const msg = errors.map((e) => `[${e.code}] ${e.message}`).join('; ') || `HTTP ${response.status}`;
        throw new CloudflareError(msg, { status: response.status, errors, path });
      }
      recordApiResult(this.accountId, true, response.status);
      return data.result;
    } catch (err) {
      recordApiResult(this.accountId, false, err.status || 0);
      throw err;
    }
  }

  // --- Token / Account / Zone ---
  verifyToken() {
    return this.request('GET', '/user/tokens/verify');
  }

  listAccounts() {
    return this.request('GET', '/accounts', { query: { per_page: 50 } });
  }

  listZones(accountId) {
    return this.request('GET', '/zones', { query: { 'account.id': accountId, per_page: 50, status: 'active' } });
  }

  getZoneByName(domain) {
    return this.request('GET', '/zones', { query: { name: domain, per_page: 1 } });
  }

  getZone(zoneId) {
    return this.request('GET', `/zones/${zoneId}`);
  }

  createZone(domain, accountId) {
    return this.request('POST', '/zones', { body: { name: domain, account: { id: accountId }, type: 'full' } });
  }

  // --- DNS ---
  listDnsRecords(zoneId, query = {}) {
    return this.request('GET', `/zones/${zoneId}/dns_records`, { query: { per_page: 100, ...query } });
  }

  async upsertDnsRecord(zoneId, { type = 'CNAME', name, content, proxied = true, ttl = 1, comment = '' }) {
    const existing = await this.listDnsRecords(zoneId, { name, type });
    if (existing.length > 0) {
      return this.request('PATCH', `/zones/${zoneId}/dns_records/${existing[0].id}`, {
        body: { content, proxied, ttl, comment }
      });
    }
    return this.request('POST', `/zones/${zoneId}/dns_records`, {
      body: { type, name, content, proxied, ttl, comment }
    });
  }

  deleteDnsRecord(zoneId, recordId) {
    return this.request('DELETE', `/zones/${zoneId}/dns_records/${recordId}`);
  }

  // --- Zone settings ---
  purgeCache(zoneId) {
    return this.request('POST', `/zones/${zoneId}/purge_cache`, { body: { purge_everything: true } });
  }

  setSslMode(zoneId, value) {
    return this.request('PATCH', `/zones/${zoneId}/settings/ssl`, { body: { value } });
  }

  setAlwaysUseHttps(zoneId, value = 'on') {
    return this.request('PATCH', `/zones/${zoneId}/settings/always_use_https`, { body: { value } });
  }

  // --- Pages ---
  listPagesProjects(accountId, page = 1) {
    return this.request('GET', `/accounts/${accountId}/pages/projects`, { query: { page, per_page: 10 } });
  }

  createPagesProject(accountId, name, productionBranch = 'main') {
    return this.request('POST', `/accounts/${accountId}/pages/projects`, {
      body: { name, production_branch: productionBranch }
    });
  }

  async ensurePagesProject(accountId, name) {
    const projects = await this.listPagesProjects(accountId);
    const found = projects.find((p) => p.name === name);
    if (found) return found;
    return this.createPagesProject(accountId, name);
  }

  getUploadToken(accountId, projectName) {
    return this.request('GET', `/accounts/${accountId}/pages/projects/${projectName}/upload-token`);
  }

  // Upload precomputed asset entries (only changed keys) and submit full manifest.
  async uploadAssetBatch(accountId, projectName, uploads = [], manifest = {}) {
    if (uploads.length) {
      const token = await this.getUploadToken(accountId, projectName);
      // CF returns { jwt: "..." } (or a raw string on older API shapes).
      const jwt = typeof token === 'string' ? token : (token?.jwt || token?.upload_token || '');
      if (!jwt) throw new CloudflareError('Pages upload-token missing jwt', { path: `/accounts/${accountId}/pages/projects/${projectName}/upload-token` });
      // Chunk uploads to respect request size limits (KV bulk write max ~5MB per request).
      const batchSize = 50;
      for (let i = 0; i < uploads.length; i += batchSize) {
        await this.request('POST', '/pages/assets/upload', {
          body: uploads.slice(i, i + batchSize),
          headers: { Authorization: `Bearer ${jwt}` },
          timeoutMs: 60000
        });
      }
    }
    return { manifest, keys: Object.values(manifest), uploaded: uploads.length };
  }

  // 全量上传（兼容旧调用）
  async uploadAssets(accountId, projectName, files) {
    const entries = files.map((f) => {
      const bytes = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
      const ext = f.path.includes('.') ? f.path.split('.').pop().toLowerCase() : '';
      return {
        base64: true,
        key: assetKey(bytes, ext),
        metadata: { contentType: f.contentType || guessContentType(f.path) },
        value: bytes.toString('base64')
      };
    });
    const manifest = {};
    for (const f of files) {
      const bytes = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content);
      const ext = f.path.includes('.') ? f.path.split('.').pop().toLowerCase() : '';
      const route = f.path.startsWith('/') ? f.path : `/${f.path}`;
      manifest[route] = assetKey(bytes, ext);
    }
    return this.uploadAssetBatch(accountId, projectName, entries, manifest);
  }

  createPagesDeployment(accountId, projectName, { manifest, headers = '', redirects = '' }) {
    const form = new FormData();
    // manifest MUST be a plain text string field, not a file part (CF error 8000096).
    form.append('manifest', JSON.stringify(manifest));
    if (headers) form.append('_headers', new Blob([headers], { type: 'text/plain' }), '_headers');
    if (redirects) form.append('_redirects', new Blob([redirects], { type: 'text/plain' }), '_redirects');
    return this.request('POST', `/accounts/${accountId}/pages/projects/${projectName}/deployments`, {
      body: form,
      timeoutMs: 60000
    });
  }

  getDeployment(accountId, projectName, deploymentId) {
    return this.request('GET', `/accounts/${accountId}/pages/projects/${projectName}/deployments/${deploymentId}`);
  }

  listCustomDomains(accountId, projectName) {
    return this.request('GET', `/accounts/${accountId}/pages/projects/${projectName}/domains`);
  }

  attachCustomDomain(accountId, projectName, domain) {
    return this.request('POST', `/accounts/${accountId}/pages/projects/${projectName}/domains`, {
      body: { name: domain }
    });
  }
}

function guessContentType(filePath) {
  const ext = filePath.split('.').pop().toLowerCase();
  const map = {
    html: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    ico: 'image/x-icon',
    txt: 'text/plain; charset=utf-8',
    xml: 'application/xml; charset=utf-8',
    pdf: 'application/pdf'
  };
  return map[ext] || 'application/octet-stream';
}

module.exports = { CloudflareClient, CloudflareError, API_BASE, guessContentType };
