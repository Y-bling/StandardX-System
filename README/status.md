# 全局进度看板

> 每次会话结束前必须更新本文件。缺失更新即视为该会话未完成。
> 最后更新：2026-12-09 22:50 (GMT+8) ｜ 更新者：MCode (mavis)

---

## 当前阶段

**阶段 3 — 内容发布与后台管理系统（主体完成，本轮完成后台重设计）**

本地访问地址：`http://127.0.0.1:8080/`（nginx → app → postgres / redis 四容器）。
后台管理：`http://127.0.0.1:8080/admin`（需登录）：**左侧模块侧边栏**（工作台 / 内容管理 / 系统管理 / 站点）+ **公众号式内容编辑器**（封面图 / 富文本工具栏 / 摘要 / 预览）。
本轮已生成 `README/handoff.json`：**下一阶段由其他 AI 接手**，接手前先读它。

---

## 阶段路线图

| 阶段 | 内容 | 状态 |
|---|---|---|
| 0 | 需求澄清 + 架构设计 + 承载能力评估 + Excel 数据源分析 | ✅ 已完成 |
| 1 | 工程初始化：Node.js + TS 骨架、PostgreSQL schema 与迁移、Excel 导入管线 | ✅ 已完成 |
| 2 | 规范查询：检索、详情、替代关系溯源链、法规文件板块 | ✅ 已完成 |
| 3 | 内容发布（解读 / 蒸馏博客）+ 审核工作流 + RBAC + 后台管理系统 | 🟡 主体完成（认证 / RBAC / 内容 / 审核 / 用户管理已落地） |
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

### 阶段 2（收尾会话）

**A. 界面信息架构（用户明确要求）**

- [x] 站点导航只保留「规范查询」（法规文件移出导航）
- [x] 首页「按专业领域 / 按发布机构 / 使用说明」三面板 + 导航的「法规文件」全部整合进检索页**筛选区**
- [x] 首页在「检索」submit 旁新增「筛选」按钮，精确跳转到 `/search?q=`
- [x] **筛选区改为横向 chip 按钮**：状态 / 专业领域 / 标准类别 / 发布机构 / 其他板块（法规文件入口）/ 使用说明 六组，每组下横向排列、空间不够自动换行
- [x] **取消筛选项右侧的计数**；发布机构由 select 下拉改为 chip 按钮；法规板块页筛选区同步改造
- [x] **筛选区按维度折叠 + 侧栏吸顶内部滚动**（ADR-030）：chip 化后实测侧栏高达 3,093px，「翻很久」的问题没解决；改为六个 `<details>` 分组（默认只展开「状态」「其他板块」，已选维度自动展开）+ 侧栏 `sticky` + `max-height: calc(100vh - 32px)` + 内部滚动。实测侧栏 **3,093px → 489px**，展开「专业领域」为 688px（内部滚动承接）；窄屏 ≤860px 取消吸顶、筛选栏仍排结果之后

**B. 替代关系方向修正（真实数据 bug）**

- [x] 发现 **1,126 组互替环**：`DL/T1022-2015` ↔ `DL/T1022-2006` 互指
- [x] 根因：源数据在**旧标准行**把「被新标准代替」填成「替代标准列 = 新标准号」，且多未写「被…代替」关键词，解析器判反方向
- [x] 修复：新增 `yearOfCode()`，目标标准号年份晚于本标准号时改判为 `replaced_by`（标准不可能替代更新的标准）
- [x] 修复后互替环 **0**，关系图成为 DAG；关系数 6,601 → **5,473**（`replaces` 2,817 / `replaced_by` 2,656），已解析 2,659 / 未解析 158；其余口径完全不变
- [x] 关键词明确写「被…代替」的以关键词为准；无年份标准号不判定

**C. 替代关系溯源链**

- [x] `getRelationChain()` 服务端递归 CTE（深度上限 6、`NOT target_id = ANY(path)` 防环）+ `buildChainTree()` 纯函数组织成树
- [x] 新增 `views/partials/chain.ejs` 递归渲染 + `.chain` 样式
- [x] 详情页改为「替代关系与溯源链」两栏：左「本标准替代的旧标准」逐级回溯 / 右「替代本标准的标准」逐级向前；源数据未收录的标注「源数据未收录」
- [x] 实测链深 2：`DL/T 737-2000 → DL/T 737-2010 → DL/T 737-2021` 正确逐级缩进

