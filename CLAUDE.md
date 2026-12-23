# CLAUDE.md

操作本项目前，先完整阅读 [`AGENTS.md`](./AGENTS.md) —— 那是跨 AI 协作的唯一行为契约，包含不可变红线、目录职责、Git 分支与运行态隔离协议、以及需要人工批准的操作清单。

快速命令：
- `npm test` — 全量 36 项单元测试（临时库，不碰生产数据）
- `npm run verify` — 合并前检查（不变量 + 全量测试）
- `CLUSTER_DATA_DIR=".../<代理名>/data" PORT=8791 npm start` — 启动独立隔离实例
