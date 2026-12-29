'use strict';

const fs = require('node:fs');
const path = require('node:path');
const TEST_DB = path.join(__dirname, '..', 'data', 'test-batch13.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TEST_DB + suffix, { force: true });
process.env.CLUSTER_DB_PATH = TEST_DB;

const test = require('node:test');
const assert = require('node:assert/strict');
const { run, now, all } = require('../server/db');
const growth = require('../server/growth');
require('../server/growth-tasks');

function seedSite(id = 'site_growth_1') {
  const stamp = now();
  run(`INSERT OR IGNORE INTO accounts (id, name, mode, status, created_at, updated_at)
       VALUES ('acc_growth', 'Growth', 'demo', 'active', ?, ?)`, [stamp, stamp]);
  run(`INSERT INTO sites (id, name, domain, account_id, project_name, created_at, updated_at)
       VALUES (?, 'Growth Site', ?, 'acc_growth', 'growth', ?, ?)`, [id, `${id}.example.com`, stamp, stamp]);
  return id;
}

test('G5-1 GSC 查询维度、索引覆盖率、抓取统计与排名追踪', () => {
  const siteId = seedSite();
  const today = now().slice(0, 10);
  growth.importQueryMetrics(siteId, [
    { date: today, query: 'precision cnc machining', page_path: '/guides/cnc', impressions: 5000, clicks: 210, ctr: 0.042, position: 6.2 },
    { date: today, query: 'oem metal parts', page_path: '/products/oem', impressions: 1200, clicks: 30, ctr: 0.025, position: 14.5 }
  ]);
  const cov = growth.saveIndexStats(siteId, { submitted: 1000, indexed: 820, crawlErrors: 3 });
  assert.equal(cov.submitted, 1000);
  assert.equal(cov.indexed, 820);
  assert.equal(cov.coveragePct, 82);
  assert.equal(cov.crawlErrors, 3);

  growth.setTrackedKeyword(siteId, 'precision cnc machining', 10);
  growth.syncRankTrackingFromGsc(siteId);
  const rank = growth.rankReport(siteId);
  assert.equal(rank.total, 1);
  assert.equal(rank.onTarget, 1);
  assert.equal(rank.items[0].current_position, 6.2);
  assert.equal(rank.items[0].impressions, 5000);
});

test('G5-2 内容衰减复盘识别环比下降页面', () => {
  const siteId = seedSite('site_decay');
  const today = new Date();
  const d = (offset) => new Date(today.getTime() - offset * 86400000).toISOString().slice(0, 10);
  run('INSERT INTO gsc_metrics (id, site_id, page_path, date, impressions, clicks, ctr, position, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ['m1', siteId, '/guides/decaying', d(40), 2000, 80, 0.04, 8, now()]);
  run('INSERT INTO gsc_metrics (id, site_id, page_path, date, impressions, clicks, ctr, position, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ['m2', siteId, '/guides/decaying', d(10), 900, 20, 0.02, 14, now()]);
  const rev = growth.decayReview(siteId, { windowDays: 30 });
  assert.equal(rev.total, 1);
  assert.equal(rev.items[0].page_path, '/guides/decaying');
  assert.ok(rev.items[0].drop >= 0.5);
});

test('G5-3 外链支持手动制作与友情链接交换，AI 自动化外链工具预留但有门禁', () => {
  const siteId = seedSite('site_links');
  growth.addBacklink(siteId, { sourceUrl: 'https://partner.example.com/guide', targetPath: '/guides/cnc', anchor: 'CNC sourcing guide', kind: 'manual', status: 'live' });
  growth.addBacklink(siteId, { sourceUrl: 'https://dir.example.com/list', targetPath: '/', anchor: 'Industrial suppliers', kind: 'exchange', status: 'requested' });
  const sum = growth.backlinkSummary(siteId);
  assert.equal(sum.total, 2);
  assert.equal(sum.byStatus.live, 1);
  assert.equal(sum.byKind.exchange, 1);
  assert.equal(sum.aiAutoReady, false);
  assert.throws(() => growth.addBacklink(siteId, { sourceUrl: 'https://auto.example.com/p', kind: 'ai_auto' }), /尚未接入/);
  growth.updateBacklink(siteId, sum.items[0].id, { status: 'lost' });
  assert.equal(growth.backlinkSummary(siteId).byStatus.lost, 1);
});

test('G5-4 10 站 GSC 就绪度与诊断任务回流', () => {
  const siteId = seedSite('site_diag');
  const readiness = growth.gscReadiness();
  assert.equal(readiness.sites.length, all('SELECT id FROM sites').length);
  assert.equal(readiness.sites.find((s) => s.id === siteId).connected, false);
  const today = now().slice(0, 10);
  run('INSERT INTO gsc_metrics (id, site_id, page_path, date, impressions, clicks, ctr, position, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ['m3', siteId, '/guides/low-ctr', today, 2000, 5, 0.0025, 9, now()]);
  const applied = growth.applyDiagnostics(siteId, { windowDays: 30 });
  assert.ok(applied.created.length >= 1);
  assert.equal(applied.created[0].type, 'growth_rewrite_title');
  assert.ok(all('SELECT id FROM tasks WHERE type LIKE ?', ['growth_%']).length >= 1);
});
