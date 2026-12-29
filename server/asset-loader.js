'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { get, all, now, uid } = require('./db');
const { PRIVATE_DIR, dataReadiness, auditCrossSiteAssets } = require('./assets');
const evidence = require('./evidence');
const products = require('./products');
const pipeline = require('./content-pipeline');
const growth = require('./growth');

/** 严格解析 JSON 文件；文件不存在返回 null，格式错误直接抛错，绝不静默伪造数据。 */
function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { throw new Error(`${path.basename(file)} 不是合法 JSON：${err.message}`); }
}

function readText(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** 私有资产真实性与归属校验：任一文件缺失即如实报告，不用默认/随机值补齐。 */
function inspectPrivateSite(domain, root = PRIVATE_DIR) {
  const dir = path.join(root, 'sites', domain);
  const files = ['entity.json', 'evidence.json', 'products.csv', 'keywords.csv', 'backlinks.csv'];
  const found = Object.fromEntries(files.map((f) => [f, fs.existsSync(path.join(dir, f))]));
  const photos = fs.existsSync(path.join(dir, 'photos'))
    ? fs.readdirSync(path.join(dir, 'photos')).filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    : [];
  return { domain, dir, found, photoCount: photos.length, photos, complete: Object.values(found).every(Boolean) && photos.length > 0 };
}

/**
 * 把一个站点的真实私有资产导入业务库。
 * - 只读取 private/sites/<domain>/ 下由人工实测确认的文件；缺什么就跳过什么，绝不生成伪数据。
 * - 跨站主体/证据冲突由 assets.auditCrossSiteAssets() 单独审计，导入后返回 readiness。
 */
function importPrivateSite(siteId, { root = PRIVATE_DIR } = {}) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const inspect = inspectPrivateSite(site.domain, root);
  const result = { siteId, domain: site.domain, imported: {}, skipped: [], errors: [] };
  const dir = inspect.dir;

  const entity = readJson(path.join(dir, 'entity.json'));
  if (entity) {
    try { evidence.upsertEntity(siteId, entity); result.imported.entity = entity.legal_name || '(已导入)'; }
    catch (err) { result.errors.push(`entity.json: ${err.message}`); }
  } else result.skipped.push('entity.json');

  const evRows = readJson(path.join(dir, 'evidence.json'));
  if (Array.isArray(evRows) && evRows.length) {
    let n = 0;
    for (const row of evRows) {
      try { evidence.upsertEvidence(siteId, row); n++; }
      catch (err) { result.errors.push(`evidence.json[${n}]: ${err.message}`); }
    }
    result.imported.evidence = n;
  } else result.skipped.push('evidence.json');

  const productsCsv = readText(path.join(dir, 'products.csv'));
  if (productsCsv && productsCsv.trim()) {
    try {
      const sourceId = `src_private_${site.domain.replace(/[^a-z0-9]/gi, '_')}`;
      const stamp = now();
      // 复用产品主数据唯一 source，重复导入走 UPSERT 不产生重复产品
      get('SELECT id FROM product_sources WHERE id=?', [sourceId]) ||
        require('./db').run(`INSERT INTO product_sources (id, name, base_url, kind, status, config_json, created_at, updated_at)
          VALUES (?, ?, '', 'csv', 'success', '{}', ?, ?)`, [sourceId, `private/${site.domain}`, stamp, stamp]);
      const r = products.importCsv(productsCsv, { sourceId, sourceName: `private/${site.domain}` });
      const rows = all('SELECT id FROM products WHERE source_id=?', [sourceId]);
      for (const p of rows) products.mapProduct(p.id, siteId, { status: 'approved' });
      result.imported.products = r.imported;
      result.imported.mappedProducts = rows.length;
    } catch (err) { result.errors.push(`products.csv: ${err.message}`); }
  } else result.skipped.push('products.csv');

  const keywordsCsv = readText(path.join(dir, 'keywords.csv'));
  if (keywordsCsv && keywordsCsv.trim()) {
    try {
      const r = pipeline.importKeywords(siteId, keywordsCsv, { metricsSource: 'verified' });
      result.imported.keywords = r.inserted + r.updated;
    } catch (err) { result.errors.push(`keywords.csv: ${err.message}`); }
  } else result.skipped.push('keywords.csv');

  const backlinksCsv = readText(path.join(dir, 'backlinks.csv'));
  if (backlinksCsv && backlinksCsv.trim()) {
    try {
      const lines = backlinksCsv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
      const header = parseCsvLine(lines.shift() || '');
      let n = 0;
      for (const line of lines) {
        const cells = parseCsvLine(line);
        const row = Object.fromEntries(header.map((h, i) => [h.trim(), (cells[i] || '').trim()]));
        if (!row.source_url) continue;
        growth.addBacklink(siteId, {
          sourceUrl: row.source_url, targetPath: row.target_path, anchor: row.anchor,
          kind: row.kind, status: row.status, note: row.note,
          partnerContact: row.partner_contact, externalTool: row.external_tool
        });
        n++;
      }
      result.imported.backlinks = n;
    } catch (err) { result.errors.push(`backlinks.csv: ${err.message}`); }
  } else result.skipped.push('backlinks.csv');

  result.readiness = dataReadiness(siteId);
  result.crossSite = auditCrossSiteAssets();
  return result;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

module.exports = { inspectPrivateSite, importPrivateSite };
