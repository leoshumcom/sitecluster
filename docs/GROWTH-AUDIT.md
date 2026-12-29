# SiteCluster 流量能力评估与补齐清单

> 目标：10 个外贸 B2B 独立站，单站月 30 万曝光 / 5000 点击（CTR 1.67%），合计月 300 万曝光 / 5 万点击。
> 评估日期：2026-12-29。本文记录基线结论、代码级不足与逐项补齐方案，供后续迭代核对。

## 1. 基线结论

SiteCluster **适合做站群生产与部署中枢**，**不适合直接做流量引擎**。

优势（工程底座）：
- 0 JS 静态站、首页 ≤13KB / 内容页 ≤24KB / CSS ≤4KB 硬预算、canonical / JSON-LD / 分片 sitemap；
- 多 Cloudflare 账户隔离、限流 / 429 冷却 / 熔断、持久化队列、BLAKE3 差量上传；
- 6 套 DOM 骨架 + per-site 类前缀 + 双层相似度门禁（跨站 ≤0.72、站内 <0.80）；
- 产品主数据唯一、事实核验、E-E-A-T 证据页、10 语种锁定与 RTL、GSC 与线索收件箱雏形。

## 2. 目标倒推

- 单站 30 万曝光/月 ≈ 1 万/天；按 B2B 长尾单页月均 200–500 曝光，需 **600–1500 个稳定有排名的页面**、**1500–5000 个有曝光关键词**；10 站合计约 8000–15000 页。
- 按每页 800–1500 词有效内容，总量 800 万–1500 万词，必须依赖真实业务数据 + 长期迭代，不能靠模板批量铺量。
- 新站达到该量级通常需 9–18 个月（分阶段：0–3 月每站 100–200 优质页且收录率 >70%；3–9 月每站 500–800 页、3–8 万曝光；9–18 月冲目标）。

## 3. 致命不足与补齐对照

| # | 基线不足（代码位置） | 补齐方案 | 状态 |
|---|---|---|---|
| 1 | 关键词 volume/difficulty 为哈希随机数（`server/content-pipeline.js:84-85`），AI 模式仅估算 | 新增数据来源字段，废除伪造数值；支持 CSV/JSON 导入真实词库与 GSC query 回填 | 已补齐 |
| 2 | 本地正文为 8×10×10 句块模板拼接（243-347 行），非英中无 AI Key 直接 failed | 改为基于产品主数据、证据事实、企业主体的数据驱动正文；无真实素材不自动放行 | 已补齐 |
| 3 | `qualityScore` 只看形式指标，60 分即放行（349-363 行） | 增加信息增益、模板化率、事实覆盖、段落多样性、关键词相关性校验并抬高标准 | 已补齐 |
| 4 | 内链哈希随机挑 4–6 条（339-345 行） | 按 pillar → cluster / product / region / faq 主题簇生成层级内链与锚文本 | 已补齐 |
| 5 | 内容页 24KB 预算限制深度；默认 URL 全平铺 | 保持预算红线，长内容自动拆分为多页并生成分页导航；URL 默认改为 nested 主题目录 | 已补齐 |
| 6 | GSC 只输出建议列表（`server/gsc.js:87-102`），无 query/索引维度与任务回流 | 拉取 query 维度与 sitemap 状态，诊断动作自动生成任务回填队列 | 已补齐 |
| 7 | 无真实业务资产（`AGENTS.md §6`），10 站主体/证据易同质 | 建立 `private/` 资产就绪度校验与清单，缺项明确提示，绝不伪造数据 | 已补齐 |
| 8 | 无 AI Key 表单 `mailto:`；测试固定端口偶发冲突 | 表单默认接入线索端点；修复测试端口冲突 | 已补齐 |

## 4. 不变的硬约束

补齐必须遵守 `AGENTS.md §2` 不可变红线：负载公式、页面预算、6 骨架与双层相似度、10 语种锁定、产品主数据唯一、事实核验、图片配方、内容质检组合门禁、Cloudflare 队列、凭据加密、依赖仅 `sharp`。
任何需要放宽红线的改动，必须人工批准，不得在代码里静默绕过。

## 5. 人工提供项（代码无法替代）

真实 Cloudflare Token、GSC OAuth 凭据、AI Key、10 站真实企业主体与证据文案、产品 CSV、实拍原图、真实关键词搜索量与外链资源。缺失项按真实状态记录，禁止造假填充。

## 6. 补齐完成与验证（2026-12-29）

