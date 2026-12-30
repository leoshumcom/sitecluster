'use strict';

const { all, get, run, log, now } = require('./db');
const { decrypt } = require('./crypto');
const { CloudflareClient, CloudflareError } = require('./cloudflare');
const { generateSiteFiles } = require('./site-generator');
const { getActiveProfile } = require('./design');
const { syncPageCount } = require('./content-pipeline');
const { queue } = require('./queue');
const { diffManifest, saveManifest, clearManifest } = require('./incremental');

function uid(prefix) {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${ts}${rand}`;
}

function rootDomain(domain) {
  const clean = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length < 2) return clean;
  const twoLevelTlds = new Set(['co.uk', 'com.cn', 'net.cn', 'org.cn', 'com.au', 'co.jp', 'com.br', 'co.in', 'com.sg', 'com.hk', 'com.tw']);
  const last2 = parts.slice(-2).join('.');
  if (parts.length >= 3 && twoLevelTlds.has(last2)) return parts.slice(-3).join('.');
  return last2;
}

function slugifyDomain(domain) {
  return String(domain || '')
    .split('.')[0]
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'site';
}

function clientForAccount(account) {
  if (!account || account.mode !== 'live') return null;
  const token = decrypt(account.api_token_enc);
  if (!token) throw new CloudflareError('该账户未配置 API Token，无法执行真实部署');
  return new CloudflareClient(token, { accountId: account.id, perMinute: account.rate_limit_per_min || 60 });
}

function parseJson(str, fallback = {}) {
  try { return JSON.parse(str || '{}'); } catch { return fallback; }
}

async function verifyAccount(accountId) {
  const account = get('SELECT * FROM accounts WHERE id = ?', [accountId]);
  if (!account) throw new Error('账户不存在');
  const stamp = now();

  if (account.mode === 'demo') {
    run(`UPDATE accounts SET status='active', last_verified_at=?, last_error='', updated_at=? WHERE id=?`, [stamp, stamp, accountId]);
    log({ level: 'success', scope: 'account', targetId: accountId, action: 'verify', message: `演示账户「${account.name}」已就绪` });
    return { ok: true, mode: 'demo', accountId: account.account_id || account.id, zones: account.zone_count };
  }

  try {
    const client = clientForAccount(account);
    const tokenInfo = await client.verifyToken();
    const accounts = await client.listAccounts();
    const cfAccount = accounts.find((a) => a.id === account.account_id) || accounts[0];
    const zones = cfAccount ? await client.listZones(cfAccount.id) : [];
    run(`UPDATE accounts SET status='active', account_id=?, zone_count=?, last_verified_at=?, last_error='', updated_at=? WHERE id=?`,
      [cfAccount?.id || account.account_id || '', zones.length, stamp, stamp, accountId]);
    log({ level: 'success', scope: 'account', targetId: accountId, action: 'verify', message: `账户「${account.name}」校验通过，同步 ${zones.length} 个 Zone`, detail: { tokenStatus: tokenInfo.status } });
    return { ok: true, mode: 'live', accountId: cfAccount?.id || '', zones: zones.length, token: tokenInfo };
  } catch (err) {
    run(`UPDATE accounts SET status='error', last_verified_at=?, last_error=?, updated_at=? WHERE id=?`, [stamp, err.message, stamp, accountId]);
    log({ level: 'error', scope: 'account', targetId: accountId, action: 'verify', message: `账户「${account.name}」校验失败: ${err.message}` });
    throw err;
  }
}

function accountLoad(accountId) {
  const row = get('SELECT COUNT(*) AS sites, COALESCE(SUM(page_count),0) AS pages FROM sites WHERE account_id=?', [accountId]);
  return { sites: row.sites, pages: row.pages, score: row.pages + row.sites * 50 };
}

function pickAccount(preferredId) {
  if (preferredId) {
    const acc = get("SELECT * FROM accounts WHERE id=? AND status='active'", [preferredId]);
    if (!acc) throw new Error('指定的账户不存在或未激活');
    return acc;
  }
  // 按「页面数 + 站点加权」分配，避开处于 429 冷却期的账户
  const candidates = all("SELECT * FROM accounts WHERE status='active' AND (rate_limit_until IS NULL OR rate_limit_until <= ?) ORDER BY created_at ASC", [now()])
    .map((acc) => ({ acc, load: accountLoad(acc.id) }))
    .sort((a, b) => a.load.score - b.load.score);
  if (!candidates.length) throw new Error('没有可用的活跃 Cloudflare 账户，请先添加并校验账户');
  for (const { acc, load } of candidates) {
    if (load.sites < (acc.site_quota || 50) && load.pages < (acc.page_quota || 50000)) return acc;
  }
  return candidates[0].acc;
}

function enqueueDeploy(siteId, { trigger = 'manual', dedupe = true, full = false } = {}) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  return queue.enqueue({
    type: 'deploy_site',
    payload: { siteId, trigger, full },
    siteId,
    accountId: site.account_id,
    priority: trigger === 'manual' ? 10 : 0,
    dedupeKey: dedupe ? `deploy:${siteId}` : null
  });
}

async function ensureDns(client, account, site) {
  const root = rootDomain(site.domain);
  let zone = null;
  if (site.zone_id) {
    zone = await client.getZone(site.zone_id).catch(() => null);
  }
  if (!zone) {
    const found = await client.getZoneByName(root);
    zone = Array.isArray(found) ? found[0] : (found?.id ? found : null);
  }
  if (!zone) {
    zone = await client.createZone(root, account.account_id);
    log({ level: 'info', scope: 'dns', targetId: site.id, action: 'zone.create', message: `为 ${root} 创建 Zone (${zone.id})` });
  }
  // 同步 NS 与接入状态，未生效的 Zone 不盲目写自定义域名
  run('UPDATE sites SET zone_id=?, ns_records_json=?, updated_at=? WHERE id=?',
    [zone.id, JSON.stringify(zone.name_servers || parseJson(site.ns_records_json, [])), now(), site.id]);
  if (zone.status && zone.status !== 'active') {
    if (['zone_created', 'ns_pending'].includes(site.onboarding_status)) {
      run("UPDATE sites SET onboarding_status='ns_pending', dns_status='pending', updated_at=? WHERE id=?", [now(), site.id]);
    }
    throw new Error(`${site.domain} 的 Cloudflare Zone 状态为 ${zone.status}，请先在注册商完成 NS 修改并等待生效`);
  }
  if (['zone_created', 'ns_pending'].includes(site.onboarding_status)) {
    run("UPDATE sites SET onboarding_status='dns_active', dns_status='ok', updated_at=? WHERE id=?", [now(), site.id]);
  }

  try {
    await client.attachCustomDomain(account.account_id, site.project_name, site.domain);
    log({ level: 'info', scope: 'dns', targetId: site.id, action: 'pages.domain', message: `Pages 绑定自定义域名 ${site.domain}` });
  } catch (err) {
    // Fallback to manual CNAME when custom domain API is unavailable / already attached.
    await client.upsertDnsRecord(zone.id, {
      type: 'CNAME',
      name: site.domain,
      content: `${site.project_name}.pages.dev`,
      proxied: true,
      comment: `Managed by B2B Site Cluster (${site.id})`
    });
    log({ level: 'info', scope: 'dns', targetId: site.id, action: 'dns.upsert', message: `写入 CNAME ${site.domain} -> ${site.project_name}.pages.dev (${err.message})` });
  }
  await client.setSslMode(zone.id, site.ssl_mode || 'strict');
  await client.setAlwaysUseHttps(zone.id, 'on');
  return zone.id;
}

function siteContentInputs(siteId) {
  const pages = all("SELECT * FROM pages WHERE site_id=? AND status IN ('approved','published') ORDER BY created_at ASC", [siteId]);
  const profile = getActiveProfile(siteId);
  return { pages, profile };
}

async function deploySite(siteId, { trigger = 'manual', full = false } = {}) {
  const site = get('SELECT * FROM sites WHERE id = ?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const account = get('SELECT * FROM accounts WHERE id = ?', [site.account_id]);
  if (!account) throw new Error('站点所属账户不存在');
  const template = get('SELECT * FROM templates WHERE id = ?', [site.template_id]) || get('SELECT * FROM templates WHERE id = ?', ['manufacturing']);
  const started = Date.now();
  const deploymentId = uid('dep');
  const stamp = now();

  run(`INSERT INTO deployments (id, site_id, account_id, mode, status, trigger, created_at) VALUES (?,?,?,?,?,?,?)`,
    [deploymentId, siteId, account.id, account.mode, 'running', trigger, stamp]);
  run(`UPDATE sites SET status='deploying', updated_at=? WHERE id=?`, [stamp, siteId]);
  log({ level: 'info', scope: 'deploy', targetId: siteId, action: 'deploy.start', message: `开始部署 ${site.domain}（账户 ${account.name}，${account.mode === 'live' ? '真实模式' : '演示模式'}）`, detail: { deploymentId, trigger } });

  try {
    const { pages, profile } = siteContentInputs(siteId);
    const { cfg, files, headers, redirects, audit } = generateSiteFiles(parseJson(template?.config_json), parseJson(site.config_json), site, { pages, profile });
    if (!audit.pass) {
      throw new Error(`性能门禁未通过: ${audit.violations.join('; ')}`);
    }
    syncPageCount(siteId);
    const diff = diffManifest(siteId, files, headers, { full, redirects: redirects || '' });
    let zoneId = site.zone_id;
    let deploymentUrl = `https://${site.project_name}.pages.dev`;

    if (account.mode === 'demo') {
      // Simulate pipeline without touching Cloudflare.
      const demoDelay = 20;
      await new Promise((r) => setTimeout(r, demoDelay));
      zoneId = zoneId || `demo_zone_${slugifyDomain(rootDomain(site.domain))}`;
      log({ level: 'info', scope: 'deploy', targetId: siteId, action: 'deploy.assets',
        message: `生成 ${diff.total} 个静态资源，差量上传 ${diff.uploaded} 个、复用 ${diff.reused} 个（演示）`, detail: diff });
      saveManifest(siteId, { manifest: diff.manifest, headersHash: diff.headersHash, redirectsHash: diff.redirectsHash, filesCount: diff.total });
    } else {
      const client = clientForAccount(account);
      await client.ensurePagesProject(account.account_id, site.project_name);
      await client.uploadAssetBatch(account.account_id, site.project_name, diff.uploads, diff.manifest);
      const created = await client.createPagesDeployment(account.account_id, site.project_name, { manifest: diff.manifest, headers, redirects: redirects || '' });
      deploymentUrl = created.url || deploymentUrl;
      // Poll deployment until done (max 12 * 2s = 24s).
      let status = created;
      for (let i = 0; i < 12; i++) {
        const stage = created.latest_stage || status.latest_stage;
        if (stage?.name === 'deploy' && stage?.status === 'success') break;
        if (stage?.status === 'failure' || stage?.status === 'canceled') {
          throw new CloudflareError(`Pages 部署失败: ${stage.name}/${stage.status}`);
        }
        await new Promise((r) => setTimeout(r, 2000));
        status = await client.getDeployment(account.account_id, site.project_name, created.id);
      }
      zoneId = await ensureDns(client, account, site);
      if (zoneId) await client.purgeCache(zoneId).catch(() => {});
      saveManifest(siteId, { manifest: diff.manifest, headersHash: diff.headersHash, redirectsHash: diff.redirectsHash, filesCount: diff.total });
      log({ level: 'success', scope: 'deploy', targetId: siteId, action: 'deploy.pages',
        message: `Pages 部署完成: ${deploymentUrl}（差量上传 ${diff.uploaded}/${diff.total}，节省 ${diff.savedRatio}%）`, detail: diff });
    }

    const done = now();
    const duration = Date.now() - started;
    run(`UPDATE deployments SET status='success', files_count=?, duration_ms=?, message=?, diff_json=? WHERE id=?`,
      [diff.total, duration, deploymentUrl, JSON.stringify(diff), deploymentId]);
    run(`UPDATE sites SET status='active', dns_status='ok', health_status='healthy', onboarding_status='deployed', zone_id=?, last_deployed_at=?, last_health_at=?, updated_at=? WHERE id=?`,
      [zoneId, done, done, done, siteId]);
    log({ level: 'success', scope: 'deploy', targetId: siteId, action: 'deploy.done', message: `${site.domain} 部署成功（${duration}ms，${diff.total} 个文件，上传 ${diff.uploaded} 个，品牌 ${cfg.brand}）`, detail: { deploymentId, url: deploymentUrl, diff } });
    return { ok: true, deploymentId, siteId, domain: site.domain, url: deploymentUrl, durationMs: duration, files: diff.total, diff };
  } catch (err) {
    const duration = Date.now() - started;
    if (/asset|upload|manifest/i.test(err.message || '')) clearManifest(siteId);
    run(`UPDATE deployments SET status='failed', duration_ms=?, message=? WHERE id=?`, [duration, err.message, deploymentId]);
    run(`UPDATE sites SET status='error', updated_at=? WHERE id=?`, [now(), siteId]);
    log({ level: 'error', scope: 'deploy', targetId: siteId, action: 'deploy.fail', message: `${site.domain} 部署失败: ${err.message}`, detail: { deploymentId } });
    return { ok: false, deploymentId, siteId, domain: site.domain, error: err.message, durationMs: duration };
  }
}

