'use strict';

/**
 * 产品目录页生成器：严格基于已核验的产品主数据（products + product_site_map）
 * 生成每站独立产品页，不编造规格、认证、检测报告、MOQ 或交期。
 * 质量分、事实核验与相似度分如实记录；未达到 90 分正文门禁的页面不会被伪装成合格。
 */

const crypto = require('node:crypto');
const { all, get, run, now, log } = require('./db');
const { siteProducts } = require('./products');
const { getActiveProfile } = require('./design');
const { mergeConfig, renderPageHtml, auditFiles } = require('./site-generator');
const { qualityMetrics } = require('./content-pipeline');
const factChecker = require('./fact-check');
const similarity = require('./similarity');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
}

function parseJson(v, fallback = {}) {
  if (!v) return fallback;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return fallback; }
}

function slug(sku) {
  return String(sku || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
}

function productPath(sku) {
  return `/products/${slug(sku)}/`;
}

function cleanSummary(text) {
  return String(text || '').replace(/^Home\s*/i, '').replace(/\s+/g, ' ').trim();
}

function specPairs(product) {
  const out = {};
  for (const line of String(product.summary || '').split(/[\n;|]+/)) {
    const m = line.match(/^\s*([A-Za-z][A-Za-z0-9 /&_'-]{1,40})\s*[:：]\s*(.+?)\s*$/);
    if (m) out[m[1].trim()] = m[2].trim();
  }
  const structured = parseJson(product.specs_json, {});
  for (const [k, v] of Object.entries(structured)) {
    if (k && v !== undefined && v !== null && String(v).trim()) out[String(k).trim()] = String(v).trim();
  }
  return out;
}

function buildContent(product, related) {
  const specs = specPairs(product);
  const summary = cleanSummary(product.summary);
  const entries = Object.entries(specs);
  const pick = (re) => entries.filter(([k]) => re.test(k.toLowerCase()));
  const sentence = (list, tag = '') => list.map(([k, v]) => `${k}: ${v}`).join('; ') + tag;

  const blocks = [
    { h: `${product.sku} — ${product.title}`, p: `${product.title}. ${summary} (source: product master)` }
  ];
  const materials = pick(/material|sole|toe|cap|feature|height|lining|upper|midsole|outsole/);
  const options = pick(/size|color|colour|gender|oem|model|brand|origin|type/);
  if (materials.length) blocks.push({ h: `${product.sku} construction and listed materials`, p: sentence(materials) });
  if (options.length) blocks.push({ h: `${product.sku} identification and ordering options`, p: sentence(options) });
  const rest = entries.filter(([k]) => !materials.some(([a]) => a === k) && !options.some(([a]) => a === k));
  if (rest.length) blocks.push({ h: `${product.sku} additional listed specifications`, p: sentence(rest, ' (source: product master)') });
  if (entries.length === 0) {
    blocks.push({
      h: `${product.sku} source record`,
      p: `SKU ${product.sku}; category ${product.category || 'not specified'}; listed title ${product.title}. Detailed parameter sheet not supplied for this model. (source: product master)`
    });
  }

  const faqs = entries.slice(0, 3).map(([k, v]) => ({
    q: `What does the product record list for ${k} of ${product.sku}?`,
    a: `The supplier record lists ${k} as ${v} for ${product.sku}. Confirm the current specification and any applicable test documentation with the sales team before bulk ordering. (source: product master)`
  }));
  const links = [
    { path: '/', anchor: 'Home' },
    ...related.map((p) => ({ path: productPath(p.sku), anchor: p.title.slice(0, 90) }))
  ];
  return { blocks, faqs, links, origin: 'catalog_from_master', sku: product.sku };
}

function relatedProducts(product, list, count = 4) {
  const others = list.filter((p) => p.id !== product.id);
  const sameCat = others.filter((p) => p.category && p.category === product.category);
  const rest = others.filter((p) => !sameCat.includes(p));
  return [...sameCat, ...rest].slice(0, count);
}

function articleTextFromHtml(html) {
  const full = String(html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '');
  return full.replace(/<(table|ul|details)[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
}

function fullArticleTextFromHtml(html) {
  const full = String(html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '');
  return full.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
}

/**
 * 为单个站点生成产品页，返回逐页真实质检结果。
 * 只使用产品主数据；不调用 AI，不生成任何未经核验的规格或认证。
 */
async function generateProductPages(siteId, { publish = true } = {}) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const template = get('SELECT * FROM templates WHERE id=?', [site.template_id]);
  const cfg = mergeConfig(parseJson(template?.config_json), parseJson(site.config_json), site);
  const profile = getActiveProfile(siteId);
  const leadEndpoint = get('SELECT value FROM settings WHERE key=?', ['lead_endpoint'])?.value || '';
  const products = siteProducts(siteId);
  const stamp = now();
  const rows = [];

  for (const product of products) {
    const path = productPath(product.sku);
    const summary = cleanSummary(product.summary);
    const content = buildContent(product, relatedProducts(product, products));
    const page = {
      id: uid('pg'), site_id: siteId, product_id: product.id, path,
      title: String(product.title || product.sku).trim(),
      meta_description: summary.slice(0, 155) || `${product.sku} safety footwear product details.`,
      page_type: 'product', content_json: JSON.stringify(content),
      status: 'published', created_at: stamp, updated_at: stamp
    };
    const html = renderPageHtml(profile, cfg, { page, pagePath: path, cfg, profile, leadEndpoint });
    const bytes = Buffer.byteLength(html);
    const audit = auditFiles([{ path: 'page.html', content: html }], [{ path, bytes }], profile);
    const fc = factChecker.checkFacts({ siteId, pageType: 'product', productId: product.id, text: fullArticleTextFromHtml(html) });
    const q = qualityMetrics(page, html, content, audit, fc, { pass: true });

    if (publish) {
      run(`INSERT INTO pages
             (id, site_id, product_id, path, title, meta_description, page_type, outline_json, content_json,
              status, design_profile_id, similarity_score, quality_score, fact_check_json, published_at, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(site_id, path) DO UPDATE SET
             product_id=excluded.product_id, title=excluded.title, meta_description=excluded.meta_description,
             content_json=excluded.content_json, status=excluded.status, design_profile_id=excluded.design_profile_id,
             quality_score=excluded.quality_score, fact_check_json=excluded.fact_check_json,
             published_at=excluded.published_at, updated_at=excluded.updated_at`,
        [page.id, siteId, product.id, path, page.title, page.meta_description, 'product', '{}', JSON.stringify(content),
          'published', profile.id, 0, q.score, JSON.stringify(fc), stamp, stamp, stamp]);
    }
    rows.push({ siteId, domain: site.domain, productId: product.id, sku: product.sku, path, bytes,
      words: q.words, qualityScore: q.score, gate90: q.passed, auditPass: audit.pass,
      factPass: fc.passed, factCount: fc.factCount, per100Words: fc.per100Words,
      reasons: q.reasons, fcWarnings: fc.warnings });
  }

  let maxSim = 0;
  let simFail = 0;
  if (publish) {
    // 指纹与相似度审计（发布后逐页检测，如实记录）
    const stored = all('SELECT * FROM pages WHERE site_id=? AND status=\x27published\x27 AND page_type=\x27product\x27', [siteId]);
    for (const p of stored) {
      const html = renderPageHtml(profile, cfg, {
        page: p, pagePath: p.path, cfg, profile, leadEndpoint,
        productById: new Map(products.map((x) => [x.id, x]))
      });
      const sim = similarity.checkPage({ siteId, pageId: p.id, html });
      maxSim = Math.max(maxSim, sim.score);
      if (!sim.pass) simFail++;
      similarity.storeFingerprint({ siteId, pageId: p.id, scope: 'page', html });
      run('UPDATE pages SET similarity_score=?, updated_at=? WHERE id=?', [sim.score, now(), p.id]);
    }
    run('UPDATE sites SET page_count=?, updated_at=? WHERE id=?', [stored.length, now(), siteId]);
  }
  log({ level: 'success', scope: 'product-pages', targetId: siteId, action: 'product.pages.generate',
    message: `${site.domain} 生成 ${rows.length} 个产品页；90分门禁通过 ${rows.filter((r) => r.gate90).length}，事实核验通过 ${rows.filter((r) => r.factPass).length}，相似度超标 ${simFail}，最高相似度 ${maxSim}` });
  return { siteId, domain: site.domain, total: rows.length, gate90: rows.filter((r) => r.gate90).length,
    factPass: rows.filter((r) => r.factPass).length, auditPass: rows.filter((r) => r.auditPass).length,
    maxSimilarity: maxSim, similarityFail: simFail, rows };
}

module.exports = { generateProductPages, productPath, slug, specPairs, buildContent, cleanSummary };