**D. 中文召回增强**

- [x] 新增 `bigramsOf()`，导入时把规范化名称切成二元组存入 `standards.name_bigrams text[]`（迁移 `003_search_bigrams.sql`，GIN 索引）
- [x] 23,244 行全覆盖，平均 15 个/行；主表 30MB → 48MB（2C4G 无压力）
- [x] 子串零结果时走二元组近似召回：二元组 ≥3 允许缺 1（覆盖词序颠倒），≤2 需全命中；命中 GIN 索引 **0.6ms**
- [x] 结果显式标记 `fuzzy=true`，页面提示「没有找到完全匹配，以下是近似结果」
- [x] 实测：「工程设计规程调度」→ 精准命中《电力调度数据网络工程设计规程》1 条；「规程设计」→ 471 条 fuzzy；「火力发电厂」→ 493 条 fuzzy=false

**E. 本次发现并修复的页面缺陷**

- [x] **多级替代链详情页 500**（如 `/standards/8729`）：根因是 EJS 的 `include` 路径**相对当前模板所在目录**解析，`views/partials/chain.ejs` 里的 `include('partials/chain')` 被解析成 `views/partials/partials/chain.ejs`（不存在）。链深 1 正常、链深 ≥ 2 必崩
- [x] 修复：`chain.ejs` 内部改用 `include('chain')`；补回归测试「多级替代链的详情页正常渲染」（递归 CTE 找链深 ≥ 2 的标准，断言 200 且渲染出两层以上 `.chain` 容器）
- [x] `APP_VERSION` 0.1.5 → **0.1.7**（`.env.example` 同步）

**F. 测试与验证**

- [x] 容器内 `npm run typecheck` 通过；`npm test` **85 项全部通过**（新增 3 项：多级替代链详情页渲染、筛选区按维度折叠且默认只展开 2 个、已选维度自动展开）
- [x] 浏览器实测：筛选区 chip 布局（5 组、90 个 chip、0 个计数）、导航仅「规范查询」、详情页两级链正确缩进、控制台 **0 条 warn/error**
- [x] 新增 ADR：**ADR-026**（替代关系方向按年份判定）、**ADR-027**（二元组 + GIN 替代 zhparser 镜像）、**ADR-028**（溯源链用服务端递归 CTE，不引入图表库）、**ADR-029**（EJS 嵌套 include 用相对当前模板目录的路径）、**ADR-030**（筛选区按维度折叠 + 侧栏吸顶内部滚动）

### 阶段 3（本次会话）

**A. 修掉空检索的跳转问题（用户明确要求）**

- [x] 反馈原文：「点击未输入时检索后回跳转到 `http://127.0.0.1:8080/search?q=`，逻辑应该是提醒未输入」
- [x] 三个检索表单（首页 / 检索页 / 法规页）加 `data-require-query` 标记
- [x] 新增 `app/public/static/app.js`（约 40 行，无框架、无构建链）：拦截空提交，阻止跳转并显示提示
- [x] **服务端 `/search?q=` 保留为「无关键词浏览全部」的合法入口**——首页「筛选」按钮、筛选项、统计卡片、翻页都依赖它（ADR-035）
- [x] 提示文案按页面区分：首页/检索页「请输入标准号或名称后再检索。」，法规页「请输入名称或文号后再检索。」
- [x] 实测：首页点「检索」→ 停留原页 + 显示提示；输入关键词后正常跳到 `/search?q=火力发电厂` 并出 20 条结果；检索页清空关键词点检索同样被拦截

**B. 认证与会话**

- [x] 注册 / 登录 / 登出：`/register`、`/login`、`/admin/logout`，页面表单 + JSON API 双通道
- [x] **密码哈希用 Node 内置 scrypt**（N=16384，16 字节随机盐），不引入 bcrypt / argon2 原生依赖（ADR-031）
- [x] **会话存 Redis**（`sx:sess:<sid>`，TTL 7 天），Cookie 只放会话 id（HttpOnly + SameSite=Lax，生产加 Secure）
- [x] CSRF：会话内随机令牌，所有状态变更 API 必须回传 `x-csrf-token`，缺失返回 403
- [x] 密码强度：至少 8 位且含字母与数字；注册用户**不采集手机号 / 邮箱**（ADR-005）
- [x] 新增 `npm run create-admin -- <用户名> [密码]`：创建首个超级管理员（注册流程只给 viewer，无自助提权通道）

