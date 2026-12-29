'use strict';

const state = {
  view: 'overview',
  accounts: [],
  sites: [],
  templates: [],
  selected: new Set(),
  filters: { q: '', status: '', accountId: '' },
  logFilters: { level: '', scope: '' },
  contentSiteId: '',
  contentStatus: '',
  evidenceSiteId: '',
  gscSiteId: '',
  gscWindow: 30,
  leads: { status: '', siteId: '', q: '', from: '', to: '', limit: 100, offset: 0 },
  leadIds: new Set(),
  onboardingStage: '',
  aiProviders: [],
  aiRoutes: {},
  languages: [],
  aiConfigured: false
};

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const fmt = (iso) => iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
const short = (iso) => iso ? new Date(iso).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
  return data;
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toastWrap').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function badge(value, extra = '') {
  const map = {
    active: ['ok', '活跃'], success: ['success', '成功'], healthy: ['healthy', '健康'],
    deploying: ['deploying', '部署中'], running: ['running', '执行中'],
    pending: ['warn', '待部署'], unverified: ['warn', '未校验'], warning: ['warn', '警告'],
    error: ['bad', '异常'], failed: ['bad', '失败'], down: ['bad', '不可达'],
    paused: ['muted', '已暂停'], unknown: ['muted', '未检测'], ok: ['ok', '正常'],
    missing: ['warn', '缺失'], demo: ['demo', '演示'], live: ['live', '真实'],
    new: ['info', '新线索'], contacted: ['warn', '已联系'], qualified: ['ok', '已确认'],
    closed: ['muted', '已关闭'], spam: ['bad', '垃圾']
  };
  const [cls, label] = map[value] || ['muted', value || '—'];
  return `<span class="badge ${cls} ${extra}">${label}</span>`;
}

function modal(title, body, foot = '', wide = false) {
  const box = $('#modal');
  box.classList.toggle('modal-wide', Boolean(wide));
  box.innerHTML = `
    <div class="modal-head"><h3>${esc(title)}</h3><button class="btn btn-sm" data-act="close-modal">✕</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}`;
  $('#modalBackdrop').hidden = false;
}
function closeModal() { $('#modalBackdrop').hidden = true; $('#modal').classList.remove('modal-wide'); }

async function refreshBase() {
  const [a, s, t, i] = await Promise.all([api('/api/accounts'), api('/api/sites'), api('/api/templates'), api('/api/i18n/languages')]);
  state.accounts = a.items;
  state.sites = s.items;
  state.templates = t.items;
  state.languages = i.items;
  state.aiConfigured = i.aiConfigured;
  const hasLive = state.accounts.some((x) => x.mode === 'live');
  const pill = $('#modePill');
  pill.textContent = hasLive ? '真实模式已接入' : '演示模式';
  pill.className = `mode-pill ${hasLive ? 'live' : ''}`;
}

