'use strict';

const { all, get, run, log, now, getSetting, setSetting } = require('./db');
const { uid } = require('./deployer');
const i18n = require('./i18n');

const STATUSES = ['new', 'contacted', 'qualified', 'closed', 'spam'];
const STATUS_LABELS = {
  new: '新线索', contacted: '已联系', qualified: '已确认资质', closed: '已关闭', spam: '垃圾'
};
const MAX_CAPTURE_PER_MIN = 12;
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;
const FIELD_LIMITS = {
  name: 120, email: 180, phone: 60, company: 180, message: 3000, note: 2000
};

const hitsByIp = new Map();

function cleanText(value, max = 500) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function normalizePath(value) {
  let p = cleanText(value, 300).split(/[?#]/)[0].replace(/\\/g, '/');
  if (!p.startsWith('/')) p = '/' + p;
  return p.replace(/\/{2,}/g, '/');
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function rateLimited(ip) {
  const stamp = Date.now();
  const recent = (hitsByIp.get(ip) || []).filter((t) => stamp - t < 60 * 1000);
  recent.push(stamp);
  hitsByIp.set(ip, recent);
  if (hitsByIp.size > 5000) {
    for (const [k, v] of hitsByIp) if (stamp - v[v.length - 1] > 60 * 1000) hitsByIp.delete(k);
  }
  return recent.length > MAX_CAPTURE_PER_MIN;
}

function resolveSite(payload, meta = {}) {
  const candidates = [
    payload.site_id, payload.siteId,
    payload.domain,
    meta.originHost, meta.refererHost
  ].map((v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''));
  for (const domain of candidates.filter(Boolean)) {
    const row = get('SELECT id, domain FROM sites WHERE lower(domain)=?', [domain]);
    if (row) return row;
  }
  return null;
}

/**
 * 公网表单接收：支持原生 HTML form（application/x-www-form-urlencoded）与 JSON。
 * 仅接收系统已登记的域名，蜜罐拦截 + IP 限流 + 重复提交去重。
 */
function capture(payload = {}, meta = {}) {
  const ip = cleanText(meta.ip || '', 64);
  if (ip && rateLimited(ip)) return { ok: false, statusCode: 429, error: '提交过于频繁，请稍后再试' };

  const site = resolveSite(payload, meta);
  if (!site) return { ok: false, statusCode: 400, error: '未知站点域名，线索未接收' };

  const honeypot = cleanText(payload.website || payload.company_website || payload.honeypot || '', 200);
  const data = {
    name: cleanText(payload.name, FIELD_LIMITS.name),
    email: cleanText(payload.email, FIELD_LIMITS.email).toLowerCase(),
    phone: cleanText(payload.phone, FIELD_LIMITS.phone),
    company: cleanText(payload.company, FIELD_LIMITS.company),
    message: cleanText(payload.message, FIELD_LIMITS.message)
  };
  const pagePath = normalizePath(payload.page_path || payload.pagePath || '/');
  const ua = cleanText(meta.userAgent || '', 300);

  const isSpam = Boolean(honeypot) || (data.message.match(/https?:\/\//gi) || []).length >= 4;
  if (!isSpam) {
    if (data.email && !validEmail(data.email)) return { ok: false, statusCode: 400, error: '邮箱格式不正确' };
    if (!data.email && !data.phone) return { ok: false, statusCode: 400, error: '请填写邮箱或电话' };
    if (!data.message && !data.company) return { ok: false, statusCode: 400, error: '请填写需求或公司名称' };
  }

  const stamp = now();
  const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
  const dup = get(
    `SELECT * FROM leads WHERE domain=? AND page_path=? AND email=? AND phone=? AND message=? AND created_at>=? ORDER BY created_at DESC LIMIT 1`,
    [site.domain, pagePath, data.email, data.phone, data.message, since]
  );
  if (dup) return { ok: true, duplicate: true, lead: serializeLead(dup), statusCode: 200 };

  const id = uid('lead');
  run(
    `INSERT INTO leads (id, site_id, domain, page_path, name, email, phone, company, message, ip, user_agent, status, note, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, site.id, site.domain, pagePath, data.name, data.email, data.phone, data.company, data.message,
      ip, ua, isSpam ? 'spam' : 'new', isSpam ? '蜜罐或链接特征自动拦截' : '', stamp, stamp]
  );
  const row = get('SELECT * FROM leads WHERE id=?', [id]);
  log({
    level: isSpam ? 'warn' : 'success',
    scope: 'lead',
    targetId: id,
    action: isSpam ? 'lead.spam' : 'lead.capture',
    message: `${isSpam ? '拦截疑似垃圾线索' : '收到新线索'} ${site.domain}${pagePath}${data.company ? ' · ' + data.company : ''}`,
    detail: { siteId: site.id, pagePath, email: data.email, ip }
  });
  if (!isSpam) {
    const mailer = require('./mailer');
    setImmediate(() => { mailer.notifyLead(row).catch(() => {}); });
  }
  return { ok: true, lead: serializeLead(row), statusCode: 200 };
}

function serializeLead(row) {
  return { ...row, status_label: STATUS_LABELS[row.status] || row.status };
}

function buildWhere(filters = {}) {
  const where = [];
  const params = [];
  if (filters.status && STATUSES.includes(filters.status)) { where.push('status=?'); params.push(filters.status); }
  if (filters.siteId) { where.push('site_id=?'); params.push(filters.siteId); }
  if (filters.from) { where.push('created_at>=?'); params.push(String(filters.from)); }
  if (filters.to) { where.push('created_at<=?'); params.push(String(filters.to)); }
  const q = String(filters.q || '').trim();
  if (q) {
    where.push('(name LIKE ? OR email LIKE ? OR phone LIKE ? OR company LIKE ? OR message LIKE ? OR domain LIKE ? OR page_path LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like);
  }
  return { clause: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

function listLeads(filters = {}) {
  const { clause, params } = buildWhere(filters);
  const limit = Math.min(500, Math.max(1, Number(filters.limit) || 100));
  const offset = Math.max(0, Number(filters.offset) || 0);
  const items = all(`SELECT * FROM leads ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, limit, offset]).map(serializeLead);
  return {
    items,
    total: get(`SELECT COUNT(*) AS n FROM leads ${clause}`, params).n,
    stats: stats(),
    endpoint: getSetting('lead_endpoint', '')
  };
}

function stats() {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of all('SELECT status, COUNT(*) AS n FROM leads GROUP BY status')) byStatus[r.status] = r.n;
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  return {
    total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    byStatus,
    newCount: byStatus.new,
    today: get('SELECT COUNT(*) AS n FROM leads WHERE created_at>=?', [today + 'T00:00:00.000Z']).n,
    last7Days: get('SELECT COUNT(*) AS n FROM leads WHERE created_at>=?', [weekAgo]).n,
    qualifiedRate: byStatus.new + byStatus.contacted + byStatus.qualified + byStatus.closed
      ? Math.round(byStatus.qualified / (byStatus.new + byStatus.contacted + byStatus.qualified + byStatus.closed) * 1000) / 10 : 0
  };
}

/** 站点维度效果统计：GSC 曝光/点击 + 线索转化 */
function overview({ windowDays = 30, siteId = '' } = {}) {
  const days = Math.max(1, Number(windowDays) || 30);
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
  const siteRows = siteId ? all('SELECT id, domain, name FROM sites WHERE id=?', [siteId]) : all('SELECT id, domain, name FROM sites ORDER BY domain');
  const gscRows = all(
    `SELECT site_id, SUM(impressions) AS impressions, SUM(clicks) AS clicks
     FROM gsc_metrics WHERE date>=? GROUP BY site_id`,
    [since.slice(0, 10)]
  );
  const leadRows = all(
    `SELECT site_id, COUNT(*) AS total,
            SUM(CASE WHEN status='new' THEN 1 ELSE 0 END) AS new_count,
            SUM(CASE WHEN status='qualified' THEN 1 ELSE 0 END) AS qualified,
            SUM(CASE WHEN status='spam' THEN 1 ELSE 0 END) AS spam
     FROM leads WHERE created_at>=? GROUP BY site_id`,
    [since]
  );
  const gscBySite = new Map(gscRows.map((r) => [r.site_id, r]));
  const leadBySite = new Map(leadRows.map((r) => [r.site_id, r]));

  const bySite = siteRows.map((s) => {
    const g = gscBySite.get(s.id) || { impressions: 0, clicks: 0 };
    const l = leadBySite.get(s.id) || { total: 0, new_count: 0, qualified: 0, spam: 0 };
    const validLeads = l.total - l.spam;
    return {
      site_id: s.id, domain: s.domain, name: s.name,
      impressions: g.impressions, clicks: g.clicks, ctr: g.impressions ? Math.round(g.clicks / g.impressions * 10000) / 10000 : 0,
      leads: l.total, new_leads: l.new_count, qualified: l.qualified, spam: l.spam,
      leadsPer1kClicks: g.clicks ? Math.round(validLeads / g.clicks * 100000) / 100 : 0
    };
  }).sort((a, b) => b.leads - a.leads || b.clicks - a.clicks);

  const trendRows = all(
    `SELECT substr(created_at,1,10) AS date,
            COUNT(*) AS total,
            SUM(CASE WHEN status='spam' THEN 0 ELSE 1 END) AS valid
     FROM leads WHERE created_at>=? GROUP BY substr(created_at,1,10) ORDER BY date ASC`,
    [since]
  );

  const totals = bySite.reduce((a, s) => ({
    impressions: a.impressions + s.impressions,
    clicks: a.clicks + s.clicks,
    leads: a.leads + s.leads,
    new_leads: a.new_leads + s.new_leads,
    qualified: a.qualified + s.qualified,
    spam: a.spam + s.spam
  }), { impressions: 0, clicks: 0, leads: 0, new_leads: 0, qualified: 0, spam: 0 });
  totals.ctr = totals.impressions ? Math.round(totals.clicks / totals.impressions * 10000) / 10000 : 0;
  totals.leadsPer1kClicks = totals.clicks ? Math.round((totals.leads - totals.spam) / totals.clicks * 100000) / 100 : 0;

  return {
    windowDays: days,
    totals,
    stats: stats(),
    byStatus: STATUSES.map((s) => ({ status: s, label: STATUS_LABELS[s], count: stats().byStatus[s] })),
    bySite,
    trend: trendRows,
    endpoint: getSetting('lead_endpoint', ''),
    statuses: STATUS_LABELS
  };
}

function updateLead(id, patch = {}) {
  const row = get('SELECT * FROM leads WHERE id=?', [id]);
  if (!row) return null;
  const fields = [];
  const params = [];
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new Error(`无效状态：${patch.status}`);
    fields.push('status=?'); params.push(patch.status);
  }
  if (patch.note !== undefined) { fields.push('note=?'); params.push(cleanText(patch.note, FIELD_LIMITS.note)); }
  for (const key of ['name', 'email', 'phone', 'company', 'message']) {
    if (patch[key] !== undefined) {
      if (key === 'email' && patch.email && !validEmail(cleanText(patch.email, FIELD_LIMITS.email))) throw new Error('邮箱格式不正确');
      fields.push(`${key}=?`); params.push(cleanText(patch[key], FIELD_LIMITS[key]));
    }
  }
  if (!fields.length) return serializeLead(row);
  fields.push('updated_at=?'); params.push(now());
  run(`UPDATE leads SET ${fields.join(',')} WHERE id=?`, [...params, id]);
  log({ level: 'info', scope: 'lead', targetId: id, action: 'lead.update', message: `更新线索 ${row.domain}（${patch.status || '备注/资料'}）` });
  return serializeLead(get('SELECT * FROM leads WHERE id=?', [id]));
}

function batchUpdate(ids, patch = {}) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) throw new Error('请选择要处理的线索');
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw new Error(`无效状态：${patch.status}`);
  let changed = 0;
  for (const id of list) if (updateLead(id, patch)) changed++;
  return { changed };
}

