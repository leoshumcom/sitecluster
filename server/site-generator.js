'use strict';

const { guessContentType } = require('./cloudflare');
const { getActiveProfile, ensureProfile, renderProfileCss } = require('./design');
const i18n = require('./i18n');

// 营销型首页需容纳分类菜单、Hero 双按钮与信任条、买家关注点、产品、场景、认证、FAQ 与询盘表单；
// 首页 13 KB / CSS 5 KB / 0 JS / 0 外部阻塞请求红线不变。
// 普通正文按 1500-2000 词放宽至 64 KB HTML；B2B 深度选型指南、参数对照页不设正文词数上限（仅保留 2 MB 内存安全上限）。
const HOME_HTML_BUDGET = 13312;
const DETAIL_HTML_BUDGET = 65536;
const DEEP_SAFETY_BUDGET = 2 * 1024 * 1024;
const CSS_BUDGET = 5120;

function isDeepPage(page, content = {}) {
  if (content.depth === 'deep' || page?.depth === 'deep' || page?.unlimited === true) return true;
  if (['pillar', 'product'].includes(page?.page_type)) return true;
  return /(\/guides\/|\/comparisons\/|\/specifications\/|comparison|selection-guide|specification|datasheet|buyer-guide)/i
    .test(String(page?.path || ''));
}

function budgetForPage(page, content = {}) {
  return isDeepPage(page, content) ? null : DETAIL_HTML_BUDGET;
}