**C. RBAC 权限**

- [x] 复用 `002_core.sql` 已有的 `roles` / `permissions` / `role_permissions` / `user_roles` 四表与 10 项权限种子
- [x] 四个角色：super_admin 全部 / reviewer 审核发布 / editor 撰写提交 / viewer 只读
- [x] 注册用户默认只有 **viewer** 角色，需管理员在后台提权
- [x] 后台页面与 API 都按权限拦截：无权限返回 403（实测 viewer 访问 `/admin/users`、`/admin/articles`、`/admin/articles/1` 均 403）
- [x] **「能读内容」取任一内容类权限**：`reviewer` 角色只有 review / publish / offline / edit，没有 `content:create`；若只判 create，审核员能调审核 API 却进不了内容列表与待审队列。已加 `canViewContent()` 与 `requireAnyPermission()`
- [x] 防呆：管理员不能移除自己的超级管理员角色、不能停用自己的账号

**D. 内容发布与审核工作流**

- [x] 内容实体接入 `articles` 表，栏目种子：规范解读 / 蒸馏总结
- [x] **状态机固定路径**：`draft → pending → published`、`pending → draft`（驳回）、`published → offline`、`offline → draft`；**草稿不能直接发布**（ADR-033）
- [x] 每次流转写 `review_logs`（动作、操作人、意见、前后状态快照），详情页可查审核记录
- [x] 只有 draft / offline 可编辑；已发布内容不可直接改（需先下线）
- [x] 公开接口只返回 published 内容

**E. 后台管理系统（浏览器原生表单，不用前端框架）**

- [x] 页面：概览 `/admin`、内容管理 `/admin/articles`、内容编辑 `/admin/articles/:id`、用户管理 `/admin/users`
- [x] 概览页按权限自适应：只读账号看到「无内容管理权限」提示而不是别人的草稿
- [x] 导航栏按权限显示「内容」「用户」入口
- [x] **自实现 urlencoded 表单解析**（Node 内置 `URLSearchParams`），不引入 `@fastify/formbody`（ADR-034）
- [x] 后台页面一律 `Cache-Control: no-store`，不进入 CDN 缓存

**F. 管理员重置密码（用户答复的找回机制）**

- [x] 后台「用户管理」页提供重置密码操作，管理员输入新密码立即生效（ADR-032）
- [x] 记录 `password_reset_by` / `password_reset_at` / `password_reset_note`（备注可写「用户申请重置」）
- [x] 用户可自助改密码，但**必须先校验原密码**
- [x] 实测：管理员重置 → 用新密码登录成功；旧密码失效

**G. 顺带修掉的问题**

- [x] **后台表单页被挤成 267px 宽**：`.wrap` 在 body 的 column flex 容器里因 `margin: 0 auto` 收缩到内容宽度，`flex: 1 0 auto` 又覆盖了 `width`。修复：`.wrap` 显式 `width: 100%` + `main.wrap` 加 `align-self: stretch`，实测后台 1120px / 面板 1080px；公开站点三个页面复验未受影响
- [x] 文章编辑页栏目显示「未分类」：摘要对象缺 `categoryId`，补上并加入 SELECT
- [x] 后台时间显示原始 JS Date 字符串，统一格式化为 `YYYY-MM-DD HH:mm`
- [x] 详情页模板缺 `description` 变量导致后台错误页 500，补上
- [x] 表单 POST 返回 415：Fastify 默认不解析 urlencoded，自实现 content type parser

**H. 测试与验证**

- [x] 容器内 `npm run typecheck` 通过；`npm test` **108 项全部通过**（新增 27 项：`auth.test.ts` 11 项、`content.test.ts` 11 项、空检索提示 1 项、筛选区折叠等阶段 2 补充 4 项）
- [x] 生产镜像 `docker build --target runtime` 通过；实际启动容器验证 `/healthz` 200（env=production, version=0.2.1）、登录页 200、`dist/auth/*` 与 `views/admin/*` 均已 COPY、`node dist/auth/bootstrap.js` 可创建超级管理员
- [x] 浏览器实测：登录 → 概览 → 新建内容（中文标题正常）→ 内容列表 → 用户管理，渲染正常、控制台 **0 条 warn/error**
- [x] 新增 ADR：**ADR-031**（会话存 Redis + scrypt 密码）、**ADR-032**（密码找回 = 管理员重置）、**ADR-033**（内容审核状态机）、**ADR-034**（后台用原生表单不用前端框架）、**ADR-035**（空检索前端拦截 / 服务端保留浏览入口）

