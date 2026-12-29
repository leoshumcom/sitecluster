'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const TEST_DB = path.join(__dirname, '..', 'data', 'test-batch14.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + suffix, { force: true });
process.env.CLUSTER_DB_PATH = TEST_DB;

const test = require('node:test');
const assert = require('node:assert/strict');
const { run, now, get } = require('../server/db');
const assets = require('../server/assets');
const loader = require('../server/asset-loader');

function seedSite(id, domain) {
  const stamp = now();
  run(`INSERT OR IGNORE INTO accounts (id, name, mode, status, created_at, updated_at)
       VALUES ('acc_assets', 'Assets', 'demo', 'active', ?, ?)`, [stamp, stamp]);
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, created_at, updated_at)
       VALUES (?, ?, ?, 'acc_assets', ?, ?, ?)`, [id, domain, domain, id, stamp, stamp]);
  return id;
}

function makePrivateRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sitecluster-private-'));
}

test('G7-1 私有资产清单与就绪度如实报缺，不生成伪数据', () => {
  const root = makePrivateRoot();
  const siteId = seedSite('site_a1', 'alpha-valve.example.com');
  const inv = assets.privateAssetInventory(root);
  assert.equal(inv.exists, true);
  assert.equal(inv.completeSites, 0);
  const ready = assets.dataReadiness(siteId);
  assert.equal(ready.passed, false);
  assert.equal(ready.checks.find((c) => c.name === 'real_keywords').ok, false);
  assert.equal(ready.checks.find((c) => c.name === 'gsc_connected').ok, false);
});

test('G7-2 跨站主体与证据复用审计拦截 E-E-A-T 批量站指纹', () => {
  makePrivateRoot();
  const a = seedSite('site_a2', 'alpha2.example.com');
  const b = seedSite('site_b2', 'beta2.example.com');
  const stamp = now();
  for (const id of [a, b]) {
    run(`INSERT INTO site_entities (site_id, legal_name, registration_no, address, phone, email, cert_numbers_json, created_at, updated_at)
         VALUES (?, 'Same Legal GmbH', 'HRB-1', 'Street 1', '+49 1', 'a@b.example', '["ISO 9001:2015"]', ?, ?)`, [id, stamp, stamp]);
  }
  const audit = assets.auditCrossSiteAssets();
  assert.equal(audit.passed, false);
  assert.ok(audit.violations.some((v) => v.field === 'legal_name'));
  assert.ok(audit.violations.some((v) => v.field === 'registration_no'));
});

test('G7-3 从 private/sites/<domain>/ 导入真实资产并标记 verified', () => {
  const root = makePrivateRoot();
  const domain = 'gamma-pump.example.com';
  const siteId = seedSite('site_g3', domain);
  const dir = path.join(root, 'sites', domain);
  fs.mkdirSync(path.join(dir, 'photos'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'entity.json'), JSON.stringify({
    legal_name: 'Gamma Pump Works GmbH', registration_no: 'HRB-77120',
    address: 'Hafenweg 4, Bremen', phone: '+49 421 5550140', email: 'export@gamma-pump.example',
    cert_numbers: ['ISO 9001:2015']
  }));
  fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify([{
    kind: 'quality', title: 'Hydrostatic Test', slug: 'hydrostatic-test',
    summary: 'Every pump casing is pressure tested before release.',
    body: 'Every pump casing undergoes a hydrostatic pressure test at 25 bar according to the approved inspection plan, with dimensional readings archived against the serial number.',
    facts_json: JSON.stringify([{ label: 'Test Pressure', value: '25 bar' }]),
    status: 'published'
  }]));
  fs.writeFileSync(path.join(dir, 'products.csv'), 'sku,title,category,summary,specs,moq,lead_time\nGP-100,Centrifugal Pump Casing,Pumps,Cast steel casing,Pressure: 25 bar;Material: G20Mn5,20 pcs,18 days\n');
  const kws = Array.from({ length: 12 }, (_, i) => `industrial pump part ${i + 1},pumps,commercial,cluster,EU,en,${300 + i * 20},${20 + i}`);
  fs.writeFileSync(path.join(dir, 'keywords.csv'), 'keyword,cluster,intent,page_type,region,language,volume,difficulty\n' + kws.join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'backlinks.csv'), 'source_url,target_path,anchor,kind,status\nhttps://partner.example.com/guide,/guides/pumps,pump selection guide,exchange,live\n');
  fs.writeFileSync(path.join(dir, 'photos', 'casing.png'), 'png');

  const r = loader.importPrivateSite(siteId, { root });
  assert.equal(r.errors.length, 0, r.errors.join('; '));
  assert.deepEqual(r.skipped, []);
  assert.equal(get('SELECT legal_name FROM site_entities WHERE site_id=?', [siteId]).legal_name, 'Gamma Pump Works GmbH');
  assert.equal(r.imported.keywords, 12);
  assert.equal(get("SELECT COUNT(*) AS n FROM keyword_clusters WHERE site_id=? AND metrics_source='verified'", [siteId]).n, 12);
  assert.ok(r.imported.products >= 1);
  assert.equal(r.imported.backlinks, 1);
  const check = r.readiness.checks.find((c) => c.name === 'real_keywords');
  assert.equal(check.ok, true);
  assert.equal(assets.privateAssetInventory(root).completeSites >= 1, true);
});

test('G7-4 导入缺失文件不伪造数据，并如实列出 skipped', () => {
  const root = makePrivateRoot();
  const siteId = seedSite('site_g4', 'delta-gear.example.com');
  const dir = path.join(root, 'sites', 'delta-gear.example.com');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'entity.json'), JSON.stringify({ legal_name: 'Delta Gear Ltd', registration_no: 'REG-99' }));
  const r = loader.importPrivateSite(siteId, { root });
  assert.equal(r.errors.length, 0);
  assert.equal(r.imported.entity, 'Delta Gear Ltd');
  assert.equal(r.skipped.includes('keywords.csv'), true);
  assert.equal(r.skipped.includes('products.csv'), true);
  assert.equal(r.readiness.passed, false);
});
