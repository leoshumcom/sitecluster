# SiteCluster

**A single control plane for managing a fleet of static B2B sites across multiple Cloudflare accounts.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)
[![Node.js >= 22.5](https://img.shields.io/badge/Node.js-%3E%3D22.5-brightgreen.svg)](https://nodejs.org)
[![Tests: 51 passing](https://img.shields.io/badge/tests-51%20passing-success.svg)](./tests)
[![Runtime deps: sharp only](https://img.shields.io/badge/runtime%20deps-sharp%20only-orange.svg)](./package.json)

![SiteCluster architecture](./docs/architecture.svg)

![SiteCluster dashboard](./docs/console-overview.png)

SiteCluster generates, deploys, and monitors a fleet of **static, fast, self-contained B2B web properties** from one dashboard. It handles multi-account Cloudflare Pages orchestration, BLAKE3 incremental uploads, strict HTML/CSS performance budgets, content quality gates, deterministic per-site image recipes, 10-locale generation, E-E-A-T evidence pages, fact checking, GSC analytics, and a unified lead inbox.

中文文档：[docs/README.zh-CN.md](./docs/README.zh-CN.md)

---

## 30-second Quickstart

Requires **Node.js >= 22.5** (uses built-in `node:sqlite`).

```bash
npm install
npm start
# open http://127.0.0.1:8787
```

First boot seeds a self-contained demo dataset (3 accounts, 9 sites, 10 B2B marketing templates, 30 keyword clusters, sample pages) and prints a generated admin password. Demo mode never calls the real Cloudflare API.

```bash
npm test       # 51 unit + HTTP end-to-end tests on isolated temp DBs
npm run verify # merge gate: invariants + tests + 60-template-layout / PSI browser audit
npm run audit:layout # headless browser layout & PSI audit across 10 templates x 6 skeletons x 4 viewports
```

---

## Highlights

### Multi-account Cloudflare orchestration
- Manage multiple Cloudflare accounts with independent API tokens, quotas, health checks, and zone sync.
- Tokens encrypted at rest with **AES-256-GCM**; only masked values ever leave the server.
- Per-account concurrency cap, minute-level rate limiting, 429 cooldown, and circuit breaker isolate failures to a single account.
- **BLAKE3 content-addressed incremental uploads**: only changed assets are uploaded on redeploy.
- Persistent SQLite task queue with deduplication, exponential backoff, and priority — restarts do not lose work.

### Static generation with hard performance budgets
- Zero client-side JavaScript, zero external blocking requests, static HTML/CSS only.
- Every generated file is checked before deploy:

| Asset | Budget |
|---|---|
| Home page HTML | <= 13312 bytes |
| CSS | <= 4096 bytes |
| Content page HTML | <= 24576 bytes |
| External scripts / blocking resources | 0 |

- 6 independent DOM skeletons, per-site class and CSS-variable prefixes, plus a two-layer similarity gate (cross-site <= 0.72, in-site `<article>` body < 0.80).
- Chunked sitemaps, structured data (Organization / Product / FAQPage / Article / BreadcrumbList JSON-LD), canonical URLs, and OpenGraph tags.

### Content pipeline & quality gates
- Keyword cluster expansion → sitemap planning → local draft → review → multi-page generation.
- Every page passes `similarity.pass && audit.pass && locale.ok && factCheck.passed && qScore >= 60` before publication.
- Optional AI providers (DeepSeek, Qwen, Doubao, OpenAI, Anthropic) with per-stage routing and graceful local fallback when no API key is configured.

### Product catalog & deterministic image recipes
- Generic public-page crawler (JSON-LD → OpenGraph → HTML spec tables) with `robots.txt` compliance, per-host throttling, and CSV fallback. No platform tokens required.
- Product master data with normalized units, SKU deduplication, and site-specific fact angles.
- **One deterministic `image_recipe` per site**: crop, composition, zoom, scene (`studio / grid / blueprint / workshop / warehouse / surface`), camera (`center / closeup / wide / offset_left / offset_right / low / high`), rotation, shadow, and WebP quality, rendered via `sharp`.
- Perceptual-hash collision detection across sites (Hamming threshold 3; the 10 built-in recipes have minimum pairwise distance 7 on the same source image).

### 10 locales, one language per site
`en`, `es`, `fr`, `ar`, `ru`, `pt`, `de`, `ja`, `hi`, `ko` — chosen at site creation and **locked thereafter**. Arabic renders RTL. Localized UI copy, keyword templates, outlines, FAQ answers, evidence pages, and thank-you pages.

### E-E-A-T evidence layer & fact checking
- Per-site company entity (`site_entities`) and five evidence categories (`factory`, `quality`, `certification`, `case_study`, `author`), rendered to `/evidence`, `/factory`, `/quality`, `/certifications`, `/cases`, `/authors`.
- Fact density check (>= 1 verifiable fact per 100 words) plus reconciliation of numeric values, standard numbers (ISO/EN/ASTM/DIN/CE/REACH…), certificate numbers, and material grades against master data.
- The system **never invents** certificate numbers, customer names, or test results. Only published, user-entered facts generate pages.

### Lead capture, GSC & scheduling
- Public `POST /api/leads/capture` endpoint with domain allowlist, honeypot, IP rate limit, and deduplication.
- Unified inbox with status tracking, CSV export, and per-site conversion stats.
- Google Search Console OAuth pull and CSV/JSON import, cluster-level diagnostics, and scheduled health checks.

---

## Project layout

```
server/
  index.js, api.js, db.js, paths.js     HTTP entry, API surface, schema, data paths
  cloudflare.js, deployer.js, incremental.js, queue.js
  site-generator.js, design.js, similarity.js
  content-pipeline.js, content-tasks.js, i18n.js
  crawler.js, products.js, product-tasks.js, image-recipes.js
  evidence.js, fact-check.js
  gsc.js, onboarding.js, scheduler.js, leads.js
  ai.js, auth.js, crypto.js, blake3.js
public/           Zero-build vanilla HTML/CSS/JS dashboard
tests/            11 test files, 51 tests
deploy/           Caddy HTTPS, systemd unit, 14-day snapshot backup
scripts/          seed-demo.js, verify.js, layout-audit.js
docs/             Architecture diagram, dashboard screenshot, Chinese documentation
```

All runtime data lives in `data/` and is excluded from Git. Every module resolves its data directory through `server/paths.js`, so `CLUSTER_DATA_DIR` cleanly isolates database, encryption keys, session secret, admin password, and image cache for parallel instances.

---

## Production deployment (VPS)

```bash
CLUSTER_DOMAIN=cluster.example.com bash deploy/setup.sh
```

`deploy/setup.sh` generates a fresh master key, session secret, and admin password, writes `/opt/site-cluster/.env`, installs the systemd unit, and configures Caddy for HTTPS. The service binds `127.0.0.1:8787` behind Caddy; never expose `0.0.0.0` directly.

Environment overrides:

| Variable | Purpose |
|---|---|
| `PORT` / `HOST` | Listen address (default `127.0.0.1:8787`) |
| `CLUSTER_DATA_DIR` | Isolate DB, keys, passwords, and media cache |
| `CLUSTER_ADMIN_PASSWORD` | Override generated admin password |
| `CLUSTER_MASTER_KEY` | 64-char hex AES-256-GCM master key |
| `CLUSTER_SESSION_SECRET` | Cookie signing secret |
| `CLUSTER_WORKERS` | Queue worker count (default 3) |

Back up `data/cluster.db` together with `data/.master.key`, `data/.session.key`, and `data/.admin_password` via `deploy/backup.sh` — encrypted tokens cannot be recovered without the master key.

---

## Multi-agent maintenance

`AGENTS.md` is the single behavioral contract for AI agents (WorkBuddy, Codex, DeepSeek Harness, Doubao, etc.): immutable invariants, module map, branch protocol, runtime isolation, and human-approval boundaries. `CLAUDE.md` is a short entry point. Run `npm run verify` before merging any change.

## Open-source / production split

One engine, two repositories — never two forks. This public repo is the upstream source of truth; a private downstream repo adds a `private/` directory with real domains, brand entities, evidence copy, product CSVs, and source photography. Production data never enters either repository. See `AGENTS.md` section 7.

## License

[Apache-2.0](./LICENSE) — see [NOTICE](./NOTICE). Commercial use, modification, and closed-source distribution are permitted, with an explicit patent grant and patent retaliation clause.
