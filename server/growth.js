'use strict';

const { db, all, get, run, log, now } = require('./db');
const gsc = require('./gsc');
const { queue } = require('./queue');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const GSC_API = 'https://www.googleapis.com/webmasters/v3';
const fmtDate = (d) => d.toISOString().slice(0, 10);

// ---------- GSC 查询维度 / 排名追踪 / 索引覆盖率与抓取统计 ----------

function importQueryMetrics(siteId, rows = []) {
  const stamp = now();
  let inserted = 0;
  const stmt = db.prepare(`INSERT INTO gsc_query_metrics (id, site_id, date, query, page_path, impressions, clicks, ctr, position, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(site_id, date, query, page_path) DO UPDATE SET
           impressions=excluded.impressions, clicks=excluded.clicks, ctr=excluded.ctr, position=excluded.position`);
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      if (!r || !r.query) continue;
      stmt.run(uid('gq'), siteId, String(r.date || stamp.slice(0, 10)), String(r.query).trim(),
        String(r.page_path || '/'), Math.max(0, Number(r.impressions) || 0), Math.max(0, Number(r.clicks) || 0),
        Number(r.ctr) || 0, Number(r.position) || 0, stamp);
      inserted++;
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return { siteId, imported: inserted };
}

function saveIndexStats(siteId, { submitted = 0, indexed = 0, crawlErrors = 0, detail = {} } = {}) {
  const date = fmtDate(new Date());
  const coverage = submitted ? Number((indexed / submitted * 100).toFixed(2)) : 0;
  run(`INSERT INTO gsc_index_stats (id, site_id, date, submitted, indexed, crawl_errors, coverage_pct, detail_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(site_id, date) DO UPDATE SET
         submitted=excluded.submitted, indexed=excluded.indexed, crawl_errors=excluded.crawl_errors,
         coverage_pct=excluded.coverage_pct, detail_json=excluded.detail_json`,
    [uid('gi'), siteId, date, submitted, indexed, crawlErrors, coverage, JSON.stringify(detail || {}), now()]);
  return indexCoverage(siteId);
}