const VIEWS = {
  overview: { title: '总览', sub: '多域名、多 Cloudflare 账户的统一调度与发布状态', actions: `<button class="btn btn-primary" data-act="new-site">+ 新增站点</button><button class="btn" data-act="batch-health">全量巡检</button>` },
  accounts: { title: 'Cloudflare 账户', sub: '多账户隔离与负载分配，降低单账户风控与限流影响面', actions: `<button class="btn btn-primary" data-act="new-account">+ 添加账户</button>` },
  sites: { title: '站点管理', sub: '统一维护 B2B 独立站域名、模板、归属账户与发布状态', actions: `<button class="btn btn-primary" data-act="new-site">+ 新增站点</button>` },
  domain: { title: '域名接入', sub: 'Zone 创建 → 注册商改 NS → 生效校验 → 部署上线，按阶段推进', actions: `<button class="btn" data-act="onboarding-batch-check">批量校验 NS</button>` },
  content: { title: '内容工厂', sub: 'AI 扩词 → 关键词簇 → 站点地图 → 初稿 → 双层质检 + 事实核验 → 审核发布', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  evidence: { title: 'E-E-A-T 证据层', sub: '每站独立公司主体 + 五类证据页 + 事实密度/数值/标准号对账', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  products: { title: '产品与图片配方', sub: '通用公开页面采集 / CSV 导入 → 产品清洗与关键词部署 → 每站确定性图片变体', actions: `<button class="btn btn-primary" data-act="products-auto-map">自动映射到全部站点</button><button class="btn" data-act="refresh">刷新</button>` },
  design: { title: '设计指纹', sub: '每站独立骨架、类名前缀与 URL 形态，附带性能门禁与相似度审计', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  gsc: { title: 'GSC 效果闭环', sub: '按关键词簇聚合曝光/点击/排名，自动产出优化动作', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  growth: { title: '增长闭环', sub: '10 站 GSC 接入与真实词库 · 索引覆盖率/抓取统计 · 排名追踪 · 外链建设 · 内容衰减复盘', actions: `<button class="btn" data-act="gkp-config">Google Keyword Planner API</button><button class="btn" data-act="refresh">刷新</button>` },
  assets: { title: '真实业务资产', sub: 'private/ 独立主体、证据、产品 CSV、实拍图与词库就绪度；禁止跨站复用与伪造数据', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  leads: { title: '统一线索收件箱', sub: '全站表单直连接收 · 去重与反垃圾 · 跟进状态 · CSV 导出 · 站点维度转化', actions: `<button class="btn" data-act="lead-simulate">模拟提交</button><button class="btn btn-primary" data-act="lead-export">导出 CSV</button>` },
  ai: { title: 'AI 模型路由', sub: '区分文本模型与图片模型：文本模型用于扩词/初稿/质检，图片模型用于产品图片处理；任意模型均可删除', actions: `<button class="btn btn-primary" data-act="new-ai">+ 新增模型</button>` },
  tasks: { title: '任务队列', sub: '持久化调度 · 按账户限流 · 失败自动重试', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  ops: { title: '定时巡检', sub: '健康巡检、NS 自动校验、账户 Token 校验与 GSC 自动拉取', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  deployments: { title: '部署记录', sub: '每次生成的静态资源、Pages 发布与 DNS 同步记录', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  logs: { title: '操作日志', sub: '账户校验、站点变更、批量任务与异常处理审计', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  templates: { title: '站点模板', sub: 'B2B 独立站预设内容模板，一键生成多语言 SEO 静态站', actions: `<button class="btn" data-act="refresh">刷新</button>` },
  settings: { title: '系统设置', sub: 'API Token 权限规范、安全策略与演示数据管理', actions: '' }
};

async function render() {
  const v = VIEWS[state.view];
  $('#pageTitle').textContent = v.title;
  $('#pageSubtitle').textContent = v.sub;
  $('#topActions').innerHTML = v.actions;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  await refreshBase();
  if (state.view === 'overview') await renderOverview();
  if (state.view === 'accounts') renderAccounts();
  if (state.view === 'sites') renderSites();
  if (state.view === 'domain') await renderDomain();
  if (state.view === 'content') await renderContent();
  if (state.view === 'evidence') await renderEvidence();
  if (state.view === 'products') await renderProducts();
  if (state.view === 'design') await renderDesign();
  if (state.view === 'gsc') await renderGsc();
  if (state.view === 'growth') await renderGrowth();
  if (state.view === 'assets') await renderAssets();
  if (state.view === 'leads') await renderLeads();
  if (state.view === 'ai') await renderAi();
  if (state.view === 'tasks') await renderTasks();
  if (state.view === 'ops') await renderOps();
  if (state.view === 'deployments') await renderDeployments();
  if (state.view === 'logs') await renderLogs();
  if (state.view === 'templates') renderTemplates();
  if (state.view === 'settings') renderSettings();
}

async function renderOverview() {
  const o = await api('/api/overview');
  const k = o.kpi;
  const successRate = k.deploymentsTotal ? Math.round(k.deploymentsSuccess / k.deploymentsTotal * 100) : 0;
  const maxLoad = Math.max(1, ...o.accountLoad.map((a) => a.site_count));
  $('#content').innerHTML = `
    <div class="kpis">
      <div class="kpi accent"><div class="kpi-label">Cloudflare 账户</div><div class="kpi-value">${k.accounts}</div><div class="kpi-sub">${k.activeAccounts} 个活跃 · ${k.liveAccounts} 个真实接入</div></div>
      <div class="kpi"><div class="kpi-label">站群域名</div><div class="kpi-value">${k.sites}</div><div class="kpi-sub">${k.activeSites} 个已上线 · ${k.errorSites} 个异常</div></div>
      <div class="kpi good"><div class="kpi-label">健康站点</div><div class="kpi-value">${k.healthySites}</div><div class="kpi-sub">健康率 ${k.sites ? Math.round(k.healthySites / k.sites * 100) : 0}%</div></div>
      <div class="kpi"><div class="kpi-label">累计部署</div><div class="kpi-value">${k.deploymentsTotal}</div><div class="kpi-sub">成功率 ${successRate}%</div></div>
      <div class="kpi ${k.deploymentsFailed ? 'bad' : 'good'}"><div class="kpi-label">失败部署</div><div class="kpi-value">${k.deploymentsFailed}</div><div class="kpi-sub">查看部署记录定位原因</div></div>
      <div class="kpi ${(o.queueStats.queued + o.queueStats.retrying) ? 'accent' : ''}"><div class="kpi-label">待处理任务</div><div class="kpi-value">${o.queueStats.queued + o.queueStats.retrying + o.queueStats.running}</div><div class="kpi-sub">排队 ${o.queueStats.queued} · 执行 ${o.queueStats.running} · 重试 ${o.queueStats.retrying}</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>账户负载分布</h2><small>按「页面数 + 站点加权」分配</small></div><div class="card-body">
        ${o.accountLoad.length ? o.accountLoad.map((a) => `
          <div class="bar-row">
            <div class="bar-name" title="${esc(a.name)}">${esc(a.name)}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((a.page_count + a.site_count * 50) / Math.max(1, ...o.accountLoad.map((x) => x.page_count + x.site_count * 50)) * 100)}%"></div></div>
            <div class="bar-num">${a.page_count} 页</div>
          </div>`).join('') : '<div class="empty">暂无账户</div>'}
      </div></div>
      <div class="card"><div class="card-head"><h2>站点状态</h2><small>按发布状态统计</small></div><div class="card-body">
        ${o.siteStatus.map((s) => `
          <div class="bar-row">
            <div class="bar-name">${badge(s.status)}</div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round(s.count / Math.max(1, k.sites) * 100)}%"></div></div>
            <div class="bar-num">${s.count}</div>
          </div>`).join('')}
      </div></div>
    </div>
    <div class="card"><div class="card-head"><h2>最近部署</h2><button class="btn-link" data-act="goto" data-view="deployments">查看全部 →</button></div>
      ${o.recentDeployments.length ? `<div class="table-wrap"><table><thead><tr><th>时间</th><th>域名</th><th>模式</th><th>状态</th><th>文件数</th><th>耗时</th><th>结果</th></tr></thead><tbody>
        ${o.recentDeployments.map((d) => `<tr><td class="sub">${fmt(d.created_at)}</td><td class="domain">${esc(d.domain)}</td><td>${badge(d.mode, 'plain')}</td><td>${badge(d.status)}</td><td>${d.files_count}</td><td>${d.duration_ms}ms</td><td class="sub">${esc((d.message || '').slice(0, 46))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><strong>还没有部署记录</strong>新增站点并执行部署后会显示在这里</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>最近动态</h2><button class="btn-link" data-act="goto" data-view="logs">查看日志 →</button></div>
      <div class="log-list">${o.recentLogs.map(logRow).join('') || '<div class="empty">暂无日志</div>'}</div>
    </div>`;
}

function logRow(l) {
  const cls = { info: 'info', success: 'ok', warn: 'warn', error: 'bad' }[l.level] || 'muted';
  return `<div class="log-item"><span class="log-time">${short(l.created_at)}</span><span class="badge ${cls}">${esc(l.level)}</span><div class="log-msg">${esc(l.message)}<small>${esc(l.scope)} · ${esc(l.action)}</small></div></div>`;
}

function renderAccounts() {
  $('#content').innerHTML = `
    <div class="callout">多账户策略：站点按「账户负载最少」自动分配，也可在新增/编辑站点时指定账户。真实模式使用各账户独立的 API Token，单个账户异常不影响其他账户的站点。</div>
    <div class="account-grid">${state.accounts.map((a) => `
      <div class="card account-card">
        <div class="account-top">
          <div><h3>${esc(a.name)}</h3><p>${esc(a.alias || '未填写备注')}</p></div>
          <div class="badges">${badge(a.mode, 'plain')}${badge(a.status)}</div>
        </div>
        <div class="kv">
          <div><small>Cloudflare Account ID</small><strong class="mono">${esc(a.account_id || '未同步')}</strong></div>
          <div><small>API Token</small><strong class="mono">${a.has_token ? esc(a.token_masked) : '未配置'}</strong></div>
          <div><small>站点 / 配额</small><strong>${a.site_count} / ${a.site_quota}</strong></div>
          <div><small>页面 / 配额</small><strong>${a.page_count} / ${a.page_quota}</strong></div>
          <div><small>负载分（页面+站点×50）</small><strong>${a.load_score}</strong></div>
          <div><small>Zone 数量</small><strong>${a.zone_count}</strong><div class="usage"><div style="width:${Math.min(100, Math.round(a.site_count / Math.max(1, a.site_quota) * 100))}%"></div></div></div>
          <div><small>API 限速 / 今日调用</small><strong>${a.rate_limit_per_min || 60} 次/分 · ${a.api_calls_today || 0}</strong></div>
          <div><small>风控状态</small><strong>${a.circuit_until && a.circuit_until > new Date().toISOString() ? '熔断冷却中' : (a.rate_limit_until && a.rate_limit_until > new Date().toISOString() ? '429 冷却中' : '正常')}</strong></div>
        </div>
        <div class="hint">最近校验：${fmt(a.last_verified_at)}</div>
        ${a.last_error ? `<div class="err-line">${esc(a.last_error)}</div>` : ''}
        <div class="card-actions">
          <button class="btn btn-sm btn-primary" data-act="verify-account" data-id="${a.id}">校验连接</button>
          ${a.mode === 'live' ? `<button class="btn btn-sm" data-act="sync-account" data-id="${a.id}">同步 Zone</button>` : ''}
          <button class="btn btn-sm" data-act="edit-account" data-id="${a.id}">编辑</button>
          <button class="btn btn-sm btn-danger" data-act="del-account" data-id="${a.id}">删除</button>
        </div>
      </div>`).join('') || '<div class="empty"><strong>还没有 Cloudflare 账户</strong>点击右上角「添加账户」开始，可先添加演示账户体验完整流程</div>'}
    </div>`;
}

function filteredSites() {
  const f = state.filters;
  return state.sites.filter((s) =>
    (!f.status || s.status === f.status) &&
    (!f.accountId || s.account_id === f.accountId) &&
    (!f.q || s.domain.includes(f.q.toLowerCase()) || s.name.toLowerCase().includes(f.q.toLowerCase()))
  );
}

function renderSites() {
  const rows = filteredSites();
  const visibleIds = rows.map((r) => r.id);
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => state.selected.has(id));
  $('#content').innerHTML = `
    <div class="card">
      <div class="card-head">
        <div class="toolbar-group">
          <input class="input input-sm" id="siteSearch" placeholder="搜索域名或名称" value="${esc(state.filters.q)}" style="width:200px">
          <select class="select input-sm" id="siteStatusFilter">
            <option value="">全部状态</option>
            ${['active', 'pending', 'deploying', 'error', 'paused'].map((s) => `<option value="${s}" ${state.filters.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select class="select input-sm" id="siteAccountFilter">
            <option value="">全部账户</option>
            ${state.accounts.map((a) => `<option value="${a.id}" ${state.filters.accountId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
          </select>
        </div>
        <div class="toolbar-group">
          <button class="btn btn-sm" data-act="batch-deploy" ${state.selected.size ? '' : 'disabled'}>批量部署 (${state.selected.size})</button>
          <button class="btn btn-sm" data-act="batch-health">批量巡检</button>
        </div>
      </div>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr>
        <th><input type="checkbox" class="checkbox" id="checkAll" ${allChecked ? 'checked' : ''}></th>
        <th>域名 / 站点</th><th>语种</th><th>模板</th><th>Cloudflare 账户</th><th>接入进度</th><th>状态</th><th>页面</th><th>健康</th><th>最近部署</th><th style="text-align:right">操作</th>
      </tr></thead><tbody>
      ${rows.map((s) => `<tr>
        <td><input type="checkbox" class="checkbox row-check" data-id="${s.id}" ${state.selected.has(s.id) ? 'checked' : ''}></td>
        <td><div class="domain">${esc(s.domain)}</div><div class="sub">${esc(s.name)} · <span class="mono">${esc(s.project_name)}.pages.dev</span></div></td>
        <td>${esc(langDisplay(s.lang))}${s.lang === 'ar' ? ' <span class="mono">RTL</span>' : ''}</td>
        <td>${esc(s.template_name)}</td>
        <td>${esc(s.account_name)} ${badge(s.account_mode, 'plain')}</td>
        <td><button class="btn-link" data-act="goto-domain" data-stage="${s.onboarding_status}">${esc(STAGE_LABELS[s.onboarding_status] || s.onboarding_status)}</button></td>
        <td>${badge(s.status)}</td>
        <td>${s.page_count}</td>
        <td>${badge(s.health_status)}</td>
        <td class="sub">${fmt(s.last_deployed_at)}</td>
        <td><div class="row-actions">
          <button class="btn btn-xs btn-primary" data-act="deploy-site" data-id="${s.id}">部署</button>
          <button class="btn btn-xs" data-act="deploy-full" data-id="${s.id}" title="强制全量上传所有资产">全量</button>
          <button class="btn btn-xs" data-act="goto-content" data-id="${s.id}">内容</button>
          <a class="btn btn-xs" href="/api/sites/${s.id}/preview" target="_blank" rel="noopener">预览</a>
          <button class="btn btn-xs" data-act="health-site" data-id="${s.id}">巡检</button>
          <button class="btn btn-xs" data-act="purge-site" data-id="${s.id}">清缓存</button>
          <button class="btn btn-xs" data-act="edit-site" data-id="${s.id}">编辑</button>
          <button class="btn btn-xs btn-danger" data-act="del-site" data-id="${s.id}">删除</button>
        </div></td>
      </tr>`).join('')}
      </tbody></table></div>` : `<div class="empty"><strong>没有匹配的站点</strong>调整筛选条件或新增站点</div>`}
    </div>`;

  $('#siteSearch').addEventListener('input', (e) => { state.filters.q = e.target.value.trim(); renderSites(); $('#siteSearch').focus(); });
  $('#siteStatusFilter').addEventListener('change', (e) => { state.filters.status = e.target.value; renderSites(); });
  $('#siteAccountFilter').addEventListener('change', (e) => { state.filters.accountId = e.target.value; renderSites(); });
  $('#checkAll').addEventListener('change', (e) => { e.target.checked ? visibleIds.forEach((id) => state.selected.add(id)) : visibleIds.forEach((id) => state.selected.delete(id)); renderSites(); });
  document.querySelectorAll('.row-check').forEach((el) => el.addEventListener('change', () => {
    el.checked ? state.selected.add(el.dataset.id) : state.selected.delete(el.dataset.id);
    renderSites();
  }));
}

// --- Batch 3: 域名接入 / 定时巡检 ---
const STAGE_LABELS = { unregistered: '未注册', registered: '已注册待接入', zone_created: 'Zone 已建待改 NS', ns_pending: '待 NS 生效', dns_active: 'DNS 已生效', deployed: '已部署上线' };

async function renderDomain() {
  const ov = await api('/api/onboarding/overview');
  const blockers = state.onboardingStage
    ? ov.blockers.filter((b) => b.stage === state.onboardingStage)
    : ov.blockers;
  const guides = await Promise.all(blockers.map((b) => api(`/api/sites/${b.id}/onboarding`).catch(() => null)));
  $('#content').innerHTML = `
    <div class="callout">接入流程：<strong>创建 Zone → 在注册商修改 NS → 校验 NS 生效 → 部署绑定自定义域名</strong>。真实模式下 Cloudflare Zone 未 active 时部署会被拦截，避免盲目写 DNS 导致失败；多账户各自独立，单域名接入异常不影响其他站点。</div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">站点总数</div><div class="kpi-value">${ov.total}</div></div>
      <div class="kpi good"><div class="kpi-label">DNS 已就绪</div><div class="kpi-value">${ov.readyCount}</div><div class="kpi-sub">可立即部署</div></div>
      <div class="kpi ${ov.blockerCount ? 'accent' : ''}"><div class="kpi-label">待接入 / 阻塞</div><div class="kpi-value">${ov.blockerCount}</div><div class="kpi-sub">按阶段推进</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>接入阶段漏斗</h2><small>点击筛选阻塞站点</small></div><div class="card-body">
      ${ov.stages.map((s) => `
        <div class="bar-row">
          <button class="btn-link" data-act="filter-stage" data-stage="${s.key}">${esc(s.label)}</button>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.round(s.count / Math.max(1, ov.total) * 100)}%"></div></div>
          <div class="bar-num">${s.count}</div>
        </div>`).join('')}
    </div></div>
    <div class="card"><div class="card-head"><h2>待接入站点与 NS 指引</h2>
      <select class="select input-sm" id="stageFilter"><option value="">全部待接入</option>
        ${ov.stages.map((s) => `<option value="${s.key}" ${state.onboardingStage === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
      </select></div>
      ${guides.length ? `<div class="account-grid">${guides.filter(Boolean).map((g) => `
        <div class="card account-card">
          <div class="account-top"><div><h3>${esc(g.domain)}</h3><p>${esc(g.accountName)} · ${badge(g.accountMode, 'plain')}</p></div>${badge(g.stage, 'plain')}</div>
          <div class="kv">
            <div><small>根域名 / Zone</small><strong class="mono">${esc(g.rootDomain)}</strong></div>
            <div><small>Zone ID</small><strong class="mono" style="font-size:11px">${esc(g.zoneId || '未创建')}</strong></div>
            <div><small>Pages CNAME 目标</small><strong class="mono" style="font-size:11px">${esc(g.cnameTarget)}</strong></div>
          </div>
          <div class="hint" style="margin-top:8px"><strong>下一步：</strong>${esc(g.hint)}</div>
          ${g.nameServers.length ? `<div class="err-line" style="background:var(--surface-2,#f8fafc);color:var(--text,#0f172a);border:1px dashed var(--border,#e2e8f0)">
            <strong>Cloudflare Nameservers（到注册商填写）：</strong><br>${g.nameServers.map((n) => `<span class="mono">${esc(n)}</span>`).join(' &nbsp; ')}
          </div>` : ''}
          <div class="card-actions">
            ${g.stage === 'registered' ? `<button class="btn btn-sm btn-primary" data-act="create-zone" data-id="${g.siteId}">创建 Zone</button>` : ''}
            ${['zone_created', 'ns_pending'].includes(g.stage) ? `<button class="btn btn-sm btn-primary" data-act="check-ns" data-id="${g.siteId}">校验 NS 生效</button>` : ''}
            ${['zone_created', 'ns_pending', 'dns_active'].includes(g.stage) ? `<button class="btn btn-sm" data-act="advance-onboarding" data-id="${g.siteId}" data-stage="${STAGE_NEXT[g.stage] || ''}">手动标记下一阶段</button>` : ''}
            ${g.stage === 'unregistered' ? `<button class="btn btn-sm" data-act="edit-site" data-id="${g.siteId}">编辑站点</button>` : ''}
            ${g.canDeploy ? `<button class="btn btn-sm" data-act="deploy-site" data-id="${g.siteId}">部署</button>` : ''}
          </div>
        </div>`).join('')}</div>` : '<div class="empty"><strong>全部域名已就绪</strong>没有待接入的阻塞站点</div>'}
    </div>`;
  $('#stageFilter').addEventListener('change', (e) => { state.onboardingStage = e.target.value; renderDomain(); });
}

const STAGE_NEXT = { registered: 'zone_created', zone_created: 'ns_pending', ns_pending: 'dns_active', dns_active: 'deployed' };

async function renderOps() {
  const [st, hc] = await Promise.all([api('/api/scheduler/status'), api('/api/health/checks?limit=60')]);
  const cfg = st.config;
  $('#content').innerHTML = `
    <div class="callout">定时巡检在本机进程内运行，任务走持久化队列并受账户级限流保护。每次触发先写 <code>scheduler_runs</code>，重启服务后按间隔自动恢复。GSC 自动拉取需先配置 OAuth 凭据。</div>
    <div class="card"><div class="card-head"><h2>调度配置</h2><small>间隔单位为分钟，改完立即生效</small></div><div class="card-body">
      <div class="toolbar-group" style="flex-wrap:wrap">
        <label class="radio-card" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="schedEnabled" ${cfg.enabled ? 'checked' : ''}><span><strong>启用定时巡检</strong></span></label>
        <div class="field"><label>健康巡检（分钟）</label><input class="input input-sm" type="number" min="1" id="schedHealth" value="${cfg.healthMinutes}" style="width:100px"></div>
        <div class="field"><label>NS 校验（分钟）</label><input class="input input-sm" type="number" min="1" id="schedOnboarding" value="${cfg.onboardingMinutes}" style="width:100px"></div>
        <div class="field"><label>账户校验（小时）</label><input class="input input-sm" type="number" min="1" id="schedVerify" value="${cfg.verifyHours}" style="width:100px"></div>
        <div class="field"><label>GSC 拉取（小时）</label><input class="input input-sm" type="number" min="1" id="schedGsc" value="${cfg.gscHours}" style="width:100px"></div>
        <button class="btn btn-sm btn-primary" data-act="save-scheduler">保存配置</button>
      </div>
    </div></div>
    <div class="kpis">${st.jobs.map((j) => `
      <div class="kpi ${j.lastRun?.status === 'failed' ? 'bad' : ''}"><div class="kpi-label">${esc(j.label)}</div>
      <div class="kpi-value" style="font-size:20px">${j.intervalMinutes} 分钟</div>
      <div class="kpi-sub">上次 ${fmt(j.lastRun?.finished_at)}</div></div>`).join('')}
    </div>
    <div class="card"><div class="card-head"><h2>作业状态与手动触发</h2><small>可随时立即执行一次</small></div>
      <div class="table-wrap"><table><thead><tr><th>作业</th><th>周期</th><th>上次执行</th><th>结果</th><th>下次执行</th><th style="text-align:right">操作</th></tr></thead><tbody>
      ${st.jobs.map((j) => `<tr>
        <td><strong>${esc(j.label)}</strong><div class="sub mono">${j.key}</div></td>
        <td>${j.intervalMinutes} 分钟</td>
        <td class="sub">${fmt(j.lastRun?.finished_at)}</td>
        <td>${j.lastRun ? badge(j.lastRun.status) : badge('unknown')} <span class="sub">${esc(JSON.stringify(j.lastRun?.detail || {}).slice(0, 60))}</span></td>
        <td class="sub">${j.nextRun === '已停用' ? '已停用' : fmt(j.nextRun)}</td>
        <td><button class="btn btn-xs btn-primary" data-act="run-job" data-job="${j.key}">立即执行</button></td>
      </tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>异常站点</h2><small>最近一次巡检非健康状态</small></div>
        ${hc.issues.length ? `<div class="table-wrap"><table><thead><tr><th>域名</th><th>健康</th><th>延迟</th><th>检测时间</th></tr></thead><tbody>
        ${hc.issues.map((x) => `<tr><td class="domain">${esc(x.domain)}</td><td>${badge(x.health_status)}</td><td>${x.latency_ms ?? '—'}ms</td><td class="sub">${fmt(x.last_health_at)}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">全部站点健康</div>'}
      </div>
      <div class="card"><div class="card-head"><h2>最近巡检明细</h2><small>共 ${hc.items.length} 条记录</small></div>
        ${hc.items.length ? `<div class="table-wrap"><table><thead><tr><th>时间</th><th>域名</th><th>状态</th><th>HTTP</th><th>耗时</th></tr></thead><tbody>
        ${hc.items.slice(0, 20).map((x) => `<tr><td class="sub">${fmt(x.checked_at)}</td><td class="domain">${esc(x.domain)}</td><td>${badge(x.status)}</td><td>${x.http_code || '—'}</td><td>${x.latency_ms}ms</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">暂无巡检记录，点击「全量巡检」或等待定时任务</div>'}
      </div>
    </div>`;
}

// --- Batch 2: 内容工厂 / 设计指纹 / GSC / AI 模型 ---
function sitePicker(id, act) {
  return `<select class="select input-sm" data-act="${act}" id="${act}Select">
    ${state.sites.map((s) => `<option value="${s.id}" ${s.id === id ? 'selected' : ''}>${esc(s.domain)}（${s.page_count || 0} 页）</option>`).join('')}
  </select>`;
}

function statusLabel(s) {
  const map = { planned: ['muted', '待生成'], draft: ['warn', '草稿'], review: ['deploying', '待审核'], approved: ['ok', '已通过'], published: ['success', '已发布'], failed: ['bad', '质检未过'] };
  const [cls, label] = map[s] || ['muted', s || '—'];
  return `<span class="badge ${cls}">${label}</span>`;
}

async function renderContent() {
  if (!state.sites.length) { $('#content').innerHTML = '<div class="empty"><strong>还没有站点</strong>先在「站点管理」新增站点</div>'; return; }
  if (!state.contentSiteId || !state.sites.some((s) => s.id === state.contentSiteId)) state.contentSiteId = state.sites[0].id;
  const site = state.sites.find((s) => s.id === state.contentSiteId);
  const [pages, keywords, stats] = await Promise.all([
    api(`/api/sites/${site.id}/pages`),
    api(`/api/sites/${site.id}/keywords`),
    api(`/api/content/overview`)
  ]);
  const st = stats.items.find((x) => x.id === site.id) || pages.stats;
  const rows = state.contentStatus ? pages.items.filter((p) => p.status === state.contentStatus) : pages.items;
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><div class="toolbar-group">
      <span class="hint">当前站点</span>${sitePicker(site.id, 'content-site')}
      <select class="select input-sm" id="contentStatusFilter">
        <option value="">全部页面状态</option>
        ${['planned', 'review', 'approved', 'published', 'failed'].map((x) => `<option value="${x}" ${state.contentStatus === x ? 'selected' : ''}>${x}</option>`).join('')}
      </select>
      <a class="btn btn-xs" href="/api/sites/${site.id}/preview" target="_blank" rel="noopener">预览首页</a>
    </div><small>骨架 ${esc(site.design_skeleton || '待生成')} · AI ${stats.aiConfigured ? '已接入' : '本地引擎'}</small></div>
    <div class="card-body"><div class="toolbar-group" style="flex-wrap:wrap">
      <button class="btn btn-sm btn-primary" data-act="kw-expand" data-id="${site.id}">AI 自主扩词</button>
      <button class="btn btn-sm" data-act="kw-import" data-id="${site.id}">导入真实词库</button>
      <button class="btn btn-sm" data-act="map-build" data-id="${site.id}">生成站点地图/大纲</button>
      <button class="btn btn-sm" data-act="pages-draft" data-id="${site.id}">生成初稿（20 页）</button>
      <button class="btn btn-sm" data-act="pages-approve" data-id="${site.id}">审核通过全部待审</button>
      <button class="btn btn-sm btn-primary" data-act="site-publish" data-id="${site.id}">发布上线并部署</button>
    </div></div></div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">关键词簇</div><div class="kpi-value">${st.keywords}</div></div>
      <div class="kpi"><div class="kpi-label">页面大纲</div><div class="kpi-value">${st.planned}</div><div class="kpi-sub">待生成初稿</div></div>
      <div class="kpi accent"><div class="kpi-label">待审核</div><div class="kpi-value">${st.review}</div></div>
      <div class="kpi good"><div class="kpi-label">已发布</div><div class="kpi-value">${st.published}</div><div class="kpi-sub">平均相似度 ${st.avgSimilarity} · 质量 ${st.avgQuality}</div></div>
      <div class="kpi ${st.failed ? 'bad' : ''}"><div class="kpi-label">质检打回</div><div class="kpi-value">${st.failed}</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>页面与审核队列</h2><small>跨站防指纹 + 站内 boilerplate 重复双层检测</small></div>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>路径</th><th>标题</th><th>类型</th><th>状态</th><th>质量</th><th>相似度</th><th>事实核验</th><th style="text-align:right">操作</th></tr></thead><tbody>
      ${rows.map((p) => { let fc = {}; try { fc = typeof p.fact_check_json === 'string' ? JSON.parse(p.fact_check_json || '{}') : (p.fact_check_json || {}); } catch {}
      return `<tr>
        <td class="mono">${esc(p.path)}</td>
        <td>${esc((p.title || '').slice(0, 60))}</td>
        <td>${badge(p.page_type, 'plain')}</td>
        <td>${statusLabel(p.status)}</td>
        <td>${p.quality_score || '—'}</td>
        <td>${p.similarity_score || '—'}</td>
        <td>${fc.passed === undefined ? '—' : `${fc.per100Words}/100词 ${fc.passed ? '✓' : '✗'}`}</td>
        <td><div class="row-actions">
          ${['planned', 'failed'].includes(p.status) ? `<button class="btn btn-xs" data-act="page-draft" data-id="${p.id}" data-site="${site.id}">生成初稿</button>` : ''}
          ${p.status === 'review' ? `<button class="btn btn-xs btn-primary" data-act="page-review" data-id="${p.id}" data-site="${site.id}" data-action="approve">通过</button><button class="btn btn-xs btn-danger" data-act="page-review" data-id="${p.id}" data-site="${site.id}" data-action="reject">驳回</button>` : ''}
          ${['approved', 'published'].includes(p.status) ? `<a class="btn btn-xs" href="/api/sites/${site.id}/preview?page=${encodeURIComponent(p.path)}" target="_blank" rel="noopener">预览</a>` : ''}
        </div></td>
      </tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty"><strong>还没有页面大纲</strong>点击「AI 自主扩词」→「生成站点地图/大纲」</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>关键词簇（前 60）</h2><small>共 ${keywords.items.length} 个关键词 · 真实指标覆盖 ${Math.round((keywords.stats?.verifiedCoverage || 0) * 100)}%（verified ${keywords.stats?.bySource?.verified || 0} / GSC ${keywords.stats?.bySource?.gsc || 0} / AI 估算 ${keywords.stats?.bySource?.ai_estimate || 0} / 未验证 ${keywords.stats?.bySource?.unverified || 0}）</small></div>
      ${keywords.items.length ? `<div class="table-wrap"><table><thead><tr><th>关键词</th><th>簇</th><th>类型</th><th>意图</th><th>搜索量</th><th>难度</th><th>指标来源</th><th>状态</th></tr></thead><tbody>
      ${keywords.items.slice(0, 60).map((k) => `<tr><td>${esc(k.keyword)}</td><td class="sub">${esc(k.cluster)}</td><td>${badge(k.page_type, 'plain')}</td><td>${esc(k.intent)}</td><td>${k.volume || '—'}</td><td>${k.difficulty || '—'}</td><td>${badge(k.metrics_source || 'unverified', 'plain')}</td><td>${statusLabel(k.status)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有关键词，先执行扩词或导入真实词库</div>'}
    </div>`;
  $('#contentStatusFilter').addEventListener('change', (e) => { state.contentStatus = e.target.value; renderContent(); });
}

async function renderEvidence() {
  if (!state.sites.length) { $('#content').innerHTML = '<div class="empty"><strong>还没有站点</strong>先在「站点管理」新增站点</div>'; return; }
  if (!state.evidenceSiteId || !state.sites.some((s) => s.id === state.evidenceSiteId)) state.evidenceSiteId = state.sites[0].id;
  const site = state.sites.find((s) => s.id === state.evidenceSiteId);
  const [ev, fc, ov] = await Promise.all([
    api(`/api/sites/${site.id}/evidence`),
    api(`/api/sites/${site.id}/fact-check`),
    api('/api/evidence/overview')
  ]);
  const en = ev.entity;
  state.lastEvidence = ev.items;
  const certs = (en.cert_numbers || []).join('; ');
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><div class="toolbar-group">
      <span class="hint">当前站点</span>${sitePicker(site.id, 'evidence-site')}
      <button class="btn btn-sm btn-primary" data-act="evidence-new" data-id="${site.id}">+ 新增证据页</button>
      <button class="btn btn-sm" data-act="evidence-entity" data-id="${site.id}">编辑独立主体</button>
      <button class="btn btn-sm" data-act="fact-check-run" data-id="${site.id}">事实核验扫描</button>
    </div><small>全站证据页 ${ov.totalItems} 条 · 已建独立主体 ${ov.entityCount} 个</small></div>
    <div class="card-body"><div class="hint">E-E-A-T 证据必须来自真实主体与真实记录：系统不自动编造证书编号、客户名或检测数据。证据页按站点语种生成，写入 sitemap 并通过性能门禁；未录入证据时首页不显示证据链接。</div></div></div>
    <div class="card"><div class="card-head"><h2>独立公司主体</h2><small>每站独立主体，禁止多站共享同一套地址/电话/证书号</small></div>
      <div class="card-body"><div class="kv">
        <div><small>法定名称</small><strong>${esc(en.legal_name || '未填写')}</strong></div>
        <div><small>注册号</small><strong class="mono">${esc(en.registration_no || '未填写')}</strong></div>
        <div><small>地址</small><strong>${esc(en.address || '未填写')}</strong></div>
        <div><small>电话 / 邮箱</small><strong>${esc([en.phone, en.email].filter(Boolean).join(' · ') || '未填写')}</strong></div>
        <div><small>成立年份 / 工厂面积 / 员工</small><strong>${esc([en.year_established, en.factory_area, en.employees].filter(Boolean).join(' · ') || '未填写')}</strong></div>
        <div><small>认证编号</small><strong class="mono">${esc(certs || '未填写')}</strong></div>
      </div></div></div>
    <div class="card"><div class="card-head"><h2>证据页条目</h2><small>渲染路径：${esc((ev.paths || []).join('、') || '暂无')}</small></div>
      ${ev.items.length ? `<div class="table-wrap"><table><thead><tr><th>类型</th><th>标题</th><th>可核验事实</th><th>状态</th><th style="text-align:right">操作</th></tr></thead><tbody>
      ${ev.items.map((i) => `<tr>
        <td>${badge(ov.kinds[i.kind]?.zh || i.kind, 'plain')}</td>
        <td>${esc(i.title)}<div class="sub mono">${esc(i.slug)}</div></td>
        <td>${(i.facts || []).length} 条</td>
        <td>${statusLabel(i.status)}</td>
        <td><div class="row-actions">
          <button class="btn btn-xs" data-act="evidence-edit" data-id="${i.id}">编辑</button>
          <button class="btn btn-xs btn-danger" data-act="evidence-del" data-id="${i.id}">删除</button>
        </div></td>
      </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><strong>还没有证据页</strong>先填独立主体，再按工厂 / 质控 / 认证 / 案例 / 作者逐条录入真实事实</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>事实核验报告</h2><small>每 100 词至少 1 个可验证事实点；编造标准号/证书号/产品规格直接打回</small></div>
      ${fc.items.length ? `<div class="table-wrap"><table><thead><tr><th>页面</th><th>事实点</th><th>密度/100词</th><th>核验</th><th>提示</th></tr></thead><tbody>
      ${fc.items.slice(0, 40).map((r) => { const f = r.fact_check || {}; return `<tr>
        <td class="mono">${esc(r.path)}</td>
        <td>${f.factCount ?? '—'}</td>
        <td>${f.per100Words ?? '—'}</td>
        <td>${f.passed === undefined ? badge('pending', 'muted') : badge(f.passed ? 'ok' : 'bad')}</td>
        <td class="sub">${esc((f.warnings || []).join('；') || '通过')}</td>
      </tr>`; }).join('')}
      </tbody></table></div>` : '<div class="empty">尚无页面事实核验记录，点击「事实核验扫描」或重新生成初稿</div>'}
    </div>`;
}

function entityForm(siteId) {
  const en = state.lastEntity;
  if (!en) return toast('主体数据未加载，请刷新', 'err');
  modal(`独立公司主体 · ${state.sites.find((s) => s.id === siteId)?.domain || siteId}`, `
    <form id="entityForm"><div class="form-grid">
      <label>法定公司名<input class="input" name="legal_name" value="${esc(en.legal_name || '')}" placeholder="必须与证书/合同主体一致"></label>
      <label>注册号<input class="input" name="registration_no" value="${esc(en.registration_no || '')}"></label>
      <label>工厂/办公地址<input class="input" name="address" value="${esc(en.address || '')}"></label>
      <label>电话<input class="input" name="phone" value="${esc(en.phone || '')}"></label>
      <label>邮箱<input class="input" name="email" value="${esc(en.email || '')}"></label>
      <label>税号<input class="input" name="tax_id" value="${esc(en.tax_id || '')}"></label>
      <label>成立年份<input class="input" name="year_established" value="${esc(en.year_established || '')}"></label>
      <label>工厂面积<input class="input" name="factory_area" value="${esc(en.factory_area || '')}" placeholder="例如 12,000 m²"></label>
      <label>员工数<input class="input" name="employees" value="${esc(en.employees || '')}"></label>
      <label>出口市场<input class="input" name="export_markets" value="${esc(en.export_markets || '')}"></label>
    </div>
    <div class="field" style="margin-top:10px"><label>认证编号（分号分隔，仅填真实证书）</label>
      <textarea class="textarea" name="cert_numbers" rows="2" placeholder="ISO9001-2024-CN-00001; TUV-SGS-123456">${esc((en.cert_numbers || []).join('; '))}</textarea></div>
    </form>`, `<button class="btn btn-primary" data-act="save-entity" data-id="${esc(siteId)}">保存主体</button>`);
}

function evidenceForm(siteId, item = null) {
  const e = item || {};
  const kinds = { factory: '工厂与产能', quality: '质量控制', certification: '认证与合规', case_study: '客户案例', author: '团队与作者' };
  modal(`${e.id ? '编辑' : '新增'}证据页`, `
    <form id="evidenceForm"><div class="form-grid">
      <label>证据类型<select class="select" name="kind" required>${Object.entries(kinds).map(([k, v]) => `<option value="${k}" ${e.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label>Slug<input class="input" name="slug" value="${esc(e.slug || '')}" placeholder="留空按类型默认路径"></label>
      <label>标题 *<input class="input" name="title" required value="${esc(e.title || '')}"></label>
      <label>状态<select class="select" name="status"><option value="published" ${e.status !== 'draft' ? 'selected' : ''}>发布</option><option value="draft" ${e.status === 'draft' ? 'selected' : ''}>草稿</option></select></label>
    </div>
    <div class="field" style="margin-top:10px"><label>摘要</label><textarea class="textarea" name="summary" rows="2">${esc(e.summary || '')}</textarea></div>
    <div class="field" style="margin-top:10px"><label>正文（空行分段）</label><textarea class="textarea" name="body" rows="6">${esc(e.body || '')}</textarea></div>
    <div class="field" style="margin-top:10px"><label>可核验事实（每行：标签|数值或标准号|来源）</label>
      <textarea class="textarea" name="facts" rows="4" placeholder="Material|316L|Material Certificate&#10;Tolerance|±0.01 mm|Drawing Rev.B&#10;Standard|ISO 9001|Certificate No.xxx">${esc((e.facts || []).map((f) => [f.label, f.value, f.source].join('|')).join('\n'))}</textarea></div>
    </form>`, `<button class="btn btn-primary" data-act="save-evidence" data-id="${esc(siteId)}" data-evidence-id="${esc(e.id || '')}">保存证据页</button>`);
}

async function renderDesign() {
  const [overview, fps] = await Promise.all([api('/api/content/overview'), api('/api/fingerprints')]);
  const cards = [];
  for (const s of state.sites) {
    const [d, q] = await Promise.all([api(`/api/sites/${s.id}/design`), api(`/api/sites/${s.id}/quality`)]);
    const p = d.active;
    if (!p) continue;
    const c = p.components || {};
    const pal = p.palette || {};
    const a = q.audit;
    cards.push(`<div class="card account-card">
      <div class="account-top"><div><h3>${esc(s.domain)}</h3><p>${esc(p.name)}</p></div><div class="badges">${badge(a.pass ? 'ok' : 'failed')}</div></div>
      <div class="kv">
        <div><small>布局骨架</small><strong>${esc(c.skeleton || p.skeleton)}</strong></div>
        <div><small>类名前缀</small><strong class="mono">${esc(c.classPrefix)}</strong></div>
        <div><small>URL 形态</small><strong class="mono">${esc(c.urlStyle)}</strong></div>
        <div><small>导航 / Schema</small><strong>${esc(c.nav)} / ${esc(c.schema)}</strong></div>
        <div><small>组件顺序</small><strong class="mono" style="font-size:11px">${esc((c.order || []).join(' → '))}</strong></div>
        <div><small>指纹签名</small><strong class="mono">${esc(p.fingerprint?.signature || '—')}</strong></div>
      </div>
      <div class="toolbar-group" style="margin:10px 0">
        <span style="width:16px;height:16px;border-radius:50%;background:${esc(pal.primary || '#000')};display:inline-block"></span>
        <span style="width:16px;height:16px;border-radius:50%;background:${esc(pal.accent || '#000')};display:inline-block"></span>
        <span style="width:16px;height:16px;border-radius:50%;background:${esc(pal.bg || '#fff')};border:1px solid #ddd;display:inline-block"></span>
        <span class="hint">首页 ${a.homeBytes} B / 预算 13312 B · 关键 CSS ${a.cssBytes} B / 预算 4096 B · JS ${a.jsBytes} KB · 已发布 ${q.pages} 页</span>
      </div>
      ${a.violations.length ? `<div class="err-line">${a.violations.map(esc).join('；')}</div>` : '<div class="hint">性能门禁通过：0 阻塞 JS、无外部资源、内联关键 CSS</div>'}
      <div class="card-actions">
        <button class="btn btn-sm btn-primary" data-act="regen-design" data-id="${s.id}">重建独立外观</button>
        <a class="btn btn-sm" href="/api/sites/${s.id}/preview" target="_blank" rel="noopener">预览</a>
        <a class="btn btn-sm" href="/api/sites/${s.id}/quality" target="_blank" rel="noopener">体检数据</a>
      </div>
    </div>`);
  }
  $('#content').innerHTML = `
    <div class="callout">每站独立骨架：布局网格、DOM 组件顺序、类名前缀、导航层级、URL 形态、Schema 类型与配色互不共享；生成物不含平台注释与统一 meta generator。性能硬门禁：首页 HTML &lt; 13KB、关键 CSS 内联 &lt; 4KB、0 JS。</div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">独立外观站点</div><div class="kpi-value">${cards.length}</div></div>
      <div class="kpi"><div class="kpi-label">已采集指纹</div><div class="kpi-value">${fps.items.filter((x) => x.scope).length || fps.items.length}</div></div>
      <div class="kpi"><div class="kpi-label">全站已发布页面</div><div class="kpi-value">${overview.totals.published}</div></div>
    </div>
    <div class="account-grid">${cards.join('') || '<div class="empty">还没有站点</div>'}</div>`;
}

async function renderAssets() {
  const o = await api('/api/assets/overview');
  const inv = o.inventory;
  const cross = o.crossSite;
  const docCounts = {};
  await Promise.all(o.sites.map(async (s) => {
    try { const d = await api(`/api/sites/${encodeURIComponent(s.siteId)}/documents`); docCounts[s.siteId] = d.items.length; } catch { docCounts[s.siteId] = 0; }
  }));
  const rows = o.sites.map((s) => {
    const checks = (s.checks || []).map((c) => `<span class="badge ${c.ok ? 'good' : 'bad'}" title="${esc(c.detail)}">${esc(c.name)}</span>`).join(' ');
    const files = ['entity', 'evidence', 'products', 'photos', 'keywords', 'backlinks']
      .map((k) => `<span class="badge ${s[k] ? 'good' : 'plain'}">${k}${k === 'photos' && s.photoCount ? `(${s.photoCount})` : ''}</span>`).join(' ');
    return `<tr><td><strong>${esc(s.domain)}</strong></td><td>${checks}</td><td>${files}</td><td>${s.passed ? badge('就绪', 'good') : badge('未就绪', 'bad')}</td>
      <td><button class="btn btn-xs btn-primary" data-act="asset-import" data-id="${esc(s.siteId)}">从 private/ 导入</button>
      <button class="btn btn-xs" data-act="doc-manage" data-id="${esc(s.siteId)}">上传资料 (${docCounts[s.siteId] || 0})</button></td></tr>`;
  }).join('');
  const risks = cross.risks || [];
  $('#content').innerHTML = `
    <div class="kpis">
      <div class="kpi ${inv.exists ? 'good' : 'bad'}"><div class="kpi-label">private/ 目录</div><div class="kpi-value">${inv.exists ? `${inv.totalFiles} 文件` : '缺失'}</div><div class="kpi-sub">${esc(inv.privateDir)}</div></div>
      <div class="kpi"><div class="kpi-label">资产齐全站点</div><div class="kpi-value">${inv.completeSites}/${o.sites.length}</div><div class="kpi-sub">主体+证据+产品+实拍图+词库</div></div>
      <div class="kpi ${cross.passed ? 'good' : 'bad'}"><div class="kpi-label">跨站深度复用冲突</div><div class="kpi-value">${cross.criticalCount ?? cross.violations.length}</div><div class="kpi-sub">严重 ${cross.criticalCount || 0} · 风险 ${cross.warningCount || 0} · ${cross.totalDocuments || 0} 份资料 / ${cross.totalImages || 0} 张图</div></div>
    </div>
    ${risks.length ? `<div class="card"><div class="card-head"><h2>跨站 E-E-A-T 深度关联审计</h2><small>覆盖主体、证照、证据/资料正文、产品 SKU 与规格、图片 phash、设计骨架与话术 5-gram 相似度</small></div><div class="table-wrap"><table><thead><tr><th>级别</th><th>维度</th><th>字段</th><th>值</th><th>站点 A</th><th>站点 B</th></tr></thead><tbody>${risks.slice(0, 80).map((v) => `<tr><td>${badge(v.level, v.level === 'critical' ? 'bad' : 'plain')}</td><td>${esc(v.dimension)}</td><td>${esc(v.field)}</td><td>${esc(v.value)}</td><td><code>${esc(v.siteA)}</code></td><td><code>${esc(v.siteB)}</code></td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="card"><div class="card-head"><h2>每站真实资产就绪度</h2><small>门槛：实测确认词 ≥10 · 已接入 GSC · 独立主体 · 产品主数据 · 已发布证据；资料可后台直接上传</small></div>
      ${rows ? `<div class="table-wrap"><table><thead><tr><th>域名</th><th>业务就绪</th><th>private/sites/&lt;domain&gt;/</th><th>结论</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">还没有站点</div>'}
    </div>`;
}

async function docManageForm(siteId) {
  const d = await api(`/api/sites/${encodeURIComponent(siteId)}/documents`);
  const site = state.sites.find((s) => s.id === siteId);
  modal(`人工上传资料 · ${esc(site?.domain || siteId)}`, `
    <div class="card"><div class="card-head"><h2>已上传资料（${d.items.length}）</h2></div>
      ${d.items.length ? `<div class="table-wrap"><table><thead><tr><th>标题</th><th>类别</th><th>事实数</th><th>文件</th><th>操作</th></tr></thead><tbody>
      ${d.items.map((x) => `<tr><td>${esc(x.title)}</td><td>${badge(x.category, 'plain')}</td><td>${x.facts}</td><td class="sub">${esc(x.file_name || '手动粘贴')}</td><td><button class="btn btn-xs" data-act="doc-delete" data-id="${esc(x.id)}" data-site="${esc(siteId)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">尚未上传资料；上传规格表、案例、FAQ、认证说明后，内容引擎将按主题匹配事实与段落</div>'}
    </div>
    <form id="docUploadForm" data-site-id="${esc(siteId)}" class="form-grid">
      <div class="field-row">
        <div class="field"><label>选择文件（txt / md / csv / json）</label><input type="file" id="docUploadFile" class="input" accept=".txt,.md,.csv,.json"></div>
        <div class="field"><label>资料类别</label><select class="select" name="category">${(d.categories || []).map((c) => `<option value="${c}">${c}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>标题</label><input class="input" name="title" placeholder="例如：2026 产品规格与公差表"></div>
      <div class="field"><label>资料正文（可直接粘贴或由文件自动填入）</label><textarea class="textarea" name="text" id="docUploadText" rows="9" placeholder="Tolerance: +/-0.02 mm&#10;Test Pressure: 16 MPa&#10;&#10;此处可粘贴完整技术说明、选型指南或案例段落..."></textarea></div>
      <div class="hint">系统自动抽取「字段: 值」及含实测数值/标准号的事实，对账准入白名单并按页面主题分配，不生成任何虚构参数。</div>
    </form>`, `<button class="btn" data-act="close-modal">关闭</button><button class="btn btn-primary" data-act="save-doc-upload">上传并入库</button>`, true);
  const file = $('#docUploadFile');
  if (file) file.addEventListener('change', async () => {
    if (!file.files?.[0]) return;
    const name = file.files[0].name;
    $('#docUploadText').value = await file.files[0].text();
    const titleInput = $('#docUploadForm [name="title"]');
    if (titleInput && !titleInput.value.trim()) titleInput.value = name.replace(/\.[^.]+$/, '');
    $('#docUploadForm [name="category"]').value = /spec|param|规格/i.test(name) ? 'spec' : /faq/i.test(name) ? 'faq' : /case|案例/i.test(name) ? 'case' : /cert|认证/i.test(name) ? 'certification' : 'general';
  });
}

async function renderGrowth() {
  const [readiness, sites] = await Promise.all([api('/api/growth/readiness'), state.sites.length ? Promise.resolve(state.sites) : api('/api/sites').then((r) => r.items)]);
  if (!state.growthSiteId || !sites.some((s) => s.id === state.growthSiteId)) state.growthSiteId = sites[0]?.id || '';
  const siteId = state.growthSiteId;
  const ov = siteId ? await api(`/api/growth/overview?siteId=${encodeURIComponent(siteId)}&windowDays=30`) : null;
  const cov = ov?.gsc?.indexCoverage || {};
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><h2>10 站 GSC 接入与真实数据就绪度</h2>
      <small>OAuth ${readiness.credentials.configured ? '已配置' : '未配置'} · 已接入 ${readiness.sites.filter((s) => s.connected).length}/${readiness.sites.length} 站 · 禁止默认假数据</small></div>
      ${readiness.sites.length ? `<div class="table-wrap"><table><thead><tr><th>域名</th><th>GSC 资源</th><th>接入状态</th><th>最近同步</th><th>曝光</th><th>点击</th><th>操作</th></tr></thead><tbody>
      ${readiness.sites.map((s) => `<tr><td class="mono">${esc(s.domain)}</td><td>${esc(s.gscSiteUrl || '—')}</td><td>${badge(s.connected ? '已接入' : '未接入', s.connected ? 'good' : 'bad')}</td><td>${esc(s.lastSyncAt || '—')}</td><td>${s.lastImpressions || '—'}</td><td>${s.lastClicks || '—'}</td><td><button class="btn btn-xs" data-act="growth-sync" data-site="${esc(s.id)}">同步 GSC</button> <button class="btn btn-xs" data-act="growth-goto-kw" data-site="${esc(s.id)}">导入真实词库</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无站点</div>'}
    </div>
    ${siteId ? `
    <div class="card"><div class="card-head"><div class="toolbar-group"><span class="hint">当前分析站点</span>${sitePicker(siteId, 'growth-site')}
      <button class="btn btn-sm btn-primary" data-act="growth-sync" data-site="${esc(siteId)}">同步查询/索引/抓取</button>
      <button class="btn btn-sm" data-act="growth-apply" data-site="${esc(siteId)}">诊断生成优化任务</button></div></div>
      <div class="kpis">
        <div class="kpi"><div class="kpi-label">索引覆盖率</div><div class="kpi-value">${cov.coveragePct || 0}%</div><div class="kpi-sub">${cov.indexed || 0} / ${cov.submitted || 0} 已提交</div></div>
        <div class="kpi ${cov.crawlErrorsError || cov.sitemapError ? 'bad' : ''}"><div class="kpi-label">抓取错误</div><div class="kpi-value">${cov.crawlErrors === null ? '不可用' : (cov.crawlErrors || 0)}</div><div class="kpi-sub">${cov.crawlErrorsError ? esc(cov.crawlErrorsError) : (cov.queryTruncated ? 'GSC 查询已截断，请缩短窗口' : '接口正常')}</div></div>
        <div class="kpi"><div class="kpi-label">已发布页面</div><div class="kpi-value">${cov.publishedPages || 0}</div></div>
        <div class="kpi"><div class="kpi-label">有效外链</div><div class="kpi-value">${ov.backlinks.byStatus.live || 0}</div><div class="kpi-sub">手动 ${ov.backlinks.byKind.manual} · 交换 ${ov.backlinks.byKind.exchange}</div></div>
        <div class="kpi ${ov.decay.total ? 'bad' : ''}"><div class="kpi-label">内容衰减页</div><div class="kpi-value">${ov.decay.total}</div></div>
      </div>
    </div>
    <div class="card"><div class="card-head"><h2>排名追踪</h2><button class="btn btn-xs btn-primary" data-act="growth-add-kw" data-site="${esc(siteId)}">+ 追踪关键词</button></div>
      ${ov.rank.items.length ? `<div class="table-wrap"><table><thead><tr><th>关键词</th><th>当前排名</th><th>目标排名</th><th>曝光</th><th>点击</th></tr></thead><tbody>
      ${ov.rank.items.map((r) => `<tr><td>${esc(r.keyword)}</td><td>${r.current_position ?? '—'}</td><td>${r.target_position}</td><td>${r.impressions}</td><td>${r.clicks}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">尚未追踪关键词；请先在 GSC 同步后添加目标词</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>外链建设（手动制作 / 友情链接交换）</h2><button class="btn btn-xs btn-primary" data-act="growth-add-link" data-site="${esc(siteId)}">+ 登记外链</button><small>AI 自动化外链工具仅预留接口，未接入前禁止标记 ai_auto</small></div>
      ${ov.backlinks.items.length ? `<div class="table-wrap"><table><thead><tr><th>来源页</th><th>目标页</th><th>锚文本</th><th>类型</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${ov.backlinks.items.map((b) => `<tr><td class="mono">${esc(b.source_url)}</td><td class="mono">${esc(b.target_path)}</td><td>${esc(b.anchor || '—')}</td><td>${badge(b.kind, 'plain')}</td><td>${statusLabel(b.status)}</td><td><select class="select input-sm" data-act="growth-link-status" data-site="${esc(siteId)}" data-id="${esc(b.id)}">${['planned','requested','live','lost','rejected'].map((x) => `<option value="${x}" ${b.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无外链记录；手动制作或交换友情链接后在此登记</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>内容衰减复盘（近 30 天环比）</h2></div>
      ${ov.decay.items.length ? `<div class="table-wrap"><table><thead><tr><th>页面</th><th>上期曝光</th><th>本期曝光</th><th>降幅</th><th>建议动作</th></tr></thead><tbody>
      ${ov.decay.items.slice(0, 40).map((d) => `<tr><td class="mono">${esc(d.page_path)}</td><td>${d.prevImpressions}</td><td>${d.impressions}</td><td>-${Math.round(d.drop * 100)}%</td><td>${badge(d.advice, 'plain')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">GSC 数据足够后自动输出衰减页面</div>'}
    </div>` : ''}`;
  const sel = $('#growthSiteSelect');
  if (sel) sel.addEventListener('change', (e) => { state.growthSiteId = e.target.value; renderGrowth(); });
  document.querySelectorAll('[data-act="growth-link-status"]').forEach((el) => el.addEventListener('change', async (e) => {
    await api(`/api/growth/backlinks/${encodeURIComponent(el.dataset.id)}`, { method: 'PATCH', body: { siteId: el.dataset.site, status: e.target.value } });
    toast('外链状态已更新', 'ok');
    return renderGrowth();
  }));
}

async function renderGsc() {
  if (!state.sites.length) { $('#content').innerHTML = '<div class="empty">还没有站点</div>'; return; }
  if (!state.gscSiteId) state.gscSiteId = state.sites[0].id;
  const [d, ov] = await Promise.all([
    api(`/api/sites/${state.gscSiteId}/gsc?windowDays=${state.gscWindow}`),
    api(`/api/gsc/overview?windowDays=${state.gscWindow}`)
  ]);
  const s = d.summary;
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><div class="toolbar-group">
      ${sitePicker(state.gscSiteId, 'gsc-site')}
      <select class="select input-sm" id="gscWindow">
        ${[7, 30, 90].map((n) => `<option value="${n}" ${state.gscWindow === n ? 'selected' : ''}>近 ${n} 天</option>`).join('')}
      </select>
      <button class="btn btn-sm btn-primary" data-act="gsc-import" data-id="${state.gscSiteId}">导入 GSC 数据</button>
      <button class="btn btn-sm" data-act="gsc-sync">自动拉取全部</button>
      <button class="btn btn-sm" data-act="gsc-oauth">配置 OAuth 自动拉取</button>
    </div><small>数据来自 Google Search Console API 或导出 CSV</small></div></div>
    <div class="callout">目标进度（单站 50 万曝光 / 5000 点击）：当前头部站 <strong>${esc(ov.total.topSiteImpressions ? ov.sites[0]?.domain || '—' : '暂无数据')}</strong> 曝光 ${ov.total.topSiteImpressions.toLocaleString()} / 500,000（${ov.total.topSiteProgress}%），点击 ${ov.sites[0]?.clicks?.toLocaleString() || 0} / 5,000（${ov.sites[0]?.clickProgress || 0}%）。GSC 凭据：${ov.credentials.configured ? `已配置 · 最近同步 ${fmt(ov.credentials.lastSyncAt)}` : '未配置，可先手动导入 CSV'}。</div>
    <div class="kpis">
      <div class="kpi accent"><div class="kpi-label">当前站曝光</div><div class="kpi-value">${s.impressions.toLocaleString()}</div><div class="kpi-sub">目标 500,000 · ${(s.impressions / 500000 * 100).toFixed(2)}%</div></div>
      <div class="kpi good"><div class="kpi-label">当前站点击</div><div class="kpi-value">${s.clicks.toLocaleString()}</div><div class="kpi-sub">目标 5,000 · CTR ${(s.ctr * 100).toFixed(2)}%</div></div>
      <div class="kpi"><div class="kpi-label">站群总曝光</div><div class="kpi-value">${ov.total.impressions.toLocaleString()}</div><div class="kpi-sub">${ov.total.sitesWithData} 个站有数据</div></div>
      <div class="kpi ${s.actionCount ? 'bad' : ''}"><div class="kpi-label">优化动作</div><div class="kpi-value">${s.actionCount}</div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h2>关键词簇聚合</h2><small>按页面组回推内容投入</small></div>
        ${d.clusters.length ? `<div class="table-wrap"><table><thead><tr><th>簇</th><th>页数</th><th>曝光</th><th>点击</th><th>均排名</th></tr></thead><tbody>
        ${d.clusters.slice(0, 20).map((c) => `<tr><td>${esc(c.cluster)}</td><td>${c.pages}</td><td>${c.impressions}</td><td>${c.clicks}</td><td>${c.avgPosition}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">暂无 GSC 数据</div>'}
      </div>
      <div class="card"><div class="card-head"><h2>全站效果概览</h2><small>按站点汇总</small></div>
        ${ov.items.length ? `<div class="table-wrap"><table><thead><tr><th>站点</th><th>曝光</th><th>点击</th><th>CTR</th></tr></thead><tbody>
        ${ov.items.map((x) => `<tr><td class="domain">${esc(x.domain)}</td><td>${x.impressions}</td><td>${x.clicks}</td><td>${(x.ctr * 100).toFixed(2)}%</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">暂无数据</div>'}
      </div>
    </div>
    <div class="card"><div class="card-head"><h2>自动诊断与优化建议</h2><small>有曝光无点击 → 改标题 · 有排名无曝光 → 扩词 · 零收录 → 重建</small></div>
      ${d.actions.length ? `<div class="table-wrap"><table><thead><tr><th>优先级</th><th>页面</th><th>动作</th><th>曝光</th><th>点击</th><th>CTR</th><th>建议</th></tr></thead><tbody>
      ${d.actions.slice(0, 40).map((a) => `<tr><td>${a.priority}</td><td class="mono">${esc(a.page_path)}</td><td>${badge(a.type, 'plain')}</td><td>${a.impressions}</td><td>${a.clicks}</td><td>${(a.ctr * 100).toFixed(2)}%</td><td class="sub">${esc(a.advice)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无诊断动作，导入 GSC 数据后自动生成</div>'}
    </div>`;
  $('#gscWindow').addEventListener('change', (e) => { state.gscWindow = Number(e.target.value); renderGsc(); });
}

const LEAD_STATUSES = [['new', '新线索'], ['contacted', '已联系'], ['qualified', '已确认资质'], ['closed', '已关闭'], ['spam', '垃圾']];

async function renderLeads() {
  const f = state.leads;
  const qs = new URLSearchParams();
  for (const k of ['status', 'siteId', 'q', 'from', 'to', 'limit', 'offset']) if (f[k]) qs.set(k, f[k]);
  const [ov, list, mail] = await Promise.all([
    api('/api/leads/overview?windowDays=30'),
    api(`/api/leads?${qs.toString()}`),
    api('/api/leads/mail-config')
  ]);
  const t = ov.totals;
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><h2>公网表单接收地址与邮件投递</h2><small>全站静态表单直连，0 JS · 原生 POST · 按域名投递到 sales@&lt;domain&gt;</small>
      <button class="btn btn-sm btn-primary" data-act="mail-config">邮件投递设置</button></div><div class="card-body">
      <div class="hint" style="margin-bottom:9px">邮件通道：<strong>${esc(mail.config.mode)}</strong> · 统一抄送：${esc(mail.config.ccEmail || '未设置')} · 每站收件箱：${mail.recipients.slice(0, 3).map((r) => `<code>${esc(r.email)}</code>`).join('、')}${mail.recipients.length > 3 ? ` 等 ${mail.recipients.length} 站` : ''}</div>
      <div class="toolbar-group" style="flex-wrap:nowrap">
        <input class="input" id="leadEndpoint" style="flex:1;min-width:260px" value="${esc(ov.endpoint)}" placeholder="https://leads.your-domain.com/api/leads/capture">
        <button class="btn btn-sm btn-primary" data-act="save-lead-endpoint">保存地址</button>
      </div>
      <div class="hint" style="margin-top:9px">设置指向本控制台公网 HTTPS 地址（须前置 HTTPS 与防火墙）。保存后重新部署站点，所有页面询盘表单自动把域名、页面路径、公司、姓名、邮箱、电话与需求提交到这里；蜜罐字段 <code>website</code> 用于反垃圾，重复提交 10 分钟内自动去重。</div>
    </div></div>
    <div class="kpis">
      <div class="kpi accent"><div class="kpi-label">待跟进新线索</div><div class="kpi-value">${ov.stats.newCount}</div><div class="kpi-sub">累计 ${ov.stats.total} 条 · 近 7 日 ${ov.stats.last7Days}</div></div>
      <div class="kpi good"><div class="kpi-label">已确认资质</div><div class="kpi-value">${ov.stats.byStatus.qualified}</div><div class="kpi-sub">有效率 ${ov.stats.qualifiedRate}%</div></div>
      <div class="kpi"><div class="kpi-label">近 30 日有效线索</div><div class="kpi-value">${t.leads - t.spam}</div><div class="kpi-sub">垃圾拦截 ${t.spam} 条</div></div>
      <div class="kpi"><div class="kpi-label">每千次点击获客</div><div class="kpi-value">${t.leadsPer1kClicks}</div><div class="kpi-sub">${t.clicks.toLocaleString()} 次点击 · ${t.impressions.toLocaleString()} 曝光</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>线索列表</h2><small>共 ${list.total} 条 · 当前显示 ${list.items.length} 条</small></div>
      <div class="card-body"><div class="toolbar-group" style="flex-wrap:wrap">
        <select class="select input-sm" id="leadStatus">
          <option value="">全部状态</option>
          ${LEAD_STATUSES.map(([v, l]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${l} (${ov.stats.byStatus[v]})</option>`).join('')}
        </select>
        <select class="select input-sm" id="leadSite">
          <option value="">全部站点</option>
          ${state.sites.map((s) => `<option value="${s.id}" ${f.siteId === s.id ? 'selected' : ''}>${esc(s.domain)}</option>`).join('')}
        </select>
        <input class="input input-sm" id="leadQ" value="${esc(f.q)}" placeholder="搜索公司 / 邮箱 / 需求 / 页面" style="min-width:210px">
        <input class="input input-sm" type="date" id="leadFrom" value="${esc(f.from)}">
        <input class="input input-sm" type="date" id="leadTo" value="${esc(f.to)}">
        <button class="btn btn-sm btn-primary" data-act="lead-filter">筛选</button>
        <button class="btn btn-sm" data-act="lead-filter-reset">重置</button>
        <span style="flex:1"></span>
        <select class="select input-sm" id="leadBatchStatus">${LEAD_STATUSES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <button class="btn btn-sm" data-act="lead-batch">批量改状态</button>
      </div></div>
      ${list.items.length ? `<div class="table-wrap"><table><thead><tr>
        <th style="width:32px"><input type="checkbox" class="checkbox" id="leadCheckAll"></th>
        <th>时间</th><th>域名 / 页面</th><th>状态</th><th>联系人</th><th>需求</th><th>跟进备注</th><th style="width:150px">操作</th>
      </tr></thead><tbody>
        ${list.items.map((r) => `<tr data-lead-row>
          <td><input type="checkbox" class="checkbox lead-check" value="${esc(r.id)}"></td>
          <td class="sub">${fmt(r.created_at)}</td>
          <td><div class="domain">${esc(r.domain)}</div><div class="mono sub">${esc(r.page_path)}</div></td>
          <td>${badge(r.status)}</td>
          <td><strong>${esc(r.company || r.name || '—')}</strong><div class="sub">${esc([r.name, r.email, r.phone].filter(Boolean).join(' · ') || '—')}</div></td>
          <td class="sub" style="max-width:260px">${esc((r.message || '—').slice(0, 160))}</td>
          <td><input class="input input-sm" style="width:160px" data-lead-note value="${esc(r.note || '')}" placeholder="跟进备注"></td>
          <td><div class="row-actions">
            <select class="select input-sm" data-lead-status>${LEAD_STATUSES.map(([v, l]) => `<option value="${v}" ${r.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <button class="btn btn-xs btn-primary" data-act="lead-save" data-id="${esc(r.id)}">保存</button>
            <button class="btn btn-xs btn-danger" data-act="lead-del" data-id="${esc(r.id)}">删</button>
          </div></td>
        </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><strong>还没有线索</strong>配置公网接收地址并重新部署站点，或在右上角模拟提交一条</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>站点维度效果统计</h2><small>近 30 天 GSC 曝光/点击 × 线索转化，定位高流量低转化站点</small></div>
      ${ov.bySite.length ? `<div class="table-wrap"><table><thead><tr>
        <th>站点</th><th>曝光</th><th>点击</th><th>CTR</th><th>有效线索</th><th>新线索</th><th>已确认</th><th>每千点击线索</th>
      </tr></thead><tbody>
        ${ov.bySite.map((s) => `<tr>
          <td class="domain">${esc(s.domain)}</td><td>${s.impressions.toLocaleString()}</td><td>${s.clicks.toLocaleString()}</td>
          <td>${(s.ctr * 100).toFixed(2)}%</td><td><strong>${s.leads - s.spam}</strong></td><td>${s.new_leads}</td>
          <td>${s.qualified}</td><td>${s.leadsPer1kClicks}</td>
        </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无站点</div>'}
    </div>
    ${ov.trend.length ? `<div class="card"><div class="card-head"><h2>线索趋势</h2><small>按日统计有效线索</small></div><div class="card-body">
      ${ov.trend.map((d) => `<div class="bar-row"><div class="bar-name">${esc(d.date)}</div><div class="bar-track"><div class="bar-fill" style="width:${Math.round(d.valid / Math.max(1, ...ov.trend.map((x) => x.valid)) * 100)}%"></div></div><div class="bar-num">${d.valid} 条</div></div>`).join('')}
    </div></div>` : ''}`;
  $('#leadCheckAll')?.addEventListener('change', (e) => {
    document.querySelectorAll('.lead-check').forEach((c) => { c.checked = e.target.checked; });
  });
}

async function renderAi() {
  const r = await api('/api/ai/providers');
  state.aiProviders = r.items;
  state.aiRoutes = r.routes;
  const routeLabels = { expand: '扩词（文本）', outline: '页面大纲（文本）', draft: '逐页初稿（文本）', qa: '质量审核（文本）', image: '产品图片处理（图片）' };
  $('#content').innerHTML = `
    <div class="callout">文本模型：${r.configured ? '已配置可用 Key，内容工厂调用真实 AI' : '未配置 Key，自动使用本地确定性引擎'} · 图片模型：${r.imageConfigured ? '已配置可用 Key，配方启用 AI 增强后用于产品图片处理' : '未配置 Key，产品图片走确定性 sharp 配方'}。任意模型（含预设）均可删除；API Key 使用 AES-256-GCM 加密存储，前端仅显示掩码。</div>
    <div class="card"><div class="card-head"><h2>任务路由</h2><small>文本任务仅可选文本模型，产品图片处理仅可选图片模型；留空则使用同类默认模型</small></div><div class="card-body">
      <div class="toolbar-group" style="flex-wrap:wrap">
        ${Object.keys(routeLabels).map((k) => {
          const expected = k === 'image' ? 'image' : 'text';
          const opts = r.items.filter((p) => (p.kind || 'text') === expected);
          return `<div class="field" style="min-width:180px"><label>${routeLabels[k]}</label>
          <select class="select input-sm" data-act="ai-route" data-route="${k}" id="route_${k}">
            <option value="">跟随同类默认</option>
            ${opts.map((p) => `<option value="${p.id}" ${state.aiRoutes[k] === p.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.model || '未设模型')})</option>`).join('')}
          </select></div>`;
        }).join('')}
      </div>
    </div></div>
    <div class="account-grid">${r.items.map((p) => `<div class="card account-card">
      <div class="account-top"><div><h3>${esc(p.name)} ${p.is_default ? badge('ok', 'plain') : ''}</h3><p>${p.kind === 'image' ? '<span class="badge info">图片模型</span>' : '<span class="badge ok">文本模型</span>'} · ${esc(p.vendor)} · ${esc(p.model || '未设模型')}</p></div>${badge(p.status)}</div>
      <div class="kv">
        <div><small>Base URL</small><strong class="mono" style="font-size:11px">${esc(p.base_url || '—')}</strong></div>
        <div><small>API Key</small><strong class="mono">${p.has_key ? esc(p.key_masked) : '未配置'}</strong></div>
        <div><small>最近测试</small><strong>${fmt(p.last_test_at)}</strong></div>
      </div>
      ${p.last_error ? `<div class="err-line">${esc(p.last_error)}</div>` : ''}
      <div class="card-actions">
        <button class="btn btn-sm btn-primary" data-act="ai-edit" data-id="${p.id}">配置</button>
        <button class="btn btn-sm" data-act="ai-test" data-id="${p.id}">测试连接</button>
        <button class="btn btn-sm btn-danger" data-act="ai-del" data-id="${p.id}">删除</button>
      </div>
    </div>`).join('')}</div>`;
  document.querySelectorAll('[data-act="ai-route"]').forEach((el) => el.addEventListener('change', async (e) => {
    try { await api('/api/ai/routes', { method: 'PATCH', body: { routes: { [e.target.dataset.route]: e.target.value } } }); toast('路由已保存', 'ok'); }
    catch (err) { toast(err.message, 'err'); }
  }));
}

function aiProviderForm(provider = null) {
  const p = provider || {};
  const kind = p.kind || 'text';
  modal(p.id ? `配置 AI 模型 · ${p.name}` : '新增 AI 模型', `
    <form id="aiForm" class="form-grid">
      <div class="field-row">
        <div class="field"><label>名称 *</label><input class="input" name="name" required value="${esc(p.name || '')}" placeholder="例如：DeepSeek / 豆包 Seedream"></div>
        <div class="field"><label>模型类型</label><select class="select" name="kind">
          <option value="text" ${kind === 'text' ? 'selected' : ''}>文本模型（扩词 / 初稿 / 质检）</option>
          <option value="image" ${kind === 'image' ? 'selected' : ''}>图片模型（产品图片处理）</option>
        </select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>协议</label><select class="select" name="vendor">
          <option value="openai-compatible" ${p.vendor !== 'anthropic' ? 'selected' : ''}>OpenAI 兼容（含 images/generations、images/edits）</option>
          <option value="anthropic" ${p.vendor === 'anthropic' ? 'selected' : ''}>Anthropic Messages（仅文本）</option>
        </select></div>
        <div class="field"><label>API Key</label><input class="input" name="apiKey" type="password" placeholder="${p.has_key ? '留空保持当前 Key（' + esc(p.key_masked) + '）' : '粘贴 API Key'}"></div>
      </div>
      <div class="field"><label>Base URL</label><input class="input" name="baseUrl" value="${esc(p.base_url || '')}" placeholder="https://api.openai.com/v1"></div>
      <div class="field"><label>模型名</label><input class="input" name="model" value="${esc(p.model || '')}" placeholder="${kind === 'image' ? 'gpt-image-1 / doubao-seedream-3-0-t2i-250415' : 'deepseek-chat'}"></div>
      <label class="radio-card" style="display:flex;gap:10px;align-items:center"><input type="checkbox" name="isDefault" ${p.is_default ? 'checked' : ''}><span><strong>设为同类默认模型</strong><br><small>该类型下未单独指定路由的任务走默认</small></span></label>
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-ai" data-id="${p.id || ''}">保存</button>`);
}

function gscImportForm(siteId) {
  modal('导入 GSC 数据', `
    <form id="gscForm" class="form-grid">
      <div class="hint">粘贴 Google Search Console 导出的 CSV（需包含 Date、Page、Impressions、Clicks、Position 列），或直接粘贴 JSON 数组。</div>
      <div class="field"><label>数据内容 *</label><textarea class="textarea" name="raw" rows="10" required placeholder="Date,Page,Impressions,Clicks,CTR,Position&#10;2026-12-20,https://example.com/,1200,24,2%,8.4"></textarea></div>
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-gsc" data-id="${siteId}">导入并诊断</button>`);
}

function gscOAuthForm() {
  modal('配置 GSC OAuth 自动拉取', `
    <form id="gscOAuthForm" class="form-grid">
      <div class="hint">在 Google Cloud Console 启用 Search Console API，创建 OAuth 2.0 客户端并获取 Refresh Token（需 Webmasters.Readonly 权限）。凭据 AES-256-GCM 加密存储，仅显示掩码。</div>
      <div class="field"><label>Client ID *</label><input class="input" name="clientId" required placeholder="xxx.apps.googleusercontent.com"></div>
      <div class="field"><label>Client Secret *</label><input class="input" name="clientSecret" type="password" required></div>
      <div class="field"><label>Refresh Token *</label><input class="input" name="refreshToken" type="password" required></div>
      <div class="field"><label>默认 GSC 属性（可选）</label><input class="input" name="siteUrl" placeholder="sc-domain:example.com 或 https://example.com/"><small>留空则按 sc-domain:根域名 自动推导；单站点可在站点配置中填 gscSiteUrl 覆盖</small></div>
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-gsc-oauth">保存凭据</button>`);
}

function parseGscRows(raw) {
  const text = String(raw || '').trim();
  if (text.startsWith('[')) return JSON.parse(text);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const head = lines[0].split(',').map((x) => x.trim().replace(/^"|"$/g, '').toLowerCase());
  return lines.slice(1).map((line) => {
    const cells = line.match(/("([^"]|"")*"|[^,])+/g)?.map((x) => x.trim().replace(/^"|"$/g, '')) || line.split(',');
    const row = {};
    head.forEach((h, i) => { row[h] = cells[i] || ''; });
    return {
      date: row.date,
      page_path: (row.page || row.page_path || '/').replace(/^https?:\/\/[^/]+/, ''),
      impressions: Number(row.impressions || 0),
      clicks: Number(row.clicks || 0),
      ctr: Number(String(row.ctr || '0').replace('%', '')) / (String(row.ctr || '').includes('%') ? 100 : 1),
      position: Number(row.position || 0)
    };
  });
}

async function renderTasks() {
  const t = await api('/api/tasks?limit=100');
  const s = t.stats;
  $('#content').innerHTML = `
    <div class="kpis">
      <div class="kpi accent"><div class="kpi-label">排队中</div><div class="kpi-value">${s.queued}</div><div class="kpi-sub">等待 worker 领取</div></div>
      <div class="kpi"><div class="kpi-label">执行中</div><div class="kpi-value">${s.running}</div><div class="kpi-sub">单账户并发上限 2</div></div>
      <div class="kpi ${s.retrying ? 'bad' : 'good'}"><div class="kpi-label">等待重试</div><div class="kpi-value">${s.retrying}</div><div class="kpi-sub">指数退避，最长 10 分钟</div></div>
      <div class="kpi good"><div class="kpi-label">已完成</div><div class="kpi-value">${s.success}</div></div>
      <div class="kpi ${s.failed ? 'bad' : ''}"><div class="kpi-label">失败</div><div class="kpi-value">${s.failed}</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>任务列表</h2><small>服务重启后自动恢复僵死任务</small></div>
      ${t.items.length ? `<div class="table-wrap"><table><thead><tr><th>创建时间</th><th>类型</th><th>站点</th><th>账户</th><th>状态</th><th>尝试</th><th>下次执行</th><th>错误信息</th><th style="text-align:right">操作</th></tr></thead><tbody>
      ${t.items.map((x) => `<tr>
        <td class="sub">${fmt(x.created_at)}</td>
        <td class="mono">${esc(x.type)}</td>
        <td>${esc(state.sites.find((y) => y.id === x.site_id)?.domain || x.site_id || '—')}</td>
        <td>${esc(state.accounts.find((y) => y.id === x.account_id)?.name || x.account_id || '—')}</td>
        <td>${badge(x.status)}</td>
        <td>${x.attempts}/${x.max_attempts}</td>
        <td class="sub">${['queued','retrying'].includes(x.status) ? fmt(x.run_after) : '—'}</td>
        <td class="sub" style="max-width:260px;word-break:break-all">${esc(x.error || '—')}</td>
        <td><div class="row-actions">
          ${['failed','canceled'].includes(x.status) ? `<button class="btn btn-xs btn-primary" data-act="retry-task" data-id="${x.id}">重试</button>` : ''}
          ${['queued','retrying'].includes(x.status) ? `<button class="btn btn-xs" data-act="cancel-task" data-id="${x.id}">取消</button>` : ''}
        </div></td>
      </tr>`).join('')}
      </tbody></table></div>` : '<div class="empty"><strong>暂无任务</strong>部署站点后会进入持久化队列</div>'}
    </div>`;
}

async function renderDeployments() {
  const d = await api('/api/deployments?limit=100');
  $('#content').innerHTML = `<div class="callout">增量部署：按 BLAKE3 内容哈希对比上次成功清单，只上传新增/变更资产，未变化资产直接复用。单站首次部署或点击「强制全量部署」会上传全部文件。</div>
  <div class="card"><div class="table-wrap"><table>
    <thead><tr><th>时间</th><th>域名</th><th>账户</th><th>模式</th><th>触发</th><th>状态</th><th>文件</th><th>差量上传</th><th>耗时</th><th>信息</th></tr></thead>
    <tbody>${d.items.map((x) => `<tr>
      <td class="sub">${fmt(x.created_at)}</td>
      <td class="domain">${esc(x.domain)}</td>
      <td>${esc(state.accounts.find((a) => a.id === x.account_id)?.name || x.account_id)}</td>
      <td>${badge(x.mode, 'plain')}</td>
      <td>${esc(x.trigger)}</td>
      <td>${badge(x.status)}</td>
      <td>${x.files_count}</td>
      <td class="sub">${x.diff ? `上传 ${x.diff.uploaded} / 复用 ${x.diff.reused}（省 ${x.diff.savedRatio}%）` : '—'}</td>
      <td>${x.duration_ms}ms</td>
      <td class="sub" style="max-width:340px;word-break:break-all">${esc(x.message || '—')}</td>
    </tr>`).join('') || '<tr><td colspan="10"><div class="empty">暂无部署记录</div></td></tr>'}</tbody>
  </table></div></div>`;
}

async function renderLogs() {
  const params = new URLSearchParams({ limit: '150' });
  if (state.logFilters.level) params.set('level', state.logFilters.level);
  if (state.logFilters.scope) params.set('scope', state.logFilters.scope);
  const l = await api(`/api/logs?${params}`);
  $('#content').innerHTML = `<div class="card">
    <div class="card-head"><div class="toolbar-group">
      <select class="select input-sm" id="logLevel">
        <option value="">全部级别</option>
        ${['success', 'info', 'warn', 'error'].map((x) => `<option value="${x}" ${state.logFilters.level === x ? 'selected' : ''}>${x}</option>`).join('')}
      </select>
      <select class="select input-sm" id="logScope">
        <option value="">全部模块</option>
        ${['account', 'site', 'deploy', 'dns', 'cache', 'health', 'api', 'system'].map((x) => `<option value="${x}" ${state.logFilters.scope === x ? 'selected' : ''}>${x}</option>`).join('')}
      </select>
    </div><small>共 ${l.items.length} 条</small></div>
    <div class="log-list">${l.items.map(logRow).join('') || '<div class="empty">暂无日志</div>'}</div>
  </div>`;
  $('#logLevel').addEventListener('change', (e) => { state.logFilters.level = e.target.value; renderLogs(); });
  $('#logScope').addEventListener('change', (e) => { state.logFilters.scope = e.target.value; renderLogs(); });
}

function renderTemplates() {
  $('#content').innerHTML = `<div class="tpl-grid">${state.templates.map((t) => `
    <div class="card tpl-card">
      <div class="tpl-cover" style="background:linear-gradient(135deg,${esc(t.config.theme || '#1d4ed8')},${esc(t.config.accent || '#0ea5e9')})">${esc(t.config.brand || t.name)}</div>
      <div class="tpl-body">
        <div class="industry">${esc(t.industry)} ${t.builtin ? '· 内置' : '· 自定义'}</div>
        <strong>${esc(t.name)}</strong>
        <p>${esc(t.description || '')}</p>
        <div class="tpl-actions">
          <button class="btn btn-sm" data-act="tpl-preview" data-id="${t.id}">预览</button>
          <button class="btn btn-sm btn-primary" data-act="new-site" data-template="${t.id}">用此模板建站</button>
          ${t.builtin ? '' : `<button class="btn btn-sm btn-danger" data-act="del-template" data-id="${t.id}">删除</button>`}
        </div>
      </div>
    </div>`).join('')}</div>`;
}

async function templatePreview(id) {
  const tpl = state.templates.find((t) => t.id === id);
  try {
    const m = await api(`/api/templates/${encodeURIComponent(id)}/preview?meta=1`);
    const url = `/api/templates/${encodeURIComponent(id)}/preview`;
    const a = m.audit || {};
    modal(`模板预览 · ${tpl?.name || m.name || id}`, `
      <div class="preview-meta">
        <span class="badge">骨架 ${esc(m.skeleton || '—')}</span>
        <span class="badge">类名前缀 ${esc(m.classPrefix || '—')}</span>
        <span class="badge">首页 ${a.homeBytes ?? '—'} B / 13312 B</span>
        <span class="badge">CSS ${a.cssBytes ?? '—'} B / 4096 B</span>
        <span class="badge ${a.pass ? 'ok' : 'warn'}">${a.pass ? '性能门禁通过' : '门禁未过'}</span>
      </div>
      <iframe class="preview-frame" src="${esc(url)}" title="模板首页预览"></iframe>
      <div class="hint" style="margin-top:8px">预览由静态站生成器实时渲染，使用临时外观配置，不写数据库、不触发部署。建站后每站外观会独立生成。</div>`,
      `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">新标签打开原页 ↗</a>
       <button class="btn btn-primary" data-act="close-modal">关闭</button>`, true);
  } catch (err) {
    toast(err.message, 'err');
  }
}

function renderSettings() {
  $('#content').innerHTML = `
    <div class="card"><div class="card-head"><h2>Cloudflare API Token 权限清单</h2><small>真实模式部署所需最小权限</small></div><div class="card-body">
      <div class="perm-box">
        <strong>在 Cloudflare Dashboard → My Profile → API Tokens → Create Custom Token 中创建：</strong>
        <ul>
          <li><code>Account / Cloudflare Pages / Edit</code> — 创建项目、上传资源与发布部署</li>
          <li><code>Zone / Zone / Edit</code> — 自动创建/读取 Zone</li>
          <li><code>Zone / DNS / Edit</code> — 写入自定义域名 CNAME 与 Pages 域名绑定</li>
          <li><code>Zone / Cache Purge / Purge</code> — 发布后清理 CDN 缓存</li>
          <li><code>Zone / Zone Settings / Edit</code> — 设置 SSL Strict 与 Always Use HTTPS</li>
          <li><code>User / User Details / Read</code>、<code>Account / Account Settings / Read</code> — 校验 Token 与读取 Account ID</li>
        </ul>
        <p style="margin-top:10px">Account Resources 选择「Include / Specific Account」并只勾选要授权的账户；Zone Resources 选择「Include / All Zones of that Account」。每个 Cloudflare 账户创建独立 Token，实现账户级隔离。</p>
      </div>
    </div></div>
    <div class="card"><div class="card-head"><h2>安全与存储</h2></div><div class="card-body">
      <div class="hint" style="display:grid;gap:8px">
        <div>• API Token 使用 <strong>AES-256-GCM</strong> 加密后存储在 <code>data/cluster.db</code>，主密钥位于 <code>data/.master.key</code>（可通过环境变量 <code>CLUSTER_MASTER_KEY</code> 覆盖）。</div>
        <div>• 所有接口仅返回掩码后的 Token（如 <code>abcd********wxyz</code>），前端无法获取明文。</div>
        <div>• 绑定监听地址为 <code>127.0.0.1</code>，默认不暴露到公网；如需远程访问请前置鉴权与 HTTPS。</div>
      </div>
    </div></div>
    <div class="card"><div class="card-head"><h2>管理员密码</h2><small>单人模式 · 修改后立即生效</small></div><div class="card-body">
      <form id="pwdForm" class="toolbar-group" style="flex-wrap:nowrap">
        <input class="input input-sm" type="password" id="oldPwd" placeholder="当前密码" required>
        <input class="input input-sm" type="password" id="newPwd" placeholder="新密码（至少 8 位）" required minlength="8">
        <button class="btn btn-sm btn-primary" type="submit">修改密码</button>
      </form>
    </div></div>
    <div class="card"><div class="card-head"><h2>演示数据</h2><small>仅用于功能体验，不调用真实 Cloudflare API</small></div><div class="card-body">
      <div class="toolbar"><span class="hint">重置会清空当前账户、站点、部署与日志，并重新写入 3 个演示账户与 9 个站点。</span>
      <button class="btn btn-danger btn-sm" data-act="reset-demo">重置演示数据</button></div>
    </div></div>`;
  $('#pwdForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/auth/password', { method: 'POST', body: { oldPassword: $('#oldPwd').value, newPassword: $('#newPwd').value } });
      toast('密码已修改', 'ok');
      $('#oldPwd').value = ''; $('#newPwd').value = '';
    } catch (err) { toast(err.message, 'err'); }
  });
}

// --- Forms ---
function accountForm(account = null) {
  const a = account || {};
  const isLive = a.mode === 'live' || !a;
  modal(a.id ? '编辑 Cloudflare 账户' : '添加 Cloudflare 账户', `
    <form id="accountForm" class="form-grid">
      <div class="field-row">
        <div class="field"><label>账户名称 *</label><input class="input" name="name" required value="${esc(a.name || '')}" placeholder="例如：CF 出海账户 B"></div>
        <div class="field"><label>备注</label><input class="input" name="alias" value="${esc(a.alias || '')}" placeholder="用途 / 市场 / 负责人"></div>
      </div>
      <div class="field"><label>运行模式</label>
        <div class="radio-row">
          <label class="radio-card"><input type="radio" name="mode" value="live" ${isLive ? 'checked' : ''}><span><strong>真实模式</strong><br><small>调用真实 Cloudflare API 部署</small></span></label>
          <label class="radio-card"><input type="radio" name="mode" value="demo" ${a.id && !isLive ? 'checked' : ''}><span><strong>演示模式</strong><br><small>模拟全流程，不消耗真实资源</small></span></label>
        </div>
      </div>
      <div class="field"><label>API Token</label><input class="input" name="token" type="password" placeholder="${a.has_token ? '留空保持当前 Token（' + esc(a.token_masked) + '）' : '粘贴 Cloudflare API Token'}"><small>加密存储，仅显示掩码。真实模式必填。</small></div>
      <div class="field-row">
        <div class="field"><label>Cloudflare Account ID</label><input class="input" name="accountId" value="${esc(a.account_id || '')}" placeholder="留空则校验时自动识别"></div>
        <div class="field"><label>站点配额</label><input class="input" type="number" min="1" name="siteQuota" value="${a.site_quota || 50}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>页面配额（按页面数均衡分配）</label><input class="input" type="number" min="1" name="pageQuota" value="${a.page_quota || 50000}"></div>
        <div class="field"><label>API 限速（次/分钟）</label><input class="input" type="number" min="10" name="rateLimitPerMin" value="${a.rate_limit_per_min || 60}"></div>
      </div>
      ${a.id ? '' : `<div class="perm-box"><strong>Token 需要的权限</strong>：Pages Edit、Zone Edit、DNS Edit、Cache Purge、Zone Settings Edit。详见「系统设置」。</div>`}
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-account" data-id="${a.id || ''}">保存并校验</button>`);
}

function langDisplay(code) {
  const l = state.languages.find((x) => x.code === code);
  return l ? `${l.name} · ${l.native}` : (code || '—');
}

function siteForm(site = null, presetTemplate = '') {
  const s = site || {};
  const cfg = s.config || {};
  const seo = cfg.seo || {};
  const contact = cfg.contact || {};
  modal(s.id ? `编辑站点 · ${s.domain}` : '新增 B2B 独立站', `
    <form id="siteForm" class="form-grid">
      <div class="field-row">
        <div class="field"><label>站点名称 *</label><input class="input" name="name" required value="${esc(s.name || '')}" placeholder="例如：NovaPrecision 官网"></div>
        <div class="field"><label>绑定域名 *</label><input class="input" name="domain" required value="${esc(s.domain || '')}" placeholder="acme-parts.com"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>站点语种 *（建站锁定）</label>
          ${s.id
            ? `<input class="input" value="${esc(langDisplay(s.lang))}" disabled>`
            : `<select class="select" name="lang" required>${state.languages.length
                ? state.languages.map((l) => `<option value="${l.code}" ${l.code === 'en' ? 'selected' : ''} ${l.selectable ? '' : 'disabled'}>${esc(l.name)} · ${esc(l.native)}${l.selectable ? '' : '（需 AI Key）'}</option>`).join('')
                : '<option value="en">English</option>'}</select>`}
        </div>
        <div class="field"><label>&nbsp;</label><div class="sub">${s.id ? '语种已锁定；换语种需新建站点并重建全部内容与图片配方' : '一站一语种，决定 UI 文案、关键词、正文、表单与感谢页；阿拉伯语自动 RTL'}${!state.aiConfigured ? '。非英语语种需先在「AI 模型」配置 Key。' : ''}</div></div>
      </div>
      <div class="field-row">
        <div class="field"><label>站点模板</label><select class="select" name="templateId">
          ${state.templates.map((t) => `<option value="${t.id}" ${(s.template_id || presetTemplate) === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select></div>
        <div class="field"><label>归属 Cloudflare 账户</label><select class="select" name="accountId">
          <option value="">自动分配（负载最少）</option>
          ${state.accounts.filter((a) => a.status === 'active').map((a) => `<option value="${a.id}" ${s.account_id === a.id ? 'selected' : ''}>${esc(a.name)} (${a.site_count}/${a.site_quota})</option>`).join('')}
        </select></div>
      </div>
      <details ${s.id ? 'open' : ''}><summary style="cursor:pointer;font-weight:650;font-size:13px;margin-bottom:10px">站点内容与 SEO 覆盖（留空则使用模板默认值）</summary>
      <div class="form-grid">
        <div class="field-row">
          <div class="field"><label>品牌名</label><input class="input" name="brand" value="${esc(cfg.brand || '')}" placeholder="留空继承模板"></div>
        </div>
        <div class="field"><label>主标题 (Hero)</label><input class="input" name="heroTitle" value="${esc(cfg.heroTitle || '')}"></div>
        <div class="field"><label>SEO 标题</label><input class="input" name="seoTitle" value="${esc(seo.title || '')}"></div>
        <div class="field"><label>SEO 描述</label><textarea class="textarea" name="seoDescription" rows="2">${esc(seo.description || '')}</textarea></div>
        <div class="field-row">
          <div class="field"><label>询盘邮箱</label><input class="input" name="email" value="${esc(contact.email || '')}"></div>
          <div class="field"><label>联系电话 / WhatsApp</label><input class="input" name="phone" value="${esc(contact.phone || '')}"></div>
        </div>
      </div></details>
      <div class="field-row">
        <div class="field"><label>域名接入进度</label><select class="select" name="onboardingStatus">
          ${[['unregistered','未注册'],['registered','已注册待接入'],['zone_created','Zone 已建待改 NS'],['ns_pending','待 NS 生效'],['dns_active','DNS 已生效'],['deployed','已部署']].map(([v,l]) => `<option value="${v}" ${(s.onboarding_status || 'registered') === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></div>
        ${s.id ? `<div class="field"><label>运行状态</label><select class="select" name="status">${['active', 'pending', 'paused'].map((x) => `<option value="${x}" ${s.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>` : ''}
      </div>
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-site" data-id="${s.id || ''}">保存</button>`);
}

function growthKeywordForm(siteId) {
  modal('添加排名追踪关键词', `
    <form id="growthKwForm" class="form-grid">
      <input type="hidden" name="siteId" value="${esc(siteId)}">
      <div class="field"><label>目标关键词 *</label><input class="input" name="keyword" required placeholder="precision cnc machining supplier"></div>
      <div class="field"><label>目标排名</label><input class="input" type="number" name="targetPosition" value="20" min="1" max="100"></div>
    </form>`, `<button class="btn btn-primary" data-act="save-growth-kw">添加追踪</button>`);
}

function growthBacklinkForm(siteId) {
  modal('登记外链（手动制作 / 友情链接交换）', `
    <form id="growthLinkForm" class="form-grid">
      <input type="hidden" name="siteId" value="${esc(siteId)}">
      <div class="field"><label>来源页面 URL *</label><input class="input" name="sourceUrl" required placeholder="https://partner.example.com/resources"></div>
      <div class="field"><label>目标路径</label><input class="input" name="targetPath" value="/" placeholder="/guides/..."></div>
      <div class="field"><label>锚文本</label><input class="input" name="anchor" placeholder="描述性锚文本"></div>
      <div class="field"><label>类型</label><select class="select" name="kind"><option value="manual">手动制作</option><option value="exchange">友情链接交换</option></select></div>
      <div class="field"><label>状态</label><select class="select" name="status"><option value="planned">计划中</option><option value="requested">已联系</option><option value="live">已上线</option></select></div>
      <div class="field"><label>合作方联系</label><input class="input" name="partnerContact" placeholder="邮箱 / 联系人"></div>
      <div class="field"><label>备注</label><input class="input" name="note"></div>
    </form>`, `<button class="btn btn-primary" data-act="save-growth-link">保存外链</button>`);
}

function keywordImportForm(siteId) {
  modal('导入真实关键词指标（Ahrefs / Semrush / GKP CSV）', `
    <form id="kwImportForm" data-site-id="${esc(siteId)}">
      <p class="sub">自动识别 Ahrefs / Semrush / Google Keyword Planner 常见表头与 <code>1,200</code> / <code>12K</code> 数值格式；缺失指标保持 0，系统不伪造搜索量。</p>
      <div class="field-row">
        <div class="field"><label>选择本地 CSV / JSON 文件</label><input type="file" id="kwImportFile" class="input" accept=".csv,.tsv,.txt,.json"></div>
        <div class="field"><label>词库来源（仅日志标记）</label><select class="select" id="kwImportSource"><option value="Ahrefs">Ahrefs</option><option value="Semrush">Semrush</option><option value="Google Keyword Planner">Google Keyword Planner</option><option value="手动实测">手动实测</option></select></div>
      </div>
      <textarea id="kwImportText" class="input" rows="10" placeholder="Keyword,Volume,KD,Intent,Parent topic&#10;precision cnc machining,2,400,38,Commercial,CNC"></textarea>
    </form>`, `<button class="btn" data-act="gkp-config">Google Keyword Planner API 接入</button><button class="btn btn-primary" data-act="save-kw-import">导入并标记 verified</button>`, true);
  const file = $('#kwImportFile');
  if (file) file.addEventListener('change', async () => {
    if (!file.files?.[0]) return;
    $('#kwImportText').value = await file.files[0].text();
    toast(`已读取 ${file.files[0].name}，请确认后导入`, 'ok');
  });
}

async function gkpConfigForm() {
  const [status, sites] = await Promise.all([api('/api/keyword-planner/status'), state.sites.length ? Promise.resolve(state.sites) : api('/api/sites').then((r) => r.items)]);
  modal('Google Keyword Planner API 接入', `
    <form id="gkpForm" class="form-grid">
      <p class="sub">需 Google Ads 开发者令牌与 OAuth Refresh Token；凭据加密保存，搜索量与竞争度直接来自真实 API。</p>
      <div class="field-row">
        <div class="field"><label>OAuth Client ID</label><input class="input" name="clientId" value="${esc(status.clientId)}" placeholder="已配置：${esc(status.clientId)}"></div>
        <div class="field"><label>Customer ID（10 位）</label><input class="input" name="customerId" value="${esc(status.customerId)}" placeholder="1234567890"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>OAuth Client Secret</label><input class="input" type="password" name="clientSecret" autocomplete="new-password"></div>
        <div class="field"><label>OAuth Refresh Token</label><input class="input" type="password" name="refreshToken" autocomplete="new-password"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Developer Token</label><input class="input" type="password" name="developerToken" autocomplete="new-password"></div>
        <div class="field"><label>Manager Customer ID（可选）</label><input class="input" name="loginCustomerId"></div>
      </div>
      <div class="field"><label>API 版本（默认 v18，可填 v20/v23/v26）</label><input class="input" name="apiVersion" value="${esc(status.apiVersion)}"></div>
      <div class="hint">状态：${status.configured ? '已配置' : '未配置'} · 最近拉取 ${esc(status.lastSyncAt || '—')}。留空密码字段表示沿用已保存凭据。</div>
    </form>
    <hr>
    <form id="gkpIdeasForm" class="form-grid">
      <div class="field-row">
        <div class="field"><label>种子关键词（逗号分隔，1–20 个）</label><input class="input" name="seeds" placeholder="industrial valve, ball valve manufacturer"></div>
        <div class="field"><label>导入到站点</label><select class="select" name="siteId">${sites.map((s) => `<option value="${esc(s.id)}">${esc(s.domain)}</option>`).join('')}</select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>语言</label><select class="select" name="language">${['en', 'de', 'fr', 'es', 'it', 'nl', 'zh', 'ja', 'ar', 'sv'].map((l) => `<option value="${l}">${l}</option>`).join('')}</select></div>
        <div class="field"><label>GeoTargetConstant ID（逗号分隔，如 2276 德国、2840 美国）</label><input class="input" name="geoTargetIds" placeholder="2276"></div>
      </div>
      <div class="field"><label>返回条数</label><input class="input" type="number" name="limit" value="100"></div>
    </form>`, `<button class="btn" data-act="gkp-clear">清除凭据</button><button class="btn" data-act="gkp-save">保存凭据</button><button class="btn btn-primary" data-act="gkp-ideas">拉取并导入真实词库</button>`, true);
}

async function mailConfigForm() {
  const [m, n] = await Promise.all([api('/api/leads/mail-config'), api('/api/leads/notifications?limit=20')]);
  const c = m.config;
  modal('询盘邮件投递设置（每站 sales@域名）', `
    <form id="mailConfigForm" class="form-grid">
      <p class="sub">线索先入库统一收件箱，再按所属域名投递到该站 sales 邮箱；可抄送到一个统一邮箱集中收取。支持 Webhook / Resend / SMTP，密码加密保存。</p>
      <div class="field-row">
        <div class="field"><label>邮件通道</label><select class="select" name="mode">${['off', 'webhook', 'resend', 'smtp'].map((v) => `<option value="${v}" ${c.mode === v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label>统一抄送邮箱（集中收取）</label><input class="input" name="ccEmail" value="${esc(c.ccEmail)}" placeholder="central@your-domain.com"></div>
      </div>
      <div class="field"><label>发件人邮箱（可选，SMTP 必填）</label><input class="input" name="from" value="${esc(c.from)}" placeholder="noreply@your-domain.com"></div>
      <div class="field"><label>Webhook URL（对接自建邮件 API / Cloudflare Worker）</label><input class="input" name="webhookUrl" value="${esc(c.webhookUrl)}" placeholder="https://mail.your-domain.com/send-lead"></div>
      <div class="field-row">
        <div class="field"><label>Resend API Key</label><input class="input" type="password" name="resendApiKey" autocomplete="new-password" placeholder="${c.mode === 'resend' ? '已保存' : 're_...'}"></div>
        <div class="field"><label>Resend 发件人</label><input class="input" name="resendFrom" placeholder="Inquiry <noreply@your-domain.com>"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>SMTP 主机</label><input class="input" name="smtpHost" value="${esc(c.smtpHost)}" placeholder="smtp.example.com"></div>
        <div class="field"><label>端口</label><input class="input" type="number" name="smtpPort" value="${esc(c.smtpPort)}"></div>
        <div class="field"><label>SSL/TLS</label><select class="select" name="smtpSecure"><option value="true" ${c.smtpSecure ? 'selected' : ''}>465 隐式 TLS</option><option value="false" ${!c.smtpSecure ? 'selected' : ''}>587 STARTTLS</option></select></div>
      </div>
      <div class="field-row">
        <div class="field"><label>SMTP 账号</label><input class="input" name="smtpUser" value="${esc(c.smtpUser)}"></div>
        <div class="field"><label>SMTP 密码</label><input class="input" type="password" name="smtpPass" autocomplete="new-password" placeholder="${c.mode === 'smtp' ? '已保存' : '••••••'}"></div>
      </div>
    </form>
    <hr>
    <div class="card"><div class="card-head"><h2>各域名收件邮箱（默认 sales@域名，可单独修改）</h2></div>
      <div class="table-wrap"><table><thead><tr><th>域名</th><th>收件邮箱</th><th>操作</th></tr></thead><tbody>
      ${m.recipients.map((r) => `<tr><td class="domain">${esc(r.domain)}</td><td><input class="input input-sm" id="leadMail_${esc(r.siteId)}" value="${esc(r.email)}"></td><td>
        <button class="btn btn-xs" data-act="mail-save-site" data-site="${esc(r.siteId)}">保存</button>
        <button class="btn btn-xs btn-primary" data-act="mail-test" data-site="${esc(r.siteId)}">测试投递</button></td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card"><div class="card-head"><h2>最近投递记录</h2></div>
      ${n.items.length ? `<div class="table-wrap"><table><thead><tr><th>时间</th><th>域名</th><th>收件人</th><th>抄送</th><th>通道</th><th>结果</th></tr></thead><tbody>
      ${n.items.map((x) => `<tr><td class="sub">${fmt(x.sent_at)}</td><td>${esc(x.domain || '—')}</td><td class="mono">${esc(x.to_email)}</td><td class="mono sub">${esc(x.cc_email || '—')}</td><td>${badge(x.mode, 'plain')}</td><td>${badge(x.status, x.status === 'sent' ? 'good' : x.status === 'failed' ? 'bad' : 'plain')}${x.error ? `<div class="sub">${esc(x.error)}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无投递记录</div>'}
    </div>`, `<button class="btn" data-act="close-modal">关闭</button><button class="btn btn-primary" data-act="save-mail-config">保存邮件通道</button>`, true);
}

function leadSimulateForm() {
  const defaultSite = state.sites[0];
  modal('模拟公网表单提交', `
    <form id="leadSimForm" class="form-grid">
      <div class="field"><label>提交站点 *</label><select class="select" name="domain">
        ${state.sites.map((s) => `<option value="${esc(s.domain)}">${esc(s.domain)}</option>`).join('')}
      </select></div>
      <input type="hidden" name="page_path" value="/contact">
      <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px">
      <div class="field-row">
        <div class="field"><label>公司</label><input class="input" name="company" value="Aurora Industrial GmbH"></div>
        <div class="field"><label>姓名</label><input class="input" name="name" value="Mark Weber"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>邮箱 *</label><input class="input" type="email" name="email" value="mark@aurora-ind.de" required></div>
        <div class="field"><label>电话</label><input class="input" name="phone" value="+49 30 12345678"></div>
      </div>
      <div class="field"><label>需求</label><textarea class="textarea" name="message" rows="3">Need quotation for 5,000 CNC machined parts, delivery to Hamburg.</textarea></div>
      <div class="hint">与静态站表单走同一公网接口 <code>POST /api/leads/capture</code>，可验证域名白名单、蜜罐、去重与入库。</div>
    </form>`, `
    <button class="btn" data-act="close-modal">取消</button>
    <button class="btn btn-primary" data-act="save-lead-simulate" ${defaultSite ? '' : 'disabled'}>提交模拟线索</button>`);
}

async function renderProducts() {
  const [ov, list, recipes] = await Promise.all([
    api('/api/products/overview'),
    api('/api/products?limit=60'),
    api('/api/image-recipes')
  ]);
  const vs = ov.variants || {};
  const bySite = vs.bySite || {};
  state.lastRecipes = recipes.items;
  $('#content').innerHTML = `
    <div class="kpis">
      <div class="kpi accent"><div class="kpi-label">产品主数据</div><div class="kpi-value">${ov.products}</div><div class="kpi-sub">${ov.sources.length} 个采集/导入源</div></div>
      <div class="kpi"><div class="kpi-label">站点映射</div><div class="kpi-value">${ov.mappings}</div><div class="kpi-sub">每站独立事实切面</div></div>
      <div class="kpi good"><div class="kpi-label">已生成图片变体</div><div class="kpi-value">${ov.images}</div><div class="kpi-sub">失败 ${ov.failedImages} · 跨站近似撞图 ${vs.crossSiteSimilarPairs ?? 0} 对</div></div>
      <div class="kpi"><div class="kpi-label">每站图片配方</div><div class="kpi-value">${ov.recipes}</div><div class="kpi-sub">确定性批处理 · 0 JS</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>通用产品站采集</h2><small>无需 Token · 支持 Shopify / 阿里国际站 / WordPress / 自建站公开页面</small></div><div class="card-body">
      <div class="toolbar-group" style="flex-wrap:wrap">
        <input class="input input-sm" id="srcName" placeholder="来源名称" style="min-width:140px">
        <input class="input input-sm" id="srcUrl" placeholder="https://your-brand-site.com/products" style="flex:1;min-width:280px">
        <select class="select input-sm" id="srcPages"><option value="20">20 页</option><option value="40" selected>40 页</option><option value="80">80 页</option></select>
        <button class="btn btn-sm btn-primary" data-act="save-source">添加并开始采集</button>
      </div>
      <div class="hint" style="margin-top:9px">只采集公开产品页面中的标题、SKU、参数表、价格、应用场景与图片地址；遵守 robots.txt 与访问频率。反爬较严的站点可直接用下方 CSV 导入兜底。</div>
      ${ov.sources.length ? `<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>来源</th><th>类型</th><th>产品数</th><th>最近同步</th><th>状态</th><th>操作</th></tr></thead><tbody>
        ${ov.sources.map((s) => `<tr><td><strong>${esc(s.name)}</strong><div class="muted" style="font-size:11px">${esc(s.base_url || 'CSV / 手动')}</div></td><td>${esc(s.kind)}</td><td>${s.product_count}</td><td>${fmt(s.last_sync_at)}</td><td>${badge(s.status)}</td><td>${s.kind === 'crawl' ? `<button class="btn btn-xs btn-primary" data-act="crawl-source" data-id="${esc(s.id)}">重新采集</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
    </div></div>
    <div class="card"><div class="card-head"><h2>CSV 批量导入</h2><small>列名支持中英文：sku / title / category / specs / applications / price / moq / lead_time / images</small></div><div class="card-body">
      <textarea class="input" id="csvText" rows="3" placeholder="sku,title,category,specs,applications,price,images&#10;CNC-101,Precision Shaft,CNC Parts,&quot;Material: 4140 Steel; Tolerance: ±0.01mm&quot;,Automotive|Hydraulics,USD 12.5,https://..."></textarea>
      <div class="toolbar-group" style="margin-top:9px"><button class="btn btn-sm btn-primary" data-act="import-csv">导入 CSV</button><button class="btn btn-sm" data-act="product-enrich">AI 语义清洗与关键词部署（需配置 Key）</button><button class="btn btn-sm" data-act="deploy-product-keywords">把映射词部署到内容工厂</button></div>
    </div></div>
    <div class="card"><div class="card-head"><h2>产品主数据</h2><small>共 ${list.total} 条 · 同一事实按站点切分不同切面</small></div>
      ${list.items.length ? `<div class="table-wrap"><table><thead><tr><th>SKU</th><th>产品名称</th><th>类目</th><th>参数</th><th>图片</th><th>关键词</th><th>操作</th></tr></thead><tbody>
        ${list.items.map((p) => `<tr><td><code>${esc(p.sku)}</code></td><td><strong>${esc(p.title)}</strong><div class="muted" style="font-size:11px">${esc((p.summary || '').slice(0, 70))}</div></td><td>${esc(p.category || '—')}</td><td>${Object.keys(p.specs || {}).length}</td><td>${(p.image_urls || []).length}</td><td>${(p.keywords || []).length}</td><td><button class="btn btn-xs" data-act="map-product" data-id="${esc(p.id)}">映射到站点</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="card-body muted">暂无产品。添加采集源或导入 CSV 后显示。</div>`}
    </div>
    <div class="card"><div class="card-head"><h2>每站图片配方</h2><small>背景、比例、构图与压缩按站固定，确定性生成，跨站不撞图；可选启用「AI 模型」中的图片模型做场景重绘与去 logo，再由 sharp 按配方定稿</small></div>
      <div class="card-body"><div class="hint">当前图片模型：${recipes.imageProvider ? `<strong>${esc(recipes.imageProvider.name)}</strong> (${esc(recipes.imageProvider.model)})` : '未配置（可在「AI 模型」新增图片模型；未配置时启用 AI 增强会自动回退 sharp）'}</div></div>
      <div class="table-wrap"><table><thead><tr><th>站点</th><th>配方</th><th>背景</th><th>比例</th><th>缩放/偏移</th><th>色调</th><th>质量</th><th>AI 增强</th><th>变体</th><th>操作</th></tr></thead><tbody>
        ${recipes.items.map((r) => `<tr>
          <td><strong>${esc(r.site_name)}</strong><div class="muted" style="font-size:11px">${esc(r.site_domain)}</div></td>
          <td>${esc(r.name)} <small class="muted">v${r.version}</small></td>
          <td><span style="display:inline-block;width:12px;height:12px;border:1px solid var(--border);background:${esc(r.bg)};vertical-align:middle;margin-right:5px"></span>${esc(r.bg)}</td>
          <td>${esc(r.ratio)}</td>
          <td>${Number(r.zoom).toFixed(2)} / ${Number(r.offset_x).toFixed(2)},${Number(r.offset_y).toFixed(2)}</td>
          <td>${esc(r.tone)}</td>
          <td>${r.quality}</td>
          <td>${r.ai_enabled ? '<span class="badge info">开启</span>' : '<span class="muted">关闭</span>'}</td>
          <td>${bySite[r.site_id]?.count ?? 0} <small class="muted">${bySite[r.site_id]?.avgBytes ? Math.round(bySite[r.site_id].avgBytes / 1024) + ' KB' : ''}</small></td>
          <td><button class="btn btn-xs" data-act="recipe-edit" data-id="${esc(r.site_id)}">编辑</button> <button class="btn btn-xs btn-primary" data-act="recipe-generate" data-id="${esc(r.site_id)}">生成图片</button></td>
        </tr>`).join('')}
      </tbody></table></div>
    </div>`;
}

function recipeForm(siteId) {
  const r = state.lastRecipes?.find((x) => x.site_id === siteId);
  if (!r) return toast('配方数据未加载，请刷新', 'err');
  modal(`图片配方 · ${r.site_name}`, `
    <form id="recipeForm">
      <div class="form-grid">
        <label>配方名称<input class="input" name="name" value="${esc(r.name)}"></label>
        <label>背景色<input class="input" name="bg" value="${esc(r.bg)}" placeholder="#ffffff"></label>
        <label>画布比例<select class="select" name="ratio">${['1:1', '4:3', '3:4', '16:10'].map((x) => `<option ${r.ratio === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>填充方式<select class="select" name="fit"><option value="contain" ${r.fit === 'contain' ? 'selected' : ''}>contain</option><option value="cover" ${r.fit === 'cover' ? 'selected' : ''}>cover</option></select></label>
        <label>缩放 (0.6–1.4)<input class="input" type="number" step="0.02" name="zoom" value="${r.zoom}"></label>
        <label>水平偏移 (-0.4–0.4)<input class="input" type="number" step="0.02" name="offset_x" value="${r.offset_x}"></label>
        <label>垂直偏移 (-0.4–0.4)<input class="input" type="number" step="0.02" name="offset_y" value="${r.offset_y}"></label>
        <label>色调<select class="select" name="tone">${['none', 'cool', 'warm'].map((x) => `<option ${r.tone === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>WebP 质量 (30–95)<input class="input" type="number" name="quality" value="${r.quality}"></label>
        <label>最大宽度<input class="input" type="number" name="max_width" value="${r.max_width}"></label>
        <label>场景底纹<select class="select" name="scene">${['studio', 'grid', 'blueprint', 'workshop', 'warehouse', 'surface'].map((x) => `<option value="${x}" ${r.scene === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>镜头构图<select class="select" name="camera">${['center', 'closeup', 'wide', 'offset_left', 'offset_right', 'low', 'high'].map((x) => `<option value="${x}" ${r.camera === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>拍摄角度 (-3~3°)<input class="input" type="number" step="0.5" name="angle_deg" value="${r.angle_deg ?? 0}"></label>
        <label>底纹强度 (0.05–0.6)<input class="input" type="number" step="0.02" name="overlay_opacity" value="${r.overlay_opacity ?? 0.18}"></label>
        <label>底部投影<select class="select" name="shadow"><option value="0" ${!r.shadow ? 'selected' : ''}>关闭</option><option value="1" ${r.shadow ? 'selected' : ''}>开启</option></select></label>
        <label>图片模型增强<select class="select" name="ai_enabled"><option value="0" ${!r.ai_enabled ? 'selected' : ''}>关闭（纯 sharp）</option><option value="1" ${r.ai_enabled ? 'selected' : ''}>开启（图片模型重绘 + sharp 定稿）</option></select></label>
      </div>
      <div class="field" style="margin-top:10px"><label>图片模型提示词（可选）</label><textarea class="textarea" name="ai_prompt" rows="3" placeholder="留空使用默认：去 logo/去水印、保持产品外形与材质不变、生成干净 B2B 产品图">${esc(r.ai_prompt || '')}</textarea></div>
      <div class="hint" style="margin-top:10px">默认由 sharp 按配方确定性合成，无需 AI 生图；开启「图片模型增强」后，先调用「AI 模型」中配置的产品图片模型（images/edits 去 logo/水印与场景重绘），再由 sharp 按裁切、构图、缩放、角度与 WebP 质量定稿。未配置图片模型或调用失败时自动回退 sharp，不阻断批处理。覆盖自有图片固定位置的旧 logo/水印：可在数据库 image_recipes.watermark_box_json 配置 {"left":x,"top":y,"width":w,"height":h}。修改配方后点「生成图片」重跑该站变体，再部署即可通过 BLAKE3 差量只上传变化的图片。</div>
    </form>`, `<button class="btn btn-primary" data-act="recipe-save" data-id="${esc(siteId)}">保存配方</button>`);
}

// --- Actions ---
async function runAction(btn) {
  const act = btn.dataset.act;
  const id = btn.dataset.id;
  try {
    if (act === 'goto') { state.view = btn.dataset.view; return render(); }
    if (act === 'goto-content') { state.contentSiteId = id; state.view = 'content'; return render(); }
    if (act === 'goto-domain') { state.onboardingStage = ['registered', 'dns_active', 'deployed'].includes(btn.dataset.stage) ? '' : btn.dataset.stage; state.view = 'domain'; return render(); }
    if (act === 'filter-stage') { state.onboardingStage = state.onboardingStage === btn.dataset.stage ? '' : btn.dataset.stage; return renderDomain(); }
    if (act === 'refresh') return render();
    if (act === 'asset-import') {
      const r = await api('/api/assets/import', { method: 'POST', body: { siteId: id } });
      toast(`导入完成：${Object.keys(r.imported).length} 类资产，跳过 ${r.skipped.length} 项${r.errors.length ? `，${r.errors.length} 处错误` : ''}`, r.errors.length ? 'err' : 'ok');
      return render();
    }
    if (act === 'close-modal') return closeModal();
    if (act === 'logout') {
      await api('/api/auth/logout', { method: 'POST' });
      location.reload();
      return;
    }
    if (act === 'new-account') return accountForm();
    if (act === 'edit-account') return accountForm(state.accounts.find((a) => a.id === id));
    if (act === 'tpl-preview') return templatePreview(id);
    if (act === 'new-site') return siteForm(null, btn.dataset.template || '');
    if (act === 'edit-site') return siteForm(state.sites.find((s) => s.id === id));

    if (act === 'save-account') {
      const f = Object.fromEntries(new FormData($('#accountForm')));
      const payload = { name: f.name, alias: f.alias, mode: f.mode, accountId: f.accountId, siteQuota: Number(f.siteQuota) || 50, pageQuota: Number(f.pageQuota) || 50000, rateLimitPerMin: Number(f.rateLimitPerMin) || 60, verify: true };
      if (f.token) payload.token = f.token;
      const res = await api(id ? `/api/accounts/${id}` : '/api/accounts', { method: id ? 'PATCH' : 'POST', body: payload });
      closeModal();
      toast(id ? '账户已更新' : `账户已添加，校验：${res.verification?.ok ? '通过' : (res.verification?.error || '请检查 Token')}`, res.verification?.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'save-site') {
      const f = Object.fromEntries(new FormData($('#siteForm')));
      const config = {};
      if (f.brand) config.brand = f.brand;
      if (f.heroTitle) config.heroTitle = f.heroTitle;
      if (f.seoTitle || f.seoDescription) config.seo = { ...(f.seoTitle ? { title: f.seoTitle } : {}), ...(f.seoDescription ? { description: f.seoDescription } : {}) };
      if (f.email || f.phone) config.contact = { ...(f.email ? { email: f.email } : {}), ...(f.phone ? { phone: f.phone } : {}) };
      const payload = { name: f.name, domain: f.domain, templateId: f.templateId, accountId: f.accountId || undefined, config };
      if (!id) payload.lang = f.lang; // 语种仅建站时设定，创建后锁定
      if (f.status) payload.status = f.status;
      if (f.onboardingStatus) payload.onboarding_status = f.onboardingStatus;
      await api(id ? `/api/sites/${id}` : '/api/sites', { method: id ? 'PATCH' : 'POST', body: payload });
      closeModal();
      toast(id ? '站点已更新' : '站点已创建，点击「部署」即可发布', 'ok');
      return render();
    }
    // Batch 5: 通用产品采集 / 产品主数据 / 每站图片配方
    if (act === 'save-source') {
      const url = $('#srcUrl').value.trim();
      if (!url) return toast('请填写采集入口 URL', 'err');
      const r = await api('/api/products/sources', { method: 'POST', body: { name: $('#srcName').value.trim() || url, base_url: url, crawlNow: true, maxPages: Number($('#srcPages').value) || 40 } });
      toast('采集任务已入队，可在任务队列查看进度', 'ok');
      return render();
    }
    if (act === 'crawl-source') {
      await api('/api/products/crawl', { method: 'POST', body: { sourceId: id } });
      toast('重新采集任务已入队', 'ok');
      return render();
    }
    if (act === 'import-csv') {
      const csv = $('#csvText').value.trim();
      if (!csv) return toast('请粘贴 CSV 内容', 'err');
      const r = await api('/api/products/import', { method: 'POST', body: { csv } });
      toast(`已导入 ${r.imported} 个产品`, 'ok');
      return render();
    }
    if (act === 'product-enrich') {
      await api('/api/products/enrich', { method: 'POST', body: {} });
      toast('AI 语义清洗已入队；未配置 Key 时自动跳过', 'ok');
      return render();
    }
    if (act === 'deploy-product-keywords') {
      const r = await api('/api/products/deploy-keywords', { method: 'POST', body: {} });
      toast(`已部署 ${r.results.reduce((a, b) => a + b.keywords, 0)} 个产品关键词`, 'ok');
      return render();
    }
    if (act === 'products-auto-map') {
      const r = await api('/api/products/map', { method: 'POST', body: {} });
      toast(`已建立 ${r.mappings} 条产品-站点映射（${r.sites} 站 × ${r.products} 产品）`, 'ok');
      return render();
    }
    if (act === 'map-product') {
      modal('映射产品到站点', `<form id="mapProductForm"><div class="form-grid">
        <label>站点<select class="select" name="siteId">${state.sites.map((s) => `<option value="${esc(s.id)}">${esc(s.domain)}</option>`).join('')}</select></label>
        <label>事实切面<select class="select" name="angle">${[['compliance', '认证与合规'], ['application', '应用场景与选型'], ['supply', '交期与采购'], ['engineering', '工艺与参数'], ['total_cost', '全生命周期成本']].map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      </div></form>`, `<button class="btn btn-primary" data-act="save-map-product" data-id="${esc(id)}">保存映射</button>`);
      return;
    }
    if (act === 'save-map-product') {
      const f = Object.fromEntries(new FormData($('#mapProductForm')));
      await api(`/api/products/map/${encodeURIComponent(id)}`, { method: 'POST', body: { siteId: f.siteId, angle: f.angle } });
      closeModal();
      toast('产品已映射', 'ok');
      return render();
    }
    if (act === 'recipe-edit') return recipeForm(id);
    if (act === 'recipe-save') {
      const f = Object.fromEntries(new FormData($('#recipeForm')));
      f.zoom = Number(f.zoom); f.offset_x = Number(f.offset_x); f.offset_y = Number(f.offset_y);
      f.quality = Number(f.quality); f.max_width = Number(f.max_width);
      f.angle_deg = Number(f.angle_deg); f.overlay_opacity = Number(f.overlay_opacity); f.shadow = Number(f.shadow);
      f.ai_enabled = Number(f.ai_enabled);
      await api(`/api/image-recipes/${encodeURIComponent(id)}`, { method: 'PATCH', body: f });
      closeModal();
      toast('配方已保存，请重新生成图片并部署', 'ok');
      return render();
    }
    if (act === 'recipe-generate') {
      await api('/api/image-recipes/generate', { method: 'POST', body: { siteId: id } });
      toast('该站图片变体生成任务已入队', 'ok');
      return render();
    }

    // Batch 7: E-E-A-T 证据层与事实核验
    if (act === 'evidence-entity') {
      state.lastEntity = (await api(`/api/sites/${id}/entity`)).entity;
      return entityForm(id);
    }
    if (act === 'save-entity') {
      const f = Object.fromEntries(new FormData($('#entityForm')));
      await api(`/api/sites/${id}/entity`, { method: 'PATCH', body: f });
      closeModal(); toast('独立主体已保存', 'ok'); return render();
    }
    if (act === 'evidence-new') return evidenceForm(id);
    if (act === 'evidence-edit') {
      const item = (state.lastEvidence || []).find((x) => x.id === id);
      if (!item) return toast('证据条目未加载，请刷新', 'err');
      return evidenceForm(item.site_id, item);
    }
    if (act === 'save-evidence') {
      const f = Object.fromEntries(new FormData($('#evidenceForm')));
      const facts = String(f.facts || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const [label, value, source] = line.split('|').map((x) => (x || '').trim());
        return { label, value, source };
      }).filter((x) => x.value);
      const evId = btn.dataset.evidenceId;
      const payload = { ...f, facts };
      if (evId) await api(`/api/evidence/${evId}`, { method: 'PATCH', body: payload });
      else await api(`/api/sites/${id}/evidence`, { method: 'POST', body: payload });
      closeModal(); toast('证据页已保存，重新部署后生效', 'ok'); return render();
    }
    if (act === 'evidence-del') {
      await api(`/api/evidence/${id}`, { method: 'DELETE' });
      toast('证据页已删除', 'ok'); return render();
    }
    if (act === 'fact-check-run') {
      const r = await api(`/api/sites/${id}/fact-check`, { method: 'POST', body: {} });
      toast(`事实核验完成：${r.passed}/${r.scanned} 通过`, r.failed ? 'warn' : 'ok');
      return render();
    }

    // Batch 4: 统一线索收件箱
    if (act === 'lead-filter') {
      state.leads = {
        ...state.leads,
        status: $('#leadStatus').value,
        siteId: $('#leadSite').value,
        q: $('#leadQ').value.trim(),
        from: $('#leadFrom').value,
        to: $('#leadTo').value,
        offset: 0
      };
      return renderLeads();
    }
    if (act === 'lead-filter-reset') {
      state.leads = { status: '', siteId: '', q: '', from: '', to: '', limit: 100, offset: 0 };
      return renderLeads();
    }
    if (act === 'save-lead-endpoint') {
      const endpoint = $('#leadEndpoint').value.trim();
      await api('/api/leads/config', { method: 'PATCH', body: { endpoint } });
      toast(endpoint ? '接收地址已保存，重新部署站点后生效' : '已清空接收地址，表单回退为邮件提交', 'ok');
      return renderLeads();
    }
    if (act === 'lead-save') {
      const row = btn.closest('tr');
      await api(`/api/leads/${id}`, {
        method: 'PATCH',
        body: { status: row.querySelector('[data-lead-status]').value, note: row.querySelector('[data-lead-note]').value }
      });
      toast('线索已更新', 'ok'); return renderLeads();
    }
    if (act === 'lead-del') {
      if (!confirm('确认删除这条线索？')) return;
      await api(`/api/leads/${id}`, { method: 'DELETE' });
      toast('线索已删除', 'ok'); return renderLeads();
    }
    if (act === 'lead-batch') {
      const ids = [...document.querySelectorAll('.lead-check:checked')].map((c) => c.value);
      if (!ids.length) return toast('请先勾选线索');
      const status = $('#leadBatchStatus').value;
      const r = await api('/api/leads/batch', { method: 'POST', body: { ids, status } });
      toast(`已更新 ${r.changed} 条线索`, 'ok'); return renderLeads();
    }
    if (act === 'lead-export') {
      const qs = new URLSearchParams();
      for (const k of ['status', 'siteId', 'q', 'from', 'to']) if (state.leads[k]) qs.set(k, state.leads[k]);
      window.location.href = `/api/leads/export.csv${qs.toString() ? '?' + qs.toString() : ''}`;
      return;
    }
    if (act === 'lead-simulate') return leadSimulateForm();
    if (act === 'mail-config') return mailConfigForm();
    if (act === 'save-mail-config') {
      const f = Object.fromEntries(new FormData($('#mailConfigForm')).entries());
      const body = {
        mode: f.mode, from: f.from, ccEmail: f.ccEmail, webhookUrl: f.webhookUrl,
        resend: { apiKey: f.resendApiKey, from: f.resendFrom },
        smtp: { host: f.smtpHost, port: Number(f.smtpPort) || 465, secure: f.smtpSecure === 'true', user: f.smtpUser, pass: f.smtpPass }
      };
      try { await api('/api/leads/mail-config', { method: 'POST', body }); toast('邮件通道已保存', 'ok'); return mailConfigForm(); }
      catch (e) { return toast(e.error || '保存失败', 'err'); }
    }
    if (act === 'mail-save-site') {
      const mail = $('#leadMail_' + id)?.value.trim();
      try { await api(`/api/sites/${encodeURIComponent(btn.dataset.site)}`, { method: 'PATCH', body: { leadEmail: mail } }); toast('站点收件邮箱已更新', 'ok'); return mailConfigForm(); }
      catch (e) { return toast(e.error || '保存失败', 'err'); }
    }
    if (act === 'mail-test') {
      try { const r = await api('/api/leads/mail-test', { method: 'POST', body: { siteId: btn.dataset.site } }); toast(`测试邮件已投递至 ${r.to}${r.cc ? `（抄送 ${r.cc}）` : ''}`, 'ok'); return mailConfigForm(); }
      catch (e) { return toast(e.error || '测试失败', 'err'); }
    }
    if (act === 'save-lead-simulate') {
      const f = Object.fromEntries(new FormData($('#leadSimForm')));
      const r = await api('/api/leads/capture', { method: 'POST', body: f });
      closeModal();
      toast(r.ok ? (r.duplicate ? '重复提交已自动去重' : '模拟线索已入收件箱') : (r.error || '提交失败'), r.ok ? 'ok' : 'err');
      return renderLeads();
    }

    // Batch 2 actions
    if (act === 'kw-expand') {
      const r = await api(`/api/sites/${id}/keywords/expand`, { method: 'POST', body: { seed: state.sites.find((s) => s.id === id)?.name || '', targetCount: 60 } });
      toast(r.deduped ? '扩词任务已在队列中' : '扩词任务已入队，完成后可在页面查看关键词簇', 'ok');
      return render();
    }
    if (act === 'growth-goto-kw') { state.contentSiteId = id; state.view = 'content'; return render(); }
    if (act === 'growth-sync') {
      try {
        const r = await api('/api/growth/gsc/sync', { method: 'POST', body: { siteId: id, days: 7 } });
        toast(`GSC 同步完成：查询 ${r.queryRows} 行，页面 ${r.pageRows} 行，索引覆盖 ${r.coverage.coveragePct}%`, 'ok');
      } catch (e) { toast(e.error || 'GSC 同步失败', 'err'); }
      return renderGrowth();
    }
    if (act === 'growth-apply') {
      const r = await api('/api/growth/diagnostics/apply', { method: 'POST', body: { siteId: id, windowDays: 30 } });
      toast(`已回流 ${r.created.length} 个优化任务`, 'ok');
      return renderGrowth();
    }
    if (act === 'growth-add-kw') return growthKeywordForm(id);
    if (act === 'save-growth-kw') {
      const f = Object.fromEntries(new FormData($('#growthKwForm')));
      await api('/api/growth/rank/track', { method: 'POST', body: { siteId: f.siteId, keyword: f.keyword, targetPosition: Number(f.targetPosition) || 20 } });
      closeModal(); toast('关键词已进入排名追踪', 'ok'); return renderGrowth();
    }
    if (act === 'growth-add-link') return growthBacklinkForm(id);
    if (act === 'save-growth-link') {
      const f = Object.fromEntries(new FormData($('#growthLinkForm')));
      try {
        await api('/api/growth/backlinks', { method: 'POST', body: { ...f, siteId: f.siteId } });
        closeModal(); toast('外链已登记', 'ok'); return renderGrowth();
      } catch (e) { toast(e.error || '登记失败', 'err'); }
    }
    if (act === 'kw-import') return keywordImportForm(id);
    if (act === 'save-kw-import') {
      const siteId = $('#kwImportForm').dataset.siteId;
      const text = $('#kwImportText').value.trim();
      const source = $('#kwImportSource')?.value || '';
      if (!text) return toast('请上传或粘贴 CSV / JSON 关键词数据', 'err');
      const r = await api(`/api/sites/${siteId}/keywords/import`, { method: 'POST', body: { csv: text, source } });
      closeModal();
      toast(`已导入真实词库：新增 ${r.inserted}，更新 ${r.updated}（真实指标覆盖 ${Math.round(r.stats.verifiedCoverage * 100)}%）`, 'ok');
      return renderContent();
    }
    if (act === 'doc-manage') return docManageForm(id);
    if (act === 'save-doc-upload') {
      const form = $('#docUploadForm');
      const siteId = form.dataset.siteId;
      const f = Object.fromEntries(new FormData(form).entries());
      const file = $('#docUploadFile')?.files?.[0];
      try {
        const r = await api(`/api/sites/${encodeURIComponent(siteId)}/documents`, {
          method: 'POST', body: { ...f, fileName: file?.name || '', mime: file?.type || 'text/plain' }
        });
        const n = (JSON.parse(r.facts_json || '[]') || []).length;
        toast(`资料已入库，抽取 ${n} 条可核验事实`, 'ok');
        return docManageForm(siteId);
      } catch (e) { return toast(e.error || '上传失败', 'err'); }
    }
    if (act === 'doc-delete') {
      try {
        await api(`/api/sites/${encodeURIComponent(btn.dataset.site)}/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
        toast('资料已删除', 'ok'); return docManageForm(btn.dataset.site);
      } catch (e) { return toast(e.error || '删除失败', 'err'); }
    }
    if (act === 'gkp-config') return gkpConfigForm();
    if (act === 'gkp-save') {
      const f = Object.fromEntries(new FormData($('#gkpForm')).entries());
      const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => String(v || '').trim() !== ''));
      try { await api('/api/keyword-planner/credentials', { method: 'POST', body: clean }); toast('Google Keyword Planner 凭据已加密保存', 'ok'); return gkpConfigForm(); }
      catch (e) { return toast(e.error || '保存失败', 'err'); }
    }
    if (act === 'gkp-clear') {
      await api('/api/keyword-planner/credentials', { method: 'DELETE' });
      toast('已清除 GKP 凭据', 'ok'); return gkpConfigForm();
    }
    if (act === 'gkp-ideas') {
      const f = Object.fromEntries(new FormData($('#gkpIdeasForm')).entries());
      const body = {
        seeds: String(f.seeds || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean),
        siteId: f.siteId, language: f.language,
        geoTargetIds: String(f.geoTargetIds || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean),
        limit: Number(f.limit) || 100
      };
      try {
        const r = await api('/api/keyword-planner/ideas', { method: 'POST', body });
        closeModal();
        toast(`GKP 拉取 ${r.rows.length} 条真实词，导入新增 ${r.imported?.inserted || 0} / 更新 ${r.imported?.updated || 0}`, 'ok');
        return renderContent();
      } catch (e) { return toast(e.error || '拉取失败', 'err'); }
    }
    if (act === 'map-build') {
      const r = await api(`/api/sites/${id}/pages/build`, { method: 'POST', body: { maxPages: 1200 } });
      toast(r.deduped ? '站点地图任务已在队列中' : '站点地图生成任务已入队', 'ok');
      return render();
    }
    if (act === 'pages-draft') {
      const r = await api(`/api/sites/${id}/pages/draft`, { method: 'POST', body: { limit: 20 } });
      toast(r.deduped ? '初稿任务已在队列中' : '初稿生成与双层质检任务已入队', 'ok');
      return render();
    }
    if (act === 'page-draft') {
      await api(`/api/sites/${btn.dataset.site}/pages/draft`, { method: 'POST', body: { pageId: id } });
      toast('该页初稿任务已入队', 'ok'); return render();
    }
    if (act === 'pages-approve') {
      const r = await api(`/api/sites/${id}/pages/review`, { method: 'POST', body: { action: 'approve' } });
      toast(`已通过 ${r.changed} 个待审页面`, r.changed ? 'ok' : ''); return render();
    }
    if (act === 'page-review') {
      const r = await api(`/api/sites/${btn.dataset.site}/pages/review`, { method: 'POST', body: { action: btn.dataset.action, pageIds: [id] } });
      toast(`审核操作完成：${r.changed} 页`, 'ok'); return render();
    }
    if (act === 'site-publish') {
      const r = await api(`/api/sites/${id}/publish`, { method: 'POST', body: { deploy: true } });
      toast(r.deduped ? '发布/部署任务已在队列中' : `已发布 ${r.changed || 0} 页并入队部署`, 'ok');
      return render();
    }
    if (act === 'regen-design') {
      const r = await api(`/api/sites/${id}/design/regenerate`, { method: 'POST' });
      toast(`外观已重建：${r.item.name}`, 'ok'); return render();
    }
    if (act === 'new-ai') return aiProviderForm();
    if (act === 'ai-edit') return aiProviderForm(state.aiProviders.find((p) => p.id === id));
    if (act === 'save-ai') {
      const f = Object.fromEntries(new FormData($('#aiForm')));
      const payload = {
        name: f.name, kind: f.kind, vendor: f.vendor, baseUrl: f.baseUrl, model: f.model,
        apiKey: f.apiKey || undefined, isDefault: Boolean(f.isDefault)
      };
      await api(id ? `/api/ai/providers/${id}` : '/api/ai/providers', { method: id ? 'PATCH' : 'POST', body: payload });
      closeModal(); toast('AI 模型已保存', 'ok'); return render();
    }
    if (act === 'ai-test') {
      btn.disabled = true; btn.textContent = '测试中...';
      const r = await api(`/api/ai/providers/${id}/test`, { method: 'POST' });
      toast(r.ok ? `连接正常：${r.reply}` : `测试失败：${r.error}`, r.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'ai-del') {
      if (!confirm('确认删除该 AI 模型？相关任务路由将自动清空。')) return;
      await api(`/api/ai/providers/${id}`, { method: 'DELETE' });
      toast('已删除', 'ok'); return render();
    }
    if (act === 'gsc-import') return gscImportForm(id);
    if (act === 'save-gsc') {
      const f = Object.fromEntries(new FormData($('#gscForm')));
      const rows = parseGscRows(f.raw);
      const r = await api(`/api/sites/${id}/gsc/import`, { method: 'POST', body: { rows } });
      closeModal(); toast(`已导入 ${r.imported} 条 GSC 指标`, 'ok'); return render();
    }
    // Batch 3 actions
    if (act === 'create-zone') {
      const r = await api(`/api/sites/${id}/onboarding/create-zone`, { method: 'POST' });
      toast(`${r.domain} Zone 已就绪，请到注册商修改 NS`, 'ok'); return render();
    }
    if (act === 'check-ns') {
      const r = await api(`/api/sites/${id}/onboarding/check-ns`, { method: 'POST' });
      toast(r.ok ? `${r.domain} NS 已生效，可以部署` : `${r.domain} NS 尚未生效，当前阶段：${r.label}`, r.ok ? 'ok' : '');
      return render();
    }
    if (act === 'advance-onboarding') {
      const r = await api(`/api/sites/${id}/onboarding/advance`, { method: 'POST', body: { stage: btn.dataset.stage } });
      toast(`${r.domain} 已推进至「${r.label}」`, 'ok'); return render();
    }
    if (act === 'onboarding-batch-check') {
      btn.disabled = true; btn.textContent = '校验中...';
      const r = await api('/api/onboarding/batch-check', { method: 'POST' });
      toast(`校验 ${r.checked} 个域名，${r.activated} 个已生效`, r.activated ? 'ok' : ''); return render();
    }
    if (act === 'deploy-full') {
      const r = await api(`/api/sites/${id}/deploy`, { method: 'POST', body: { full: true } });
      toast(r.deduped ? '该站点已有部署任务在队列中' : '已加入强制全量部署队列', 'ok'); return render();
    }
    if (act === 'save-scheduler') {
      const cfg = {
        enabled: $('#schedEnabled').checked,
        healthMinutes: Number($('#schedHealth').value),
        onboardingMinutes: Number($('#schedOnboarding').value),
        verifyHours: Number($('#schedVerify').value),
        gscHours: Number($('#schedGsc').value)
      };
      const r = await api('/api/scheduler/config', { method: 'PATCH', body: cfg });
      toast(r.config.enabled ? '定时巡检配置已保存' : '定时巡检已停用', 'ok'); return render();
    }
    if (act === 'run-job') {
      btn.disabled = true; btn.textContent = '执行中...';
      const r = await api('/api/scheduler/run', { method: 'POST', body: { job: btn.dataset.job } });
      toast(r.ok ? `作业已执行：${JSON.stringify(r.detail)}` : `作业失败：${r.error}`, r.ok ? 'ok' : 'err');
      return render();
    }
    if (act === 'gsc-oauth') return gscOAuthForm();
    if (act === 'save-gsc-oauth') {
      const f = Object.fromEntries(new FormData($('#gscOAuthForm')));
      await api('/api/gsc/credentials', { method: 'POST', body: f });
      closeModal(); toast('GSC OAuth 凭据已加密保存', 'ok'); return render();
    }
    if (act === 'gsc-sync') {
      btn.disabled = true; btn.textContent = '拉取中...';
      const r = await api('/api/gsc/sync', { method: 'POST', body: { days: state.gscWindow } });
      if (r.skipped) return toast(r.reason, 'err');
      toast(`GSC 拉取完成：${r.syncedSites}/${r.totalSites} 站，导入 ${r.imported} 条${r.errors?.length ? `，${r.errors.length} 个失败` : ''}`, r.errors?.length ? 'err' : 'ok');
      return render();
    }

    if (act === 'verify-account') {
      btn.disabled = true;
      const r = await api(`/api/accounts/${id}/verify`, { method: 'POST' });
      toast(`账户校验通过 · ${r.mode === 'live' ? '同步 ' + r.zones + ' 个 Zone' : '演示模式'}`, 'ok');
      return render();
    }
    if (act === 'sync-account') {
      const r = await api(`/api/accounts/${id}/sync`, { method: 'POST' });
      toast(`已同步 ${r.zones.length} 个 Zone`, 'ok');
      return render();
    }
    if (act === 'del-account') {
      if (!confirm('确认删除该账户？账户下必须没有站点。')) return;
      await api(`/api/accounts/${id}`, { method: 'DELETE' });
      toast('账户已删除', 'ok'); return render();
    }
    if (act === 'deploy-site') {
      const r = await api(`/api/sites/${id}/deploy`, { method: 'POST' });
      toast(r.deduped ? '该站点已有部署任务在队列中，已自动去重' : '已加入部署队列，可在「任务队列」查看进度', 'ok');
      return render();
    }
    if (act === 'batch-deploy') {
      const ids = [...state.selected];
      if (!ids.length) return toast('请先勾选站点');
      const r = await api('/api/sites/batch-deploy', { method: 'POST', body: { siteIds: ids } });
      toast(`已入队 ${r.queued} 个部署任务（去重 ${r.deduped}，失败 ${r.errors.length}）`, r.errors.length ? 'err' : 'ok');
      state.selected.clear();
      return render();
    }
    if (act === 'retry-task') {
      await api(`/api/tasks/${id}/retry`, { method: 'POST' });
      toast('任务已重新入队', 'ok'); return render();
    }
    if (act === 'cancel-task') {
      await api(`/api/tasks/${id}/cancel`, { method: 'POST' });
      toast('任务已取消', 'ok'); return render();
    }
    if (act === 'batch-health') {
      btn.disabled = true; btn.textContent = '巡检中...';
      const r = await api('/api/sites/batch-health', { method: 'POST', body: { siteIds: [...state.selected] } });
      const bad = r.results.filter((x) => x.status !== 'healthy').length;
      toast(`巡检完成：${r.results.length} 个站点，${bad} 个异常`, bad ? 'err' : 'ok');
      return render();
    }
    if (act === 'health-site') {
      const r = await api(`/api/sites/${id}/health`, { method: 'POST' });
      toast(`${r.domain}：${r.status}（HTTP ${r.httpCode || '—'}，${r.latencyMs}ms）`, r.status === 'healthy' ? 'ok' : 'err');
      return render();
    }
    if (act === 'purge-site') {
      await api(`/api/sites/${id}/purge`, { method: 'POST' });
      toast('CDN 缓存已清理', 'ok'); return render();
    }
    if (act === 'del-site') {
      const s = state.sites.find((x) => x.id === id);
      if (!confirm(`确认删除站点 ${s?.domain}？不会自动删除 Cloudflare 上的 Pages 项目与 DNS 记录。`)) return;
      await api(`/api/sites/${id}`, { method: 'DELETE' });
      state.selected.delete(id);
      toast('站点已删除', 'ok'); return render();
    }
    if (act === 'del-template') {
      if (!confirm('确认删除该自定义模板？')) return;
      await api(`/api/templates/${id}`, { method: 'DELETE' });
      toast('模板已删除', 'ok'); return render();
    }
    if (act === 'reset-demo') {
      if (!confirm('确认清空所有数据并重建演示环境？此操作不可撤销。')) return;
      await api('/api/settings/reset-demo', { method: 'POST' });
      toast('演示数据已重置', 'ok'); return render();
    }
  } catch (err) {
    toast(err.message, 'err');
    if (btn.textContent === '部署中...' || btn.textContent === '批量部署中...' || btn.textContent === '巡检中...') render();
  }
}

document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('#nav button');
  if (navBtn) { state.view = navBtn.dataset.view; render(); return; }
  const btn = e.target.closest('[data-act]');
  if (btn) runAction(btn);
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'contentSiteSelect') { state.contentSiteId = el.value; renderContent(); }
  if (el.id === 'evidence-siteSelect') { state.evidenceSiteId = el.value; renderEvidence(); }
  if (el.id === 'gscSiteSelect') { state.gscSiteId = el.value; renderGsc(); }
});
$('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

async function boot() {
  const s = await api('/api/auth/status');
  if (!s.authenticated) {
    $('#loginScreen').hidden = false;
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#loginError');
      err.hidden = true;
      try {
        const r = await api('/api/auth/login', { method: 'POST', body: { password: $('#loginPassword').value } });
        if (r.authenticated) {
          $('#loginPassword').value = '';
          $('#loginScreen').hidden = true;
          $('#appShell').hidden = false;
          render();
        }
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
    return;
  }
  $('#appShell').hidden = false;
  render();
}
boot();
