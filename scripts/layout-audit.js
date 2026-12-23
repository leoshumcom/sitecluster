'use strict';

/**
 * 全模板 × 全骨架前端布局与 PSI 风险审计。
 * 使用本机 Edge/Chrome headless + CDP，无需额外依赖。
 * 用法：node scripts/layout-audit.js [--fix-report]
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BUILTIN_TEMPLATES } = require('../server/templates-data');
const { SKELETONS, ephemeralProfile } = require('../server/design');
const { generateSiteFiles } = require('../server/site-generator');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.agent', 'layout-audit');
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'laptop', width: 1024, height: 768 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 }
];

function findBrowser() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

function generateFixtures() {
  fs.mkdirSync(OUT, { recursive: true });
  const combos = [];
  for (const tpl of BUILTIN_TEMPLATES) {
    for (const skeleton of Object.keys(SKELETONS)) {
      const site = { id: null, name: tpl.name, domain: `${tpl.id}.preview.example.com`, lang: tpl.config.lang || 'en', template_id: tpl.id };
      const profile = ephemeralProfile({ ...site, skeleton });
      profile.skeleton = skeleton;
      Object.assign(profile.components, SKELETONS[skeleton], {
        classPrefix: profile.components.classPrefix,
        varPrefix: profile.components.varPrefix,
        navItems: skeleton === 'minimal' ? ['contact'] : ['products', 'about', 'contact'],
        showStats: SKELETONS[skeleton].order.includes('stats'),
        showBreadcrumb: skeleton !== 'minimal',
        ctaShape: 'solid',
        sectionOrder: [...SKELETONS[skeleton].order]
      });
      const { files, audit } = generateSiteFiles(tpl.config, {}, site, { profile });
      const home = files.find((f) => f.path === 'index.html');
      const file = path.join(OUT, `${tpl.id}__${skeleton}.html`);
      fs.writeFileSync(file, home.content, 'utf8');
      combos.push({ template: tpl.id, skeleton, file, audit });
    }
  }
  return combos;
}

async function startBrowser(browserPath, port) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-audit-'));
  const child = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--hide-scrollbars',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return { child, userDataDir, info: await r.json() };
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  child.kill('SIGKILL');
  throw new Error('无法启动 headless 浏览器');
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const c = new CDP(ws);
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { resolve, reject } = c.pending.get(msg.id);
        c.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
    return c;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { this.ws.close(); }
}

const DROPDOWN_FN = `(() => {
  const issues = [];
  const W = window.innerWidth;
  for (const d of document.querySelectorAll('details[class*="-drop"]')) {
    d.open = true;
    const menu = d.querySelector('[class*="-menu"]');
    if (!menu) continue;
    const r = menu.getBoundingClientRect();
    if (r.right > W + 1 || r.left < -1) issues.push('下拉菜单越界: ' + d.querySelector('summary').textContent.trim().slice(0, 20));
    for (const a of menu.querySelectorAll('a')) {
      const ar = a.getBoundingClientRect();
      if (ar.right > W + 1 || ar.left < -1) issues.push('下拉项越界: ' + a.textContent.trim().slice(0, 20));
    }
    d.open = false;
  }
  return issues;
})()`;

const AUDIT_FN = `(() => {
  const out = { issues: [], navRect: null, navItems: [], overflow: 0, psi: [] };
  const W = window.innerWidth;
  const scrollW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  if (scrollW > W + 1) out.issues.push('横向溢出 ' + scrollW + 'px > ' + W + 'px');
  out.overflow = scrollW - W;

  const header = document.querySelector('header, aside');
  if (!header) { out.issues.push('缺少导航容器'); return out; }
  const hr = header.getBoundingClientRect();
  out.navRect = { top: Math.round(hr.top), height: Math.round(hr.height), width: Math.round(hr.width) };

  const nav = header.querySelector('nav') || header;
  const items = [...nav.children].filter(el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0);
  out.navItems = items.map(el => {
    const r = el.getBoundingClientRect();
    return { tag: el.tagName.toLowerCase(), cls: el.className, text: (el.textContent || '').trim().slice(0, 28),
      left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
  });

  // 同一行检测：桌面端所有导航直接子项必须在同一视觉行（顶部差 <= 8px 且垂直重叠 >= 50%）
  if (W >= 1024 && items.length > 1) {
    const tops = items.map(el => el.getBoundingClientRect().top);
    const span = Math.max(...tops) - Math.min(...tops);
    if (span > 8) out.issues.push('导航未排在一行（项顶部跨度 ' + Math.round(span) + 'px）');
    if (hr.height > 110) out.issues.push('导航高度异常 ' + Math.round(hr.height) + 'px');
  }

  // 可点击元素矩形重叠检测（排除绝对定位的隐藏下拉菜单）
  const clickables = [...nav.querySelectorAll('a, summary, button')].filter(el => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (el.closest('[class*="-menu"]')) return false;
    const st = getComputedStyle(el);
    return st.position !== 'absolute' && st.visibility !== 'hidden';
  });
  for (let i = 0; i < clickables.length; i++) {
    for (let j = i + 1; j < clickables.length; j++) {
      const a = clickables[i], b = clickables[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ox > 2 && oy > 2) out.issues.push('导航元素重叠: "' + a.textContent.trim().slice(0,20) + '" 与 "' + b.textContent.trim().slice(0,20) + '" (' + Math.round(ox) + 'x' + Math.round(oy) + 'px)');
    }
  }

  // 导航项超出视口
  for (const el of clickables) {
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 || r.left < -1) out.issues.push('导航元素越界: "' + el.textContent.trim().slice(0,20) + '"');
  }

  // PSI / Core Web Vitals 静态风险
  if (document.querySelector('script[src], link[rel="stylesheet"], link[rel="preload" i]')) out.psi.push('存在外部阻塞资源');
  for (const img of document.querySelectorAll('img')) {
    if (!img.getAttribute('width') || !img.getAttribute('height')) out.psi.push('图片缺少显式尺寸(CLS 风险): ' + (img.getAttribute('alt') || '').slice(0, 24));
    if (!img.getAttribute('loading')) out.psi.push('图片缺少 loading 属性: ' + (img.getAttribute('alt') || '').slice(0, 24));
  }
  const lcp = document.querySelector('h1');
  if (lcp && getComputedStyle(lcp).fontFamily.includes('@font-face')) out.psi.push('使用自定义字体');
  if (out.navRect.height < 40) out.psi.push('导航高度过小，触控目标不足');
  out.psi = [...new Set(out.psi)];
  return out;
})()`;

async function run() {
  const browserPath = findBrowser();
  if (!browserPath) throw new Error('未找到 Edge/Chrome');
  const combos = generateFixtures();
  const port = 9400 + (process.pid % 400);
  const { child, userDataDir, info } = await startBrowser(browserPath, port);
  const cdp = await CDP.connect(info.webSocketDebuggerUrl);
  const results = [];
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    for (const combo of combos) {
      for (const vp of VIEWPORTS) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: false }, sessionId);
        await cdp.send('Page.navigate', { url: 'file:///' + combo.file.replace(/\\/g, '/') }, sessionId);
        await new Promise((r) => setTimeout(r, 90));
        const { result } = await cdp.send('Runtime.evaluate', { expression: AUDIT_FN, returnByValue: true }, sessionId);
        const { result: dropResult } = await cdp.send('Runtime.evaluate', { expression: DROPDOWN_FN, returnByValue: true }, sessionId);
        const data = result.value || { issues: ['审计脚本执行失败'], psi: [] };
        results.push({ template: combo.template, skeleton: combo.skeleton, viewport: vp.name,
          issues: [...new Set([...(data.issues || []), ...(dropResult.value || [])])], psi: data.psi, audit: combo.audit,
          navRect: data.navRect, navItems: data.navItems });
      }
    }
    await cdp.send('Target.closeTarget', { targetId });
  } finally {
    cdp.close();
    child.kill('SIGKILL');
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  const bad = results.filter((r) => r.issues.length || r.psi.length);
  const summary = {
    combos: combos.length,
    checks: results.length,
    failed: bad.length,
    layoutIssues: results.filter((r) => r.issues.length).length,
    psiIssues: results.filter((r) => r.psi.length).length,
    homeBytesRange: [Math.min(...combos.map((c) => c.audit.homeBytes)), Math.max(...combos.map((c) => c.audit.homeBytes))],
    maxCssBytes: Math.max(...combos.map((c) => c.audit.cssBytes)),
    results
  };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify({ combos: summary.combos, checks: summary.checks, failed: summary.failed,
    layoutIssues: summary.layoutIssues, psiIssues: summary.psiIssues, homeBytesRange: summary.homeBytesRange,
    maxCssBytes: summary.maxCssBytes }, null, 2));
  const byIssue = new Map();
  for (const r of bad) {
    for (const issue of [...r.issues.map((x) => '[布局] ' + x), ...r.psi.map((x) => '[PSI] ' + x)]) {
      const key = issue.replace(/\d+px/g, 'Npx').replace(/"[^"]+"/g, '"…"');
      byIssue.set(key, (byIssue.get(key) || 0) + 1);
    }
  }
  console.log('问题分布（按出现次数）:');
  for (const [k, v] of [...byIssue.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${v}\t${k}`);
  console.log('详细报告:', path.join(OUT, 'report.json'));
}

run().catch((e) => { console.error(e); process.exit(1); });
