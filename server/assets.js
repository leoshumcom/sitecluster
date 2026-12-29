'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { all, get, now } = require('./db');
const { DATA_DIR } = require('./paths');

const PRIVATE_DIR = process.env.CLUSTER_PRIVATE_DIR
  || path.join(path.dirname(DATA_DIR), 'private');

function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

/**
 * 私有业务资产（private/）清单：真实企业主体、证据文案、产品 CSV、实拍原图、关键词 CSV、外链清单。
 * 仅检查真实文件是否存在，绝不生成或伪造任何真实业务数据。
 */
function privateAssetInventory(root = PRIVATE_DIR) {
  const files = filesUnder(root).map((f) => path.relative(root, f).replace(/\\/g, '/'));
  const sites = all('SELECT id, domain FROM sites ORDER BY domain');
  const bySite = sites.map((s) => {
    const prefix = `sites/${s.domain}/`;
    const own = files.filter((f) => f.startsWith(prefix));
    const has = (name) => own.some((f) => f.includes(name));
    return {
      siteId: s.id, domain: s.domain, fileCount: own.length,
      entity: has('entity'), evidence: has('evidence'), products: has('products'),
      photos: own.some((f) => /\.(png|jpe?g|webp)$/i.test(f)),
      keywords: has('keywords'), backlinks: has('backlinks')
    };
  });
  return {
    privateDir: root,
    exists: fs.existsSync(root),
    totalFiles: files.length,
    files: files.slice(0, 300),
    sites: bySite,
    completeSites: bySite.filter((s) => s.entity && s.evidence && s.products && s.photos && s.keywords).length
  };
}

function shingles(text, n = 5, cap = 3000) {
  const tokens = String(text || '').toLowerCase().match(/[a-z0-9\u4e00-\u9fff]{2,}|[a-z0-9\u4e00-\u9fff]/g) || [];
  const out = new Set();
  for (let i = 0; i <= tokens.length - n && out.size < cap; i++) out.add(tokens.slice(i, i + n).join(' '));
  return out;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  return inter / new Set([...a, ...b]).size;
}

function siteName(siteId, names) {
  return names.get(siteId) || siteId;
}

/**
 * 跨站 E-E-A-T 关联审计：不只比对主体字段，还比对产品主数据、上传资料、证据话术、
 * 页面正文、图片感知哈希与设计指纹，防止 10 站被判同一批站。
 * - critical：主体/证照/图片哈希/整段资料或产品直接复用（阻断）
 * - warning：话术或结构相似度偏高（提示人工改写）
 */
