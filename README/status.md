# 全局进度看板

> 每次会话结束前必须更新本文件。缺失更新即视为该会话未完成。
> 最后更新：2026-12-09 20:52 (GMT+8) ｜ 更新者：MCode (mavis)

---

## 当前阶段

**阶段 2 — 规范查询（主体完成，站点已在本地 Docker 跑起来）**

本地访问地址：`http://127.0.0.1:8080/`（nginx → app → postgres / redis 四容器）。

---

## 阶段路线图

| 阶段 | 内容 | 状态 |
|---|---|---|
| 0 | 需求澄清 + 架构设计 + 承载能力评估 + Excel 数据源分析 | ✅ 已完成 |
| 1 | 工程初始化：Node.js + TS 骨架、PostgreSQL schema 与迁移、Excel 导入管线 | ✅ 已完成 |
| 2 | 规范查询：检索、详情、替代关系、法规文件板块 | 🟡 主体完成（剩余项见「未完成」） |
| 3 | 内容发布（解读 / 蒸馏博客）+ 审核工作流 + RBAC | ⬜ 未开始 |
| 4 | 开放 API 与小程序 / APP 预留 | ⬜ 未开始 |
| 5 | 上线：CDN 配置、备案补齐、监控、备份与恢复演练 | ⬜ 未开始 |

---

## 已完成

### 阶段 0 / 阶段 1（摘要）

- [x] 架构设计 `docs/架构设计-v1.md`、README 协作目录、ADR-001~021、Git 推送 `Y-bling/StandardX-System`
- [x] Docker 四容器编排 + `node:22-alpine` 固定镜像 + 命名卷隔离 `node_modules`
- [x] 迁移 `001_standards.sql` / `002_core.sql`
- [x] Excel 导入管线（解析 → 规范化 → 分组 → 入库），主表 23,244 条 + 溯源表 24,374 条
- [x] 容器内 typecheck / 测试 / 迁移 / 导入全流程验证

### 阶段 2（本次会话）

- [x] 读取层 `app/src/repositories/standards.ts`（检索、筛选、详情聚合、关系、meta）与纯函数模块 `query.ts`
- [x] API（统一响应信封 `{ code, message, data, request_id }`）：
      `/api/v1/standards`、`/api/v1/standards/suggest`、`/api/v1/standards/:id`、`/api/v1/regulations`、`/api/v1/meta`
- [x] SSR 页面：首页 `/`、检索 `/search`、详情 `/standards/:id`、法规板块 `/regulations`、404 与 500 错误页
- [x] 详情页聚合 `standard_source_rows`：冲突组列出全部原始行与各来源状态（ADR-010 / ADR-018 要求）
- [x] 替代关系同时查「出边」与「入边」并去重；目标缺失的条目标注「源数据未收录」
- [x] 静态样式 `app/public/static/app.css`，nginx `/static/` 直出 + `APP_VERSION` 版本参数 + `immutable` 长缓存（ADR-024）
- [x] 页面缓存头：首页与详情 `s-maxage=300`、列表 `s-maxage=60`、错误页 `no-store`
- [x] 窄屏优化：结果优先于筛选栏；`.rel-grid` / 统计卡片自适应
- [x] **信息架构调整（2026-12-09 用户要求）**：站点导航只保留「规范查询」；原「法规文件」导航项与首页「按专业领域 / 按发布机构 / 使用说明」三个面板全部并入检索页的**筛选区**；首页检索按钮旁新增「筛选」入口，精确跳转到 `/search?q=`，筛选区含 状态 / 专业领域（全部 30 项，不再截断）/ 标准类别（全部 26 项）/ 发布机构 / 其他板块（法规文件入口）/ 使用说明 六组
- [x] 新增测试 `tests/present.test.ts`（9 项）、`tests/repo-db.test.ts`（8 项，含冲突组 7 组 19 行、未解析关系、排序、meta 口径）、`tests/pages.test.ts`（10 项，用 `app.inject()` 打真实路由与模板，防止模板改动只在浏览器里暴露）
- [x] 拆分 `app/src/app.ts` 的 `buildApp()`，让测试能直接注入请求；`index.ts` 只负责监听与优雅退出
- [x] 新增生产覆盖配置 `docker-compose.prod.yml`（app 改用 `runtime` 目标、去掉源码与 `node_modules` 挂载）
- [x] 新增生产命令 `migrate:prod` / `import:standards:prod`（跑编译产物，不依赖 tsx）
- [x] 容器内 `npm run typecheck` 通过；`npm test` **64 项全部通过**（新增 4 项：导航只剩规范查询、首页筛选入口与面板移除、筛选区六组整合、法规页可回技术标准）

### 阶段 2 实测记录