function parseContent(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mergeConfig(templateConfig = {}, siteConfig = {}, site = {}) {
  const cfg = {
    ...templateConfig,
    ...siteConfig,
    contact: { ...(templateConfig.contact || {}), ...(siteConfig.contact || {}) },
    seo: {
      ...(templateConfig.seo || {}),
      ...(siteConfig.seo || {}),
      title: siteConfig.seo?.title || templateConfig.seo?.title || site.name
    }
  };
  cfg.brand = cfg.brand || site.name;
  cfg.siteName = cfg.siteName || cfg.brand;
  cfg.domain = site.domain;
  const rawLang = site.lang || siteConfig.lang || templateConfig.lang;
  cfg.langCode = i18n.normalizeLang(rawLang) || i18n.legacyLang(rawLang) || 'en';
  const info = i18n.langInfo(cfg.langCode);
  cfg.lang = info.htmlLang;
  cfg.ogLocale = info.ogLocale;
  cfg.dir = info.dir;
  // 非英语站点：UI 外壳按语种本地化；模板自带的行业营销文案优先保留，
  // 仅在模板与站点都未提供时使用通用本地化回退文案。
  if (cfg.langCode !== 'en' && cfg.langCode !== 'zh') {
    const copy = i18n.localizedTemplateCopy(cfg.langCode);
    if (copy) {
      cfg.tagline = siteConfig.tagline || templateConfig.tagline || copy.tagline;
      cfg.heroTitle = siteConfig.heroTitle || templateConfig.heroTitle || copy.heroTitle;
      cfg.heroSubtitle = siteConfig.heroSubtitle || templateConfig.heroSubtitle || copy.heroSubtitle;
      cfg.about = siteConfig.about || templateConfig.about || copy.about;
      cfg.features = siteConfig.features || templateConfig.features || copy.features;
      cfg.stats = siteConfig.stats || templateConfig.stats || copy.stats;
      cfg.seo = {
        ...cfg.seo,
        title: siteConfig.seo?.title || templateConfig.seo?.title || copy.seoTitle,
        description: siteConfig.seo?.description || templateConfig.seo?.description || copy.seoDescription
      };
      if (!siteConfig.products && !templateConfig.products) {
        const d = i18n.dictFor(cfg.langCode);
        cfg.products = [
          { name: d.products, desc: '' },
          { name: d.features, desc: '' },
          { name: d.contact, desc: '' }
        ];
      }
    }
  }
  return cfg;
}

function L(cfg) {
  return i18n.dictFor(cfg.langCode || i18n.legacyLang(cfg.lang) || 'en');
}

function pagePathHref(path) {
  const p = String(path || '/').replace(/\\/g, '/');
  return p.startsWith('/') ? p : '/' + p;
}

function renderNavLinks(cfg, dict, k, c) {
  const groups = Array.isArray(cfg.nav) && cfg.nav.length
    ? cfg.nav
    : (c.navItems || ['products', 'about', 'contact']).map((key) => ({
      label: dict[key] || key,
      href: key === 'products' ? '#products' : key === 'about' ? '#about' : '#contact'
    }));
  return groups.map((g) => {
    const label = esc(typeof g === 'string' ? g : (g.label || ''));
    const href = typeof g === 'string' ? '#contact' : (g.href || '#contact');
    const items = typeof g === 'object' ? g.items : null;
    if (Array.isArray(items) && items.length) {
      return `<details class="${k}-drop"><summary>${label}</summary><div class="${k}-menu">${items.slice(0, 3).map((it) => {
        const l = typeof it === 'string' ? it : (it.label || '');
        const h = typeof it === 'string' ? href : (it.href || href);
        return `<a href="${esc(h)}">${esc(l)}</a>`;
      }).join('')}</div></details>`;
    }
    return `<a href="${esc(href)}">${label}</a>`;
  }).join('');
}

function renderNav(profile, cfg, dict, k) {
  const c = profile.components || {};
  const links = renderNavLinks(cfg, dict, k, c);
  const brand = `<a class="${k}-brand" href="/">${esc(cfg.siteName || cfg.brand)}</a>`;
  const cta = `<a class="${k}-cta" href="#contact">${esc(cfg.cta?.primary || dict.getQuote)}</a>`;
  if (c.nav === 'sidebar') {
    return `<aside class="${k}-side"><div class="${k}-wrap ${k}-nav">${brand}<nav class="${k}-links">${links}</nav>${cta}</div></aside>`;
  }
  if (c.nav === 'masthead') {
    return `<header class="${k}-top"><div class="${k}-wrap" style="padding:16px 0">${brand}<div class="${k}-eyebrow" style="margin:8px 0 0">${esc(cfg.tagline || '')}</div></div></header><div class="${k}-top" style="padding:10px 0"><div class="${k}-wrap ${k}-nav" style="min-height:0"><nav class="${k}-links">${links}</nav>${cta}</div></div>`;
  }
  if (c.nav === 'centered') {
    return `<header class="${k}-top"><div class="${k}-wrap ${k}-nav">${brand}<nav class="${k}-links">${links}</nav>${cta}</div></header>`;
  }
  if (c.nav === 'utility-topbar') {
    return `<div class="${k}-top" style="position:static;background:var(--${k}-ink);color:#fff;font-size:.78rem;padding:6px 0"><div class="${k}-wrap" style="display:flex;justify-content:space-between">${esc(cfg.contact?.email || '')}<span>${esc(dict.heroBadge)}</span></div></div><header class="${k}-top"><div class="${k}-wrap ${k}-nav">${brand}<nav class="${k}-links">${links}</nav>${cta}</div></header>`;
  }
  if (c.nav === 'floating') {
    return `<header class="${k}-top" style="border:0;background:transparent"><div class="${k}-wrap"><div class="${k}-nav" style="background:var(--${k}-bg);border:1px solid var(--${k}-line);border-radius:var(--${k}-rad);padding:8px 16px;margin-top:12px">${brand}<nav class="${k}-links">${links}</nav>${cta}</div></div></header>`;
  }
  return `<header class="${k}-top"><div class="${k}-wrap ${k}-nav">${brand}<nav class="${k}-links">${links}</nav>${cta}</div></header>`;
}

function renderForm(cfg, dict, profile, pagePath, leadEndpoint) {
  const k = profile.components.classPrefix;
  const c = cfg.contact || {};
  // 禁止静默回退 mailto:：未配置 lead_endpoint 时指向控制台线索采集端点，并需在真实部署前完成配置校验
  const endpoint = String(leadEndpoint || '').trim();
  const action = endpoint && !endpoint.startsWith('mailto:') ? esc(endpoint) : '/api/leads/capture';
  return `<form class="${k}-form" action="${action}" method="post">
<input type="hidden" name="domain" value="${esc(cfg.domain)}"><input type="hidden" name="page_path" value="${esc(pagePath)}"><input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
<input name="company" required placeholder="${esc(dict.company)}"><input name="name" placeholder="${esc(dict.name)}"><input name="email" type="email" required placeholder="${esc(dict.email)}"><input name="phone" placeholder="${esc(dict.phone)}"><textarea name="message" rows="3" placeholder="${esc(dict.requirement)}"></textarea>
<button class="${k}-cta" type="submit">${esc(dict.submit)}</button></form>`;
}

function renderFooter(cfg, dict, profile, hasEvidence = false) {
  const k = profile.components.classPrefix;
  const right = hasEvidence ? `<a href="/evidence">${esc(dict.evidence)}</a>` : esc(cfg.domain);
  return `<footer class="${k}-foot"><div class="${k}-wrap" style="display:flex;justify-content:space-between;gap:12px;width:100%;flex-wrap:wrap"><span>&copy; ${new Date().getFullYear()} ${esc(cfg.siteName || cfg.brand)}. ${esc(dict.rights)}.</span><span>${right}</span></div></footer>`;
}

function renderEntityBlock(entity, dict, k) {
  const rows = [
    [dict.legalName, entity.legal_name],
    [dict.registration, entity.registration_no],
    [dict.plant, entity.address],
    [dict.phone, entity.phone],
    [dict.email, entity.email],
    [dict.certifications, Array.isArray(entity.cert_numbers) ? entity.cert_numbers.join(', ') : '']
  ].filter(([, v]) => v);
  if (!rows.length) return '';
  return `<section class="${k}-sec"><div class="${k}-wrap"><h2>${esc(dict.legalName)}</h2><table style="width:100%;border-collapse:collapse">${rows.map(([label, value]) => `<tr><th style="text-align:left;padding:7px;border-bottom:1px solid var(--${k}-line)">${esc(label)}</th><td style="padding:7px;border-bottom:1px solid var(--${k}-line)">${esc(value)}</td></tr>`).join('')}</table></div></section>`;
}

function renderEvidencePage(profile, cfg, ctx) {
  const k = profile.components.classPrefix;
  const dict = L(cfg);
  const item = ctx.evidenceItem;
  const entity = ctx.evidenceBundle?.entity || {};
  const crumbs = profile.components.showBreadcrumb
    ? `<nav class="${k}-crumbs"><div class="${k}-wrap"><a href="/">${esc(dict.home)}</a> / <a href="/evidence">${esc(dict.evidence)}</a> / ${esc(item.title)}</div></nav>` : '';
  const facts = Array.isArray(item.facts) ? item.facts : [];
  const factsHtml = facts.length
    ? `<h2>${esc(dict.facts)}</h2><table style="width:100%;border-collapse:collapse;margin:16px 0">${facts.map((f) => `<tr><th style="text-align:left;padding:8px;border-bottom:1px solid var(--${k}-line)">${esc(f.label)}</th><td style="padding:8px;border-bottom:1px solid var(--${k}-line)">${esc(f.value)}</td><td style="padding:8px;border-bottom:1px solid var(--${k}-line);color:var(--${k}-muted)">${esc(f.source || '')}</td></tr>`).join('')}</table>`
    : '';
  const bodyHtml = String(item.body || '').split(/\n\s*\n/).filter(Boolean)
    .map((p) => `<p>${esc(p.trim())}</p>`).join('');
  const certs = Array.isArray(entity.cert_numbers) ? entity.cert_numbers : [];
  const certHtml = (item.kind === 'certification' && certs.length)
    ? `<h2>${esc(dict.certifications)}</h2><ul>${certs.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '';
  const main = `<article class="${k}-wrap ${k}-article"><div class="${k}-eyebrow">${esc(dict[item.kind] || dict.evidence)}</div><h1>${esc(item.title)}</h1><p class="${k}-muted" style="margin-bottom:20px">${esc(item.summary || '')}</p>${factsHtml}${certHtml}${bodyHtml}</article>${renderEntityBlock(entity, dict, k)}<section class="${k}-sec" id="contact"><div class="${k}-wrap"><h2>${esc(dict.inquiryTitle)}</h2>${renderForm(cfg, dict, profile, ctx.pagePath, ctx.leadEndpoint)}</div></section>`;
  return `${renderNav(profile, cfg, dict, k)}${crumbs}<main>${main}</main>${renderFooter(cfg, dict, profile, true)}`;
}

function renderEvidenceIndex(profile, cfg, ctx) {
  const k = profile.components.classPrefix;
  const dict = L(cfg);
  const items = (ctx.evidenceBundle?.items || []).filter((i) => !ctx.indexKind || i.kind === ctx.indexKind);
  const list = items.map((i) => `<li><a href="${esc(ctx.evidenceLinks?.get(i.id) || '/evidence')}">${esc(dict[i.kind] || dict.evidence)} — ${esc(i.title)}</a></li>`).join('');
  const main = `<article class="${k}-wrap ${k}-article"><div class="${k}-eyebrow">${esc(dict.evidence)}</div><h1>${esc(dict.evidence)}</h1><ul>${list}</ul></article>${renderEntityBlock(ctx.evidenceBundle?.entity || {}, dict, k)}`;
  return `${renderNav(profile, cfg, dict, k)}<main>${main}</main>${renderFooter(cfg, dict, profile, true)}`;
}

function cardsHtml(items, k, limit = 4) {
  return (items || []).slice(0, limit).map((it) => {
    const title = it.title || it.name || '';
    const text = it.text || it.desc || it.description || it.summary || '';
    const tag = it.badge ? `<div class="${k}-tag">${esc(it.badge)}</div>` : '';
    const meta = it.spec || it.moq ? `<p class="${k}-muted" style="font-size:.82rem;margin-top:6px">${esc([it.spec, it.moq].filter(Boolean).join(' · '))}</p>` : '';
    return `<div class="${k}-item">${tag}<h3>${esc(title)}</h3><p>${esc(String(text).slice(0, 130))}</p>${meta}</div>`;
  }).join('');
}

function renderSection(key, cfg, dict, profile, ctx) {
  const k = profile.components.classPrefix;
  const c = cfg.contact || {};
  if (key === 'hero') {
    const heroTitle = ctx.page?.title || cfg.heroTitle || cfg.brand;
    const heroSub = ctx.page?.meta_description || cfg.heroSubtitle || cfg.tagline || '';
    const isCenter = profile.skeleton === 'minimal' || profile.skeleton === 'magazine';
    const align = isCenter ? 'text-align:center;margin:0 auto' : '';
    const primary = cfg.heroPrimary?.label || cfg.cta?.primary || dict.getQuote;
    const primaryHref = cfg.heroPrimary?.href || '#contact';
    const secondary = cfg.heroSecondary?.label || dict.getCatalog;
    const secondaryHref = cfg.heroSecondary?.href || '#products';
    const points = (cfg.heroPoints || []).slice(0, 3).map((p) => `<span>&#10003; ${esc(p)}</span>`).join('');
    const certs = (cfg.certs || []).slice(0, 4).map((x) => `<span>${esc(x)}</span>`).join('');
    return `<section class="${k}-hero"><div class="${k}-wrap" style="${align}">
<div class="${k}-eyebrow">${esc(cfg.heroBadge || dict.heroBadge)}</div><h1>${esc(heroTitle)}</h1><p>${esc(heroSub)}</p>
<div class="${k}-act"><a class="${k}-cta" href="${esc(primaryHref)}">${esc(primary)}</a><a class="${k}-btn2" href="${esc(secondaryHref)}">${esc(secondary)}</a></div>
${points ? `<div class="${k}-pts" style="${isCenter ? 'justify-content:center' : ''}">${points}</div>` : ''}
${certs ? `<div class="${k}-certs" style="${isCenter ? 'justify-content:center' : ''}">${certs}</div>` : ''}
</div></section>`;
  }
  if (key === 'stats') {
    const items = (cfg.stats || []).slice(0, 4).map((s) => `<div class="${k}-item"><strong style="font-size:1.5rem;color:var(--${k}-pri)">${esc(s.value)}</strong><div class="${k}-muted">${esc(s.label)}</div></div>`).join('');
    return items ? `<section class="${k}-sec" id="stats"><div class="${k}-wrap ${k}-grid">${items}</div></section>` : '';
  }
  if (key === 'concerns') {
    const cards = cardsHtml(cfg.concerns, k, 3);
    return cards ? `<section class="${k}-sec" id="concerns"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.concerns)}</div><div class="${k}-grid">${cards}</div></div></section>` : '';
  }
  if (key === 'products') {
    const source = (ctx.siteProducts?.length ? ctx.siteProducts : (ctx.relatedProducts?.length ? ctx.relatedProducts : cfg.products)) || [];
    if (!source.length) return '';
    const cards = source.slice(0, 3).map((p, idx) => {
      const img = ctx.productImageMap?.get(p.id)?.[0];
      const imgHtml = img
        ? `<img src="/${esc(img.rel_path)}" width="${Number(img.width) || 800}" height="${Number(img.height) || 800}" alt="${esc(img.alt || p.title)}" loading="${idx === 0 ? 'eager' : 'lazy'}"${idx === 0 ? ' fetchpriority="high"' : ''} style="width:100%;height:auto;aspect-ratio:${Number(img.width) || 800}/${Number(img.height) || 800};object-fit:cover;border-radius:var(--${k}-rad);margin-bottom:10px">`
        : '';
      const desc = String(p.desc || p.description || p.summary || '').slice(0, 100);
      const tag = p.badge || p.cert ? `<div class="${k}-tag">${esc(p.badge || p.cert)}</div>` : '';
      const meta = p.spec || p.moq ? `<p class="${k}-muted" style="font-size:.82rem;margin-top:6px">${esc([p.spec, p.moq].filter(Boolean).join(' · '))}</p>` : '';
      const cta = p.href
        ? `<p style="margin-top:8px"><a href="${esc(p.href)}" style="font-weight:650">${esc(dict.viewMore)} &rarr;</a></p>`
        : `<p style="margin-top:8px"><a href="#contact" style="font-weight:650;color:var(--${k}-pri)">${esc(dict.getQuote)} &rarr;</a></p>`;
      return `<div class="${k}-item">${imgHtml}${tag}<h3>${esc(p.name || p.title || p.sku)}</h3><p>${esc(desc)}</p>${meta}${cta}</div>`;
    }).join('');
    return `<section class="${k}-sec" id="products"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.products)}</div><div class="${k}-grid">${cards}</div></div></section>`;
  }
  if (key === 'useCases') {
    const cards = cardsHtml(cfg.useCases, k, 3);
    return cards ? `<section class="${k}-sec" id="use-cases"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.useCases)}</div><div class="${k}-grid">${cards}</div></div></section>` : '';
  }
  if (key === 'proof') {
    const cards = cardsHtml(cfg.proof, k, 2);
    return cards ? `<section class="${k}-sec" id="proof"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.proof)}</div><div class="${k}-grid">${cards}</div></div></section>` : '';
  }
  if (key === 'faq') {
    const faqs = (cfg.faq || []).slice(0, 2).map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
    return faqs ? `<section class="${k}-sec" id="faq"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.faq)}</div><div class="${k}-faq">${faqs}</div></div></section>` : '';
  }
  if (key === 'features') {
    const items = (cfg.features || []).slice(0, 6).map((f) => `<div class="${k}-item">${esc(f)}</div>`).join('');
    return items ? `<section class="${k}-sec" id="features"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.features)}</div><div class="${k}-grid">${items}</div></div></section>` : '';
  }
  if (key === 'about') {
    return cfg.about || cfg.tagline ? `<section class="${k}-sec" id="about"><div class="${k}-wrap ${k}-article"><div class="${k}-eyebrow">${esc(dict.about)}</div><p class="${k}-muted">${esc(cfg.about || cfg.tagline)}</p></div></section>` : '';
  }
  if (key === 'contact') {
    return `<section class="${k}-sec" id="contact"><div class="${k}-wrap"><div class="${k}-eyebrow">${esc(dict.contact)}</div><h2>${esc(cfg.cta?.title || dict.inquiryTitle)}</h2><p class="${k}-muted" style="margin:8px 0 16px">${esc(cfg.cta?.desc || dict.inquiryDesc)} · ${esc(c.responseTime || dict.replyIn)}</p>${renderForm(cfg, dict, profile, ctx.pagePath, ctx.leadEndpoint)}</div></section>`;
  }
  return '';
}

