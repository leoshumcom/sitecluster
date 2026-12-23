'use strict';

// 多代理合并前统一门禁：契约文件、依赖红线、路径隔离、全量单测
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const failures = [];
const pass = (name) => console.log(`  PASS  ${name}`);
const fail = (name, detail) => {
  failures.push(`${name}: ${detail}`);
  console.log(`  FAIL  ${name} — ${detail}`);
};

console.log('SiteCluster 合并前检查');

for (const file of ['AGENTS.md', 'CLAUDE.md', 'README.md', 'server/paths.js', 'server/index.js']) {
  if (fs.existsSync(path.join(ROOT, file))) pass(`文件存在 ${file}`);
  else fail(`文件存在 ${file}`, '缺失');
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies || {});
if (deps.length === 1 && deps[0] === 'sharp') pass('运行时依赖仅 sharp');
else fail('运行时依赖仅 sharp', `实际: ${deps.join(', ') || '无'}`);

const serverDir = path.join(ROOT, 'server');
const hardcoded = fs.readdirSync(serverDir)
  .filter((f) => f.endsWith('.js') && f !== 'paths.js')
  .filter((f) => fs.readFileSync(path.join(serverDir, f), 'utf8').includes("path.join(__dirname, '..', 'data')"));
if (hardcoded.length === 0) pass('无硬编码 data 路径（CLUSTER_DATA_DIR 可完整隔离）');
else fail('无硬编码 data 路径', hardcoded.join(', '));

const test = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', '--test', 'tests/*.test.js'], {
  cwd: ROOT,
  stdio: 'inherit',
  shell: true
});
if (test.status === 0) pass('全量单元测试');
else fail('全量单元测试', `退出码 ${test.status}`);

// 浏览器布局与 PSI 风险审计（多代理合并门禁）：无浏览器时跳过，有浏览器时零错位才放行
const layout = spawnSync(process.execPath, ['--no-warnings=ExperimentalWarning', 'scripts/layout-audit.js'], {
  cwd: ROOT, stdio: 'inherit', shell: true
});
if (layout.status === 0) pass('全模板前端布局与 PSI 风险审计');
else if (layout.stderr && /未找到 Edge\/Chrome/.test(layout.stderr.toString())) pass('全模板前端布局审计（无浏览器，跳过）');
else fail('全模板前端布局与 PSI 风险审计', `退出码 ${layout.status}`);

if (failures.length) {
  console.error(`\n检查未通过（${failures.length} 项），禁止合并。`);
  process.exit(1);
}
console.log('\n检查通过，可以提交/合并。');
