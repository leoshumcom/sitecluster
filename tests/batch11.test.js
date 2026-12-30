'use strict';

process.env.CLUSTER_DB_PATH = require('node:path').join(__dirname, '..', 'data', 'test-batch11.db');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { BUILTIN_TEMPLATES } = require('../server/templates-data');
const { SKELETONS, ephemeralProfile, renderProfileCss } = require('../server/design');
const { generateSiteFiles } = require('../server/site-generator');

function renderTemplate(tpl, skeleton) {
  const site = { id: null, name: tpl.name, domain: `${tpl.id}.preview.example.com`, lang: 'en', template_id: tpl.id };
  const profile = ephemeralProfile(site);
  if (skeleton) {
    profile.skeleton = skeleton;
    profile.components = { ...profile.components, ...SKELETONS[skeleton], sectionOrder: [...SKELETONS[skeleton].order] };
  }
  const result = generateSiteFiles(tpl.config, {}, site, { profile });
  const html = result.files.find((f) => f.path === 'index.html').content;
  return { html, audit: result.audit, profile, css: renderProfileCss(profile) };
}

test('B11-1 6 套骨架关键 CSS 语法完整，导航规则无丢失', () => {
  for (const sk of Object.keys(SKELETONS)) {
    const tpl = BUILTIN_TEMPLATES[0];
    const { css, profile } = renderTemplate(tpl, sk);
    const k = profile.components.classPrefix;
    assert.doesNotMatch(css, /\}\s*position:sticky/, `${sk} 不得出现裸 sticky 声明`);
    assert.match(css, new RegExp(`\\.${k}-nav\\{display:flex`), `${sk} 导航 flex 规则`);
    assert.match(css, new RegExp(`\\.${k}-links>\\*\\{[^}]*min-height:44px`), `${sk} 导航触控目标 44px`);
    assert.match(css, new RegExp(`\\.${k}-side\\{`), `${sk} 侧栏样式必须定义`);
    assert.equal(/position:sticky/.test(css), SKELETONS[sk].header === 'sticky', `${sk} sticky 仅用于声明骨架`);
    assert.ok(Buffer.byteLength(css) <= 5120, `${sk} CSS 超出 5120 B`);
  }
});

test('B11-2 10 模板 × 6 骨架导航结构一致，单行布局与 CTA 不缺失', () => {
  for (const tpl of BUILTIN_TEMPLATES) {
    for (const sk of Object.keys(SKELETONS)) {
      const { html, profile } = renderTemplate(tpl, sk);
      const k = profile.components.classPrefix;
      const head = html.slice(html.indexOf('<body>'), html.indexOf('<main>'));
      assert.match(head, new RegExp(`class="(?:${k}-wrap )?${k}-nav"|class="${k}-wrap" style="text-align:center`), `${tpl.id}/${sk} 导航容器`);
      assert.match(head, new RegExp(`<nav class="${k}-links">`), `${tpl.id}/${sk} 分类菜单容器`);
      assert.match(head, new RegExp(`class="${k}-cta"`), `${tpl.id}/${sk} 导航 CTA`);
      assert.doesNotMatch(head, new RegExp(`${k}-sidelinks`), `${tpl.id}/${sk} 无未定义样式类`);
      if (sk === 'industrial') assert.match(head, /position:static/, 'utility topbar 不与 sticky header 重叠');
    }
  }
});

test('B11-3 PSI 优先规避：0 外部阻塞、0 JS、显式图片尺寸、首图高优先级与防 CLS', () => {
  for (const tpl of BUILTIN_TEMPLATES) {
    for (const sk of Object.keys(SKELETONS)) {
      const { html, audit } = renderTemplate(tpl, sk);
      assert.equal(audit.pass, true, `${tpl.id}/${sk}: ${audit.violations.join(';')}`);
      assert.ok(audit.cssBytes <= 5120, `${tpl.id}/${sk} CSS 预算`);
      assert.ok(audit.homeBytes <= 13312, `${tpl.id}/${sk} 首页预算`);
      assert.equal(audit.jsBytes, 0);
      assert.ok(!/<script(?![^>]+application\/ld\+json)/i.test(html), '仅允许 JSON-LD 内联脚本');
      assert.ok(!/@import|url\(["']?https?:/i.test(html), '无外部字体或样式请求');
      const images = html.match(/<img\b[^>]*>/g) || [];
      for (const img of images) {
        assert.match(img, /width="\d+"/, '图片显式宽度防 CLS');
        assert.match(img, /height="\d+"/, '图片显式高度防 CLS');
        assert.match(img, /loading="(?:eager|lazy)"/, '图片声明加载策略');
      }
      if (images.length) assert.match(images[0], /fetchpriority="high"/, '首图 LCP 高优先级');
    }
  }
});

test('B11-4 浏览器布局审计报告（若已生成）必须零错位', () => {
  const report = path.join(__dirname, '..', '.agent', 'layout-audit', 'report.json');
  if (!fs.existsSync(report)) return;
  const data = JSON.parse(fs.readFileSync(report, 'utf8'));
  assert.equal(data.failed, 0, '存在布局或 PSI 风险: ' + JSON.stringify(data.results.filter((r) => r.issues.length || r.psi.length).slice(0, 5)));
  assert.equal(data.checks, 60 * 4);
});
