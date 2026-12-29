'use strict';

/**
 * Google Keyword Planner（Google Ads API）接入。
 * 凭据 AES-256-GCM 加密保存在 settings，仅按用户配置调用真实 API；
 * 获得的 avgMonthlySearches / competitionIndex 以 metrics_source='verified' 入库（真实实测词），
 * 不推算、不伪造任何搜索量。
 */

const { get, run, log, getSetting, setSetting } = require('./db');
const { encrypt, decrypt } = require('./crypto');

const CRED_KEY = 'gkp_oauth_enc';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_VERSION = 'v18';

const LANG_CONSTANTS = {
  en: 'languageConstants/1000',
  zh: 'languageConstants/1023',
  de: 'languageConstants/1001',
  fr: 'languageConstants/1002',
  es: 'languageConstants/1003',
  it: 'languageConstants/1004',
  ja: 'languageConstants/1005',
  nl: 'languageConstants/1011',
  ar: 'languageConstants/1019',
  sv: 'languageConstants/1017'
};

function loadCredentials() {
  const raw = getSetting(CRED_KEY, '');
  if (!raw) return null;
  try {
    const c = JSON.parse(decrypt(raw));
    return c && c.clientId && c.clientSecret && c.refreshToken && c.developerToken && c.customerId ? c : null;
  } catch { return null; }
}

function credentialsStatus() {
  const c = loadCredentials();
  return {
    configured: Boolean(c),
    clientId: c ? c.clientId.slice(0, 8) + '••••' : '',
    customerId: c?.customerId || '',
    loginCustomerId: c?.loginCustomerId || '',
    apiVersion: c?.apiVersion || DEFAULT_VERSION,
    lastSyncAt: getSetting('gkp_last_sync', '') || null
  };
}

function saveCredentials(payload = {}) {
  const prev = loadCredentials() || {};
  const clientId = String(payload.clientId || prev.clientId || '').trim();
  const clientSecret = String(payload.clientSecret || prev.clientSecret || '').trim();
  const refreshToken = String(payload.refreshToken || prev.refreshToken || '').trim();
  const developerToken = String(payload.developerToken || prev.developerToken || '').trim();
  const customerId = String(payload.customerId || prev.customerId || '').replace(/[^0-9]/g, '');
  const loginCustomerId = String(payload.loginCustomerId ?? prev.loginCustomerId ?? '').replace(/[^0-9]/g, '');
  if (!clientId || !clientSecret || !refreshToken || !developerToken || customerId.length !== 10) {
    throw new Error('Client ID、Client Secret、Refresh Token、Developer Token 与 10 位 Customer ID 均为必填');
  }
  const cred = {
    clientId, clientSecret, refreshToken, developerToken, customerId,
    loginCustomerId, apiVersion: String(payload.apiVersion || DEFAULT_VERSION).replace(/[^a-zA-Z0-9]/g, '') || DEFAULT_VERSION
  };
  setSetting(CRED_KEY, encrypt(JSON.stringify(cred)));
  log({ level: 'success', scope: 'keywords', action: 'gkp.credentials', message: '已保存 Google Keyword Planner API 凭据（加密存储）' });
  return credentialsStatus();
}

function clearCredentials() {
  run('DELETE FROM settings WHERE key=?', [CRED_KEY]);
  log({ level: 'warn', scope: 'keywords', action: 'gkp.credentials.clear', message: '已清除 Google Keyword Planner API 凭据' });
  return credentialsStatus();
}

async function getAccessToken(cred) {
  const body = new URLSearchParams({
    client_id: cred.clientId,
    client_secret: cred.clientSecret,
    refresh_token: cred.refreshToken,
    grant_type: 'refresh_token'
  });
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth 换取令牌失败: ${data.error_description || data.error || `HTTP ${res.status}`}`);
  }
  return data.access_token;
}

/**
 * 调用 GenerateKeywordIdeas 拉取真实关键词构想。
 * @param {object} opts
 * @param {string[]} opts.seeds 种子词（1-20 个）
 * @param {string} opts.language 语言代码，如 en / de / zh
 * @param {string[]} opts.geoTargetIds GeoTargetConstant 数字 ID，如 ['2276']（德国）
 * @param {number} opts.limit 最大返回条数（默认 100，上限 1000）
 * @param {string} opts.pageToken 分页令牌
 */
async function generateKeywordIdeas(opts = {}) {
  const cred = loadCredentials();
  if (!cred) throw new Error('尚未配置 Google Keyword Planner API 凭据');
  const seeds = (Array.isArray(opts.seeds) ? opts.seeds : [opts.seed])
    .map((s) => String(s || '').trim()).filter(Boolean).slice(0, 20);
  if (!seeds.length) throw new Error('请提供 1–20 个种子关键词');
  const token = await getAccessToken(cred);
  const version = cred.apiVersion || DEFAULT_VERSION;
  const url = `https://googleads.googleapis.com/${version}/customers/${cred.customerId}:generateKeywordIdeas`;
  const headers = {
    Authorization: `Bearer ${token}`,
    'developer-token': cred.developerToken,
    'Content-Type': 'application/json'
  };
  if (cred.loginCustomerId) headers['login-customer-id'] = cred.loginCustomerId;

  const language = LANG_CONSTANTS[String(opts.language || 'en').slice(0, 2).toLowerCase()] || LANG_CONSTANTS.en;
  const geoIds = (Array.isArray(opts.geoTargetIds) ? opts.geoTargetIds : [])
    .map((g) => String(g || '').replace(/[^0-9]/g, '')).filter(Boolean).slice(0, 10);
  const body = {
    keywordSeed: { keywords: seeds },
    language,
    keywordPlanNetwork: 'GOOGLE_SEARCH',
    includeAdultKeywords: false,
    pageSize: Math.max(10, Math.min(10000, Number(opts.limit) || 100))
  };
  if (geoIds.length) body.geoTargetConstants = geoIds.map((g) => `geoTargetConstants/${g}`);
  if (opts.pageToken) body.pageToken = opts.pageToken;

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.error?.message || data.error?.details?.[0]?.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`Google Keyword Planner 请求失败: ${detail}`);
  }

  const rows = (data.results || []).map((r) => {
    const m = r.keywordIdeaMetrics || {};
    const competitionIndex = Number(m.competitionIndex);
    return {
      keyword: String(r.text || '').trim(),
      volume: Math.max(0, Math.round(Number(m.avgMonthlySearches) || 0)),
      difficulty: Number.isFinite(competitionIndex)
        ? Math.max(0, Math.min(100, Math.round(competitionIndex)))
        : ({ LOW: 20, MEDIUM: 50, HIGH: 80 }[m.competition] ?? 0)
    };
  }).filter((r) => r.keyword);

  setSetting('gkp_last_sync', new Date().toISOString());
  return {
    rows,
    nextPageToken: data.nextPageToken || '',
    totalSize: Number(data.totalSize) || rows.length,
    apiVersion: version,
    language: opts.language || 'en',
    geoTargetIds: geoIds
  };
}

module.exports = {
  LANG_CONSTANTS, credentialsStatus, saveCredentials, clearCredentials,
  getAccessToken, generateKeywordIdeas
};