function renderHome(profile, cfg, ctx) {
  const k = profile.components.classPrefix;
  const dict = L(cfg);
  const order = profile.components.sectionOrder || ['hero', 'stats', 'products', 'features', 'about', 'contact'];
  const body = order.map((key) => renderSection(key, cfg, dict, profile, ctx)).join('');
  return `${renderNav(profile, cfg, dict, k)}<main>${body}</main>${renderFooter(cfg, dict, profile, Boolean(ctx.evidencePaths?.length))}`;
}

function renderDetailPage(profile, cfg, ctx) {
  const k = profile.components.classPrefix;
  const dict = L(cfg);
  const page = ctx.page || {};
  const content = parseContent(page.content_json);
  const blocks = Array.isArray(content.blocks) ? content.blocks : [];
  const faqs = Array.isArray(content.faqs) ? content.faqs : [];
  const links = Array.isArray(content.links) ? content.links : [];
  const crumbs = profile.components.showBreadcrumb
    ? `<nav class="${k}-crumbs"><div class="${k}-wrap"><a href="/">${esc(dict.home)}</a> / ${esc(page.title || '')}</div></nav>` : '';
  const paragraphs = blocks.map((b) => typeof b === 'string' ? `<p>${esc(b)}</p>` : `<h2>${esc(b.h || '')}</h2><p>${esc(b.p || '')}</p>`).join('');
  const product = page.product_id && ctx.productById ? ctx.productById.get(page.product_id) : null;
  const pimgs = page.product_id && ctx.productImageMap ? (ctx.productImageMap.get(page.product_id) || []) : [];
  const productHtml = product ? [
    pimgs.length ? `<div class="${k}-grid" style="margin-bottom:20px">${pimgs.map((img) => `<img src="/${esc(img.rel_path)}" width="${Number(img.width) || 800}" height="${Number(img.height) || 800}" alt="${esc(img.alt || product.title)}" loading="lazy" style="width:100%;height:auto;aspect-ratio:${Number(img.width) || 800}/${Number(img.height) || 800};object-fit:cover;border-radius:var(--${k}-rad)">`).join('')}</div>` : '',
    product.summary ? `<p>${esc(String(product.summary).slice(0, 900))}</p>` : '',
    Object.keys(product.specs || {}).length ? `<h2>${esc(dict.specifications)}</h2><table style="width:100%;border-collapse:collapse;margin:16px 0">${Object.entries(product.specs).slice(0, 20).map(([kk, vv]) => `<tr><th style="text-align:left;padding:8px;border-bottom:1px solid var(--${k}-line)">${esc(kk)}</th><td style="padding:8px;border-bottom:1px solid var(--${k}-line)">${esc(vv)}</td></tr>`).join('')}</table>` : '',
    (product.applications || []).length ? `<h2>${esc(dict.applications)}</h2><ul>${product.applications.slice(0, 8).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''
  ].join('') : '';
  const faqHtml = faqs.length ? `<section class="${k}-faq"><h2>${esc(dict.faq)}</h2>${faqs.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</section>` : '';
  const linkHtml = links.length ? `<section class="${k}-sec"><h2>${esc(dict.related)}</h2><div class="${k}-grid">${links.slice(0, 8).map((l) => `<div class="${k}-item"><a href="${esc(pagePathHref(l.path))}" style="font-weight:650;color:var(--${k}-pri)">${esc(l.anchor || l.title || l.path)}</a></div>`).join('')}</div></section>` : '';
  const part = Number(content.part) || 1;
  const partCount = Number(content.partCount) || 1;
  const basePath = String(content.partBasePath || ctx.pagePath || '/');
  const pageAt = (n) => n === 1 ? basePath : basePath.replace(/(\.html?)$/i, `-${n}$1`) || `${basePath}-${n}`;
  const pager = partCount > 1
    ? `<nav class="${k}-crumbs"><div class="${k}-wrap">${part}/${partCount} ${part > 1 ? `<a href="${esc(pagePathHref(pageAt(part - 1)))}">&larr; Prev</a>` : ''} ${part < partCount ? `<a href="${esc(pagePathHref(pageAt(part + 1)))}">Next &rarr;</a>` : ''}</div></nav>`
    : '';
  // 宽屏布局：产品图与规格表铺满 1400-1600px 栅格，长文仍保持 72ch 易读宽度
  const body = `<article class="${k}-wrap"><div class="${k}-article"><div class="${k}-eyebrow">${esc(page.page_type || 'article')}</div><h1>${esc(page.title || cfg.brand)}</h1><p class="${k}-muted" style="margin-bottom:24px">${esc(page.meta_description || '')}</p></div>${productHtml}<div class="${k}-article">${paragraphs}${faqHtml}</div></article>${linkHtml}<section class="${k}-sec" id="contact"><div class="${k}-wrap"><h2>${esc(dict.inquiryTitle)}</h2>${renderForm(cfg, dict, profile, ctx.pagePath, ctx.leadEndpoint)}</div></section>`;
  return `${renderNav(profile, cfg, dict, k)}${crumbs}${pager}<main>${body}</main>${renderFooter(cfg, dict, profile, Boolean(ctx.evidencePaths?.length))}`;
}

function schemaForPage(profile, cfg, page, canonical, ctxProduct = null, ctxEvidence = null) {
  const base = { '@context': 'https://schema.org' };
  const c = cfg.contact || {};
  const ent = ctxEvidence?.entity || {};
  const org = {
    '@type': 'Organization',
    name: cfg.siteName || cfg.brand,
    legalName: ent.legal_name || undefined,
    identifier: ent.registration_no || undefined,
    url: `https://${cfg.domain}/`,
    email: ent.email || c.email || undefined,
    telephone: ent.phone || c.phone || undefined,
    address: ent.address ? { '@type': 'PostalAddress', streetAddress: ent.address } : undefined
  };
  if (ctxEvidence && ctxEvidence.item) {
    const item = ctxEvidence.item;
    const pageType = item.kind === 'author' ? 'ProfilePage' : 'AboutPage';
    return {
      ...base,
      '@graph': [
        org,
        { '@type': pageType, name: item.title, description: item.summary || '', url: canonical,
          ...(item.kind === 'author' ? { mainEntity: { '@type': 'Person', name: item.title, jobTitle: item.meta?.role || '' } } : {}) },
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: L(cfg).home, item: `https://${cfg.domain}/` },
          { '@type': 'ListItem', position: 2, name: L(cfg).evidence, item: `https://${cfg.domain}/evidence` },
          { '@type': 'ListItem', position: 3, name: item.title, item: canonical }
        ] }
      ]
    };
  }
  if (!page || page.page_type === 'home') return {
    ...base,
    '@graph': [
      {
        '@type': 'WebSite',
        name: cfg.siteName || cfg.brand,
        url: `https://${cfg.domain}/`
      },
      org
    ]
  };
  const type = page.page_type;
  const specific = type === 'product'
    ? {
        '@type': 'Product', name: page.title, description: page.meta_description,
        sku: page.product_id || undefined,
        brand: { '@type': 'Brand', name: cfg.brand },
        ...(ctxProduct ? { additionalProperty: Object.entries(ctxProduct.specs || {}).slice(0, 20).map(([name, value]) => ({ '@type': 'PropertyValue', name, value })) } : {})
      }
    : type === 'faq'
      ? { '@type': 'FAQPage', mainEntity: (parseContent(page.content_json).faqs || []).map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }
      : { '@type': type === 'article' ? 'Article' : 'WebPage', headline: page.title, description: page.meta_description, dateModified: page.updated_at };
  return {
    ...base,
    '@graph': [
      org,
      specific,
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: L(cfg).home, item: `https://${cfg.domain}/` },
        { '@type': 'ListItem', position: 2, name: page.title, item: canonical }
      ] }
    ]
  };
}

