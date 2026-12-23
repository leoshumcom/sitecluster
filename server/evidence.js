'use strict';

/**
 * 批次 7：E-E-A-T 证据层。
 * 每站独立公司主体 + 五类独立证据页（Factory / Quality / Certifications / Cases / Authors）。
 * 不自动编造证书号、客户名或检测数据；只有用户录入并用事实核验过的条目才渲染成页面。
 */

const crypto = require('node:crypto');
const { all, get, run, now, log } = require('./db');

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

const KINDS = {
  factory: { path: '/factory', key: 'factory', en: 'Factory & Capability', zh: '工厂与产能' },
  quality: { path: '/quality', key: 'quality', en: 'Quality Control', zh: '质量控制' },
  certification: { path: '/certifications', key: 'certification', en: 'Certifications & Compliance', zh: '认证与合规' },
  case_study: { path: '/cases', key: 'case_study', en: 'Case Studies', zh: '客户案例' },
  author: { path: '/authors', key: 'author', en: 'Team & Authors', zh: '团队与作者' }
};
const KIND_KEYS = Object.keys(KINDS);
const ENTITY_FIELDS = [
  'legal_name', 'registration_no', 'address', 'phone', 'email', 'tax_id',
  'year_established', 'factory_area', 'employees', 'export_markets', 'cert_numbers_json'
];

function parseJson(v, fallback) {
  if (!v) return fallback;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return fallback; }
}

