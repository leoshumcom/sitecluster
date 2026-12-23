'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch1.db');
const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { get, run } = require('../server/db');
const { hashPassword, verifyPassword, initAuth } = require('../server/auth');
const { TaskQueue } = require('../server/queue');

test('密码哈希与校验', () => {
  const hash = hashPassword('StrongPass123!');
  assert.notEqual(hash, 'StrongPass123!');
  assert.equal(verifyPassword('StrongPass123!', hash), true);
  assert.equal(verifyPassword('wrong', hash), false);
  assert.match(hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
});

test('首次初始化生成管理员密码', () => {
  const info = initAuth();
  assert.ok(['generated', 'stored', 'env'].includes(info.passwordSource));
  if (info.password) assert.ok(info.password.length >= 12);
  assert.ok(get("SELECT value FROM settings WHERE key='auth_password_hash'").value);
});

test('持久化队列：去重、执行、失败重试、允许历史完成后再次入队', async () => {
  for (const t of ['gsc_metrics', 'leads', 'design_profiles', 'pages', 'keyword_clusters', 'tasks', 'deployments', 'sites', 'accounts', 'logs']) {
    run(`DELETE FROM ${t}`);
  }
  const q = new TaskQueue();
  let calls = 0;
  q.register('noop', async () => { calls++; return { calls }; });
  q.register('flaky', async () => { throw new Error('模拟失败'); });

  const first = q.enqueue({ type: 'noop', dedupeKey: 'deploy:site_1' });
  const dup = q.enqueue({ type: 'noop', dedupeKey: 'deploy:site_1' });
  assert.equal(first.deduped, false);
  assert.equal(dup.deduped, true);
  assert.equal(dup.task.id, first.task.id);

  await q.execute(get('SELECT * FROM tasks WHERE id=?', [first.task.id]));
  assert.equal(get('SELECT status FROM tasks WHERE id=?', [first.task.id]).status, 'success');
  assert.equal(calls, 1);

  // 历史任务完成后，允许相同 dedupeKey 再次入队
  const second = q.enqueue({ type: 'noop', dedupeKey: 'deploy:site_1' });
  assert.equal(second.deduped, false);
  assert.notEqual(second.task.id, first.task.id);

  const fail = q.enqueue({ type: 'flaky', maxAttempts: 2 });
  await q.execute(get('SELECT * FROM tasks WHERE id=?', [fail.task.id]));
  const afterFail = get('SELECT * FROM tasks WHERE id=?', [fail.task.id]);
  assert.equal(afterFail.status, 'retrying');
  assert.equal(afterFail.attempts, 1);
  assert.match(afterFail.error, /模拟失败/);
  assert.ok(afterFail.run_after > new Date().toISOString());
});

test.after(() => {
  try { fs.unlinkSync(process.env.CLUSTER_DB_PATH); } catch {}
  try { fs.unlinkSync(process.env.CLUSTER_DB_PATH + '-wal'); } catch {}
  try { fs.unlinkSync(process.env.CLUSTER_DB_PATH + '-shm'); } catch {}
});
