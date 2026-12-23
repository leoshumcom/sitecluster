'use strict';

const dns = require('node:dns/promises');
const { all, get, run, log, now } = require('./db');
const { rootDomain, clientForAccount, parseJson } = require('./deployer');

const STAGES = [
  { key: 'unregistered', label: '未注册', hint: '域名尚未采购，请先注册并归属到计划使用的 Cloudflare 账户' },
  { key: 'registered', label: '已注册待接入', hint: '域名已注册，下一步在 Cloudflare 创建 Zone 并获取 NS 地址' },
  { key: 'zone_created', label: 'Zone 已建待改 NS', hint: '到域名注册商后台把 NS 改为下方 Cloudflare 分配的地址' },
  { key: 'ns_pending', label: '待 NS 生效', hint: 'NS 修改已提交，等待全球 DNS  propagation（通常 15 分钟～24 小时）' },
  { key: 'dns_active', label: 'DNS 已生效', hint: 'Cloudflare 已接管该域名，可以执行 Pages 部署与自定义域名绑定' },
  { key: 'deployed', label: '已部署上线', hint: '站点已发布，NS/DNS/SSL 均已就绪' }
];
const STAGE_KEYS = STAGES.map((s) => s.key);

function parseNs(site) {
  try {
    const arr = JSON.parse(site.ns_records_json || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

function stageMeta(key) {
  return STAGES.find((s) => s.key === key) || STAGES[1];
}

function guide(siteId) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const account = get('SELECT * FROM accounts WHERE id=?', [site.account_id]);
  const stage = STAGE_KEYS.includes(site.onboarding_status) ? site.onboarding_status : 'registered';
  const nameServers = parseNs(site);
  const root = rootDomain(site.domain);
  const cnameTarget = `${site.project_name}.pages.dev`;
  const steps = [];

  if (stage === 'unregistered') steps.push('采购域名并在站点设置中登记');
  if (stage === 'registered') steps.push('点击「创建 Zone」，在目标 Cloudflare 账户下接入根域名');
  if (stage === 'zone_created' || stage === 'ns_pending') {
    steps.push('登录域名注册商后台，将 Nameserver 修改为以下 Cloudflare NS 地址');
    steps.push('提交后点击「校验 NS 生效」，或等待定时巡检自动确认');
  }
  if (stage === 'dns_active') steps.push('点击「部署站点」，系统将绑定 Pages 自定义域名、开启 SSL Strict 并清理缓存');
  if (stage === 'deployed') steps.push('域名已接管并上线；后续更新内容只需增量部署');

  return {
    siteId,
    domain: site.domain,
    rootDomain: root,
    accountName: account?.name || '',
    accountMode: account?.mode || 'demo',
    zoneId: site.zone_id || '',
    stage,
    label: stageMeta(stage).label,
    hint: stageMeta(stage).hint,
    nameServers,
    cnameTarget,
    canDeploy: stage === 'dns_active' || stage === 'deployed' || account?.mode === 'demo',
    steps,
    nextAction: {
      registered: 'create_zone',
      zone_created: 'check_ns',
      ns_pending: 'check_ns',
      dns_active: 'deploy',
      deployed: 'deploy',
      unregistered: 'register'
    }[stage]
  };
}

/**
 * 在目标 Cloudflare 账户创建（或复用）Zone，回写 NS 记录与接入进度。
 */
async function createZone(siteId) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const account = get('SELECT * FROM accounts WHERE id=?', [site.account_id]);
  if (!account) throw new Error('站点所属账户不存在');
  const root = rootDomain(site.domain);
  const stamp = now();
  let zoneId = site.zone_id;
  let nameServers = parseNs(site);

  if (account.mode === 'demo') {
    zoneId = zoneId || `demo_zone_${root.replace(/\./g, '_')}`;
    nameServers = nameServers.length ? nameServers : ['aria.ns.demo-cloudflare.net', 'buck.ns.demo-cloudflare.net'];
  } else {
    const client = clientForAccount(account);
    let zone = null;
    const found = await client.getZoneByName(root);
    if (Array.isArray(found) && found.length) zone = found[0];
    else if (found && found.id) zone = found;
    if (!zone) zone = await client.createZone(root, account.account_id);
    zoneId = zone.id;
    nameServers = zone.name_servers || [];
  }

  run(`UPDATE sites SET zone_id=?, ns_records_json=?, onboarding_status='zone_created',
       dns_status='pending', updated_at=? WHERE id=?`,
    [zoneId, JSON.stringify(nameServers), stamp, siteId]);
  log({ level: 'success', scope: 'dns', targetId: siteId, action: 'zone.create',
    message: `${site.domain} 已在账户「${account.name}」创建/关联 Zone (${zoneId})，待注册商修改 NS`,
    detail: { rootDomain: root, nameServers } });
  return guide(siteId);
}

async function resolveCurrentNs(domain) {
  try {
    const names = await dns.resolveNs(domain);
    return names.map((n) => n.replace(/\.$/, '').toLowerCase()).sort();
  } catch {
    return [];
  }
}

/**
 * 校验域名 NS 是否已接管。
 * 真实模式双路验证：Cloudflare Zone status === active 或 公网 NS 与期望 NS 一致。
 */
async function checkNs(siteId) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  if (['deployed', 'dns_active'].includes(site.onboarding_status)) {
    return { ok: true, stage: site.onboarding_status, alreadyActive: true, ...guide(siteId) };
  }
  const account = get('SELECT * FROM accounts WHERE id=?', [site.account_id]);
  const expected = parseNs(site).map((n) => n.replace(/\.$/, '').toLowerCase()).sort();
  let current = [];
  let zoneActive = false;

  if (!site.zone_id) return { ok: false, stage: site.onboarding_status, error: '尚未创建 Cloudflare Zone', ...guide(siteId) };

  if (account?.mode === 'demo') {
    current = site.onboarding_status === 'ns_pending' ? expected : [];
    zoneActive = site.onboarding_status === 'ns_pending';
  } else {
    const client = clientForAccount(account);
    const zone = await client.getZone(site.zone_id);
    if (zone?.name_servers?.length) {
      run('UPDATE sites SET ns_records_json=? WHERE id=?', [JSON.stringify(zone.name_servers), siteId]);
    }
    zoneActive = zone?.status === 'active';
    current = await resolveCurrentNs(rootDomain(site.domain));
  }

  const ok = zoneActive || (expected.length > 0 && expected.every((ns) => current.includes(ns)));
  const nextStage = ok ? 'dns_active' : 'ns_pending';
  const stamp = now();
  run(`UPDATE sites SET onboarding_status=?, dns_status=?, updated_at=? WHERE id=?`,
    [nextStage, ok ? 'ok' : 'pending', stamp, siteId]);
  if (ok) {
    log({ level: 'success', scope: 'dns', targetId: siteId, action: 'ns.verify',
      message: `${site.domain} NS 已生效，Cloudflare 接管完成，可以部署` });
  }
  return {
    ok,
    stage: nextStage,
    zoneActive,
    expectedNs: expected,
    currentNs: current,
    alreadyActive: false,
    ...guide(siteId)
  };
}

