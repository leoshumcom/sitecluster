'use strict';

const crypto = require('node:crypto');
const { all, get, run, log, now } = require('./db');
const ai = require('./ai');
const { ensureProfile } = require('./design');
const { checkPage, storeFingerprint, pruneFingerprints } = require('./similarity');
const { renderPageHtml, auditFiles, renderProfileCss, mergeConfig } = require('./site-generator');
const i18n = require('./i18n');
const factChecker = require('./fact-check');
const evidence = require('./evidence');
const siteDocuments = require('./site-documents');
function parseJson(str, fallback = {}) {
  try { return JSON.parse(str || '{}'); } catch { return fallback; }
}

const REGIONS = ['Germany', 'United States', 'United Kingdom', 'Netherlands', 'Australia', 'Canada', 'France', 'Japan', 'Singapore', 'UAE', 'Italy', 'Sweden'];
const CN_REGIONS = ['华东', '华南', '华北', '欧洲', '北美', '东南亚', '中东', '澳洲'];
const INDUSTRIES = ['automotive', 'medical device', 'aerospace', 'packaging', 'robotics', 'renewable energy', 'food processing', 'construction', 'electronics', 'logistics'];
const VARIANTS = ['precision', 'custom', 'OEM', 'industrial', 'wholesale', 'bulk', 'certified', 'high-tolerance', 'automated', 'heavy-duty', 'compact', 'corrosion-resistant'];
const INTENTS = ['commercial', 'informational', 'transactional', 'local'];
const PAGE_TYPES = ['pillar', 'cluster', 'product', 'region', 'article', 'faq'];

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function hashInt(str) {
  return parseInt(crypto.createHash('sha256').update(String(str)).digest('hex').slice(0, 8), 16);
}

function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'page';
}

function pick(arr, seed, offset = 0) {
  return arr[(hashInt(`${seed}#${offset}`)) % arr.length];
}

function getSiteContext(siteId) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const template = get('SELECT * FROM templates WHERE id=?', [site.template_id]) || get('SELECT * FROM templates WHERE id=?', ['manufacturing']);
  const cfg = mergeConfig(parseJson(template?.config_json), parseJson(site.config_json), site);
  const profile = ensureProfile(site);
  return { site, cfg, profile };
}

// ---------- 1. AI 自主扩词 ----------

function localKeywords(site, { seed, language = 'en', targetCount = 60 }) {
  const lang = i18n.normalizeLang(language) || i18n.legacyLang(language) || 'en';
  const isZh = lang === 'zh';
  const base = String(seed || site.name || 'B2B manufacturing').trim();
  const terms = isZh
    ? { regions: CN_REGIONS, variants: VARIANTS, industries: INDUSTRIES }
    : i18n.localTerms(lang);
  const tpl = isZh
    ? {
        pillar: [`${base} 完整指南`, `${base} 供应商与厂家`],
        cluster: [`${base} {variant} 方案`, `${base} 定制规格`],
        product: [`${base} {variant} {industry} 定制加工`, `${base} OEM 代工`],
        region: [`${base} {region} 供应商`, `${base} {region} 出口`],
        article: [`如何选择 ${base} 供应商`, `${base} 成本与交期分析`],
        faq: [`${base} 常见问题`, `${base} 最小起订量与认证`]
      }
    : i18n.localKeywordTemplate(lang);
  const fill = (s, variant = '', industry = '', region = '') =>
    String(s).replace(/\{base\}/g, base).replace(/\{variant\}/g, variant).replace(/\{industry\}/g, industry).replace(/\{region\}/g, region);

  const out = [];
  const used = new Set();
  const add = (keyword, pageType, cluster, intent, region, idx) => {
    const key = keyword.toLowerCase();
    if (used.has(key)) return;
    used.add(key);
    out.push({
      keyword,
      cluster,
      page_type: pageType,
      intent,
      region,
      language: lang,
      // 本地扩词只提供词形，不伪造搜索量与难度；真实指标由导入或 GSC 回填
      volume: 0,
      difficulty: 0,
      metrics_source: 'unverified'
    });
  };

  add(fill(tpl.pillar[0]), 'pillar', base, 'commercial', '', 0);
  for (const variant of terms.variants.slice(0, 5)) {
    add(fill(tpl.cluster[0], variant), 'cluster', base, 'commercial', '', out.length + 1);
  }
  for (let i = 0; out.length < targetCount && i < targetCount * 4; i++) {
    const type = PAGE_TYPES[i % PAGE_TYPES.length];
    const variant = pick(terms.variants, `${base}:${i}`, 11);
    const industry = pick(terms.industries, `${base}:${i}`, 23);
    const region = pick(terms.regions, `${base}:${i}`, 37);
    const options = tpl[type] || tpl.cluster;
    const keyword = fill(options[i % options.length], variant, industry, region);
    const intent = type === 'region' ? 'local' : type === 'article' || type === 'faq' ? 'informational' : type === 'product' ? 'transactional' : 'commercial';
    add(keyword, type, type === 'pillar' ? base : `${base} / ${type}`, intent, type === 'region' ? region : '', i);
  }
  return out.slice(0, targetCount);
}

