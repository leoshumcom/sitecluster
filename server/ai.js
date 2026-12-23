'use strict';

const { all, get, run, log, now } = require('./db');
const { encrypt, decrypt, maskToken } = require('./crypto');

const PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', kind: 'text', vendor: 'openai-compatible', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', name: '通义千问', kind: 'text', vendor: 'openai-compatible', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'doubao', name: '豆包', kind: 'text', vendor: 'openai-compatible', base_url: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-pro-32k' },
  { id: 'openai', name: 'OpenAI', kind: 'text', vendor: 'openai-compatible', base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'claude', name: 'Anthropic Claude', kind: 'text', vendor: 'anthropic', base_url: 'https://api.anthropic.com/v1', model: 'claude-3-5-haiku-latest' },
  { id: 'openai-image', name: 'OpenAI 图片', kind: 'image', vendor: 'openai-compatible', base_url: 'https://api.openai.com/v1', model: 'gpt-image-1' },
  { id: 'doubao-image', name: '豆包 Seedream 图片', kind: 'image', vendor: 'openai-compatible', base_url: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seedream-3-0-t2i-250415' }
];

const ROUTE_TASKS = ['expand', 'outline', 'draft', 'qa', 'image'];
const TEXT_ROUTE_TASKS = ['expand', 'outline', 'draft', 'qa'];
const DEFAULT_ROUTES = { expand: '', outline: '', draft: '', qa: '', image: '' };

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// 只在新库首次初始化时写入预设；用户删除任何模型（含预设）后重启不再复活。
function seedProviders() {
  if (get("SELECT value FROM settings WHERE key='ai_providers_seeded'")) return;
  for (const p of PRESETS) {
    const exists = get('SELECT id FROM ai_providers WHERE id=?', [p.id]);
    if (!exists) {
      const stamp = now();
      run(`INSERT INTO ai_providers (id, name, kind, vendor, base_url, model, api_key_enc, status, is_default, created_at, updated_at)
           VALUES (?,?,?,?,?,?,'','active',0,?,?)`,
        [p.id, p.name, p.kind, p.vendor, p.base_url, p.model, stamp, stamp]);
    }
  }
  setSetting('ai_providers_seeded', '1');
}

