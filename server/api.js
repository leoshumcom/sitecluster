'use strict';

const { all, get, run, log, now, getSetting, setSetting } = require('./db');
const { encrypt, decrypt, maskToken } = require('./crypto');
const { CloudflareClient } = require('./cloudflare');
const { generateSiteFiles } = require('./site-generator');
const ai = require('./ai');
const i18n = require('./i18n');
const pipeline = require('./content-pipeline');
const { generateProfile, getActiveProfile, listProfiles } = require('./design');
const gsc = require('./gsc');
const growth = require('./growth');
const assets = require('./assets');
const assetLoader = require('./asset-loader');
const onboarding = require('./onboarding');
const scheduler = require('./scheduler');
const {
  uid, rootDomain, slugifyDomain, parseJson, clientForAccount, accountLoad,
  verifyAccount, pickAccount, enqueueDeploy, deploySite, deployBatch, checkSiteHealth, purgeSiteCache,
  siteContentInputs
} = require('./deployer');
const { queue } = require('./queue');
const leads = require('./leads');
const mailer = require('./mailer');
const products = require('./products');
const crawler = require('./crawler');
const images = require('./image-recipes');
const evidence = require('./evidence');
const redirects = require('./redirects');
const factChecker = require('./fact-check');
const keywordPlanner = require('./keyword-planner');
const siteDocuments = require('./site-documents');
require('./content-tasks');
require('./product-tasks');
require('./growth-tasks');

function enqueueContent(type, siteId, payload = {}, priority = 0, dedupeKey = null) {
  const site = get('SELECT * FROM sites WHERE id=?', [siteId]);
  if (!site) throw new Error('站点不存在');
  return queue.enqueue({ type, payload: { siteId, ...payload }, siteId, accountId: site.account_id, priority, dedupeKey });
}