async function expandKeywords(siteId, { seed = '', language = '', targetCount = 60, regions = '', useAi = true } = {}) {
  const { site, cfg } = getSiteContext(siteId);
  const baseSeed = String(seed || cfg.brand || site.name).trim();
  const lang = i18n.normalizeLang(language || site.lang || cfg.langCode) || i18n.legacyLang(language || site.lang || cfg.langCode) || 'en';
  const langName = i18n.langInfo(lang).fullName;
  const count = Math.max(5, Math.min(500, Number(targetCount) || 60));
  let keywords = [];
  let engine = 'local';

  if (useAi && ai.hasConfiguredProvider()) {
    try {
      const prompt = `You are a B2B export SEO strategist. Seed product/industry: "${baseSeed}". Language: ${langName}. Target markets: ${regions || 'global B2B buyers'}.
Generate ${count} unique, realistic long-tail B2B keywords forming topical clusters. Return STRICT JSON: {"keywords":[{"keyword":"...","cluster":"...","page_type":"pillar|cluster|product|region|article|faq","intent":"commercial|informational|transactional|local","region":"...","volume":1200,"difficulty":32.5}]}.
Rules: every keyword MUST be written naturally in ${langName} (do not mix English), no keyword stuffing, vary commercial/informational/local intent, include region-specific and application-specific terms, realistic volume estimates.`;
      const resp = await ai.chat({ task: 'expand', system: 'Return only valid JSON. No markdown.', user: prompt, json: true, maxTokens: 3600 });
      keywords = (resp.keywords || resp.items || []).filter((k) => k && k.keyword).map((k) => ({
        keyword: String(k.keyword).trim(),
        cluster: String(k.cluster || baseSeed).trim(),
        page_type: PAGE_TYPES.includes(k.page_type) ? k.page_type : 'cluster',
        intent: INTENTS.includes(k.intent) ? k.intent : 'commercial',
        region: String(k.region || '').trim(),
        language: lang,
        volume: Math.max(0, Math.round(Number(k.volume) || 0)),
        difficulty: Math.max(0, Math.min(100, Number(k.difficulty) || 0)),
        // AI 估算不是真实搜索数据，显式标记为 ai_estimate
        metrics_source: Number(k.volume) > 0 ? 'ai_estimate' : 'unverified'
      }));
      if (keywords.length >= 5) engine = 'ai';
      else keywords = [];
    } catch (err) {
      log({ level: 'warn', scope: 'content', targetId: siteId, action: 'keywords.ai.fail', message: `AI 扩词失败，回退本地引擎: ${err.message}` });
    }
  }
  if (!keywords.length) keywords = localKeywords(site, { seed: baseSeed, language: lang, targetCount: count });

  const stamp = now();
  let inserted = 0;
  for (const k of keywords) {
    if (get('SELECT id FROM keyword_clusters WHERE site_id=? AND lower(keyword)=lower(?)', [siteId, k.keyword])) continue;
    run(`INSERT INTO keyword_clusters (id, site_id, seed, cluster, keyword, intent, page_type, language, region, volume, difficulty, metrics_source, metrics_updated_at, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'planned',?,?)`,
      [uid('kw'), siteId, baseSeed, k.cluster, k.keyword, k.intent, k.page_type, k.language, k.region,
        k.volume || 0, k.difficulty || 0, k.metrics_source || 'unverified', k.metrics_source && k.metrics_source !== 'unverified' ? stamp : null, stamp, stamp]);
    inserted++;
  }
  log({ level: 'success', scope: 'content', targetId: siteId, action: 'keywords.expand', message: `${site.domain} 扩展关键词：新增 ${inserted} 个（引擎 ${engine}，种子「${baseSeed}」）`, detail: { engine, seed: baseSeed, inserted } });
  return { siteId, engine, seed: baseSeed, total: keywords.length, inserted, totalInDb: countBy('SELECT COUNT(*) AS n FROM keyword_clusters WHERE site_id=?', [siteId]) };
}

function countBy(sql, params = []) {
  return get(sql, params).n;
}

// ---------- 1b. 真实关键词指标导入（CSV / JSON / GSC 回填） ----------

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** 支持带引号字段、字段内逗号/换行的完整 CSV 解析，自动识别逗号/分号/制表符 */
function parseDelimitedCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const head = clean.split(/\r?\n/)[0] || '';
  const delim = (head.split('\t').length > head.split(',').length && head.includes('\t')) ? '\t'
    : (head.includes(';') && !head.includes(',')) ? ';' : ',';
  const table = [];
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
    else if (ch === delim) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) table.push(row);
      row = []; cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== '')) table.push(row);
  return table;
}

/** 清洗 Ahrefs / Semrush / GKP 的数字格式，如 "1,234" / "12K" / "1.2M" / "KD 38%" */
function parseMetricNumber(value) {
  if (value === undefined || value === null) return NaN;
  const raw = String(value).trim().replace(/[,_\s]/g, '');
  if (!raw || /^(-|—)$/.test(raw)) return NaN;
  const m = raw.match(/^[^0-9-]*(\d+(?:\.\d+)?)([kKmM])?%?$/);
  if (!m) return NaN;
  const mult = m[2] === 'M' || m[2] === 'm' ? 1e6 : m[2] === 'K' || m[2] === 'k' ? 1e3 : 1;
  return Number(m[1]) * mult;
}

function normalizeIntent(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/commercial|商业|调查/.test(s)) return 'commercial';
  if (/informational|info|信息|科普|指南/.test(s)) return 'informational';
  if (/transactional|transaction|交易|购买|询价/.test(s)) return 'transactional';
  if (/local|navigational|本地|导航/.test(s)) return 'local';
  return undefined;
}

function normalizePageType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (INTENTS.includes(s)) return undefined;
  if (/pillar|支柱|hub/.test(s)) return 'pillar';
  if (/product|产品|商品/.test(s)) return 'product';
  if (/region|market|市场|地区/.test(s)) return 'region';
  if (/faq|问答/.test(s)) return 'faq';
  if (/article|insight|blog|文章/.test(s)) return 'article';
  if (/cluster|topic|主题|簇/.test(s)) return 'cluster';
  return undefined;
}

const KEYWORD_HEADER_ALIASES = {
  keyword: ['keyword', 'keywords', 'keywordidea', 'keywordideas', 'term', 'query', '关键词', '主关键词', '词'],
  volume: ['volume', 'searchvolume', 'monthlyvolume', 'avgmonthlysearches', 'averagemonthlysearches', 'globalsearchvolume', 'globalsearches', 'searches', '搜索量', '月搜索量', '平均月搜索量', '全球月搜索量'],
  difficulty: ['difficulty', 'kd', 'kdpercent', 'keyworddifficulty', 'competition', 'competitionlevel', '难度', '关键词难度', '竞争度'],
  cluster: ['cluster', 'topic', 'parenttopic', 'tags', 'tag', 'category', 'group', '簇', '主题', '父主题', '分类', '标签'],
  intent: ['intent', 'searchintent', '意图', '搜索意图'],
  page_type: ['pagetype', 'type', 'pagetypehint', '页面类型', '类型'],
  region: ['region', 'country', 'location', 'targetcountry', 'geo', '地区', '国家', '目标市场'],
  language: ['language', 'lang', '语种', '语言']
};

/**
 * 解析 Ahrefs / Semrush / Google Keyword Planner / 自定义 CSV 或 JSON。
 * 只读取真实导出的指标，缺失或空值一律保持 0，不推算、不伪造。
 */
