'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { all, get, run, now, log } = require('./db');
const { sha } = require('./crawler');
const ai = require('./ai');

const { DATA_DIR } = require('./paths');
const CACHE_DIR = path.join(DATA_DIR, 'media', 'cache');
const VARIANT_DIR = path.join(DATA_DIR, 'media', 'variants');
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

const RECIPE_POOL = [
  { name: '纯白标准', bg: '#ffffff', ratio: '1:1', fit: 'contain', offset_x: 0, offset_y: 0, zoom: 1.00, tone: 'none', quality: 76, max_width: 800, scene: 'studio', camera: 'center', angle_deg: 0, overlay_opacity: 0.18, shadow: 0 },
  { name: '车间透视', bg: '#f1f3f5', ratio: '4:3', fit: 'contain', offset_x: -0.12, offset_y: 0.02, zoom: 0.94, tone: 'cool', quality: 74, max_width: 800, scene: 'workshop', camera: 'offset_left', angle_deg: -2, overlay_opacity: 0.24, shadow: 1 },
  { name: '暖灰目录', bg: '#f6f3ee', ratio: '3:4', fit: 'contain', offset_x: 0.12, offset_y: 0.04, zoom: 0.82, tone: 'warm', quality: 72, max_width: 720, scene: 'surface', camera: 'closeup', angle_deg: 2, overlay_opacity: 0.20, shadow: 1 },
  { name: '蓝图技术', bg: '#edf2f7', ratio: '16:10', fit: 'contain', offset_x: 0, offset_y: -0.08, zoom: 0.90, tone: 'cool', quality: 75, max_width: 880, scene: 'blueprint', camera: 'high', angle_deg: 0, overlay_opacity: 0.28, shadow: 0 },
  { name: '纯白特写', bg: '#ffffff', ratio: '1:1', fit: 'contain', offset_x: 0.14, offset_y: 0.08, zoom: 1.16, tone: 'none', quality: 70, max_width: 720, scene: 'grid', camera: 'closeup', angle_deg: 1.5, overlay_opacity: 0.22, shadow: 1 },
  { name: '仓储货架', bg: '#f8fafc', ratio: '4:3', fit: 'contain', offset_x: -0.16, offset_y: -0.04, zoom: 0.88, tone: 'cool', quality: 78, max_width: 800, scene: 'warehouse', camera: 'wide', angle_deg: -1.5, overlay_opacity: 0.22, shadow: 1 },
  { name: '技术网格', bg: '#faf8f4', ratio: '1:1', fit: 'contain', offset_x: 0.14, offset_y: -0.06, zoom: 1.28, tone: 'warm', quality: 73, max_width: 760, scene: 'grid', camera: 'offset_right', angle_deg: -2.5, overlay_opacity: 0.26, shadow: 0 },
  { name: '石墨浅底', bg: '#eceff1', ratio: '1:1', fit: 'contain', offset_x: -0.18, offset_y: 0.14, zoom: 1.34, tone: 'none', quality: 71, max_width: 720, scene: 'workshop', camera: 'low', angle_deg: -3, overlay_opacity: 0.32, shadow: 1 },
  { name: '宽幅展台', bg: '#f4f6f8', ratio: '16:10', fit: 'contain', offset_x: 0.10, offset_y: 0.02, zoom: 0.92, tone: 'cool', quality: 76, max_width: 900, scene: 'surface', camera: 'offset_right', angle_deg: -1, overlay_opacity: 0.24, shadow: 1 },
  { name: '紧凑蓝格', bg: '#ffffff', ratio: '4:3', fit: 'contain', offset_x: -0.06, offset_y: 0.05, zoom: 1.12, tone: 'none', quality: 69, max_width: 760, scene: 'blueprint', camera: 'closeup', angle_deg: 2.5, overlay_opacity: 0.22, shadow: 0 }
];
const SCENES = ['studio', 'grid', 'blueprint', 'workshop', 'warehouse', 'surface'];
const CAMERAS = ['center', 'closeup', 'wide', 'offset_left', 'offset_right', 'low', 'high'];

function safeSlug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sku';
}

function ratioToDims(ratio) {
  const m = String(ratio || '1:1').match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (!m) return [1, 1];
  return [Math.max(1, Number(m[1])), Math.max(1, Number(m[2]))];
}

