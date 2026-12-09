-- 005 阶段 3 增强：公众号式内容（封面图 / 富文本 / 摘要 / 阅读量）
-- 依据：ADR-036 富文本编辑器、ADR-037 后台左侧模块导航

-- 1) 封面图：文件存 PostgreSQL（大字节 BYTEA），库只存文件 id 与元信息
--    2C4G 服务器不放本地磁盘，避免容器重建丢图；单图上限 2MB 由应用层校验
CREATE TABLE media_files (
    id          BIGSERIAL PRIMARY KEY,
    filename    TEXT        NOT NULL,
    mime_type   TEXT        NOT NULL,
    byte_size   INTEGER     NOT NULL,
    content     BYTEA       NOT NULL,
    uploaded_by BIGINT REFERENCES users (id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_media_created ON media_files (created_at DESC);

-- 2) 文章接封面与富文本
ALTER TABLE articles ADD COLUMN IF NOT EXISTS cover_media_id BIGINT REFERENCES media_files (id) ON DELETE SET NULL;
ALTER TABLE articles ADD COLUMN IF NOT EXISTS content_format TEXT NOT NULL DEFAULT 'html'
                  CHECK (content_format IN ('html', 'plain'));
-- 摘要独立于正文首段，列表页与分享卡片都用它
ALTER TABLE articles ADD COLUMN IF NOT EXISTS digest TEXT;
-- 阅读量：公众号式内容的基本指标
ALTER TABLE articles ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0;

-- 3) 正文长度上限（应用层也会校验，DB 层兜底）
ALTER TABLE articles ADD CONSTRAINT chk_articles_content_len CHECK (char_length(content) <= 2000000);

-- 4) 列表页按栏目 + 状态检索的索引
CREATE INDEX IF NOT EXISTS idx_articles_category_status ON articles (category_id, status, published_at DESC);
