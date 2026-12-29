'use strict';

/**
 * 批次 7：事实密度与数值 / 标准号 / 认证编号对账。
 * 目的：拦住「听起来专业、实际无信息」的通用段落，以及编造规格、标准号、证书编号的初稿。
 */

const { all, get } = require('./db');
const evidence = require('./evidence');

const STANDARD_RE = /\b(?:ISO(?:\/TR|\/TS)?|IEC|EN|DIN|ASTM|ASME|ANSI|UL|IATF|GB(?:\/T)?|JIS|BS(?:\s*EN)?|API|FDA|MIL|SAE|AWS|NEMA|IP)\s*[-–]?\s*[A-Z]?\d{2,}[A-Za-z0-9.:-]*|\b(?:CE|REACH|RoHS|MSDS|ATEX|WRAS|NSF)\b/gi;
const CERT_NO_RE = /\b(?:CERT|REG| Licence|License|Certificate|Report|No\.?)\s*[-#: ]\s*[A-Z0-9][A-Z0-9-]{3,}\b|\b(?:TUV|SGS|BV|Intertek)[- ]?[A-Z0-9-]{4,}\b/gi;
const MEASURE_RE = /(\d+(?:[.,]\d+)?)\s*(mm|cm|m|km|um|µm|inch|in|kg|lb|lbs|g|t|ton|tons|MPa|psi|bar|kPa|kN|N|kW|W|V|A|°C|%|pcs|sets|days|day|hours|hour|h|m²|sqm|m2|ft|gal|L)\b|(\d+(?:[.,]\d+)?)\s*(毫米|厘米|米|公斤|千克|磅|吨|兆帕|度|天|小时|平方米|件|套|百分比)/gi;
const MATERIAL_RE = /\b(?:316L|316|304L|304|4140|4340|6061|7075|Q235|Q345|SUS\d{3}|AISI\s*\d{3,4}|Ti-6Al-4V|Hastelloy|Inconel|PTFE|POM|ABS|PVC|SS\s?30[4-9]| brass| bronze| aluminium| aluminum| copper| titanium| stainless steel)\b/gi;
const MONEY_RE = /\b(?:USD|EUR|GBP|CNY|RMB|JPY)\s*\d+(?:[.,]\d+)?|\b(?:US\$|€|£|¥|\$)\s*\d+(?:[.,]\d+)?/gi;

const UNIT_ALIAS = {
  'µm': 'um', 'in': 'inch', 'lbs': 'lb', 'tons': 'ton', 'hr': 'h',
  'hours': 'h', 'hour': 'h', 'day': 'days', 'sqm': 'm2', 'm²': 'm2', 'pcs': 'pcs', 'sets': 'sets',
  '毫米': 'mm', '厘米': 'cm', '米': 'm', '公斤': 'kg', '千克': 'kg', '磅': 'lb', '吨': 'ton',
  '兆帕': 'mpa', '度': '°c', '天': 'days', '小时': 'h', '平方米': 'm2', '件': 'pcs', '套': 'sets', '百分比': '%'
};
const UNIT_CANON = {
  mm: 'mm', cm: 'cm', m: 'm', km: 'km', um: 'um', inch: 'inch', kg: 'kg', lb: 'lb', g: 'g',
  ton: 'ton', mpa: 'mpa', psi: 'psi', bar: 'bar', kpa: 'kpa', kn: 'kn', n: 'n', kw: 'kw', w: 'w',
  v: 'v', a: 'a', '°c': '°c', '%': '%', pcs: 'pcs', sets: 'sets', days: 'days', h: 'h', m2: 'm2',
  ft: 'ft', gal: 'gal', l: 'l'
};
// 同义单位换算到基准（仅用于数值对账，不改变原文）
const UNIT_BASE = {
  inch: ['mm', 25.4], cm: ['mm', 10], m: ['mm', 1000], um: ['mm', 0.001],
  lb: ['kg', 0.45359237], g: ['kg', 0.001], ton: ['kg', 1000],
  psi: ['mpa', 0.00689476], bar: ['mpa', 0.1], kpa: ['mpa', 0.001],
  h: ['days', 1 / 24], ft: ['mm', 304.8], l: ['gal', 0.264172], m2: ['sqft', 10.7639]
};

function normText(s) {
  return String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
}

function normStandard(s) {
  return normText(s).replace(/[–—]/g, '-').replace(/\s*[-–]\s*/g, ' ').replace(/\.$/, '');
}

function normCert(s) {
  return normText(s).replace(/[^A-Z0-9]/g, '');
}

function normMeasure(numStr, unit) {
  const n = Number(String(numStr).replace(',', '.'));
  if (!Number.isFinite(n)) return '';
  const u = String(unit || '').toLowerCase();
  const canon = UNIT_ALIAS[u] || u;
  const base = UNIT_BASE[canon];
  if (base) {
    const [target, factor] = base;
    return `${Math.round(n * factor * 1000) / 1000}${target}`;
  }
  return `${Math.round(n * 1000) / 1000}${UNIT_CANON[canon] || canon}`;
}

function unique(list) {
  return [...new Set(list.filter(Boolean))];
}

function extractFacts(text) {
  const body = String(text || '');
  const facts = [];
  for (const m of body.matchAll(STANDARD_RE)) {
    facts.push({ type: 'standard', raw: m[0], norm: normStandard(m[0]) });
  }
  for (const m of body.matchAll(CERT_NO_RE)) {
    facts.push({ type: 'cert_no', raw: m[0], norm: normCert(m[0]) });
  }
  for (const m of body.matchAll(MEASURE_RE)) {
    const num = m[1] || m[3];
    const unit = m[2] || m[4];
    const norm = normMeasure(num, unit);
    if (norm) facts.push({ type: 'measurement', raw: m[0], norm });
  }
  for (const m of body.matchAll(MATERIAL_RE)) {
    facts.push({ type: 'material', raw: m[0], norm: normText(m[0]) });
  }
  for (const m of body.matchAll(MONEY_RE)) {
    facts.push({ type: 'money', raw: m[0], norm: normText(m[0]) });
  }
  return facts;
}

function wordCount(text) {
  const body = String(text || '');
  const latin = (body.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g) || []).length;
  const cjk = (body.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) || []).length;
  const arabic = (body.match(/[\u0600-\u06ff]/g) || []).length / 3;
  return Math.max(1, Math.round(latin + cjk / 1.6 + arabic));
}

