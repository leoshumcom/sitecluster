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
const products = require('../server/products');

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
  evidence.upsertEntity(siteId, { legal_name: 'Nordic Valve GmbH', registration_no: 'HRB-123456',
    address: 'Hafenstrasse 8, Hamburg, Germany', phone: '+49 40 5550188', email: 'export@nordic-valve.example',
    year_established: '1998', factory_area: '12,000 m2', employees: '180', export_markets: 'Europe, Middle East',
    cert_numbers: ['ISO 9001:2015'] });
  evidence.upsertEvidence(siteId, { kind: 'quality', title: 'Quality Control', slug: 'quality',
    summary: 'Pressure and dimensional inspection records archived for every production batch.',
    body: 'Every batch is pressure tested at 16 MPa under ISO 9001:2015 before release. Dimensional readings, material certificates and the responsible production line are linked to the batch number so that buyers can reconcile each shipment with its inspection report.',
    facts: [
      { label: 'Test Pressure', value: '16 MPa' }, { label: 'Standard', value: 'ISO 9001:2015' },
      { label: 'Tolerance', value: '+/-0.02 mm' }, { label: 'Sampling', value: 'AQL 1.0' },
      { label: 'Traceability', value: 'batch-level QC record' }, { label: 'Lead Time', value: '21 days' }
    ] });
  for (let i = 1; i <= 4; i++) {
    const prod = products.upsertProduct({
      sku: `NV-G22-${i}`, title: `Nordic Valve Series ${i}`,
      specs: { Pressure: `${10 + i * 5} MPa`, Material: ['316L', '4140', '6061-T6', 'brass'][i - 1],
        Diameter: `${50 + i * 15} mm`, Tolerance: '+/-0.02 mm', Weight: `${2 + i} kg` },
      moq: `${i * 20} pcs`, lead_time: `${15 + i} days`, certifications: ['ISO 9001:2015'],
      applications: ['construction', 'food processing', 'aerospace']
    }, 'src_g22');
    if (prod) products.mapProduct(prod.id, siteId);
  }
  await pipeline.expandKeywords(siteId, { seed: 'industrial valves', targetCount: 8, useAi: false });
  await pipeline.buildSitemap(siteId, { maxPages: 8 });
  const d = await pipeline.draftBatch(siteId, { limit: 8, useAi: false });
  assert.ok(d.passed >= 1, `本地事实型初稿通过 ${d.passed}/${d.attempted}`);
  assert.ok(d.failed >= 1, '90 分门禁必须拦截重复页');
  assert.ok(d.results.filter((r) => r.status === 'review').every((r) => r.qualityScore >= 90));
  const page = get("SELECT * FROM pages WHERE site_id=? AND status='review' LIMIT 1", [siteId]);
  const content = JSON.parse(page.content_json);
  assert.equal(content.engine, 'data-local');
  assert.equal(content.faqs.length, 0);
  const text = content.blocks.map((b) => b.p).join(' ');
  assert.match(text, /来源：/);
  assert.doesNotMatch(text, /batch code|Reference parameters:|when sourcing/i, '不得出现随机句块残留');
});

test('G3-1 质检拒绝模板化、无来源、低字数内容', () => {
  const siteId = seedSite('g31');
  const page = { title: 'precision cnc machining supplier guide', meta_description: 'A detailed guide for sourcing precision CNC machining parts from certified B2B suppliers.', path: '/cnc-guide' };
  const boilerplate = {
    engine: 'local',
    blocks: [{ h: 'Overview', p: 'When sourcing precision cnc machining supplier guide we verify material certificates so total landed cost remains predictable. When sourcing precision cnc machining supplier guide we verify material certificates so total landed cost remains predictable.' }],
    faqs: [], links: [{ path: '/a', title: 'A' }, { path: '/b', title: 'B' }, { path: '/c', title: 'C' }], wordCount: 60
  };
  const m = pipeline.qualityMetrics(page, '<html></html>', boilerplate, { pass: true, violations: [] }, { hasSource: false, factCount: 0 });
  assert.equal(m.passed, false);
  assert.ok(m.reasons.some((r) => r.includes('120 词')));
  assert.ok(m.reasons.some((r) => r.includes('可核验事实')));
  assert.ok(m.templateHits >= 1);
});

