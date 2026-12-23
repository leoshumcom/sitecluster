'use strict';

const { all, get, run, now } = require('./db');

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function fnv1a64(str) {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h;
}

function cleanText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z0-9#]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const words = s.match(/[a-z0-9]{2,}/g) || [];
  const cjk = s.match(/[\u4e00-\u9fff]/g) || [];
  const bigrams = [];
  for (let i = 0; i < cjk.length - 1; i++) bigrams.push(cjk[i] + cjk[i + 1]);
  return [...words, ...bigrams];
}

function shingles(text, n = 5, cap = 800) {
  const tokens = tokenize(cleanText(text));
  const out = new Set();
  for (let i = 0; i <= tokens.length - n; i++) {
    out.add(fnv1a(tokens.slice(i, i + n).join('\x1f')));
    if (out.size >= cap) break;
  }
  return [...out];
}

function simHash(text) {
  const tokens = tokenize(cleanText(text));
  if (!tokens.length) return '0'.repeat(16);
  const freq = new Map();
  for (const t of tokens) freq.set(t, (freq.get(t) || 0) + 1);
  const bits = new Array(64).fill(0);
  for (const [token, weight] of freq.entries()) {
    const h = fnv1a64(token);
    for (let i = 0; i < 64; i++) {
      bits[i] += ((h >> BigInt(i)) & 1n) ? weight : -weight;
    }
  }
  let out = 0n;
  for (let i = 0; i < 64; i++) if (bits[i] > 0) out |= (1n << BigInt(i));
  return out.toString(16).padStart(16, '0');
}

function hamming(hexA, hexB) {
  let x = BigInt('0x' + hexA) ^ BigInt('0x' + hexB);
  let d = 0;
  while (x) { d += Number(x & 1n); x >>= 1n; }
  return d;
}

