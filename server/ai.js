'use strict';

const { all, get, run, log, now } = require('./db');
const { encrypt, decrypt, maskToken } = require('./crypto');

const PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', vendor: 'openai-compatible', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', name: '通义千问', vendor: 'openai-compatible', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'doubao', name: '豆包', vendor: 'openai-compatible', base_url: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-pro-32k' },
  { id: 'openai', name: 'OpenAI', vendor: 'openai-compatible', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'claude', name: 'Anthropic Claude', vendor: 'anthropic', base_url: 'https://api.anthropic.com/v1', model: 'claude-3-5-haiku-latest' }
];

const ROUTE_TASKS = ['expand', 'outline', 'draft', 'qa'];
const DEFAULT_ROUTES = { expand: '', outline: '', draft: '', qa: '' };

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function seedProviders() {
  for (const p of PRESETS) {
    const exists = get('SELECT id FROM ai_providers WHERE id=?', [p.id]);
    if (!exists) {
      const stamp = now();
      run(`INSERT INTO ai_providers (id, name, vendor, base_url, model, api_key_enc, status, is_default, created_at, updated_at)
           VALUES (?,?,?,?,?,'','active',0,?,?)`,
        [p.id, p.name, p.vendor, p.base_url, p.model, stamp, stamp]);
    }
  }
}

