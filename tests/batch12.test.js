'use strict';

const fs = require('node:fs');
const path = require('node:path');
const TEST_DB = path.join(__dirname, '..', 'data', 'test-batch12.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + suffix, { force: true });
process.env.CLUSTER_DB_PATH = TEST_DB;
const test = require('node:test');
const assert = require('node:assert/strict');
const { run, get, all, now } = require('../server/db');
const pipeline = require('../server/content-pipeline');
const evidence = require('../server/evidence');

let siteSeq = 0;
function seedSite(prefix = 'growth-test') {
  const id = `site_${prefix}_${++siteSeq}`;
  const stamp = now();
  run(`INSERT OR IGNORE INTO accounts (id, name, mode, status, created_at, updated_at)
       VALUES ('acc_growth', 'Growth Test', 'demo', 'active', ?, ?)`, [stamp, stamp]);
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, created_at, updated_at)
       VALUES (?, ?, ?, 'acc_growth', ?, ?, ?)`, [id, `${prefix} Site`, `${id}.example.com`, prefix, stamp, stamp]);
  return id;
}

test('G1-1 本地扩词不伪造搜索量与难度', async () => {
  const siteId = seedSite('g11');
  const res = await pipeline.expandKeywords(siteId, { seed: 'cnc machining', targetCount: 12, useAi: false });
  assert.equal(res.engine, 'local');
  const rows = all('SELECT * FROM keyword_clusters WHERE site_id=?', [siteId]);
  assert.ok(rows.length >= 12);
  assert.ok(rows.every((r) => r.volume === 0 && r.difficulty === 0 && r.metrics_source === 'unverified'),
    '本地词库不得含伪造指标');
});

test('G1-2 真实关键词 CSV/JSON 导入并标记 verified', () => {
  const siteId = seedSite('g12');
  const csv = [
    'keyword,volume,difficulty,cluster,intent,page_type,region',
    'precision cnc machining,2400,38,CNC,commercial,product,Germany',
    'oem sheet metal supplier,900,29,CNC,transactional,cluster,United States'
  ].join('\n');
  const r1 = pipeline.importKeywords(siteId, csv);
  assert.equal(r1.inserted, 2);
  assert.equal(r1.stats.bySource.verified, 2);
  assert.equal(r1.stats.verifiedCoverage, 1);

  const json = JSON.stringify([{ keyword: 'precision cnc machining', volume: 3100, difficulty: 41 }]);
  const r2 = pipeline.importKeywords(siteId, json, { metricsSource: 'gsc' });
  assert.equal(r2.updated, 1);
  assert.equal(r2.inserted, 0);
  const row = get('SELECT * FROM keyword_clusters WHERE site_id=? AND lower(keyword)=?', [siteId, 'precision cnc machining']);
  assert.equal(row.volume, 3100);
  assert.equal(row.metrics_source, 'gsc');
  assert.ok(row.metrics_updated_at);
});

test('G1-3 站点地图优先规划真实指标关键词', async () => {
  const siteId = seedSite('g13');
  pipeline.importKeywords(siteId, [
    { keyword: 'verified high priority keyword', volume: 5000, difficulty: 40, page_type: 'pillar' }
  ]);
  await pipeline.expandKeywords(siteId, { seed: 'cnc', targetCount: 10, useAi: false });
  const built = await pipeline.buildSitemap(siteId, { maxPages: 5 });
  assert.equal(built.created, 5);
  const rows = all('SELECT keyword_id, path FROM pages WHERE site_id=? AND path<>?', [siteId, '/']);
  const kw = get('SELECT keyword FROM keyword_clusters WHERE id=?', [rows[0].keyword_id]);
  assert.equal(kw.keyword, 'verified high priority keyword');
});

test('G2-1 无已核验主数据/证据时本地引擎拒绝生成正文', async () => {
  const siteId = seedSite('g21');
  await pipeline.expandKeywords(siteId, { seed: 'industrial valves', targetCount: 5, useAi: false });
  await pipeline.buildSitemap(siteId, { maxPages: 5 });
  const page = get("SELECT * FROM pages WHERE site_id=? AND path<>?", [siteId, '/']);
  const d = await pipeline.draftPage(page.id, { useAi: false });
  assert.equal(d.status, 'failed');
  assert.equal(d.reason, 'no_verified_data');
  assert.equal(get('SELECT quality_score FROM pages WHERE id=?', [page.id]).quality_score, 0);
});

test('G2-2 有真实主数据时正文仅为事实型记录，无随机拼句与模板 FAQ', async () => {
  const siteId = seedSite('g22');
  evidence.upsertEntity(siteId, { legal_name: 'Nordic Valve GmbH', registration_no: 'HRB-123456', employees: '180', cert_numbers: ['ISO 9001:2015'] });
  evidence.upsertEvidence(siteId, { kind: 'quality', title: 'Quality Control', slug: 'quality',
    summary: '16 MPa test pressure', body: 'Every batch is tested at 16 MPa under ISO 9001:2015.',
    facts: [{ label: 'Test Pressure', value: '16 MPa' }, { label: 'Standard', value: 'ISO 9001:2015' }] });
  await pipeline.expandKeywords(siteId, { seed: 'industrial valves', targetCount: 8, useAi: false });
  await pipeline.buildSitemap(siteId, { maxPages: 8 });
  const d = await pipeline.draftBatch(siteId, { limit: 8, useAi: false });
  assert.ok(d.passed >= 5, `本地事实型初稿通过 ${d.passed}/${d.attempted}`);
  const page = get("SELECT * FROM pages WHERE site_id=? AND status='review' LIMIT 1", [siteId]);
  const content = JSON.parse(page.content_json);
  assert.equal(content.engine, 'data-local');
  assert.equal(content.faqs.length, 0);
  const text = content.blocks.map((b) => b.p).join(' ');
  assert.match(text, /来源：/);
  assert.doesNotMatch(text, /batch code|Reference parameters:|when sourcing/i, '不得出现随机句块残留');
});