function ensureRecipe(siteId) {
  const existing = get('SELECT * FROM image_recipes WHERE site_id=?', [siteId]);
  if (existing) return existing;
  const site = get('SELECT id, name FROM sites WHERE id=?', [siteId]);
  const idx = parseInt(sha(siteId + (site?.name || '')), 16) % RECIPE_POOL.length;
  const base = RECIPE_POOL[idx];
  const stamp = now();
  const id = 'rcp_' + crypto.randomBytes(6).toString('hex');
  run(`INSERT INTO image_recipes (id, site_id, name, bg, ratio, fit, offset_x, offset_y, zoom, tone, quality, max_width, format, scene, camera, angle_deg, overlay_opacity, shadow, version, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'webp', ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    [id, siteId, base.name, base.bg, base.ratio, base.fit, base.offset_x, base.offset_y, base.zoom, base.tone, base.quality, base.max_width,
      base.scene, base.camera, base.angle_deg, base.overlay_opacity, base.shadow, stamp, stamp]);
  return get('SELECT * FROM image_recipes WHERE site_id=?', [siteId]);
}

function updateRecipe(siteId, patch = {}) {
  const current = ensureRecipe(siteId);
  const allowed = ['name', 'bg', 'ratio', 'fit', 'offset_x', 'offset_y', 'zoom', 'tone', 'quality', 'max_width', 'format', 'enabled', 'watermark_box_json', 'scene', 'camera', 'angle_deg', 'overlay_opacity', 'shadow', 'ai_enabled', 'ai_prompt'];
  const fields = [];
  const values = [];
  for (const key of allowed) {
    if (patch[key] === undefined) continue;
    if (key === 'bg' && !/^#[0-9a-f]{3,8}$/i.test(String(patch[key]))) throw new Error('背景色必须是十六进制颜色');
    if (key === 'ratio' && !/^\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?$/.test(String(patch[key]))) throw new Error('比例格式应为 4:3');
    if (key === 'scene' && !SCENES.includes(String(patch[key]))) throw new Error('场景类型无效');
    if (key === 'camera' && !CAMERAS.includes(String(patch[key]))) throw new Error('镜头构图无效');
    if (key === 'quality') patch[key] = Math.max(30, Math.min(95, Number(patch[key]) || 78));
    if (key === 'max_width') patch[key] = Math.max(240, Math.min(1600, Number(patch[key]) || 800));
    if (['offset_x', 'offset_y'].includes(key)) patch[key] = Math.max(-0.4, Math.min(0.4, Number(patch[key]) || 0));
    if (key === 'zoom') patch[key] = Math.max(0.6, Math.min(1.4, Number(patch[key]) || 1));
    if (key === 'angle_deg') patch[key] = Math.max(-3, Math.min(3, Number(patch[key]) || 0));
    if (key === 'overlay_opacity') patch[key] = Math.max(0.05, Math.min(0.6, Number(patch[key]) || 0.18));
    if (key === 'shadow') patch[key] = patch[key] ? 1 : 0;
    if (key === 'ai_enabled') patch[key] = patch[key] ? 1 : 0;
    if (key === 'ai_prompt') patch[key] = String(patch[key] || '').trim().slice(0, 2000);
    fields.push(`${key}=?`);
    values.push(patch[key]);
  }
  if (!fields.length) return current;
  fields.push('version=version+1', 'updated_at=?');
  values.push(now(), siteId);
  run(`UPDATE image_recipes SET ${fields.join(', ')} WHERE site_id=?`, values);
  return get('SELECT * FROM image_recipes WHERE site_id=?', [siteId]);
}

function listRecipes() {
  return all(`SELECT r.*, s.name AS site_name, s.domain AS site_domain
              FROM image_recipes r JOIN sites s ON s.id=r.site_id ORDER BY s.name`);
}

function parseBox(value) {
  if (!value) return null;
  try {
    const obj = typeof value === 'string' ? JSON.parse(value) : value;
    if (obj && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite(Number(obj[k])))) return obj;
  } catch {}
  return null;
}

function sceneOverlay(scene, w, h, opacity) {
  const op = Math.max(0.05, Math.min(0.6, Number(opacity) || 0.18));
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  let body = '';
  const strong = Math.min(0.72, op * 2.1);
  if (scene === 'grid' || scene === 'blueprint') {
    const step = scene === 'blueprint' ? 36 : 48;
    const stroke = scene === 'blueprint' ? '#2563eb' : '#475569';
    let lines = '';
    for (let x = step; x < w; x += step) lines += `<line x1="${x}" y1="0" x2="${x}" y2="${h}"/>`;
    for (let y = step; y < h; y += step) lines += `<line x1="0" y1="${y}" x2="${w}" y2="${y}"/>`;
    body = `<g stroke="${stroke}" stroke-width="2" opacity="${strong}">${lines}</g>`;
    if (scene === 'blueprint') {
      const band = Math.max(12, Math.round(w * 0.06));
      body += `<rect x="0" y="0" width="${band}" height="${h}" fill="${stroke}" opacity="${strong * 0.7}"/>` +
        `<rect x="0" y="0" width="${w}" height="${band}" fill="${stroke}" opacity="${strong * 0.55}"/>` +
        `<g stroke="${stroke}" stroke-width="3" opacity="${strong}">` +
        `<line x1="${Math.round(w / 2)}" y1="0" x2="${Math.round(w / 2)}" y2="${h}"/>` +
        `<line x1="0" y1="${Math.round(h / 2)}" x2="${w}" y2="${Math.round(h / 2)}"/></g>`;
    } else {
      const c = Math.round(Math.min(w, h) * 0.12);
      body += `<g fill="${stroke}" opacity="${strong * 0.75}">` +
        `<rect x="0" y="0" width="${c}" height="${c}"/>` +
        `<rect x="${w - c}" y="${h - c}" width="${c}" height="${c}"/></g>` +
        `<rect x="0" y="${Math.round(h * 0.9)}" width="${w}" height="${Math.round(h * 0.1)}" fill="${stroke}" opacity="${strong * 0.45}"/>`;
    }
  } else if (scene === 'workshop') {
    const horizon = Math.round(h * 0.62);
    body = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#64748b" stop-opacity="0"/><stop offset="1" stop-color="#1e293b" stop-opacity="${strong}"/></linearGradient></defs>` +
      `<rect x="0" y="${horizon}" width="${w}" height="${h - horizon}" fill="url(#g)"/>` +
      `<polygon points="0,${h} ${Math.round(w / 2)},${horizon} ${w},${h}" fill="#334155" opacity="${strong * 0.45}"/>` +
      `<g stroke="#0f172a" stroke-width="2" opacity="${strong}"><line x1="0" y1="${horizon}" x2="${w}" y2="${horizon}"/>` +
      `<line x1="${Math.round(w / 2)}" y1="${horizon}" x2="0" y2="${h}"/>` +
      `<line x1="${Math.round(w / 2)}" y1="${horizon}" x2="${w}" y2="${h}"/></g>`;
  } else if (scene === 'warehouse') {
    const row = Math.round(h * 0.3);
    body = `<defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#334155" stop-opacity="${strong}"/><stop offset="1" stop-color="#94a3b8" stop-opacity="0"/></linearGradient></defs>` +
      `<rect x="0" y="0" width="${w}" height="${row}" fill="url(#w)"/>` +
      `<g stroke="#475569" stroke-width="3" opacity="${strong}"><line x1="0" y1="${row}" x2="${w}" y2="${row}"/>` +
      `<line x1="0" y1="${Math.round(row * 0.55)}" x2="${w}" y2="${Math.round(row * 0.55)}"/>` +
      `<line x1="${Math.round(w / 3)}" y1="0" x2="${Math.round(w / 3)}" y2="${row}"/>` +
      `<line x1="${Math.round(2 * w / 3)}" y1="0" x2="${Math.round(2 * w / 3)}" y2="${row}"/></g>` +
      `<rect x="0" y="${Math.round(h * 0.78)}" width="${w}" height="${h - Math.round(h * 0.78)}" fill="#334155" opacity="${strong * 0.55}"/>`;
  } else if (scene === 'surface') {
    body = `<defs><linearGradient id="d" x1="0" y1="0" x2="1" y2="1">` +
      `<stop offset="0" stop-color="#ffffff" stop-opacity="0.1"/><stop offset="1" stop-color="#0f172a" stop-opacity="${strong}"/></linearGradient>` +
      `<pattern id="s" width="26" height="26" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">` +
      `<line x1="0" y1="0" x2="0" y2="26" stroke="#64748b" stroke-width="2" opacity="${op}"/></pattern></defs>` +
      `<rect width="${w}" height="${h}" fill="url(#d)"/><rect width="${w}" height="${h}" fill="url(#s)"/>`;
  } else {
    return null;
  }
  return Buffer.from(head + body + '</svg>');
}

