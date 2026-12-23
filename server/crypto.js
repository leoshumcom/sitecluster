'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { DATA_DIR } = require('./paths');
const KEY_FILE = path.join(DATA_DIR, '.master.key');

function getMasterKey() {
  if (process.env.CLUSTER_MASTER_KEY) {
    const key = Buffer.from(process.env.CLUSTER_MASTER_KEY, 'hex');
    if (key.length !== 32) throw new Error('CLUSTER_MASTER_KEY 必须是 64 位十六进制字符串（32 字节）');
    return key;
  }
  if (!fs.existsSync(KEY_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const key = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
    return key;
  }
  const key = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error('本地主密钥文件损坏，请重新生成或设置 CLUSTER_MASTER_KEY');
  return key;
}

function encrypt(plain) {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join('.');
}

function decrypt(payload) {
  if (!payload) return '';
  const parts = String(payload).split('.');
  if (parts.length !== 3) throw new Error('加密数据格式非法');
  const [iv, tag, data] = parts.map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', getMasterKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function maskToken(token) {
  if (!token) return '';
  const t = String(token);
  if (t.length <= 10) return '*'.repeat(t.length);
  return `${t.slice(0, 4)}${'*'.repeat(Math.min(16, t.length - 8))}${t.slice(-4)}`;
}

module.exports = { encrypt, decrypt, maskToken, getMasterKey };
