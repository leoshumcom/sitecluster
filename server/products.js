'use strict';

const crypto = require('node:crypto');
const { all, get, run, log, now } = require('./db');
const { normalizeProduct, sha } = require('./crawler');
const { chat } = require('./ai');

const ANGLES = [
  { key: 'compliance', label: '认证与合规', hint: 'Certifications, standards, documentation, destination market compliance' },
  { key: 'application', label: '应用场景与选型', hint: 'Operating conditions, industry use cases, selection constraints' },
  { key: 'supply', label: '交期与采购', hint: 'MOQ, lead time, packaging, consolidated shipping, tiered purchasing' },
  { key: 'engineering', label: '工艺与参数', hint: 'Material, tolerance, process, inspection, technical specification depth' },
  { key: 'total_cost', label: '全生命周期成本', hint: 'Service life, maintenance, failure prevention, total cost of ownership' }
];

function parseJson(v, fallback = null) {
  if (!v) return fallback;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return fallback; }
}

function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const firstLine = clean.split('\n')[0];
  const delim = [',', ';', '\t'].sort((a, b) => (firstLine.split(b).length - firstLine.split(a).length))[0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  const headers = rows.shift().map((h) => h.trim().toLowerCase());
  return rows.filter((r) => r.some((c) => String(c).trim())).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => { if (h) obj[h] = String(r[idx] ?? '').trim(); });
    return obj;
  });
}

const COLUMN_ALIASES = {
  sku: ['sku', 'model', 'code', 'item_no', '型号', '产品编号', '货号'],
  title: ['title', 'name', 'product_name', 'product', '名称', '产品名称', '品名'],
  category: ['category', 'type', 'series', '类目', '分类', '类别'],
  brand_line: ['brand_line', 'brand', 'line', '品牌', '系列'],
  summary: ['summary', 'description', 'desc', 'intro', '介绍', '描述', '简介'],
  specs: ['specs', 'specifications', 'parameters', 'spec', '参数', '规格'],
  applications: ['applications', 'application', 'usage', '应用场景', '应用', '用途'],
  price_text: ['price', 'price_text', 'unit_price', '价格', '单价'],
  moq: ['moq', 'min_order', '最小起订量', '起订量'],
  lead_time: ['lead_time', 'delivery', '交期', '交货期'],
  certifications: ['certifications', 'certificates', 'cert', '认证', '资质'],
  image_urls: ['image_urls', 'images', 'image', 'img', '图片', '主图']
};

function pick(row, field) {
  for (const key of COLUMN_ALIASES[field] || []) {
    if (row[key] !== undefined && row[key] !== '') return row[key];
  }
  return '';
}

function parseKeyValue(text) {
  if (!text) return {};
  if (text.trim().startsWith('{')) return parseJson(text, {}) || {};
  const out = {};
  for (const part of String(text).split(/[;|\n]+/)) {
    const m = part.match(/^\s*([^:：=]+)\s*[:：=]\s*(.+)$/);
    if (m) out[m[1].trim()] = m[2].trim();
  }
  return out;
}

function parseList(text) {
  if (!text) return [];
  if (Array.isArray(text)) return text;
  if (text.trim().startsWith('[')) return parseJson(text, []) || [];
  return String(text).split(/[;|、\n]+/).map((x) => x.trim()).filter(Boolean);
}

