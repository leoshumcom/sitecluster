# SiteCluster · B端独立站站群统一管理系统

用**多个域名 + 多个 Cloudflare 账户**统一管理和发布 B2B 独立站。零第三方依赖，Node.js 22 + 内置 SQLite，开箱即用。

![SiteCluster 控制台总览](./console-overview.png)

## 快速启动

```bash
npm start
# 打开 http://127.0.0.1:8787
```

首次启动自动写入演示数据：3 个演示账户、9 个 B2B 站点（每站独立外观）、10 套 B2B 营销模板、30 个关键词簇与 9 个已发布多页样例，并生成管理员密码（打印在控制台，同时保存在 `data/.admin_password`）。演示模式不调用真实 Cloudflare API，可直接体验内容工厂、审核发布、队列部署、巡检、清缓存、日志审计全流程。

登录鉴权：单用户密码 + scrypt 加盐哈希 + HttpOnly 签名 Cookie，可在「系统设置」修改密码；生产环境用 `CLUSTER_ADMIN_PASSWORD` 与 `CLUSTER_SESSION_SECRET` 环境变量覆盖。

其他命令：

```bash
npm run dev      # 监视模式
npm run seed     # 补充演示数据
npm test         # 51 项单元与 HTTP 端到端测试
npm run verify   # 合并门禁：不变量 + 全量测试 + 全模板布局/PSI 浏览器审计
npm run audit:layout # 单独执行 10 模板 × 6 骨架 × 4 视口布局审计
PORT=9000 npm start
CLUSTER_MASTER_KEY=<64位hex> npm start   # 用外部主密钥替代 data/.master.key
```

## 核心能力

| 模块 | 说明 |
|---|---|
| 多账户隔离 | 每个 Cloudflare 账户独立 API Token、独立 Account ID、站点配额与状态；Token 校验/Zone 同步/健康检查互不干扰，单账户异常不影响其他账户 |
| 自动负载分配 | 新增站点按「页面数 + 站点数 × 50」分配给负载最低且未超配额的活跃账户，也可手动指定 |
| 内容工厂 | 种子行业/产品 → AI 自主扩词 → 关键词簇 → 站点地图与页面大纲 → 逐页初稿 → 双层相似度与质量质检 → 审核 → 发布；模型可配置自动路由，未填 Key 时走本地确定性引擎 |
| 单站独立外观 | 6 套不同 DOM 骨架、独立类名前缀、配色/字体/导航层级/组件顺序/URL 形态/Schema 类型；生成物无平台注释与统一 meta generator；可一键重建 |
| 性能门禁 | 首页 HTML ≤ 13312 B、内容页 ≤ 24576 B、关键 CSS 内联 ≤ 4096 B、0 JS、0 外部阻塞请求；不达标直接打回，不允许部署 |
| 模板化建站 | 10 套 B2B 营销模板（安全鞋、精密制造、企业 SaaS、供应链批发、跨境物流、工业设备、包装、医疗耗材、电子元器件、建材），支持真实首页预览与分类菜单、Hero 双按钮、买家关注点、使用场景、认证证据、FAQ、询盘转化，并内置 10 模板 × 6 骨架 × 4 视口布局/PSI 审计 |
| GSC 效果闭环 | 支持 OAuth 自动拉取与 CSV/JSON 导入，按关键词簇聚合曝光/点击/CTR/排名，产出「改标题 / 扩词 / 重建 / 加内链」优化动作，并追踪单站曝光与点击目标进度 |
| 增量部署 | 按 BLAKE3 资产清单差量对比，只上传新增/变化文件，未变化资产直接复用（1000+ 页站点更新不再全量重传）；支持强制全量 |
| Pages 自动部署 | 真实模式走 Cloudflare REST API：创建 Pages 项目 → 差量上传资产 → 提交 manifest 部署 → 轮询部署状态 |
| 域名与 DNS | 维护「未注册 → 已注册待接入 → Zone 已建待改 NS → 待 NS 生效 → DNS 已生效 → 已部署」接入进度与 NS 修改指引；Zone 未 active 时拦截部署；自动绑定 Pages 自定义域名（失败回退 CNAME），设置 SSL Strict 与 Always Use HTTPS，清 CDN 缓存 |
| 定时巡检与限流保护 | 定时执行健康巡检、NS 自动校验、账户 Token 校验、GSC 拉取；按账户分钟级 API 限速 + 429 冷却 60 秒 + 连续失败熔断 5 分钟 |
| 批量运维 | 勾选站点批量部署（并发 3）、批量健康巡检、单站清缓存、预览生成的站点页面 |
| 审计与加密 | 所有操作写入 SQLite 日志；API Token 使用 AES-256-GCM 加密存储，接口仅返回掩码 |

