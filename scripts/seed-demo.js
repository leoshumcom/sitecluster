'use strict';

const { all, get, run, log, now } = require('../server/db');
const { encrypt } = require('../server/crypto');
const { uid, slugifyDomain, rootDomain } = require('../server/deployer');
const { generateProfile } = require('../server/design');
const pipeline = require('../server/content-pipeline');

const DEMO_ACCOUNTS = [
  { id: 'acc_demo_01', name: 'CF 主站账户 A', alias: '核心品牌站群', account_id: 'demo_a1b2c3d4e5f6', site_quota: 20, zone_count: 3 },
  { id: 'acc_demo_02', name: 'CF 出海账户 B', alias: '欧美市场隔离', account_id: 'demo_b2c3d4e5f6a1', site_quota: 20, zone_count: 4 },
  { id: 'acc_demo_03', name: 'CF 备用账户 C', alias: '风险分散 / 新站测试', account_id: 'demo_c3d4e5f6a1b2', site_quota: 10, zone_count: 2 }
];

const DEMO_SITES = [
  { name: 'NovaPrecision 官网', domain: 'novaprecision.com', tpl: 'manufacturing', acc: 'acc_demo_01', status: 'active' },
  { name: 'ApexCNC 独立站', domain: 'apexcnc-parts.com', tpl: 'manufacturing', acc: 'acc_demo_02', status: 'active' },
  { name: 'CloudBridge 企业服务', domain: 'cloudbridge-saas.com', tpl: 'saas', acc: 'acc_demo_01', status: 'active' },
  { name: 'OpsFlow 平台站', domain: 'opsflow.io', tpl: 'saas', acc: 'acc_demo_03', status: 'active' },
  { name: 'GlobalSource 批发站', domain: 'globalsource-trade.com', tpl: 'supply', acc: 'acc_demo_02', status: 'active' },
  { name: 'YiwuDirect 采购站', domain: 'yiwudirect-supply.com', tpl: 'supply', acc: 'acc_demo_02', status: 'active' },
  { name: 'TransPac 物流站', domain: 'transpac-freight.com', tpl: 'logistics', acc: 'acc_demo_03', status: 'active' },
  { name: 'EuroLink 货代站', domain: 'eurolink-cargo.eu', tpl: 'logistics', acc: 'acc_demo_03', status: 'pending' },
  { name: 'MetalWorks 新站', domain: 'metalworks-oem.com', tpl: 'manufacturing', acc: 'acc_demo_02', status: 'error' }
];

async function seedDemo({ force = false } = {}) {
  if (get('SELECT COUNT(*) AS n FROM accounts').n > 0 && !force) {
    return { skipped: true, message: '数据库已有数据，跳过演示初始化' };
  }
  if (force) {
    for (const table of ['fingerprints', 'gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs']) {
      run(`DELETE FROM ${table}`);
    }
  }
  const stamp = now();
  for (const acc of DEMO_ACCOUNTS) {
    run(`INSERT INTO accounts (id, name, alias, api_token_enc, account_id, mode, status, zone_count, site_quota, last_verified_at, created_at, updated_at)
         VALUES (?,?,?,?,?,'demo','active',?,?,?,?,?)`,
      [acc.id, acc.name, acc.alias, encrypt(''), acc.account_id, acc.zone_count, acc.site_quota, stamp, stamp, stamp]);
  }
  log({ level: 'success', scope: 'account', targetId: 'acc_demo_01', action: 'seed', message: '初始化 3 个演示 Cloudflare 账户（多账户隔离）' });

  for (const s of DEMO_SITES) {
    const project = slugifyDomain(s.domain);
    const zone = `demo_zone_${rootDomain(s.domain).replace(/\./g, '_')}`;
    const deployedAt = s.status === 'active' ? new Date(Date.now() - Math.floor(Math.random() * 6 + 1) * 3600e3).toISOString() : null;
    run(`INSERT INTO sites (id, name, domain, account_id, zone_id, project_name, template_id, status, dns_status, ssl_mode, health_status, onboarding_status, last_deployed_at, last_health_at, config_json, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [uid('site'), s.name, s.domain, s.acc, zone, project, s.tpl, s.status,
        s.status === 'active' ? 'ok' : 'pending',
        'strict',
        s.status === 'active' ? 'healthy' : 'unknown',
        s.status === 'active' ? 'deployed' : 'zone_created',
        deployedAt, deployedAt, '{}', stamp, stamp]);
    if (s.status === 'active') {
      run(`INSERT INTO deployments (id, site_id, account_id, mode, status, trigger, files_count, duration_ms, message, created_at)
           VALUES (?,?,?,'demo','success','manual',4,?,?,?)`,
        [uid('dep'), get('SELECT id FROM sites WHERE domain=?', [s.domain]).id, s.acc, 40 + Math.floor(Math.random() * 90), `https://${project}.pages.dev`, deployedAt]);
    }
  }
  log({ level: 'info', scope: 'site', action: 'seed', message: `初始化 ${DEMO_SITES.length} 个演示 B2B 独立站，分布在 3 个账户` });

  // 每站独立外观，同批站点优先不撞骨架
  const usedSkeletons = [];
  let firstSite = null;
  for (const s of DEMO_SITES) {
    const row = get('SELECT * FROM sites WHERE domain=?', [s.domain]);
    if (!firstSite) firstSite = row;
    const profile = generateProfile(row, { excludeSkeletons: usedSkeletons.slice(-4) });
    usedSkeletons.push(profile.skeleton);
  }
  // 首个演示站预置一套内容工厂样例：扩词 → 大纲 → 初稿 → 审核发布
  if (firstSite) {
    pipeline.expandKeywords(firstSite.id, { seed: 'CNC machining parts', language: 'en', targetCount: 30, useAi: false });
    pipeline.buildSitemap(firstSite.id, { maxPages: 30, useAi: false });
    await pipeline.draftBatch(firstSite.id, { limit: 8, useAi: false });
    pipeline.reviewPages(firstSite.id, { action: 'publish' });
  }
  log({ level: 'success', scope: 'content', action: 'seed', message: '初始化每站独立 design profile，并预置 1 个站点的关键词簇/多页内容样例' });
  return { skipped: false, accounts: DEMO_ACCOUNTS.length, sites: DEMO_SITES.length };
}

if (require.main === module) {
  seedDemo({ force: process.argv.includes('--force') }).then((result) => console.log(result));
}

module.exports = { seedDemo };