function parseKeywordRows(input) {
  let rows = input;
  if (typeof input === 'string') {
    const text = input.trim();
    if (!text) return [];
    if (text.startsWith('[') || text.startsWith('{')) {
      const parsed = JSON.parse(text);
      rows = Array.isArray(parsed) ? parsed : (parsed.keywords || parsed.items || []);
    } else {
      const table = parseDelimitedCsv(text);
      if (table.length < 2) return [];
      const header = table.shift().map((h) => h.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, ''));
      const idx = (names) => header.findIndex((h) => names.includes(h));
      const cols = {};
      for (const [field, aliases] of Object.entries(KEYWORD_HEADER_ALIASES)) cols[field] = idx(aliases);
      const kwCol = cols.keyword >= 0 ? cols.keyword : 0;
      rows = table.map((cells) => {
        const row = { keyword: cells[kwCol] || '' };
        for (const [field, i] of Object.entries(cols)) {
          if (i < 0 || cells[i] === undefined || cells[i] === '') continue;
          if (field === 'keyword') continue;
          if (field === 'volume' || field === 'difficulty') {
            const num = parseMetricNumber(cells[i]);
            if (Number.isFinite(num)) row[field] = num;
          } else if (field === 'intent') {
            const v = normalizeIntent(cells[i]);
            if (v) row.intent = v;
          } else if (field === 'page_type') {
            const v = normalizePageType(cells[i]);
            if (v) row.page_type = v;
          } else row[field] = cells[i];
        }
        return row;
      });
    }
  }
  if (!Array.isArray(rows)) throw new Error('关键词数据必须是数组、JSON 或 CSV 文本');
  return rows.filter((r) => r && String(r.keyword || '').trim()).map((r) => ({
    ...r,
    volume: Number.isFinite(parseMetricNumber(r.volume)) ? Math.max(0, parseMetricNumber(r.volume)) : 0,
    difficulty: Number.isFinite(parseMetricNumber(r.difficulty)) ? Math.max(0, Math.min(100, parseMetricNumber(r.difficulty))) : 0
  }));
}