## 接入真实 Cloudflare 账户

在控制台「Cloudflare 账户 → 添加账户」选择**真实模式**并填入该账户的 API Token。每个账户创建独立 Token 以实现隔离。

Token 最小权限（Dashboard → My Profile → API Tokens → Create Custom Token）：

- `Account / Cloudflare Pages / Edit`
- `Zone / Zone / Edit`
- `Zone / DNS / Edit`
- `Zone / Cache Purge / Purge`
- `Zone / Zone Settings / Edit`
- `User / User Details / Read`、`Account / Account Settings / Read`

资源范围：Account Resources 选「Include / Specific Account」并仅勾选目标账户；Zone Resources 选「Include / All Zones of that Account」。

点击「校验连接」验证 Token 并自动同步 Account ID 与 Zone 数量，成功后即可新增站点并部署。

## 部署流水线（真实模式）

```
站点配置 + 已审核页面 + design profile
                →  多页静态站 (index.html + 各页 HTML + 分片 sitemap + robots.txt)
                →  性能门禁与双层相似度校验（首页 ≤13312 B / 关键 CSS ≤4096 B / 0 JS）
                →  对比 asset_manifests 上次清单，计算 BLAKE3 差量（仅变更 key 需上传）
                →  GET  /accounts/{id}/pages/projects/{name}/upload-token
                →  POST /pages/assets/upload  (仅上传新增/变更资产，BLAKE3 前32位作为 key)
                →  POST /accounts/{id}/pages/projects/{name}/deployments  (完整 manifest 文本字段)
                →  轮询 GET .../deployments/{deployment_id} 直到 deploy/success
                →  POST .../pages/projects/{name}/domains 绑定域名（或回退 CNAME）
                →  PATCH /zones/{zone_id}/settings/ssl + always_use_https
                →  POST /zones/{zone_id}/purge_cache
```

说明：Cloudflare Pages Direct Upload 的 `manifest` 必须是普通文本表单字段（不能是文件 part），`_headers`/`_redirects` 则必须是带文件名的 file part；本实现已按最新 API 规范处理。

## 目录结构

```
server/
  index.js          HTTP 服务与静态资源
  api.js            REST API 路由
  db.js             SQLite Schema 与内置模板
  crypto.js         AES-256-GCM 加密 / 掩码
  cloudflare.js     Cloudflare API v4 客户端
  blake3.js         纯 JS BLAKE3（用于 Pages 资产哈希）
  site-generator.js 站点地图驱动的多页生成器与性能门禁
  design.js         每站独立 design profile 与关键 CSS
  similarity.js     SimHash + 结构指纹 + n-gram 双层相似度检测
  ai.js             可配置 AI 模型路由（OpenAI 兼容 / Anthropic）与 Key 加密
  content-pipeline.js 扩词、大纲、初稿、审核流
  content-tasks.js  内容任务队列处理器
  gsc.js            GSC OAuth 拉取、数据导入、按簇诊断与效果总览
  deployer.js       部署、批量调度、健康巡检、DNS 编排
  incremental.js    BLAKE3 资产清单对比与差量上传计算
  onboarding.js     域名接入状态机、Zone/NS 校验与指引
  scheduler.js      定时巡检与自动拉取调度
public/             统一管理后台（原生 HTML/CSS/JS）
scripts/seed-demo.js 演示数据初始化
tests/              核心单元测试
data/               cluster.db 与 .master.key（已 gitignore）
```

## VPS 部署（批次 1 已就绪）

Ubuntu 22.04/24.04、Node.js 22+、Caddy：

```bash
CLUSTER_DOMAIN=cluster.example.com bash deploy/setup.sh
cat /opt/site-cluster/.env   # 查看并修改管理员密码
```

脚本会复制程序到 `/opt/site-cluster`、生成 `.env`（主密钥/会话密钥/管理员密码）、安装 systemd 服务与 Caddy HTTPS 反代、配置每日备份。备份用 SQLite `VACUUM INTO` 在线快照，保留 14 天，位于 `/var/backups/site-cluster`。