function serializeProvider(row) {
  let key = '';
  try { key = decrypt(row.api_key_enc); } catch { key = ''; }
  return {
    id: row.id,
    name: row.name,
    vendor: row.vendor,
    base_url: row.base_url,
    model: row.model,
    status: row.status,
    is_default: Boolean(row.is_default),
    has_key: Boolean(key),
    key_masked: maskToken(key),
    last_test_at: row.last_test_at,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function listProviders() {
  return all('SELECT * FROM ai_providers ORDER BY is_default DESC, created_at ASC').map(serializeProvider);
}

function getProvider(id) {
  const row = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  return row ? serializeProvider(row) : null;
}

function saveProvider(payload) {
  const id = String(payload.id || '').trim() || uid('ai');
  const existing = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  const name = String(payload.name || '').trim() || (existing?.name || id);
  const vendor = payload.vendor === 'anthropic' ? 'anthropic' : 'openai-compatible';
  const baseUrl = String(payload.baseUrl ?? existing?.base_url ?? '').trim().replace(/\/+$/, '');
  const model = String(payload.model ?? existing?.model ?? '').trim();
  const rawKey = String(payload.apiKey || '').trim();
  const keyEnc = rawKey ? encrypt(rawKey) : (existing?.api_key_enc || '');
  const status = ['active', 'disabled', 'error'].includes(payload.status) ? payload.status : (existing?.status || 'active');
  const isDefault = payload.isDefault === undefined ? (existing?.is_default || 0) : (payload.isDefault ? 1 : 0);
  const stamp = now();

  if (isDefault) run('UPDATE ai_providers SET is_default=0');
  if (existing) {
    run(`UPDATE ai_providers SET name=?, vendor=?, base_url=?, model=?, api_key_enc=?, status=?, is_default=?, last_error='', updated_at=? WHERE id=?`,
      [name, vendor, baseUrl, model, keyEnc, status, isDefault, stamp, id]);
  } else {
    run(`INSERT INTO ai_providers (id, name, vendor, base_url, model, api_key_enc, status, is_default, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, name, vendor, baseUrl, model, keyEnc, status, isDefault, stamp, stamp]);
  }
  log({ level: 'info', scope: 'ai', targetId: id, action: 'provider.save', message: `保存 AI 供应商「${name}」(${model || '未设模型'})` });
  return getProvider(id);
}

function deleteProvider(id) {
  const row = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  if (!row) return false;
  run('DELETE FROM ai_providers WHERE id=?', [id]);
  log({ level: 'warn', scope: 'ai', targetId: id, action: 'provider.delete', message: `删除 AI 供应商「${row.name}」` });
  return true;
}

function getRoutes() {
  let saved = {};
  try { saved = JSON.parse(getSettingJson('ai_routes', '{}')); } catch { saved = {}; }
  return { ...DEFAULT_ROUTES, ...saved };
}

function setRoutes(routes = {}) {
  const clean = {};
  for (const task of ROUTE_TASKS) {
    if (routes[task] !== undefined) clean[task] = String(routes[task] || '');
  }
  setSetting('ai_routes', JSON.stringify(clean));
  return getRoutes();
}

function getSettingJson(key, fallback) {
  const row = get('SELECT value FROM settings WHERE key=?', [key]);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  run(`INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [key, String(value)]);
}

function resolveProvider(task = 'draft') {
  const routes = getRoutes();
  const candidates = [routes[task], routes.expand, get('SELECT id FROM ai_providers WHERE is_default=1')?.id];
  for (const id of candidates) {
    if (!id) continue;
    const row = get('SELECT * FROM ai_providers WHERE id=? AND status=?', [id, 'active']);
    if (row && decrypt(row.api_key_enc)) return row;
  }
  const fallback = all("SELECT * FROM ai_providers WHERE status='active' ORDER BY is_default DESC, created_at ASC")
    .find((r) => Boolean(decrypt(r.api_key_enc)));
  return fallback || null;
}

function hasConfiguredProvider() {
  return Boolean(resolveProvider('draft'));
}

function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const body = fenced ? fenced[1].trim() : raw;
  try { return JSON.parse(body); } catch {}
  const start = body.search(/[\[{]/);
  if (start < 0) throw new Error('模型返回内容中找不到 JSON');
  const open = body[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error('模型返回的 JSON 不完整');
}

async function requestOnce(row, messages, { temperature = 0.7, maxTokens = 2200, json = false } = {}) {
  const key = decrypt(row.api_key_enc);
  const baseUrl = row.base_url.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    let body;
    let headers;
    let endpoint;
    if (row.vendor === 'anthropic') {
      endpoint = `${baseUrl}/messages`;
      headers = { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' };
      body = {
        model: row.model,
        max_tokens: maxTokens,
        temperature,
        system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n'),
        messages: messages.filter((m) => m.role !== 'system')
      };
    } else {
      endpoint = `${baseUrl}/chat/completions`;
      headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
      body = { model: row.model, messages, temperature, max_tokens: maxTokens };
      if (json) body.response_format = { type: 'json_object' };
    }
    const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`AI 接口 ${res.status}: ${text.slice(0, 260)}`);
      err.status = res.status;
      throw err;
    }
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('AI 接口返回非 JSON 响应'); }
    if (row.vendor === 'anthropic') {
      const blocks = data.content || [];
      return blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
    }
    return data.choices?.[0]?.message?.content || '';
  } finally {
    clearTimeout(timer);
  }
}

async function chat({ task = 'draft', system = '', user = '', temperature = 0.7, maxTokens = 2200, json = false, providerId = null } = {}) {
  let row = providerId ? get('SELECT * FROM ai_providers WHERE id=? AND status=?', [providerId, 'active']) : resolveProvider(task);
  if (!row || !decrypt(row.api_key_enc)) {
    const err = new Error('未配置可用的 AI 模型 Key，请在「AI 模型」中填入 API Key 后启用真实生成；当前可使用本地确定性引擎');
    err.code = 'NO_AI_PROVIDER';
    throw err;
  }
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: user });

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const content = await requestOnce(row, messages, { temperature, maxTokens, json });
      if (json) return extractJson(content);
      return content;
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && (err.status === 429 || err.status >= 500)) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      break;
    }
  }
  run('UPDATE ai_providers SET last_error=?, updated_at=? WHERE id=?', [lastErr.message, now(), row.id]);
  log({ level: 'error', scope: 'ai', targetId: row.id, action: 'ai.chat.fail', message: `AI 调用失败: ${lastErr.message}` });
  throw lastErr;
}

async function testProvider(id) {
  const row = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  if (!row) throw new Error('AI 供应商不存在');
  if (!decrypt(row.api_key_enc)) throw new Error('请先填写 API Key');
  const stamp = now();
  try {
    const reply = await requestOnce(row, [{ role: 'user', content: 'Reply with OK only.' }], { temperature: 0, maxTokens: 16 });
    run('UPDATE ai_providers SET last_test_at=?, last_error=?, status=?, updated_at=? WHERE id=?', [stamp, '', 'active', stamp, id]);
    return { ok: true, reply: String(reply).trim().slice(0, 80) };
  } catch (err) {
    run('UPDATE ai_providers SET last_test_at=?, last_error=?, status=?, updated_at=? WHERE id=?', [stamp, err.message, 'error', stamp, id]);
    return { ok: false, error: err.message };
  }
}

seedProviders();

module.exports = {
  PRESETS, ROUTE_TASKS, seedProviders, listProviders, getProvider, saveProvider,
  deleteProvider, getRoutes, setRoutes, resolveProvider, hasConfiguredProvider,
  chat, testProvider, extractJson
};