function factDensity(text) {
  const facts = extractFacts(text);
  const words = wordCount(text);
  const per100Words = Math.round(facts.length / words * 10000) / 100;
  return {
    facts,
    factCount: facts.length,
    words,
    per100Words,
    passed: facts.length >= 2 && per100Words >= 1.0,
    targetPer100Words: 1.0
  };
}

function allowedSet(siteId, productId = null) {
  const sources = [];
  for (const f of evidence.allowedFacts(siteId)) sources.push(f.value);
  for (const t of require('./site-documents').documentTexts(siteId)) sources.push(t);
  if (productId) {
    const p = get('SELECT * FROM products WHERE id=?', [productId]);
    if (p) {
      sources.push(p.title, p.summary, p.price_text, p.moq, p.lead_time);
      for (const v of Object.values(evidence.parseJson(p.specs_json, {}))) sources.push(String(v));
      for (const v of evidence.parseJson(p.applications_json, [])) sources.push(String(v));
      for (const v of evidence.parseJson(p.certifications_json, [])) sources.push(String(v));
    }
  }
  const facts = extractFacts(sources.join(' '));
  return {
    standards: new Set(facts.filter((f) => f.type === 'standard').map((f) => f.norm)),
    certNos: new Set(facts.filter((f) => f.type === 'cert_no').map((f) => f.norm)),
    measurements: new Set(facts.filter((f) => f.type === 'measurement').map((f) => f.norm)),
    materials: new Set(facts.filter((f) => f.type === 'material').map((f) => f.norm)),
    sourceCount: sources.length
  };
}