function shadowOverlay(w, h) {
  const cx = Math.round(w / 2);
  const cy = Math.round(h * 0.82);
  const rx = Math.round(w * 0.27);
  const ry = Math.max(8, Math.round(h * 0.035));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><filter id="b"><feGaussianBlur stdDeviation="${Math.max(4, Math.round(h * 0.014))}"/></filter></defs>` +
    `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="#0f172a" opacity="0.20" filter="url(#b)"/></svg>`);
}

async function renderVariant(sourceBuffer, recipe) {
  const [rw, rh] = ratioToDims(recipe.ratio);
  const baseW = Math.max(240, Math.min(1600, Number(recipe.max_width) || 800));
  const baseH = Math.max(180, Math.round(baseW * rh / rw));
  let zoom = Math.max(0.6, Math.min(1.4, Number(recipe.zoom) || 1));
  let ox = Math.max(-0.4, Math.min(0.4, Number(recipe.offset_x) || 0));
  let oy = Math.max(-0.4, Math.min(0.4, Number(recipe.offset_y) || 0));
  const bg = /^#[0-9a-f]{3,8}$/i.test(String(recipe.bg || '')) ? recipe.bg : '#ffffff';
  const webpOpts = { quality: Number(recipe.quality) || 78, effort: 4 };
  const angle = Math.max(-3, Math.min(3, Number(recipe.angle_deg) || 0));

  // 镜头构图：改变焦距与取景位置，区别于单纯换底色
  switch (recipe.camera) {
    case 'closeup': zoom *= 1.32; break;
    case 'wide': zoom *= 0.78; break;
    case 'offset_left': ox -= 0.26; break;
    case 'offset_right': ox += 0.26; break;
    case 'low': oy += 0.24; break;
    case 'high': oy -= 0.24; break;
    default: break;
  }
  zoom = Math.max(0.6, Math.min(1.4, zoom));
  ox = Math.max(-0.4, Math.min(0.4, ox));
  oy = Math.max(-0.4, Math.min(0.4, oy));

  let pipe = sharp(sourceBuffer, { failOn: 'error' }).rotate().toColorspace('srgb');
  if (recipe.tone === 'cool') pipe = pipe.modulate({ saturation: 0.96, brightness: 1.01 });
  else if (recipe.tone === 'warm') pipe = pipe.modulate({ saturation: 1.03, brightness: 1.01 });

  let canvas;
  if (recipe.fit === 'cover') {
    const zw = Math.round(baseW * zoom);
    const zh = Math.round(baseH * zoom);
    const scaled = await pipe.resize(zw, zh, { fit: 'cover', position: 'centre' }).toBuffer();
    const roomX = Math.max(0, zw - baseW);
    const roomY = Math.max(0, zh - baseH);
    const left = Math.max(0, Math.min(roomX, Math.round(roomX / 2 + ox * roomX)));
    const top = Math.max(0, Math.min(roomY, Math.round(roomY / 2 + oy * roomY)));
    canvas = sharp(scaled).extract({ left, top, width: baseW, height: baseH });
  } else {
    const innerW = Math.round(baseW * zoom);
    const innerH = Math.round(baseH * zoom);
    let fitted = await pipe.resize(innerW, innerH, {
      fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }
    }).png().toBuffer();
    if (angle) {
      fitted = await sharp(fitted).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .resize(innerW, innerH, { fit: 'cover', position: 'centre' }).png().toBuffer();
    }
    let subjectPng;
    if (zoom >= 1) {
      const roomX = Math.max(0, innerW - baseW);
      const roomY = Math.max(0, innerH - baseH);
      const left = Math.max(0, Math.min(roomX, Math.round(roomX / 2 + ox * innerW)));
      const top = Math.max(0, Math.min(roomY, Math.round(roomY / 2 + oy * innerH)));
      subjectPng = await sharp(fitted).extract({ left, top, width: baseW, height: baseH }).png().toBuffer();
    } else {
      const info = await sharp(fitted).metadata();
      const roomX = Math.max(0, baseW - info.width);
      const roomY = Math.max(0, baseH - info.height);
      const left = Math.max(0, Math.min(roomX, Math.round(roomX / 2 + ox * baseW)));
      const top = Math.max(0, Math.min(roomY, Math.round(roomY / 2 + oy * baseH)));
      subjectPng = await sharp({ create: { width: baseW, height: baseH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: fitted, left, top }]).png().toBuffer();
    }
    const layers = [];
    const scene = sceneOverlay(recipe.scene, baseW, baseH, recipe.overlay_opacity);
    if (scene) layers.push({ input: scene });
    if (Number(recipe.shadow)) layers.push({ input: shadowOverlay(baseW, baseH) });
    layers.push({ input: subjectPng });
    canvas = sharp({ create: { width: baseW, height: baseH, channels: 4, background: bg } }).composite(layers);
  }

  const box = parseBox(recipe.watermark_box_json);
  if (box) {
    const patch = await sharp({
      create: { width: Math.round(box.width), height: Math.round(box.height), channels: 4, background: bg }
    }).png().toBuffer();
    const before = await canvas.png().toBuffer();
    canvas = sharp(before).composite([{
      input: patch,
      left: Math.max(0, Math.round(box.left)),
      top: Math.max(0, Math.round(box.top))
    }]);
  }
  const out = await canvas.webp(webpOpts).toBuffer();
  return { buffer: out, width: baseW, height: baseH, bytes: out.length };
}

async function perceptualHash(buffer) {
  const { data } = await sharp(buffer).resize(32, 32, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const bits = [];
  for (let by = 0; by < 8; by++) {
    for (let bx = 0; bx < 8; bx++) {
      let sum = 0;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) sum += data[(by * 4 + y) * 32 + (bx * 4 + x)];
      }
      bits.push(sum / 16);
    }
  }
  const avg = bits.reduce((a, b) => a + b, 0) / bits.length;
  const hex = bits.map((v) => (v > avg ? '1' : '0')).join('');
  return BigInt('0b' + hex).toString(16).padStart(16, '0');
}

function hammingDistance(a, b) {
  let x = BigInt('0x' + (a || '0')) ^ BigInt('0x' + (b || '0'));
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

async function downloadSource(url, opts = {}) {
  const key = sha(url);
  const ext = (url.split('?')[0].match(/\.(jpe?g|png|webp|gif|avif|svg)$/i) || ['.img'])[0].toLowerCase();
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cacheFile = path.join(CACHE_DIR, key + ext);
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; B2BClusterBot/1.0)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_SOURCE_BYTES) throw new Error('原图超过 8MB 上限');
    fs.writeFileSync(cacheFile, buf);
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function buildImagePrompt(recipe, product) {
  const base = String(recipe.ai_prompt || '').trim()
    || 'Remove any logo, watermark or brand text; keep the exact product shape, proportions and surface finish unchanged; render a clean professional B2B product photograph.';
  const scene = `${recipe.scene || 'studio'} background, ${recipe.camera || 'center'} camera framing`;
  return `${base} Scene: ${scene}. Product: ${product.title || product.sku || ''}. Do not add text, logos or watermarks.`;
}

async function generateForProduct(product, siteId, opts = {}) {
  const recipe = ensureRecipe(siteId);
  if (!recipe.enabled) return [];
  const rawUrls = product.image_urls ?? product.image_urls_json;
  const urls = (Array.isArray(rawUrls) ? rawUrls : parseJson(rawUrls, []) || []).slice(0, opts.maxImages ?? 2);
  const outDir = path.join(VARIANT_DIR, safeSlug(siteId));
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = now();
  const results = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    try {
      const source = await downloadSource(url, opts);
      let input = source;
      let engine = 'sharp';
      let aiError = '';
      if (recipe.ai_enabled) {
        try {
          const generated = await ai.generateImage({ prompt: buildImagePrompt(recipe, product), sourceBuffer: source });
          input = generated;
          engine = 'ai+sharp';
        } catch (e) {
          aiError = String(e.message).slice(0, 240);
          log({ level: 'warn', scope: 'image', targetId: siteId, action: 'image.ai.fallback', message: `图片模型调用失败，回退确定性 sharp：${aiError}` });
        }
      }
      const rendered = await renderVariant(input, recipe);
      const phash = await perceptualHash(rendered.buffer);
      const relPath = `assets/products/${safeSlug(product.sku)}-${i + 1}.webp`;
      fs.writeFileSync(path.join(outDir, `${safeSlug(product.sku)}-${i + 1}.webp`), rendered.buffer);
      const alt = `${product.title}${product.category ? ' - ' + product.category : ''}`.slice(0, 140);
      run(`INSERT INTO product_images
             (id, product_id, site_id, recipe_id, source_url, rel_path, width, height, bytes, phash, alt, engine, status, error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', '', ?, ?)
           ON CONFLICT(product_id, site_id, source_url) DO UPDATE SET
             recipe_id=excluded.recipe_id, rel_path=excluded.rel_path, width=excluded.width, height=excluded.height,
             bytes=excluded.bytes, phash=excluded.phash, alt=excluded.alt, engine=excluded.engine, status='ready', error='', updated_at=excluded.updated_at`,
        ['pimg_' + crypto.randomBytes(6).toString('hex'), product.id, siteId, recipe.id, url, relPath,
          rendered.width, rendered.height, rendered.bytes, phash, alt, engine, stamp, stamp]);
      if (aiError) run('UPDATE product_images SET error=? WHERE product_id=? AND site_id=? AND source_url=?', [aiError, product.id, siteId, url]);
      results.push(get('SELECT * FROM product_images WHERE product_id=? AND site_id=? AND source_url=?', [product.id, siteId, url]));
    } catch (e) {
      run(`INSERT INTO product_images
             (id, product_id, site_id, recipe_id, source_url, rel_path, width, height, bytes, phash, alt, engine, status, error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, '', 0, 0, 0, '', '', 'sharp', 'failed', ?, ?, ?)
           ON CONFLICT(product_id, site_id, source_url) DO UPDATE SET
             status='failed', error=excluded.error, updated_at=excluded.updated_at`,
        ['pimg_' + crypto.randomBytes(6).toString('hex'), product.id, siteId, recipe.id, url, String(e.message).slice(0, 240), stamp, stamp]);
    }
  }
  return results;
}

async function generateForSite(siteId, opts = {}) {
  const rows = all(`SELECT p.* FROM product_site_map m JOIN products p ON p.id=m.product_id
                    WHERE m.site_id=? AND m.status IN ('approved','published') AND p.status='approved'`, [siteId]);
  const results = [];
  for (const p of rows.slice(0, opts.limit ?? 200)) {
    results.push(...await generateForProduct(p, siteId, opts));
  }
  return { recipe: ensureRecipe(siteId), processed: rows.length, results };
}

function siteImageAssets(siteId) {
  const dir = path.join(VARIANT_DIR, safeSlug(siteId));
  const rows = all(`SELECT i.* FROM product_images i JOIN product_site_map m
                    ON m.product_id=i.product_id AND m.site_id=i.site_id
                    WHERE i.site_id=? AND i.status='ready' AND m.status IN ('approved','published')`, [siteId]);
  const assets = [];
  for (const row of rows) {
    const file = path.join(dir, path.basename(row.rel_path));
    if (fs.existsSync(file)) assets.push({ path: row.rel_path, content: fs.readFileSync(file), contentType: 'image/webp' });
  }
  return assets;
}

function siteImageMap(siteId) {
  const rows = all(`SELECT i.* FROM product_images i JOIN product_site_map m
                    ON m.product_id=i.product_id AND m.site_id=i.site_id
                    WHERE i.site_id=? AND i.status='ready' AND m.status IN ('approved','published')`, [siteId]);
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.product_id)) map.set(row.product_id, []);
    map.get(row.product_id).push(row);
  }
  return map;
}

function variantReport() {
  const recipes = listRecipes();
  const images = all(`SELECT site_id, product_id, phash, bytes FROM product_images WHERE status='ready'`);
  const bySite = {};
  for (const r of recipes) {
    const own = images.filter((i) => i.site_id === r.site_id);
    bySite[r.site_id] = { site_name: r.site_name, recipe: r.name, bg: r.bg, ratio: r.ratio, zoom: r.zoom, tone: r.tone, scene: r.scene, camera: r.camera, angle_deg: r.angle_deg, count: own.length, avgBytes: own.length ? Math.round(own.reduce((a, b) => a + b.bytes, 0) / own.length) : 0 };
  }
  const byProduct = new Map();
  for (const img of images) {
    if (!byProduct.has(img.product_id)) byProduct.set(img.product_id, []);
    byProduct.get(img.product_id).push(img);
  }
  let collisions = 0;
  for (const list of byProduct.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].site_id !== list[j].site_id && hammingDistance(list[i].phash, list[j].phash) <= 3) collisions++;
      }
    }
  }
  return { recipes, bySite, crossSiteSimilarPairs: collisions };
}

function parseJson(v, fallback) {
  if (!v) return fallback;
  try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return fallback; }
}

module.exports = {
  RECIPE_POOL, SCENES, CAMERAS, ensureRecipe, updateRecipe, listRecipes, renderVariant, perceptualHash,
  hammingDistance, downloadSource, generateForProduct, generateForSite,
  siteImageAssets, siteImageMap, variantReport, safeSlug
};
