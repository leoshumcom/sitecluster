# AGENTS.md · SiteCluster 跨 AI 协作契约

本文件是 WorkBuddy / DeepSeek Harness / 豆包 / Codex 等任何 AI 代理操作本项目的**唯一行为契约**。
改代码前必读，违反下方红线的改动一律视为无效，必须回退。

## 1. 项目定位

同一家公司的多商标外贸 B2B 独立站站群：10–20 个头部站，3–5 个 Cloudflare 账户分散风控，单控制台统一管理，一站一语种，建站锁定。目标单站月曝光 50 万 / 点击 5000。不做客户多租户、不做 RBAC、不做站内多语言。

技术栈：Node.js >= 22.5、`node:sqlite`、零第三方运行时依赖（唯一原生依赖 `sharp`）、Cloudflare v4 REST + Pages Direct Upload、BLAKE3 差量上传。前端 `public/` 为原生 HTML/CSS/JS，0 构建步骤。服务默认 `http://127.0.0.1:8787`。

## 2. 不可变红线（改前核对，改后验证）

| 领域 | 硬约束 | 代码位置 |
|---|---|---|
| 负载分配 | `load_score = page_count + site_count * 50` | `server/deployer.js` |
| 首页预算 | HTML <= 8192 B，CSS <= 4096 B，内容页 <= 24576 B，0 JS，0 外部阻塞请求 | `server/site-generator.js` (`auditFiles`) |
| 反指纹 | 6 套 DOM 骨架、per-site class/CSS 变量前缀、双层相似度：跨站 <= 0.72，站内 `<article>` 正文 < 0.80 | `server/design.js`, `server/similarity.js` |
| 语种 | 10 语种固定集合；建站时选定、创建后锁定；阿语 RTL；无 AI Key 时非英语正文判 failed | `server/i18n.js`, `server/content-pipeline.js`, `server/api.js` |
| 产品主数据 | 同 SKU 参数全局唯一，不得编两套；差异化只允许事实切面、独立证据页、内链上下文、每站图片配方 | `server/products.js`, `server/site-generator.js` |
| 事实核验 | 事实密度 >= 1/100 词；数值/标准号/认证编号/材料牌号必须对账主数据与证据条目 | `server/fact-check.js`, `server/evidence.js` |
| 图片 | 每站确定性 `image_recipe`；白底/灰白底/压缩率不算差异化；主力为裁切、构图、缩放、场景、角度、投影；WebP + pHash 撞图阈值 3（10 套配方最小距离 7） | `server/image-recipes.js`, `server/db.js` |
| 内容质检 | `sim.pass && audit.pass && langCheck.ok && factCheck.passed && qScore >= 60` | `server/content-pipeline.js` (`reviewPages`) |
| 外部动作 | 所有 Cloudflare 调用必须经账户级限流 / 429 冷却 / 熔断与持久化队列，禁止绕过队列直调 | `server/cloudflare.js`, `server/queue.js`, `server/deployer.js` |
| 凭据 | AES-256-GCM 加密，密钥文件按数据目录隔离；scrypt 密码哈希；HttpOnly 签名 Cookie | `server/crypto.js`, `server/auth.js` |
| 依赖 | 禁止新增第三方运行时依赖；`sharp` 已是唯一例外 | `package.json` |

## 3. 目录职责地图

- `server/db.js` — 建表与迁移（唯一允许改 schema 的地方，新增字段必须向后兼容）
- `server/paths.js` — 统一 `DATA_DIR`，支持 `CLUSTER_DATA_DIR` 隔离
- `server/api.js` — 全部 HTTP API；新增能力优先挂在这里，不要在 `index.js` 里堆路由
- `server/index.js` — 启动入口、中间件、队列启动
- `server/content-pipeline.js` / `content-tasks.js` — 扩词、sitemap、初稿、质检、内容任务
- `server/products.js` / `crawler.js` / `product-tasks.js` / `image-recipes.js` — 通用公开采集、CSV 兜底、主数据、图片配方
- `server/site-generator.js` / `design.js` / `similarity.js` — 静态站生成、外观骨架、双层相似度
- `server/evidence.js` / `fact-check.js` / `i18n.js` — E-E-A-T 证据层、事实核验、10 语种
- `server/cloudflare.js` / `deployer.js` / `incremental.js` — 账户管理、部署、BLAKE3 差量上传
- `server/gsc.js` / `onboarding.js` / `scheduler.js` / `leads.js` — GSC 闭环、域名接入、定时巡检、线索收件箱
- `server/queue.js` / `ai.js` / `auth.js` / `crypto.js` — 持久化队列、AI 路由、鉴权、加密
- `public/` — 控制台 UI（视图、逻辑、样式分别在 `index.html` / `app.js` / `styles.css`）
- `tests/` — 8 个测试文件，共 36 项；每个测试使用独立临时 DB，不碰生产库
- `deploy/` — VPS Caddy HTTPS、systemd、14 天快照备份
- `scripts/seed-demo.js` — 演示数据，**严禁对生产库执行**
- `.workbuddy/memory/` — 项目工作日志与长期约定，不进 Git

## 4. 多代理协作协议

### 4.1 版本控制