/**
 * 人工推进/回退接入阶段（例如已线下确认 NS 修改、或标记域名尚未采购）。
 */
function advance(siteId, targetStage) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  if (!STAGE_KEYS.includes(targetStage)) throw new Error(`无效的接入阶段: ${targetStage}`);
  const from = STAGE_KEYS.indexOf(site.onboarding_status);
  const to = STAGE_KEYS.indexOf(targetStage);
  if (Math.abs(to - from) > 1) throw new Error(`不能直接从「${stageMeta(site.onboarding_status).label}」跳到「${stageMeta(targetStage).label}」`);
  run(`UPDATE sites SET onboarding_status=?, dns_status=?, updated_at=? WHERE id=?`,
    [targetStage, ['dns_active', 'deployed'].includes(targetStage) ? 'ok' : 'pending', now(), siteId]);
  log({ level: 'info', scope: 'dns', targetId: siteId, action: 'onboarding.advance',
    message: `${site.domain} 接入进度：${stageMeta(site.onboarding_status).label} → ${stageMeta(targetStage).label}` });
  return guide(siteId);
}

function overview() {
  const sites = all('SELECT * FROM sites ORDER BY created_at DESC');
  const stages = STAGES.map((s) => ({ ...s, count: 0 }));
  const byKey = new Map(stages.map((s) => [s.key, s]));
  const blockers = [];
  for (const s of sites) {
    const stage = STAGE_KEYS.includes(s.onboarding_status) ? s.onboarding_status : 'registered';
    byKey.get(stage).count++;
    if (!['dns_active', 'deployed'].includes(stage)) blockers.push({ id: s.id, domain: s.domain, stage, label: byKey.get(stage).label });
  }
  return {
    stages,
    total: sites.length,
    readyCount: byKey.get('dns_active').count + byKey.get('deployed').count,
    blockerCount: blockers.length,
    blockers
  };
}

async function batchCheck(siteIds = null) {
  const ids = siteIds && siteIds.length
    ? siteIds
    : all("SELECT id FROM sites WHERE onboarding_status IN ('zone_created','ns_pending')").map((s) => s.id);
  const results = [];
  const concurrency = 3;
  const pending = [...ids];
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
    while (pending.length) {
      const id = pending.shift();
      try { results.push(await checkNs(id)); }
      catch (err) { results.push({ siteId: id, ok: false, error: err.message }); }
    }
  }));
  return { checked: results.length, activated: results.filter((r) => r.ok).length, results };
}

module.exports = { STAGES, STAGE_KEYS, parseNs, stageMeta, guide, createZone, checkNs, advance, overview, batchCheck };