## 批次 1 新增能力

- **持久化任务队列**：部署/批量部署入队执行，不因页面刷新或进程重启丢失；失败指数退避重试（最多 3 次），启动时自动恢复僵死任务；相同站点重复部署按 `dedupe_key` 自动去重。
- **账户级限流**：单账户并发上限 2，触发 Cloudflare 429 自动冷却 60 秒并把任务推迟，避免连锁限流。
- **页面级负载分配**：账户负载按「页面数 + 站点数 × 50」计算，同时受 `site_quota` 与 `page_quota` 约束，避开冷却期账户。这是为后续单站 1000+ 页内容工厂做的准备。
- **数据模型**：已建 `pages`、`keyword_clusters`、`design_profiles`、`tasks`、`leads`、`gsc_metrics` 表，以及 `sites.onboarding_status`（未注册 → 已注册待接入 → Zone 已建待改 NS → 待 NS 生效 → DNS 已生效 → 已部署）与 `sites.page_count`。

## 批次 2 新增能力

- **AI 模型可配置路由**：「AI 模型」内置 DeepSeek / 通义 / 豆包 / OpenAI / Claude 预设，填入任意 Key 即启用真实生成；支持按扩词、大纲、初稿、质检分别指派模型。API Key 用 AES-256-GCM 加密，接口只返回掩码。未配置 Key 时自动回退本地确定性引擎，全流程可离线跑通。
- **内容工作流**：`planned → review → approved → published`，质检不通过进 `failed`；支持单页或批量通过/驳回，「发布上线并部署」自动入队部署。所有重任务走持久化队列，刷新或重启不丢。
- **双层相似度**：跨站比对整页 SimHash + DOM 结构指纹 + 类名结构 + 正文 5-gram，防止批量站群一眼被识别；站内比对正文区 SimHash + 正文结构 + 5-gram，防止 1000+ 页之间 boilerplate 重复。阈值可在 `similarity.js` 调整。
- **性能硬门禁**：首页 < 13312 B、内容页 < 24576 B、内联关键 CSS < 4096 B、0 JS、0 外部阻塞资源；部署前校验，不达标任务失败并写明原因。
- **GSC 闭环**：支持 CSV/JSON 导入 GSC 页面级数据，按关键词簇聚合，自动诊断「有曝光无点击 → 改标题」「有排名无曝光 → 扩词」「零收录 → 重建」「高表现 → 加内链」。

## 批次 3 新增能力

- **增量部署**：`asset_manifests` 记录每站上次成功部署的 `path → BLAKE3 key` 映射与 `_headers` 哈希；再次部署只上传新增/变更资产，未变化资产复用，部署记录里可查看「上传 / 复用 / 节省比例」。站点首次部署或点「全量」强制全量上传。
- **域名接入状态机**：「域名接入」视图按六阶段推进，提供创建 Zone、Cloudflare NS 修改指引、NS 生效校验（真实模式双路校验 Zone status 与公网 NS 解析）、批量校验与手动阶段标记。Zone 未 active 时部署直接报错并提示先完成接入，避免盲目写 DNS。
- **GSC 自动拉取**：「GSC 效果」里配置 Google OAuth 2.0 凭据（Client ID / Client Secret / Refresh Token，AES-256-GCM 加密存储），按定时或手动拉取全站页面级数据；看板汇总站群曝光/点击/CTR 与单站 50 万曝光 / 5000 点击目标进度，并生成优化动作。
- **定时巡检**：「定时巡检」视图配置健康巡检、NS 校验、账户校验、GSC 拉取周期，支持立即执行；所有巡检结果写入 `health_checks` 与 `scheduler_runs`，异常站点集中展示。
- **账户级限流保护**：单账户并发上限 2、分钟级 API 限速（默认 60 次/分，可按账户调整）、触发 429 自动冷却 60 秒、连续 10 次非限流失败熔断 5 分钟，避免一个账户的异常拖垮整个站群。

## 批次 4 新增能力

