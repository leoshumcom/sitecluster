'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch3.db');
const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { all, get, run } = require('../server/db');
const { diffManifest, saveManifest, loadManifest, clearManifest } = require('../server/incremental');
const { deploySite } = require('../server/deployer');
const onboarding = require('../server/onboarding');
const scheduler = require('../server/scheduler');
const gsc = require('../server/gsc');

function cleanDb() {
  for (const t of ['scheduler_runs', 'health_checks', 'asset_manifests', 'fingerprints', 'gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs']) run(`DELETE FROM ${t}`);
  run("DELETE FROM settings WHERE key LIKE 'gsc_%' OR key='scheduler_config'");
  const stamp = new Date().toISOString();
  run("INSERT INTO accounts (id, name, mode, status, site_quota, page_quota, created_at, updated_at) VALUES ('acc_t','Test','demo','active',20,50000,?,?)", [stamp, stamp]);
  run("INSERT INTO sites (id, name, domain, account_id, project_name, template_id, status, onboarding_status, created_at, updated_at) VALUES ('site_t','TestBrand','test-brand.com','acc_t','test-brand','manufacturing','pending','registered',?,?)", [stamp, stamp]);
}

function files() {
  return [
    { path: 'index.html', content: '<h1>Home</h1>', contentType: 'text/html' },
    { path: 'styles.css', content: 'body{color:#000}', contentType: 'text/css' },
    { path: 'about/index.html', content: '<h1>About</h1>', contentType: 'text/html' }
  ];
}

test('增量部署：按 BLAKE3 对比只上传变化资产，支持强制全量', () => {
  cleanDb();
  const f1 = files();
  const d1 = diffManifest('site_t', f1, 'X-Test: 1');
  assert.equal(d1.diff.mode, 'full');
  assert.equal(d1.diff.total, 3);
  assert.equal(d1.diff.uploaded, 3);
  assert.equal(d1.diff.reused, 0);
  saveManifest('site_t', { manifest: d1.manifest, headersHash: d1.headersHash, filesCount: d1.diff.total });

  // 内容不变：0 上传
  const d2 = diffManifest('site_t', f1, 'X-Test: 1');
  assert.equal(d2.diff.mode, 'incremental');
  assert.equal(d2.diff.uploaded, 0);
  assert.equal(d2.diff.reused, 3);
  assert.equal(d2.diff.savedRatio, 100);

  // 修改一页 + 删除一页：只传 1 个资产
  const f2 = [files()[0], files()[1], { path: 'contact/index.html', content: '<h1>Contact</h1>', contentType: 'text/html' }];
  const d3 = diffManifest('site_t', f2, 'X-Test: 1');
  assert.equal(d3.diff.uploaded, 1);
  assert.equal(d3.diff.reused, 2);
  assert.equal(d3.diff.added, 1);
  assert.equal(d3.diff.removed, 1);
  assert.equal(d3.diff.headersChanged, false);
  saveManifest('site_t', { manifest: d3.manifest, headersHash: d3.headersHash, filesCount: d3.diff.total });

  // 仅响应头变化：0 资产上传
  const d4 = diffManifest('site_t', f2, 'X-Test: 2');
  assert.equal(d4.diff.uploaded, 0);
  assert.equal(d4.diff.headersChanged, true);

  // 强制全量
  const d5 = diffManifest('site_t', f2, 'X-Test: 2', { full: true });
  assert.equal(d5.diff.mode, 'full');
  assert.equal(d5.diff.uploaded, 3);
  clearManifest('site_t');
  assert.equal(Object.keys(loadManifest('site_t').manifest).length, 0);
});

test('部署记录写入差量统计与健康巡检历史', async () => {
  cleanDb();
  const r = await deploySite('site_t', { trigger: 'manual' });
  assert.equal(r.ok, true);
  assert.ok(r.diff.total >= 4);
  const dep = get('SELECT * FROM deployments WHERE id=?', [r.deploymentId]);
  const diff = JSON.parse(dep.diff_json);
  assert.equal(diff.total, r.diff.total);
  assert.equal(diff.mode, 'full');

  // 二次部署复用资产
  const r2 = await deploySite('site_t', { trigger: 'manual' });
  assert.equal(r2.ok, true);
  assert.equal(r2.diff.uploaded, 0);
  assert.equal(r2.diff.reused, r.diff.total);

  const { checkSiteHealth } = require('../server/deployer');
  const h = await checkSiteHealth('site_t');
  assert.equal(h.status, 'healthy');
  assert.equal(all('SELECT COUNT(*) AS n FROM health_checks WHERE site_id=?', ['site_t'])[0].n, 1);
});

test('域名接入状态机：创建 Zone → NS 指引 → 校验生效 → 概览', async () => {
  cleanDb();
  const g0 = onboarding.guide('site_t');
  assert.equal(g0.stage, 'registered');
  assert.equal(g0.nextAction, 'create_zone');
  assert.equal(g0.canDeploy, true); // demo 账户允许部署

  const g1 = await onboarding.createZone('site_t');
  assert.equal(g1.stage, 'zone_created');
  assert.equal(g1.nameServers.length, 2);
  assert.equal(g1.nextAction, 'check_ns');
  assert.ok(g1.steps.some((s) => s.includes('Nameserver')));

  const g2 = await onboarding.checkNs('site_t');
  assert.equal(g2.ok, false);
  assert.equal(g2.stage, 'ns_pending');

  const g3 = onboarding.advance('site_t', 'dns_active');
  assert.equal(g3.stage, 'dns_active');
  assert.equal(g3.canDeploy, true);

  const ov = onboarding.overview();
  assert.equal(ov.total, 1);
  assert.equal(ov.readyCount, 1);
  assert.equal(ov.blockerCount, 0);
});

test('定时巡检：配置、立即执行与运行记录', async () => {
  cleanDb();
  const cfg = scheduler.setConfig({ enabled: true, healthMinutes: 15, onboardingMinutes: 10 });
  assert.equal(cfg.healthMinutes, 15);
  const result = await scheduler.execute('health');
  assert.equal(result.ok, true);
  assert.equal(result.detail.total, 1);
  const st = scheduler.status();
  assert.equal(st.jobs.find((j) => j.key === 'health').lastRun.status, 'success');
  assert.ok(st.runs.length >= 1);
  assert.equal(all("SELECT COUNT(*) AS n FROM tasks WHERE type='health_check'")[0].n, 1);
});

test('GSC 效果看板：汇总曝光/点击与单站 50 万目标进度', () => {
  cleanDb();
  gsc.importMetrics('site_t', [
    { date: '2026-12-20', page_path: '/', impressions: 120000, clicks: 1200, ctr: 0.01, position: 8.2 },
    { date: '2026-12-21', page_path: '/', impressions: 130000, clicks: 1300, ctr: 0.01, position: 7.9 }
  ]);
  const ov = gsc.overview({ windowDays: 30 });
  assert.equal(ov.total.impressions, 250000);
  assert.equal(ov.total.clicks, 2500);
  assert.equal(ov.total.ctr, 0.01);
  assert.equal(ov.total.topSiteProgress, 50);
  assert.equal(ov.total.topSiteImpressions, 250000);
  assert.equal(ov.sites.length, 1);
  assert.equal(ov.trend.length, 2);
  assert.equal(gsc.credentialsStatus().configured, false);
});

test.after(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(process.env.CLUSTER_DB_PATH + suffix); } catch {}
  }
});