function upsertProduct(raw, sourceId = '') {
  const normalized = normalizeProduct(raw, { id: sourceId });
  if (!normalized) return null;
  const stamp = now();
  const id = 'prod_' + (normalized.source_id ? sha(normalized.source_id + '|' + normalized.sku).slice(0, 14) : crypto.randomBytes(7).toString('hex'));
  run(`INSERT INTO products
         (id, source_id, source_url, sku, title, category, brand_line, summary, specs_json, applications_json,
          price_text, moq, lead_time, certifications_json, image_urls_json, facts_json, keywords_json, content_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)
       ON CONFLICT(source_id, sku) DO UPDATE SET
         source_url=excluded.source_url, title=excluded.title, category=excluded.category, brand_line=excluded.brand_line,
         summary=excluded.summary, specs_json=excluded.specs_json, applications_json=excluded.applications_json,
         price_text=excluded.price_text, moq=excluded.moq, lead_time=excluded.lead_time,
         certifications_json=excluded.certifications_json, image_urls_json=excluded.image_urls_json,
         facts_json=excluded.facts_json, keywords_json=excluded.keywords_json, content_hash=excluded.content_hash,
         updated_at=excluded.updated_at`,
    [id, normalized.source_id, normalized.source_url, normalized.sku, normalized.title, normalized.category,
      normalized.brand_line, normalized.summary, JSON.stringify(normalized.specs), JSON.stringify(normalized.applications),
      normalized.price_text, normalized.moq, normalized.lead_time, JSON.stringify(normalized.certifications),
      JSON.stringify(normalized.image_urls), JSON.stringify(normalized.facts), JSON.stringify(normalized.keywords),
      normalized.content_hash, stamp, stamp]);
  return get('SELECT * FROM products WHERE source_id=? AND sku=?', [normalized.source_id, normalized.sku]);
}

function mergeDuplicateItems(items) {
  const merged = new Map();
  for (const item of items) {
    const n = normalizeProduct(item, { id: '' });
    if (!n) continue;
    const prev = merged.get(n.sku);
    if (!prev) { merged.set(n.sku, n); continue; }
    const pickLonger = (a, b) => String(b || '').length > String(a || '').length ? b : a;
    prev.summary = pickLonger(prev.summary, n.summary);
    prev.title = pickLonger(prev.title, n.title);
    prev.category = pickLonger(prev.category, n.category);
    prev.brand_line = pickLonger(prev.brand_line, n.brand_line);
    prev.price_text = pickLonger(prev.price_text, n.price_text);
    prev.moq = pickLonger(prev.moq, n.moq);
    prev.lead_time = pickLonger(prev.lead_time, n.lead_time);
    prev.specs = { ...n.specs, ...prev.specs };
    prev.applications = [...new Set([...prev.applications, ...n.applications])].slice(0, 12);
    prev.certifications = [...new Set([...prev.certifications, ...n.certifications])].slice(0, 12);
    prev.image_urls = [...new Set([...prev.image_urls, ...n.image_urls])].slice(0, 8);
    prev.keywords = [...new Set([...prev.keywords, ...n.keywords])].slice(0, 16);
    prev.facts = [...Object.entries(prev.specs).slice(0, 12).map(([k, v]) => `${k}: ${v}`), ...prev.applications.slice(0, 4)];
    prev.content_hash = sha([prev.title, prev.summary, JSON.stringify(prev.specs), prev.price_text].join('|'));
  }
  return [...merged.values()];
}

function saveCrawlResults(items, sourceId) {
  const saved = [];
  for (const item of mergeDuplicateItems(items)) {
    const row = upsertProduct(item, sourceId);
    if (row) saved.push(row);
  }
  if (sourceId) run('UPDATE product_sources SET product_count=?, updated_at=? WHERE id=?', [saved.length, now(), sourceId]);
  return saved;
}

function importCsv(text, { sourceId = '', sourceName = 'CSV 导入' } = {}) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('CSV 没有可导入的数据行');
  let sid = sourceId;
  if (!sid) {
    sid = 'src_' + crypto.randomBytes(6).toString('hex');
    const stamp = now();
    run(`INSERT INTO product_sources (id, name, base_url, kind, status, config_json, created_at, updated_at)
         VALUES (?, ?, '', 'csv', 'success', '{}', ?, ?)`, [sid, sourceName, stamp, stamp]);
  }
  const saved = saveCrawlResults(rows.map((r) => ({
    sku: pick(r, 'sku'),
    title: pick(r, 'title'),
    category: pick(r, 'category'),
    brand_line: pick(r, 'brand_line'),
    summary: pick(r, 'summary'),
    specs: parseKeyValue(pick(r, 'specs')),
    applications: parseList(pick(r, 'applications')),
    price_text: pick(r, 'price_text'),
    moq: pick(r, 'moq'),
    lead_time: pick(r, 'lead_time'),
    certifications: parseList(pick(r, 'certifications')),
    image_urls: parseList(pick(r, 'image_urls'))
  })), sid);
  return { sourceId: sid, imported: saved.length, rows: rows.length };
}