### 阶段 3 深化改造（本次会话：公众号式编辑器 + 后台侧边栏）

**A. 首页导航增加后台管理入口（用户要求 1）**

- [x] 顶栏导航在「规范查询」右侧新增「后台管理」，指向 `/admin`；未登录时由 `requireAdminSession` 跳转 `/login?next=/admin`
- [x] 实测首页导航文本为「规范查询 / 后台管理」

**B. 新建内容页改为公众号式发布（用户要求 2）**

- [x] 重写 `views/admin/article-form.ejs`：左侧正文画布（大标题输入 + 格式工具栏 + contenteditable 正文 + 字数统计 + 保存栏），右侧属性栏（封面图 / 摘要 / 栏目）
- [x] 工具栏 19 个动作：加粗 / 斜体 / 下划线 / 删除线 / H2 / H3 / 正文 / 引用 / 无序列表 / 有序列表 / 左对齐 / 居中 / 插入链接 / 插入图片 / 分割线 / 清除格式 / 撤销 / 重做
- [x] 封面图与正文图片上传：前端读文件转 base64 → `POST /api/v1/admin/media` → 图片字节存 PostgreSQL（`media_files` BYTEA），公开读 `/media/:id`（长缓存 + nosniff）
- [x] 摘要支持「从正文提取」一键生成；留空时保存自动截取正文开头 120 字
- [x] 正文预览（展开 / 收起），HTML 源码折叠区可手工改（无 JS 时仍可编辑）
- [x] **正文入库前一律白名单净化**（`app/src/util/sanitize.ts`）：标签 / 属性 / style 声明 / URL 协议全白名单，事件处理器全剥，`javascript:` `data:` 拦截，`target=_blank` 自动补 `rel="noopener noreferrer nofollow"`；读取渲染时再兜底净化一次（ADR-036）
- [x] 顺带修掉两个表单 bug：栏目选「未分类」（提交空值）会被 zod 判为非法导致整页 400；新建校验失败时表单会 POST 到 `/admin/articles/undefined/update`

**C. 后台重设计：左侧模块侧边栏（用户要求 3）**

- [x] 后台改为两栏：左侧固定侧边栏 + 右侧内容区（`admin-shell` 栅格，1280px 下侧栏 228px / 内容区 994px）
- [x] 侧边栏按「工作台 / 内容管理 / 系统管理 / 站点」四组归类，当前模块高亮
- [x] **导航结构集中在 `app/src/routes/admin-nav.ts`**（`buildAdminNav`），模板只负责渲染；以后加后台模块只改这一个文件
- [x] 条目按权限自动隐藏（viewer 看不到「用户与角色」）；窄屏 ≤860px 退化为单列置顶
- [x] 内容列表加封面缩略图

**D. 数据与迁移**

- [x] 迁移 `005_editor.sql`：`media_files` 表 + `articles` 新增 `cover_media_id` / `content_format` / `digest` / `view_count` + 正文长度约束 + （栏目, 状态, 发布时间）索引
- [x] 文章仓储写入路径统一净化正文、缺省自动生成摘要，读取路径兜底净化

**E. 测试与验证**

- [x] 容器内 `npm run typecheck` 通过；`npm test` **132 项全部通过**（新增 `sanitize.test.ts` 18 项、`editor.test.ts` 6 项）
- [x] 浏览器实测：登录 → 后台概览（侧边栏 4 组 8 个入口）→ 新建内容页（工具栏 19 个按钮，封面 / 摘要 / 栏目 / 预览齐备）
- [x] 浏览器实测编辑器功能：输入正文 → 全选 → 加粗（`<b>`）→ 斜体（`<i>`）→ 引用（`<blockquote>`）→ 无序列表（`<ul><li>`）→ 摘要自动提取 → 预览展开；隐藏源码框同步为 `<b><i>…</i></b>`
- [x] `APP_VERSION` 0.2.1 → **0.3.0**（`.env.example` 同步）
- [x] 新增 ADR：**ADR-036**（富文本编辑器 + HTML 白名单净化）、**ADR-037**（后台左侧模块导航）

**F. 交接**

- [x] 生成 `README/handoff.json`（本轮用户明确要求「下一阶段转由其他 AI 接手」）

### 阶段 2 实测记录（累计）

