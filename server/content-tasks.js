'use strict';

const { queue } = require('./queue');
const pipeline = require('./content-pipeline');
const { enqueueDeploy } = require('./deployer');
const { log } = require('./db');

queue.register('expand_keywords', async (payload) => {
  const r = await pipeline.expandKeywords(payload.siteId, payload.options || {});
  if (r.inserted === 0) log({ level: 'info', scope: 'content', targetId: payload.siteId, action: 'keywords.noop', message: '关键词无新增（可能已存在）' });
  return r;
});

queue.register('build_sitemap', async (payload) => pipeline.buildSitemap(payload.siteId, payload.options || {}));

queue.register('draft_batch', async (payload) => pipeline.draftBatch(payload.siteId, payload.options || {}));

queue.register('draft_page', async (payload) => pipeline.draftPage(payload.pageId, payload.options || {}));

queue.register('publish_site', async (payload) => {
  const r = pipeline.reviewPages(payload.siteId, { action: 'publish', pageIds: payload.pageIds || [] });
  if (payload.deploy !== false) {
    const dep = enqueueDeploy(payload.siteId, { trigger: 'publish', dedupe: true });
    return { ...r, deployTaskId: dep.task.id, deduped: dep.deduped };
  }
  return r;
});

module.exports = {};