test('G3-2 有来源、高唯一率的正文通过质量门禁', () => {
  const siteId = seedSite('g32');
  const page = { title: 'industrial valve pressure testing standard', meta_description: 'Published inspection facts, pressure testing values and traceability records for industrial valves.', path: '/valve-testing' };
  const body = 'Published records for industrial valve pressure testing standard: Legal name Nordic Valve GmbH (来源: entity.legal_name). Registration ID HRB-123456 (来源: entity.registration_no). 16 MPa test pressure under ISO 9001:2015 (来源: evidence.quality.fact.Test Pressure). Tolerance +/-0.02 mm with AQL 1.0 sampling and batch-level QC traceability records for every shipment (来源: evidence.quality.fact.Tolerance). Contact export@nordic-valve.example and sales desk +49 40 5550188 for inspection documentation (来源: entity.email).';
  const content = {
    engine: 'data-local',
    blocks: [
      { h: 'Inspection records — industrial valve pressure testing standard', p: body },
      { h: 'Traceability', p: 'Every batch links material certificates, dimensional readings and pressure test results to the production line and shipment documents (来源: evidence.quality.body). Plant address Hafenstrasse 8 Hamburg Germany and export markets Europe Middle East North America are published in the company entity record (来源: entity.address, entity.export_markets).' },
      { h: 'Production Capacity', p: 'Established in 1998 with 12,000 m2 factory area and 180 employees supporting OEM and distributor orders (来源: entity.year_established, entity.factory_area, entity.employees). Contact export@nordic-valve.example for the published inspection checklist and batch traceability sample (来源: entity.email).' }
    ],
    faqs: [], links: [{ path: '/a', title: 'A' }, { path: '/b', title: 'B' }, { path: '/c', title: 'C' }], wordCount: 0
  };
  const m = pipeline.qualityMetrics(page, '<html></html>', content, { pass: true, violations: [] }, { hasSource: true, passed: true, factCount: 8, per100Words: 4.5 });
  assert.equal(m.passed, true, m.reasons.join('; '));
  assert.ok(m.score >= 90);
  assert.equal(m.uniqueness >= 0.7, true);
});

test('G4-1 内链按主题簇与支柱页拓扑生成，且结果确定', async () => {
  const siteId = seedSite('g41');
  await pipeline.importKeywords(siteId, [
    { keyword: 'industrial valve pillar', volume: 6000, page_type: 'pillar', cluster: 'valves' },
    { keyword: 'high pressure ball valve', volume: 2400, page_type: 'cluster', cluster: 'valves' },
    { keyword: 'valve OEM supplier', volume: 1800, page_type: 'product', cluster: 'valves' },
    { keyword: 'gate valve maintenance guide', volume: 1300, page_type: 'article', cluster: 'valves' },
    { keyword: 'unrelated packaging boxes', volume: 900, page_type: 'product', cluster: 'packaging' }
  ]);
  await pipeline.buildSitemap(siteId, { maxPages: 10 });
  const allPages = all('SELECT * FROM pages WHERE site_id=?', [siteId]);
  const target = allPages.find((p) => p.title === 'high pressure ball valve');
  const links1 = pipeline.internalLinksFor(target, allPages);
  const links2 = pipeline.internalLinksFor(target, allPages);
  assert.deepEqual(links1, links2, '内链拓扑必须确定');
  assert.ok(links1.length >= 3);
  assert.equal(links1[0].title, 'industrial valve pillar', '支柱页优先');
  assert.ok(links1.slice(0, 3).every((l) => l.cluster === 'valves'), '同簇页面优先于无关主题');
  assert.equal(links1[links1.length - 1].title, 'unrelated packaging boxes', '无关主题排在最后');
});