function importKeywords(siteId, input, { metricsSource = 'verified' } = {}) {
  const site = get('SELECT id FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  if (!['verified', 'gsc'].includes(metricsSource)) throw new Error('导入指标来源必须为 verified 或 gsc');
  const rows = parseKeywordRows(input);
  const stamp = now();
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  for (const raw of rows) {
    const keyword = String(raw.keyword || '').trim();
    if (!keyword) { skipped++; continue; }
    const volume = Math.max(0, Math.round(Number(raw.volume ?? 0) || 0));
    const difficulty = Math.max(0, Math.min(100, Number(raw.difficulty ?? 0) || 0));
    const patch = {
      cluster: String(raw.cluster || '').trim(),
      intent: INTENTS.includes(raw.intent) ? raw.intent : undefined,
      page_type: PAGE_TYPES.includes(raw.page_type || raw.pageType) ? (raw.page_type || raw.pageType) : undefined,
      region: String(raw.region || '').trim(),
      language: raw.language ? i18n.normalizeLang(raw.language) || i18n.legacyLang(raw.language) : undefined
    };
    const existing = get('SELECT id, cluster FROM keyword_clusters WHERE site_id=? AND lower(keyword)=lower(?)', [siteId, keyword]);
    if (existing) {
      const sets = ['volume=?', 'difficulty=?', 'metrics_source=?', 'metrics_updated_at=?', 'updated_at=?'];
      const params = [volume, difficulty, metricsSource, stamp, stamp];
      for (const key of ['cluster', 'intent', 'page_type', 'region', 'language']) {
        if (patch[key]) { sets.push(`${key}=?`); params.push(patch[key]); }
      }
      run(`UPDATE keyword_clusters SET ${sets.join(',')} WHERE id=?`, [...params, existing.id]);
      updated++;
    } else {
      run(`INSERT INTO keyword_clusters (id, site_id, seed, cluster, keyword, intent, page_type, language, region, volume, difficulty, metrics_source, metrics_updated_at, status, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'planned',?,?)`,
        [uid('kw'), siteId, patch.cluster || keyword, patch.cluster || '', keyword,
          patch.intent || 'commercial', patch.page_type || 'cluster', patch.language || 'en', patch.region || '',
          volume, difficulty, metricsSource, stamp, stamp, stamp]);
      inserted++;
    }
  }
  log({ level: 'success', scope: 'content', targetId: siteId, action: 'keywords.import',
    message: `导入真实关键词指标：新增 ${inserted}，更新 ${updated}，跳过 ${skipped}（来源 ${metricsSource}）`,
    detail: { inserted, updated, skipped, metricsSource } });
  return { siteId, inserted, updated, skipped, total: rows.length, metricsSource, stats: keywordStats(siteId) };
}

function keywordStats(siteId) {
  const rows = all('SELECT metrics_source, COUNT(*) AS n, SUM(volume) AS volume FROM keyword_clusters WHERE site_id=? GROUP BY metrics_source', [siteId]);
  const bySource = { verified: 0, gsc: 0, ai_estimate: 0, unverified: 0 };
  let volume = 0;
  let total = 0;
  for (const r of rows) {
    bySource[r.metrics_source] = r.n;
    total += r.n;
    volume += r.volume || 0;
  }
  return { total, volume, bySource, verifiedCoverage: total ? Number(((bySource.verified + bySource.gsc) / total).toFixed(3)) : 0 };
}

// ---------- 2. 站点地图与页面大纲 ----------

function pathForKeyword(profile, pageType, keyword, index) {
  const slug = slugify(keyword).replace(/[^a-z0-9-]/g, '') || `topic-${index}`;
  const style = profile.components?.urlStyle || 'nested';
  if (style === 'html') return `/${slug}.html`;
  if (style === 'nested') {
    const dir = { pillar: 'guides', product: 'products', region: 'markets', article: 'insights', faq: 'faq', cluster: 'topics' }[pageType] || 'topics';
    return `/${dir}/${slug}`;
  }
  return `/${slug}`;
}

function localOutline(keyword, pageType, cfg, index) {
  const code = cfg.langCode || i18n.legacyLang(cfg.lang) || 'en';
  const data = i18n.localOutlineData(code);
  const heads = data.heads;
  const faqQ = data.faqQ.map((q) => q.replace(/\{kw\}/g, keyword));
  const offset = index % heads.length;
  return {
    h1: keyword,
    sections: [heads[offset], heads[(offset + 1) % heads.length], heads[(offset + 2) % heads.length]],
    faqs: faqQ.slice(0, 2 + (index % 2)).map((q, i) => {
      const answer = i18n.localAnswerData(code);
      const v = answer.variants[hashInt(`${keyword}:${i}`) % answer.variants.length];
      return { q, a: answer.answer.replace(/\{kw\}/g, keyword).replace(/\{brand\}/g, cfg.brand).replace(/\{v\}/g, v) };
    })
  };
}

async function buildSitemap(siteId, { maxPages = 1200, useAi = false } = {}) {
  const { site, cfg, profile } = getSiteContext(siteId);
  const stamp = now();
  const limit = Math.max(1, Math.min(3000, Number(maxPages) || 1200));

  // 首页固定页
  if (!get('SELECT id FROM pages WHERE site_id=? AND path=?', [siteId, '/'])) {
    run(`INSERT INTO pages (id, site_id, path, title, meta_description, page_type, outline_json, content_json, status, design_profile_id, created_at, updated_at)
         VALUES (?,?,?,?,?,'home','{}','{}','published',?,?,?)`,
      [uid('pg'), siteId, '/', cfg.seo?.title || cfg.brand, cfg.seo?.description || cfg.tagline || '', profile.id, stamp, stamp]);
  }

  // 真实指标优先规划：verified > gsc > ai_estimate > unverified，同级别按搜索量降序
  const keywords = all(`SELECT * FROM keyword_clusters WHERE site_id=? AND status='planned'
    ORDER BY CASE metrics_source WHEN 'verified' THEN 3 WHEN 'gsc' THEN 2 WHEN 'ai_estimate' THEN 1 ELSE 0 END DESC,
             volume DESC, created_at ASC LIMIT ?`, [siteId, limit]);
  const existingPaths = new Set(all('SELECT path FROM pages WHERE site_id=?', [siteId]).map((p) => p.path));
  let created = 0;
  for (let i = 0; i < keywords.length; i++) {
    const kw = keywords[i];
    let path = pathForKeyword(profile, kw.page_type, kw.keyword, i);
    let suffix = 2;
    while (existingPaths.has(path)) {
      path = pathForKeyword(profile, kw.page_type, `${kw.keyword}-${suffix}`, i + suffix);
      suffix++;
    }
    existingPaths.add(path);

    let outline = localOutline(kw.keyword, kw.page_type, cfg, i);
    if (useAi && ai.hasConfiguredProvider()) {
      try {
        const resp = await ai.chat({ task: 'outline', system: 'Return only valid JSON.', json: true, maxTokens: 1200,
          user: `Create a concise SEO page outline for a B2B export site. Brand: ${cfg.brand}. Keyword: "${kw.keyword}". Page type: ${kw.page_type}. Write ALL headings, FAQ questions and answers entirely in ${i18n.langInfo(cfg.langCode).fullName} (never mix English). Return JSON: {"h1":"...","sections":["...","...","..."],"faqs":[{"q":"...","a":"..."}]}.` });
        if (resp.h1 && Array.isArray(resp.sections) && resp.sections.length) outline = resp;
      } catch (err) {
        log({ level: 'warn', scope: 'content', targetId: siteId, action: 'outline.ai.fail', message: `AI 大纲失败，回退本地: ${err.message}` });
      }
    }
    const title = outline.h1 || kw.keyword;
    const meta = `${kw.keyword} — ${cfg.brand}. ${cfg.seo?.description || cfg.tagline || i18n.dictFor(cfg.langCode).getQuote}`.slice(0, 158);
    const pageId = uid('pg');
    run(`INSERT INTO pages (id, site_id, keyword_id, path, title, meta_description, page_type, outline_json, content_json, status, design_profile_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,'planned',?,?,?)`,
      [pageId, siteId, kw.id, path, title, meta, kw.page_type, JSON.stringify(outline), '{}', profile.id, stamp, stamp]);
    run("UPDATE keyword_clusters SET status='outlined', page_id=?, updated_at=? WHERE id=?", [pageId, stamp, kw.id]);
    created++;
  }
  syncPageCount(siteId);
  log({ level: 'success', scope: 'content', targetId: siteId, action: 'sitemap.build', message: `${site.domain} 生成站点地图：新增 ${created} 个页面大纲（骨架 ${profile.skeleton}，URL 形态 ${profile.components.urlStyle}）` });
  return { siteId, created, totalPages: countBy('SELECT COUNT(*) AS n FROM pages WHERE site_id=?', [siteId]), skeleton: profile.skeleton, urlStyle: profile.components.urlStyle };
}

function syncPageCount(siteId) {
  const n = countBy("SELECT COUNT(*) AS n FROM pages WHERE site_id=? AND status IN ('approved','published')", [siteId]);
  run('UPDATE sites SET page_count=?, updated_at=? WHERE id=?', [n, now(), siteId]);
  return n;
}

// ---------- 3. 逐页初稿 + 双层质检 ----------

// 本地引擎只输出「有据可查的事实型正文」：从企业主体、证据库、产品主数据取材。
// 不再使用随机句块拼接生成伪原创；没有任何已核验素材时页面直接打回，禁止自动发布。
function collectSiteFacts(siteId) {
  const entity = evidence.getEntity(siteId) || {};
  const products = require('./products').siteProducts(siteId) || [];
  const raw = evidence.allowedFacts(siteId) || [];
  const docs = siteDocuments.documentFacts(siteId);
  const seen = new Set();
  const structured = [];
  for (const f of [...raw, ...docs.facts]) {
    const value = String(f.value || '').replace(/\s+/g, ' ').trim();
    if (!value || value.length < 2 || value.length > 300) continue;
    const source = String(f.source || '');
    const isStructured = source.startsWith('product.') || source.startsWith('entity.')
      || source.startsWith('document.') || source.includes('.fact.')
      || /^evidence\.[a-z_]+\.(summary|body)$/.test(source);
    if (!isStructured) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    structured.push({ value, source });
  }
  return { entity, products, facts: structured, excerpts: docs.excerpts, documentCount: docs.documentCount };
}

/** 按页面关键词与章节主题对事实/资料段落排序，让不同主题簇优先使用不同事实，压低站内撞车 */
function rankFactsForPage(facts, page, sections = [], stableKey = '') {
  const topic = semanticTokens(`${page.title || ''} ${page.path || ''} ${(sections || []).join(' ')}`);
  const scored = (facts || []).map((f, i) => {
    const tokens = semanticTokens(f.value);
    let overlap = 0;
    for (const t of tokens) if (topic.has(t)) overlap++;
    const coverage = topic.size ? overlap / Math.sqrt(topic.size) : 0;
    const jitter = (hashInt(`${stableKey}:${i}:rank`) % 1000) / 1000;
    return { f, score: coverage * 10 + Math.min(1.5, jitter) };
  });
  return scored.sort((a, b) => b.score - a.score || a.f.source.localeCompare(b.f.source)).map((x) => x.f);
}

function localContent(page, cfg, allPages, index, ctx = {}) {
  const kw = page.title || page.path;
  const isZh = cfg.lang === 'zh-CN' || cfg.langCode === 'zh';
  const outline = parseJson(page.outline_json, {});
  const sections = Array.isArray(outline.sections) && outline.sections.length ? outline.sections : [kw];
  const data = ctx.facts || collectSiteFacts(page.site_id);
  const facts = data.facts || [];
  const products = data.products || [];
  const region = String(page.region || '').trim();
  const hasGrounding = facts.length > 0 || products.length > 0;

  if (!hasGrounding) {
    return {
      insufficientData: true,
      reason: 'no_verified_data',
      blocks: [], faqs: [], links: [], wordCount: 0
    };
  }

  // 按主题把已核验事实分配到各章节，每条事实只出现一次，杜绝跨页句块重复
  const entity = data.entity || {};
  const entityRows = [
    ['legal_name', 'Legal name', '企业法定名称'], ['registration_no', 'Registration ID', '注册号'],
    ['address', 'Plant address', '工厂地址'], ['phone', 'Contact phone', '联系电话'],
    ['email', 'Contact email', '联系邮箱'], ['tax_id', 'Tax ID', '税号'],
    ['year_established', 'Established', '成立年份'],
    ['factory_area', 'Factory area', '厂房面积'], ['employees', 'Employees', '员工人数'],
    ['export_markets', 'Export markets', '出口市场']
  ].filter(([k]) => entity[k]);
  const certList = Array.isArray(entity.cert_numbers) ? entity.cert_numbers : [];
  const entitySummary = entityRows.length || certList.length
    ? `${isZh ? '企业主体核验记录' : 'Verified company entity'}: ${entityRows.map(([k, en, zh]) => `${isZh ? zh : en} ${entity[k]}`).join('; ')}${certList.length ? `; ${isZh ? '认证编号' : 'Certifications'} ${certList.join(', ')}` : ''} (来源: entity).`
    : '';

  // 按页面主题相关度排序事实池，再在相关区间内稳定滑窗：主题不同则事实不同，压低站内撞车
  const stableKey = `${page.site_id}:${page.path || page.title || page.id}`;
  const ranked = rankFactsForPage(facts, page, sections, stableKey);
  const longFacts = ranked.filter((f) => f.value.length > 90);
  const shortFacts = ranked.filter((f) => f.value.length <= 90);
  const windowSize = Math.min(24, Math.max(10, Math.ceil(shortFacts.length / 3)));
  const maxStart = shortFacts.length > windowSize
    ? Math.min(shortFacts.length - windowSize + 1, Math.max(1, Math.ceil(shortFacts.length * 0.45)))
    : 0;
  const start = maxStart > 0 ? hashInt(`${stableKey}:win`) % maxStart : 0;
  const longPool = longFacts.slice(0, Math.min(10, Math.max(3, Math.ceil(longFacts.length * 0.4))));
  const chosen = [
    ...(longPool.length ? [longPool[hashInt(`${stableKey}:long`) % longPool.length]] : []),
    ...shortFacts.slice(start, start + windowSize)
  ];
  // 人工上传资料按主题匹配 2 段不同摘录，作为该页的独立信息增益来源
  const rankedExcerpts = rankFactsForPage(data.excerpts || [], page, sections, `${stableKey}:ex`);
  const exPool = rankedExcerpts.slice(0, Math.min(6, rankedExcerpts.length));
  const exIdx = exPool.length ? hashInt(`${stableKey}:exidx`) % exPool.length : 0;
  const matchedExcerpts = exPool.length ? [
    exPool[exIdx],
    ...(exPool.length > 1 ? [exPool[(exIdx + 1 + (hashInt(`${stableKey}:exidx2`) % Math.max(1, exPool.length - 1))) % exPool.length]] : [])
  ].filter(Boolean) : [];
  const includeEntity = hashInt(`${stableKey}:ent`) % 2 === 0;

  const blocks = [];
  // 不写跨页/跨站重复的固定导语；每章仅围绕关键词与该章已核验事实展开
  const head = isZh ? `「${kw}」已核验记录：` : `Published records for "${kw}":`;
  const perSection = Math.max(1, Math.ceil(chosen.length / sections.length));
  let cursor = 0;
  for (let s = 0; s < sections.length; s++) {
    const slice = chosen.slice(cursor, cursor + perSection);
    cursor += slice.length;
    const sentences = [s === 0 ? head : `${sections[s]} — ${kw}:`];
    if (s === 0 && includeEntity && entitySummary) sentences.push(entitySummary);
    for (const f of slice) {
      sentences.push(`${f.value}（来源：${f.source}）。`);
    }
    if (s === sections.length - 1 && products.length) {
      const offset = hashInt(`${stableKey}:prod`) % products.length;
      const lines = [0, 1, 2, 3, 4].map((i) => products[(offset + i) % products.length]).filter(Boolean).map((p) => {
        const specs = parseJson(p.specs_json, {});
        const pairs = Object.entries(specs).slice(0, 6).map(([k, v]) => `${k}: ${v}`).join('; ');
        const apps = Array.isArray(p.applications) ? p.applications.slice(0, 3).join(', ') : '';
        return `${p.title || p.sku} (SKU ${p.sku})${p.moq ? `, MOQ ${p.moq}` : ''}${p.lead_time ? `, lead time ${p.lead_time}` : ''}${pairs ? `, specs: ${pairs}` : ''}${apps ? `, applications: ${apps}` : ''}`;
      });
      sentences.push(`Product master data: ${lines.join(' | ')} (来源: product_site_map).`);
    }
    if (s === sections.length - 1 && matchedExcerpts.length) {
      for (const ex of matchedExcerpts) sentences.push(`${ex.value.slice(0, 900)}（来源：${ex.source}）。`);
    }
    blocks.push({ h: s === 0 ? `${sections[s]} — ${kw}` : sections[s], p: sentences.join(' ') });
  }
  if (cursor < chosen.length) {
    blocks[blocks.length - 1].p += ' ' + chosen.slice(cursor).map((f) => `${f.value}（来源：${f.source}）。`).join(' ');
  }

  // 本地引擎不生成模板 FAQ 答案；FAQ 仅在 AI 初稿或人工录入时产生
  const faqs = [];
  const links = internalLinksFor(page, allPages, index);
  return { insufficientData: false, engine: 'data-local', blocks, faqs, links, wordCount: factChecker.wordCount(blocks.map((b) => `${b.h} ${b.p}`).join(' ')) };
}

const PAGE_TYPE_WEIGHT = { pillar: 3.0, product: 2.2, cluster: 1.5, region: 1.2, article: 1.0, faq: 0.8 };

function semanticTokens(text) {
  return new Set(String(text || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff\s]/g, ' ')
    .split(/\s+/).filter((t) => t.length >= 3));
}

