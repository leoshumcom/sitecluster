'use strict';

const { all, get, run, log, now, getSetting, setSetting } = require('./db');
const { encrypt, decrypt } = require('./crypto');
const { rootDomain } = require('./deployer');

const GSC_CRED_KEY = 'gsc_oauth_enc';
const GSC_API = 'https://www.googleapis.com/webmasters/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function normalizePath(p) {
  const s = String(p || '/').trim();
  if (!s || s === '/') return '/';
  return s.startsWith('/') ? s : '/' + s;
}

/**
 * 导入 Google Search Console 数据（CSV 解析后的行或 GSC API 行）。
 * 每行：{ date, page_path, impressions, clicks, ctr, position }
 */
function importMetrics(siteId, rows = []) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  if (!Array.isArray(rows) || !rows.length) throw new Error('没有可导入的 GSC 数据');
  const stamp = now();
  let imported = 0;
  for (const r of rows) {
    const date = String(r.date || r.Date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const path = normalizePath(r.page_path || r.Page || r.page || '/');
    const impressions = Math.max(0, Number(r.impressions || r.Impressions || 0) || 0);
    const clicks = Math.max(0, Number(r.clicks || r.Clicks || 0) || 0);
    const ctr = r.ctr !== undefined ? Number(r.ctr) : (impressions ? Number((clicks / impressions).toFixed(4)) : 0);
    const position = Math.max(0, Number(r.position || r.Position || 0) || 0);
    run(`INSERT INTO gsc_metrics (id, site_id, page_path, date, impressions, clicks, ctr, position, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(site_id, page_path, date) DO UPDATE SET
           impressions=excluded.impressions, clicks=excluded.clicks,
           ctr=excluded.ctr, position=excluded.position`,
      [uid('gsc'), siteId, path, date, impressions, clicks, ctr, position, stamp]);
    imported++;
  }
  log({ level: 'success', scope: 'gsc', targetId: siteId, action: 'gsc.import', message: `${site.domain} 导入 ${imported} 条 GSC 指标` });
  return { siteId, imported, rows: rows.length };
}

/**
 * 按「关键词簇 → 页面组」聚合 GSC 数据并生成优化动作。
 */