- **统一线索收件箱**：「线索收件箱」视图配置公网接收地址 `lead_endpoint`（如 `https://cluster.example.com/api/leads/capture`），保存并重新部署后，全站静态表单以原生 `POST application/x-www-form-urlencoded` 直接提交，**0 JS、无第三方表单服务**。未配置时表单回退为 `mailto:`。
- **公网接收端安全**：`POST /api/leads/capture` 无需管理员鉴权，但仅接收 `sites` 表已登记域名（来自表单 `domain` 字段或 Origin/Referer）；蜜罐 `website` 字段自动判垃圾、单 IP 60 秒 12 次限流、10 分钟内同域名/邮箱/内容自动去重；仅对已登记 Origin 返回 CORS 放行。表单提交返回轻量感谢页，JSON 提交返回 JSON。
- **跟进与导出**：线索支持 `new / contacted / qualified / closed / spam` 五种状态、跟进备注、单条与批量改状态、删除；按状态/站点/关键词/日期筛选，CSV 导出带 UTF-8 BOM 且对公式注入字符加前缀防护。
- **站点维度效果统计**：近 30 天 GSC 曝光/点击/CTR 与线索数、新线索、已确认资质、每千次点击获客数按站点并列，配合每日趋势条，直接定位高流量低转化站点。控制台总览同步展示待跟进线索数。

## 批次 5 新增能力

- **通用产品采集（无需 Token）**：「产品与图片」视图填入任意自有产品站公开入口 URL（Shopify / 阿里国际站 / WordPress / 自建站均可），`server/crawler.js` 遵守 `robots.txt` 与域名限频，BFS 发现站内产品页，优先解析 JSON-LD Product / ItemList，再回退 Open Graph 与 HTML 参数表，抽取 SKU、名称、描述、规格、价格、应用场景与图片地址；同 SKU 自动合并去重，统一单位（inch→mm、lb→kg）。反爬严格的站点用 CSV 导入兜底（支持中英文列名）。
- **产品主数据与站点映射**：`products` / `product_site_map` 表 + 自动映射（按站点顺序轮换 `compliance / application / supply / engineering / total_cost` 五种事实切面），把映射关键词一键部署进 `keyword_clusters`；配置 AI Key 后可调用 `chat` 做语义清洗与关键词扩充，未配置时走本地确定性引擎。
- **每站确定性图片配方**：`image_recipes` 为每个站点绑定一套独立配方（背景色、画布比例、填充方式、构图偏移、缩放、色调、WebP 质量、最大宽度），`server/image-recipes.js` 基于 `sharp` 批量渲染，支持在 `watermark_box_json` 配置自有图片固定位置旧 logo/水印的覆盖区域。配方差异与 pHash 跨站碰撞报告在控制台可见。
- **生成器与差量部署接入**：首页产品卡与产品详情页自动渲染该站的 WebP 变体（写死 width/height 防 CLS、首图 `fetchpriority="high"`、其余 `loading="lazy"`）、规格表、应用场景与 Product JSON-LD `additionalProperty`；图片进入 `asset_manifests` 的 BLAKE3 差量上传，只重传变化的站点资产。仍通过 0 JS、首页 13312 B / CSS 4096 B 性能门禁。
- **依赖变化**：批次 5 起引入唯一原生依赖 `sharp`（`npm install`）；其余仍为零第三方依赖。

## 批次 6 新增能力：一站一语种

- **建站时必选并锁定语种**：`sites.lang` 为一级字段，可选且仅可选英语、西班牙语、法语、阿拉伯语、俄语、葡萄牙语、德语、日语、印地语、韩语（`GET /api/i18n/languages`）。创建后不可通过 `PATCH /api/sites/:id` 或 `config.lang` 修改；换语种需新建站点并重建内容。
- **全链路语种跟随**：`server/i18n.js` 提供 10 语种 UI 词典（导航、表单、FAQ 标题、规格/应用、感谢页）、本地关键词模板、大纲标题与 FAQ 答案模板、非英语中性模板文案兜底。生成器输出 `<html lang>`、`dir`（阿拉伯语 RTL）、`og:locale`；扩词、大纲、AI 初稿、表单感谢页全部跟随站点语种。数值、SKU、标准号、认证编号不翻译。
- **语种一致性门禁**：`draftPage` 渲染后对 `<article>` 正文跑语种检测，英文占位混入非英语站直接判 `failed`；无 AI Key 时非英语站禁止建站与生成正文（本地引擎仅支持英语与历史中文站），避免静默产出跨语种空壳。
- **性能门禁不变**：10 语种 × 6 套 DOM 骨架共 60 组组合全部通过首页 13312 B、CSS 4096 B、0 JS 门禁。