function semanticOverlap(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / new Set([...a, ...b]).size;
}

function pageWeight(p, m) {
  const base = PAGE_TYPE_WEIGHT[m.page_type || p.page_type] || 1.0;
  const volBonus = ['verified', 'gsc'].includes(m.metrics_source) ? Math.min(1.2, Math.log10((Number(m.volume) || 0) + 1) / 3) : 0;
  const statusBonus = ['approved', 'published'].includes(p.status) ? 0.4 : 0;
  return Number((base + volBonus + statusBonus).toFixed(3));
}

/**
 * 内链策略：主题簇结构 + 页面权重分配 + 锚文本语义相关性。
 * 权重公式：同簇 12 + 页面权重*4 + 语义相关性*8 + 类型互补 5 + 真实指标 3。
 * 锚文本优先使用目标页标题中与来源主题相关的描述短语，避免全站单一精确锚文本堆砌。
 */
function internalLinksFor(page, allPages, index = 0, ctx = {}) {
  const rows = ctx.linkRows || all('SELECT id, cluster, page_type, volume, metrics_source FROM keyword_clusters WHERE site_id=?', [page.site_id]);
  const kwById = new Map(rows.map((r) => [r.id, r]));
  const meta = (p) => kwById.get(p.keyword_id) || {};
  const selfMeta = meta(page);
  const selfTokens = semanticTokens(`${page.title || ''} ${selfMeta.cluster || ''}`);
  const candidates = allPages.filter((p) => p.id !== page.id && p.path !== '/');
  const ready = candidates.filter((p) => ['review', 'approved', 'published'].includes(p.status));
  const pool = ready.length >= 4 ? ready : candidates;
  if (!pool.length) return [];

  const scored = pool.map((p) => {
    const m = meta(p);
    const weight = pageWeight(p, m);
    const semantic = semanticOverlap(selfTokens, semanticTokens(`${p.title || ''} ${m.cluster || ''}`));
    let score = (selfMeta.cluster && m.cluster === selfMeta.cluster ? 12 : 0)
      + weight * 4 + semantic * 8;
    if (page.page_type === 'pillar' && ['product', 'cluster', 'faq'].includes(m.page_type)) score += 5;
    if (selfMeta.page_type === 'product' && ['product', 'cluster'].includes(m.page_type)) score += 4;
    if (selfMeta.page_type === 'region' && ['pillar', 'product'].includes(m.page_type)) score += 3;
    if (['verified', 'gsc'].includes(m.metrics_source)) score += 3;
    // 锚文本语义：高相关时用目标页标题，低相关时用主题词+标题，均不使用随机词
    const anchor = String(p.title || p.path).replace(/\s*[-|–]\s*[A-Za-z0-9 ]{2,30}$/, '').trim() || p.title || p.path;
    return { p, m, weight, semantic, score: Number(score.toFixed(3)), anchor };
  }).sort((a, b) => b.score - a.score || a.p.path.localeCompare(b.p.path));

  // 权重分配：每页输出 4-8 条；支柱页与高权重页面优先获得更多入口
  const target = Math.min(8, Math.max(4, Math.ceil(Math.min(pool.length, 40) * 0.2)));
  const picked = [];
  const seen = new Set();
  const add = (item) => {
    if (!item || seen.has(item.p.path)) return;
    seen.add(item.p.path);
    picked.push({
      path: item.p.path,
      title: item.p.title || item.p.path,
      anchor: item.anchor,
      weight: item.weight,
      semantic: Number(item.semantic.toFixed(3)),
      cluster: item.m.cluster || '',
      relation: item.m.cluster && item.m.cluster === selfMeta.cluster ? 'cluster' : (item.m.page_type || 'related')
    });
  };
  const pillar = scored.find((x) => x.m.page_type === 'pillar');
  if (pillar) add(pillar);
  for (const item of scored) {
    if (picked.length >= target) break;
    add(item);
  }
  return picked;
}