| 项 | 结果 |
|---|---|
| 路由探测 | `/` `/search` `/standards/1` `/regulations` `/api/v1/*` 全部 200；`/nope` 404 |
| 检索性能 | `EXPLAIN ANALYZE`：关键词检索命中 `idx_standards_name_trgm` / `idx_standards_code_trgm`，**2.27 ms**；领域+状态筛选 **0.95 ms** |
| 页面响应 | 首页 9ms、检索 25ms、详情 13ms、法规 17ms、联想 3ms（应用日志） |
| 浏览器核验 | 内置浏览器实测首页 / 检索 / 冲突组详情 / 法规板块，渲染正常、控制台 **0 条 warn/error**；**桌面 1280px 与窄屏 639px 两种宽度均已视觉核验** |
| 生产镜像 | `docker build --target runtime` 通过；实际启动容器验证 `/healthz` 200（env=production）、详情页渲染、API 正常。**已修复 runtime 阶段漏 COPY `views/` 的问题**（否则上线后所有页面 500） |
| 生产命令 | 用生产镜像实测 `node dist/db/migrate.js`（幂等跳过已执行迁移）与 `node dist/import/cli.js`（batchId 3，4,176ms），**结果口径与开发态完全一致**：23,244 / 24,374 / 1,130 / 763 / 7 组 19 行 / 52 / 6,601 / 158 / 61 / 254 |
| 生产覆盖配置 | `docker compose -f docker-compose.yml -f docker-compose.prod.yml config` 校验通过：app `target: runtime`、`NODE_ENV=production`、只挂 `./data:/data:ro` |
| 冲突组 | 标准 1822：主表「待确认」，3 条原始行（现行 / 已废止 ×2）全部展示 |

---

## 未完成 / 阻塞点

| # | 项 | 影响 | 需要谁 |
|---|---|---|---|
| 1 | **中文全文检索未做**：`search_tsv` 仍是 `to_tsvector('simple', ...)`；现用 `pg_trgm` + 名称子串匹配（ADR-023） | 同义词 / 简称可能搜不到 | 阶段 2 后续决策 |
| 2 | **替代关系图谱未可视化**：当前是「本标准替代 / 被替代」两个列表，架构文档设想用 ECharts 画溯源链 | 体验增强项，不阻塞 | 阶段 2 后续 |
| 3 | **变更历史无数据**：详情页已实现展示，但导入管线是全量重载，**未写入 `standard_change_events`** | ADR-006 要求变更事件可追溯；增量导入（阶段 3）时补 | 阶段 3 |
| 4 | **Redis 尚未用于缓存**：站点字典与统计用进程内 60 秒缓存 | 多实例部署时会失效；当前单实例无影响 | 阶段 3 / 5 |
| 5 | **未部署到服务器**：本次只在本地 Docker 跑通；无服务器访问权限 | 上线属阶段 5（CDN、HTTPS、备案、监控、备份）。生产镜像与生产命令已实测，只差在服务器上执行 | 用户 |
| 6 | ~~桌面宽度布局未做视觉核验~~ → **已核验**（2026-12-09）：用 1280px 宽度验证页实测首页与检索页，双栏筛选区、来源明细宽表、统计卡片五列排布均正常 | 无 | 已解决 |
| 7 | **依赖安全告警**：生产依赖 `npm audit --omit=dev` 报 2 条 high（`xlsx@0.18.5` 无补丁；`zod@3.x` 需升 4.6.7，破坏性）；含开发依赖共 8 条（3 moderate / 3 high / 2 critical，均在 vitest / tsx 链路）。生产依赖当前不可利用。**2026-12-09 用户决定：zod 暂不升级** | 用户上传 Excel 之前必须换解析器 | 已决策 |
| 8 | 密码找回机制未定（无邮箱 / 手机号） | 阻塞阶段 3 注册模块 | 用户 |
| 9 | 团队规模、编辑 / 审核员人数、是否需要栏目级数据权限 | 决定 RBAC 深度 | 用户 |
| 10 | 边缘安全加速套餐额度、CDN 回源是否计入 6Mbps / 600GB 待核实 | 影响容量上限数字 | 用户 |
| 11 | 7 组状态冲突（19 行）保留原数据不裁决；77 组排版差异、52 行标准号缺失、26 行状态「未知」待人工确认 | 不阻塞 | 用户（可选） |
| 12 | 脏机构值「能源」（43 条）需人工归类 | 不阻塞 | 用户 |

---

## 下一步计划

**阶段 2 收尾（可选）**
1. 桌面浏览器确认双栏布局（阻塞点 6）
2. 替代关系溯源链可视化（阻塞点 2）
3. 评估中文分词：zhparser 自定义 postgres 镜像 vs 继续用 trgm（阻塞点 1）

