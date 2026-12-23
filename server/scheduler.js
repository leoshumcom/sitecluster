'use strict';

const { all, get, run, log, now, getSetting, setSetting } = require('./db');
const { queue } = require('./queue');
const onboarding = require('./onboarding');

const DEFAULT_CONFIG = {
  enabled: true,
  healthMinutes: 30,
  onboardingMinutes: 15,
  verifyHours: 6,
  gscHours: 6
};

const JOBS = {
  health: { label: '全量健康巡检', intervalKey: 'healthMinutes', unit: 60000 },
  onboarding: { label: '域名 NS 自动校验', intervalKey: 'onboardingMinutes', unit: 60000 },
  verify: { label: '账户 Token 校验', intervalKey: 'verifyHours', unit: 3600000 },
  gsc: { label: 'GSC 数据自动拉取', intervalKey: 'gscHours', unit: 3600000 }
};

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function getConfig() {
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(getSetting('scheduler_config', '{}')) };
  } catch { return { ...DEFAULT_CONFIG }; }
}

function setConfig(patch = {}) {
  const cfg = { ...getConfig() };
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (patch[key] !== undefined) {
      cfg[key] = key === 'enabled' ? Boolean(patch[key]) : Math.max(1, Math.min(1440, Number(patch[key]) || DEFAULT_CONFIG[key]));
    }
  }
  setSetting('scheduler_config', JSON.stringify(cfg));
  return cfg;
}

function lastRun(job) {
  return get('SELECT * FROM scheduler_runs WHERE job=? ORDER BY started_at DESC LIMIT 1', [job]);
}

function status() {
  const cfg = getConfig();
  const jobs = Object.entries(JOBS).map(([key, meta]) => {
    const last = lastRun(key);
    const intervalMs = Math.max(1, Number(cfg[meta.intervalKey]) || DEFAULT_CONFIG[meta.intervalKey]) * meta.unit;
    const lastAt = last?.finished_at || last?.started_at || null;
    const nextAt = lastAt ? new Date(Math.max(Date.now(), new Date(lastAt).getTime() + intervalMs)).toISOString() : null;
    return {
      key, label: meta.label, enabled: cfg.enabled,
      intervalMinutes: Math.round(intervalMs / 60000),
      lastRun: last || null,
      nextRun: nextAt || (cfg.enabled ? '启动后立即执行' : '已停用')
    };
  });
  const runs = all('SELECT * FROM scheduler_runs ORDER BY started_at DESC LIMIT 20')
    .map((r) => ({ ...r, detail: (() => { try { return JSON.parse(r.detail_json || '{}'); } catch { return {}; } })() }));
  return { config: cfg, jobs, runs };
}

async function execute(job) {
  const meta = JOBS[job];
  if (!meta) throw new Error(`未知的定时任务: ${job}`);
  const id = uid('srun');
  const started = now();
  const t0 = Date.now();
  run(`INSERT INTO scheduler_runs (id, job, status, detail_json, started_at) VALUES (?,?,'running','{}',?)`, [id, job, started]);
  try {
    let detail = {};
    if (job === 'health') {
      const sites = all('SELECT id FROM sites');
      const queued = sites.map((s) => queue.enqueue({
        type: 'health_check', payload: { siteId: s.id }, siteId: s.id, priority: 1,
        dedupeKey: `health:${s.id}`
      })).filter((r) => !r.deduped).length;
      detail = { total: sites.length, queued };
    } else if (job === 'onboarding') {
      const r = await onboarding.batchCheck();
      detail = { checked: r.checked, activated: r.activated };
    } else if (job === 'verify') {
      const accounts = all("SELECT id FROM accounts WHERE status='active'");
      const queued = accounts.map((a) => queue.enqueue({
        type: 'verify_account', payload: { accountId: a.id }, accountId: a.id, priority: 2,
        dedupeKey: `verify:${a.id}`
      })).filter((r) => !r.deduped).length;
      detail = { total: accounts.length, queued };
    } else if (job === 'gsc') {
      const gsc = require('./gsc');
      if (typeof gsc.syncAll === 'function') detail = await gsc.syncAll();
      else detail = { skipped: 'GSC 凭据未接入' };
    }
    run(`UPDATE scheduler_runs SET status='success', detail_json=?, finished_at=? WHERE id=?`,
      [JSON.stringify(detail), now(), id]);
    log({ level: 'success', scope: 'scheduler', targetId: id, action: `job.${job}`,
      message: `定时任务「${meta.label}」完成（${Date.now() - t0}ms）`, detail });
    return { job, ok: true, detail };
  } catch (err) {
    run(`UPDATE scheduler_runs SET status='failed', detail_json=?, finished_at=? WHERE id=?`,
      [JSON.stringify({ error: err.message }), now(), id]);
    log({ level: 'error', scope: 'scheduler', targetId: id, action: `job.${job}`,
      message: `定时任务「${meta.label}」失败: ${err.message}` });
    return { job, ok: false, error: err.message };
  }
}

let timer = null;
let busy = false;

function start() {
  if (timer) return;
  const cfg = getConfig();
  if (!cfg.enabled) {
    log({ level: 'info', scope: 'scheduler', action: 'scheduler.start', message: '定时巡检已停用' });
    return;
  }
  timer = setInterval(() => tick(), 30000);
  log({ level: 'info', scope: 'scheduler', action: 'scheduler.start', message: '定时巡检调度器已启动（30s 轮询）' });
  setTimeout(() => tick(), 5000);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const cfg = getConfig();
    if (!cfg.enabled) return;
    for (const [key, meta] of Object.entries(JOBS)) {
      const intervalMs = Math.max(1, Number(cfg[meta.intervalKey]) || DEFAULT_CONFIG[meta.intervalKey]) * meta.unit;
      const last = lastRun(key);
      const elapsed = last ? Date.now() - new Date(last.started_at).getTime() : Infinity;
      if (elapsed >= intervalMs) await execute(key);
    }
  } finally {
    busy = false;
  }
}

module.exports = { DEFAULT_CONFIG, JOBS, getConfig, setConfig, status, execute, start, stop, tick };
