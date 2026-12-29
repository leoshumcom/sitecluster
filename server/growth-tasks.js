'use strict';

const { get, all, run, log, now } = require('./db');
const { queue } = require('./queue');

function topQueryForPage(siteId, pagePath) {
  return get(`SELECT query, impressions, clicks, position FROM gsc_query_metrics
              WHERE site_id=? AND page_path=? AND impressions > 0
              ORDER BY impressions DESC LIMIT 1`, [siteId, pagePath]);
}

function rewriteTitle(payload) {
  const { siteId, pagePath } = payload;
  const page = get('SELECT * FROM pages WHERE site_id=? AND path=?', [siteId, pagePath]);
  if (!page) return { skipped: true, reason: 'page_not_found' };
  const q = topQueryForPage(siteId, pagePath);
  const title = q ? String(q.query).slice(0, 68) : page.title;
  const desc = q ? `${title} — specifications, certifications and procurement facts.` : page.meta_description;
  run('UPDATE pages SET title=?, meta_description=?, updated_at=? WHERE id=?', [title, desc, now(), page.id]);
  log({ level: 'success', scope: 'growth', targetId: siteId, action: 'growth.rewrite_title',
    message: `按 GSC 高曝光词重写 ${pagePath} 标题/描述：${title}` });
  return { pageId: page.id, title };
}

function expandContent(payload) {
  const { siteId, pagePath } = payload;
  const page = get('SELECT * FROM pages WHERE site_id=? AND path=?', [siteId, pagePath]);
  if (!page) return { skipped: true, reason: 'page_not_found' };
  const q = topQueryForPage(siteId, pagePath);
  const outline = (() => { try { return JSON.parse(page.outline_json || '{}'); } catch { return {}; } })();
  const sections = Array.isArray(outline.sections) ? outline.sections : [];
  if (q && !sections.some((s) => String(s).toLowerCase().includes(String(q.query).toLowerCase()))) {
    sections.push(q.query);
    outline.sections = sections;
    run('UPDATE pages SET outline_json=?, updated_at=? WHERE id=?', [JSON.stringify(outline), now(), page.id]);
  }
  log({ level: 'success', scope: 'growth', targetId: siteId, action: 'growth.expand_content',
    message: `为 ${pagePath} 补充高曝光查询大纲，等待重新生成初稿` });
  return { pageId: page.id, sections: sections.length };
}

function reinforceInternalLinks(payload) {
  const { siteId, pagePath } = payload;
  const target = get('SELECT * FROM pages WHERE site_id=? AND path=?', [siteId, pagePath]);
  if (!target) return { skipped: true, reason: 'page_not_found' };
  const pillars = all("SELECT * FROM pages WHERE site_id=? AND page_type='pillar' AND path<>? AND status IN ('approved','published') LIMIT 3", [siteId, pagePath]);
  let changed = 0;
  for (const p of pillars) {
    let c = {};
    try { c = JSON.parse(p.content_json || '{}'); } catch {}
    const links = Array.isArray(c.links) ? c.links : [];
    if (links.some((l) => l.path === pagePath)) continue;
    links.push({ path: pagePath, anchor: target.title || pagePath, relation: 'growth_reinforce' });
    c.links = links.slice(0, 8);
    run('UPDATE pages SET content_json=?, updated_at=? WHERE id=?', [JSON.stringify(c), now(), p.id]);
    changed++;
  }
  log({ level: 'success', scope: 'growth', targetId: siteId, action: 'growth.reinforce_links',
    message: `从 ${changed} 个支柱页加强内链指向 ${pagePath}` });
  return { pagePath, reinforcedFrom: changed };
}

function rebuildOrPrune(payload) {
  const { siteId, pagePath } = payload;
  const page = get('SELECT * FROM pages WHERE site_id=? AND path=?', [siteId, pagePath]);
  if (!page) return { skipped: true, reason: 'page_not_found' };
  // 不自动删除页面或产品主数据（AGENTS.md 4.4 人工审批红线），仅标记待人工决策
  log({ level: 'warn', scope: 'growth', targetId: siteId, action: 'growth.rebuild_or_prune',
    message: `${pagePath} 零展现/大幅衰减，已标记待人工重建或合并` });
  return { pageId: page.id, status: page.status, requiresHumanDecision: true };
}

queue.register('growth_rewrite_title', async (payload) => rewriteTitle(payload));
queue.register('growth_expand_content', async (payload) => expandContent(payload));
queue.register('growth_reinforce_internal_links', async (payload) => reinforceInternalLinks(payload));
queue.register('growth_rebuild_or_prune', async (payload) => rebuildOrPrune(payload));

module.exports = { rewriteTitle, expandContent, reinforceInternalLinks, rebuildOrPrune };
