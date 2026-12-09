# 全局进度看板

> 每次会话结束前必须更新本文件。缺失更新即视为该会话未完成。
> 最后更新：2026-12-09 20:12 (GMT+8) ｜ 更新者：MCode (mavis)

---

## 当前阶段

**阶段 1 — 工程初始化（已完成）**
下一步进入阶段 2（规范查询：检索、详情、替代关系图谱、法规文件板块）。

---

## 阶段路线图

| 阶段 | 内容 | 状态 |
|---|---|---|
| 0 | 需求澄清 + 架构设计 + 承载能力评估 + Excel 数据源分析 | ✅ 已完成 |
| 1 | 工程初始化：Node.js + TS 骨架、PostgreSQL schema 与迁移、Excel 导入管线 | ✅ 已完成 |
| 2 | 规范查询：检索、详情、替代关系图谱、法规文件板块 | ⬜ 未开始 |
| 3 | 内容发布（解读 / 蒸馏博客）+ 审核工作流 + RBAC | ⬜ 未开始 |
| 4 | 开放 API 与小程序 / APP 预留 | ⬜ 未开始 |
| 5 | 上线：CDN 配置、备案补齐、监控、备份与恢复演练 | ⬜ 未开始 |

---

## 已完成

### 阶段 0

- [x] 四轮需求澄清，确认数据规模 / 访问量 / 内容形态 / 审核深度 / 增强点 / 成本边界 / API 范围 / 用户体系 / 技术路线
- [x] 服务器承载能力测算：日活 5,000–10,000 舒适，**极限约日活 3 万**（约 15 QPS 动态回源）；瓶颈是 6Mbps 带宽
- [x] 完整架构设计 `docs/架构设计-v1.md`（13 章）
- [x] Excel 数据源实测分析：24,374 行 × 15 列，识别 12 类数据问题
- [x] 生成去重副本 `规范标准汇总总表_去重版.xlsx`：23,256 行（移除 1,118 行，756 组重复）
- [x] 状态真冲突按用户指示**保留原数据不自动裁决**（7 组 / 19 行）
- [x] 建立 README 协作目录与协议、ADR 记录、交接模板
- [x] Git 仓库初始化并推送 `https://github.com/Y-bling/StandardX-System.git`（分支 `main`）

### 阶段 1

- [x] Docker Desktop 启动，守护进程 Server 29.9.3 / linux/x86_64
- [x] `docker-compose.yml`：nginx / app / postgres / redis 四服务 + 命名卷 `pg_data` / `app_node_modules`
- [x] `app/Dockerfile`（base / dev / build / runtime 四阶段，基础镜像固定 `node:22-alpine`）
- [x] `nginx/nginx.conf`：gzip、client_max_body_size 50m、upstream app:3000
- [x] `app/migrations/001_standards.sql`（规范库域 8 表 + pg_trgm + 搜索触发器）
- [x] `app/migrations/002_core.sql`（users / RBAC 四表 / categories / articles / tags / 关联表 / review_logs / api_apps / api_call_logs 分区 / audit_logs + 角色权限种子）
- [x] 服务骨架：`config.ts` / `db/pool.ts` / `db/migrate.ts` / `index.ts`（Fastify + `/healthz` + 优雅退出）
- [x] Excel 导入管线：`normalize.ts` / `parser.ts` / `grouping.ts` / `pipeline.ts` / `cli.ts`
- [x] 单元测试 `tests/normalize.test.ts`（24 项）+ 交叉校验 `tests/import-counts.test.ts`（9 项）
- [x] 容器内 `npm run typecheck` 通过
- [x] 容器内 `npm test`：**33 项全部通过**
- [x] 容器内 `npm run migrate`：001 / 002 执行成功
- [x] 容器内 `npm run import:standards` 成功（batchId 2，耗时 4,230 ms）
- [x] `http://127.0.0.1:8080/healthz` 返回 200 `{"status":"ok","checks":{"postgres":"ok","redis":"ok"}}`
- [x] 内存实测：nginx 18.47MiB/128MiB、app 95.95MiB/768MiB、postgres 157.4MiB/1.172GiB、redis 6.48MiB/192MiB
- [x] **收尾复核（本次会话重跑）**：容器内 `npm run typecheck` 通过、`npm test` **33 项全通过**、`/healthz` 200、4 容器 healthy
- [x] **冲突组溯源核验**：7 组共 19 行原始行全部在 `standard_source_rows`，各组原始状态（如 `已废止` / `现行`、`即将实施` / `现行`）完整保留