## 批次 7 新增能力：E-E-A-T 证据层、事实核验与图片场景/角度变体

- **每站独立公司主体**：`site_entities` 表保存法定名称、注册号、地址、电话、邮箱、税号、成立年份、工厂面积、员工数、出口市场与认证编号，禁止多站共享同一套主体。主体信息写入 Organization JSON-LD 与证据页，控制台「E-E-A-T 证据」视图可逐站编辑。
- **五类独立证据页**：`evidence_items` 表管理 Factory / Quality / Certifications / Case Studies / Author，按站点语种渲染 `/evidence`、`/factory`、`/quality`、`/certifications`、`/cases`、`/authors`（多条时自动生成 `/<kind>/<slug>`），写入 sitemap 与本地化导航/主体块。系统不自动编造证书号、客户名或检测数据；只有录入并发布的条目才生成页面，首页仅在存在证据页时加一个轻量入口，仍通过性能门禁。
- **事实密度与数值对账**：`server/fact-check.js` 抽取带单位数值、标准号（ISO/EN/ASTM/DIN/CE/REACH…）、证书/报告编号、材料牌号与金额，按「每 100 词至少 1 个可验证事实点」检查密度，并与 `site_entities` + 产品主数据 + 已发布证据事实对账。站点有主数据时，编造标准号/证书号或产品页规格数值直接判 `failed`；无主数据时密度降级为提示，不误杀本地初稿。本地初稿与 AI 提示词均注入站点已核验事实。内容工厂表格与「事实核验扫描」可查看逐页结果。
- **图片场景与拍摄角度变体**：`image_recipes` 新增 `scene`（studio/grid/blueprint/workshop/warehouse/surface）、`camera`（center/closeup/wide/offset_left/offset_right/low/high）、`angle_deg`（±3°）、`overlay_opacity`、`shadow`。场景底纹与投影由 `sharp` 程序化合成，不依赖 AI 生图、不改变产品真实外观；10 套配方池对同一源图的 pHash 两两汉明距离最小 7（阈值 3），修正了此前 `hammingDistance` 只比较 32 位的缺陷。
- **验证**：36 项单元测试全过（新增 `tests/batch7.test.js` 4 项，含 10 语种 × 6 骨架 + 证据页性能门禁遍历、事实核验拦截、10 套配方 pHash 区分与独立子进程 HTTP 端到端）。

## 多 AI 协作维护（WorkBuddy / DeepSeek Harness / 豆包 / Codex）

跨代理操作契约见 [`AGENTS.md`](./AGENTS.md)（`CLAUDE.md` 为快捷入口）。要点：

- **版本控制**：已初始化 Git 基线；每代理每任务开 `agent/<代理名>/<任务>` 分支，禁止在 `main` 上并行改，合并前跑 `npm run verify`。
- **运行态隔离**：`CLUSTER_DATA_DIR` 隔离 DB、密钥、密码与图片缓存，`PORT` 隔离监听端口；生产实例独占 `data/` 与 8787，任何代理不得在生产库跑测试或 seed。
  ```bash
  CLUSTER_DATA_DIR="D:/Ai工作区/B端站群系统/.agent/<代理名>/data" PORT=8791 npm start
  ```
- **人工审批**：真实 Cloudflare Token/域名/生产部署/删除站点/密钥修改必须人工确认，AI 只准备变更清单。

## 安全提醒

- 默认只监听 `127.0.0.1`，生产环境通过 Caddy 反代对外提供 HTTPS，不要直接暴露 `0.0.0.0`。
- 删除站点不会自动删除 Cloudflare 上的 Pages 项目与 DNS 记录，避免误删线上资源；如需彻底清理请在 Cloudflare 侧操作。
- 备份 `data/cluster.db` 与 `data/.master.key`、`data/.session.key`（或对应环境变量）才能恢复加密的 Token、AI Key 与会话。
- 站点差异化与独立内容能降低模板化判定风险，但搜索表现最终取决于内容质量、关键词需求、外链与时间；请遵守各搜索引擎与托管平台的服务条款。

## 许可证

Apache-2.0，见 [`LICENSE`](./LICENSE) 与 [`NOTICE`](./NOTICE)。允许商用、修改与闭源分发，包含明确的专利授权及专利报复条款。生产版私有业务资产与运行数据不在本仓库中，见 `AGENTS.md` 第 7 节双仓库发布模型。
