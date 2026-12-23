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
  files_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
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

const BUILTIN_TEMPLATES = [
  {
    id: 'manufacturing',
    name: '精密制造出海站',
    industry: '工业制造 / 机械装备',
    description: '适合零部件、设备、OEM/ODM 工厂，突出产能、认证与询盘转化',
    config: {
      brand: 'NovaPrecision',
      lang: 'en',
      theme: '#1d4ed8',
      accent: '#0ea5e9',
      tagline: 'Precision Manufacturing Partner for Global OEMs',
      heroTitle: 'Engineered to Tolerance. Built for Scale.',
      heroSubtitle: 'ISO 9001 certified factory delivering CNC machining, sheet metal and assembly to 40+ countries with 15-day lead time.',
      products: [
        { name: 'CNC Machined Components', desc: '±0.005mm tolerance, 3/4/5-axis machining', spec: 'Aluminum / Steel / Titanium' },
        { name: 'Precision Sheet Metal', desc: 'Laser cutting, bending, welding & finishing', spec: 'Prototype to mass production' },
        { name: 'OEM Sub-Assemblies', desc: 'Turnkey assembly with functional testing', spec: 'Full traceability & QC report' }
      ],
      features: ['ISO 9001 / IATF 16949', '24h Rapid Quotation', 'MOQ from 50 pcs', 'DDP Worldwide Shipping'],
      stats: [
        { value: '18+', label: 'Years Experience' },
        { value: '40+', label: 'Export Countries' },
        { value: '12,000 m²', label: 'Factory Floor' },
        { value: '99.2%', label: 'On-time Delivery' }
      ],
      about: 'We operate three production lines with 120+ skilled engineers, serving automotive, medical device and automation clients across Europe and North America.',
      contact: { email: 'sales@example.com', phone: '+86 755 8888 0000', whatsapp: '+86 755 8888 0000', address: 'Shenzhen, Guangdong, China' },
      seo: { title: 'Precision CNC Manufacturing & OEM Supplier', description: 'ISO certified precision machining and OEM assembly for global B2B buyers.', keywords: 'CNC machining, OEM manufacturing, precision parts supplier' }
    }
  },
  {
    id: 'saas',
    name: '企业服务 SaaS 站',
    industry: 'B2B SaaS / 软件服务',
    description: '适合企业软件、API 服务与平台型产品，突出方案、集成与试用',
    config: {
      brand: 'CloudBridge',
      lang: 'en',
      theme: '#4f46e5',
      accent: '#06b6d4',
      tagline: 'Operational Intelligence for Growing Enterprises',
      heroTitle: 'Connect Systems. Automate Decisions.',
      heroSubtitle: 'One unified platform for workflow orchestration, real-time analytics and ERP/CRM integration. Deploy in days, not quarters.',
      products: [
        { name: 'Workflow Orchestration', desc: 'Visual builder with 200+ enterprise connectors', spec: 'SOC 2 Type II' },
        { name: 'Real-time Analytics', desc: 'Sub-second dashboards across all business units', spec: '99.99% SLA' },
        { name: 'API & Integration Hub', desc: 'REST, GraphQL, webhooks and legacy EDI bridge', spec: 'OpenAPI 3.1' }
      ],
      features: ['SOC 2 Type II', 'Dedicated VPC Option', '24/7 Enterprise Support', 'SSO / SAML / SCIM'],
      stats: [
        { value: '600+', label: 'Enterprise Clients' },
        { value: '99.99%', label: 'Platform Uptime' },
        { value: '200+', label: 'Native Connectors' },
        { value: '< 30 min', label: 'Time to First Value' }
      ],
      about: 'Built for operations teams that need reliable data flow between ERP, CRM and supply chain systems without maintaining brittle custom scripts.',
      contact: { email: 'hello@example.com', phone: '+86 21 5000 0000', whatsapp: '', address: 'Shanghai, China' },
      seo: { title: 'Enterprise Workflow Automation & Integration Platform', description: 'Unify ERP, CRM and operations with a SOC 2 certified automation platform.', keywords: 'enterprise integration, workflow automation, B2B SaaS' }
    }
  },
  {
    id: 'supply',
    name: '供应链批发采购站',
    industry: '跨境批发 / 大宗采购',
    description: '适合贸易商、批发商与采购平台，突出品类、认证与批量报价',
    config: {
      brand: 'GlobalSource',
      lang: 'en',
      theme: '#0f766e',
      accent: '#f59e0b',
      tagline: 'Direct Factory Sourcing, Verified & Consolidated',
      heroTitle: 'Source Smarter. Ship Faster.',
      heroSubtitle: 'Verified suppliers, consolidated container loads and transparent landed cost for wholesale buyers worldwide.',
      products: [
        { name: 'Consumer Electronics', desc: 'CE / FCC / RoHS certified, private label ready', spec: 'MOQ 500 units' },
        { name: 'Home & Living', desc: 'Furniture, kitchenware and seasonal collections', spec: 'OEM / ODM' },
        { name: 'Industrial Supplies', desc: 'PPE, tools and packaging at contract pricing', spec: 'Bulk container' }
      ],
      features: ['On-site Factory Audit', 'Consolidated LCL / FCL', 'Third-party Inspection', 'Letter of Credit Accepted'],
      stats: [
        { value: '2,400+', label: 'Verified Factories' },
        { value: '68', label: 'Destination Ports' },
        { value: '15 days', label: 'Avg. Dispatch' },
        { value: '100%', label: 'QC Inspection' }
      ],
      about: 'Our sourcing team in Shenzhen, Yiwu and Guangzhou handles supplier vetting, quality control and export documentation end to end.',
      contact: { email: 'trade@example.com', phone: '+86 20 6000 0000', whatsapp: '+86 20 6000 0000', address: 'Guangzhou, China' },
      seo: { title: 'Verified Wholesale Supplier & Sourcing Agent', description: 'Direct factory sourcing with QC inspection and consolidated global shipping.', keywords: 'wholesale supplier, sourcing agent, bulk import China' }
    }
  },
  {
    id: 'logistics',
    name: '跨境物流服务站',
    industry: '国际物流 / 货代',
    description: '适合货代、海外仓与专线服务，突出时效、航线与追踪',
    config: {
      brand: 'TransPac Logistics',
      lang: 'en',
      theme: '#1e3a8a',
      accent: '#f97316',
      tagline: 'Reliable Freight & Fulfillment Across Continents',
      heroTitle: 'Move Cargo Without Friction.',
      heroSubtitle: 'Air, sea and rail freight with customs clearance, bonded warehousing and door-to-door tracking for B2B shippers.',
      products: [
        { name: 'Ocean FCL / LCL', desc: 'Weekly sailings to 90+ ports with fixed cut-offs', spec: 'DDP / DAP / FOB' },
        { name: 'Air & Express', desc: 'Priority space for time-critical shipments', spec: '3–7 days door-to-door' },
        { name: 'Overseas Warehousing', desc: 'Pick, pack and last-mile B2B distribution', spec: 'US / EU / SEA' }
      ],
      features: ['Real-time Tracking API', 'In-house Customs Broker', 'Cargo Insurance', 'Dedicated Account Manager'],
      stats: [
        { value: '90+', label: 'Global Ports' },
        { value: '18', label: 'Overseas Warehouses' },
        { value: '99.5%', label: 'On-schedule Rate' },
        { value: '24/7', label: 'Operations Desk' }
      ],
      about: 'With owned overseas warehouses and licensed customs brokers, we keep your supply chain visible from factory gate to final delivery.',
      contact: { email: 'ops@example.com', phone: '+86 21 8000 0000', whatsapp: '+86 21 8000 0000', address: 'Ningbo, China' },
      seo: { title: 'International Freight Forwarder & Overseas Warehousing', description: 'Sea, air and rail freight with customs clearance and B2B fulfillment.', keywords: 'freight forwarder, ocean freight, overseas warehouse' }
    }
  }
];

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