const BOILERPLATE_RE = /when sourcing|before issuing a purchase order|documented incoming inspection|we verify material certificates|reference parameters:|batch code|可核验事实：|确保到岸总成本可控/gi;

// 90 分质检门槛：信息增益 40 + 原创性 35 + 可用性与合规 25。
// 任何硬门槛不满足直接打回，禁止靠形式指标凑分放行。
function qualityMetrics(page, html, content, audit, factCheck = {}, sim = { pass: true }) {
  const blocks = Array.isArray(content.blocks) ? content.blocks : [];
  const paragraphs = blocks.map((b) => String((typeof b === 'string' ? b : b.p) || '').trim()).filter(Boolean);
  const text = paragraphs.join(' ');
  const words = factChecker.wordCount(text);
  const kw = String(page.title || '').toLowerCase();
  const kwTokens = kw.replace(/[^a-z0-9\u4e00-\u9fff\s]/g, '').split(/\s+/).filter((t) => t.length >= 3);
  const first = (paragraphs[0] || '').toLowerCase();
  const kwInLead = kwTokens.length > 0 && kwTokens.some((t) => first.includes(t));
  const kwInHeadings = kwTokens.length > 0 && blocks.some((b) => String(b.h || '').toLowerCase().includes(kwTokens[0]));

  const tokens = text.toLowerCase().match(/[a-z0-9]{2,}|[\u4e00-\u9fff]/g) || [];
  const grams = new Set();
  let gramTotal = 0;
  for (let i = 0; i <= tokens.length - 5; i++) { grams.add(tokens.slice(i, i + 5).join(' ')); gramTotal++; }
  const uniqueness = gramTotal ? Number((grams.size / gramTotal).toFixed(3)) : 0;
  const paraDup = paragraphs.length ? Number((1 - new Set(paragraphs).size / paragraphs.length).toFixed(3)) : 1;
  const templateHits = (text.match(BOILERPLATE_RE) || []).length;
  const sourceTags = (text.match(/来源：|source:/gi) || []).length;
  const grounded = Boolean((factCheck.hasSource && factCheck.factCount >= 2) || sourceTags >= 2);
  const distinctHeadings = new Set(blocks.map((b) => String(b.h || '').trim().toLowerCase()).filter(Boolean)).size;
  const links = (content.links || []).filter((l) => l && l.path && l.path !== page.path);
  const faqs = (content.faqs || []).filter((f) => String(f.a || '').trim().length >= 40);
  const factCount = Number(factCheck.factCount) || sourceTags;
  const per100Words = Number(factCheck.per100Words) || 0;

  // 信息增益 40：事实密度、独立事实数与有效篇幅联动（压低短事实罗列凑分）、章节覆盖
  let informationGain = 0;
  if (per100Words >= 1) informationGain += 10;
  if (factCount >= 6) informationGain += words >= 450 ? 10 : 4;
  else if (factCount >= 3) informationGain += words >= 450 ? 5 : 2;
  if (words >= 1200) informationGain += 18;
  else if (words >= 800) informationGain += 16;
  else if (words >= 450) informationGain += 12;
  else if (words >= 300) informationGain += 7;
  else if (words >= 150) informationGain += 4;
  else if (words >= 120) informationGain += 2;
  if (distinctHeadings >= 3) informationGain += 5;
  else if (distinctHeadings >= 2) informationGain += 3;

  // 原创性 35：5-gram 唯一率、零段落重复、零套路句、相似度门禁
  let originality = 0;
  if (uniqueness >= 0.9) originality += 12;
  else if (uniqueness >= 0.8) originality += 8;
  if (paraDup === 0) originality += 5;
  if (templateHits === 0) originality += 8;
  if (sim.pass !== false) originality += 10;

  // 可用性与合规 25：标题/描述/关键词相关性、来源可核验、内链与 FAQ
  let usability = 0;
  if (page.title && page.title.length >= 8) usability += 4;
  if (page.meta_description && page.meta_description.length >= 40) usability += 4;
  if (kwInLead) usability += 4;
  if (kwInHeadings) usability += 3;
  if (grounded && factCheck.passed !== false) usability += 6;
  if (links.length >= 3) usability += 2;
  if (faqs.length >= 2) usability += 2;
  const score = Math.min(100, informationGain + originality + usability);

  const reasons = [];
  if (!audit.pass) reasons.push(...(audit.violations || ['性能预算未通过']));
  if (sim.pass === false) reasons.push('跨站或站内相似度门禁未通过');
  if (words < 120) reasons.push(`正文 ${words} 词低于 120 词下限`);
  if (!grounded || factCheck.passed === false) reasons.push('正文缺少可核验事实或来源标注');
  if (per100Words < 1) reasons.push(`事实密度 ${per100Words}/100词低于 1.0`);
  if (uniqueness < 0.8 || paraDup > 0 || templateHits > 0) reasons.push(`原创性不达标（5-gram 唯一率 ${uniqueness}，段落重复 ${paraDup}，套路句 ${templateHits}）`);
  if (distinctHeadings < 2) reasons.push('章节标题不足 2 个');
  if (links.length < 3) reasons.push(`有效内链仅 ${links.length} 条`);
  if (score < 90) reasons.push(`综合质量 ${score} 分低于 90 分门槛`);
  return {
    score,
    passed: reasons.length === 0,
    threshold: 90,
    dimensions: { informationGain, originality, usability },
    words, grounded, uniqueness, paraDup, templateHits, sourceTags, factCount, per100Words,
    kwInLead, distinctHeadings, links: links.length, faqs: faqs.length, reasons
  };
}