function diagnose(siteId, { windowDays = 30 } = {}) {
  const site = get('SELECT id, domain FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const since = new Date(Date.now() - Math.max(1, Math.min(365, Number(windowDays) || 30)) * 86400000).toISOString().slice(0, 10);
  const rows = all(`SELECT page_path, SUM(impressions) AS impressions, SUM(clicks) AS clicks,
                           AVG(ctr) AS ctr, AVG(position) AS position, COUNT(*) AS days
                    FROM gsc_metrics WHERE site_id=? AND date >= ? GROUP BY page_path ORDER BY impressions DESC`, [siteId, since]);
  const pages = all('SELECT * FROM pages WHERE site_id=?', [siteId]);
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const keywords = all('SELECT * FROM keyword_clusters WHERE site_id=?', [siteId]);
  const kwById = new Map(keywords.map((k) => [k.id, k]));
  const clusters = new Map();

  const actions = [];
  let totalImpressions = 0;
  let totalClicks = 0;

  for (const r of rows) {
    totalImpressions += r.impressions;
    totalClicks += r.clicks;
    const page = byPath.get(r.path) || byPath.get(normalizePath(r.page_path));
    const kw = page?.keyword_id ? kwById.get(page.keyword_id) : null;
    const clusterName = kw?.cluster || page?.page_type || 'ungrouped';
    const group = clusters.get(clusterName) || { cluster: clusterName, pages: 0, impressions: 0, clicks: 0, avgPosition: 0, _w: 0 };
    group.pages++;
    group.impressions += r.impressions;
    group.clicks += r.clicks;
    group.avgPosition += r.position * Math.max(1, r.impressions);
    group._w += Math.max(1, r.impressions);
    clusters.set(clusterName, group);

    const ctr = r.impressions ? r.clicks / r.impressions : 0;
    let type = null;
    let priority = 0;
    if (r.impressions >= 1000 && ctr < 0.01) { type = 'rewrite_title'; priority = 3; }
    else if (r.position <= 20 && r.position > 0 && r.impressions < 200) { type = 'expand_content'; priority = 2; }
    else if (r.impressions < 50 && r.clicks === 0) { type = 'rebuild_or_prune'; priority = 1; }
    else if (r.clicks >= 100 && ctr >= 0.02) { type = 'reinforce_internal_links'; priority = 1; }
    if (type) actions.push({
      type, priority, page_path: r.page_path, title: page?.title || r.page_path,
      cluster: clusterName, impressions: r.impressions, clicks: r.clicks,
      ctr: Number(ctr.toFixed(4)), position: Number(r.position.toFixed(1)),
      advice: {
        rewrite_title: '有曝光无点击：改写 title/meta 并加入差异化价值点',
        expand_content: '有排名无曝光：扩词并补充深度内容与 FAQ',
        rebuild_or_prune: '零收录/低展现：检查索引状态，重建或合并页面',
        reinforce_internal_links: '高表现页：从支柱页与相关页加强内链'
      }[type]
    });
  }

  const clusterList = [...clusters.values()].map((g) => ({
    cluster: g.cluster,
    pages: g.pages,
    impressions: g.impressions,
    clicks: g.clicks,
    ctr: g.impressions ? Number((g.clicks / g.impressions).toFixed(4)) : 0,
    avgPosition: g._w ? Number((g.avgPosition / g._w).toFixed(1)) : 0
  })).sort((a, b) => b.impressions - a.impressions);

  actions.sort((a, b) => b.priority - a.priority || b.impressions - a.impressions);
  const ctr = totalImpressions ? Number((totalClicks / totalImpressions).toFixed(4)) : 0;
  return {
    siteId,
    domain: site.domain,
    windowDays: Math.max(1, Math.min(365, Number(windowDays) || 30)),
    summary: { impressions: totalImpressions, clicks: totalClicks, ctr, indexedPages: rows.length, actionCount: actions.length },
    clusters: clusterList,
    actions: actions.slice(0, 100),
    topPages: rows.slice(0, 30).map((r) => ({ ...r, title: byPath.get(r.page_path)?.title || r.page_path }))
  };
}

// --- Batch 3: Google Search Console OAuth 自动拉取 ---

function loadCredentials() {
  const raw = getSetting(GSC_CRED_KEY, '');
  if (!raw) return null;
  try {
    const cred = JSON.parse(decrypt(raw));
    return cred && cred.refreshToken ? cred : null;
  } catch { return null; }
}

function saveCredentials({ clientId, clientSecret, refreshToken, siteUrl = '' }) {
  if (!clientId || !clientSecret || !refreshToken) throw new Error('Client ID、Client Secret 与 Refresh Token 均为必填');
  const cred = { clientId: String(clientId).trim(), clientSecret: String(clientSecret).trim(), refreshToken: String(refreshToken).trim(), siteUrl: String(siteUrl).trim() };
  setSetting(GSC_CRED_KEY, encrypt(JSON.stringify(cred)));
  log({ level: 'success', scope: 'gsc', action: 'gsc.credentials', message: '已保存 GSC OAuth 凭据（加密存储）' });
  return credentialsStatus();
}

function clearCredentials() {
  run('DELETE FROM settings WHERE key=?', [GSC_CRED_KEY]);
  log({ level: 'warn', scope: 'gsc', action: 'gsc.credentials.clear', message: '已清除 GSC OAuth 凭据' });
  return credentialsStatus();
}

function credentialsStatus() {
  const cred = loadCredentials();
  return {
    configured: Boolean(cred),
    clientId: cred ? cred.clientId.slice(0, 8) + '••••' : '',
    siteUrl: cred?.siteUrl || '',
    lastSyncAt: getSetting('gsc_last_sync', '') || null,
    lastSyncResult: (() => { try { return JSON.parse(getSetting('gsc_last_sync_result', '{}')); } catch { return {}; } })()
  };
}

async function getAccessToken(cred) {
  const body = new URLSearchParams({
    client_id: cred.clientId,
    client_secret: cred.clientSecret,
    refresh_token: cred.refreshToken,
    grant_type: 'refresh_token'
  });
  const res = await fetch(TOKEN_URL, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`GSC OAuth 换取令牌失败: ${data.error_description || data.error || HTTP_LABEL(res.status)}`);
  return data.access_token;
}

function HTTP_LABEL(status) {
  return `HTTP ${status}`;
}

function resolveSiteUrl(site, cred) {
  const cfg = (() => { try { return JSON.parse(site.config_json || '{}'); } catch { return {}; } })();
  if (cfg.gscSiteUrl) return String(cfg.gscSiteUrl);
  if (cred.siteUrl) return cred.siteUrl;
  return `sc-domain:${rootDomain(site.domain)}`;
}

async function fetchSite(siteId, { days = 7, accessToken = '', cred = null } = {}) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const c = cred || loadCredentials();
  if (!c) throw new Error('尚未配置 GSC OAuth 凭据');
  const token = accessToken || await getAccessToken(c);
  const end = new Date();
  const start = new Date(end.getTime() - (Math.max(1, Math.min(90, Number(days) || 7)) - 1) * 86400000);
  const fmtDate = (d) => d.toISOString().slice(0, 10);
  const propertyUrl = resolveSiteUrl(site, c);
  const apiUrl = `${GSC_API}/sites/${encodeURIComponent(propertyUrl)}/searchAnalytics/query`;
  const res = await fetch(apiUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      startDate: fmtDate(start),
      endDate: fmtDate(end),
      dimensions: ['page', 'date'],
      rowLimit: 25000
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`GSC 查询失败 (${propertyUrl}): ${data.error?.message || `HTTP ${res.status}`}`);
  const rows = (data.rows || []).map((r) => ({
    page_path: normalizePath(r.keys?.[0] || '/'),
    date: r.keys?.[1] || fmtDate(end),
    impressions: Number(r.impressions || 0),
    clicks: Number(r.clicks || 0),
    ctr: Number(r.ctr || 0),
    position: Number(r.position || 0)
  }));
  const imported = rows.length ? importMetrics(siteId, rows).imported : 0;
  return { siteId, domain: site.domain, propertyUrl, imported, rows: rows.length };
}