**阶段 3**
1. 增量导入 + 写入 `standard_change_events`（阻塞点 3）
2. 内容发布（解读 / 蒸馏博客）+ 审核状态机 + RBAC
3. 注册 / 登录（需先定密码找回机制，阻塞点 8）
4. Redis 接入缓存与会话

**阶段 5（上线）**
1. 服务器上 `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`，再执行 `migrate:prod` 与 `import:standards:prod`（两条命令均已用生产镜像实测）
2. CDN 配置、HTTPS、ICP / 公安备案、监控、备份与恢复演练

---

## 关键路径清单

| 路径 | 说明 |
|---|---|
| `README/README.md` | 协作协议（AI 必读） |
| `README/status.md` | 本文件 |
| `README/decisions.md` | ADR 决策记录（ADR-001 ~ ADR-025） |
| `README/handoff.json` | 交接协议（切换 AI 时生成，当前不存在） |
| `docs/架构设计-v1.md` | 架构设计与承载能力评估（已按 ADR-018/022/023 加注修订） |
| `docker-compose.yml` | 四容器编排，本地与服务器共用（app 指向 **dev** 目标） |
| `docker-compose.prod.yml` | **生产覆盖配置**，app 改用 `runtime` 目标；上线必须叠加使用 |
| `app/src/app.ts` | `buildApp()`：注册健康检查、API 与页面路由（测试用 `inject`） |
| `nginx/nginx.conf` | 反向代理 + `/static/` 直出 |
| `app/src/repositories/` | 读取层：`standards.ts`（SQL）+ `query.ts`（纯函数） |
| `app/src/routes/` | `api.ts`（JSON API）+ `pages.ts`（SSR 页面） |
| `app/views/` | EJS 模板（partials / index / search / regulations / detail / error） |
| `app/public/static/app.css` | 站点样式（改动须同时提升 `APP_VERSION`） |
| `app/migrations/` | `001_standards.sql` / `002_core.sql` |
| `app/tests/` | normalize / import-counts / present / repo-db / pages |
| `scripts/dedup_standards.py` | Excel 离线复核工具（**不是导入路径**） |
| `data/规范标准汇总总表_原始.xlsx` | 原始数据源（只读，容器内挂载为 `/data`） |
| `规范标准汇总总表_去重版.xlsx` | 阶段 0 去重副本（仅供人工比对） |

---

## 决策索引

详见 `README/decisions.md`：

ADR-001 单体架构 ｜ ADR-002 PostgreSQL 一库多用 ｜ ADR-003 CDN 必选 ｜ ADR-004 不提供全文 ｜ ADR-005 账号密码注册 ｜ ADR-006 一期取消变更提醒 ｜ ADR-007 法规文件独立板块 ｜ ADR-008 私有字段不入库 ｜ ADR-009 组合唯一键 ｜ ADR-010 状态冲突不裁决（约束由 ADR-018 修订） ｜ ADR-011 Node.js+TS ｜ ADR-012 Excel 样式容错（由 ADR-019 修订） ｜ ADR-013 去重不剥离版本后缀 ｜ ADR-014 状态归一化 ｜ ADR-015 机构归一化 ｜ ADR-016 协作协议与 Git ｜ ADR-017 全流程 Docker 化 ｜ ADR-018 主表一条 + 溯源表全保留 ｜ ADR-019 xlsx@0.18.5 解析器选型 ｜ ADR-020 标准号正则允许数字前缀 ｜ ADR-021 不引入 ORM + CommonJS ｜ **ADR-022 Fastify SSR + EJS（不引入 Nuxt/Next）** ｜ **ADR-023 检索用 pg_trgm + 子串匹配，中文分词延后** ｜ **ADR-024 静态资源 nginx 直出 + 版本参数** ｜ **ADR-025 生产部署必须叠加 docker-compose.prod.yml**

---

## 环境备忘（换 AI 必读）

- 工作目录：`D:\Agent\StandardX System`
- **宿主机禁止执行 `npm` / `pnpm`**（`npm.ps1` 被 PowerShell 执行策略拦截）；一律 `docker compose exec -T app npm run <script>`
- **新增源码文件后 `tsx watch` 不会自动加载新路由，必须 `docker compose restart app`**
- 模板与静态文件是 bind mount，改完无需重建镜像；新增 npm 依赖需在容器内 `npm install`（会写入命名卷与 `package.json`）
- 数据库查询：`docker compose exec -T postgres psql -U standardx -d standardx -c "..."`
- `.gitattributes` 已跟踪（`* text=auto eol=lf`），Windows 提交到 Ubuntu 不会因换行符出问题
- 本机无 LibreOffice、无 pandas（仅 openpyxl 3.1.5）、Python 3.12.10