function qualityScore(page, html, content, audit, factCheck, sim) {
  return qualityMetrics(page, html, content, audit, factCheck, sim).score;
}

async function draftPage(pageId, { useAi = true } = {}) {
  const page = get('SELECT * FROM pages WHERE id=?', [pageId]);
  if (!page) throw new Error('页面不存在');
  const { site, cfg, profile } = getSiteContext(page.site_id);
  const allPages = all('SELECT * FROM pages WHERE site_id=? ORDER BY created_at ASC, rowid ASC', [site.id]);
  const index = allPages.findIndex((p) => p.id === page.id);
  const langCode = cfg.langCode || i18n.legacyLang(cfg.lang) || 'en';
  const langName = i18n.langInfo(langCode).fullName;
  const localSupported = langCode === 'en' || langCode === 'zh';
  let content = null;
  let engine = 'data-local';
  const factsCtx = collectSiteFacts(site.id);
  const linkRows = all('SELECT id, cluster, page_type, volume, metrics_source FROM keyword_clusters WHERE site_id=?', [site.id]);
  const outlineForPrompt = parseJson(page.outline_json, {});
  const stableKeyForPrompt = `${site.id}:${page.path || page.title || page.id}`;
  const rankedForPrompt = rankFactsForPage(factsCtx.facts, page, outlineForPrompt.sections || [], stableKeyForPrompt);
  const verifiedValues = [...new Set(rankedForPrompt.map((f) => f.value))].slice(0, 45);

  if (!localSupported && !(useAi && ai.hasConfiguredProvider())) {
    run("UPDATE pages SET status='failed', updated_at=? WHERE id=?", [now(), page.id]);
    log({ level: 'warn', scope: 'content', targetId: site.id, action: 'page.draft.lang.blocked',
      message: `${page.path} 未生成：${langName} 站点需要配置 AI Key（本地引擎仅支持英语与中文，禁止输出跨语种占位）` });
    return { pageId: page.id, path: page.path, status: 'failed', engine: 'none', qualityScore: 0, languageCheck: { ok: false, reason: `需配置 AI Key 才能生成 ${langName} 正文` } };
  }

  if (useAi && ai.hasConfiguredProvider()) {
    try {
      const outline = outlineForPrompt;
      const excerpts = rankFactsForPage(factsCtx.excerpts || [], page, outline.sections || [], `${stableKeyForPrompt}:ex`)
        .slice(0, 3).map((e) => ({ source: e.source, text: String(e.value).slice(0, 700) }));
      const prompt = `Write a genuinely useful, in-depth B2B export landing page draft entirely in ${langName}.
Brand: ${cfg.brand}. Domain: ${cfg.domain}. Target keyword: "${page.title}". Page type: ${page.page_type}. Region: ${page.region || 'global'}.
Sections (use ALL of these as H2 headings, 5-7 sections): ${JSON.stringify(outline.sections || [])}.
FAQ questions to answer: ${JSON.stringify((outline.faqs || []).map((f) => f.q))}.
Return STRICT JSON: {"blocks":[{"h":"heading","p":"200-320 words of specific, non-boilerplate copy with source: tags"}],"faqs":[{"q":"...","a":"60-100 words answer"}]}.
Rules: write ALL text solely in ${langName}; never mix languages; no generic filler; target 1200-2000 words total across all sections; include exact specifications, buyer decision criteria, application constraints, tolerance/comparison logic and sourcing considerations specific to THIS keyword; never repeat the same sentence structure or opening across sections; do not mention other domains or platforms; append " (source: <source label>)" after each paragraph that cites a verified fact or uploaded document.
Site-verified facts and uploaded source materials (use ONLY these; NEVER invent standards, certificate numbers, test reports or measurements): ${JSON.stringify(verifiedValues)}.
Uploaded document excerpts: ${JSON.stringify(excerpts)}.`;
      const resp = await ai.chat({ task: 'draft', system: 'Return only valid JSON. No markdown.', user: prompt, json: true, maxTokens: 6000 });
      if (Array.isArray(resp.blocks) && resp.blocks.length) {
        content = {
          blocks: resp.blocks,
          faqs: Array.isArray(resp.faqs) ? resp.faqs : [],
          links: internalLinksFor(page, allPages, index, { linkRows }),
          wordCount: resp.blocks.reduce((n, b) => n + String(b.p || '').split(/\s+/).length, 0)
        };
        engine = 'ai';
      }
    } catch (err) {
      log({ level: 'warn', scope: 'content', targetId: page.site_id, action: 'draft.ai.fail', message: `AI 初稿失败，回退本地引擎: ${err.message}` });
    }
  }
  if (!content) content = localContent(page, cfg, allPages, index, { facts: factsCtx, linkRows });
  if (content.insufficientData) {
    run("UPDATE pages SET status='failed', quality_score=0, updated_at=? WHERE id=?", [now(), page.id]);
    log({ level: 'warn', scope: 'content', targetId: site.id, action: 'page.draft.no_verified_data',
      message: `${page.path} 未生成：无已核验企业主体/证据/产品主数据，禁止用模板句块填充` });
    return { pageId: page.id, path: page.path, status: 'failed', engine: 'none', qualityScore: 0, reason: content.reason };
  }

  const draftPageRow = { ...page, content_json: JSON.stringify(content) };
  const html = renderPageHtml(profile, cfg, { page: draftPageRow, pagePath: page.path, cfg, profile, leadEndpoint: getSettingValue('lead_endpoint', '') });
  const audit = auditFiles([{ path: 'page.html', content: html }], [{ path: page.path, bytes: Buffer.byteLength(html) }], profile);
  const sim = checkPage({ siteId: site.id, pageId: page.id, html });
  const fullArticleHtml = String(html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] || '');
  const articleHtml = fullArticleHtml.replace(/<(table|ul|details)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const articleText = articleHtml.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
  const factText = fullArticleHtml.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ');
  const langCheck = i18n.checkLanguageConsistency(articleText, langCode);
  const factCheck = factChecker.checkFacts({ siteId: site.id, pageType: page.page_type, productId: page.product_id, text: factText });
  const q = qualityMetrics(page, html, content, audit, factCheck, sim);
  const qScore = q.score;
  const pass = sim.pass && audit.pass && langCheck.ok && factCheck.passed
    && factCheck.hasSource && factCheck.factCount >= 2 && qScore >= 90 && q.passed;
  const status = pass ? 'review' : 'failed';
  const stamp = now();

  run(`UPDATE pages SET content_json=?, status=?, similarity_score=?, quality_score=?, fact_check_json=?, design_profile_id=?, updated_at=? WHERE id=?`,
    [JSON.stringify(content), status, sim.score, qScore, JSON.stringify(factCheck), profile.id, stamp, page.id]);
  if (page.keyword_id) {
    run('UPDATE keyword_clusters SET status=?, updated_at=? WHERE id=?', [pass ? 'drafted' : 'planned', stamp, page.keyword_id]);
  }
  if (pass) {
    pruneFingerprints(site.id, page.id);
    storeFingerprint({ siteId: site.id, pageId: page.id, scope: 'page', html });
  }
  const qualityNote = q.passed ? '质量门禁通过' : q.reasons.join(';');
  log({ level: pass ? 'success' : 'warn', scope: 'content', targetId: site.id, action: 'page.draft',
    message: `${page.path} 初稿${pass ? '完成' : '未通过质检'}（${engine}，语种 ${langName}，质量 ${qScore}，相似度 ${sim.score}，事实密度 ${factCheck.per100Words}/100词，${langCheck.ok ? '语种一致' : langCheck.reason}，${factCheck.passed ? '事实核验通过' : factCheck.warnings.join(';')}，${qualityNote}，${audit.pass ? '性能达标' : audit.violations.join(';')}）` });
  return { pageId: page.id, path: page.path, status, engine, qualityScore: qScore, quality: q, similarity: sim, audit, languageCheck: langCheck, factCheck };
}

