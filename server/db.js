'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const { DATA_DIR } = require('./paths');
const DB_FILE = process.env.CLUSTER_DB_PATH || path.join(DATA_DIR, 'cluster.db');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  alias TEXT DEFAULT '',
  api_token_enc TEXT DEFAULT '',
  account_id TEXT DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'demo' CHECK(mode IN ('live','demo')),
  status TEXT NOT NULL DEFAULT 'unverified' CHECK(status IN ('active','error','unverified','paused')),
  zone_count INTEGER NOT NULL DEFAULT 0,
  site_quota INTEGER NOT NULL DEFAULT 50,
  last_verified_at TEXT,
  last_error TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  zone_id TEXT DEFAULT '',
  project_name TEXT NOT NULL,
  template_id TEXT NOT NULL DEFAULT 'manufacturing',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('active','deploying','pending','error','paused')),
  dns_status TEXT NOT NULL DEFAULT 'pending' CHECK(dns_status IN ('ok','missing','pending','error')),
  ssl_mode TEXT NOT NULL DEFAULT 'strict',
  health_status TEXT NOT NULL DEFAULT 'unknown' CHECK(health_status IN ('healthy','warning','down','unknown')),
  last_deployed_at TEXT,
  last_health_at TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'demo',
  status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','success','failed')),
  trigger TEXT NOT NULL DEFAULT 'manual',
  files_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  message TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level TEXT NOT NULL DEFAULT 'info' CHECK(level IN ('info','warn','error','success')),
  scope TEXT NOT NULL DEFAULT 'system',
  target_id TEXT DEFAULT '',
  action TEXT NOT NULL,
  message TEXT NOT NULL,
  detail_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  description TEXT DEFAULT '',
  builtin INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sites_account ON sites(account_id);
CREATE INDEX IF NOT EXISTS idx_deployments_site ON deployments(site_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at DESC);

-- Batch 1: 单站内容工厂 / 持久化任务队列 / 线索与 GSC 数据
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','success','failed','retrying','canceled')),
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  account_id TEXT,
  site_id TEXT,
  dedupe_key TEXT,
  run_after TEXT NOT NULL,
  locked_at TEXT,
  worker_id TEXT,
  error TEXT DEFAULT '',
  result_json TEXT DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_claim ON tasks(status, run_after, priority DESC, created_at);

CREATE TABLE IF NOT EXISTS keyword_clusters (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  seed TEXT NOT NULL,
  cluster TEXT NOT NULL DEFAULT '',
  keyword TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT 'informational',
  language TEXT NOT NULL DEFAULT 'en',
  region TEXT NOT NULL DEFAULT '',
  volume INTEGER NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','outlined','drafted','published','dropped')),
  page_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_keywords_site ON keyword_clusters(site_id, cluster);

CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  keyword_id TEXT,
  path TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  page_type TEXT NOT NULL DEFAULT 'cluster' CHECK(page_type IN ('home','pillar','cluster','product','region','article','faq')),
  outline_json TEXT NOT NULL DEFAULT '{}',
  content_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','draft','review','approved','published','failed')),
  design_profile_id TEXT,
  similarity_score REAL NOT NULL DEFAULT 0,
  quality_score REAL NOT NULL DEFAULT 0,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(site_id, path)
);
CREATE INDEX IF NOT EXISTS idx_pages_site_status ON pages(site_id, status);

CREATE TABLE IF NOT EXISTS design_profiles (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  skeleton TEXT NOT NULL DEFAULT 'editorial',
  palette_json TEXT NOT NULL DEFAULT '{}',
  typography_json TEXT NOT NULL DEFAULT '{}',
  components_json TEXT NOT NULL DEFAULT '{}',
  fingerprint_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_design_site ON design_profiles(site_id);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  site_id TEXT,
  domain TEXT NOT NULL,
  page_path TEXT DEFAULT '/',
  name TEXT DEFAULT '',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  company TEXT DEFAULT '',
  message TEXT DEFAULT '',
  ip TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','qualified','closed','spam')),
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status);

