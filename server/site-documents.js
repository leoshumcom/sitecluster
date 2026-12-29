'use strict';

/**
 * 人工上传资料库：规格表、案例、FAQ、认证说明、企业介绍、技术文档。
 * 只保存用户上传的真实文本，自动抽取可核验事实与段落摘录供内容引擎使用；
 * 不生成任何伪造参数、标准号或证书号。
 */

const { all, get, run, log, now } = require('./db');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const CATEGORIES = ['spec', 'case', 'faq', 'guide', 'company', 'certification', 'general'];
const FACT_PATTERNS = [
  /^(?:[-*•]\s*)?([A-Za-z\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff _/().-]{1,60})\s*[:：=]\s*(.+)$/,
  /^\|\s*([^|]{2,60})\s*\|\s*([^|]{2,180})\s*\|/,
  /^([A-Za-z\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff _/().-]{1,60})\s*[,;；]\s*(.+)$/
];
const NUMERIC_FACT_RE = /(\d+(?:[.,]\d+)?\s*(?:MPa|bar|psi|mm|cm|m|m2|m²|kg|g|t|pcs|days|weeks|hours|%|kW|V|A|°C|Ra\s*\d+(?:\.\d+)?)|ISO\s*\d+[\w:.-]*|EN\s*\d+[\w:.-]*|ASTM\s*[A-Z]\d+[\w:.-]*|DIN\s*\d+[\w:.-]*|CE\s*\d+|UL\s*\d+|AQL\s*\d+(?:\.\d+)?)/i;

function normalizeCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return CATEGORIES.find((c) => c === s) || 'general';
}

/** 从人工资料文本中抽取独立的「字段=值」与含实测数值/标准号的事实句子 */
function extractDocumentFacts(text, sourcePrefix = 'document') {
  const lines = String(text || '').replace(/\r/g, '').split(/\n/);
  const out = [];
  const seen = new Set();
  const add = (value, lineNo) => {
    const clean = String(value || '').replace(/\s+/g, ' ').replace(/^[-*•|]+|[-*•|]+$/g, '').trim();
    if (clean.length < 3 || clean.length > 260) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ value: clean, source: `${sourcePrefix}.L${lineNo}` });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || /^\|?\s*:?-{3,}/.test(line)) continue;
    let matched = false;
    for (const re of FACT_PATTERNS) {
      const m = line.match(re);
      if (m) {
        const label = String(m[1]).trim();
        const val = String(m[2]).trim();
        if (val && !/^[-–—\s]*$/.test(val)) {
          add(`${label}: ${val}`, i + 1);
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    if (NUMERIC_FACT_RE.test(line)) add(line, i + 1);
  }
  return out.slice(0, 500);
}

/** 按段落切分资料正文，供 AI 按页面主题挑选差异化参考材料 */
function extractExcerpts(text, sourceName = '') {
  return String(text || '').replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 60 && p.length <= 1600)
    .slice(0, 120)
    .map((p, i) => ({ value: p, source: sourceName ? `${sourceName}#${i + 1}` : `document#${i + 1}` }));
}

function upsertDocument(siteId, payload = {}) {
  const site = get('SELECT id FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const text = String(payload.text || payload.content || '').trim();
  if (text.length < 20) throw new Error('上传资料正文过短（至少 20 个字符），拒绝空文件入库');
  if (text.length > 2 * 1024 * 1024) throw new Error('单份资料上限 2 MB');
  const title = String(payload.title || payload.fileName || '未命名资料').trim().slice(0, 160);
  const category = normalizeCategory(payload.category);
  const fileName = String(payload.fileName || '').trim().slice(0, 200);
  const mime = String(payload.mime || 'text/plain').trim().slice(0, 100);
  const stamp = now();
  const facts = extractDocumentFacts(text, `document.${category}`);
  const existing = payload.id ? get('SELECT * FROM site_documents WHERE id=? AND site_id=?', [payload.id, siteId]) : null;
  const id = existing?.id || uid('doc');
  if (existing) {
    run(`UPDATE site_documents SET title=?, category=?, file_name=?, mime=?, content_text=?, facts_json=?, updated_at=? WHERE id=? AND site_id=?`,
      [title, category, fileName, mime, text, JSON.stringify(facts), stamp, id, siteId]);
  } else {
    run(`INSERT INTO site_documents (id, site_id, title, category, file_name, mime, content_text, facts_json, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,'published',?,?)`,
      [id, siteId, title, category, fileName, mime, text, JSON.stringify(facts), stamp, stamp]);
  }
  log({ level: 'success', scope: 'content', targetId: siteId, action: 'document.upsert',
    message: `人工资料「${title}」已入库（${category}，抽取 ${facts.length} 条可核验事实）` });
  return get('SELECT * FROM site_documents WHERE id=?', [id]);
}

function deleteDocument(siteId, id) {
  const r = run('DELETE FROM site_documents WHERE id=? AND site_id=?', [id, siteId]);
  if (!r.changes) throw new Error('资料不存在');
  return { ok: true };
}

function listDocuments(siteId) {
  return all('SELECT id, site_id, title, category, file_name, mime, facts_json, status, created_at, updated_at, content_text FROM site_documents WHERE site_id=? ORDER BY created_at DESC', [siteId])
    .map((d) => {
      let factCount = 0;
      try { factCount = (JSON.parse(d.facts_json || '[]') || []).length; } catch {}
      const { content_text, facts_json, ...rest } = d;
      return { ...rest, chars: content_text.length, facts: factCount };
    });
}

/** 汇总某站全部人工资料的事实与段落摘录 */
function documentFacts(siteId) {
  const rows = all("SELECT title, category, content_text, facts_json FROM site_documents WHERE site_id=? AND status='published' ORDER BY created_at ASC", [siteId]);
  const facts = [];
  const excerpts = [];
  const seen = new Set();
  for (const r of rows) {
    const sourceName = `${r.category}:${r.title}`;
    for (const f of (JSON.parse(r.facts_json || '[]') || [])) {
      const key = String(f.value || '').toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      facts.push({ value: f.value, source: f.source || `document.${r.category}` });
    }
    for (const e of extractExcerpts(r.content_text, sourceName)) {
      excerpts.push({ value: e.value, source: e.source, category: r.category, title: r.title });
    }
  }
  return { facts, excerpts, documentCount: rows.length };
}

/** 已上传资料完整正文：作为事实对账的合法来源（人工上传的真实材料） */
function documentTexts(siteId) {
  return all("SELECT content_text FROM site_documents WHERE site_id=? AND status='published'", [siteId])
    .map((r) => r.content_text);
}

module.exports = {
  CATEGORIES, normalizeCategory, extractDocumentFacts, extractExcerpts,
  upsertDocument, deleteDocument, listDocuments, documentFacts, documentTexts
};