function getSettingValue(key, fallback = '') {
  const row = get('SELECT value FROM settings WHERE key=?', [key]);
  return row ? row.value : fallback;
}

async function draftBatch(siteId, { limit = 20, useAi = true } = {}) {
  const pages = all("SELECT id FROM pages WHERE site_id=? AND status IN ('planned','failed') ORDER BY created_at ASC, rowid ASC LIMIT ?", [siteId, Math.min(200, Math.max(1, Number(limit) || 20))]);
  const results = [];
  for (const p of pages) results.push(await draftPage(p.id, { useAi }));
  return {
    siteId,
    attempted: results.length,
    passed: results.filter((r) => r.status === 'review').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results
  };
}

// ---------- 4. 审核流 ----------

function reviewPages(siteId, { action = 'approve', pageIds = [], publish = false } = {}) {
  if (!['approve', 'reject', 'publish'].includes(action)) throw new Error('无效的审核动作');
  const ids = Array.isArray(pageIds) ? pageIds.filter(Boolean) : [];
  const where = ids.length ? `AND id IN (${ids.map(() => '?').join(',')})` : '';
  const params = [siteId, ...ids];
  const rows = all(`SELECT * FROM pages WHERE site_id=? ${where}`, params);
  const stamp = now();
  let changed = 0;

  for (const page of rows) {
    if (action === 'approve' && page.status === 'review') {
      run("UPDATE pages SET status='approved', updated_at=? WHERE id=?", [stamp, page.id]);
      changed++;
    } else if (action === 'reject' && ['review', 'approved'].includes(page.status)) {
      run("UPDATE pages SET status='planned', similarity_score=0, quality_score=0, updated_at=? WHERE id=?", [stamp, page.id]);
      if (page.keyword_id) run("UPDATE keyword_clusters SET status='planned', updated_at=? WHERE id=?", [stamp, page.keyword_id]);
      pruneFingerprints(siteId, page.id);
      changed++;
    } else if ((action === 'publish' || (action === 'approve' && publish)) && ['review', 'approved', 'published'].includes(page.status)) {
      run("UPDATE pages SET status='published', published_at=?, updated_at=? WHERE id=?", [stamp, stamp, page.id]);
      if (page.keyword_id) run("UPDATE keyword_clusters SET status='published', updated_at=? WHERE id=?", [stamp, page.keyword_id]);
      changed++;
    }
  }
  syncPageCount(siteId);
  log({ level: 'success', scope: 'content', targetId: siteId, action: `page.${action}`, message: `审核操作 ${action}：${changed}/${rows.length} 个页面` });
  return { siteId, action, changed, total: rows.length, pageCount: syncPageCount(siteId) };
}

function contentStats(siteId) {
  const byStatus = all('SELECT status, COUNT(*) AS n FROM pages WHERE site_id=? GROUP BY status', [siteId]);
  const out = { planned: 0, review: 0, approved: 0, published: 0, failed: 0, total: 0, keywords: 0, avgSimilarity: 0, avgQuality: 0 };
  for (const r of byStatus) { out[r.status] = r.n; out.total += r.n; }
  out.keywords = countBy('SELECT COUNT(*) AS n FROM keyword_clusters WHERE site_id=?', [siteId]);
  const avg = get('SELECT AVG(similarity_score) AS s, AVG(quality_score) AS q FROM pages WHERE site_id=? AND status IN (\'review\',\'approved\',\'published\')', [siteId]);
  out.avgSimilarity = Number((avg.s || 0).toFixed(3));
  out.avgQuality = Number((avg.q || 0).toFixed(1));
  return out;
}

module.exports = {
  expandKeywords, importKeywords, parseKeywordRows, keywordStats,
  buildSitemap, draftPage, draftBatch, reviewPages, contentStats, qualityMetrics,
  syncPageCount, localKeywords, localOutline, pathForKeyword, internalLinksFor, collectSiteFacts, rankFactsForPage
};
