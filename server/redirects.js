'use strict';

/**
 * 旧版 URL 迁移：301 映射与 404 承接。
 * 映射来源为人工确认的 private/sites/<domain>/redirects.csv（绝不自动臆造目标页）：
 *   from_path,to_path,status,note
 *   /old-product, /products/new-slug, 301, 旧产品页迁移
 * 同时支持从数据库 site_redirects 读取（后台导入后生效）。
 * Cloudflare Pages 通过部署表单的 _redirects 字段加载静态规则；未承接的 URL 一律返回 404.html。
 */

const fs = require('node:fs');
const path = require('node:path');
const { all, run, now, uid } = require('./db');

const STATUS = new Set(['301', '302', '410']);

function normalizePath(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s, 'https://redirect.local');
    if (u.origin !== 'https://redirect.local') return s; // 允许绝对外链
    return u.pathname + u.search;
  } catch {
    return s.startsWith('/') ? s : '/' + s;
  }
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

function parseRedirectsCsv(csv) {
  const lines = String(csv || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return [];
  const header = parseCsvLine(lines.shift()).map((h) => h.trim().toLowerCase());
  const idx = (...names) => header.findIndex((h) => names.includes(h));
  const fi = idx('from_path', 'from', 'old_url', 'source_url');
  const ti = idx('to_path', 'to', 'new_url', 'target_url', 'target_path');
  const si = idx('status', 'code');
  const ni = idx('note', 'reason');
  const rows = [];
  for (const line of lines) {
    const cells = parseCsvLine(line);
    const from = normalizePath(cells[fi] ?? '');
    const to = normalizePath(cells[ti] ?? '');
    const status = String(cells[si] ?? '301').trim() || '301';
    if (!from || !to || !STATUS.has(status)) continue;
    rows.push({ from_path: from, to_path: to, status, note: String(cells[ni] ?? '').trim() });
  }
  return rows;
}

function importRedirects(siteId, csv) {
  const rows = parseRedirectsCsv(csv);
  const stamp = now();
  let imported = 0;
  for (const r of rows) {
    run(`INSERT INTO site_redirects (id, site_id, from_path, to_path, status, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(site_id, from_path) DO UPDATE SET
           to_path=excluded.to_path, status=excluded.status, note=excluded.note, updated_at=excluded.updated_at`,
      [uid('redir'), siteId, r.from_path, r.to_path, r.status, r.note, stamp, stamp]);
    imported++;
  }
  return { imported, rows };
}

function listRedirects(siteId, domain, privateDir = path.resolve(__dirname, '..', 'private')) {
  const seen = new Map();
  const fromDb = all('SELECT from_path, to_path, status FROM site_redirects WHERE site_id=? ORDER BY from_path', [siteId]);
  for (const r of fromDb) seen.set(normalizePath(r.from_path), r);
  const file = path.join(privateDir, 'sites', domain || '', 'redirects.csv');
  if (fs.existsSync(file)) {
    for (const r of parseRedirectsCsv(fs.readFileSync(file, 'utf8'))) {
      seen.set(normalizePath(r.from_path), r);
    }
  }
  return [...seen.values()].filter((r) => r.from_path !== r.to_path);
}

function buildRedirectsFile(rows) {
  const valid = rows.filter((r) => STATUS.has(String(r.status)));
  // Cloudflare Pages 要求静态规则排在动态（含 * / :splat）规则之前，否则后面的静态规则会被静默忽略
  const isDynamic = (r) => /[*]|:splat/.test(r.from_path);
  const ordered = [...valid.filter((r) => !isDynamic(r)), ...valid.filter(isDynamic)];
  return ordered.map((r) => `${r.from_path}  ${r.to_path}  ${r.status}`).join('\n') + (ordered.length ? '\n' : '');
}

function render404Html(cfg, css) {
  const brand = cfg.siteName || cfg.brand || cfg.domain;
  return `<!DOCTYPE html><html lang="${cfg.lang || 'en'}" dir="${cfg.dir || 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 — ${brand}</title><meta name="robots" content="noindex,follow"><meta property="og:site_name" content="${brand}"><style>${css}</style></head><body><main style="max-width:760px;margin:80px auto;padding:0 20px;font-family:system-ui,sans-serif"><h1>404 — Page Not Found</h1><p>The requested page on ${brand} no longer exists or has moved.</p><p><a href="/">Back to homepage</a> · <a href="/#contact">Contact sales</a></p></main></body></html>`;
}

module.exports = { parseRedirectsCsv, importRedirects, listRedirects, buildRedirectsFile, render404Html, normalizePath };
