'use strict';

const { all, get, run, log, now } = require('./db');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const MAX_CONCURRENT_PER_ACCOUNT = Number(process.env.CLUSTER_MAX_ACCOUNT_CONCURRENCY) || 2;
const STALE_AFTER_MS = 5 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 60 * 1000;

class TaskQueue {
  constructor() {
    this.handlers = new Map();
    this.running = false;
    this.active = new Set();
    this.accountActive = new Map();
    this.pollTimer = null;
    this.workerId = `worker_${process.pid}`;
  }

  register(type, handler) {
    this.handlers.set(type, handler);
  }

  enqueue({ type, payload = {}, siteId = null, accountId = null, priority = 0, maxAttempts = 3, dedupeKey = null, runAfter = null }) {
    if (!this.handlers.has(type)) throw new Error(`未注册的任务类型: ${type}`);
    if (dedupeKey) {
      const existing = get(
        `SELECT * FROM tasks WHERE dedupe_key=? AND status IN ('queued','running','retrying') LIMIT 1`,
        [dedupeKey]
      );
      if (existing) return { task: existing, deduped: true };
    }
    const id = uid('task');
    const stamp = now();
    run(`INSERT INTO tasks (id, type, payload_json, status, priority, max_attempts, account_id, site_id, dedupe_key, run_after, created_at, updated_at)
         VALUES (?,?,?,'queued',?,?,?,?,?,?,?,?)`,
      [id, type, JSON.stringify(payload || {}), priority, maxAttempts, accountId, siteId, dedupeKey, runAfter || stamp, stamp, stamp]);
    log({ level: 'info', scope: 'queue', targetId: id, action: 'task.enqueue', message: `任务入队: ${type}`, detail: { siteId, accountId, dedupeKey } });
    return { task: get('SELECT * FROM tasks WHERE id=?', [id]), deduped: false };
  }

  recoverStale() {
    const cutoff = new Date(Date.now() - STALE_AFTER_MS).toISOString();
    const res = run(`UPDATE tasks SET status='retrying', run_after=?, locked_at=NULL, worker_id=NULL, error='worker 重启恢复'
                     WHERE status='running' AND locked_at < ?`, [now(), cutoff]);
    if (res.changes) log({ level: 'warn', scope: 'queue', action: 'task.recover', message: `恢复 ${res.changes} 个僵死任务` });
  }

  start(concurrency = 3) {
    if (this.running) return;
    this.running = true;
    this.recoverStale();
    this.pollTimer = setInterval(() => this.pump(concurrency), 500);
    this.pump(concurrency);
    log({ level: 'info', scope: 'queue', action: 'queue.start', message: `任务调度器启动（并发 ${concurrency}）` });
  }

  stop() {
    this.running = false;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  pump(concurrency = 3) {
    if (!this.running) return;
    while (this.active.size < concurrency) {
      const task = this.claim();
      if (!task) break;
      this.active.add(task.id);
      this.execute(task).finally(() => this.active.delete(task.id));
    }
  }

  claim() {
    const candidates = all(
      `SELECT * FROM tasks WHERE status IN ('queued','retrying') AND run_after <= ?
       ORDER BY priority DESC, created_at ASC LIMIT 30`, [now()]
    );
    for (const task of candidates) {
      if (task.account_id) {
        const current = this.accountActive.get(task.account_id) || 0;
        if (current >= MAX_CONCURRENT_PER_ACCOUNT) continue;
        const acc = get('SELECT rate_limit_until FROM accounts WHERE id=?', [task.account_id]);
        if (acc?.rate_limit_until && acc.rate_limit_until > now()) {
          run(`UPDATE tasks SET status='retrying', run_after=?, error='账户 API 限流冷却中', updated_at=? WHERE id=?`,
            [acc.rate_limit_until, now(), task.id]);
          continue;
        }
      }
      const res = run(
        `UPDATE tasks SET status='running', locked_at=?, worker_id=?, updated_at=?
         WHERE id=? AND status IN ('queued','retrying')`,
        [now(), this.workerId, now(), task.id]
      );
      if (res.changes === 1) {
        if (task.account_id) this.accountActive.set(task.account_id, (this.accountActive.get(task.account_id) || 0) + 1);
        return get('SELECT * FROM tasks WHERE id=?', [task.id]);
      }
    }
    return null;
  }

  async execute(task) {
    const started = Date.now();
    run('UPDATE tasks SET attempts=attempts+1, updated_at=? WHERE id=?', [now(), task.id]);
    try {
      const handler = this.handlers.get(task.type);
      if (!handler) throw new Error(`未注册的任务类型: ${task.type}`);
      const result = await handler(JSON.parse(task.payload_json || '{}'), task);
      run(`UPDATE tasks SET status='success', result_json=?, error='', locked_at=NULL, updated_at=? WHERE id=?`,
        [JSON.stringify(result || {}), now(), task.id]);
      log({ level: 'success', scope: 'queue', targetId: task.id, action: 'task.done', message: `任务完成: ${task.type} (${Date.now() - started}ms)` });
    } catch (err) {
      const status = err.status || 0;
      if (status === 429 && task.account_id) {
        const until = new Date(Date.now() + RATE_LIMIT_COOLDOWN_MS).toISOString();
        run('UPDATE accounts SET rate_limit_until=?, updated_at=? WHERE id=?', [until, now(), task.account_id]);
        log({ level: 'warn', scope: 'queue', targetId: task.account_id, action: 'account.ratelimit', message: `账户触发 Cloudflare 429，冷却 60 秒` });
      }
      const attempts = task.attempts + 1;
      const canRetry = attempts < task.max_attempts;
      const backoffMs = Math.min(10 * 60 * 1000, Math.pow(2, attempts) * 5000);
      run(`UPDATE tasks SET status=?, run_after=?, error=?, locked_at=NULL, updated_at=? WHERE id=?`,
        [canRetry ? 'retrying' : 'failed', new Date(Date.now() + backoffMs).toISOString(), err.message, now(), task.id]);
      log({ level: canRetry ? 'warn' : 'error', scope: 'queue', targetId: task.id, action: 'task.fail',
        message: `任务失败 ${task.type}（第 ${attempts} 次）: ${err.message}${canRetry ? `，${Math.round(backoffMs / 1000)}s 后重试` : ''}` });
    } finally {
      if (task.account_id) {
        const left = Math.max(0, (this.accountActive.get(task.account_id) || 1) - 1);
        if (left === 0) this.accountActive.delete(task.account_id);
        else this.accountActive.set(task.account_id, left);
      }
    }
  }

  stats() {
    const rows = all('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status');
    const byType = all('SELECT type, COUNT(*) AS n FROM tasks WHERE status IN (\'queued\',\'running\',\'retrying\') GROUP BY type');
    const out = { queued: 0, running: 0, success: 0, failed: 0, retrying: 0, canceled: 0, pendingByType: byType };
    for (const r of rows) out[r.status] = r.n;
    return out;
  }
}

const queue = new TaskQueue();
module.exports = { queue, TaskQueue };