CREATE TABLE IF NOT EXISTS gsc_metrics (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  page_path TEXT NOT NULL,
  date TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(site_id, page_path, date)
);
CREATE INDEX IF NOT EXISTS idx_gsc_site_date ON gsc_metrics(site_id, date DESC);

-- Batch 2: 双层指纹库（跨站防关联 + 站内模板化重复）
CREATE TABLE IF NOT EXISTS fingerprints (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  page_id TEXT,
  scope TEXT NOT NULL CHECK(scope IN ('site','page')),
  simhash TEXT NOT NULL,
  structure_hash TEXT NOT NULL,
  shingles_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fingerprints_site ON fingerprints(site_id, scope);

-- Batch 2: 可配置 AI 模型路由
CREATE TABLE IF NOT EXISTS ai_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT 'openai-compatible',
  base_url TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  api_key_enc TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','error')),
  kind TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','image')),
  is_default INTEGER NOT NULL DEFAULT 0,
  last_test_at TEXT,
  last_error TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Batch 3: 增量部署资产清单、巡检历史、定时任务执行记录
CREATE TABLE IF NOT EXISTS asset_manifests (
  site_id TEXT PRIMARY KEY,
  manifest_json TEXT NOT NULL DEFAULT '{}',
  headers_hash TEXT NOT NULL DEFAULT '',
  redirects_hash TEXT NOT NULL DEFAULT '',
  files_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 旧版 URL 301 迁移规则（人工确认后导入，禁止自动臆造）
CREATE TABLE IF NOT EXISTS site_redirects (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  from_path TEXT NOT NULL,
  to_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '301' CHECK(status IN ('301','302','410')),
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(site_id, from_path)
);

CREATE TABLE IF NOT EXISTS health_checks (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  status TEXT NOT NULL,
  http_code INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT DEFAULT '',
  checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_health_checks_site ON health_checks(site_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS scheduler_runs (
  id TEXT PRIMARY KEY,
  job TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'success',
  detail_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_scheduler_runs_job ON scheduler_runs(job, started_at DESC);

-- Batch 5: 通用公开页面产品采集、产品主数据、站点映射与每站图片配方
CREATE TABLE IF NOT EXISTS product_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'crawl' CHECK(kind IN ('crawl','csv','manual')),
  status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN ('idle','syncing','success','error')),
  last_sync_at TEXT,
  last_error TEXT DEFAULT '',
  product_count INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  brand_line TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  specs_json TEXT NOT NULL DEFAULT '{}',
  applications_json TEXT NOT NULL DEFAULT '[]',
  price_text TEXT NOT NULL DEFAULT '',
  moq TEXT NOT NULL DEFAULT '',
  lead_time TEXT NOT NULL DEFAULT '',
  certifications_json TEXT NOT NULL DEFAULT '[]',
  image_urls_json TEXT NOT NULL DEFAULT '[]',
  facts_json TEXT NOT NULL DEFAULT '[]',
  keywords_json TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('draft','approved','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source_id, sku)
);
CREATE INDEX IF NOT EXISTS idx_products_source ON products(source_id);
CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);

CREATE TABLE IF NOT EXISTS product_site_map (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  angle TEXT NOT NULL DEFAULT '',
  target_keywords_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('planned','approved','published','disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(product_id, site_id)
);
CREATE INDEX IF NOT EXISTS idx_pmap_site ON product_site_map(site_id, status);

CREATE TABLE IF NOT EXISTS image_recipes (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL UNIQUE REFERENCES sites(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  bg TEXT NOT NULL DEFAULT '#ffffff',
  ratio TEXT NOT NULL DEFAULT '1:1',
  fit TEXT NOT NULL DEFAULT 'contain',
  offset_x REAL NOT NULL DEFAULT 0,
  offset_y REAL NOT NULL DEFAULT 0,
  zoom REAL NOT NULL DEFAULT 1,
  tone TEXT NOT NULL DEFAULT 'none',
  quality INTEGER NOT NULL DEFAULT 78,
  max_width INTEGER NOT NULL DEFAULT 800,
  format TEXT NOT NULL DEFAULT 'webp',
  version INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  recipe_id TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  rel_path TEXT NOT NULL DEFAULT '',
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  phash TEXT NOT NULL DEFAULT '',
  alt TEXT NOT NULL DEFAULT '',
  engine TEXT NOT NULL DEFAULT 'sharp',
  status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','pending','failed')),
  error TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(product_id, site_id, source_url)
);
CREATE INDEX IF NOT EXISTS idx_pimg_site ON product_images(site_id, status);

-- Batch 7: 每站独立公司主体（E-E-A-T 不能共享主体）
CREATE TABLE IF NOT EXISTS site_entities (
  site_id TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL DEFAULT '',
  registration_no TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  tax_id TEXT NOT NULL DEFAULT '',
  year_established TEXT NOT NULL DEFAULT '',
  factory_area TEXT NOT NULL DEFAULT '',
  employees TEXT NOT NULL DEFAULT '',
  export_markets TEXT NOT NULL DEFAULT '',
  cert_numbers_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Batch 7: E-E-A-T 独立证据页（Factory / Quality / Certifications / Case Study / Author）
CREATE TABLE IF NOT EXISTS evidence_items (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('factory','quality','certification','case_study','author')),
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  facts_json TEXT NOT NULL DEFAULT '[]',
  meta_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(site_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_evidence_site ON evidence_items(site_id, status, kind);

-- Batch 8: 增长闭环（真实 GSC 查询/索引/抓取、外链建设、排名追踪、内容衰减复盘）
CREATE TABLE IF NOT EXISTS gsc_query_metrics (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  query TEXT NOT NULL,
  page_path TEXT NOT NULL DEFAULT '',
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  ctr REAL NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(site_id, date, query, page_path)
);
CREATE INDEX IF NOT EXISTS idx_gsc_query_site_date ON gsc_query_metrics(site_id, date DESC);

CREATE TABLE IF NOT EXISTS gsc_index_stats (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  submitted INTEGER NOT NULL DEFAULT 0,
  indexed INTEGER NOT NULL DEFAULT 0,
  crawl_errors INTEGER NOT NULL DEFAULT 0,
  coverage_pct REAL NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE(site_id, date)
);

CREATE TABLE IF NOT EXISTS backlinks (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL,
  target_path TEXT NOT NULL DEFAULT '/',
  anchor TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'manual' CHECK(kind IN ('manual','exchange','ai_auto')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','requested','live','lost','rejected')),
  note TEXT DEFAULT '',
  partner_contact TEXT DEFAULT '',
  external_tool TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(site_id, source_url, target_path)
);
CREATE INDEX IF NOT EXISTS idx_backlinks_site ON backlinks(site_id, status);

CREATE TABLE IF NOT EXISTS rank_tracking (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  keyword TEXT NOT NULL,
  target_position REAL NOT NULL DEFAULT 20,
  current_position REAL,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT NOT NULL,
  UNIQUE(site_id, keyword)
);

CREATE TABLE IF NOT EXISTS site_documents (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  file_name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT 'text/plain',
  content_text TEXT NOT NULL DEFAULT '',
  facts_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_documents_site ON site_documents(site_id, category, status);

CREATE TABLE IF NOT EXISTS lead_notifications (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  to_email TEXT NOT NULL,
  cc_email TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'off',
  status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')),
  error TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_notifications_lead ON lead_notifications(lead_id);
`);

// 去重索引只约束「活跃任务」，允许同一站点历史完成后再次部署
db.exec('DROP INDEX IF EXISTS idx_tasks_dedupe;');
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_dedupe_active ON tasks(dedupe_key)
         WHERE dedupe_key IS NOT NULL AND dedupe_key <> '' AND status IN ('queued','running','retrying');`);

// 增量迁移：兼容早期数据库
function ensureColumn(table, column, definition) {
  const cols = all(`PRAGMA table_info(${table})`).map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn('keyword_clusters', 'page_type', "TEXT NOT NULL DEFAULT 'cluster'");
ensureColumn('sites', 'lead_email', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sites', 'onboarding_status', "TEXT NOT NULL DEFAULT 'registered'");
ensureColumn('sites', 'page_count', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sites', 'ns_records_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('accounts', 'page_quota', 'INTEGER NOT NULL DEFAULT 50000');
ensureColumn('accounts', 'rate_limit_until', 'TEXT');
ensureColumn('accounts', 'api_calls_today', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('accounts', 'last_api_call_at', 'TEXT');
ensureColumn('accounts', 'rate_limit_per_min', 'INTEGER NOT NULL DEFAULT 60');
ensureColumn('accounts', 'fail_streak', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('accounts', 'circuit_until', 'TEXT');
ensureColumn('deployments', 'diff_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('asset_manifests', 'redirects_hash', "TEXT NOT NULL DEFAULT ''");
ensureColumn('pages', 'product_id', 'TEXT');
ensureColumn('sites', 'lang', "TEXT NOT NULL DEFAULT 'en'");
ensureColumn('pages', 'fact_check_json', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('image_recipes', 'scene', "TEXT NOT NULL DEFAULT 'studio'");
ensureColumn('image_recipes', 'camera', "TEXT NOT NULL DEFAULT 'center'");
ensureColumn('image_recipes', 'angle_deg', "REAL NOT NULL DEFAULT 0");
ensureColumn('image_recipes', 'overlay_opacity', "REAL NOT NULL DEFAULT 0.18");
ensureColumn('image_recipes', 'shadow', "INTEGER NOT NULL DEFAULT 0");
ensureColumn('ai_providers', 'kind', "TEXT NOT NULL DEFAULT 'text' CHECK(kind IN ('text','image'))");
ensureColumn('image_recipes', 'ai_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('image_recipes', 'ai_prompt', "TEXT NOT NULL DEFAULT ''");
// 关键词指标来源：拒绝伪造搜索量/难度，只有真实导入或 GSC 回填才视为 verified/gsc
ensureColumn('keyword_clusters', 'metrics_source', "TEXT NOT NULL DEFAULT 'unverified' CHECK(metrics_source IN ('verified','gsc','ai_estimate','unverified'))");
ensureColumn('keyword_clusters', 'metrics_updated_at', 'TEXT');
// 兼容历史站点：把 config_json.lang 同步到一级字段
for (const s of all('SELECT id, config_json FROM sites')) {
  try {
    const c = JSON.parse(s.config_json || '{}');
    if (c.lang && c.lang !== 'en') run('UPDATE sites SET lang=? WHERE id=?', [c.lang, s.id]);
  } catch {}
}

function now() {
  return new Date().toISOString();
}

function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}

function get(sql, params = []) {
  return db.prepare(sql).get(...params);
}

function run(sql, params = []) {
  return db.prepare(sql).run(...params);
}

function log({ level = 'info', scope = 'system', targetId = '', action, message, detail = {} }) {
  run(
    `INSERT INTO logs (level, scope, target_id, action, message, detail_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [level, scope, targetId || '', action, message, JSON.stringify(detail || {}), now()]
  );
}

function getSetting(key, fallback = '') {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  run(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, String(value)]
  );
}

const { BUILTIN_TEMPLATES } = require('./templates-data');

function seedTemplates() {
  const stamp = now();
  for (const tpl of BUILTIN_TEMPLATES) {
    run(
      `INSERT INTO templates (id, name, industry, description, builtin, config_json, created_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, industry = excluded.industry,
         description = excluded.description, config_json = excluded.config_json`,
      [tpl.id, tpl.name, tpl.industry, tpl.description, JSON.stringify(tpl.config), stamp]
    );
  }
}

seedTemplates();

module.exports = { db, now, all, get, run, log, getSetting, setSetting, BUILTIN_TEMPLATES, DB_FILE };
