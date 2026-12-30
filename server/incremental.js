'use strict';

const crypto = require('node:crypto');
const { get, run, now } = require('./db');
const { assetKey } = require('./blake3');

function sha256(str) {
  return crypto.createHash('sha256').update(String(str || '')).digest('hex');
}

function fileBytes(f) {
  return Buffer.isBuffer(f.content) ? f.content : Buffer.from(String(f.content ?? ''));
}

function fileExt(path) {
  return path.includes('.') ? path.split('.').pop().toLowerCase() : '';
}

/**
 * 为每个生成文件计算 BLAKE3 内容寻址 key。
 * 返回 Map<route, { key, bytes, size, contentType }>
 */
function computeEntries(files = []) {
  const entries = new Map();
  for (const f of files) {
    const bytes = fileBytes(f);
    const key = assetKey(bytes, fileExt(f.path));
    const route = f.path.startsWith('/') ? f.path : `/${f.path}`;
    entries.set(route, { key, bytes, size: bytes.length, contentType: f.contentType || '' });
  }
  return entries;
}

function loadManifest(siteId) {
  const row = get('SELECT * FROM asset_manifests WHERE site_id=?', [siteId]);
  if (!row) return { manifest: {}, headersHash: '', redirectsHash: '', filesCount: 0, updatedAt: '' };
  try {
    return {
      manifest: JSON.parse(row.manifest_json || '{}'),
      headersHash: row.headers_hash || '',
      redirectsHash: row.redirects_hash || '',
      filesCount: row.files_count || 0,
      updatedAt: row.updated_at || ''
    };
  } catch {
    return { manifest: {}, headersHash: '', redirectsHash: '', filesCount: 0, updatedAt: '' };
  }
}

/**
 * 对比上次成功部署的 manifest，产出本次需要实际上传的资产 key 集合。
 * Cloudflare Pages 资产库按 BLAKE3 key 内容寻址，未变化的 key 可直接复用。
 */
function diffManifest(siteId, files = [], headers = '', { full = false, redirects = '' } = {}) {
  const entries = computeEntries(files);
  const previous = full ? { manifest: {}, headersHash: '', redirectsHash: '' } : loadManifest(siteId);
  const headersHash = sha256(headers);
  const redirectsHash = sha256(redirects);
  const manifest = {};
  const uploadByKey = new Map();
  let reused = 0;
  let changed = 0;
  let added = 0;

  for (const [route, entry] of entries) {
    manifest[route] = entry.key;
    if (!previous.manifest[route]) added++;
    else if (previous.manifest[route] !== entry.key) changed++;
    else reused++;

    const needsUpload = !previous.manifest[route] || previous.manifest[route] !== entry.key;
    if (needsUpload && !uploadByKey.has(entry.key)) {
      uploadByKey.set(entry.key, {
        key: entry.key,
        base64: true,
        metadata: { contentType: entry.contentType },
        value: entry.bytes.toString('base64')
      });
    }
  }

  const removed = Object.keys(previous.manifest).filter((route) => !entries.has(route)).length;
  const uploadBytes = [...uploadByKey.values()].reduce((a, x) => a + x.value.length * 0.75, 0);
  const totalBytes = [...entries.values()].reduce((a, x) => a + x.size, 0);
  const diff = {
    mode: (full || !Object.keys(previous.manifest).length) ? 'full' : 'incremental',
    total: entries.size,
    uploaded: uploadByKey.size,
    reused,
    added,
    changed,
    removed,
    headersChanged: previous.headersHash !== headersHash,
    redirectsChanged: previous.redirectsHash !== redirectsHash,
    uploadBytes: Math.round(uploadBytes),
    totalBytes,
    savedRatio: totalBytes ? Number(((1 - uploadBytes / totalBytes) * 100).toFixed(1)) : 0,
    previousDeployedAt: previous.updatedAt || null
  };
  return { ...diff, entries, manifest, uploads: [...uploadByKey.values()], headersHash, redirectsHash, diff };
}

function saveManifest(siteId, { manifest, headersHash, redirectsHash = '', filesCount }) {
  const stamp = now();
  run(`INSERT INTO asset_manifests (site_id, manifest_json, headers_hash, redirects_hash, files_count, updated_at)
       VALUES (?,?,?,?,?,?)
       ON CONFLICT(site_id) DO UPDATE SET
         manifest_json=excluded.manifest_json, headers_hash=excluded.headers_hash,
         redirects_hash=excluded.redirects_hash,
         files_count=excluded.files_count, updated_at=excluded.updated_at`,
    [siteId, JSON.stringify(manifest), headersHash, redirectsHash, filesCount, stamp]);
  return { savedAt: stamp, filesCount };
}

function clearManifest(siteId) {
  run('DELETE FROM asset_manifests WHERE site_id=?', [siteId]);
}

module.exports = { sha256, computeEntries, diffManifest, loadManifest, saveManifest, clearManifest };