function deleteLead(id) {
  const row = get('SELECT * FROM leads WHERE id=?', [id]);
  if (!row) return false;
  run('DELETE FROM leads WHERE id=?', [id]);
  log({ level: 'warn', scope: 'lead', targetId: id, action: 'lead.delete', message: `删除线索 ${row.domain} / ${row.email || row.company || id}` });
  return true;
}

function csvCell(value, protectFormula = true) {
  let s = String(value ?? '');
  if (protectFormula && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function exportCsv(filters = {}) {
  const { clause, params } = buildWhere(filters);
  const rows = all(`SELECT * FROM leads ${clause} ORDER BY created_at DESC LIMIT 5000`, params);
  const header = ['ID', '时间', '域名', '页面', '状态', '姓名', '邮箱', '电话', '公司', '需求', '备注', 'IP'];
  const lines = [header.map((h) => csvCell(h, false)).join(',')];
  for (const r of rows) {
    lines.push([
      r.id, r.created_at, r.domain, r.page_path, STATUS_LABELS[r.status] || r.status,
      r.name, r.email, r.phone, r.company, r.message, r.note, r.ip
    ].map((v) => csvCell(v)).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function setEndpoint(value) {
  const url = String(value || '').trim();
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('接收地址必须是完整的 http(s) URL');
  setSetting('lead_endpoint', url);
  return url;
}

function hostOf(value) {
  try { return new URL(value).hostname; } catch { return ''; }
}

function corsHeaders(req) {
  const origin = String(req.headers.origin || '');
  const originHost = hostOf(origin);
  const allowed = originHost && get('SELECT id FROM sites WHERE lower(domain)=?', [originHost]);
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  };
  if (allowed) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function readCaptureBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 64 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      const type = String(req.headers['content-type'] || '').toLowerCase();
      if (type.includes('application/x-www-form-urlencoded')) {
        const payload = {};
        for (const [k, v] of new URLSearchParams(data)) payload[k] = v;
        return resolve({ payload, form: true });
      }
      if (!data.trim()) return resolve({ payload: {}, form: false });
      try { resolve({ payload: JSON.parse(data), form: false }); }
      catch { reject(new Error('请求格式错误')); }
    });
    req.on('error', reject);
  });
}

