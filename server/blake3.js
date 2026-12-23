'use strict';

// Minimal BLAKE3 (32-byte digest) implementation, no external dependencies.
// Used to compute Cloudflare Pages asset keys: BLAKE3(base64(bytes) + ext).slice(0, 32).

const IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);
const PERMUTATION = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1;
const CHUNK_END = 2;
const PARENT = 4;
const ROOT = 8;
const CHUNK_SIZE = 1024;
const BLOCK_SIZE = 64;

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function g(state, a, b, c, d, mx, my) {
  state[a] = (state[a] + state[b] + mx) >>> 0;
  state[d] = rotr(state[d] ^ state[a], 16) >>> 0;
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr(state[b] ^ state[c], 12) >>> 0;
  state[a] = (state[a] + state[b] + my) >>> 0;
  state[d] = rotr(state[d] ^ state[a], 8) >>> 0;
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotr(state[b] ^ state[c], 7) >>> 0;
}

function compress(cv, m, counter, blockLen, flags) {
  const state = new Uint32Array([
    cv[0], cv[1], cv[2], cv[3], cv[4], cv[5], cv[6], cv[7],
    IV[0], IV[1], IV[2], IV[3],
    counter >>> 0, Math.floor(counter / 0x100000000) >>> 0,
    blockLen, flags
  ]);
  let words = m;
  for (let round = 0; round < 7; round++) {
    g(state, 0, 4, 8, 12, words[0], words[1]);
    g(state, 1, 5, 9, 13, words[2], words[3]);
    g(state, 2, 6, 10, 14, words[4], words[5]);
    g(state, 3, 7, 11, 15, words[6], words[7]);
    g(state, 0, 5, 10, 15, words[8], words[9]);
    g(state, 1, 6, 11, 12, words[10], words[11]);
    g(state, 2, 7, 8, 13, words[12], words[13]);
    g(state, 3, 4, 9, 14, words[14], words[15]);
    if (round < 6) {
      const next = new Uint32Array(16);
      for (let i = 0; i < 16; i++) next[i] = words[PERMUTATION[i]];
      words = next;
    }
  }
  const out = new Uint32Array(8);
  const nextCv = new Uint32Array(8);
  for (let i = 0; i < 8; i++) {
    out[i] = (state[i] ^ state[i + 8]) >>> 0;
    nextCv[i] = (state[i + 8] ^ cv[i]) >>> 0;
  }
  return { out, cv: nextCv };
}

function wordsFromBytes(bytes, offset, len) {
  const words = new Uint32Array(16);
  for (let i = 0; i < len; i++) {
    words[i >> 2] |= bytes[offset + i] << ((i & 3) * 8);
  }
  return words;
}

function chunkOutput(bytes, offset, chunkCounter, isRoot) {
  const available = Math.min(CHUNK_SIZE, bytes.length - offset);
  let cv = IV;
  let out = null;
  let blockIndex = 0;
  // Always run at least one block so empty input hashes correctly.
  for (let pos = offset; pos <= offset + available; pos += BLOCK_SIZE, blockIndex++) {
    const len = Math.min(BLOCK_SIZE, offset + available - pos);
    const endOfChunk = pos + len === offset + available;
    let flags = 0;
    if (blockIndex === 0) flags |= CHUNK_START;
    if (endOfChunk) flags |= CHUNK_END;
    if (isRoot && endOfChunk) flags |= ROOT;
    const result = compress(cv, wordsFromBytes(bytes, pos, len), chunkCounter, len, flags);
    out = result.out;
    cv = result.cv;
    if (endOfChunk) break;
  }
  return out;
}

function parentOutput(left, right, isRoot) {
  const words = new Uint32Array(16);
  words.set(left, 0);
  words.set(right, 8);
  return compress(IV, words, 0, BLOCK_SIZE, PARENT | (isRoot ? ROOT : 0)).out;
}

function subtreeHash(bytes, offset, chunkStart, chunkCount, isRoot) {
  if (chunkCount === 1) return chunkOutput(bytes, offset, chunkStart, isRoot);
  const leftCount = 1 << (31 - Math.clz32(chunkCount - 1));
  const left = subtreeHash(bytes, offset, chunkStart, leftCount, false);
  const right = subtreeHash(bytes, offset + leftCount * CHUNK_SIZE, chunkStart + leftCount, chunkCount - leftCount, isRoot);
  return parentOutput(left, right, isRoot);
}

function blake3(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_SIZE));
  const out = subtreeHash(bytes, 0, 0, totalChunks, true);
  const digest = Buffer.allocUnsafe(32);
  for (let i = 0; i < 8; i++) digest.writeUInt32LE(out[i], i * 4);
  return digest.toString('hex');
}

function assetKey(bytes, extension = '') {
  const b64 = Buffer.isBuffer(bytes) ? bytes.toString('base64') : Buffer.from(bytes).toString('base64');
  return blake3(Buffer.from(b64 + extension, 'utf8')).slice(0, 32);
}

module.exports = { blake3, assetKey };