function hydrate(row) {
  if (!row) return null;
  return {
    ...row,
    specs: parseJson(row.specs_json, {}) || {},
    applications: parseJson(row.applications_json, []) || [],
    certifications: parseJson(row.certifications_json, []) || [],
    image_urls: parseJson(row.image_urls_json, []) || [],
    facts: parseJson(row.facts_json, []) || [],
    keywords: parseJson(row.keywords_json, []) || []
  };
}

function listProducts({ q = '', sourceId = '', status = '', limit = 100, offset = 0 } = {}) {
  const where = [];
  const params = [];
  if (q) { where.push('(title LIKE ? OR sku LIKE ? OR category LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (sourceId) { where.push('source_id=?'); params.push(sourceId); }
  if (status) { where.push('status=?'); params.push(status); }
  const sql = `SELECT * FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
  const total = get(`SELECT COUNT(*) AS n FROM products ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`, params).n;
  return { total, items: all(sql, [...params, Math.min(500, Number(limit) || 100), Math.max(0, Number(offset) || 0)]).map(hydrate) };
}

function mapProduct(productId, siteId, opts = {}) {
  const product = get('SELECT * FROM products WHERE id=?', [productId]);
  const site = get('SELECT id FROM sites WHERE id=?', [siteId]);
  if (!product) throw new Error('产品不存在');
  if (!site) throw new Error('站点不存在');
  const angle = opts.angle || ANGLES[0].key;
  const keywords = Array.isArray(opts.keywords) ? opts.keywords : (parseJson(product.keywords_json, []) || []).slice(0, 6);
  const stamp = now();
  run(`INSERT INTO product_site_map (id, product_id, site_id, angle, target_keywords_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(product_id, site_id) DO UPDATE SET
         angle=excluded.angle, target_keywords_json=excluded.target_keywords_json, status=excluded.status, updated_at=excluded.updated_at`,
    ['pmap_' + crypto.randomBytes(6).toString('hex'), productId, siteId, angle, JSON.stringify(keywords), opts.status || 'approved', stamp, stamp]);
  return get('SELECT * FROM product_site_map WHERE product_id=? AND site_id=?', [productId, siteId]);
}

function autoMap({ siteIds = [], maxPerSite = 200, angles = null } = {}) {
  const sites = siteIds.length ? siteIds : all('SELECT id FROM sites ORDER BY created_at').map((s) => s.id);
  const products = all("SELECT * FROM products WHERE status='approved' ORDER BY created_at").map(hydrate);
  const chosenAngles = angles && angles.length ? angles : ANGLES.map((a) => a.key);
  let count = 0;
  sites.forEach((siteId, siteIdx) => {
    const angle = chosenAngles[siteIdx % chosenAngles.length];
    for (const p of products.slice(0, maxPerSite)) {
      const kws = p.keywords.slice(0, 6).map((kw) => (angle === 'compliance' ? `${kw} certified` : angle === 'supply' ? `${kw} supplier` : angle === 'engineering' ? `${kw} specifications` : kw));
      mapProduct(p.id, siteId, { angle, keywords: kws });
      count++;
    }
  });
  return { sites: sites.length, products: products.length, mappings: count };
}

function deployKeywords(siteId) {
  const rows = all(`SELECT m.*, p.title, p.category, p.keywords_json FROM product_site_map m
                    JOIN products p ON p.id=m.product_id WHERE m.site_id=? AND m.status IN ('approved','published')`, [siteId]);
  const stamp = now();
  let count = 0;
  for (const r of rows) {
    for (const kw of (parseJson(r.target_keywords_json, []) || []).slice(0, 6)) {
      run(`INSERT INTO keyword_clusters (id, site_id, seed, cluster, keyword, intent, page_type, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'commercial', 'product', 'planned', ?, ?)
           ON CONFLICT DO NOTHING`, ['kw_' + sha(siteId + kw).slice(0, 14), siteId, r.title, r.category || 'product', String(kw).slice(0, 160), stamp, stamp]);
      count++;
    }
  }
  return { siteId, keywords: count };
}

async function enrichWithAi(productIds = [], { providerId = null } = {}) {
  const rows = productIds.length
    ? all(`SELECT * FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`, productIds)
    : all("SELECT * FROM products WHERE status='approved' LIMIT 20");
  let done = 0;
  let skipped = 0;
  for (const row of rows) {
    const p = hydrate(row);
    try {
      const reply = await chat({
        task: 'draft',
        providerId,
        json: true,
        maxTokens: 1400,
        system: 'You are a B2B industrial product data specialist. Return strict JSON only. Never invent specs, certifications, prices or customer names.',
        user: `Normalize and enrich this product from our own catalog. Keep all numeric facts identical.
Product: ${JSON.stringify({ title: p.title, summary: p.summary, specs: p.specs, applications: p.applications, price: p.price_text, moq: p.moq, lead_time: p.lead_time })}
Return {"applications":["..."],"keywords":["..."],"angles":{"compliance":"...","application":"...","supply":"...","engineering":"...","total_cost":"..."}} with at most 6 applications, 12 keywords, and one concise fact-based angle sentence per key.`
      });
      if (!reply || typeof reply !== 'object') { skipped++; continue; }
      const apps = Array.isArray(reply.applications) ? reply.applications.map(String).slice(0, 8) : p.applications;
      const keywords = Array.isArray(reply.keywords) ? reply.keywords.map(String).slice(0, 16) : p.keywords;
      const facts = [...Object.entries(p.specs).map(([k, v]) => `${k}: ${v}`), ...apps];
      run(`UPDATE products SET applications_json=?, keywords_json=?, facts_json=?, updated_at=? WHERE id=?`,
        [JSON.stringify(apps), JSON.stringify(keywords), JSON.stringify(facts), now(), p.id]);
      done++;
    } catch (e) {
      if (e.code === 'NO_AI_PROVIDER') { skipped++; continue; }
      log({ level: 'warn', scope: 'products', targetId: p.id, action: 'product.enrich.fail', message: e.message });
      skipped++;
    }
  }
  return { processed: rows.length, enriched: done, skipped };
}

function siteProducts(siteId) {
  const rows = all(`SELECT m.angle, m.target_keywords_json, p.* FROM product_site_map m
                    JOIN products p ON p.id=m.product_id
                    WHERE m.site_id=? AND m.status IN ('approved','published') AND p.status='approved'
                    ORDER BY p.created_at`, [siteId]);
  return rows.map((r) => ({
    ...hydrate(r),
    angle: r.angle,
    target_keywords: parseJson(r.target_keywords_json, []) || []
  }));
}

function overview() {
  const bySource = all('SELECT id, name, kind, product_count, last_sync_at FROM product_sources ORDER BY created_at DESC');
  return {
    products: get('SELECT COUNT(*) AS n FROM products').n,
    sources: bySource,
    mappings: get('SELECT COUNT(*) AS n FROM product_site_map').n,
    images: get("SELECT COUNT(*) AS n FROM product_images WHERE status='ready'").n,
    failedImages: get("SELECT COUNT(*) AS n FROM product_images WHERE status='failed'").n,
    recipes: get('SELECT COUNT(*) AS n FROM image_recipes').n,
    angles: ANGLES
  };
}

module.exports = {
  ANGLES, parseCsv, parseKeyValue, parseList, upsertProduct, saveCrawlResults, importCsv,
  listProducts, hydrate, mapProduct, autoMap, deployKeywords, enrichWithAi, siteProducts, overview,
  parseJson
};