function serializeProvider(row) {
  let key = '';
  try { key = decrypt(row.api_key_enc); } catch { key = ''; }
  return {
    id: row.id,
    name: row.name,
    kind: row.kind || 'text',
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

function clearRoutesFor(id) {
  const routes = getRoutes();
  let changed = false;
  for (const task of ROUTE_TASKS) {
    if (routes[task] === id) { routes[task] = ''; changed = true; }
  }
  if (changed) setRoutes(routes);
}

function saveProvider(payload) {
  const id = String(payload.id || '').trim() || uid('ai');
  const existing = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  const name = String(payload.name || '').trim() || (existing?.name || id);
  const kind = payload.kind === 'image' ? 'image' : (payload.kind === 'text' ? 'text' : (existing?.kind || 'text'));
  const vendor = payload.vendor === 'anthropic' ? 'anthropic' : 'openai-compatible';
  const baseUrl = String(payload.baseUrl ?? existing?.base_url ?? '').trim().replace(/\/+$/, '');
  const model = String(payload.model ?? existing?.model ?? '').trim();
  const rawKey = String(payload.apiKey || '').trim();
  const keyEnc = rawKey ? encrypt(rawKey) : (existing?.api_key_enc || '');
  const status = ['active', 'disabled', 'error'].includes(payload.status) ? payload.status : (existing?.status || 'active');
  const isDefault = payload.isDefault === undefined ? (existing?.is_default || 0) : (payload.isDefault ? 1 : 0);
  const stamp = now();

  if (isDefault) run('UPDATE ai_providers SET is_default=0 WHERE kind=?', [kind]);
  if (existing) {
    run(`UPDATE ai_providers SET name=?, kind=?, vendor=?, base_url=?, model=?, api_key_enc=?, status=?, is_default=?, last_error='', updated_at=? WHERE id=?`,
      [name, kind, vendor, baseUrl, model, keyEnc, status, isDefault, stamp, id]);
    if (existing.kind !== kind) clearRoutesFor(id);
  } else {
    run(`INSERT INTO ai_providers (id, name, kind, vendor, base_url, model, api_key_enc, status, is_default, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id, name, kind, vendor, baseUrl, model, keyEnc, status, isDefault, stamp, stamp]);
  }
  log({ level: 'info', scope: 'ai', targetId: id, action: 'provider.save', message: `保存 AI ${kind === 'image' ? '图片' : '文本'}模型「${name}」(${model || '未设模型'})` });
  return getProvider(id);
}

function deleteProvider(id) {
  const row = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  if (!row) return false;
  run('DELETE FROM ai_providers WHERE id=?', [id]);
  clearRoutesFor(id);
  log({ level: 'warn', scope: 'ai', targetId: id, action: 'provider.delete', message: `删除 AI 模型「${row.name}」` });
  return true;
}

function getRoutes() {
  let saved = {};
  try { saved = JSON.parse(getSettingJson('ai_routes', '{}')); } catch { saved = {}; }
  return { ...DEFAULT_ROUTES, ...saved };
}

function setRoutes(routes = {}) {
  const clean = {};
  const byId = new Map(all('SELECT id, kind FROM ai_providers').map((r) => [r.id, r.kind || 'text']));
  for (const task of ROUTE_TASKS) {
    if (routes[task] === undefined) continue;
    const id = String(routes[task] || '');
    const expected = task === 'image' ? 'image' : 'text';
    clean[task] = id && byId.get(id) === expected ? id : '';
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

function resolveProvider(task = 'draft', kind = null) {
  const wantImage = kind === 'image' || task === 'image';
  const wantKind = wantImage ? 'image' : 'text';
  const routes = getRoutes();
  const candidates = [
    wantImage ? routes.image : routes[task],
    routes.expand,
    get('SELECT id FROM ai_providers WHERE is_default=1 AND kind=?', [wantKind])?.id
  ];
  for (const id of candidates) {
    if (!id) continue;
    const row = get('SELECT * FROM ai_providers WHERE id=? AND status=? AND kind=?', [id, 'active', wantKind]);
    if (row && decrypt(row.api_key_enc)) return row;
  }
  const fallback = all("SELECT * FROM ai_providers WHERE status='active' AND kind=? ORDER BY is_default DESC, created_at ASC", [wantKind])
    .find((r) => Boolean(decrypt(r.api_key_enc)));
  return fallback || null;
}

function hasConfiguredProvider(kind = 'text') {
  return Boolean(resolveProvider(kind === 'image' ? 'image' : 'draft', kind));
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
  let row = providerId
    ? get('SELECT * FROM ai_providers WHERE id=? AND status=? AND kind=?', [providerId, 'active', 'text'])
    : resolveProvider(task, 'text');
  if (!row || !decrypt(row.api_key_enc)) {
    const err = new Error('未配置可用的文本模型 Key，请在「AI 模型」中填入文本模型 API Key 后启用真实生成；当前可使用本地确定性引擎');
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

// OpenAI 兼容图片接口：有原图走 images/edits（图生图/去 logo/换场景），无原图走 images/generations。
async function generateImage({ prompt = '', sourceBuffer = null, size = '1024x1024', providerId = null } = {}) {
  const row = providerId
    ? get('SELECT * FROM ai_providers WHERE id=? AND status=? AND kind=?', [providerId, 'active', 'image'])
    : resolveProvider('image', 'image');
  if (!row || !decrypt(row.api_key_enc)) {
    const err = new Error('未配置可用的图片模型 Key，请在「AI 模型」中新增图片模型并填入 API Key');
    err.code = 'NO_IMAGE_PROVIDER';
    throw err;
  }
  const key = decrypt(row.api_key_enc);
  const baseUrl = row.base_url.replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    let res;
    if (sourceBuffer) {
      const form = new FormData();
      form.append('image', new Blob([sourceBuffer], { type: 'image/png' }), 'source.png');
      form.append('model', row.model);
      form.append('prompt', String(prompt).slice(0, 2000));
      form.append('size', size);
      form.append('n', '1');
      form.append('response_format', 'b64_json');
      res = await fetch(`${baseUrl}/images/edits`, {
        method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: controller.signal
      });
    } else {
      res = await fetch(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: row.model, prompt: String(prompt).slice(0, 2000), size, n: 1, response_format: 'b64_json' }),
        signal: controller.signal
      });
    }
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`图片模型接口 ${res.status}: ${text.slice(0, 260)}`);
      err.status = res.status;
      throw err;
    }
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('图片模型返回非 JSON 响应'); }
    const item = data.data?.[0] || data.images?.[0];
    if (item?.b64_json) return Buffer.from(item.b64_json, 'base64');
    if (item?.url) {
      const imgRes = await fetch(item.url, { signal: controller.signal });
      if (!imgRes.ok) throw new Error(`下载生成图片失败 HTTP ${imgRes.status}`);
      return Buffer.from(await imgRes.arrayBuffer());
    }
    throw new Error('图片模型响应缺少 b64_json 或 url');
  } catch (err) {
    run('UPDATE ai_providers SET last_error=?, updated_at=? WHERE id=?', [err.message, now(), row.id]);
    log({ level: 'error', scope: 'ai', targetId: row.id, action: 'ai.image.fail', message: `AI 图片生成失败: ${err.message}` });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function testProvider(id) {
  const row = get('SELECT * FROM ai_providers WHERE id=?', [id]);
  if (!row) throw new Error('AI 模型不存在');
  if (!decrypt(row.api_key_enc)) throw new Error('请先填写 API Key');
  const stamp = now();
  try {
    if ((row.kind || 'text') === 'image') {
      const buf = await generateImage({ prompt: 'A simple white ceramic mug on a clean table, studio lighting', size: '512x512', providerId: id });
      run('UPDATE ai_providers SET last_test_at=?, last_error=?, status=?, updated_at=? WHERE id=?', [stamp, '', 'active', stamp, id]);
      return { ok: true, reply: `图片模型可用，返回 ${buf.length} 字节` };
    }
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
  PRESETS, ROUTE_TASKS, TEXT_ROUTE_TASKS, seedProviders, listProviders, getProvider, saveProvider,
  deleteProvider, getRoutes, setRoutes, resolveProvider, hasConfiguredProvider,
  chat, generateImage, testProvider, extractJson
};