// 去属性、去文本，仅保留标签序列，用来识别「换皮不换骨架」
function structureHash(html, includeClassPrefix = false) {
  const tags = String(html || '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .match(/<\/?[a-zA-Z][a-zA-Z0-9-]*[^>]*>/g) || [];
  const seq = tags.map((tag) => {
    const name = (tag.match(/^<\/?([a-zA-Z][a-zA-Z0-9-]*)/) || [])[1]?.toLowerCase();
    const cls = includeClassPrefix ? ((tag.match(/class="([^"]+)"/) || [])[1] || '').split(/\s+/)[0] : '';
    return tag.startsWith('</') ? `/${name}` : `${name}${cls ? ':' + cls : ''}`;
  }).join('|');
  return fnv1a(seq).toString(16).padStart(8, '0');
}

function jaccard(a = [], b = []) {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const x of a) if (setB.has(x)) inter++;
  return inter / (new Set([...a, ...b]).size || 1);
}

function compareHtml(htmlA, htmlB) {
  const shA = simHash(htmlA);
  const shB = simHash(htmlB);
  const dist = hamming(shA, shB);
  const structSame = structureHash(htmlA) === structureHash(htmlB);
  const textJaccard = jaccard(shingles(htmlA), shingles(htmlB));
  const score = Math.min(1, 0.45 * (1 - dist / 64) + 0.25 * (structSame ? 1 : 0) + 0.30 * textJaccard);
  return {
    score: Number(score.toFixed(3)),
    simhashDistance: dist,
    structureSame: structSame,
    textJaccard: Number(textJaccard.toFixed(3))
  };
}

// 提取正文区：站内重复检测只针对正文，避免共享导航/页脚造成误判
function contentArea(html) {
  const s = String(html || '');
  const a = s.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  if (a) return a[1];
  const m = s.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return m ? m[1] : s;
}

function storeFingerprint({ siteId, pageId = null, scope = 'page', html }) {
  const body = contentArea(html);
  const sh = simHash(html);
  const st = structureHash(html);
  const stCls = structureHash(html, true);
  const cSh = simHash(body);
  const cSt = structureHash(body);
  const shg = shingles(body);
  const stamp = now();
  const id = uid('fp');
  run(`INSERT INTO fingerprints (id, site_id, page_id, scope, simhash, structure_hash, shingles_json, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    [id, siteId, pageId, scope, [sh, st, stCls, cSh, cSt].join(':'), st, JSON.stringify(shg), stamp]);
  return { id, simhash: sh, structureHash: st, structureWithClass: stCls, shingles: shg };
}

function parseFp(row) {
  let sh = '', stCls = '', cSh = '', cSt = '', shg = [];
  try {
    const [a, , c, d, e] = String(row.simhash || '').split(':');
    sh = a || ''; stCls = c || ''; cSh = d || ''; cSt = e || '';
    shg = JSON.parse(row.shingles_json || '[]');
  } catch {}
  return { row, sh, stCls, cSh, cSt, shg };
}

function compareFingerprint(fp, html, mode = 'cross') {
  const body = contentArea(html);
  const shg = shingles(body);
  const tj = jaccard(shg, fp.shg);
  if (mode === 'intra') {
    const cSh = simHash(body);
    const cSt = structureHash(body);
    const dist = fp.cSh ? hamming(cSh, fp.cSh) : 64;
    const bodyStructSame = cSt === fp.cSt;
    const score = Math.min(1, 0.55 * (1 - dist / 64) + 0.10 * (bodyStructSame ? 1 : 0) + 0.35 * tj);
    return {
      score: Number(score.toFixed(3)),
      simhashDistance: dist,
      structureSame: bodyStructSame,
      textJaccard: Number(tj.toFixed(3)),
      siteId: fp.row.site_id,
      pageId: fp.row.page_id,
      scope: fp.row.scope
    };
  }
  const sh = simHash(html);
  const st = structureHash(html);
  const stCls = structureHash(html, true);
  const dist = fp.sh ? hamming(sh, fp.sh) : 64;
  const structSame = st === fp.row.structure_hash;
  const classStructSame = stCls === fp.stCls;
  const score = Math.min(1, 0.40 * (1 - dist / 64) + 0.15 * (structSame ? 1 : 0) + 0.15 * (classStructSame ? 1 : 0) + 0.30 * tj);
  return {
    score: Number(score.toFixed(3)),
    simhashDistance: dist,
    structureSame: structSame,
    classStructureSame: classStructSame,
    textJaccard: Number(tj.toFixed(3)),
    siteId: fp.row.site_id,
    pageId: fp.row.page_id,
    scope: fp.row.scope
  };
}

/**
 * 双层相似度检测：
 * - crossSite：与其他站点的站点级/页面级指纹对比（防批量站群指纹）
 * - intraSite：与本站点其他页面的正文指纹对比（防站内 1000 页 boilerplate 重复）
 */
function checkPage({ siteId, pageId = null, html, crossThreshold = 0.72, intraThreshold = 0.80 }) {
  const allFps = all('SELECT * FROM fingerprints').map(parseFp);
  let crossSite = null;
  let intraSite = null;
  for (const fp of allFps) {
    const isIntra = fp.row.site_id === siteId;
    const r = compareFingerprint(fp, html, isIntra ? 'intra' : 'cross');
    if (!isIntra) {
      if (!crossSite || r.score > crossSite.score) crossSite = r;
    } else if (fp.row.page_id !== pageId && fp.row.scope === 'page') {
      if (!intraSite || r.score > intraSite.score) intraSite = r;
    }
  }
  const crossScore = crossSite?.score || 0;
  const intraScore = intraSite?.score || 0;
  return {
    score: Number(Math.max(crossScore, intraScore).toFixed(3)),
    crossSite,
    intraSite,
    crossPass: crossScore < crossThreshold,
    intraPass: intraScore < intraThreshold,
    pass: crossScore < crossThreshold && intraScore < intraThreshold
  };
}

function pruneFingerprints(siteId, pageId = null) {
  if (pageId) run('DELETE FROM fingerprints WHERE site_id=? AND page_id=?', [siteId, pageId]);
  else run('DELETE FROM fingerprints WHERE site_id=?', [siteId]);
}

module.exports = {
  cleanText, tokenize, shingles, simHash, hamming, structureHash, jaccard,
  compareHtml, storeFingerprint, checkPage, pruneFingerprints
};
