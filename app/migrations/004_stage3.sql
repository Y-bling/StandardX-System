-- 004 阶段 3：内容发布 + 审核工作流 + RBAC 落地
-- 依据：docs/架构设计-v1.md §6.2、§6.3；ADR-031 ~ ADR-033
-- 002_core.sql 已建 users / roles / permissions / articles / review_logs 等表，本迁移补齐阶段 3 所需字段与种子数据。

-- 1) 管理员重置密码需要记录操作人与原因（ADR-032：找回机制 = 管理员重置）
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_by BIGINT REFERENCES users (id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_reset_note TEXT;

-- 2) 文章与规范的关联允许写说明文字（解读 / 引用 / 对比）
ALTER TABLE article_standard_links ADD COLUMN IF NOT EXISTS note TEXT;

-- 3) 文章支持定时发布与版本号，审核状态机需要区分草稿与待审
ALTER TABLE articles ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

-- 4) 内容栏目种子数据（解读 / 蒸馏总结）
INSERT INTO categories (slug, name, sort_order) VALUES
  ('interpretation', '规范解读', 10),
  ('distillation', '蒸馏总结', 20)
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

-- 5) 待审核文章的检索索引
CREATE INDEX IF NOT EXISTS idx_articles_pending ON articles (updated_at DESC) WHERE status = 'pending';