| 项 | 结果 |
|---|---|
| 路由探测 | `/` `/search` `/standards/1` `/standards/8729` `/regulations` `/api/v1/*` 全部 200；`/nope` 404 |
| 检索性能 | `EXPLAIN ANALYZE`：关键词检索命中 `idx_standards_name_trgm` / `idx_standards_code_trgm`，**2.27 ms**；领域+状态筛选 **0.95 ms**；二元组近似召回 **0.6 ms**（GIN 索引） |
| 页面响应 | 首页 9ms、检索 25ms、详情 13ms、法规 17ms、联想 3ms（应用日志） |
| 浏览器核验 | 内置浏览器实测首页 / 检索 / 详情（含多级链）/ 法规板块，渲染正常、控制台 **0 条 warn/error**；桌面 1280px 与窄屏 639px 均已视觉核验；侧栏高度实测 489px（展开专业领域 688px），窄屏下 `position: static`、结果优先 |
| 方向规则复核 | 全量 5,315 条已解析关系按标准号尾部年份复核：`replaces` 中目标年份不早于本标准的 **0 条**，`replaced_by` 中目标年份不晚于本标准的 **0 条**；另有 31 条无年份标准号按 ADR-026 不判定 |
| 生产镜像 | `docker build --target runtime` 通过；实际启动容器验证 `/healthz` 200（env=production）、详情页渲染、API 正常。**已修复 runtime 阶段漏 COPY `views/` 的问题**（否则上线后所有页面 500） |
| 生产命令 | 用生产镜像实测 `node dist/db/migrate.js`（幂等跳过已执行迁移）与 `node dist/import/cli.js`，**结果口径与开发态完全一致** |
| 生产覆盖配置 | `docker compose -f docker-compose.yml -f docker-compose.prod.yml config` 校验通过：app `target: runtime`、`NODE_ENV=production`、只挂 `./data:/data:ro` |
| 冲突组 | 标准 1822：主表「待确认」，3 条原始行（现行 / 已废止 ×2）全部展示 |

---

## 未完成 / 阻塞点

| # | 项 | 影响 | 需要谁 |
|---|---|---|---|
| 1 | ~~中文全文检索未做~~ → **已做二元组近似召回**（ADR-027）：精确子串优先，零结果时二元组兜底并标注 fuzzy。**仍非真正的词级分词**，zhparser 保留为可选增强 | 极端长句/同义词召回仍有限 | 阶段 3 之后可选 |
| 2 | ~~替代关系图谱未可视化~~ → **已用递归 CTE 溯源链渲染**（ADR-028），链深实测 ≤2，列表足够 | 无 | 已解决 |
| 3 | **变更历史无数据**：详情页已实现展示，但导入管线是全量重载，**未写入 `standard_change_events`** | ADR-006 要求变更事件可追溯；增量导入时补 | 阶段 3 后续 |
| 4 | **Redis 已接入会话存储**（ADR-031），但**站点字典与统计仍用进程内 60 秒缓存** | 多实例部署时会失效；当前单实例无影响 | 阶段 5 |
| 5 | **未部署到服务器**：本次只在本地 Docker 跑通；无服务器访问权限 | 上线属阶段 5。生产镜像与生产命令已实测，只差在服务器上执行 | 用户 |
| 6 | ~~桌面宽度布局未做视觉核验~~ → **已核验**：1280px 宽度验证页实测首页与检索页，双栏筛选区、来源明细宽表、统计卡片五列排布均正常 | 无 | 已解决 |
| 7 | **依赖安全告警**：生产依赖 `npm audit --omit=dev` 报 2 条 high（`xlsx@0.18.5` 无补丁；`zod@3.x` 需升 4.6.7，破坏性）；含开发依赖共 8 条。生产依赖当前不可利用。**2026-12-09 用户决定：zod 暂不升级** | 用户上传 Excel 之前必须换解析器 | 已决策 |
| 8 | ~~密码找回机制未定~~ → **已定（ADR-032）**：由管理员在后台管理系统重置密码；已实现并实测 | 无 | 已解决 |
| 9 | 团队规模、编辑 / 审核员人数、是否需要栏目级数据权限 | 决定 RBAC 深度。**用户明确：等后台管理系统完成后再处理，本次不做动作**（当前先做「角色 → 全站权限」，不做栏目级数据权限） | 用户（后续） |
| 10 | 边缘安全加速套餐额度、CDN 回源是否计入 6Mbps / 600GB 待核实 | 影响容量上限数字 | 用户 |
| 11 | 7 组状态冲突（19 行）保留原数据不裁决；77 组排版差异、52 行标准号缺失、26 行状态「未知」待人工确认 | 不阻塞 | 用户（可选） |
| 12 | 脏机构值「能源」（43 条）需人工归类 | 不阻塞 | 用户 |

