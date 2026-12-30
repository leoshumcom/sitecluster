'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { generateSiteFiles } = require('../server/site-generator');
const redirects = require('../server/redirects');

test('B16-1 首页输出 WebSite 结构化数据与 og:site_name', () => {
  const out = generateSiteFiles({}, { brand: 'Bizibo', siteName: 'Bizibo Safety Shoes' }, {
    domain: 'bizibo.com', name: 'Bizibo', template_id: 'manufacturing'
  }, { pages: [] });
  const html = out.files.find((f) => f.path === 'index.html').content;
  assert.match(html, /<meta property="og:site_name" content="Bizibo Safety Shoes">/);
  const m = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
  assert.ok(m);
  const schema = JSON.parse(m[1]);
  const site = schema['@graph'].find((n) => n['@type'] === 'WebSite');
  assert.equal(site.name, 'Bizibo Safety Shoes');
  assert.equal(site.url, 'https://bizibo.com/');
  assert.ok(schema['@graph'].some((n) => n['@type'] === 'Organization' && n.name === 'Bizibo Safety Shoes'));
});

test('B16-2 生成 404 页面且不进入 sitemap', () => {
  const out = generateSiteFiles({}, { brand: 'Czi', siteName: 'Czi Safety Shoes' }, {
    domain: 'czi.cc', name: 'Czi', template_id: 'manufacturing'
  }, { pages: [] });
  const notFound = out.files.find((f) => f.path === '404.html');
  assert.ok(notFound);
  assert.match(notFound.content, /404 — Page Not Found/);
  assert.match(notFound.content, /noindex,follow/);
  const sm = out.files.find((f) => f.path === 'sitemap-1.xml').content;
  assert.doesNotMatch(sm, /404\.html/);
});

test('B16-3 重定向 CSV 解析与静态优先排序', () => {
  const rows = redirects.parseRedirectsCsv('from_path,to_path,status,note\n/old/*,/new/:splat,301,wildcard\n/legacy,/products/new,301,exact\n/gone,,410,removed\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].from_path, '/old/*');
  const file = redirects.buildRedirectsFile(rows);
  const lines = file.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^\/legacy\s+\/products\/new\s+301$/);
  assert.match(lines[1], /^\/old\/\*\s+\/new\/:splat\s+301$/);
});
