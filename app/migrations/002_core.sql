-- 002 用户 / 权限 / 内容 / 审核 / 开放 API 骨架
-- 依据：docs/架构设计-v1.md §6.2、§6.3、§8
-- 待定项（不阻塞建表）：密码找回机制（ADR-005 约束）、团队规模与栏目级数据权限。

CREATE TABLE users (
    id                          BIGSERIAL PRIMARY KEY,
    username                    TEXT NOT NULL UNIQUE,
    password_hash               TEXT NOT NULL,
    nickname                    TEXT,
    status                      TEXT NOT NULL DEFAULT 'active'
                                CHECK (status IN ('active', 'disabled', 'pending')),
    password_reset_token_hash   TEXT,
    password_reset_expires_at   TIMESTAMPTZ,
    last_login_at               TIMESTAMPTZ,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RBAC 四表
CREATE TABLE roles (
    id          SERIAL PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT
);

CREATE TABLE permissions (
    id          SERIAL PRIMARY KEY,
    code        TEXT NOT NULL UNIQUE,
    description TEXT
);

CREATE TABLE role_permissions (
    role_id       INTEGER NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
    permission_id INTEGER NOT NULL REFERENCES permissions (id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE user_roles (
    user_id BIGINT  NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role_id INTEGER NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, role_id)
);

-- 内容（解读 / 蒸馏总结）
CREATE TABLE categories (
    id         SERIAL PRIMARY KEY,
    slug       TEXT    NOT NULL UNIQUE,
    name       TEXT    NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE articles (
    id           BIGSERIAL PRIMARY KEY,
    title        TEXT        NOT NULL,
    slug         TEXT        NOT NULL UNIQUE,
    summary      TEXT,
    content      TEXT        NOT NULL,
    cover_image  TEXT,
    category_id  INTEGER REFERENCES categories (id) ON DELETE SET NULL,
    author_id    BIGINT REFERENCES users (id) ON DELETE SET NULL,
    status       TEXT        NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'pending', 'published', 'offline')),
    published_at TIMESTAMPTZ,
    view_count   INTEGER     NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_articles_status ON articles (status, published_at DESC);

CREATE TABLE tags (
    id   SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE article_tags (
    article_id BIGINT  NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
    tag_id     INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    PRIMARY KEY (article_id, tag_id)
);

-- 文章 ↔ 规范双向关联（增强核心：查规范看到解读，看解读看到规范状态）
CREATE TABLE article_standard_links (
    article_id    BIGINT NOT NULL REFERENCES articles (id) ON DELETE CASCADE,
    standard_id   BIGINT NOT NULL REFERENCES standards (id) ON DELETE CASCADE,
    relation_type TEXT   NOT NULL DEFAULT '解读'
                  CHECK (relation_type IN ('解读', '引用', '对比')),
    PRIMARY KEY (article_id, standard_id)
);

CREATE INDEX idx_article_standard_links_standard ON article_standard_links (standard_id);

-- 审核日志（状态机：draft → pending → published / reject → draft → offline）
CREATE TABLE review_logs (
    id              BIGSERIAL PRIMARY KEY,
    target_type     TEXT NOT NULL CHECK (target_type IN ('article', 'standard', 'import_batch')),
    target_id       BIGINT NOT NULL,
    action          TEXT NOT NULL
                    CHECK (action IN ('submit', 'approve', 'reject', 'offline', 'reopen')),
    reviewer_id     BIGINT REFERENCES users (id) ON DELETE SET NULL,
    comment         TEXT,
    before_snapshot JSONB,
    after_snapshot  JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_review_logs_target
    ON review_logs (target_type, target_id, created_at DESC);

-- 开放 API（自用 + 未来第三方）
CREATE TABLE api_apps (
    id                 BIGSERIAL PRIMARY KEY,
    name               TEXT NOT NULL,
    app_key            TEXT NOT NULL UNIQUE,
    app_secret_hash    TEXT NOT NULL,
    owner              TEXT,
    scopes             TEXT[] NOT NULL DEFAULT '{}',
    rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
    status             TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'disabled')),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE api_call_logs (
    id          BIGSERIAL,
    app_id      BIGINT REFERENCES api_apps (id) ON DELETE SET NULL,
    endpoint    TEXT        NOT NULL,
    status_code INTEGER,
    latency_ms  INTEGER,
    ip          TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE api_call_logs_default PARTITION OF api_call_logs DEFAULT;

-- 审计日志
CREATE TABLE audit_logs (
    id         BIGSERIAL PRIMARY KEY,
    user_id    BIGINT REFERENCES users (id) ON DELETE SET NULL,
    action     TEXT NOT NULL,
    resource   TEXT,
    ip         TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_user ON audit_logs (user_id, created_at DESC);

-- 角色与权限种子数据
INSERT INTO roles (code, name, description) VALUES
    ('super_admin', '超级管理员', '全部权限'),
    ('reviewer',    '审核员',     '审核与发布'),
    ('editor',      '编辑',       '撰写与提交'),
    ('viewer',      '只读观察员', '仅查看');

INSERT INTO permissions (code, description) VALUES
    ('content:create',  '创建内容'),
    ('content:edit',    '编辑内容'),
    ('content:submit',  '提交审核'),
    ('content:review',  '审核内容'),
    ('content:publish', '发布内容'),
    ('content:offline', '下线内容'),
    ('standard:import', '导入规范数据'),
    ('standard:edit',   '编辑规范数据'),
    ('user:manage',     '管理用户与角色'),
    ('api:manage',      '管理开放 API 应用');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'super_admin';

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN
    ('content:review', 'content:publish', 'content:offline', 'content:edit')
WHERE r.code = 'reviewer';

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN
    ('content:create', 'content:edit', 'content:submit')
WHERE r.code = 'editor';
