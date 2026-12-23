'use strict';

const crypto = require('node:crypto');
const { all, get, run, now } = require('./db');

const DEFAULT_UA = 'Mozilla/5.0 (compatible; B2BClusterBot/1.0; +https://example.com/bot)';
const SKIP_EXT = /\.(jpg|jpeg|png|gif|webp|svg|ico|css|js|json|xml|pdf|zip|rar|mp4|woff2?|ttf|eot)(\?|$)/i;
const SKIP_PATH = /(cart|checkout|login|signin|register|account|password|order|privacy|terms|cookie|wp-json|wp-admin|feed|search\?)/i;
const lastFetch = new Map();

function sha(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 16);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).trim();
}

function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^0\./.test(h) || /^::1$/.test(h) || /^\[::1\]$/.test(h)) return true;
  if (/^10\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function normalizeUrl(raw, base) {
  try {
    const u = new URL(String(raw || '').trim(), base);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    u.hash = '';
    return u.href;
  } catch { return ''; }
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

function parseRobots(txt) {
  const rules = [];
  let delay = 0;
  let global = true;
  for (const line of String(txt || '').split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, '').trim();
    if (!clean) continue;
    const m = clean.match(/^(User-agent|Disallow|Crawl-delay)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') global = val === '*';
    else if (global && key === 'disallow' && val) rules.push(val);
    else if (global && key === 'crawl-delay') delay = Math.min(5000, Number(val) * 1000 || 0);
  }
  return { rules, delay };
}

function robotsAllowed(url, robotsTxt) {
  const parsed = parseRobots(robotsTxt);
  const path = new URL(url).pathname;
  for (const rule of parsed.rules) {
    const prefix = rule.split('*')[0];
    if (prefix && path.startsWith(prefix)) return false;
  }
  return true;
}

async function fetchText(url, opts = {}) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('仅支持 http(s) 地址');
  if (!opts.allowPrivate && isPrivateHost(u.hostname)) throw new Error('拒绝访问内网/本机地址');
  const host = u.hostname;
  const gap = Math.max(opts.minDelayMs ?? 250, lastFetch.get(host) ? 0 : 0);
  const elapsed = Date.now() - (lastFetch.get(host) || 0);
  if (lastFetch.has(host) && elapsed < gap) await sleep(gap - elapsed);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12000);
  try {
    const res = await fetch(u.href, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'user-agent': opts.userAgent || DEFAULT_UA,
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.2',
        'accept-language': 'en-US,en;q=0.9'
      }
    });
    lastFetch.set(host, Date.now());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers.get('content-type') || '';
    if (ct && !/html|text|json|xml/i.test(ct)) throw new Error(`不支持的内容类型 ${ct}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > (opts.maxBytes ?? 2 * 1024 * 1024)) throw new Error('页面超过 2MB 上限');
    return buf.toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

function extractMeta(html, name) {
  const re = new RegExp(`<meta\\b[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]).trim() : '';
}

function extractJsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try { out.push(JSON.parse(m[1].trim())); } catch {}
  }
  return out;
}

function findProductsInLd(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findProductsInLd(item, out);
    return out;
  }
  const t = node['@type'];
  const types = Array.isArray(t) ? t : [t];
  if (types.some((x) => String(x || '').toLowerCase() === 'product')) out.push(node);
  for (const [k, v] of Object.entries(node)) {
    if (k === 'offers') continue;
    if (v && typeof v === 'object') findProductsInLd(v, out);
  }
  return out;
}

function ldImage(img) {
  if (!img) return [];
  if (typeof img === 'string') return [img];
  if (Array.isArray(img)) return img.flatMap(ldImage);
  if (typeof img === 'object') return img.url ? [img.url] : [];
  return [];
}

function parseSpecTable(html) {
  const specs = {};
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(html))) {
    const cells = [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((x) => stripTags(x[1]));
    if (cells.length >= 2 && cells[0] && cells[1] && cells[0].length < 60 && cells[1].length < 160) {
      specs[cells[0]] = cells[1];
    }
  }
  return specs;
}

