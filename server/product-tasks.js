'use strict';

const { queue } = require('./queue');
const { crawlSource } = require('./crawler');
const products = require('./products');
const images = require('./image-recipes');
const { get, run, log, now } = require('./db');

queue.register('crawl_source', async (payload) => {
  const src = get('SELECT * FROM product_sources WHERE id=?', [payload.sourceId]);
  if (!src) throw new Error('采集源不存在');
  run("UPDATE product_sources SET status='syncing', last_error='', updated_at=? WHERE id=?", [now(), src.id]);
  try {
    const result = await crawlSource(src, {
      maxPages: payload.maxPages ?? 40,
      maxDepth: payload.maxDepth ?? 3,
      allowPrivate: Boolean(payload.allowPrivate)
    });
    const saved = products.saveCrawlResults(result.products, src.id);
    run("UPDATE product_sources SET status='success', product_count=?, last_sync_at=?, updated_at=? WHERE id=?",
      [saved.length, now(), now(), src.id]);
    log({ level: 'success', scope: 'products', targetId: src.id, action: 'source.crawl', message: `采集完成：${result.stats.pages} 页，入库 ${saved.length} 个产品`, detail: result.stats });
    return { ...result.stats, saved: saved.length };
  } catch (e) {
    run("UPDATE product_sources SET status='error', last_error=?, updated_at=? WHERE id=?", [String(e.message).slice(0, 400), now(), src.id]);
    throw e;
  }
});

queue.register('generate_images', async (payload) => {
  const r = await images.generateForSite(payload.siteId, { limit: payload.limit ?? 200, maxImages: payload.maxImages ?? 2, allowPrivate: payload.allowPrivate });
  const ready = r.results.filter((x) => x && x.status === 'ready').length;
  const failed = r.results.filter((x) => x && x.status === 'failed').length;
  return { recipe: r.recipe.name, processed: r.processed, ready, failed };
});

queue.register('deploy_product_keywords', async (payload) => products.deployKeywords(payload.siteId));

queue.register('enrich_products', async (payload) => products.enrichWithAi(payload.productIds || [], { providerId: payload.providerId || null }));

module.exports = {};