/**
 * 对页面正文做事实密度 + 数值/标准号/认证编号对账。
 * 规则：
 * - 密度不足 1 条/100 词 → 不通过（空话文章）
 * - 出现主数据中不存在的标准号或证书编号 → 硬拦截（编造资质）
 * - 产品页出现主数据中没有的规格数值 → 硬拦截（货不对板）
 * - 其他页面出现无来源数值 → 记 warning，不硬拦
 */
function checkFacts({ siteId, pageType = 'article', productId = null, text = '' }) {
  const density = factDensity(text);
  const allowed = allowedSet(siteId, productId);
  const facts = density.facts;
  const hasSource = allowed.sourceCount > 0;
  const unverifiedStandards = unique(facts.filter((f) => f.type === 'standard' && hasSource && !allowed.standards.has(f.norm)).map((f) => f.raw));
  const unverifiedCerts = unique(facts.filter((f) => f.type === 'cert_no' && hasSource && !allowed.certNos.has(f.norm)).map((f) => f.raw));
  const unverifiedNumbers = unique(facts.filter((f) => f.type === 'measurement' && hasSource && !allowed.measurements.has(f.norm)).map((f) => f.raw));
  const strictNumbers = pageType === 'product' && Boolean(productId);
  const warnings = [];
  if (!hasSource) warnings.push('站点尚无产品主数据或证据事实，事实密度暂不强制拦截');
  else if (!density.passed) warnings.push(`事实密度 ${density.per100Words} 条/100词，低于 1.0 门槛`);
  if (unverifiedStandards.length) warnings.push(`出现主数据外的标准号：${unverifiedStandards.slice(0, 5).join(', ')}`);
  if (unverifiedCerts.length) warnings.push(`出现主数据外的证书/报告编号：${unverifiedCerts.slice(0, 5).join(', ')}`);
  if (unverifiedNumbers.length) warnings.push(strictNumbers
    ? `产品页出现主数据外的规格数值：${unverifiedNumbers.slice(0, 5).join(', ')}`
    : `出现未在主数据对账的数值：${unverifiedNumbers.slice(0, 5).join(', ')}`);
  const passed = (!hasSource || density.passed) && !unverifiedStandards.length && !unverifiedCerts.length && !(strictNumbers && unverifiedNumbers.length);
  return {
    passed,
    hasSource,
    densityRequired: hasSource,
    score: Math.min(100, Math.round(density.per100Words * 40 + density.factCount * 4)),
    factCount: density.factCount,
    words: density.words,
    per100Words: density.per100Words,
    targetPer100Words: 1.0,
    unverifiedStandards,
    unverifiedCerts,
    unverifiedNumbers,
    warnings,
    sourceCount: allowed.sourceCount
  };
}

function scanSite(siteId, { limit = 200 } = {}) {
  const { run } = require('./db');
  const pages = all("SELECT * FROM pages WHERE site_id=? AND status IN ('review','approved','published','failed') ORDER BY created_at DESC LIMIT ?", [siteId, limit]);
  const results = [];
  for (const p of pages) {
    const c = evidence.parseJson(p.content_json, {});
    const text = (c.blocks || []).map((b) => typeof b === 'string' ? b : `${b.h || ''} ${b.p || ''}`).join(' ')
      + ' ' + (c.faqs || []).map((f) => `${f.q || ''} ${f.a || ''}`).join(' ');
    const fc = checkFacts({ siteId, pageType: p.page_type, productId: p.product_id, text });
    run('UPDATE pages SET fact_check_json=?, updated_at=? WHERE id=?', [JSON.stringify(fc), new Date().toISOString(), p.id]);
    results.push({ pageId: p.id, path: p.path, title: p.title, ...fc });
  }
  return { siteId, scanned: results.length, passed: results.filter((r) => r.passed).length, failed: results.length - results.filter((r) => r.passed).length, items: results };
}

module.exports = {
  STANDARD_RE, CERT_NO_RE, MEASURE_RE, MATERIAL_RE, MONEY_RE,
  extractFacts, wordCount, factDensity, allowedSet, checkFacts, scanSite
};