async function syncGscGrowth(siteId, { days = 7, accessToken = '', cred = null } = {}) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const c = cred || gsc.loadCredentials();
  if (!c) throw new Error('尚未配置 GSC OAuth 凭据');
  const token = accessToken || await gsc.getAccessToken(c);
  const propertyUrl = gsc.resolveSiteUrl(site, c);
  const end = new Date();
  const start = new Date(end.getTime() - (Math.max(1, Math.min(90, Number(days) || 7)) - 1) * 86400000);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // 1) 查询维度：分页拉取真实关键词/页面曝光、点击、排名，避免 25000 行截断
  const QUERY_PAGE_SIZE = 25000;
  const MAX_QUERY_PAGES = 8;
  const queryRows = [];
  let queryPages = 0;
  let queryTruncated = false;
  for (let page = 0; page < MAX_QUERY_PAGES; page++) {
    const qRes = await fetch(`${GSC_API}/sites/${encodeURIComponent(propertyUrl)}/searchAnalytics/query`, {
      method: 'POST', headers,
      body: JSON.stringify({
        startDate: fmtDate(start), endDate: fmtDate(end),
        dimensions: ['query', 'page'], rowLimit: QUERY_PAGE_SIZE, startRow: page * QUERY_PAGE_SIZE
      })
    });
    const qData = await qRes.json().catch(() => ({}));
    if (!qRes.ok) throw new Error(`GSC 查询维度抓取失败 (${propertyUrl}): ${qData.error?.message || `HTTP ${qRes.status}`}`);
    const rows = qData.rows || [];
    queryPages++;
    for (const r of rows) {
      queryRows.push({
        query: r.keys?.[0] || '',
        page_path: gsc.normalizePath ? gsc.normalizePath(r.keys?.[1] || '/') : String(r.keys?.[1] || '/'),
        date: fmtDate(end), impressions: Number(r.impressions || 0),
        clicks: Number(r.clicks || 0), ctr: Number(r.ctr || 0), position: Number(r.position || 0)
      });
    }
    if (rows.length < QUERY_PAGE_SIZE) break;
    if (page === MAX_QUERY_PAGES - 1) queryTruncated = true;
  }
  const importedQueries = importQueryMetrics(siteId, queryRows).imported;

  // 2) 页面级统计（供诊断、衰减复盘、索引覆盖率）
  const pageSummary = await gsc.fetchSite(siteId, { days, accessToken: token, cred: c });

  // 3) Sitemap 索引状态（submitted / indexed），失败原因可见
  let submitted = 0;
  let indexed = 0;
  let sitemapDetail = {};
  try {
    const smRes = await fetch(`${GSC_API}/sites/${encodeURIComponent(propertyUrl)}/sitemaps`, { headers });
    if (smRes.ok) {
      const smData = await smRes.json().catch(() => ({}));
      const items = (smData.sitemap || []).map((s) => ({
        path: s.path, submitted: Number(s.contents?.submitted || 0), indexed: Number(s.contents?.indexed || 0), status: s.status || ''
      }));
      submitted = items.reduce((a, x) => a + x.submitted, 0);
      indexed = items.reduce((a, x) => a + x.indexed, 0);
      sitemapDetail = { sitemaps: items };
    } else sitemapDetail = { sitemapError: `HTTP ${smRes.status}` };
  } catch (err) { sitemapDetail = { sitemapError: err.message }; }

  // 4) 抓取错误统计：旧接口若不可用必须显式记录，绝不静默当作 0
  let crawlErrors = 0;
  let errorDetail = {};
  try {
    const errRes = await fetch(`${GSC_API}/sites/${encodeURIComponent(propertyUrl)}/urlCrawlErrorsCounts/query`, { headers });
    if (errRes.ok) {
      const errData = await errRes.json().catch(() => ({}));
      const counts = errData.countsPerErrorType || {};
      crawlErrors = Object.values(counts).reduce((a, x) => a + (Number(x.count) || 0), 0);
      errorDetail = { countsPerErrorType: counts, crawlErrorsAvailable: true };
    } else errorDetail = { crawlErrorsAvailable: false, crawlErrorsError: `HTTP ${errRes.status}` };
  } catch (err) { errorDetail = { crawlErrorsAvailable: false, crawlErrorsError: err.message }; }

  const coverage = saveIndexStats(siteId, {
    submitted, indexed, crawlErrors,
    detail: { ...sitemapDetail, ...errorDetail, queryPages, queryTruncated }
  });
  syncRankTrackingFromGsc(siteId);
  return { siteId, propertyUrl, queryRows: importedQueries, queryRawRows: queryRows.length, queryPages, queryTruncated, pageRows: pageSummary.imported, coverage };
}

function indexCoverage(siteId) {
  const latest = get('SELECT * FROM gsc_index_stats WHERE site_id=? ORDER BY date DESC LIMIT 1', [siteId]);
  const publishedPages = get("SELECT COUNT(*) AS n FROM pages WHERE site_id=? AND status IN ('approved','published')", [siteId]).n;
  let detail = {};
  try { detail = JSON.parse(latest?.detail_json || '{}'); } catch {}
  const submitted = latest?.submitted || 0;
  const indexed = latest?.indexed || 0;
  return {
    siteId,
    date: latest?.date || null,
    submitted,
    indexed,
    crawlErrors: detail.crawlErrorsAvailable === false ? null : (latest?.crawl_errors || 0),
    crawlErrorsError: detail.crawlErrorsError || '',
    sitemapError: detail.sitemapError || '',
    queryPages: detail.queryPages || 0,
    queryTruncated: Boolean(detail.queryTruncated),
    coveragePct: latest?.coverage_pct || 0,
    coverageSource: submitted ? 'gsc_sitemap_indexed_over_submitted' : 'none',
    publishedPages,
    hasGscData: Boolean(latest),
    fallbackCoveragePct: publishedPages ? Number((Math.min(indexed, publishedPages) / publishedPages * 100).toFixed(2)) : 0,
    fallbackNote: '以 sitemap 已索引数 / 已发布页数估算，非 GSC 全站索引覆盖率报告'
  };
}