function thankYouHtml(title, message, ok, langCode = 'en') {
  const info = i18n.langInfo(langCode);
  return `<!DOCTYPE html><html lang="${info.htmlLang}" dir="${info.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;background:#f6f8fb;color:#172033}main{max-width:460px;padding:40px 28px;background:#fff;border:1px solid #e3e8f0;border-radius:12px;text-align:center}h1{font-size:1.35rem;margin:0 0 10px;color:${ok ? '#0f766e' : '#b91c1c'}}p{margin:0;color:#4b5563}</style></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

/** 公网无鉴权接收端：仅允许 POST / OPTIONS，支持原生 HTML 表单直连（0 JS） */
async function handleCaptureRequest(req, res) {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }
  try {
    const { payload, form } = await readCaptureBody(req);
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const meta = {
      ip,
      userAgent: String(req.headers['user-agent'] || ''),
      originHost: hostOf(req.headers.origin || ''),
      refererHost: hostOf(req.headers.referer || '')
    };
    const result = capture(payload, meta);
    if (form) {
      const domain = result.lead?.domain || '';
      const siteLang = domain ? get('SELECT lang FROM sites WHERE domain=?', [domain])?.lang : null;
      const code = i18n.normalizeLang(siteLang) || i18n.legacyLang(siteLang) || 'en';
      const d = i18n.dictFor(code);
      const html = result.ok
        ? thankYouHtml(d.thanksTitle, d.thanksMessage, true, code)
        : thankYouHtml(d.failTitle, d.failMessage, false, code);
      res.writeHead(result.statusCode || 200, { ...cors, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(result.statusCode || 200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(result.ok ? { ok: true, duplicate: Boolean(result.duplicate), id: result.lead.id, status: result.lead.status } : { ok: false, error: result.error }));
  } catch (err) {
    res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: err.message || '请求格式错误' }));
  }
}

module.exports = {
  STATUSES, STATUS_LABELS,
  capture, listLeads, overview, stats, updateLead, batchUpdate, deleteLead, exportCsv, setEndpoint,
  handleCaptureRequest, normalizePath
};
