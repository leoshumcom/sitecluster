'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getSetting, setSetting, log } = require('./db');

const { DATA_DIR } = require('./paths');
const DB_NAME = path.basename(process.env.CLUSTER_DB_PATH || 'cluster.db', '.db');
const KEY_FILE = path.join(DATA_DIR, '.session.key');
const PASSWORD_FILE = path.join(DATA_DIR, DB_NAME === 'cluster' ? '.admin_password' : `.admin_password-${DB_NAME}`);
const COOKIE_NAME = 'sc_session';
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const loginAttempts = new Map();

function getSessionSecret() {
  if (process.env.CLUSTER_SESSION_SECRET) return Buffer.from(process.env.CLUSTER_SESSION_SECRET, 'utf8');
  if (!fs.existsSync(KEY_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  }
  return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const hash = crypto.scryptSync(password, parts[1], 64);
  const expected = Buffer.from(parts[2], 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}

function initAuth() {
  if (process.env.CLUSTER_ADMIN_PASSWORD) {
    setSetting('auth_password_hash', hashPassword(process.env.CLUSTER_ADMIN_PASSWORD));
    return { passwordSource: 'env' };
  }
  const existing = getSetting('auth_password_hash', '');
  if (existing) return { passwordSource: 'stored' };
  const generated = crypto.randomBytes(9).toString('base64url');
  setSetting('auth_password_hash', hashPassword(generated));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PASSWORD_FILE, generated + '\n', { mode: 0o600 });
  return { passwordSource: 'generated', password: generated };
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch { return null; }
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthenticated(req) {
  return Boolean(verifyToken(parseCookies(req)[COOKIE_NAME]));
}

function setSessionCookie(res, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https';
  const token = signToken({ u: 'admin', iat: Date.now(), exp: Date.now() + SESSION_TTL, nonce: crypto.randomBytes(8).toString('hex') });
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Set-Cookie': `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL / 1000)}${secure ? '; Secure' : ''}`
  });
  res.end(JSON.stringify({ ok: true, authenticated: true }));
}

function clearSessionCookie(res, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https';
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? '; Secure' : ''}`
  });
  res.end(JSON.stringify({ ok: true, authenticated: false }));
}

function checkLoginLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.until) {
    loginAttempts.set(ip, { count: 0, until: now + 15 * 60 * 1000 });
    return true;
  }
  return entry.count < 10;
}

function recordLoginFail(ip) {
  const entry = loginAttempts.get(ip) || { count: 0, until: Date.now() + 15 * 60 * 1000 };
  entry.count++;
  loginAttempts.set(ip, entry);
}

async function handleAuth(req, res, url, body) {
  const pathname = url.pathname;
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';

  if (pathname === '/api/auth/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ authenticated: isAuthenticated(req), singleUser: true }));
    return true;
  }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!checkLoginLimit(ip)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '登录尝试过于频繁，15 分钟后再试' }));
      return true;
    }
    const password = String(body.password || '');
    if (!verifyPassword(password, getSetting('auth_password_hash', ''))) {
      recordLoginFail(ip);
      log({ level: 'warn', scope: 'auth', action: 'login.fail', message: `登录失败 (${ip})` });
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '密码错误' }));
      return true;
    }
    loginAttempts.delete(ip);
    log({ level: 'success', scope: 'auth', action: 'login.ok', message: `管理员登录 (${ip})` });
    setSessionCookie(res, req);
    return true;
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    log({ level: 'info', scope: 'auth', action: 'logout', message: `管理员退出 (${ip})` });
    clearSessionCookie(res, req);
    return true;
  }
  if (pathname === '/api/auth/password' && req.method === 'POST') {
    if (!isAuthenticated(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '未登录' }));
      return true;
    }
    const oldPassword = String(body.oldPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 8) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '新密码至少 8 位' }));
      return true;
    }
    if (!verifyPassword(oldPassword, getSetting('auth_password_hash', ''))) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '当前密码不正确' }));
      return true;
    }
    setSetting('auth_password_hash', hashPassword(newPassword));
    log({ level: 'warn', scope: 'auth', action: 'password.change', message: '管理员密码已修改' });
    if (fs.existsSync(PASSWORD_FILE)) fs.writeFileSync(PASSWORD_FILE, newPassword + '\n', { mode: 0o600 });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  return false;
}

module.exports = { initAuth, isAuthenticated, handleAuth, hashPassword, verifyPassword, COOKIE_NAME };