---

## 下一步计划

**阶段 3（后续）**
1. 增量导入 + 写入 `standard_change_events`（阻塞点 3）—— 全量重载会破坏已发布内容与关联，必须改增量
2. 规范 ↔ 解读文章的关联维护界面（`article_standard_links` 表已建，后台暂未提供关联操作）
3. 内容公开页（解读 / 蒸馏的列表与详情），当前只有后台管理端与 JSON API
4. 栏目级数据权限（用户明确：等后台管理系统完成后再处理）

**阶段 5（上线）**
1. 服务器上 `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`，再执行 `migrate:prod` 与 `import:standards:prod`（两条命令均已用生产镜像实测）
2. **创建首个超级管理员**：`docker compose exec app npm run create-admin -- admin <密码>`（生产用 `create-admin:prod`）
3. CDN 配置、HTTPS、ICP / 公安备案、监控、备份与恢复演练

---

## 关键路径清单

| 路径 | 说明 |
|---|---|
| `README/README.md` | 协作协议（AI 必读） |
| `README/status.md` | 本文件 |
| `README/decisions.md` | ADR 决策记录（ADR-001 ~ ADR-037） |
| `README/handoff.json` | 交接协议（**本轮已生成**，下一阶段 AI 接手必读） |
| `docs/架构设计-v1.md` | 架构设计与承载能力评估（已按 ADR-018/022/023 加注修订） |
| `docker-compose.yml` | 四容器编排，本地与服务器共用（app 指向 **dev** 目标） |
| `docker-compose.prod.yml` | **生产覆盖配置**，app 改用 `runtime` 目标；上线必须叠加使用 |
| `app/src/app.ts` | `buildApp()`：注册健康检查、API 与页面路由（测试用 `inject`） |
| `nginx/nginx.conf` | 反向代理 + `/static/` 直出 |
| `app/src/repositories/` | 读取层：`standards.ts`（SQL，含 `getRelationChain`）+ `query.ts`（纯函数，含 `buildChainTree`） |
| `app/src/routes/` | `api.ts`（JSON API）+ `pages.ts`（SSR 页面）+ `auth.ts` / `content.ts` / `admin.ts` / `admin-pages*.ts`（阶段 3） |
| `app/src/auth/` | `password.ts`（scrypt）、`session.ts`（Redis 会话）、`rbac.ts`（角色权限）、`guard.ts`（鉴权守卫）、`csrf.ts`、`bootstrap.ts`（建管理员） |
| `app/src/repositories/articles.ts` | 内容读取与审核状态流转 |
| `app/views/admin/` | 后台管理系统模板（layout / foot / **sidebar** / index / articles / article-form / users） |
| `app/src/import/` | `normalize.ts`（含 `yearOfCode`、`bigramsOf`）、`parser.ts`、`grouping.ts`、`pipeline.ts` |
| `app/views/` | EJS 模板（partials / index / search / regulations / detail / error） |
| `app/public/static/app.css` | 站点样式（改动须同时提升 `APP_VERSION`） |
| `app/migrations/` | `001_standards.sql` / `002_core.sql` / `003_search_bigrams.sql` / `004_stage3.sql` / **`005_editor.sql`** |
| `app/tests/` | normalize / import-counts / present / repo-db / pages / auth / content / **sanitize** / **editor**（共 132 项） |
| `app/public/static/app.js` | 轻量脚本：空检索拦截（ADR-035） |
| `app/public/static/editor.js` | 后台内容编辑器脚本：工具栏 / 封面与正文图片上传 / 摘要提取 / 预览（ADR-036） |
| `app/src/util/sanitize.ts` | 富文本 HTML 白名单净化器（写前净化 + 读前兜底，ADR-036） |
| `app/src/repositories/media.ts` + `app/src/routes/media.ts` | 图片存取与 `/media/:id` 公开读取（ADR-036） |
| `app/src/routes/admin-nav.ts` | 后台左侧模块导航结构定义（ADR-037） |
| `scripts/dedup_standards.py` | Excel 离线复核工具（**不是导入路径**） |
| `data/规范标准汇总总表_原始.xlsx` | 原始数据源（只读，容器内挂载为 `/data`） |
| `规范标准汇总总表_去重版.xlsx` | 阶段 0 去重副本（仅供人工比对） |

