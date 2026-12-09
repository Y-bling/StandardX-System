-- 001 规范库域
-- 依据：docs/架构设计-v1.md §6.1、§13.4；README/decisions.md ADR-008/009/010/013/014/015
-- 注意：私有字段「本地存在情况 / 存在路径」按 ADR-008 不建列、不入库。

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 导入批次
CREATE TABLE import_batches (
    id              BIGSERIAL PRIMARY KEY,
    source_file     TEXT        NOT NULL,
    file_sha256     TEXT,
    total_rows      INTEGER     NOT NULL DEFAULT 0,
    kept_rows       INTEGER     NOT NULL DEFAULT 0,
    removed_rows    INTEGER     NOT NULL DEFAULT 0,
    conflict_groups INTEGER     NOT NULL DEFAULT 0,
    conflict_rows   INTEGER     NOT NULL DEFAULT 0,
    status          TEXT        NOT NULL DEFAULT 'running'
                    CHECK (status IN ('running', 'succeeded', 'failed')),
    note            TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ
);

-- 发布机构字典（ADR-015：同一机构多种写法合并；联合发布拆分为多机构；地方标准抽省份维度）
CREATE TABLE issuing_bodies (
    id          SERIAL PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    province    TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE issuing_body_aliases (
    id              SERIAL PRIMARY KEY,
    issuing_body_id INTEGER NOT NULL REFERENCES issuing_bodies (id) ON DELETE CASCADE,
    name_raw        TEXT    NOT NULL,
    UNIQUE (issuing_body_id, name_raw)
);

-- 规范主表：一行 = 一个 (code_norm, name_norm)
-- 状态真冲突组按 ADR-010 不做自动裁决，status 记为「待确认」并置 conflict_pending
CREATE TABLE standards (
    id                BIGSERIAL PRIMARY KEY,
    code              TEXT        NOT NULL,
    code_norm         TEXT        NOT NULL,
    name              TEXT        NOT NULL,
    name_norm         TEXT        NOT NULL,
    status            TEXT        NOT NULL
                      CHECK (status IN ('现行', '已废止', '即将实施', '已修订', '仅公示', '未知', '待确认')),
    status_raw        TEXT,
    category          TEXT,
    domain            TEXT,
    issuing_body_raw  TEXT,
    publish_date      DATE,
    implement_date    DATE,
    abolish_date      DATE,
    source_url        TEXT,
    record_type       TEXT        NOT NULL DEFAULT 'standard'
                      CHECK (record_type IN ('standard', 'regulation')),
    conflict_pending  BOOLEAN     NOT NULL DEFAULT FALSE,
    source_row_count  INTEGER     NOT NULL DEFAULT 1,
    import_batch_id   BIGINT REFERENCES import_batches (id) ON DELETE SET NULL,
    search_tsv        TSVECTOR,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 唯一键：标准号缺失（空串）时不做唯一约束，避免 52 行待补录数据互相冲突
CREATE UNIQUE INDEX uq_standards_key
    ON standards (code_norm, name_norm)
    WHERE code_norm <> '';

CREATE INDEX idx_standards_code_trgm  ON standards USING gin (code_norm gin_trgm_ops);
CREATE INDEX idx_standards_name_trgm  ON standards USING gin (name_norm gin_trgm_ops);
CREATE INDEX idx_standards_search     ON standards USING gin (search_tsv);
CREATE INDEX idx_standards_status     ON standards (status);
CREATE INDEX idx_standards_domain     ON standards (domain);
CREATE INDEX idx_standards_category   ON standards (category);
CREATE INDEX idx_standards_record_type ON standards (record_type);
CREATE INDEX idx_standards_conflict   ON standards (conflict_pending) WHERE conflict_pending;

-- 规范 ↔ 发布机构（联合发布拆分为多行）
CREATE TABLE standard_issuing_bodies (
    standard_id     BIGINT  NOT NULL REFERENCES standards (id) ON DELETE CASCADE,
    issuing_body_id INTEGER NOT NULL REFERENCES issuing_bodies (id) ON DELETE RESTRICT,
    PRIMARY KEY (standard_id, issuing_body_id)
);

-- 原始行溯源：保留每一个来源行（含被合并掉的重复行与状态冲突的每一行）
CREATE TABLE standard_source_rows (
    id                  BIGSERIAL PRIMARY KEY,
    standard_id         BIGINT NOT NULL REFERENCES standards (id) ON DELETE CASCADE,
    import_batch_id     BIGINT REFERENCES import_batches (id) ON DELETE SET NULL,
    source_seq          TEXT,
    status_raw          TEXT,
    category_raw        TEXT,
    domain_raw          TEXT,
    code_raw            TEXT,
    name_raw            TEXT,
    publish_date_raw    TEXT,
    implement_date_raw  TEXT,
    abolish_date_raw    TEXT,
    replaced_raw        TEXT,
    relation_raw        TEXT,
    issuing_body_raw    TEXT,
    source_url          TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_source_rows_standard ON standard_source_rows (standard_id);

-- 替代关系：双向存储（ADR-009 / §6.1）
-- source 侧记录 relation_type；目标不存在于库中时 target_id 为空，仅保留 target_code_norm
CREATE TABLE standard_relations (
    id              BIGSERIAL PRIMARY KEY,
    source_id       BIGINT NOT NULL REFERENCES standards (id) ON DELETE CASCADE,
    target_id       BIGINT REFERENCES standards (id) ON DELETE SET NULL,
    target_code_norm TEXT   NOT NULL,
    relation_type   TEXT    NOT NULL
                    CHECK (relation_type IN ('replaces', 'replaced_by')),
    relation_detail TEXT,
    import_batch_id BIGINT REFERENCES import_batches (id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_standard_relations
    ON standard_relations (source_id, target_code_norm, relation_type);
CREATE INDEX idx_relations_source      ON standard_relations (source_id);
CREATE INDEX idx_relations_target      ON standard_relations (target_id);
CREATE INDEX idx_relations_target_code ON standard_relations (target_code_norm);

-- 变更事件（ADR-006：一期只记录，不做推送）
CREATE TABLE standard_change_events (
    id              BIGSERIAL PRIMARY KEY,
    standard_id     BIGINT NOT NULL REFERENCES standards (id) ON DELETE CASCADE,
    field           TEXT   NOT NULL,
    old_value       TEXT,
    new_value       TEXT,
    source          TEXT   NOT NULL CHECK (source IN ('import', 'manual')),
    import_batch_id BIGINT REFERENCES import_batches (id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_change_events_standard
    ON standard_change_events (standard_id, created_at DESC);

-- 检索向量与 updated_at 维护
-- 说明：当前使用 simple 配置，中文分词能力有限；
-- 阶段 2 接入 zhparser / pg_jieba 需自定义 postgres 镜像，届时只替换本函数。
CREATE OR REPLACE FUNCTION standards_search_trigger() RETURNS trigger AS $$
BEGIN
    NEW.search_tsv := to_tsvector(
        'simple',
        coalesce(NEW.code, '') || ' ' || coalesce(NEW.name, '') || ' ' ||
        coalesce(NEW.category, '') || ' ' || coalesce(NEW.domain, '')
    );
    NEW.updated_at := now();
    RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_standards_search
    BEFORE INSERT OR UPDATE ON standards
    FOR EACH ROW EXECUTE FUNCTION standards_search_trigger();