function auditCrossSiteAssets() {
  const names = new Map(all('SELECT id, domain FROM sites').map((s) => [s.id, s.domain]));
  const entities = all('SELECT * FROM site_entities').map((e) => ({ ...e, cert_numbers: JSON.parse(e.cert_numbers_json || '[]') }));
  const evidence = all('SELECT site_id, kind, title, summary, body FROM evidence_items WHERE status=?', ['published']);
  const docs = all('SELECT site_id, title, content_text FROM site_documents WHERE status=?', ['published']);
  const productMap = all('SELECT site_id, product_id FROM product_site_map');
  const prodRows = all('SELECT id, sku, title, summary, specs_json, applications_json FROM products');
  const prodById = new Map(prodRows.map((p) => [p.id, p]));
  const images = all("SELECT site_id, phash, rel_path FROM product_images WHERE status='ready' AND phash<>''");
  const profiles = all('SELECT site_id, skeleton, components_json FROM design_profiles WHERE is_active=1');
  const pages = all("SELECT site_id, content_json FROM pages WHERE status IN ('review','approved','published')");

  const violations = [];
  const risks = [];
  const seen = new Map();
  const add = (level, dimension, field, value, siteA, siteB, detail = {}) => {
    const item = { level, dimension, field, value: String(value).slice(0, 120), siteA: siteName(siteA, names), siteB: siteName(siteB, names), ...detail };
    if (level === 'critical') violations.push({ field, value: item.value, siteA: item.siteA, siteB: item.siteB });
    risks.push(item);
  };
  const checkUnique = (level, dimension, field, value, siteId) => {
    const key = `${field}:${String(value).trim().toLowerCase()}`;
    if (!String(value).trim()) return;
    if (seen.has(key) && seen.get(key) !== siteId) {
      add(level, dimension, field, value, seen.get(key), siteId);
    } else seen.set(key, siteId);
  };

  // 1) 企业主体与证照
  for (const e of entities) {
    for (const f of ['legal_name', 'registration_no', 'phone', 'email', 'address', 'tax_id']) checkUnique('critical', 'entity', f, e[f], e.site_id);
    for (const c of e.cert_numbers) checkUnique('critical', 'entity', 'cert_number', c, e.site_id);
  }
  // 2) 证据与人工上传资料的整段复用
  for (const ev of evidence) {
    if (String(ev.body || '').trim().length >= 40) checkUnique('critical', 'evidence', `evidence.body.${ev.kind}`, ev.body.trim(), ev.site_id);
    if (String(ev.summary || '').trim().length >= 40) checkUnique('warning', 'evidence', 'evidence.summary', ev.summary.trim(), ev.site_id);
  }
  for (const d of docs) {
    for (const para of String(d.content_text || '').split(/\n\s*\n/)) {
      if (para.trim().length >= 80) checkUnique('critical', 'documents', 'document.paragraph', para.trim(), d.site_id);
    }
  }
  // 3) 产品主数据（SKU、标题、完整规格组合）
  for (const m of productMap) {
    const p = prodById.get(m.product_id);
    if (!p) continue;
    checkUnique('critical', 'products', 'product.sku', p.sku, m.site_id);
    checkUnique('warning', 'products', 'product.title', p.title, m.site_id);
    checkUnique('critical', 'products', 'product.specs', `${p.sku}:${p.specs_json}`, m.site_id);
  }
  // 4) 图片感知哈希复用（同图换域名也会被抓）
  const seenHash = new Map();
  for (const img of images) {
    const key = String(img.phash || '').trim().toLowerCase();
    if (!key) continue;
    if (seenHash.has(key) && seenHash.get(key) !== img.site_id) {
      add('critical', 'images', 'image.phash', key, seenHash.get(key), img.site_id, { relPath: img.rel_path });
    } else seenHash.set(key, img.site_id);
  }
  // 5) 设计骨架 + 类名前缀复用
  const seenDesign = new Map();
  for (const p of profiles) {
    let comps = {};
    try { comps = JSON.parse(p.components_json || '{}'); } catch {}
    const key = `${p.skeleton}:${comps.classPrefix || ''}`;
    if (seenDesign.has(key) && seenDesign.get(key) !== p.site_id) {
      add('warning', 'design', 'design.skeleton_prefix', key, seenDesign.get(key), p.site_id);
    } else seenDesign.set(key, p.site_id);
  }
  // 6) 跨站话术/正文相似度（站级 5-gram 指纹两两比对）
  const corpus = new Map();
  const pushText = (siteId, text) => {
    if (!corpus.has(siteId)) corpus.set(siteId, []);
    corpus.get(siteId).push(String(text || '').slice(0, 4000));
  };
  for (const ev of evidence) pushText(ev.site_id, `${ev.title} ${ev.summary} ${ev.body}`);
  for (const d of docs) pushText(d.site_id, `${d.title} ${String(d.content_text || '').slice(0, 12000)}`);
  for (const p of pages) {
    try {
      const c = JSON.parse(p.content_json || '{}');
      for (const b of (c.blocks || []).slice(0, 20)) pushText(p.site_id, `${b.h || ''} ${b.p || ''}`);
    } catch {}
  }
  const sites = [...corpus.keys()].sort();
  const gramSets = new Map(sites.map((s) => [s, shingles(corpus.get(s).join(' ').slice(0, 120000))]));
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      const sim = jaccard(gramSets.get(sites[i]), gramSets.get(sites[j]));
      if (sim >= 0.30) {
        add(sim >= 0.55 ? 'critical' : 'warning', 'copywriting', 'content.5gram_jaccard', `${(sim * 100).toFixed(1)}%`,
          sites[i], sites[j], { similarity: Number(sim.toFixed(3)) });
      }
    }
  }
  const byDimension = {};
  for (const r of risks) byDimension[r.dimension] = (byDimension[r.dimension] || 0) + 1;
  return {
    totalEntities: entities.length,
    totalEvidence: evidence.length,
    totalDocuments: docs.length,
    totalImages: images.length,
    violations,
    risks,
    byDimension,
    criticalCount: risks.filter((r) => r.level === 'critical').length,
    warningCount: risks.filter((r) => r.level === 'warning').length,
    passed: violations.length === 0
  };
}

function dataReadiness(siteId) {
  const checks = [];
  const kw = get('SELECT metrics_source, COUNT(*) AS n FROM keyword_clusters WHERE site_id=? GROUP BY metrics_source', [siteId]);
  const verified = all('SELECT metrics_source, COUNT(*) AS n FROM keyword_clusters WHERE site_id=? GROUP BY metrics_source', [siteId])
    .filter((r) => ['verified', 'gsc'].includes(r.metrics_source)).reduce((a, r) => a + r.n, 0);
  const realKeywords = verified >= 10;
  checks.push({ name: 'real_keywords', ok: realKeywords, detail: `已实测确认关键词 ${verified} 条（门槛 10）` });

  const gscLatest = get('SELECT date FROM gsc_metrics WHERE site_id=? UNION SELECT date FROM gsc_query_metrics WHERE site_id=? ORDER BY date DESC LIMIT 1', [siteId, siteId]);
  checks.push({ name: 'gsc_connected', ok: Boolean(gscLatest), detail: gscLatest ? `最近同步 ${gscLatest.date}` : '未接入 GSC 或未同步' });

  const entity = get('SELECT legal_name, registration_no FROM site_entities WHERE site_id=?', [siteId]);
  const domain = get('SELECT domain FROM sites WHERE id=?', [siteId])?.domain;
  const hasEntity = Boolean(entity && entity.legal_name && entity.registration_no);
  const reused = Boolean(domain && auditCrossSiteAssets().violations.some((v) => v.siteA === domain || v.siteB === domain));
  checks.push({ name: 'unique_entity', ok: hasEntity && !reused, detail: hasEntity ? (reused ? `${entity.legal_name}（与其他站资产冲突）` : entity.legal_name) : '未录入独立企业主体' });

  const prodCount = get("SELECT COUNT(*) AS n FROM product_site_map WHERE site_id=? AND status IN ('approved','published')", [siteId]).n;
  checks.push({ name: 'product_master', ok: prodCount > 0, detail: `映射产品主数据 ${prodCount} 条` });

  const evCount = get("SELECT COUNT(*) AS n FROM evidence_items WHERE site_id=? AND status='published'", [siteId]).n;
  checks.push({ name: 'eeat_evidence', ok: evCount > 0, detail: `已发布证据 ${evCount} 条` });

  return { siteId, passed: checks.every((c) => c.ok), checks, keywordSources: kw };
}

module.exports = { PRIVATE_DIR, privateAssetInventory, auditCrossSiteAssets, dataReadiness };