function setTrackedKeyword(siteId, keyword, targetPosition = 20) {
  const kw = String(keyword || '').trim();
  if (!kw) throw new Error('关键词不能为空');
  run(`INSERT INTO rank_tracking (id, site_id, keyword, target_position, current_position, impressions, clicks, checked_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(site_id, keyword) DO UPDATE SET target_position=excluded.target_position`,
    [uid('rt'), siteId, kw, Number(targetPosition) || 20, null, 0, 0, now()]);
  return rankReport(siteId);
}

function syncRankTrackingFromGsc(siteId) {
  const tracked = all('SELECT * FROM rank_tracking WHERE site_id=?', [siteId]);
  if (!tracked.length) return { updated: 0 };
  const stamp = now();
  for (const row of tracked) {
    const latest = get(`SELECT AVG(position) AS pos, SUM(impressions) AS imp, SUM(clicks) AS clk
      FROM gsc_query_metrics WHERE site_id=? AND lower(query)=lower(?) AND date >= ?`,
    [siteId, row.keyword, fmtDate(new Date(Date.now() - 30 * 86400000))]);
    if (latest && latest.imp > 0) {
      run('UPDATE rank_tracking SET current_position=?, impressions=?, clicks=?, checked_at=? WHERE id=?',
        [Number((latest.pos || 0).toFixed(1)), latest.imp, latest.clk, stamp, row.id]);
    }
  }
  return { updated: tracked.length };
}

function rankReport(siteId) {
  const rows = all('SELECT * FROM rank_tracking WHERE site_id=? ORDER BY current_position ASC NULLS LAST, keyword ASC', [siteId]);
  return {
    siteId,
    total: rows.length,
    onTarget: rows.filter((r) => r.current_position !== null && r.current_position <= r.target_position).length,
    items: rows
  };
}

// ---------- 内容衰减复盘 ----------

function decayReview(siteId, { windowDays = 30, dropThreshold = 0.3 } = {}) {
  const days = Math.max(7, Math.min(90, Number(windowDays) || 30));
  const mid = fmtDate(new Date(Date.now() - days * 86400000));
  const oldStart = fmtDate(new Date(Date.now() - days * 2 * 86400000));
  const cur = all('SELECT page_path, SUM(impressions) AS impressions, SUM(clicks) AS clicks FROM gsc_metrics WHERE site_id=? AND date >= ? GROUP BY page_path', [siteId, mid]);
  const prev = all('SELECT page_path, SUM(impressions) AS impressions, SUM(clicks) AS clicks FROM gsc_metrics WHERE site_id=? AND date >= ? AND date < ? GROUP BY page_path', [siteId, oldStart, mid]);
  const prevMap = new Map(prev.map((r) => [r.page_path, r]));
  const pages = new Map(all('SELECT path, title, status FROM pages WHERE site_id=?', [siteId]).map((p) => [p.path, p]));
  const items = [];
  for (const r of cur) {
    const p = prevMap.get(r.page_path);
    if (!p || p.impressions < 100 || r.impressions >= p.impressions * (1 - dropThreshold)) continue;
    const drop = Number(((p.impressions - r.impressions) / p.impressions).toFixed(3));
    const advice = r.clicks === 0 ? 'rewrite_title' : drop >= 0.5 ? 'rebuild_or_prune' : 'expand_content';
    items.push({
      page_path: r.page_path,
      title: pages.get(r.page_path)?.title || r.page_path,
      prevImpressions: p.impressions, impressions: r.impressions,
      prevClicks: p.clicks, clicks: r.clicks,
      drop, advice,
      reason: `曝光环比下降 ${Math.round(drop * 100)}%`
    });
  }
  items.sort((a, b) => b.drop - a.drop || b.prevImpressions - a.prevImpressions);
  return { siteId, windowDays: days, total: items.length, items: items.slice(0, 100) };
}

