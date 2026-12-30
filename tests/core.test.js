'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { blake3, assetKey } = require('../server/blake3');
const { encrypt, decrypt, maskToken } = require('../server/crypto');
const { generateSiteFiles } = require('../server/site-generator');
const { rootDomain, slugifyDomain } = require('../server/deployer');
const { BUILTIN_TEMPLATES } = require('../server/db');

test('BLAKE3 官方测试向量', () => {
  assert.equal(blake3(''), 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
  assert.equal(blake3('abc'), '6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85');
  // Cloudflare 文档示例：hello.txt 内容为 "Hello, World!"（无换行）
  assert.equal(assetKey('Hello, World!', 'txt'), '7d210d8a1c7bde2e87e5d0e0a8d701ba');
});

test('BLAKE3 多块输入稳定性', () => {
  const big = Buffer.alloc(4096, 'a');
  const h = blake3(big);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, blake3(big));
  assert.notEqual(h, blake3(Buffer.alloc(4095, 'a')));
});

test('API Token 加密与掩码', () => {
  const token = 'cf_live_abcdefghijklmnopqrstuvwxyz123456';
  const enc = encrypt(token);
  assert.notEqual(enc, token);
  assert.equal(decrypt(enc), token);
  assert.equal(maskToken(token).startsWith('cf_l'), true);
  assert.equal(maskToken(token).endsWith('3456'), true);
  assert.equal(maskToken(token).includes('abcdefghijkl'), false);
});

test('域名与 Pages 项目名解析', () => {
  assert.equal(rootDomain('https://shop.acme-parts.com/products'), 'acme-parts.com');
  assert.equal(rootDomain('eurolink-cargo.co.uk'), 'eurolink-cargo.co.uk');
  assert.equal(rootDomain('cn.example.com.cn'), 'example.com.cn');
  assert.equal(slugifyDomain('acme-parts.com'), 'acme-parts');
});

test('生成 B2B 静态站包含 SEO 与站点配置', () => {
  const tpl = BUILTIN_TEMPLATES[0];
  const { cfg, files, headers } = generateSiteFiles(tpl.config, { brand: 'CustomBrand', seo: { title: 'Custom SEO Title' } }, {
    domain: 'custom-brand.com', name: 'Custom Site', template_id: tpl.id
  });
  assert.equal(cfg.brand, 'CustomBrand');
  assert.deepEqual(files.map((f) => f.path), ['index.html', 'sitemap.xml', 'sitemap-1.xml', 'robots.txt', '404.html']);
  const html = files[0].content;
  assert.match(html, /Custom SEO Title/);
  assert.match(html, /https:\/\/custom-brand\.com\//);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /<style>/);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.match(headers, /X-Content-Type-Options/);
});