### 阶段 1 数据口径（容器内复核，2026-12-09）

| 项 | 数值 |
|---|---|
| 原始 Excel 数据行 | 24,374 |
| 主表 `standards` | **23,244** |
| 溯源表 `standard_source_rows` | **24,374**（一条不少） |
| 被合并行数 | 1,130 |
| 重复分组 | 763（导入管线输出） |
| 状态冲突组 / 行 | 7 组 / 19 行（主表 `status='待确认'`） |
| 标准号缺失行 | 52（不参与唯一索引） |
| 替代关系 | 6,601（replaced_by 3,221 全部已解析；replaces 3,380 中 158 未解析） |
| 发布机构 / 别名 | 61 / 116 |
| 法规类目 | 254 |

状态分布：现行 17,241 ｜ 已废止 5,161 ｜ 即将实施 728 ｜ 已修订 55 ｜ 仅公示 26 ｜ 未知 26 ｜ 待确认 7

> **与去重副本的差异已核验，非数据丢失**：主表 23,244 = 副本 23,256 − 19 + 7；差异来自冲突组处理方式不同。详见 ADR-018。
> **导入批次**：`import_batches` 有 2 条记录（id 1 = 正则修复前，id 2 = 修复后）。当前 `standards` 与 `standard_source_rows` 的数据**全部归属 batch 2**。

---

## 进行中

- （无。阶段 1 已收尾，等待用户确认进入阶段 2）

---

## 阻塞点

| # | 阻塞项 | 影响 | 需要谁 |
|---|---|---|---|
| 1 | ~~GitHub 仓库地址待提供~~ | **已解决**：已推送至 Y-bling/StandardX-System | — |
| 2 | 7 组状态真冲突（19 行） | **已按用户指示保留原数据、不自动裁决**，前台标注"状态待确认"；不阻塞 | 用户（可选） |
| 3 | **密码找回机制未定**（无邮箱 / 手机号） | 阻塞阶段 3 的注册模块 | 用户 |
| 4 | 团队规模、编辑 / 审核员人数、是否需要栏目级数据权限 | 决定 RBAC 做到哪一层 | 用户 |
| 5 | 边缘安全加速套餐额度、CDN 回源是否计入 6Mbps / 600GB 待核实 | 影响容量上限数字 | 用户 |
| 6 | **中文全文检索未实现**：`search_tsv` 当前用 `to_tsvector('simple', ...)`，中文分词能力有限 | 阶段 2 检索质量；需自定义 postgres 镜像装 zhparser / pg_jieba | 阶段 2 决策 |
| 7 | **导入为全量重载**：目前 TRUNCATE + 全量重载，已加护栏（`articles` / `article_standard_links` / `standard_change_events` 任一非空即拒绝） | 阶段 3 有内容后不能重导；增量导入留待阶段 3 | 阶段 3 |
| 8 | 77 组排版差异合并、52 行标准号缺失、26 行状态"未知"待人工确认 | 不阻塞 | 用户 |
| 9 | 脏机构值"能源"（43 条）需人工归类 | 不阻塞；机构筛选会多一个无意义维度 | 用户 |
| 10 | **依赖安全告警**：`npm audit --omit=dev` 报 2 条 high —— `xlsx@0.18.5`（原型污染 + ReDoS，**npm 无补丁**）、`zod@3.x`（超大集合校验可耗尽内存，需升 `zod@4.6.7`，**破坏性升级**） | 当前**不可利用**：`xlsx` 只解析管理员放进 `data/` 的可信文件；`zod` 只校验启动环境变量（schema 无集合类型）。但用户上传 Excel 之前必须换掉解析器。**2026-12-09 用户决定：zod 暂不升级，保持 3.x，留待阶段 2 引入更多校验场景时一并处理** | 已决策（暂不升级） |

