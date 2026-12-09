-- 中文召回增强：名称二元组（bigram）数组 + GIN 索引
--
-- 背景：PG 的 to_tsvector('simple') 对中文不做分词，名称子串匹配虽然精准，
-- 但「电力安全」这类非连续子串查询会零结果（真实名称为「电力工程安全设计规程」）。
-- 方案：导入时把规范化名称切成二元组存入本列，子串零结果时用 @> 近似匹配补召回。
-- 依据：README/decisions.md ADR-026。

ALTER TABLE standards
    ADD COLUMN IF NOT EXISTS name_bigrams text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_standards_bigrams
    ON standards USING gin (name_bigrams);