function renderPageHtml(profile, cfg, ctx) {
  const page = ctx.page || null;
  const evItem = ctx.evidenceItem || null;
  const title = evItem?.title || (ctx.evidenceIndex ? L(cfg).evidence : null) || page?.title || cfg.seo?.title || cfg.brand;
  const desc = evItem?.summary || (ctx.evidenceIndex ? L(cfg).legalName : null) || page?.meta_description || cfg.seo?.description || cfg.tagline || '';
  const canonical = `https://${cfg.domain}${ctx.pagePath}`;
  const css = renderProfileCss(profile, { detail: Boolean(page || evItem || ctx.evidenceIndex) });
  const body = evItem
    ? renderEvidencePage(profile, cfg, ctx)
    : ctx.evidenceIndex
      ? renderEvidenceIndex(profile, cfg, ctx)
      : page ? renderDetailPage(profile, cfg, ctx) : renderHome(profile, cfg, ctx);
  const schema = JSON.stringify(schemaForPage(
    profile, cfg, evItem || ctx.evidenceIndex ? null : page, canonical,
    page?.product_id ? ctx.productById?.get(page.product_id) : null,
    evItem ? { item: evItem, entity: ctx.evidenceBundle?.entity || {} } : null
  ));
  const head = `<!DOCTYPE html><html lang="${cfg.lang}" dir="${cfg.dir || 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta property="og:site_name" content="${esc(cfg.siteName || cfg.brand)}"><meta property="og:locale" content="${esc(cfg.ogLocale || 'en_US')}"><link rel="canonical" href="${esc(canonical)}"><style>${css}</style><script type="application/ld+json">${schema}</script></head>`;
  return `${head}<body>${body}</body></html>`;
}