- 本项目使用 Git。**禁止直接在 `main` 上并行改代码**。
- 每个代理、每个任务开独立分支：`agent/<代理名>/<任务短名>`，例如 `agent/codex/refactor-queue`。
- 一个任务一个分支，提交粒度保持小；提交信息格式 `[模块] 动作: 简述`，例如 `[fact-check] 修复: 标准号误报`。
- 合并前必须通过 `npm test` 全量 36 项；涉及页面生成/预算/相似度/语种的改动，还要跑全量组合实测。
- 同一时间只允许一个代理写 `main`。其余代理在分支或隔离环境工作，按队列依次合并。

### 4.2 运行态隔离（关键）

生产实例独占 `data/cluster.db` 与端口 `8787`，由 `deploy/cluster.service` 托管。**任何代理不得在生产库上跑测试、seed、迁移实验或部署演练。**

每个代理启动自己的隔离实例：

```bash
# Git Bash / PowerShell 均可，路径换成自己的目录
CLUSTER_DATA_DIR="D:/Ai工作区/B端站群系统/.agent/<代理名>/data" PORT=8791 npm start
```

`CLUSTER_DATA_DIR` 会同时隔离：SQLite 数据库、`.master.key`、`.session.key`、`.admin_password-<db>`、`data/media` 图片缓存。
`PORT` 独立，避免抢占 8787。需要独立管理员密码时再设 `CLUSTER_ADMIN_PASSWORD`。
测试始终通过 `npm test` 在临时库运行；不要手动指定 `CLUSTER_DB_PATH` 指向生产库。

### 4.3 标准作业流程

1. 读 `AGENTS.md` 相关红线 + `.workbuddy/memory/` 最近日志，确认当前基线。
2. 从最新 `main` 切分支，或在自己的隔离实例里验证。
3. 改动只覆盖任务涉及模块；如需改 schema，必须同步更新 `server/db.js` 并验证旧库可平滑启动。
4. 跑 `npm test`（36/36 通过）；改动命中红线表格时，补一条对应单元测试。
5. 交付时输出：改动文件清单、验证结果、未覆盖风险、是否需要人工审批。不要自行合并 `main`。

### 4.4 必须人工批准的操作

以下动作 AI 只能准备变更清单，**不得自动执行**：

- 真实 Cloudflare Token 的录入、轮换、账户删除
- 真实域名接入、DNS 修改、生产站点部署与下线
- 删除站点、删除产品主数据、清空队列或日志
- 修改 `data/.master.key` / `.session.key` / `.admin_password`
- 向外部 AI 服务发送真实业务数据或上传真实产品图片

**凭据落盘红线**：禁止把真实密码、Token、密钥写进任何被 Git 跟踪的文件（含 `deploy/cluster.service`、`README.md`、`AGENTS.md`、`public/`）。生产密钥只允许放在 `data/` 或未被跟踪的 `.env` 中，通过 `EnvironmentFile` 引入。

## 5. 建议分工

| 代理 | 适合承担 | 不建议承担 |
|---|---|---|
| WorkBuddy | 日常运维、控制台操作、GSC/线索分析、批次功能迭代、记忆维护 | 与另一代理同时写 `main` |
| Codex | 代码重构、单测补齐、性能与安全审计、接口一致性 | 直接改生产数据 |
| DeepSeek Harness | 关键词簇、事实切面、内容流水线、长文档一致性核验 | 凭空编造产品参数/认证编号 |
| 豆包 | 业务规则梳理、多语种词典与文案审校、验收清单 | 直接改核心算法与 schema |

## 6. 当前数据状态

演示库包含演示站点与队列记录，**尚无真实 Cloudflare 账户上线、无线索、无 GSC 数据**。
真实上线只缺用户提供的：Cloudflare Token、GSC 凭据、AI Key、自有产品站 URL/CSV、实拍图。
不要把这些缺失当成 bug 去"修"，也不要造假的 Token 或凭据填进系统。

## 7. 双仓库发布模型（开源版 / 生产版）

采用「一套引擎、两个仓库、开源为上游」，**禁止维护两份分叉代码**。

- **开源版（Public，upstream）**：通用引擎 + 演示数据 + 文档 + 36 项测试 + 本契约。是唯一代码真相源，所有 `server/`、`public/`、`tests/` 的通用功能只在这里开发。
- **生产版（Private，downstream）**：以开源版为 upstream，只叠加 `private/` 目录的业务资产——真实站点清单、域名、品牌主体、E-E-A-T 证据文案、关键词库、产品 CSV、实拍原图、生产部署清单。核心代码一律合并上游获得，**不在私有仓库改 `server/` 或 `public/`**。
- **生产数据永不进任何仓库**：真实 DB、`.master.key`、`.session.key`、`.admin_password`、Cloudflare Token、GSC 凭据、线索数据始终留在 VPS 的 `data/`，由 `deploy/backup.sh` 单独备份。

私有仓库初始化与同步：

```bash
git remote add upstream <开源仓库URL>
git fetch upstream && git merge upstream/main   # 每次上游更新后执行
```

防误推：
- 开源版 `.gitignore` 排除 `private/`；私有仓库需移除该行以版本化 `private/`，但必须保留 `data/` 与 `.env` 排除。
- 推送到开源仓库前执行 `git status --short` 和 `git ls-files | grep -E '(^data/|^.env$|private/)'`，第二条必须无输出。
- 开源发布前补 `LICENSE`（MIT 或 Apache-2.0），并确认无真实域名、品牌、客户、Token、密钥。
