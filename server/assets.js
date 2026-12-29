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

/**
 * 跨站 E-E-A-T 资产复用审计：10 个站禁止共用同一主体/证据/话术，否则会被判批量站。
 */
function auditCrossSiteAssets() {
  const entities = all('SELECT * FROM site_entities').map((e) => ({ ...e, cert_numbers: JSON.parse(e.cert_numbers_json || '[]') }));
  const evidence = all('SELECT site_id, kind, title, summary, body FROM evidence_items WHERE status=?', ['published']);
  const violations = [];
  const seen = new Map();
  const check = (field, value, siteId) => {
    const key = `${field}:${String(value).trim().toLowerCase()}`;
    if (!String(value).trim()) return;
    if (seen.has(key) && seen.get(key) !== siteId) {
      violations.push({ field, value: String(value).slice(0, 80), siteA: seen.get(key), siteB: siteId });
    } else seen.set(key, siteId);
  };
  for (const e of entities) {
    check('legal_name', e.legal_name, e.site_id);
    check('registration_no', e.registration_no, e.site_id);
    check('phone', e.phone, e.site_id);
    check('email', e.email, e.site_id);
    check('address', e.address, e.site_id);
    for (const c of e.cert_numbers) check('cert_number', c, e.site_id);
  }
  for (const ev of evidence) {
    if (String(ev.body || '').trim().length >= 40) check(`evidence.body.${ev.kind}`, ev.body.trim(), ev.site_id);
  }
  return { totalEntities: entities.length, totalEvidence: evidence.length, violations, passed: violations.length === 0 };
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
  const hasEntity = Boolean(entity && entity.legal_name && entity.registration_no);
  checks.push({ name: 'unique_entity', ok: hasEntity && !auditCrossSiteAssets().violations.some((v) => [v.siteA, v.siteB].includes(siteId)), detail: hasEntity ? entity.legal_name : '未录入独立企业主体' });

  const prodCount = get("SELECT COUNT(*) AS n FROM product_site_map WHERE site_id=? AND status IN ('approved','published')", [siteId]).n;
  checks.push({ name: 'product_master', ok: prodCount > 0, detail: `映射产品主数据 ${prodCount} 条` });

  const evCount = get("SELECT COUNT(*) AS n FROM evidence_items WHERE site_id=? AND status='published'", [siteId]).n;
  checks.push({ name: 'eeat_evidence', ok: evCount > 0, detail: `已发布证据 ${evCount} 条` });

  return { siteId, passed: checks.every((c) => c.ok), checks, keywordSources: kw };
}

module.exports = { PRIVATE_DIR, privateAssetInventory, auditCrossSiteAssets, dataReadiness };