---

## 决策索引

详见 `README/decisions.md`：

ADR-001 单体架构 ｜ ADR-002 PostgreSQL 一库多用 ｜ ADR-003 CDN 必选 ｜ ADR-004 不提供全文 ｜ ADR-005 账号密码注册 ｜ ADR-006 一期取消变更提醒 ｜ ADR-007 法规文件独立板块 ｜ ADR-008 私有字段不入库 ｜ ADR-009 组合唯一键 ｜ ADR-010 状态冲突不裁决（约束由 ADR-018 修订） ｜ ADR-011 Node.js+TS ｜ ADR-012 Excel 样式容错（由 ADR-019 修订） ｜ ADR-013 去重不剥离版本后缀 ｜ ADR-014 状态归一化 ｜ ADR-015 机构归一化 ｜ ADR-016 协作协议与 Git ｜ ADR-017 全流程 Docker 化 ｜ ADR-018 主表一条 + 溯源表全保留 ｜ ADR-019 xlsx@0.18.5 解析器选型 ｜ ADR-020 标准号正则允许数字前缀 ｜ ADR-021 不引入 ORM + CommonJS ｜ ADR-022 Fastify SSR + EJS（不引入 Nuxt/Next） ｜ ADR-023 检索用 pg_trgm + 子串匹配（已由 ADR-027 补充） ｜ ADR-024 静态资源 nginx 直出 + 版本参数 ｜ ADR-025 生产部署必须叠加 docker-compose.prod.yml ｜ **ADR-026 替代关系方向按发布年份判定** ｜ **ADR-027 中文召回用二元组 + GIN 索引，不自建 zhparser 镜像** ｜ **ADR-028 溯源链用服务端递归 CTE，不引入图表库** ｜ **ADR-029 EJS 嵌套 include 用相对当前模板目录的路径** ｜ **ADR-030 筛选区按维度折叠 + 侧栏吸顶内部滚动** ｜ **ADR-031 会话存 Redis + scrypt 密码哈希** ｜ **ADR-032 密码找回 = 管理员重置** ｜ **ADR-033 内容审核状态机** ｜ **ADR-034 后台用原生表单不用前端框架** ｜ **ADR-035 空检索前端拦截 / 服务端保留浏览入口** ｜ **ADR-036 富文本编辑器 + HTML 白名单净化（不引入第三方编辑器库）** ｜ **ADR-037 后台左侧模块侧边栏导航（结构集中在 admin-nav.ts）**

---

## 环境备忘（换 AI 必读）

- 工作目录：`D:\Agent\StandardX System`
- **宿主机禁止执行 `npm` / `pnpm`**（`npm.ps1` 被 PowerShell 执行策略拦截）；一律 `docker compose exec -T app npm run <script>`
- **新增源码文件后 `tsx watch` 不会自动加载新路由，必须 `docker compose restart app`**
- 模板与静态文件是 bind mount，改完无需重建镜像；新增 npm 依赖需在容器内 `npm install`（会写入命名卷与 `package.json`）
- 数据库查询：`docker compose exec -T postgres psql -U standardx -d standardx -c "..."`
- **创建超级管理员**：`docker compose exec -T app npm run create-admin -- <用户名> [密码]`（不传密码则随机生成并只打印一次）
- 后台管理入口：`http://127.0.0.1:8080/admin`；本地调试账号由 `create-admin` 命令创建，**密码不入库、不写入仓库**
- 静态资源由 nginx 从宿主机 `./app/public` 直出，**不打包进 runtime 镜像**；新增静态文件无需重建镜像，但**改 `app/public/` 下的文件必须提升 `APP_VERSION`**
- **EJS `include` 路径相对当前模板自身所在目录解析**：`views/` 根下的模板用 `include('partials/xxx')`；`views/partials/` 下的模板自包含时用 `include('xxx')`（ADR-029）
- `.gitattributes` 已跟踪（`* text=auto eol=lf`），Windows 提交到 Ubuntu 不会因换行符出问题
- 本机无 LibreOffice、无 pandas（仅 openpyxl 3.1.5）、Python 3.12.10
