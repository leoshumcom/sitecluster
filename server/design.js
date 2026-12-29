'use strict';

const crypto = require('node:crypto');
const { all, get, run, now } = require('./db');

// 六套完全不同骨架：导航层级、DOM 组件顺序、栅格、URL 形态、schema 类型均不同
const SKELETONS = {
  editorial: {
    name: 'Editorial Journal',
    nav: 'top', hero: 'lede', order: ['hero', 'stats', 'concerns', 'products', 'useCases', 'proof', 'faq', 'about', 'contact'],
    grid: 'max-width:1140px;margin:0 auto', columns: 'repeat(3,1fr)', gap: '24px',
    radius: '2px', shadow: 'none', sectionBg: '#faf9f6', header: 'static', urlStyle: 'nested',
    schema: 'Organization', heading: 'serif', accentRule: 'underline'
  },
  industrial: {
    name: 'Industrial Spec',
    nav: 'utility-topbar', hero: 'spec-sheet', order: ['stats', 'hero', 'concerns', 'proof', 'products', 'useCases', 'faq', 'contact', 'about'],
    grid: 'max-width:1240px;margin:0 auto', columns: 'repeat(4,1fr)', gap: '14px',
    radius: '0px', shadow: 'none', sectionBg: '#f1f5f9', header: 'sticky', urlStyle: 'nested',
    schema: 'Manufacturer', heading: 'sans', accentRule: 'border-left'
  },
  catalog: {
    name: 'Catalog Directory',
    nav: 'sidebar', hero: 'compact', order: ['hero', 'concerns', 'products', 'useCases', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1320px,96%);margin:0 auto', columns: 'repeat(2,1fr)', gap: '18px',
    radius: '6px', shadow: '0 1px 2px rgba(0,0,0,.06)', sectionBg: '#ffffff', header: 'sidebar', urlStyle: 'nested',
    schema: 'Store', heading: 'sans', accentRule: 'pill'
  },
  minimal: {
    name: 'Minimal Monograph',
    nav: 'centered', hero: 'centered', order: ['hero', 'about', 'concerns', 'products', 'useCases', 'proof', 'faq', 'contact', 'stats'],
    grid: 'max-width:780px;margin:0 auto', columns: '1fr', gap: '36px',
    radius: '0px', shadow: 'none', sectionBg: '#ffffff', header: 'static', urlStyle: 'nested',
    schema: 'Organization', heading: 'serif', accentRule: 'dot'
  },
  split: {
    name: 'Split Canvas',
    nav: 'floating', hero: 'split-screen', order: ['hero', 'concerns', 'useCases', 'products', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1180px,92%);margin:0 auto', columns: 'repeat(3,1fr)', gap: '22px',
    radius: '18px', shadow: '0 18px 45px -30px rgba(15,23,42,.35)', sectionBg: '#f8fafc', header: 'floating', urlStyle: 'nested',
    schema: 'ProfessionalService', heading: 'sans', accentRule: 'softbox'
  },
  magazine: {
    name: 'Magazine Index',
    nav: 'masthead', hero: 'banner', order: ['hero', 'products', 'useCases', 'concerns', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'max-width:1280px;margin:0 auto', columns: 'repeat(3,1fr)', gap: '20px',
    radius: '10px', shadow: '0 8px 24px -20px rgba(0,0,0,.25)', sectionBg: '#fffdf8', header: 'masthead', urlStyle: 'nested',
    schema: 'Article', heading: 'display', accentRule: 'bar'
  }
};

const PALETTES = [
  { ink: '#111827', primary: '#b45309', accent: '#d97706', bg: '#fffdf9', soft: '#f6f1e8', line: '#e7dfd2' },
  { ink: '#0f172a', primary: '#0f766e', accent: '#14b8a6', bg: '#ffffff', soft: '#f0fdfa', line: '#d5e8e4' },
  { ink: '#1a1a2e', primary: '#4338ca', accent: '#f59e0b', bg: '#ffffff', soft: '#f5f3ff', line: '#e3e0f5' },
  { ink: '#1c1917', primary: '#9f1239', accent: '#f97316', bg: '#fffcfc', soft: '#fff1f2', line: '#f0dade' },
  { ink: '#14213d', primary: '#1d4ed8', accent: '#38bdf8', bg: '#ffffff', soft: '#eff6ff', line: '#dbeafe' },
  { ink: '#18181b', primary: '#3f6212', accent: '#84cc16', bg: '#fdfefb', soft: '#f4f8eb', line: '#dfe8d1' },
  { ink: '#202124', primary: '#7c3aed', accent: '#ec4899', bg: '#ffffff', soft: '#faf5ff', line: '#e9ddf8' },
  { ink: '#172554', primary: '#0369a1', accent: '#fbbf24', bg: '#fcfdff', soft: '#f0f9ff', line: '#d8e9f5' }
];

const FONTS = {
  serif: 'Georgia,"Times New Roman",serif',
  sans: 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
  display: '"Arial Narrow","Helvetica Neue",Arial,sans-serif'
};

function hash(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function serializeProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    site_id: row.site_id,
    name: row.name,
    skeleton: row.skeleton,
    palette: parseJson(row.palette_json, {}),
    typography: parseJson(row.typography_json, {}),
    components: parseJson(row.components_json, {}),
    fingerprint: parseJson(row.fingerprint_json, {}),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function parseJson(str, fallback = {}) {
  try { return JSON.parse(str || '{}'); } catch { return fallback; }
}

function getActiveProfile(siteId) {
  const row = get('SELECT * FROM design_profiles WHERE site_id=? AND is_active=1 ORDER BY updated_at DESC LIMIT 1', [siteId]);
  return row ? serializeProfile(row) : null;
}

function listProfiles(siteId) {
  return all('SELECT * FROM design_profiles WHERE site_id=? ORDER BY created_at DESC', [siteId]).map(serializeProfile);
}

/**
 * 生成每站独立 design profile。
 * 同一站点重复生成时可指定 excludeSkeletons 避免与同批站点撞骨架。
 */
function generateProfile(site, opts = {}) {
  const { excludeSkeletons = [], salt = '' } = opts;
  const seed = hash(`${site.id}|${site.domain}|${salt}|${Date.now()}|${Math.random()}`);
  const skeletonKeys = Object.keys(SKELETONS).filter((k) => !excludeSkeletons.includes(k));
  const pool = skeletonKeys.length ? skeletonKeys : Object.keys(SKELETONS);
  const skeletonKey = SKELETONS[opts.skeleton] ? opts.skeleton : pool[parseInt(seed.slice(0, 8), 16) % pool.length];
  const sk = SKELETONS[skeletonKey];
  const palette = { ...PALETTES[parseInt(seed.slice(8, 16), 16) % PALETTES.length] };
  const cls = 'd' + seed.slice(16, 22); // 每站唯一类名前缀，生成物无统一平台标记
  const varPrefix = `--${cls}-`;
  const fontKey = sk.heading;
  const typography = {
    body: FONTS.sans,
    heading: FONTS[fontKey],
    scale: (0.94 + (parseInt(seed.slice(22, 24), 16) % 14) / 100).toFixed(2)
  };
  const components = {
    ...sk,
    classPrefix: cls,
    varPrefix,
    navItems: skeletonKey === 'minimal' ? ['contact'] : ['products', 'about', 'contact'],
    showStats: sk.order.includes('stats'),
    showBreadcrumb: skeletonKey !== 'minimal',
    footerColumns: skeletonKey === 'masthead' ? 3 : 1,
    ctaShape: ['solid', 'outline', 'underline', 'pill'][parseInt(seed.slice(24, 26), 16) % 4],
    sectionOrder: [...sk.order]
  };
  const fingerprint = {
    skeleton: skeletonKey,
    classPrefix: cls,
    urlStyle: sk.urlStyle,
    nav: sk.nav,
    order: sk.order.join(','),
    schema: sk.schema,
    signature: hash([skeletonKey, cls, sk.urlStyle, sk.nav, sk.order.join(','), palette.primary].join('|')).slice(0, 24)
  };
  const stamp = now();
  const id = uid('design');
  run('UPDATE design_profiles SET is_active=0 WHERE site_id=?', [site.id]);
  run(`INSERT INTO design_profiles (id, site_id, name, skeleton, palette_json, typography_json, components_json, fingerprint_json, is_active, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
    [id, site.id, `${sk.name} / ${cls}`, skeletonKey, JSON.stringify(palette), JSON.stringify(typography),
      JSON.stringify(components), JSON.stringify(fingerprint), stamp, stamp]);
  return getActiveProfile(site.id);
}

function ensureProfile(site, opts = {}) {
  if (!site?.id) return ephemeralProfile(site);
  return getActiveProfile(site.id) || generateProfile(site, opts);
}

// 无站点 ID（如单元测试/离线生成）时构造内存独立 profile，不写库
function ephemeralProfile(site = {}) {
  const seed = hash(`${site.domain || 'ephemeral'}|${site.name || ''}`);
  const skeletonKey = Object.keys(SKELETONS)[parseInt(seed.slice(0, 8), 16) % Object.keys(SKELETONS).length];
  const sk = SKELETONS[skeletonKey];
  const cls = 'e' + seed.slice(16, 22);
  const palette = PALETTES[parseInt(seed.slice(8, 16), 16) % PALETTES.length];
  const components = {
    ...sk,
    classPrefix: cls,
    varPrefix: `--${cls}-`,
    navItems: ['products', 'about', 'contact'],
    showBreadcrumb: true,
    ctaShape: 'solid',
    sectionOrder: [...sk.order]
  };
  return {
    id: 'ephemeral',
    site_id: '',
    name: `${sk.name} / ${cls}`,
    skeleton: skeletonKey,
    palette,
    typography: { body: FONTS.sans, heading: FONTS[sk.heading], scale: '1' },
    components,
    fingerprint: { skeleton: skeletonKey, classPrefix: cls, urlStyle: sk.urlStyle },
    is_active: true
  };
}

// 生成站级指纹（用于跨站外观差异对比）
function profileStructureHash(profile) {
  const c = profile.components || {};
  return hash([c.skeleton || profile.skeleton, c.nav, c.order, c.classPrefix, c.urlStyle, c.ctaShape].join('|')).slice(0, 24);
}

// 精简关键 CSS：按 profile 生成，带唯一变量前缀，压缩后 < 4KB
function renderProfileCss(profile, { detail = false } = {}) {
  const p = profile.palette || {};
  const t = profile.typography || {};
  const c = profile.components || {};
  const v = c.varPrefix || '--d-s-';
  const k = c.classPrefix || 'ds';
  const ink = p.ink || '#111827';
  const primary = p.primary || '#0f766e';
  const accent = p.accent || '#f59e0b';
  const bg = p.bg || '#ffffff';
  const soft = p.soft || '#f8fafc';
  const line = p.line || '#e5e7eb';
  const radius = c.radius || '0px';
  const shadow = c.shadow === 'none' ? '' : `box-shadow:${c.shadow};`;
  const max = c.grid || 'max-width:1140px;margin:0 auto';
  const gap = c.gap || '20px';
  const heading = t.heading || FONTS.sans;
  const body = t.body || FONTS.sans;
  const scale = t.scale || '1';
  const border = c.accentRule === 'border-left' ? `border-left:3px solid ${primary};padding-left:14px` :
    c.accentRule === 'underline' ? `border-bottom:2px solid ${accent};display:inline-block;padding-bottom:4px` :
    c.accentRule === 'pill' ? `display:inline-block;background:${primary};border-radius:999px;padding:3px 10px` :
    c.accentRule === 'dot' ? `text-align:center` :
    c.accentRule === 'bar' ? `border-top:4px solid ${primary};padding-top:14px` : '';
  const eyebrowColor = c.accentRule === 'pill' ? '#fff' : `var(${v}pri)`;

  return `:root{${v}ink:${ink};${v}pri:${primary};${v}acc:${accent};${v}bg:${bg};${v}soft:${soft};${v}line:${line};${v}rad:${radius};${v}scale:${scale};${v}f:${body};${v}h:${heading}}
*{box-sizing:border-box;margin:0;padding:0;overflow-wrap:anywhere}body{font:16px/1.62 var(${v}f);color:var(${v}ink);background:var(${v}bg)}a{color:inherit;text-decoration:none}img{max-width:100%;height:auto}
.${k}-wrap{${max};padding:0 20px}.${k}-top{background:var(${v}bg);border-bottom:1px solid var(${v}line)${c.header === 'sticky' ? ';position:sticky;top:0;z-index:10' : ''}}
.${k}-nav{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:64px;flex-wrap:wrap}
.${k}-side{background:var(${v}soft);border-bottom:2px solid var(${v}pri)}
.${k}-brand{font:700 1.15rem/1 var(${v}h)}
.${k}-links{display:flex;align-items:center;gap:20px;font-size:.9rem;font-weight:600;flex-wrap:wrap}
.${k}-links>*{display:inline-flex;align-items:center;min-height:44px;white-space:nowrap}
.${k}-cta,.${k}-btn2{display:inline-block;border:1px solid ${primary};border-radius:${c.ctaShape === 'pill' ? '999px' : radius};padding:10px 18px;font-weight:650;font-size:.9rem;white-space:nowrap}
.${k}-cta{background:${c.ctaShape === 'outline' ? 'transparent' : primary};color:${c.ctaShape === 'outline' ? primary : '#fff'}}
.${k}-btn2{background:transparent;color:var(${v}pri)}
.${k}-hero{padding:60px 0 52px;background:${soft}}
.${k}-hero h1{font:700 calc(2.1rem * var(${v}scale))/1.12 var(${v}h);margin-bottom:14px;max-width:20ch}
.${k}-hero p{font-size:1.02rem;color:#475569;max-width:62ch}
.${k}-eyebrow{font-size:.74rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${eyebrowColor};margin-bottom:14px;${border}}
.${k}-sec{padding:48px 0;border-top:1px solid var(${v}line)}.${k}-sec h2{font:700 calc(1.5rem * var(${v}scale))/1.2 var(${v}h);margin-bottom:18px}
.${k}-grid{display:grid;grid-template-columns:${c.columns};gap:${gap}}
.${k}-item{background:var(${v}bg);border:1px solid var(${v}line);border-radius:${radius};padding:20px;${shadow}}
.${k}-item h3{font:650 1.04rem/1.3 var(${v}h);margin-bottom:7px}.${k}-item p,.${k}-muted{color:#475569;font-size:.9rem}
.${k}-foot{border-top:1px solid var(${v}line);padding:20px 0;color:#64748b;font-size:.84rem;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
${detail ? `.${k}-crumbs{font-size:.8rem;color:#64748b;padding:14px 0}.${k}-article{max-width:72ch}.${k}-article p{margin-bottom:14px}.${k}-article h2{margin:26px 0 10px}` : ''}
.${k}-form{display:grid;gap:12px;max-width:440px}
.${k}-form input,.${k}-form textarea{font:inherit;padding:10px 12px;border:1px solid var(${v}line);border-radius:${radius};background:#fff}
.${k}-act{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}.${k}-pts{display:flex;gap:12px;flex-wrap:wrap;margin-top:14px;font-size:.84rem;font-weight:600}
.${k}-certs{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}.${k}-certs span{border:1px solid var(${v}line);border-radius:999px;padding:3px 9px;font-size:.72rem;font-weight:700;color:var(${v}pri)}
.${k}-tag{font-size:.72rem;font-weight:700;color:var(${v}pri)}.${k}-drop{position:relative}.${k}-drop summary{cursor:pointer;list-style:none}
.${k}-menu{position:absolute;left:0;top:100%;z-index:5;min-width:165px;background:var(${v}bg);border:1px solid var(${v}line);border-radius:${radius};padding:8px;display:grid;gap:6px}.${k}-menu a{font-size:.84rem;white-space:nowrap}
.${k}-drop:last-of-type .${k}-menu{left:auto;right:0}
.${k}-faq details{border-top:1px solid var(${v}line);padding:10px 0}.${k}-faq summary{cursor:pointer;font-weight:650}.${k}-faq p{margin-top:6px}
@media(min-width:1024px){.${k}-nav,.${k}-links{flex-wrap:nowrap}}
@media(max-width:1023px){.${k}-nav{justify-content:flex-start;gap:10px}.${k}-links{gap:12px}.${k}-menu{position:static;margin-top:6px;min-width:0}}
@media(max-width:760px){.${k}-grid{grid-template-columns:1fr}.${k}-hero{padding:40px 0}}
`;
}

module.exports = {
  SKELETONS, PALETTES, generateProfile, ensureProfile, getActiveProfile, listProfiles, ephemeralProfile,
  serializeProfile, renderProfileCss, profileStructureHash, hash
};