async function syncSite(siteId, { days = 7 } = {}) {
  const cred = loadCredentials();
  if (!cred) throw new Error('尚未配置 GSC OAuth 凭据');
  const token = await getAccessToken(cred);
  return fetchSite(siteId, { days, accessToken: token, cred });
}

async function syncAll({ days = 7, siteIds = null } = {}) {
  const cred = loadCredentials();
  if (!cred) return { skipped: true, reason: '尚未配置 GSC OAuth 凭据', imported: 0 };
  const sites = siteIds?.length
    ? all('SELECT * FROM sites WHERE id IN (' + siteIds.map(() => '?').join(',') + ')', siteIds)
    : all('SELECT id, domain, config_json FROM sites');
  const token = await getAccessToken(cred);
  let imported = 0;
  const errors = [];
  let syncedSites = 0;
  const concurrency = 3;
  const pending = [...sites];
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
    while (pending.length) {
      const site = pending.shift();
      try {
        const r = await fetchSite(site.id, { days, accessToken: token, cred });
        imported += r.imported;
        syncedSites++;
      } catch (err) {
        errors.push({ domain: site.domain, error: err.message });
      }
    }
  }));
  const result = { syncedSites, totalSites: sites.length, imported, errors, syncedAt: now() };
  setSetting('gsc_last_sync', result.syncedAt);
  setSetting('gsc_last_sync_result', JSON.stringify({ syncedSites, imported, errorCount: errors.length }));
  log({ level: errors.length ? 'warn' : 'success', scope: 'gsc', action: 'gsc.sync',
    message: `GSC 自动拉取：${syncedSites}/${sites.length} 站，导入 ${imported} 条指标，${errors.length} 个失败`, detail: result });
  return result;
}

/** 站群效果总览：汇总曝光/点击/CTR 与目标（单站 50 万曝光 / 5000 点击）达成进度 */
function overview({ windowDays = 30 } = {}) {
  const days = Math.max(1, Math.min(365, Number(windowDays) || 30));
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const rows = all(`SELECT * FROM gsc_metrics WHERE date >= ? ORDER BY date ASC`, [since]);
  const bySite = new Map();
  const byDate = new Map();
  let impressions = 0;
  let clicks = 0;
  for (const r of rows) {
    impressions += r.impressions;
    clicks += r.clicks;
    const s = bySite.get(r.site_id) || { siteId: r.site_id, impressions: 0, clicks: 0, days: 0 };
    s.impressions += r.impressions;
    s.clicks += r.clicks;
    s.days++;
    bySite.set(r.site_id, s);
    const d = byDate.get(r.date) || { date: r.date, impressions: 0, clicks: 0 };
    d.impressions += r.impressions;
    d.clicks += r.clicks;
    byDate.set(r.date, d);
  }
  const siteNames = new Map(all('SELECT id, domain FROM sites').map((s) => [s.id, s.domain]));
  const sites = [...bySite.values()].map((s) => ({
    ...s,
    domain: siteNames.get(s.siteId) || '',
    ctr: s.impressions ? Number((s.clicks / s.impressions).toFixed(4)) : 0,
    targetImpressions: 500000,
    targetClicks: 5000,
    impressionProgress: Number((s.impressions / 500000 * 100).toFixed(2)),
    clickProgress: Number((s.clicks / 5000 * 100).toFixed(2))
  })).sort((a, b) => b.impressions - a.impressions);

  const topSite = sites[0] || null;
  const actionCount = all('SELECT COUNT(DISTINCT site_id) AS n FROM gsc_metrics WHERE date >= ?', [since])[0].n;
  return {
    windowDays: days,
    total: {
      impressions,
      clicks,
      ctr: impressions ? Number((clicks / impressions).toFixed(4)) : 0,
      sitesWithData: sites.length,
      activeSites: all('SELECT COUNT(*) AS n FROM sites')[0].n,
      topSiteImpressions: topSite?.impressions || 0,
      topSiteProgress: topSite?.impressionProgress || 0,
      targetImpressions: 500000,
      targetClicks: 5000
    },
    sites,
    trend: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    credentials: credentialsStatus(),
    actionCount
  };
}

module.exports = {
  importMetrics, diagnose, normalizePath,
  loadCredentials, getAccessToken, resolveSiteUrl,
  saveCredentials, clearCredentials, credentialsStatus, fetchSite, syncSite, syncAll, overview
};