| # | 落地改动 | 关键文件 |
|---|---|---|
| 1 | 废除随机 volume/difficulty，`metrics_source` 区分 `verified/gsc/unknown`，支持 CSV/JSON 导入与 GSC query 回填；未实测词按 0 处理并排后 | `server/content-pipeline.js`, `server/api.js`, `public/app.js` |
| 2 | 删除 8×10×10 句块拼句模板，改为已核验事实/产品主数据/企业主体驱动；无真实数据直接 `failed: no_verified_data`，不生成模板 FAQ | `server/content-pipeline.js` |
| 3 | `qualityMetrics` 按信息增益、5-gram 唯一率、来源标注、事实密度、段落去重、模板套路拦截评分，**90 分门禁**；低于 90 分不放行 | `server/content-pipeline.js`, `tests/batch12.test.js` |
| 4 | 内链按主题簇 + 支柱页 + 锚文本语义 + 页面权重（真实搜索量/就绪状态）分配，替换随机连线 | `server/content-pipeline.js`, `server/site-generator.js` |
| 5 | 6 骨架 URL 默认 `nested` 主题目录；长内容自动拆页并生成分页导航，深度选型/参数对照页不受普通 1500–2000 词上限约束 | `server/design.js`, `server/site-generator.js` |
| 6 | 新增增长闭环：10 站 GSC 接入与查询维度、索引覆盖率、抓取统计、排名追踪、内容衰减复盘、手动/交换外链（预留 `ai_auto` + `externalTool`）、诊断自动回流任务队列 | `server/growth.js`, `server/growth-tasks.js`, `server/db.js`, `public/app.js` |
| 7 | `private/sites/<domain>/` 每站独立业务资产模板与导入器，跨站主体/证书/证据正文复用审计，单站真实就绪度五项校验 | `server/assets.js`, `server/asset-loader.js`, `sitecluster-prod/private/sites/` |
| 8 | 表单禁止回退 `mailto:`（无端点时隐藏表单并给出配置提示）；`batch10.test.js` 动态分配端口，消除 8789 冲突 | `server/site-generator.js`, `server/api.js`, `tests/batch10.test.js` |

验证：`npm test` 连续多轮 **67/67 通过**（基线 51 项 + 新增 16 项），开源库与私有库 `main` 已同步。
真实词库、GSC 凭据、主体证据、产品 CSV、实拍图仍需人工实测后放入 `private/sites/<domain>/` 并导入，系统不会自动伪造。

## 7. 二次评估后的定向修复（2026-12-29）

针对「90 分门禁后自动产能塌方」「真实词库供应」「跨站 E-E-A-T 浅层审计」「静态站询盘闭环」「GSC 监控截断」逐项落地：

| # | 落地改动 | 关键文件 |
|---|---|---|
| 1 | 词库导入器自动识别 Ahrefs / Semrush / GKP / 中文 CSV 表头、分号分隔、BOM、`"2,400"` / `12K` / `KD 42%` 数值；空值保持 0，不伪造 | `server/content-pipeline.js`, `public/app.js` |
| 2 | 后台新增 Google Keyword Planner（Google Ads API）OAuth 凭据加密配置与 `generateKeywordIdeas` 真实拉取，直接按实测搜索量/竞争度导入 | `server/keyword-planner.js`, `server/api.js` |
| 3 | 后台人工资料上传（规格表/案例/FAQ/认证/技术文档），自动抽取「字段: 值」与含实测数值/标准号的事实，进入事实白名单；资料段落按页面主题相关度分配，AI 提示词注入相关事实与摘录、`maxTokens` 提至 6000、要求 1200–2000 词深度正文 | `server/site-documents.js`, `server/content-pipeline.js`, `server/fact-check.js`, `public/app.js` |
| 4 | 质检评分校准：信息增益与有效篇幅联动，300 词事实罗列降至 84 分以下被 90 分门禁拦截；600–800 词以上有来源、高唯一率正文可过 | `server/content-pipeline.js`, `tests/batch12.test.js` |
| 5 | 跨站 E-E-A-T 深度审计：除主体字段外覆盖产品 SKU/规格、上传资料段落、证据话术、图片 phash、设计骨架前缀、站级 5-gram 相似度，分 critical/warning 分级呈现 | `server/assets.js`, `public/app.js` |
| 6 | 询盘闭环：每站默认 `sales@<domain>`（可单独覆盖），线索入库后按域名投递到该站 sales 邮箱并可抄送统一邮箱；支持 Webhook / Resend / SMTP（465 隐式 TLS、587 STARTTLS），含投递记录与测试投递 | `server/mailer.js`, `server/leads.js`, `server/api.js`, `public/app.js` |
| 7 | GSC 查询维度 `query×page` 分页拉取（25000 行/页，最多 8 页）并事务化写入；抓取错误接口失败显式标 `crawlErrorsError`，不再静默显示 0；索引覆盖率标注数据来源 | `server/growth.js`, `server/gsc.js` |
| 8 | 修复既有隐藏缺陷：`gsc.loadCredentials/getAccessToken/resolveSiteUrl` 未导出导致增长闭环同步失败 | `server/gsc.js` |

验证：`npm test` 连续多轮 **74/74 通过**（基线 51 + 前轮 16 + 本轮 7）。真实词库、GSC OAuth、AI Key、邮件通道与每站独立业务资产仍需人工配置，系统不伪造任何数据。
