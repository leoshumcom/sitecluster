'use strict';

const crypto = require('node:crypto');
const { all, get, run, now } = require('./db');

// 六套完全不同骨架：导航层级、DOM 组件顺序、宽屏栅格、URL 形态、schema 类型均不同
// 容器统一 1400-1600px 宽屏（对齐 D:/3D动态网站设计/ 的 1200-1600px 版心），杜绝内容挤在中间窄栏
const SKELETONS = {
  editorial: {
    name: 'Editorial Journal',
    nav: 'top', hero: 'lede', order: ['hero', 'stats', 'concerns', 'products', 'useCases', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1440px,94%);margin:0 auto', columns: 'repeat(3,1fr)', gap: '24px',
    radius: '2px', shadow: 'none', sectionBg: '#faf9f6', header: 'static', urlStyle: 'nested',
    schema: 'Organization', heading: 'serif', accentRule: 'underline'
  },
  industrial: {
    name: 'Industrial Spec',
    nav: 'utility-topbar', hero: 'spec-sheet', order: ['stats', 'hero', 'concerns', 'proof', 'products', 'useCases', 'faq', 'contact', 'about'],
    grid: 'width:min(1600px,96%);margin:0 auto', columns: 'repeat(4,1fr)', gap: '18px',
    radius: '0px', shadow: 'none', sectionBg: '#f1f5f9', header: 'sticky', urlStyle: 'nested',
    schema: 'Manufacturer', heading: 'display', accentRule: 'border-left'
  },
  catalog: {
    name: 'Catalog Directory',
    nav: 'sidebar', hero: 'compact', order: ['hero', 'concerns', 'products', 'useCases', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1520px,96%);margin:0 auto', columns: 'repeat(3,1fr)', gap: '20px',
    radius: '6px', shadow: '0 1px 2px rgba(0,0,0,.06)', sectionBg: '#ffffff', header: 'sidebar', urlStyle: 'nested',
    schema: 'Store', heading: 'sans', accentRule: 'pill'
  },
  minimal: {
    name: 'Minimal Monograph',
    nav: 'centered', hero: 'centered', order: ['hero', 'about', 'concerns', 'products', 'useCases', 'proof', 'faq', 'contact', 'stats'],
    grid: 'width:min(1400px,94%);margin:0 auto', columns: 'repeat(3,1fr)', gap: '28px',
    radius: '0px', shadow: 'none', sectionBg: '#ffffff', header: 'static', urlStyle: 'nested',
    schema: 'Organization', heading: 'sans', accentRule: 'dot'
  },
  split: {
    name: 'Split Canvas',
    nav: 'floating', hero: 'split-screen', order: ['hero', 'concerns', 'useCases', 'products', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1480px,94%);margin:0 auto', columns: 'repeat(3,1fr)', gap: '24px',
    radius: '18px', shadow: '0 18px 45px -30px rgba(15,23,42,.35)', sectionBg: '#f8fafc', header: 'floating', urlStyle: 'nested',
    schema: 'ProfessionalService', heading: 'display', accentRule: 'softbox'
  },
  magazine: {
    name: 'Magazine Index',
    nav: 'masthead', hero: 'banner', order: ['hero', 'products', 'useCases', 'concerns', 'stats', 'proof', 'faq', 'about', 'contact'],
    grid: 'width:min(1600px,96%);margin:0 auto', columns: 'repeat(4,1fr)', gap: '20px',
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

// 参考 D:/3D动态网站设计/ 的 display / body / mono 三层字体体系。
// 自包含系统字体栈，不引入 Google Fonts 外部阻塞资源；不同站点用不同搭配避免模板指纹雷同。
const FONT_PAIRS = [
  {
    name: 'B2B / IBM Plex',
    heading: '"Bahnschrift","Avenir Next","Segoe UI Variable Display","Segoe UI",sans-serif',
    body: 'Inter,"Segoe UI",system-ui,-apple-system,Roboto,sans-serif',
    mono: '"IBM Plex Mono","Cascadia Mono",Consolas,monospace'
  },
  {
    name: 'Corporate / Space Grotesk',
    heading: '"Space Grotesk","Bahnschrift","Avenir Next","Segoe UI",sans-serif',
    body: 'Inter,"Segoe UI",system-ui,-apple-system,sans-serif',
    mono: '"Space Mono","Cascadia Mono",Consolas,monospace'
  },
  {
    name: 'Eco / Syne',
    heading: 'Syne,"Trebuchet MS","Gill Sans","Avenir Next",sans-serif',
    body: 'Inter,"Segoe UI",system-ui,sans-serif',
    mono: '"JetBrains Mono","Cascadia Mono",Consolas,monospace'
  },
  {
    name: 'Industrial / JetBrains Mono',
    heading: 'Inter,"Bahnschrift","Segoe UI",sans-serif',
    body: 'Inter,"Segoe UI",system-ui,sans-serif',
    mono: '"JetBrains Mono","Cascadia Mono",Consolas,monospace'
  },
  {
    name: 'Minimal / Manrope',
    heading: 'Manrope,"Segoe UI Variable Display","Avenir Next","Segoe UI",sans-serif',
    body: 'Manrope,"Segoe UI",system-ui,sans-serif',
    mono: 'Consolas,"Cascadia Mono",monospace'
  },
  {
    name: 'Editorial / Georgia',
    heading: 'Georgia,"Iowan Old Style","Times New Roman",serif',
    body: 'Inter,"Segoe UI",system-ui,sans-serif',
    mono: '"Cascadia Mono",Consolas,monospace'
  }
];

function fontPairFor(seed, headingKind) {
  const byKind = headingKind === 'serif' ? [5, 2, 1] : headingKind === 'display' ? [0, 3, 1] : [4, 3, 0, 2];
  return FONT_PAIRS[byKind[parseInt(seed.slice(26, 28), 16) % byKind.length]];
}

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
  const pair = fontPairFor(seed, sk.heading);
  const typography = {
    body: pair.body,
    heading: pair.heading,
    mono: pair.mono,
    pairName: pair.name,
    scale: (1.0 + (parseInt(seed.slice(22, 24), 16) % 12) / 100).toFixed(2)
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
  const pair = fontPairFor(seed, sk.heading);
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
    typography: { body: pair.body, heading: pair.heading, mono: pair.mono, pairName: pair.name, scale: '1' },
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
  const heading = t.heading || FONT_PAIRS[0].heading;
  const body = t.body || FONT_PAIRS[0].body;
  const mono = t.mono || FONT_PAIRS[0].mono;
  const scale = t.scale || '1';
  const border = c.accentRule === 'border-left' ? `border-left:3px solid ${primary};padding-left:14px` :
    c.accentRule === 'underline' ? `border-bottom:2px solid ${accent};display:inline-block;padding-bottom:4px` :
    c.accentRule === 'pill' ? `display:inline-block;background:${primary};border-radius:999px;padding:3px 10px` :
    c.accentRule === 'dot' ? `border-bottom:1px dashed ${accent};display:inline-block;padding-bottom:4px` :
    c.accentRule === 'bar' ? `border-top:4px solid ${primary};padding-top:14px` : '';
  const eyebrowColor = c.accentRule === 'pill' ? '#fff' : `var(${v}pri)`;

  return `:root{${v}ink:${ink};${v}pri:${primary};${v}acc:${accent};${v}bg:${bg};${v}soft:${soft};${v}line:${line};${v}rad:${radius};${v}scale:${scale};${v}f:${body};${v}h:${heading};${v}m:${mono}}
*{box-sizing:border-box;margin:0;padding:0;overflow-wrap:anywhere}body{font:16px/1.65 var(${v}f);color:var(${v}ink);background:var(${v}bg);-webkit-font-smoothing:antialiased}a{color:inherit;text-decoration:none}img{max-width:100%;height:auto}
.${k}-wrap{${max};padding:0 28px}.${k}-top{background:var(${v}bg);border-bottom:1px solid var(${v}line)${c.header === 'sticky' ? ';position:sticky;top:0;z-index:10' : ''}}
.${k}-nav{display:flex;align-items:center;justify-content:space-between;gap:20px;min-height:70px;flex-wrap:wrap}
.${k}-side{background:var(${v}soft);border-bottom:2px solid var(${v}pri)}
.${k}-brand{font:800 1.3rem/1 var(${v}h);letter-spacing:-.02em}
.${k}-links{display:flex;align-items:center;gap:24px;font-size:.9rem;font-weight:600;flex-wrap:wrap}
.${k}-links>*{display:inline-flex;align-items:center;min-height:44px;white-space:nowrap}
.${k}-cta,.${k}-btn2{display:inline-block;border:1px solid ${primary};border-radius:${c.ctaShape === 'pill' ? '999px' : radius};padding:12px 22px;font:700 .9rem/1.2 var(${v}f);white-space:nowrap}
.${k}-cta{background:${c.ctaShape === 'outline' ? 'transparent' : primary};color:${c.ctaShape === 'outline' ? primary : '#fff'}}
.${k}-btn2{background:transparent;color:var(${v}pri)}
.${k}-hero{padding:76px 0 68px;background:${soft}}
.${k}-hero h1{font:800 clamp(2.4rem,4.2vw,3.6rem)/1.08 var(${v}h);letter-spacing:-.03em;margin-bottom:18px;max-width:22ch}
.${k}-hero p{font-size:1.1rem;color:#475569;max-width:64ch}
.${k}-eyebrow{font:700 .74rem/1.4 var(${v}m);letter-spacing:.14em;text-transform:uppercase;color:${eyebrowColor};margin-bottom:14px;${border}}
.${k}-sec{padding:60px 0;border-top:1px solid var(${v}line)}.${k}-sec h2{font:800 clamp(1.6rem,2.4vw,2.15rem)/1.18 var(${v}h);letter-spacing:-.025em;margin-bottom:20px}
.${k}-grid{display:grid;grid-template-columns:${c.columns};gap:${gap}}
.${k}-item{background:var(${v}bg);border:1px solid var(${v}line);border-radius:${radius};padding:24px;${shadow}}
.${k}-item h3{font:700 1.12rem/1.3 var(${v}h);margin-bottom:8px}.${k}-item p,.${k}-muted{color:#475569;font-size:.94rem}
.${k}-foot{border-top:1px solid var(${v}line);padding:24px 0;color:#64748b;font-size:.84rem;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
${detail ? `.${k}-crumbs{font:500 .8rem/1.4 var(${v}m);color:#64748b;padding:16px 0}.${k}-article{max-width:72ch}.${k}-article p{margin-bottom:16px}.${k}-article h2{margin:28px 0 12px}` : ''}
.${k}-form{display:grid;gap:12px;max-width:480px}
.${k}-form input,.${k}-form textarea{font:inherit;padding:12px 14px;border:1px solid var(${v}line);border-radius:${radius};background:#fff}
.${k}-act{display:flex;gap:12px;flex-wrap:wrap;margin-top:22px}.${k}-pts{display:flex;gap:16px;flex-wrap:wrap;margin-top:18px;font:600 .85rem/1.4 var(${v}m)}
.${k}-certs{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.${k}-certs span{border:1px solid var(${v}line);border-radius:999px;padding:4px 11px}
.${k}-certs span,.${k}-tag{font:700 .74rem/1.4 var(${v}m);color:var(${v}pri)}.${k}-drop{position:relative}.${k}-drop summary{cursor:pointer;list-style:none}
.${k}-menu{position:absolute;left:0;top:100%;z-index:5;min-width:180px;background:var(${v}bg);border:1px solid var(${v}line);border-radius:${radius};padding:8px;display:grid;gap:6px}.${k}-menu a{font-size:.84rem;white-space:nowrap}
.${k}-drop:last-of-type .${k}-menu{left:auto;right:0}
.${k}-faq details{border-top:1px solid var(${v}line);padding:12px 0}.${k}-faq summary{cursor:pointer;font-weight:700}.${k}-faq p{margin-top:8px}
@media(min-width:1024px){.${k}-nav,.${k}-links{flex-wrap:nowrap}}
@media(max-width:1023px){.${k}-nav{justify-content:flex-start;gap:10px}.${k}-links{gap:12px}.${k}-menu{position:static;margin-top:6px;min-width:0}.${k}-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:640px){.${k}-grid{grid-template-columns:1fr}.${k}-hero{padding:44px 0}.${k}-wrap{padding:0 18px}}
`;
}

module.exports = {
  SKELETONS, PALETTES, FONT_PAIRS, generateProfile, ensureProfile, getActiveProfile, listProfiles, ephemeralProfile,
  serializeProfile, renderProfileCss, profileStructureHash, hash
};