---

## 下一步计划（阶段 2）

1. 决定中文分词方案（zhparser / pg_jieba 自定义镜像，或先用 pg_trgm + 名称模糊匹配过渡）
2. 实现检索接口：标准号精确 / 前缀匹配 + 名称模糊 + 状态 / 机构 / 分类筛选 + 分页
3. 实现详情页 API：主表 + 溯源表聚合（冲突组列出各来源状态）+ 替代关系双向展示
4. 实现替代关系图谱接口（`replaces` / `replaced_by` 双向；158 个未解析目标按"源数据未收录"展示）
5. 法规文件独立板块（254 条，`record_type='regulation'`）
6. 前端页面骨架（Nuxt 3 / Next.js，待定）+ CDN 缓存策略落地

---

## 关键路径清单

| 路径 | 说明 |
|---|---|
| `README/README.md` | 协作协议（AI 必读） |
| `README/status.md` | 本文件 |
| `README/decisions.md` | ADR 决策记录（ADR-001 ~ ADR-021） |
| `README/handoff.json` | 交接协议（切换 AI 时生成，当前不存在） |
| `docs/架构设计-v1.md` | 架构设计与承载能力评估 |
| `docker-compose.yml` | 四容器编排，本地与服务器共用 |
| `app/` | 后端工程（TS / Fastify / 迁移 / 导入管线 / 测试） |
| `nginx/nginx.conf` | 反向代理配置 |
| `scripts/dedup_standards.py` | Excel 离线复核工具（**不再是导入路径**） |
| `data/规范标准汇总总表_原始.xlsx` | 原始数据源（只读，容器内挂载为 `/data`） |
| `规范标准汇总总表_去重版.xlsx` | 阶段 0 去重副本（仅供人工比对） |

---

## 决策索引

详见 `README/decisions.md`：

ADR-001 单体架构 ｜ ADR-002 PostgreSQL 一库多用 ｜ ADR-003 CDN 必选 ｜ ADR-004 不提供全文 ｜ ADR-005 账号密码注册 ｜ ADR-006 一期取消变更提醒 ｜ ADR-007 法规文件独立板块 ｜ ADR-008 私有字段不入库 ｜ ADR-009 组合唯一键 ｜ ADR-010 状态冲突不裁决（约束已由 ADR-018 修订） ｜ ADR-011 Node.js+TS ｜ ADR-012 Excel 样式容错（已由 ADR-019 修订） ｜ ADR-013 去重不剥离版本后缀 ｜ ADR-014 状态归一化 ｜ ADR-015 机构归一化 ｜ ADR-016 协作协议与 Git ｜ **ADR-017 全流程 Docker 化** ｜ **ADR-018 主表一条 + 溯源表全保留** ｜ **ADR-019 xlsx@0.18.5 解析器选型** ｜ **ADR-020 标准号正则允许数字前缀** ｜ **ADR-021 不引入 ORM + CommonJS**

---

## 环境备忘（换 AI 必读）

- 工作目录：`D:\Agent\StandardX System`
- **宿主机禁止执行 `npm` / `pnpm`**（`npm.ps1` 被 PowerShell 执行策略拦截，宿主机 Node 为 v24.23.0）
- 一律使用 `docker compose exec -T app npm run <script>`
- 一次性容器：`docker compose run --rm --no-deps app node scripts/probe-xlsx.cjs`
- 数据库查询：`docker compose exec -T postgres psql -U standardx -d standardx -c "..."`
- 本机无 LibreOffice、无 pandas（仅 openpyxl 3.1.5）、Python 3.12.10
- `.gitattributes` 已跟踪（`* text=auto eol=lf` + 二进制后缀），Windows 提交到 Ubuntu 不会因换行符出问题