// ---------- 外链建设：手动制作 / 友情链接交换 / 预留独立 AI 自动化外链工具 ----------

function addBacklink(siteId, raw = {}) {
  const site = get('SELECT id FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const kind = ['manual', 'exchange', 'ai_auto'].includes(raw.kind) ? raw.kind : 'manual';
  // 现阶段仅支持手动与交换；AI 自动化外链工具需显式登记外部工具名称后才允许写入
  if (kind === 'ai_auto' && !String(raw.externalTool || '').trim()) {
    throw new Error('AI 自动化外链工具尚未接入：请登记 externalTool 名称后再标记 ai_auto，或以 manual/exchange 手动记录');
  }
  const sourceUrl = String(raw.sourceUrl || '').trim();
  if (!/^https?:\/\//i.test(sourceUrl)) throw new Error('来源页面 URL 必须以 http(s):// 开头');
  const targetPath = String(raw.targetPath || '/').trim() || '/';
  const stamp = now();
  run(`INSERT INTO backlinks (id, site_id, source_url, target_path, anchor, kind, status, note, partner_contact, external_tool, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(site_id, source_url, target_path) DO UPDATE SET
         anchor=excluded.anchor, kind=excluded.kind, status=excluded.status, note=excluded.note,
         partner_contact=excluded.partner_contact, external_tool=excluded.external_tool, updated_at=excluded.updated_at`,
    [uid('bl'), siteId, sourceUrl, targetPath, String(raw.anchor || '').trim(), kind,
      ['planned', 'requested', 'live', 'lost', 'rejected'].includes(raw.status) ? raw.status : 'planned',
      String(raw.note || ''), String(raw.partnerContact || ''), String(raw.externalTool || ''), stamp, stamp]);
  return backlinkSummary(siteId);
}

function updateBacklink(siteId, id, patch = {}) {
  const row = get('SELECT * FROM backlinks WHERE id=? AND site_id=?', [id, siteId]);
  if (!row) throw new Error('外链记录不存在');
  const sets = [];
  const params = [];
  if (patch.status && ['planned', 'requested', 'live', 'lost', 'rejected'].includes(patch.status)) { sets.push('status=?'); params.push(patch.status); }
  if (patch.anchor !== undefined) { sets.push('anchor=?'); params.push(String(patch.anchor)); }
  if (patch.note !== undefined) { sets.push('note=?'); params.push(String(patch.note)); }
  if (patch.partnerContact !== undefined) { sets.push('partner_contact=?'); params.push(String(patch.partnerContact)); }
  if (patch.externalTool !== undefined) { sets.push('external_tool=?'); params.push(String(patch.externalTool)); }
  sets.push('updated_at=?'); params.push(now());
  run(`UPDATE backlinks SET ${sets.join(',')} WHERE id=?`, [...params, id]);
  return backlinkSummary(siteId);
}

function listBacklinks(siteId, status = '') {
  return status
    ? all('SELECT * FROM backlinks WHERE site_id=? AND status=? ORDER BY created_at DESC', [siteId, status])
    : all('SELECT * FROM backlinks WHERE site_id=? ORDER BY created_at DESC', [siteId]);
}

function backlinkSummary(siteId) {
  const rows = listBacklinks(siteId);
  const byStatus = { planned: 0, requested: 0, live: 0, lost: 0, rejected: 0 };
  const byKind = { manual: 0, exchange: 0, ai_auto: 0 };
  for (const r of rows) { byStatus[r.status] = (byStatus[r.status] || 0) + 1; byKind[r.kind] = (byKind[r.kind] || 0) + 1; }
  return {
    siteId, total: rows.length, byStatus, byKind,
    aiAutoReady: false, // 预留接口：接入独立 AI 自动化外链工具后改为 true 并登记 externalTool
    items: rows.slice(0, 100)
  };
}

// ---------- 增长诊断任务回流 ----------

function applyDiagnostics(siteId, { windowDays = 30 } = {}) {
  const diag = gsc.diagnose(siteId, { windowDays });
  const decay = decayReview(siteId, { windowDays });
  const created = [];
  const seen = new Set();
  const enqueue = (type, targetPath, priority, dedupeKey) => {
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const t = queue.enqueue({
      type: `growth_${type}`,
      payload: { siteId, pagePath: targetPath, windowDays },
      siteId,
      priority,
      dedupeKey: `growth:${siteId}:${type}:${targetPath}`
    });
    created.push({ type: `growth_${type}`, pagePath: targetPath, taskId: t.task.id, deduped: t.deduped });
  };
  for (const a of diag.actions.slice(0, 40)) {
    if (['rewrite_title', 'expand_content', 'reinforce_internal_links'].includes(a.type)) {
      enqueue(a.type, a.page_path, a.priority, `${a.type}:${a.page_path}`);
    }
  }
  for (const d of decay.items.slice(0, 20)) {
    enqueue(d.advice, d.page_path, 4, `decay:${d.advice}:${d.page_path}`);
  }
  log({ level: 'success', scope: 'growth', targetId: siteId, action: 'growth.diagnostics.apply',
    message: `${siteId} 增长诊断回流 ${created.length} 个任务（GSC 动作 ${diag.actions.length}，衰减 ${decay.total}）` });
  return { siteId, created, diagnosticActions: diag.actions.length, decayPages: decay.total };
}

function growthOverview(siteId, { windowDays = 30 } = {}) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  return {
    siteId,
    domain: site.domain,
    gsc: { status: gsc.credentialsStatus(), indexCoverage: indexCoverage(siteId), diagnostics: gsc.diagnose(siteId, { windowDays }) },
    rank: rankReport(siteId),
    decay: decayReview(siteId, { windowDays }),
    backlinks: backlinkSummary(siteId)
  };
}

function gscReadiness(siteIds = null) {
  const sites = siteIds
    ? all(`SELECT id, domain, config_json FROM sites WHERE id IN (${siteIds.map(() => '?').join(',')})`, siteIds)
    : all('SELECT id, domain, config_json FROM sites ORDER BY domain');
  const cred = gsc.credentialsStatus();
  return {
    credentials: cred,
    sites: sites.map((s) => {
      let cfg = {};
      try { cfg = JSON.parse(s.config_json || '{}'); } catch {}
      const latest = get('SELECT date, impressions, clicks FROM gsc_metrics WHERE site_id=? ORDER BY date DESC LIMIT 1', [s.id]);
      const queryLatest = get('SELECT date FROM gsc_query_metrics WHERE site_id=? ORDER BY date DESC LIMIT 1', [s.id]);
      const indexLatest = get('SELECT date, indexed, coverage_pct FROM gsc_index_stats WHERE site_id=? ORDER BY date DESC LIMIT 1', [s.id]);
      return {
        id: s.id, domain: s.domain,
        gscSiteUrl: cfg.gscSiteUrl || '',
        connected: Boolean(latest || queryLatest || indexLatest),
        lastSyncAt: latest?.date || queryLatest?.date || indexLatest?.date || null,
        lastImpressions: latest?.impressions || 0,
        lastClicks: latest?.clicks || 0
      };
    })
  };
}

module.exports = {
  importQueryMetrics, saveIndexStats, syncGscGrowth, indexCoverage,
  setTrackedKeyword, syncRankTrackingFromGsc, rankReport,
  decayReview, addBacklink, updateBacklink, listBacklinks, backlinkSummary,
  applyDiagnostics, growthOverview, gscReadiness
};