// 长内容在不突破 DETAIL_HTML_BUDGET 红线的前提下自动拆分多页，并保留分页导航与 canonical
function splitPageParts(page, profile, cfg, baseCtx) {
  const content = parseContent(page.content_json);
  const blocks = Array.isArray(content.blocks) ? content.blocks : [];
  if (!blocks.length) return [page];
  const budget = budgetForPage(page, content);
  if (budget === null) return [page]; // 深度指南/参数对照页不因正文长度拆页或截断
  const renderWith = (partBlocks, meta) => {
    const virtual = {
      ...page,
      content_json: JSON.stringify({ ...content, ...meta, blocks: partBlocks, faqs: [], links: [] })
    };
    return renderPageHtml(profile, cfg, { ...baseCtx, page: virtual, pagePath: meta.partBasePath || page.path });
  };
  const fits = (partBlocks) => Buffer.byteLength(renderWith(partBlocks, {})) <= budget;
  if (fits(blocks)) return [page];

  const chunks = [];
  let cur = [];
  for (const b of blocks) {
    if (fits([...cur, b])) { cur.push(b); continue; }
    if (cur.length) { chunks.push(cur); cur = []; }
    let trimmed = typeof b === 'string' ? b : { ...b, p: String(b.p || '') };
    while (String(typeof trimmed === 'string' ? trimmed : trimmed.p).length > 80
      && !fits([trimmed])) {
      trimmed = typeof trimmed === 'string'
        ? trimmed.slice(0, Math.floor(trimmed.length * 0.8))
        : { ...trimmed, p: trimmed.p.slice(0, Math.floor(trimmed.p.length * 0.8)) };
    }
    cur.push(trimmed);
  }
  if (cur.length) chunks.push(cur);
  const partBasePath = pagePathHref(page.path);
  return chunks.map((chunk, i) => ({
    ...page,
    path: i === 0 ? page.path : pageAtPath(partBasePath, i + 1),
    content_json: JSON.stringify({
      ...content,
      blocks: chunk,
      faqs: i === chunks.length - 1 ? content.faqs : [],
      links: i === chunks.length - 1 ? content.links : [],
      part: i + 1,
      partCount: chunks.length,
      partBasePath
    })
  }));
}