function parseLinks(html, baseUrl) {
  const baseHost = hostOf(baseUrl);
  const seen = new Set();
  const links = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = normalizeUrl(decodeEntities(m[1]), baseUrl);
    if (!url || hostOf(url) !== baseHost) continue;
    if (SKIP_EXT.test(url.pathname) || SKIP_PATH.test(url.pathname)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    links.push(url);
  }
  return links;
}

function parseProductPage(html, url) {
  const ld = findProductsInLd(extractJsonLd(html));
  const title = extractMeta(html, 'og:title') || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const h1 = (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '';
  const description = extractMeta(html, 'og:description') || extractMeta(html, 'description') || '';
  const pageImages = [extractMeta(html, 'og:image'), ...[...html.matchAll(/<img\b[^>]*src=["']([^"']+)["']/gi)].map((x) => x[1])]
    .filter(Boolean).map((x) => normalizeUrl(x, url)).filter(Boolean);
  const tableSpecs = parseSpecTable(html);
  const price = extractMeta(html, 'product:price:amount') || extractMeta(html, 'og:price:amount') || '';
  const currency = extractMeta(html, 'product:price:currency') || 'USD';
  const appHits = [...html.matchAll(/(?:suitable for|used in|ideal for|applications?|designed for)[^.<]{4,120}/gi)]
    .map((x) => stripTags(x[0])).filter((x) => x.length > 10).slice(0, 5);

  if (ld.length) {
    return ld.map((p) => ({
      source_url: url,
      sku: String(p.sku || p.mpn || p.productID || '').trim(),
      title: stripTags(String(p.name || h1 || title)),
      category: Array.isArray(p.category) ? p.category.join(' / ') : String(p.category || ''),
      brand_line: typeof p.brand === 'object' ? String(p.brand.name || '') : String(p.brand || ''),
      summary: stripTags(String(p.description || description)).slice(0, 1200),
      specs: {
        ...tableSpecs,
        ...Object.fromEntries((p.additionalProperty || []).filter((x) => x && x.name).map((x) => [x.name, String(x.value ?? '')]))
      },
      applications: appHits,
      price_text: p.offers ? [p.offers.price || price, p.offers.priceCurrency || currency].filter(Boolean).join(' ') : (price ? `${price} ${currency}` : ''),
      image_urls: [...ldImage(p.image), ...pageImages].filter(Boolean)
    }));
  }

  const cleanTitle = stripTags(h1 || title);
  if (!cleanTitle || cleanTitle.length < 3) return [];
  return [{
    source_url: url,
    sku: '',
    title: cleanTitle,
    category: '',
    brand_line: '',
    summary: stripTags(description).slice(0, 1200),
    specs: tableSpecs,
    applications: appHits,
    price_text: price ? `${price} ${currency}` : '',
    image_urls: pageImages
  }];
}

function slugify(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'item';
}

function normalizeSpecs(specs = {}) {
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(specs || {})) {
    const key = stripTags(rawKey).slice(0, 60);
    let val = String(rawVal ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (!key || !val) continue;
    val = val.replace(/\b(\d+(?:\.\d+)?)\s*inch(?:es)?\b/gi, (_, n) => `${(Number(n) * 25.4).toFixed(1)} mm`);
    val = val.replace(/\b(\d+(?:\.\d+)?)\s*lbs?\b/gi, (_, n) => `${(Number(n) * 0.4536).toFixed(2)} kg`);
    out[key] = val;
  }
  return out;
}

function normalizeProduct(raw, source = {}) {
  const title = String(raw.title || '').trim().slice(0, 200);
  if (!title) return null;
  const sku = String(raw.sku || '').trim().slice(0, 80) || `${slugify(title)}-${sha(title).slice(0, 6)}`;
  const summary = String(raw.summary || '').trim().slice(0, 1600);
  const specs = normalizeSpecs(raw.specs);
  const applications = [...new Set((raw.applications || []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 12);
  const imageUrls = [...new Set((raw.image_urls || []).filter(Boolean))].slice(0, 8);
  const keywords = [...new Set([
    title.toLowerCase(),
    String(raw.category || '').toLowerCase(),
    ...Object.keys(specs).map((x) => `${title.toLowerCase()} ${x.toLowerCase()}`)
  ].filter((x) => x && x.length > 2))].slice(0, 16);
  const facts = [
    ...Object.entries(specs).slice(0, 12).map(([k, v]) => `${k}: ${v}`),
    ...applications.slice(0, 4)
  ];
  const contentHash = sha([title, summary, JSON.stringify(specs), raw.price_text || ''].join('|'));
  return {
    source_id: source.id || '',
    source_url: String(raw.source_url || '').slice(0, 500),
    sku,
    title,
    category: String(raw.category || '').slice(0, 120),
    brand_line: String(raw.brand_line || '').slice(0, 120),
    summary,
    specs,
    applications,
    price_text: String(raw.price_text || '').slice(0, 80),
    moq: String(raw.moq || '').slice(0, 60),
    lead_time: String(raw.lead_time || '').slice(0, 60),
    certifications: Array.isArray(raw.certifications) ? raw.certifications.slice(0, 12) : [],
    image_urls: imageUrls,
    facts,
    keywords,
    content_hash: contentHash
  };
}

async function crawlSource(source, opts = {}) {
  const baseUrl = normalizeUrl(source.base_url || source.url, 'https://example.com/');
  if (!baseUrl) throw new Error('采集入口地址无效');
  const optsFull = { ...opts, allowPrivate: opts.allowPrivate ?? false };
  const robotsTxt = await fetchText(`${new URL(baseUrl).origin}/robots.txt`, { ...optsFull, timeoutMs: 5000 }).catch(() => '');
  if (!robotsAllowed(baseUrl, robotsTxt)) throw new Error('robots.txt 禁止采集该入口');
  const delay = Math.max(optsFull.minDelayMs ?? 250, parseRobots(robotsTxt).delay || 0);

  const maxPages = Math.min(opts.maxPages ?? 40, 200);
  const maxDepth = Math.min(opts.maxDepth ?? 3, 6);
  const queue = [{ url: baseUrl, depth: 0 }];
  const visited = new Set();
  const products = new Map();
  const errors = [];
  let pages = 0;

  while (queue.length && pages < maxPages) {
    const item = queue.shift();
    if (visited.has(item.url)) continue;
    visited.add(item.url);
    let html;
    try {
      html = await fetchText(item.url, { ...optsFull, minDelayMs: delay });
      pages++;
    } catch (e) {
      errors.push({ url: item.url, error: e.message });
      continue;
    }
    let parsed = [];
    try { parsed = parseProductPage(html, item.url); } catch (e) { errors.push({ url: item.url, error: e.message }); }
    for (const p of parsed) {
      const normalized = normalizeProduct(p, source);
      if (normalized && !products.has(normalized.sku)) products.set(normalized.sku, normalized);
    }
    if (item.depth < maxDepth) {
      for (const link of parseLinks(html, item.url)) {
        if (!visited.has(link) && queue.length < maxPages * 4) queue.push({ url: link, depth: item.depth + 1 });
      }
    }
    if (opts.onProgress) opts.onProgress({ pages, found: products.size, url: item.url });
  }

  return {
    products: [...products.values()],
    visited: [...visited],
    errors,
    stats: { pages, found: products.size, errors: errors.length }
  };
}

function saveSource({ name, base_url, kind = 'crawl', config = {} }) {
  if (!/^https?:\/\//i.test(String(base_url || ''))) throw new Error('入口地址必须是完整 http(s) URL');
  const id = 'src_' + crypto.randomBytes(6).toString('hex');
  const stamp = now();
  run(`INSERT INTO product_sources (id, name, base_url, kind, status, config_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'idle', ?, ?, ?)`, [id, name || hostOf(base_url), base_url, kind, JSON.stringify(config || {}), stamp, stamp]);
  return get('SELECT * FROM product_sources WHERE id=?', [id]);
}

function listSources() {
  return all('SELECT * FROM product_sources ORDER BY created_at DESC');
}

module.exports = {
  crawlSource, parseProductPage, parseLinks, parseSpecTable, normalizeProduct, normalizeUrl,
  fetchText, robotsAllowed, parseRobots, isPrivateHost, saveSource, listSources, sha
};