async function deployBatch(siteIds, { trigger = 'batch', concurrency = 3 } = {}) {
  const results = [];
  const queue = [...siteIds];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length) {
      const id = queue.shift();
      results.push(await deploySite(id, { trigger }));
    }
  });
  await Promise.all(workers);
  return results;
}

function recordHealth(siteId, result) {
  const stamp = now();
  run(`UPDATE sites SET health_status=?, last_health_at=?, updated_at=? WHERE id=?`,
    [result.status, stamp, stamp, siteId]);
  run(`INSERT INTO health_checks (id, site_id, status, http_code, latency_ms, error, checked_at)
       VALUES (?,?,?,?,?,?,?)`,
    [uid('hc'), siteId, result.status, result.httpCode || 0, result.latencyMs || 0, result.error || '', stamp]);
}

async function checkSiteHealth(siteId) {
  const site = get('SELECT * FROM sites WHERE id = ?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const account = get('SELECT * FROM accounts WHERE id = ?', [site.account_id]);

  if (!account || account.mode === 'demo') {
    const healthy = site.status !== 'error';
    const result = { siteId, domain: site.domain, status: healthy ? 'healthy' : 'warning', httpCode: healthy ? 200 : 0, latencyMs: 12, mode: 'demo' };
    recordHealth(siteId, result);
    return result;
  }

  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(`https://${site.domain}/`, { method: 'GET', signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    const result = { siteId, domain: site.domain, status: res.ok ? 'healthy' : 'warning', httpCode: res.status, latencyMs: Date.now() - started, mode: 'live' };
    recordHealth(siteId, result);
    return result;
  } catch (err) {
    const result = { siteId, domain: site.domain, status: 'down', httpCode: 0, latencyMs: Date.now() - started, error: err.message, mode: 'live' };
    recordHealth(siteId, result);
    log({ level: 'warn', scope: 'health', targetId: siteId, action: 'health.check', message: `${site.domain} 健康检查失败: ${err.message}` });
    return result;
  }
}

async function purgeSiteCache(siteId) {
  const site = get('SELECT * FROM sites WHERE id = ?', [siteId]);
  if (!site) throw new Error('站点不存在');
  const account = get('SELECT * FROM accounts WHERE id = ?', [site.account_id]);
  if (account && account.mode === 'live' && site.zone_id) {
    await clientForAccount(account).purgeCache(site.zone_id);
  }
  log({ level: 'success', scope: 'cache', targetId: siteId, action: 'cache.purge', message: `已清理 ${site.domain} 的 CDN 缓存` });
  return { ok: true, domain: site.domain };
}

queue.register('deploy_site', async (payload) => {
  const result = await deploySite(payload.siteId, { trigger: payload.trigger || 'queue', full: Boolean(payload.full) });
  if (!result.ok) throw new Error(result.error);
  return result;
});

queue.register('health_check', async (payload) => checkSiteHealth(payload.siteId));
queue.register('purge_cache', async (payload) => purgeSiteCache(payload.siteId));
queue.register('verify_account', async (payload) => verifyAccount(payload.accountId));

module.exports = {
  uid, rootDomain, slugifyDomain, clientForAccount, parseJson, accountLoad,
  verifyAccount, pickAccount, enqueueDeploy, deploySite, deployBatch, checkSiteHealth, purgeSiteCache, ensureDns, siteContentInputs
};