function normalizeSlug(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

function getEntity(siteId) {
  const row = get('SELECT * FROM site_entities WHERE site_id=?', [siteId]);
  if (row) return { ...row, cert_numbers: parseJson(row.cert_numbers_json, []) };
  const site = get('SELECT id, name, domain, config_json FROM sites WHERE id=?', [siteId]);
  const cfg = parseJson(site?.config_json, {});
  return {
    site_id: siteId,
    legal_name: '', registration_no: '', address: cfg.contact?.address || '',
    phone: cfg.contact?.phone || '', email: cfg.contact?.email || '',
    tax_id: '', year_established: '', factory_area: '', employees: '',
    export_markets: '', cert_numbers: [], cert_numbers_json: '[]',
    created_at: '', updated_at: ''
  };
}

function upsertEntity(siteId, patch = {}) {
  const site = get('SELECT id FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const current = getEntity(siteId);
  const merged = { ...current };
  for (const key of ENTITY_FIELDS) {
    if (patch[key] === undefined) continue;
    if (key === 'cert_numbers_json') continue;
    merged[key] = String(patch[key] ?? '').trim().slice(0, 500);
  }
  let certs = patch.cert_numbers !== undefined ? patch.cert_numbers : parseJson(patch.cert_numbers_json, merged.cert_numbers);
  if (typeof certs === 'string') certs = certs.split(/[;|\n]+/).map((s) => s.trim()).filter(Boolean);
  merged.cert_numbers = Array.isArray(certs) ? certs.map((s) => String(s).trim()).filter(Boolean).slice(0, 40) : [];
  const stamp = now();
  run(`INSERT INTO site_entities
       (site_id, legal_name, registration_no, address, phone, email, tax_id, year_established,
        factory_area, employees, export_markets, cert_numbers_json, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(site_id) DO UPDATE SET
         legal_name=excluded.legal_name, registration_no=excluded.registration_no,
         address=excluded.address, phone=excluded.phone, email=excluded.email, tax_id=excluded.tax_id,
         year_established=excluded.year_established, factory_area=excluded.factory_area,
         employees=excluded.employees, export_markets=excluded.export_markets,
         cert_numbers_json=excluded.cert_numbers_json, updated_at=excluded.updated_at`,
    [siteId, merged.legal_name, merged.registration_no, merged.address, merged.phone, merged.email,
      merged.tax_id, merged.year_established, merged.factory_area, merged.employees,
      merged.export_markets, JSON.stringify(merged.cert_numbers), stamp, stamp]);
  log({ level: 'info', scope: 'evidence', targetId: siteId, action: 'entity.update', message: `更新 ${siteId} 独立公司主体信息` });
  return getEntity(siteId);
}

function hydrateEvidence(row) {
  if (!row) return null;
  return { ...row, facts: parseJson(row.facts_json, []), meta: parseJson(row.meta_json, {}) };
}

function listEvidence(siteId = '', { kind = '', status = '' } = {}) {
  const where = [];
  const params = [];
  if (siteId) { where.push('e.site_id=?'); params.push(siteId); }
  if (kind && KIND_KEYS.includes(kind)) { where.push('e.kind=?'); params.push(kind); }
  if (status) { where.push('e.status=?'); params.push(status); }
  const rows = all(`SELECT e.*, s.domain AS site_domain, s.name AS site_name
                    FROM evidence_items e JOIN sites s ON s.id=e.site_id
                    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                    ORDER BY e.kind, e.created_at ASC`, params);
  return rows.map(hydrateEvidence);
}

function getEvidence(id) {
  return hydrateEvidence(get('SELECT * FROM evidence_items WHERE id=?', [id]));
}

function upsertEvidence(siteId, data = {}) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const kind = String(data.kind || '').trim();
  if (!KIND_KEYS.includes(kind)) throw new Error('证据类型无效');
  const title = String(data.title || '').trim();
  if (!title) throw new Error('证据标题不能为空');
  let slug = normalizeSlug(data.slug || KINDS[kind].path.replace(/^\//, ''));
  if (!slug) slug = KINDS[kind].path.replace(/^\//, '');
  const status = data.status === 'draft' ? 'draft' : 'published';
  const id = data.id || uid('evd');
  const existing = data.id ? get('SELECT * FROM evidence_items WHERE id=? AND site_id=?', [data.id, siteId]) : null;
  if (data.id && !existing) throw new Error('证据条目不存在');
  const facts = Array.isArray(data.facts) ? data.facts.filter((f) => f && String(f.value || '').trim())
    .map((f) => ({ label: String(f.label || '').trim().slice(0, 80), value: String(f.value).trim().slice(0, 160), source: String(f.source || '').trim().slice(0, 160) })).slice(0, 30) : [];
  const meta = data.meta && typeof data.meta === 'object' ? data.meta : {};
  const stamp = now();
  run(`INSERT INTO evidence_items
       (id, site_id, kind, title, slug, summary, body, facts_json, meta_json, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET
         kind=excluded.kind, title=excluded.title, slug=excluded.slug, summary=excluded.summary,
         body=excluded.body, facts_json=excluded.facts_json, meta_json=excluded.meta_json,
         status=excluded.status, updated_at=excluded.updated_at`,
    [id, siteId, kind, title.slice(0, 160), slug, String(data.summary || '').trim().slice(0, 600),
      String(data.body || '').trim().slice(0, 12000), JSON.stringify(facts), JSON.stringify(meta), status, stamp, stamp]);
  log({ level: 'info', scope: 'evidence', targetId: siteId, action: 'evidence.save', message: `${site.domain} 保存证据页 ${kind}：${title}` });
  return getEvidence(id);
}

function deleteEvidence(id) {
  const row = get('SELECT * FROM evidence_items WHERE id=?', [id]);
  if (!row) return false;
  run('DELETE FROM evidence_items WHERE id=?', [id]);
  log({ level: 'info', scope: 'evidence', targetId: row.site_id, action: 'evidence.delete', message: `删除证据页 ${row.title}` });
  return true;
}

/** 实际会渲染到静态站的证据页路径 */
function evidencePaths(siteId) {
  if (!siteId) return [];
  const rows = all(`SELECT DISTINCT kind, slug FROM evidence_items WHERE site_id=? AND status='published' ORDER BY kind`, [siteId]);
  if (!rows.length) return [];
  const paths = ['/evidence'];
  for (const r of rows) {
    const base = KINDS[r.kind]?.path || '/evidence';
    // 同类型多条（如多个案例、多位作者）：索引页 + 各自详情页
    const list = all(`SELECT slug FROM evidence_items WHERE site_id=? AND kind=? AND status='published' ORDER BY created_at`, [siteId, r.kind]);
    if (list.length === 1) paths.push(base);
    else {
      paths.push(base, ...list.map((x) => `${base}/${x.slug}`));
    }
  }
  return [...new Set(paths)];
}

/** 返回站点证据页渲染上下文 */
function evidenceBundle(siteId) {
  const entity = getEntity(siteId);
  const items = listEvidence(siteId, { status: 'published' });
  return { entity, items, byKind: Object.fromEntries(KIND_KEYS.map((k) => [k, items.filter((i) => i.kind === k)])) };
}

/** 聚合站点内可验证事实，供事实密度与数值对账使用 */
function allowedFacts(siteId) {
  const entity = getEntity(siteId);
  const out = [];
  const push = (value, source) => {
    if (value === undefined || value === null || String(value).trim() === '') return;
    out.push({ value: String(value).trim(), source });
  };
  for (const key of ['legal_name', 'registration_no', 'address', 'phone', 'email', 'tax_id',
    'year_established', 'factory_area', 'employees', 'export_markets']) {
    push(entity[key], 'entity.' + key);
  }
  for (const c of entity.cert_numbers || []) push(c, 'entity.cert_numbers');
  for (const item of listEvidence(siteId, { status: 'published' })) {
    push(item.title, `evidence.${item.kind}.title`);
    push(item.summary, `evidence.${item.kind}.summary`);
    push(item.body, `evidence.${item.kind}.body`);
    for (const f of item.facts || []) push(f.value, `evidence.${item.kind}.fact.${f.label}`);
    for (const [k, v] of Object.entries(item.meta || {})) {
      if (Array.isArray(v)) v.forEach((x) => push(x, `evidence.${item.kind}.meta.${k}`));
      else push(v, `evidence.${item.kind}.meta.${k}`);
    }
  }
  try {
    for (const p of all(`SELECT p.* FROM product_site_map m JOIN products p ON p.id=m.product_id
                         WHERE m.site_id=? AND m.status IN ('approved','published') AND p.status='approved'`, [siteId])) {
      const specs = parseJson(p.specs_json, {});
      for (const [k, v] of Object.entries(specs)) push(`${k}: ${v}`, `product.${p.sku}.spec.${k}`);
      for (const a of parseJson(p.applications_json, [])) push(a, `product.${p.sku}.application`);
      for (const c of parseJson(p.certifications_json, [])) push(c, `product.${p.sku}.certification`);
      push(p.price_text, `product.${p.sku}.price_text`);
      push(p.moq, `product.${p.sku}.moq`);
      push(p.lead_time, `product.${p.sku}.lead_time`);
    }
  } catch {}
  return out;
}

function overview() {
  const entityCount = get('SELECT COUNT(*) AS n FROM site_entities').n;
  const items = all(`SELECT e.*, s.domain FROM evidence_items e JOIN sites s ON s.id=e.site_id ORDER BY e.created_at DESC`);
  const byKind = Object.fromEntries(KIND_KEYS.map((k) => [k, items.filter((i) => i.kind === k).length]));
  const sitesWithEntity = all(`SELECT s.id, s.domain, s.name, s.lang,
                                      (SELECT COUNT(*) FROM evidence_items e WHERE e.site_id=s.id AND e.status='published') AS evidence_count,
                                      (SELECT COUNT(*) FROM site_entities en WHERE en.site_id=s.id AND (en.legal_name<>'' OR en.registration_no<>'' OR en.cert_numbers_json<>'[]')) AS entity_ready
                               FROM sites s ORDER BY s.domain`);
  return { entityCount, totalItems: items.length, byKind, sites: sitesWithEntity, kinds: KINDS };
}

module.exports = {
  KINDS, KIND_KEYS, ENTITY_FIELDS, getEntity, upsertEntity,
  listEvidence, getEvidence, upsertEvidence, deleteEvidence,
  evidencePaths, evidenceBundle, allowedFacts, overview, parseJson
};