function pageAtPath(basePath, n) {
  return basePath.replace(/(\.html?)$/i, `-${n}$1`) || `${basePath}-${n}`;
}

function sitemapsFromPaths(domain, paths) {
  const shards = [];
  const perShard = 1000;
  for (let i = 0; i < paths.length; i += perShard) {
    const slice = paths.slice(i, i + perShard);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      slice.map((p) => `  <url><loc>https://${domain}${pagePathHref(p)}</loc></url>`).join('\n') + `\n</urlset>\n`;
    shards.push({ path: `sitemap-${shards.length + 1}.xml`, content: xml, contentType: guessContentType('sitemap.xml') });
  }
  const index = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    shards.map((s) => `  <sitemap><loc>https://${domain}/${s.path}</loc></sitemap>`).join('\n') + `\n</sitemapindex>\n`;
  return [{ path: 'sitemap.xml', content: index, contentType: guessContentType('sitemap.xml') }, ...shards];
}

/**
 * 统一入口：站点地图驱动的多页静态站生成。
 * 兼容旧调用（无 pages 参数时生成单页，仍使用独立 design profile）。
 */
function generateSiteFiles(templateConfig, siteConfig, site, options = {}) {
  const cfg = mergeConfig(templateConfig, siteConfig, site);
  const profile = options.profile || (site?.id ? (getActiveProfile(site.id) || ensureProfile(site)) : ensureProfile(site));
  const pages = (options.pages || []).filter((p) => ['approved', 'published'].includes(p.status));
  const leadEndpoint = options.leadEndpoint || getSettingValue('lead_endpoint', '');
  const files = [];
  const metrics = [];
  const { siteImageAssets, siteImageMap } = require('./image-recipes');
  const { siteProducts: loadProductsForSite } = require('./products');
  const evidence = require('./evidence');
  const pList = options.siteProducts || (site?.id ? loadProductsForSite(site.id) : []);
  const productImageMap = site?.id ? siteImageMap(site.id) : new Map();
  const productById = new Map(pList.map((p) => [p.id, p]));
  if (site?.id) files.push(...siteImageAssets(site.id));

  // E-E-A-T 证据页路由：单条直接落在 /<kind>，多条落在 /<kind> 与 /<kind>/<slug>
  const evidenceBundle = site?.id ? evidence.evidenceBundle(site.id) : { entity: {}, items: [], byKind: {} };
  const evidenceLinks = new Map();
  const evidenceRoutes = new Map();
  if (evidenceBundle.items.length) {
    evidenceRoutes.set('/evidence', { index: true });
    for (const kind of evidence.KIND_KEYS) {
      const items = evidenceBundle.byKind[kind] || [];
      if (!items.length) continue;
      const base = evidence.KINDS[kind].path;
      if (items.length === 1) {
        evidenceLinks.set(items[0].id, base);
        evidenceRoutes.set(base, { item: items[0] });
      } else {
        evidenceRoutes.set(base, { indexKind: kind });
        for (const item of items) {
          const p = `${base}/${item.slug}`;
          evidenceLinks.set(item.id, p);
          evidenceRoutes.set(p, { item });
        }
      }
    }
  }
  const evidencePaths = [...evidenceRoutes.keys()];

  const baseCtx = {
    profile,
    cfg,
    leadEndpoint,
    evidenceBundle,
    evidenceLinks,
    evidencePaths,
    siteProducts: pList,
    productImageMap,
    productById
  };
  const productPageByProduct = new Map(pages.filter((p) => p.product_id && p.page_type === 'product').map((p) => [p.product_id, pagePathHref(p.path)]));
  const homeCtx = {
    ...baseCtx,
    page: null,
    pagePath: '/',
    productImageMap,
    productById,
    siteProducts: pList.map((p) => ({ ...p, href: productPageByProduct.get(p.id) || '' })),
    relatedProducts: pages.filter((p) => p.page_type === 'product').slice(0, 2).map((p) => ({
      name: p.title.slice(0, 64), desc: (p.meta_description || '').slice(0, 60), path: p.path
    }))
  };
  const homeHtml = renderPageHtml(profile, cfg, homeCtx);
  files.push({ path: 'index.html', content: homeHtml, contentType: guessContentType('index.html') });
  metrics.push({ path: '/', bytes: Buffer.byteLength(homeHtml), cssBytes: Buffer.byteLength(renderProfileCss(profile)), jsBytes: 0 });

  const contentPaths = [];
  for (const p of pages) {
    if (pagePathHref(p.path) === '/') continue;
    for (const part of splitPageParts(p, profile, cfg, homeCtx)) {
      const pagePath = pagePathHref(part.path);
      const html = renderPageHtml(profile, cfg, { ...homeCtx, page: part, pagePath });
      const filePath = pagePath.replace(/^\//, '').replace(/\/$/, '') || 'index.html';
      const finalPath = /\.(html?|xml|txt)$/i.test(filePath) ? filePath : `${filePath}/index.html`;
      files.push({ path: finalPath, content: html, contentType: guessContentType(finalPath) });
      metrics.push({ path: pagePath, bytes: Buffer.byteLength(html), cssBytes: Buffer.byteLength(renderProfileCss(profile)), jsBytes: 0, budget: budgetForPage(part, parseContent(part.content_json)) });
      contentPaths.push(pagePath);
    }
  }

  for (const [evPath, route] of evidenceRoutes) {
    const html = renderPageHtml(profile, cfg, {
      ...baseCtx,
      page: null,
      pagePath: evPath,
      evidenceIndex: Boolean(route.index || route.indexKind),
      indexKind: route.indexKind || null,
      evidenceItem: route.item || null
    });
    const filePath = evPath.replace(/^\//, '').replace(/\/$/, '') + '/index.html';
    files.push({ path: filePath, content: html, contentType: guessContentType('index.html') });
    metrics.push({ path: evPath, bytes: Buffer.byteLength(html), cssBytes: Buffer.byteLength(renderProfileCss(profile)), jsBytes: 0 });
  }

  const paths = ['/', ...contentPaths, ...evidencePaths];
  files.push(...sitemapsFromPaths(cfg.domain, paths));
  files.push({ path: 'robots.txt', content: `User-agent: *\nAllow: /\nSitemap: https://${cfg.domain}/sitemap.xml\n`, contentType: guessContentType('robots.txt') });
  const redirectMod = require('./redirects');
  const redirectRows = site?.id ? redirectMod.listRedirects(site.id, cfg.domain) : [];
  const redirects = redirectMod.buildRedirectsFile(redirectRows);
  files.push({ path: '404.html', content: redirectMod.render404Html(cfg, renderProfileCss(profile)), contentType: guessContentType('404.html') });

  const headers = `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n`;
  const audit = auditFiles(files, metrics, profile);
  return { cfg, profile, files, headers, redirects, metrics, audit };
}

function getSettingValue(key, fallback = '') {
  try {
    const { get } = require('./db');
    return get('SELECT value FROM settings WHERE key=?', [key])?.value || fallback;
  } catch { return fallback; }
}

function auditFiles(files, metrics, profile) {
  const cssBytes = Buffer.byteLength(renderProfileCss(profile));
  const home = metrics.find((m) => m.path === '/') || { bytes: 0 };
  const htmlFiles = files.filter((f) => f.path.endsWith('.html'));
  const violations = [];
  if (home.bytes > HOME_HTML_BUDGET) violations.push(`首页 HTML ${home.bytes} B 超出 ${HOME_HTML_BUDGET} B 预算`);
  if (cssBytes > CSS_BUDGET) violations.push(`关键 CSS ${cssBytes} B 超出 ${CSS_BUDGET} B 预算`);
  const budgetByPath = new Map(metrics.map((m) => [m.path, m.budget]));
  const oversize = htmlFiles.filter((f) => {
    if (f.path === 'index.html') return Buffer.byteLength(f.content) > HOME_HTML_BUDGET;
    const pagePath = '/' + f.path.replace(/index\.html$/, '');
    const budget = budgetByPath.get(pagePath);
    if (budget === null) return Buffer.byteLength(f.content) > DEEP_SAFETY_BUDGET; // 深度页不设正文上限
    return Buffer.byteLength(f.content) > (budget ?? DETAIL_HTML_BUDGET);
  });
  if (oversize.length) violations.push(`${oversize.length} 个页面 HTML 超出预算（首页 ${HOME_HTML_BUDGET} B / 普通内容页 ${DETAIL_HTML_BUDGET} B / 深度页仅 2 MB 安全上限）`);
  const jsFiles = files.filter((f) => /\.js$/i.test(f.path));
  if (jsFiles.length) violations.push(`存在 ${jsFiles.length} 个 JS 文件，违反 0 JS 约束`);
  const external = htmlFiles.filter((f) =>
    /<(?:script|img|iframe)[^>]+src=["']?https?:\/\//i.test(f.content) ||
    /<link[^>]+rel=["']?(?:stylesheet|preload|modulepreload)["']?[^>]+href=["']?https?:\/\//i.test(f.content));
  if (external.length) violations.push(`存在 ${external.length} 个外部阻塞资源`);
  return {
    pass: violations.length === 0,
    homeBytes: home.bytes,
    cssBytes,
    jsBytes: 0,
    htmlFiles: htmlFiles.length,
    totalFiles: files.length,
    requests: htmlFiles.length ? 1 : 0,
    violations,
    skeleton: profile.skeleton,
    classPrefix: profile.components?.classPrefix
  };
}

module.exports = {
  generateSiteFiles, renderPageHtml, renderHome, renderDetailPage,
  renderProfileCss, auditFiles, sitemapsFromPaths, mergeConfig, L, esc,
  HOME_HTML_BUDGET, DETAIL_HTML_BUDGET, DEEP_SAFETY_BUDGET, CSS_BUDGET, isDeepPage, budgetForPage
};