function serializeAccount(row) {
  const token = decrypt(row.api_token_enc);
  return {
    id: row.id,
    name: row.name,
    alias: row.alias,
    account_id: row.account_id,
    mode: row.mode,
    status: row.status,
    zone_count: row.zone_count,
    site_quota: row.site_quota,
    page_quota: row.page_quota,
    rate_limit_until: row.rate_limit_until,
    rate_limit_per_min: row.rate_limit_per_min,
    api_calls_today: row.api_calls_today,
    fail_streak: row.fail_streak,
    circuit_until: row.circuit_until,
    site_count: get('SELECT COUNT(*) AS n FROM sites WHERE account_id=?', [row.id]).n,
    page_count: get('SELECT COALESCE(SUM(page_count),0) AS n FROM sites WHERE account_id=?', [row.id]).n,
    load_score: accountLoad(row.id).score,
    token_masked: maskToken(token),
    has_token: Boolean(token),
    last_verified_at: row.last_verified_at,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function serializeSite(row) {
  return {
    ...row,
    config: parseJson(row.config_json),
    account_name: get('SELECT name FROM accounts WHERE id=?', [row.account_id])?.name || '',
    account_mode: get('SELECT mode FROM accounts WHERE id=?', [row.account_id])?.mode || '',
    template_name: get('SELECT name FROM templates WHERE id=?', [row.template_id])?.name || row.template_id,
    design_skeleton: get('SELECT skeleton FROM design_profiles WHERE site_id=? AND is_active=1', [row.id])?.skeleton || '',
    leadEmailEffective: row.lead_email ? row.lead_email : (parseJson(row.config_json).leadEmail || `sales@${row.domain}`)
  };
}

function countBy(sql, params = []) {
  return get(sql, params).n;
}

async function overview() {
  const accounts = all('SELECT * FROM accounts');
  const sites = all('SELECT * FROM sites');
  const deployments = all('SELECT * FROM deployments ORDER BY created_at DESC LIMIT 8');
  const logs = all('SELECT * FROM logs ORDER BY id DESC LIMIT 12');

  return {
    kpi: {
      accounts: accounts.length,
      activeAccounts: accounts.filter((a) => a.status === 'active').length,
      liveAccounts: accounts.filter((a) => a.mode === 'live').length,
      sites: sites.length,
      activeSites: sites.filter((s) => s.status === 'active').length,
      errorSites: sites.filter((s) => s.status === 'error').length,
      healthySites: sites.filter((s) => s.health_status === 'healthy').length,
      deploymentsTotal: countBy('SELECT COUNT(*) AS n FROM deployments'),
      deploymentsSuccess: countBy("SELECT COUNT(*) AS n FROM deployments WHERE status='success'"),
      deploymentsFailed: countBy("SELECT COUNT(*) AS n FROM deployments WHERE status='failed'"),
      leadsTotal: countBy('SELECT COUNT(*) AS n FROM leads'),
      leadsNew: countBy("SELECT COUNT(*) AS n FROM leads WHERE status='new'"),
      evidenceItems: countBy("SELECT COUNT(*) AS n FROM evidence_items WHERE status='published'"),
      entityReadySites: countBy("SELECT COUNT(*) AS n FROM site_entities WHERE legal_name<>'' OR registration_no<>'' OR cert_numbers_json<>'[]'")
    },
    siteStatus: ['active', 'deploying', 'pending', 'error', 'paused'].map((status) => ({
      status, count: sites.filter((s) => s.status === status).length
    })),
    accountLoad: all(`
      SELECT a.id, a.name, a.mode, a.status, a.site_quota, a.page_quota, a.zone_count,
             COUNT(s.id) AS site_count,
             COALESCE(SUM(s.page_count),0) AS page_count,
             SUM(CASE WHEN s.status='active' THEN 1 ELSE 0 END) AS active_count
      FROM accounts a LEFT JOIN sites s ON s.account_id = a.id
      GROUP BY a.id ORDER BY (COALESCE(SUM(s.page_count),0) + COUNT(s.id)*50) DESC, a.created_at ASC
    `),
    queueStats: queue.stats(),
    onboarding: onboarding.overview(),
    scheduler: scheduler.status().config,
    healthIssues: countBy("SELECT COUNT(*) AS n FROM sites WHERE health_status IN ('warning','down')"),
    recentDeployments: deployments.map((d) => ({
      ...d,
      domain: get('SELECT domain FROM sites WHERE id=?', [d.site_id])?.domain || ''
    })),
    recentLogs: logs.map((l) => ({ ...l, detail: parseJson(l.detail_json) })),
    demoMode: accounts.length === 0 || accounts.every((a) => a.mode === 'demo'),
    serverTime: now()
  };
}

async function handleApi(req, res, url, preloadedBody) {
  const method = req.method;
  const path = url.pathname;
  const parts = path.split('/').filter(Boolean); // ['api', ...]
  const seg = parts.slice(1);
  const body = preloadedBody !== undefined ? preloadedBody : await readJson(req);

  // --- Overview ---
  if (method === 'GET' && path === '/api/overview') return json(res, await overview());

  // --- Languages (一站一语种) ---
  if (method === 'GET' && path === '/api/i18n/languages') {
    const aiConfigured = ai.hasConfiguredProvider();
    return json(res, {
      items: i18n.LANGUAGES.map((l) => ({ ...l, requiresAi: l.code !== 'en', selectable: l.code === 'en' || aiConfigured })),
      aiConfigured
    });
  }

  // --- Accounts ---
  if (path === '/api/accounts' && method === 'GET') {
    return json(res, { items: all('SELECT * FROM accounts ORDER BY created_at ASC').map(serializeAccount) });
  }
  if (path === '/api/accounts' && method === 'POST') {
    const name = String(body.name || '').trim();
    const mode = body.mode === 'live' ? 'live' : 'demo';
    if (!name) return fail(res, 400, '账户名称不能为空');
    if (mode === 'live' && !String(body.token || '').trim()) return fail(res, 400, '真实模式必须填写 Cloudflare API Token');
    const id = uid('acc');
    const stamp = now();
    run(`INSERT INTO accounts (id, name, alias, api_token_enc, account_id, mode, status, site_quota, page_quota, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id, name, String(body.alias || ''), encrypt(String(body.token || '').trim()), String(body.accountId || ''), mode, 'unverified', Number(body.siteQuota) || 50, Number(body.pageQuota) || 50000, stamp, stamp]);
    log({ level: 'info', scope: 'account', targetId: id, action: 'account.create', message: `新增 ${mode === 'live' ? '真实' : '演示'} Cloudflare 账户「${name}」` });
    let verification = null;
    if (body.verify !== false) {
      try { verification = await verifyAccount(id); } catch (err) { verification = { ok: false, error: err.message }; }
    }
    return json(res, { item: serializeAccount(get('SELECT * FROM accounts WHERE id=?', [id])), verification }, 201);
  }
  if (seg[0] === 'accounts' && seg[2] === 'verify' && method === 'POST') {
    try { return json(res, await verifyAccount(seg[1])); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'accounts' && seg[2] === 'sync' && method === 'POST') {
    const account = get('SELECT * FROM accounts WHERE id=?', [seg[1]]);
    if (!account) return fail(res, 404, '账户不存在');
    if (account.mode !== 'live') return fail(res, 400, '演示账户无需同步 Zone');
    try {
      const client = clientForAccount(account);
      const zones = await client.listZones(account.account_id);
      run('UPDATE accounts SET zone_count=?, updated_at=? WHERE id=?', [zones.length, now(), account.id]);
      log({ level: 'info', scope: 'account', targetId: account.id, action: 'zone.sync', message: `同步 ${zones.length} 个 Zone` });
      return json(res, { zones: zones.map((z) => ({ id: z.id, name: z.name, status: z.status })) });
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'accounts' && seg.length === 2 && method === 'PATCH') {
    const account = get('SELECT * FROM accounts WHERE id=?', [seg[1]]);
    if (!account) return fail(res, 404, '账户不存在');
    const fields = [];
    const params = [];
    for (const key of ['name', 'alias', 'account_id', 'site_quota', 'page_quota', 'rate_limit_per_min']) {
      if (body[key] !== undefined) { fields.push(`${key}=?`); params.push(body[key]); }
    }
    if (body.mode !== undefined) {
      if (account.mode === 'live' && body.mode === 'demo') {
        fields.push('status=?'); params.push('unverified');
      }
      fields.push('mode=?'); params.push(body.mode === 'live' ? 'live' : 'demo');
    }
    if (body.token) { fields.push('api_token_enc=?'); params.push(encrypt(String(body.token).trim())); }
    fields.push('updated_at=?'); params.push(now());
    run(`UPDATE accounts SET ${fields.join(',')} WHERE id=?`, [...params, account.id]);
    log({ level: 'info', scope: 'account', targetId: account.id, action: 'account.update', message: `更新账户「${body.name || account.name}」` });
    return json(res, { item: serializeAccount(get('SELECT * FROM accounts WHERE id=?', [account.id])) });
  }
  if (seg[0] === 'accounts' && seg.length === 2 && method === 'DELETE') {
    const used = countBy('SELECT COUNT(*) AS n FROM sites WHERE account_id=?', [seg[1]]);
    if (used > 0) return fail(res, 409, `该账户下仍有 ${used} 个站点，请先迁移或删除站点`);
    run('DELETE FROM accounts WHERE id=?', [seg[1]]);
    log({ level: 'warn', scope: 'account', targetId: seg[1], action: 'account.delete', message: '删除账户' });
    return json(res, { ok: true });
  }

  // --- Sites ---
  if (path === '/api/sites' && method === 'GET') {
    const where = [];
    const params = [];
    if (url.searchParams.get('accountId')) { where.push('account_id=?'); params.push(url.searchParams.get('accountId')); }
    if (url.searchParams.get('status')) { where.push('status=?'); params.push(url.searchParams.get('status')); }
    const q = (url.searchParams.get('q') || '').trim();
    if (q) { where.push('(domain LIKE ? OR name LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    const sql = `SELECT * FROM sites ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC`;
    return json(res, { items: all(sql, params).map(serializeSite) });
  }
  if (path === '/api/sites' && method === 'POST') {
    const domain = String(body.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return fail(res, 400, '域名格式不正确，例如 acme-parts.com');
    if (get('SELECT id FROM sites WHERE domain=?', [domain])) return fail(res, 409, `域名 ${domain} 已存在`);
    let account;
    try { account = pickAccount(body.accountId); } catch (err) { return fail(res, 400, err.message); }
    const templateId = body.templateId || 'manufacturing';
    if (!get('SELECT id FROM templates WHERE id=?', [templateId])) return fail(res, 400, '模板不存在');
    const lang = i18n.normalizeLang(body.lang);
    if (!lang) return fail(res, 400, '建站必须指定语种：' + i18n.LANGUAGES.map((l) => l.code).join('/'));
    if (lang !== 'en' && !ai.hasConfiguredProvider()) return fail(res, 400, `建站语种为${i18n.langInfo(lang).name}，请先在「AI 模型」配置供应商 Key（本地引擎仅支持英语，禁止产出跨语种占位）`);
    const config = { ...(body.config || {}) };
    delete config.lang;
    const projectName = String(body.projectName || slugifyDomain(domain) + '-' + Math.random().toString(36).slice(2, 6)).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const id = uid('site');
    const stamp = now();
    run(`INSERT INTO sites (id, name, domain, account_id, project_name, template_id, lang, status, dns_status, ssl_mode, config_json, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, String(body.name || domain), domain, account.id, projectName, templateId, lang, 'pending', 'pending', body.sslMode || 'strict', JSON.stringify(config), stamp, stamp]);
    log({ level: 'info', scope: 'site', targetId: id, action: 'site.create', message: `新增站点 ${domain}（账户 ${account.name}，模板 ${templateId}，语种 ${i18n.langInfo(lang).name}）` });
    return json(res, { item: serializeSite(get('SELECT * FROM sites WHERE id=?', [id])) }, 201);
  }
  if (path === '/api/sites/batch-deploy' && method === 'POST') {
    const ids = Array.isArray(body.siteIds) ? body.siteIds.filter(Boolean) : [];
    if (!ids.length) return fail(res, 400, '请选择要部署的站点');
    const results = ids.map((id) => {
      try { return { siteId: id, ...enqueueDeploy(id, { trigger: 'batch', full: Boolean(body.full) }) }; }
      catch (err) { return { siteId: id, error: err.message }; }
    });
    const queued = results.filter((r) => r.task).length;
    return json(res, {
      queued,
      deduped: results.filter((r) => r.deduped).length,
      errors: results.filter((r) => r.error),
      taskIds: results.filter((r) => r.task).map((r) => r.task.id)
    }, 202);
  }
  if (path === '/api/sites/batch-health' && method === 'POST') {
    const ids = Array.isArray(body.siteIds) ? body.siteIds.filter(Boolean) : all('SELECT id FROM sites').map((s) => s.id);
    const results = await Promise.all(ids.map((id) => checkSiteHealth(id).catch((e) => ({ siteId: id, status: 'error', error: e.message }))));
    return json(res, { results });
  }
  if (seg[0] === 'sites' && seg.length === 2 && method === 'GET') {
    const row = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!row) return fail(res, 404, '站点不存在');
    return json(res, { item: serializeSite(row) });
  }
  if (seg[0] === 'sites' && seg.length === 2 && method === 'PATCH') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    if (body.lang !== undefined && body.lang !== site.lang) {
      return fail(res, 400, `站点语种建站时已锁定为 ${i18n.langInfo(site.lang).name}，不可直接修改；如需换语种请新建站点并重建内容`);
    }
    const fields = [];
    const params = [];
    for (const key of ['name', 'account_id', 'template_id', 'status', 'ssl_mode', 'onboarding_status', 'page_count', 'lead_email']) {
      if (body[key] !== undefined) {
        if (key === 'lead_email' && String(body[key] || '').trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body[key]).trim())) {
          return fail(res, 400, '站点询盘邮箱格式不正确');
        }
        fields.push(`${key}=?`); params.push(key === 'lead_email' ? String(body[key] || '').trim() : body[key]);
      }
    }
    if (body.leadEmail !== undefined) {
      const mail = String(body.leadEmail || '').trim();
      if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return fail(res, 400, '站点询盘邮箱格式不正确');
      fields.push('lead_email=?'); params.push(mail);
    }
    if (body.config !== undefined) {
      const cfg = { ...(body.config || {}) };
      delete cfg.lang; // 语种由 sites.lang 一级字段锁定，禁止经 config 绕过
      fields.push('config_json=?'); params.push(JSON.stringify(cfg));
    }
    fields.push('updated_at=?'); params.push(now());
    run(`UPDATE sites SET ${fields.join(',')} WHERE id=?`, [...params, site.id]);
    log({ level: 'info', scope: 'site', targetId: site.id, action: 'site.update', message: `更新站点 ${site.domain}` });
    return json(res, { item: serializeSite(get('SELECT * FROM sites WHERE id=?', [site.id])) });
  }
  if (seg[0] === 'sites' && seg.length === 2 && method === 'DELETE') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    run('DELETE FROM sites WHERE id=?', [site.id]);
    log({ level: 'warn', scope: 'site', targetId: site.id, action: 'site.delete', message: `删除站点 ${site.domain}（Pages 项目与 DNS 记录未自动删除）` });
    return json(res, { ok: true });
  }
  if (seg[0] === 'sites' && seg[2] === 'deploy' && method === 'POST') {
    try {
      const targetSite = get('SELECT account_id FROM sites WHERE id=?', [seg[1]]);
      const targetAcc = targetSite ? get('SELECT mode FROM accounts WHERE id=?', [targetSite.account_id]) : null;
      const leadEp = String(getSetting('lead_endpoint', '') || '').trim();
      if (targetAcc?.mode === 'live' && (!leadEp || leadEp.startsWith('mailto:'))) {
        return fail(res, 400, '真实账户部署前必须在系统设置中配置 lead_endpoint（控制台 /api/leads/capture 的完整 URL），禁止表单回退 mailto 导致询盘流失');
      }
      const r = enqueueDeploy(seg[1], { trigger: 'manual', full: Boolean(body.full) });
      return json(res, { ok: true, queued: true, taskId: r.task.id, deduped: r.deduped, full: Boolean(body.full) }, 202);
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'health' && method === 'POST') {
    return json(res, await checkSiteHealth(seg[1]));
  }
  if (seg[0] === 'sites' && seg[2] === 'purge' && method === 'POST') {
    return json(res, await purgeSiteCache(seg[1]));
  }
  if (seg[0] === 'sites' && seg[2] === 'preview' && method === 'GET') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    const tpl = get('SELECT * FROM templates WHERE id=?', [site.template_id]) || get('SELECT * FROM templates WHERE id=?', ['manufacturing']);
    const { pages, profile } = siteContentInputs(site.id);
    const { files } = generateSiteFiles(parseJson(tpl?.config_json), parseJson(site.config_json), site, { pages, profile });
    const wanted = url.searchParams.get('page') || 'index.html';
    const target = files.find((f) => f.path === wanted || f.path === `${wanted.replace(/^\//, '')}/index.html` || f.path === (wanted === '/' ? 'index.html' : wanted));
    if (!target) return fail(res, 404, '页面不存在或尚未发布');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(target.content);
    return;
  }
  if (seg[0] === 'sites' && seg[2] === 'assets' && method === 'GET') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    const tpl = get('SELECT * FROM templates WHERE id=?', [site.template_id]) || get('SELECT * FROM templates WHERE id=?', ['manufacturing']);
    const { pages, profile } = siteContentInputs(site.id);
    const { files } = generateSiteFiles(parseJson(tpl?.config_json), parseJson(site.config_json), site, { pages, profile });
    const file = files.find((f) => f.path === seg[3]);
    if (!file) return fail(res, 404, '资源不存在');
    res.writeHead(200, { 'Content-Type': file.contentType });
    res.end(file.content);
    return;
  }

  // --- Batch 2: AI 模型路由 / 内容工厂 / 设计指纹 / GSC 闭环 ---
  if (path === '/api/ai/providers' && method === 'GET') {
    return json(res, {
      items: ai.listProviders(),
      routes: ai.getRoutes(),
      configured: ai.hasConfiguredProvider('text'),
      imageConfigured: ai.hasConfiguredProvider('image')
    });
  }
  if (path === '/api/ai/providers' && method === 'POST') {
    return json(res, { item: ai.saveProvider(body) });
  }
  if (seg[0] === 'ai' && seg[1] === 'providers' && seg.length === 3 && method === 'PATCH') {
    return json(res, { item: ai.saveProvider({ ...body, id: seg[2] }) });
  }
  if (seg[0] === 'ai' && seg[1] === 'providers' && seg.length === 3 && method === 'DELETE') {
    return json(res, { ok: ai.deleteProvider(seg[2]) });
  }
  if (seg[0] === 'ai' && seg[1] === 'providers' && seg[3] === 'test' && method === 'POST') {
    return json(res, await ai.testProvider(seg[2]));
  }
  if (path === '/api/ai/routes' && method === 'GET') return json(res, { routes: ai.getRoutes() });
  if (path === '/api/ai/routes' && method === 'PATCH') return json(res, { routes: ai.setRoutes(body.routes || body) });

  if (seg[0] === 'sites' && seg[2] === 'design' && method === 'GET') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    return json(res, { active: getActiveProfile(site.id), history: listProfiles(site.id) });
  }
  if (seg[0] === 'sites' && seg[2] === 'design' && seg[3] === 'regenerate' && method === 'POST') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    const others = all('SELECT fingerprint_json FROM design_profiles WHERE is_active=1 AND site_id<>?', [site.id])
      .map((r) => { try { return JSON.parse(r.fingerprint_json).skeleton; } catch { return ''; } }).filter(Boolean);
    const profile = generateProfile(site, { excludeSkeletons: others });
    log({ level: 'success', scope: 'content', targetId: site.id, action: 'design.regenerate', message: `${site.domain} 重建独立外观：${profile.name}` });
    return json(res, { item: profile });
  }
  if (seg[0] === 'sites' && seg[2] === 'keywords' && seg[3] === 'stats' && method === 'GET') {
    return json(res, pipeline.keywordStats(seg[1]));
  }
  if (seg[0] === 'sites' && seg[2] === 'keywords' && seg[3] === 'import' && method === 'POST') {
    try {
      const rows = body.rows !== undefined ? body.rows : (body.csv || body.json || body.text || '');
      const r = pipeline.importKeywords(seg[1], rows, { metricsSource: body.metricsSource || 'verified' });
      if (body.source) log({ level: 'info', scope: 'content', targetId: seg[1], action: 'keywords.import.source', message: `词库来源：${body.source}` });
      return json(res, r);
    } catch (err) { return fail(res, 400, err.message); }
  }
  // Google Keyword Planner（Google Ads API）真实词库接入
  if (path === '/api/keyword-planner/status' && method === 'GET') {
    return json(res, keywordPlanner.credentialsStatus());
  }
  if (path === '/api/keyword-planner/credentials' && method === 'POST') {
    try { return json(res, keywordPlanner.saveCredentials(body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/keyword-planner/credentials' && method === 'DELETE') {
    return json(res, keywordPlanner.clearCredentials());
  }
  if (path === '/api/keyword-planner/ideas' && method === 'POST') {
    try {
      const r = await keywordPlanner.generateKeywordIdeas(body);
      let imported = null;
      if (body.siteId && body.import !== false && r.rows.length) {
        imported = pipeline.importKeywords(body.siteId, r.rows, { metricsSource: 'verified' });
        log({ level: 'success', scope: 'content', targetId: body.siteId, action: 'keywords.gkp.import',
          message: `Google Keyword Planner 导入 ${imported.inserted + imported.updated} 条实测词` });
      }
      return json(res, { ...r, imported });
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'keywords' && method === 'GET') {
    return json(res, {
      items: all(`SELECT * FROM keyword_clusters WHERE site_id=?
        ORDER BY CASE metrics_source WHEN 'verified' THEN 3 WHEN 'gsc' THEN 2 WHEN 'ai_estimate' THEN 1 ELSE 0 END DESC,
                 volume DESC, created_at ASC`, [seg[1]]),
      stats: pipeline.keywordStats(seg[1])
    });
  }
  if (seg[0] === 'sites' && seg[2] === 'keywords' && seg[3] === 'expand' && method === 'POST') {
    const t = enqueueContent('expand_keywords', seg[1], { options: body }, 5, `kw:${seg[1]}`);
    return json(res, { ok: true, taskId: t.task.id, deduped: t.deduped }, 202);
  }
  if (seg[0] === 'sites' && seg[2] === 'pages' && method === 'GET') {
    const where = ['site_id=?'];
    const params = [seg[1]];
    if (body.status || url.searchParams.get('status')) { where.push('status=?'); params.push(body.status || url.searchParams.get('status')); }
    const rows = all(`SELECT * FROM pages WHERE ${where.join(' AND ')} ORDER BY created_at ASC LIMIT 1000`, params);
    return json(res, { items: rows, stats: pipeline.contentStats(seg[1]) });
  }
  if (seg[0] === 'sites' && seg[2] === 'pages' && seg[3] === 'build' && method === 'POST') {
    const t = enqueueContent('build_sitemap', seg[1], { options: { maxPages: body.maxPages || 1200, useAi: Boolean(body.useAi) } }, 4, `map:${seg[1]}`);
    return json(res, { ok: true, taskId: t.task.id, deduped: t.deduped }, 202);
  }
  if (seg[0] === 'sites' && seg[2] === 'pages' && seg[3] === 'draft' && method === 'POST') {
    const t = body.pageId
      ? enqueueContent('draft_page', seg[1], { pageId: body.pageId, options: { useAi: body.useAi !== false } }, 4)
      : enqueueContent('draft_batch', seg[1], { options: { limit: body.limit || 20, useAi: body.useAi !== false } }, 3, `draft:${seg[1]}`);
    return json(res, { ok: true, taskId: t.task.id, deduped: t.deduped }, 202);
  }
  if (seg[0] === 'sites' && seg[2] === 'pages' && seg[3] === 'review' && method === 'POST') {
    return json(res, pipeline.reviewPages(seg[1], { action: body.action, pageIds: body.pageIds || [], publish: Boolean(body.publish) }));
  }
  if (seg[0] === 'sites' && seg[2] === 'publish' && method === 'POST') {
    const t = enqueueContent('publish_site', seg[1], { pageIds: body.pageIds || [], deploy: body.deploy !== false }, 9, `publish:${seg[1]}`);
    return json(res, { ok: true, taskId: t.task.id, deduped: t.deduped }, 202);
  }
  if (seg[0] === 'sites' && seg[2] === 'content-stats' && method === 'GET') {
    return json(res, pipeline.contentStats(seg[1]));
  }
  if (seg[0] === 'sites' && seg[2] === 'quality' && method === 'GET') {
    const site = get('SELECT * FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    const tpl = get('SELECT * FROM templates WHERE id=?', [site.template_id]);
    const { pages, profile } = siteContentInputs(site.id);
    const out = generateSiteFiles(parseJson(tpl?.config_json), parseJson(site.config_json), site, { pages, profile });
    return json(res, { audit: out.audit, profile, pages: pages.length });
  }
  if (seg[0] === 'sites' && seg[2] === 'gsc' && method === 'GET') {
    return json(res, gsc.diagnose(seg[1], { windowDays: url.searchParams.get('windowDays') || 30 }));
  }
  if (seg[0] === 'sites' && seg[2] === 'gsc' && seg[3] === 'import' && method === 'POST') {
    return json(res, gsc.importMetrics(seg[1], body.rows || (Array.isArray(body) ? body : [])));
  }
  if (path === '/api/gsc/overview' && method === 'GET') {
    const days = url.searchParams.get('windowDays') || 30;
    const ov = gsc.overview({ windowDays: days });
    const items = ov.sites.map((s) => ({ domain: s.domain, ...gsc.diagnose(s.siteId, { windowDays: days }).summary }));
    return json(res, { ...ov, items });
  }
  if (path === '/api/gsc/status' && method === 'GET') return json(res, gsc.credentialsStatus());
  if (path === '/api/gsc/credentials' && method === 'POST') {
    try { return json(res, gsc.saveCredentials(body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/gsc/credentials' && method === 'DELETE') return json(res, gsc.clearCredentials());
  if (path === '/api/gsc/test' && method === 'POST') {
    try {
      const days = Number(body.days) || 3;
      const first = all('SELECT id FROM sites LIMIT 1')[0];
      if (!first) return fail(res, 400, '请先创建站点');
      return json(res, await gsc.syncSite(first.id, { days }));
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/gsc/sync' && method === 'POST') {
    try {
      const days = Number(body.days) || 7;
      return json(res, body.siteId ? await gsc.syncSite(body.siteId, { days }) : await gsc.syncAll({ days, siteIds: body.siteIds }));
    } catch (err) { return fail(res, 400, err.message); }
  }

  // --- 增长闭环：GSC 10 站接入 / 索引覆盖率 / 抓取统计 / 排名追踪 / 外链 / 衰减复盘 ---
  if (path === '/api/growth/overview' && method === 'GET') {
    try { return json(res, growth.growthOverview(url.searchParams.get('siteId'), { windowDays: Number(url.searchParams.get('windowDays')) || 30 })); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/growth/readiness' && method === 'GET') {
    return json(res, growth.gscReadiness());
  }
  if (path === '/api/growth/gsc/sync' && method === 'POST') {
    try { return json(res, await growth.syncGscGrowth(body.siteId, { days: Number(body.days) || 7 })); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/growth/index-coverage' && method === 'GET') {
    try { return json(res, growth.indexCoverage(url.searchParams.get('siteId'))); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/growth/rank' && method === 'GET') {
    return json(res, growth.rankReport(url.searchParams.get('siteId')));
  }
  if (path === '/api/growth/rank/track' && method === 'POST') {
    try { return json(res, growth.setTrackedKeyword(body.siteId, body.keyword, body.targetPosition)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/growth/decay' && method === 'GET') {
    return json(res, growth.decayReview(url.searchParams.get('siteId'), { windowDays: Number(url.searchParams.get('windowDays')) || 30 }));
  }
  if (path === '/api/growth/backlinks' && method === 'GET') {
    return json(res, growth.backlinkSummary(url.searchParams.get('siteId')));
  }
  if (path === '/api/growth/backlinks' && method === 'POST') {
    try { return json(res, growth.addBacklink(body.siteId, body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'growth' && seg[1] === 'backlinks' && seg[2] && method === 'PATCH') {
    try { return json(res, growth.updateBacklink(body.siteId || '', seg[2], body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/growth/diagnostics/apply' && method === 'POST') {
    try { return json(res, growth.applyDiagnostics(body.siteId, { windowDays: Number(body.windowDays) || 30 })); }
    catch (err) { return fail(res, 400, err.message); }
  }

  // --- 真实业务资产（private/）清单、跨站 E-E-A-T 复用审计、就绪度与导入 ---
  if (path === '/api/assets/overview' && method === 'GET') {
    try {
      const sites = all('SELECT id, domain FROM sites ORDER BY domain');
      return json(res, {
        inventory: assets.privateAssetInventory(),
        crossSite: assets.auditCrossSiteAssets(),
        sites: sites.map((s) => ({ ...assets.dataReadiness(s.id), ...assetLoader.inspectPrivateSite(s.domain) }))
      });
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/assets/readiness' && method === 'GET') {
    try { return json(res, assets.dataReadiness(url.searchParams.get('siteId'))); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/assets/audit' && method === 'GET') {
    try { return json(res, assets.auditCrossSiteAssets()); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/assets/import' && method === 'POST') {
    try { return json(res, assetLoader.importPrivateSite(body.siteId)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  // 后台人工上传资料：规格表/案例/FAQ/技术文档，事实自动抽取并进入内容引擎
  if (seg[0] === 'sites' && seg[2] === 'documents' && seg.length === 3 && method === 'GET') {
    return json(res, { items: siteDocuments.listDocuments(seg[1]), categories: siteDocuments.CATEGORIES });
  }
  if (seg[0] === 'sites' && seg[2] === 'documents' && seg.length === 3 && method === 'POST') {
    try { return json(res, siteDocuments.upsertDocument(seg[1], body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'documents' && seg.length === 4 && method === 'DELETE') {
    try { return json(res, siteDocuments.deleteDocument(seg[1], seg[3])); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/content/overview' && method === 'GET') {
    const sites = all('SELECT id, domain, page_count FROM sites');
    const items = sites.map((s) => ({ id: s.id, domain: s.domain, ...pipeline.contentStats(s.id) }));
    const totals = items.reduce((a, x) => ({
      pages: a.pages + x.total, review: a.review + x.review, approved: a.approved + x.approved,
      published: a.published + x.published, keywords: a.keywords + x.keywords
    }), { pages: 0, review: 0, approved: 0, published: 0, keywords: 0 });
    return json(res, { totals, items, aiConfigured: ai.hasConfiguredProvider(), routes: ai.getRoutes() });
  }
  if (path === '/api/fingerprints' && method === 'GET') {
    const siteId = url.searchParams.get('siteId');
    const rows = siteId ? all('SELECT site_id, page_id, scope, structure_hash, created_at FROM fingerprints WHERE site_id=? ORDER BY created_at DESC LIMIT 100', [siteId]) : all('SELECT site_id, scope, COUNT(*) AS n FROM fingerprints GROUP BY site_id, scope');
    return json(res, { items: rows });
  }

  // --- Task Queue ---
  if (path === '/api/queue/stats' && method === 'GET') {
    return json(res, queue.stats());
  }
  if (path === '/api/tasks' && method === 'GET') {
    const where = [];
    const params = [];
    for (const key of ['status', 'type', 'siteId', 'accountId']) {
      const val = url.searchParams.get(key);
      if (val) { where.push(`${key === 'siteId' ? 'site_id' : key === 'accountId' ? 'account_id' : key}=?`); params.push(val); }
    }
    const limit = Math.min(200, Number(url.searchParams.get('limit')) || 60);
    const rows = all(`SELECT * FROM tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`, [...params, limit]);
    return json(res, {
      items: rows.map((t) => ({ ...t, payload: parseJson(t.payload_json), result: parseJson(t.result_json) })),
      stats: queue.stats()
    });
  }
  if (seg[0] === 'tasks' && seg.length === 2 && method === 'GET') {
    const t = get('SELECT * FROM tasks WHERE id=?', [seg[1]]);
    if (!t) return fail(res, 404, '任务不存在');
    return json(res, { item: { ...t, payload: parseJson(t.payload_json), result: parseJson(t.result_json) } });
  }
  if (seg[0] === 'tasks' && seg[2] === 'retry' && method === 'POST') {
    const t = get('SELECT * FROM tasks WHERE id=?', [seg[1]]);
    if (!t) return fail(res, 404, '任务不存在');
    if (!['failed', 'canceled'].includes(t.status)) return fail(res, 400, '只有失败或已取消的任务可以重试');
    run(`UPDATE tasks SET status='queued', attempts=0, error='', run_after=?, updated_at=? WHERE id=?`, [now(), now(), t.id]);
    log({ level: 'info', scope: 'queue', targetId: t.id, action: 'task.retry', message: `手动重试任务 ${t.type}` });
    queue.pump();
    return json(res, { ok: true });
  }
  if (seg[0] === 'tasks' && seg[2] === 'cancel' && method === 'POST') {
    const t = get('SELECT * FROM tasks WHERE id=?', [seg[1]]);
    if (!t) return fail(res, 404, '任务不存在');
    if (!['queued', 'retrying'].includes(t.status)) return fail(res, 400, '只有等待中的任务可以取消');
    run(`UPDATE tasks SET status='canceled', updated_at=? WHERE id=?`, [now(), t.id]);
    return json(res, { ok: true });
  }

  // --- Batch 3: 域名接入状态机 / 定时巡检 / 增量部署统计 ---
  if (path === '/api/onboarding/overview' && method === 'GET') return json(res, onboarding.overview());
  if (path === '/api/onboarding/batch-check' && method === 'POST') {
    try { return json(res, await onboarding.batchCheck(body.siteIds || null)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'onboarding' && seg.length === 3 && method === 'GET') {
    try { return json(res, onboarding.guide(seg[1])); }
    catch (err) { return fail(res, 404, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'onboarding' && seg[3] === 'create-zone' && method === 'POST') {
    try { return json(res, await onboarding.createZone(seg[1])); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'onboarding' && seg[3] === 'check-ns' && method === 'POST') {
    try { return json(res, await onboarding.checkNs(seg[1])); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'onboarding' && seg[3] === 'advance' && method === 'POST') {
    try { return json(res, onboarding.advance(seg[1], body.stage)); }
    catch (err) { return fail(res, 400, err.message); }
  }

  if (path === '/api/scheduler/status' && method === 'GET') return json(res, scheduler.status());
  if (path === '/api/scheduler/config' && method === 'PATCH') return json(res, { config: scheduler.setConfig(body), status: scheduler.status() });
  if (path === '/api/scheduler/run' && method === 'POST') {
    try { return json(res, await scheduler.execute(body.job)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/health/checks' && method === 'GET') {
    const siteId = url.searchParams.get('siteId');
    const limit = Math.min(300, Number(url.searchParams.get('limit')) || 100);
    const rows = all(`SELECT * FROM health_checks ${siteId ? 'WHERE site_id=?' : ''} ORDER BY checked_at DESC LIMIT ?`, siteId ? [siteId, limit] : [limit]);
    const summary = all('SELECT status, COUNT(*) AS n FROM health_checks GROUP BY status');
    return json(res, {
      items: rows.map((r) => ({ ...r, domain: get('SELECT domain FROM sites WHERE id=?', [r.site_id])?.domain || '' })),
      summary,
      issues: all(`SELECT s.id AS site_id, s.domain, s.health_status, s.last_health_at, s.status AS site_status,
                          (SELECT h.latency_ms FROM health_checks h WHERE h.site_id=s.id ORDER BY h.checked_at DESC LIMIT 1) AS latency_ms
                   FROM sites s WHERE s.health_status IN ('warning','down','unknown') ORDER BY s.last_health_at DESC`)
    });
  }
  if (seg[0] === 'sites' && seg[2] === 'asset-manifest' && method === 'GET') {
    const { loadManifest } = require('./incremental');
    const m = loadManifest(seg[1]);
    return json(res, { files: Object.keys(m.manifest).length, headersHash: m.headersHash, updatedAt: m.updatedAt, manifest: m.manifest });
  }
  if (seg[0] === 'sites' && seg[2] === 'asset-manifest' && method === 'DELETE') {
    const { clearManifest } = require('./incremental');
    clearManifest(seg[1]);
    return json(res, { ok: true });
  }

  // --- Batch 4: 统一线索收件箱 ---
  if (path === '/api/leads' && method === 'GET') {
    return json(res, leads.listLeads({
      status: url.searchParams.get('status'),
      siteId: url.searchParams.get('siteId'),
      q: url.searchParams.get('q'),
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      limit: url.searchParams.get('limit'),
      offset: url.searchParams.get('offset')
    }));
  }
  if (path === '/api/leads/overview' && method === 'GET') {
    return json(res, leads.overview({
      windowDays: url.searchParams.get('windowDays'),
      siteId: url.searchParams.get('siteId')
    }));
  }
  if (path === '/api/leads/export.csv' && method === 'GET') {
    const csv = leads.exportCsv({
      status: url.searchParams.get('status'),
      siteId: url.searchParams.get('siteId'),
      q: url.searchParams.get('q'),
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to')
    });
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      'Cache-Control': 'no-store'
    });
    res.end(csv);
    return;
  }
  if (path === '/api/leads/config' && method === 'PATCH') {
    try { return json(res, { endpoint: leads.setEndpoint(body.endpoint) }); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/leads/mail-config' && method === 'GET') {
    return json(res, {
      config: mailer.configStatus(),
      recipients: all('SELECT id, domain, lead_email FROM sites ORDER BY domain').map((s) => ({
        siteId: s.id, domain: s.domain, email: mailer.resolveLeadEmail(s.id)
      }))
    });
  }
  if (path === '/api/leads/mail-config' && (method === 'POST' || method === 'PATCH')) {
    try { return json(res, mailer.saveConfig(body)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/leads/mail-test' && method === 'POST') {
    try { return json(res, await mailer.sendTestEmail(body.siteId)); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/leads/notifications' && method === 'GET') {
    return json(res, { items: mailer.listNotifications(url.searchParams.get('limit')) });
  }
  if (path === '/api/leads/batch' && method === 'POST') {
    try { return json(res, leads.batchUpdate(body.ids, { status: body.status, note: body.note })); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'leads' && seg.length === 2 && method === 'PATCH') {
    try {
      const item = leads.updateLead(seg[1], body);
      if (!item) return fail(res, 404, '线索不存在');
      return json(res, { item });
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'leads' && seg.length === 2 && method === 'DELETE') {
    return json(res, { ok: leads.deleteLead(seg[1]) });
  }

  // --- Batch 5: 通用产品采集 / 产品主数据 / 每站图片配方 ---
  if (path === '/api/products/overview' && method === 'GET') {
    for (const s of all('SELECT id FROM sites')) images.ensureRecipe(s.id);
    return json(res, { ...products.overview(), variants: images.variantReport() });
  }
  if (path === '/api/products' && method === 'GET') {
    return json(res, products.listProducts({
      q: url.searchParams.get('q') || '',
      sourceId: url.searchParams.get('sourceId') || '',
      status: url.searchParams.get('status') || '',
      limit: url.searchParams.get('limit'),
      offset: url.searchParams.get('offset')
    }));
  }
  if (path === '/api/products/import' && method === 'POST') {
    try { return json(res, products.importCsv(body.csv || '', { sourceName: body.sourceName || 'CSV 导入' })); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/products/sources' && method === 'GET') return json(res, { items: crawler.listSources() });
  if (path === '/api/products/sources' && method === 'POST') {
    try {
      const src = crawler.saveSource(body);
      if (body.crawlNow) {
        const task = queue.enqueue({ type: 'crawl_source', payload: { sourceId: src.id, maxPages: body.maxPages, maxDepth: body.maxDepth }, dedupeKey: `crawl:${src.id}` });
        return json(res, { source: src, task });
      }
      return json(res, { source: src });
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/products/crawl' && method === 'POST') {
    const src = get('SELECT * FROM product_sources WHERE id=?', [body.sourceId]);
    if (!src) return fail(res, 404, '采集源不存在');
    return json(res, queue.enqueue({ type: 'crawl_source', payload: { sourceId: src.id, maxPages: body.maxPages, maxDepth: body.maxDepth }, dedupeKey: `crawl:${src.id}` }));
  }
  if (path === '/api/products/enrich' && method === 'POST') {
    return json(res, queue.enqueue({ type: 'enrich_products', payload: { productIds: body.productIds || [], providerId: body.providerId || null } }));
  }
  if (path === '/api/products/map' && method === 'POST') {
    try { return json(res, products.autoMap({ siteIds: body.siteIds || [], maxPerSite: body.maxPerSite, angles: body.angles })); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/products/deploy-keywords' && method === 'POST') {
    const siteIds = body.siteIds?.length ? body.siteIds : all('SELECT id FROM sites').map((s) => s.id);
    return json(res, { results: siteIds.map((siteId) => products.deployKeywords(siteId)) });
  }
  if (seg[0] === 'products' && seg[1] === 'map' && seg.length === 3 && method === 'POST') {
    try { return json(res, { item: products.mapProduct(seg[2], body.siteId, body) }); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'products' && seg[1] === 'site' && seg.length === 3 && method === 'GET') {
    const list = products.siteProducts(seg[2]);
    return json(res, { items: list, images: images.siteImageMap(seg[2]) ? Object.fromEntries(images.siteImageMap(seg[2])) : {} });
  }
  if (path === '/api/image-recipes' && method === 'GET') {
    for (const s of all('SELECT id FROM sites')) images.ensureRecipe(s.id);
    const imageProvider = ai.resolveProvider('image', 'image');
    return json(res, {
      items: images.listRecipes(), variants: images.variantReport(),
      pool: images.RECIPE_POOL, scenes: images.SCENES, cameras: images.CAMERAS,
      imageProvider: imageProvider ? { id: imageProvider.id, name: imageProvider.name, model: imageProvider.model } : null
    });
  }
  if (seg[0] === 'image-recipes' && seg.length === 2 && method === 'PATCH') {
    try { return json(res, { recipe: images.updateRecipe(seg[1], body) }); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (path === '/api/image-recipes/generate' && method === 'POST') {
    const site = get('SELECT id FROM sites WHERE id=?', [body.siteId]);
    if (!site) return fail(res, 404, '站点不存在');
    return json(res, queue.enqueue({ type: 'generate_images', payload: { siteId: site.id, limit: body.limit, maxImages: body.maxImages }, siteId: site.id, dedupeKey: `images:${site.id}` }));
  }
  if (path === '/api/product-images' && method === 'GET') {
    const siteId = url.searchParams.get('siteId');
    const rows = all(`SELECT i.*, p.title AS product_title FROM product_images i JOIN products p ON p.id=i.product_id
                      ${siteId ? 'WHERE i.site_id=?' : ''} ORDER BY i.updated_at DESC LIMIT 200`, siteId ? [siteId] : []);
    return json(res, { items: rows });
  }

  // --- Batch 7: E-E-A-T 证据层与事实核验 ---
  if (path === '/api/evidence/overview' && method === 'GET') {
    return json(res, evidence.overview());
  }
  if (seg[0] === 'sites' && seg[2] === 'redirects' && seg.length === 3 && method === 'GET') {
    const site = get('SELECT id, domain FROM sites WHERE id=?', [seg[1]]);
    if (!site) return fail(res, 404, '站点不存在');
    return json(res, { items: redirects.listRedirects(site.id, site.domain), file: `private/sites/${site.domain}/redirects.csv` });
  }
  if (seg[0] === 'sites' && seg[2] === 'redirects' && seg.length === 3 && method === 'POST') {
    try {
      const csv = typeof body.csv === 'string' ? body.csv : '';
      if (!csv.trim()) return fail(res, 400, '缺少 csv 内容');
      const r = redirects.importRedirects(seg[1], csv);
      const site = get('SELECT id, domain FROM sites WHERE id=?', [seg[1]]);
      return json(res, { imported: r.imported, items: redirects.listRedirects(seg[1], site?.domain) }, 201);
    } catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'entity' && seg.length === 3 && method === 'GET') {
    return json(res, { entity: evidence.getEntity(seg[1]) });
  }
  if (seg[0] === 'sites' && seg[2] === 'entity' && seg.length === 3 && method === 'PATCH') {
    try { return json(res, { entity: evidence.upsertEntity(seg[1], body) }); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'sites' && seg[2] === 'evidence' && seg.length === 3 && method === 'GET') {
    return json(res, { items: evidence.listEvidence(seg[1]), entity: evidence.getEntity(seg[1]), kinds: evidence.KINDS, paths: evidence.evidencePaths(seg[1]) });
  }
  if (seg[0] === 'sites' && seg[2] === 'evidence' && seg.length === 3 && method === 'POST') {
    try { return json(res, { item: evidence.upsertEvidence(seg[1], body) }, 201); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'evidence' && seg.length === 2 && method === 'PATCH') {
    const row = evidence.getEvidence(seg[1]);
    if (!row) return fail(res, 404, '证据条目不存在');
    try { return json(res, { item: evidence.upsertEvidence(row.site_id, { ...row, ...body, id: row.id }) }); }
    catch (err) { return fail(res, 400, err.message); }
  }
  if (seg[0] === 'evidence' && seg.length === 2 && method === 'DELETE') {
    return json(res, { ok: evidence.deleteEvidence(seg[1]) });
  }
  if (seg[0] === 'sites' && seg[2] === 'fact-check' && seg.length === 3 && method === 'GET') {
    const rows = all("SELECT id, path, title, page_type, fact_check_json, status, updated_at FROM pages WHERE site_id=? ORDER BY updated_at DESC LIMIT 100", [seg[1]]);
    return json(res, { items: rows.map((r) => ({ ...r, fact_check: parseJson(r.fact_check_json, {}) })) });
  }
  if (seg[0] === 'sites' && seg[2] === 'fact-check' && seg.length === 3 && method === 'POST') {
    try { return json(res, factChecker.scanSite(seg[1], { limit: body.limit })); }
    catch (err) { return fail(res, 400, err.message); }
  }

  // --- Deployments / Logs ---
  if (path === '/api/deployments' && method === 'GET') {
    const siteId = url.searchParams.get('siteId');
    const limit = Math.min(200, Number(url.searchParams.get('limit')) || 50);
    const rows = all(`SELECT * FROM deployments ${siteId ? 'WHERE site_id=?' : ''} ORDER BY created_at DESC LIMIT ?`, siteId ? [siteId, limit] : [limit]);
    return json(res, { items: rows.map((d) => ({ ...d, diff: parseJson(d.diff_json, null), domain: get('SELECT domain FROM sites WHERE id=?', [d.site_id])?.domain || '' })) });
  }
  if (path === '/api/logs' && method === 'GET') {
    const where = [];
    const params = [];
    const level = url.searchParams.get('level');
    const scope = url.searchParams.get('scope');
    if (level) { where.push('level=?'); params.push(level); }
    if (scope) { where.push('scope=?'); params.push(scope); }
    const limit = Math.min(300, Number(url.searchParams.get('limit')) || 80);
    const rows = all(`SELECT * FROM logs ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, [...params, limit]);
    return json(res, { items: rows.map((l) => ({ ...l, detail: parseJson(l.detail_json) })) });
  }

  // --- Templates ---
  if (path === '/api/templates' && method === 'GET') {
    return json(res, { items: all('SELECT * FROM templates ORDER BY builtin DESC, created_at ASC').map((t) => ({ ...t, config: parseJson(t.config_json) })) });
  }
  if (path === '/api/templates' && method === 'POST') {
    const name = String(body.name || '').trim();
    if (!name) return fail(res, 400, '模板名称不能为空');
    const id = uid('tpl');
    run('INSERT INTO templates (id, name, industry, description, builtin, config_json, created_at) VALUES (?,?,?,?,0,?,?)',
      [id, name, String(body.industry || '自定义'), String(body.description || ''), JSON.stringify(body.config || {}), now()]);
    return json(res, { item: get('SELECT * FROM templates WHERE id=?', [id]) }, 201);
  }
  if (seg[0] === 'templates' && seg.length === 2 && method === 'DELETE') {
    const tpl = get('SELECT * FROM templates WHERE id=?', [seg[1]]);
    if (!tpl) return fail(res, 404, '模板不存在');
    if (tpl.builtin) return fail(res, 400, '内置模板不可删除');
    run('DELETE FROM templates WHERE id=?', [tpl.id]);
    return json(res, { ok: true });
  }
  if (seg[0] === 'templates' && seg[2] === 'preview' && method === 'GET') {
    const tpl = get('SELECT * FROM templates WHERE id=?', [seg[1]]);
    if (!tpl) return fail(res, 404, '模板不存在');
    const cfg = parseJson(tpl.config_json);
    const site = {
      id: null, name: tpl.name, domain: `${tpl.id}.preview.example.com`,
      lang: cfg.lang || 'en', template_id: tpl.id
    };
    const { files, profile, audit } = generateSiteFiles(cfg, {}, site, {});
    if (url.searchParams.get('meta') === '1') {
      return json(res, {
        id: tpl.id, name: tpl.name, industry: tpl.industry,
        skeleton: profile.skeleton, classPrefix: profile.components.classPrefix, audit
      });
    }
    const home = files.find((f) => f.path === 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(home.content);
    return;
  }

  // --- Settings ---
  if (path === '/api/settings/reset-demo' && method === 'POST') {
    const { seedDemo } = require('../scripts/seed-demo');
    const result = await seedDemo({ force: true });
    log({ level: 'warn', scope: 'system', action: 'settings.reset', message: '重置演示数据' });
    return json(res, { ok: true, ...result });
  }
  if (path === '/api/settings' && method === 'GET') {
    return json(res, {
      items: all('SELECT * FROM settings'),
      rootDomain: getSetting('default_root_domain', '')
    });
  }
  if (path === '/api/settings' && method === 'PATCH') {
    for (const [k, v] of Object.entries(body || {})) setSetting(k, v);
    return json(res, { ok: true, items: all('SELECT * FROM settings') });
  }

  return fail(res, 404, `未找到接口: ${method} ${path}`);
}

function json(res, data, status = 200) {
  const payload = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(payload);
}

function fail(res, status, message) {
  log({ level: 'error', scope: 'api', action: 'request.fail', message });
  return json(res, { error: message }, status);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

module.exports = { handleApi, overview, serializeAccount, serializeSite };
