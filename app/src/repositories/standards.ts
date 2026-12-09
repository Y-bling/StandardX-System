/**
 * 规范库读取层（阶段 2）。
 *
 * 口径约束：
 * - 主表 standards 每个 (code_norm, name_norm) 一条；冲突组 status='待确认'（ADR-018）。
 * - 详情页必须聚合 standard_source_rows 展示各来源状态（ADR-010 / ADR-018）。
 * - 关系双向存储，但目标可能缺失（target_id 为空），因此详情页同时查「出边」与「入边」并去重。
 * - 日期一律用 to_char 在 SQL 侧格式化为 YYYY-MM-DD，避免 node-pg 把 DATE 解析成带时区的 Date。
 */
import { pool } from '../db/pool';
import { normCode, normName } from '../import/normalize';
import { likeEscape, tokenize } from './query';

export { likeEscape, tokenize } from './query';

export type RecordType = 'standard' | 'regulation';

export interface StandardListItem {
  id: number;
  code: string;
  name: string;
  status: string;
  category: string | null;
  domain: string | null;
  issuingBodyRaw: string | null;
  publishDate: string | null;
  implementDate: string | null;
  abolishDate: string | null;
  conflictPending: boolean;
  sourceRowCount: number;
  recordType: string;
}

export interface SearchInput {
  q?: string;
  status?: string;
  domain?: string;
  category?: string;
  bodyId?: number;
  recordType: RecordType;
  page: number;
  size: number;
}

export interface SearchResult {
  items: StandardListItem[];
  total: number;
  page: number;
  size: number;
  /** 当前查询条件下（不含状态筛选）的各状态条数，用于筛选栏 */
  statusCounts: Record<string, number>;
}

export interface RelationView {
  type: 'replaces' | 'replaced_by';
  otherId: number | null;
  otherCode: string;
  otherCodeNorm: string;
  otherName: string | null;
  otherStatus: string | null;
  detail: string | null;
  /** 目标标准不在库中（源数据未收录） */
  unresolved: boolean;
}

export interface SourceRowView {
  id: number;
  sourceSeq: string | null;
  statusRaw: string | null;
  categoryRaw: string | null;
  domainRaw: string | null;
  codeRaw: string | null;
  nameRaw: string | null;
  publishDateRaw: string | null;
  implementDateRaw: string | null;
  abolishDateRaw: string | null;
  replacedRaw: string | null;
  relationRaw: string | null;
  issuingBodyRaw: string | null;
  sourceUrl: string | null;
}

export interface StandardDetail extends StandardListItem {
  statusRaw: string | null;
  sourceUrl: string | null;
  issuingBodies: { id: number; name: string; province: string | null }[];
  sourceRows: SourceRowView[];
  relations: RelationView[];
  changeEvents: { field: string; oldValue: string | null; newValue: string | null; source: string; createdAt: string }[];
}

const LIKE_ESC = "ESCAPE '\\'";

const LIST_COLUMNS = `
  s.id,
  s.code,
  s.name,
  s.status,
  s.category,
  s.domain,
  s.issuing_body_raw,
  to_char(s.publish_date, 'YYYY-MM-DD')   AS publish_date,
  to_char(s.implement_date, 'YYYY-MM-DD') AS implement_date,
  to_char(s.abolish_date, 'YYYY-MM-DD')   AS abolish_date,
  s.conflict_pending,
  s.source_row_count,
  s.record_type
`;

interface BuiltFilter {
  where: string;
  values: unknown[];
}

function buildFilter(input: SearchInput, opts: { skipStatus?: boolean } = {}): BuiltFilter {
  const clauses: string[] = ['s.record_type = $1'];
  const values: unknown[] = [input.recordType];
  const add = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };

  if (!opts.skipStatus && input.status) clauses.push(`s.status = ${add(input.status)}`);
  if (input.domain) clauses.push(`s.domain = ${add(input.domain)}`);
  if (input.category) clauses.push(`s.category = ${add(input.category)}`);
  if (input.bodyId) {
    clauses.push(
      `EXISTS (SELECT 1 FROM standard_issuing_bodies sib
        WHERE sib.standard_id = s.id AND sib.issuing_body_id = ${add(input.bodyId)})`,
    );
  }

  for (const token of tokenize(input.q)) {
    const codeTerm = likeEscape(normCode(token));
    const nameTerm = likeEscape(normName(token));
    if (!codeTerm && !nameTerm) continue;
    const pc = add(codeTerm);
    const pn = add(nameTerm);
    clauses.push(
      `(s.code_norm ILIKE '%' || ${pc} || '%' ${LIKE_ESC}
        OR s.name_norm ILIKE '%' || ${pn} || '%' ${LIKE_ESC})`,
    );
  }

  return { where: clauses.join(' AND '), values };
}

function mapListItem(row: Record<string, unknown>): StandardListItem {
  return {
    id: Number(row.id),
    code: String(row.code ?? ''),
    name: String(row.name ?? ''),
    status: String(row.status ?? ''),
    category: (row.category as string | null) ?? null,
    domain: (row.domain as string | null) ?? null,
    issuingBodyRaw: (row.issuing_body_raw as string | null) ?? null,
    publishDate: (row.publish_date as string | null) ?? null,
    implementDate: (row.implement_date as string | null) ?? null,
    abolishDate: (row.abolish_date as string | null) ?? null,
    conflictPending: Boolean(row.conflict_pending),
    sourceRowCount: Number(row.source_row_count ?? 1),
    recordType: String(row.record_type ?? 'standard'),
  };
}

export async function searchStandards(input: SearchInput): Promise<SearchResult> {
  const { where, values } = buildFilter(input);
  const { where: whereNoStatus, values: valuesNoStatus } = buildFilter(input, { skipStatus: true });

  const q = (input.q ?? '').trim();
  const rankValues = [...values];
  const push = (v: unknown): string => {
    rankValues.push(v);
    return `$${rankValues.length}`;
  };

  let orderBy = 'ORDER BY s.implement_date DESC NULLS LAST, s.id';
  if (q) {
    const codeTerm = likeEscape(normCode(q));
    const nameTerm = likeEscape(normName(q));
    const pCode = push(codeTerm);
    const pCodePrefix = push(`${codeTerm}%`);
    const pCodeLike = push(`%${codeTerm}%`);
    const pNameLike = push(`%${nameTerm}%`);
    const pName = push(nameTerm);
    orderBy = `ORDER BY (
        CASE
          WHEN s.code_norm = ${pCode} THEN 100
          WHEN s.code_norm LIKE ${pCodePrefix} ${LIKE_ESC} THEN 80
          WHEN s.code_norm ILIKE ${pCodeLike} ${LIKE_ESC} THEN 60
          WHEN s.name_norm ILIKE ${pNameLike} ${LIKE_ESC} THEN 40
          ELSE 0
        END
      ) DESC,
      similarity(s.name_norm, ${pName}) DESC,
      s.implement_date DESC NULLS LAST,
      s.id`;
  }

  const pLimit = push(input.size);
  const pOffset = push((input.page - 1) * input.size);

  const listSql = `SELECT ${LIST_COLUMNS} FROM standards s WHERE ${where} ${orderBy} LIMIT ${pLimit} OFFSET ${pOffset}`;
  const countSql = `SELECT count(*)::int AS total FROM standards s WHERE ${where}`;
  const statusSql = `SELECT s.status, count(*)::int AS n FROM standards s WHERE ${whereNoStatus} GROUP BY s.status`;

  const [list, count, statusRows] = await Promise.all([
    pool.query(listSql, rankValues),
    pool.query(countSql, values),
    pool.query(statusSql, valuesNoStatus),
  ]);

  const statusCounts: Record<string, number> = {};
  for (const row of statusRows.rows) {
    statusCounts[String(row.status)] = Number(row.n);
  }

  return {
    items: list.rows.map(mapListItem),
    total: Number(count.rows[0]?.total ?? 0),
    page: input.page,
    size: input.size,
    statusCounts,
  };
}

/** 输入联想：标准号前缀优先，其次名称子串 */
export async function suggestStandards(q: string, limit = 10): Promise<StandardListItem[]> {
  const tokens = tokenize(q);
  if (tokens.length === 0) return [];

  const codeTerm = likeEscape(normCode(q));
  const nameTerm = likeEscape(normName(q));
  const values: unknown[] = [];
  const add = (v: unknown): string => {
    values.push(v);
    return `$${values.length}`;
  };

  const clauses = ['s.record_type = $1'];
  values.push('standard');
  for (const token of tokens) {
    const pc = add(likeEscape(normCode(token)));
    const pn = add(likeEscape(normName(token)));
    clauses.push(
      `(s.code_norm ILIKE '%' || ${pc} || '%' ${LIKE_ESC}
        OR s.name_norm ILIKE '%' || ${pn} || '%' ${LIKE_ESC})`,
    );
  }

  const pCode = add(codeTerm);
  const pCodePrefix = add(`${codeTerm}%`);
  const pLimit = add(limit);

  const sql = `SELECT ${LIST_COLUMNS} FROM standards s
    WHERE ${clauses.join(' AND ')}
    ORDER BY (
      CASE
        WHEN s.code_norm = ${pCode} THEN 100
        WHEN s.code_norm LIKE ${pCodePrefix} ${LIKE_ESC} THEN 80
        ELSE 0
      END
    ) DESC, s.implement_date DESC NULLS LAST, s.id
    LIMIT ${pLimit}`;

  const { rows } = await pool.query(sql, values);
  return rows.map(mapListItem);
}

function invertRelation(type: string): 'replaces' | 'replaced_by' {
  return type === 'replaces' ? 'replaced_by' : 'replaces';
}

export async function getStandardDetail(id: number): Promise<StandardDetail | null> {
  const base = await pool.query(
    `SELECT ${LIST_COLUMNS}, s.status_raw, s.source_url
     FROM standards s WHERE s.id = $1`,
    [id],
  );
  if (base.rows.length === 0) return null;
  const item = mapListItem(base.rows[0]);

  const [sourceRows, outgoing, incoming, bodies, events] = await Promise.all([
    pool.query(
      `SELECT id, source_seq, status_raw, category_raw, domain_raw, code_raw, name_raw,
              publish_date_raw, implement_date_raw, abolish_date_raw,
              replaced_raw, relation_raw, issuing_body_raw, source_url
       FROM standard_source_rows WHERE standard_id = $1 ORDER BY id`,
      [id],
    ),
    pool.query(
      `SELECT r.relation_type, r.target_id, r.target_code_norm, r.relation_detail,
              t.code AS other_code, t.name AS other_name, t.status AS other_status
       FROM standard_relations r
       LEFT JOIN standards t ON t.id = r.target_id
       WHERE r.source_id = $1
       ORDER BY r.relation_type, r.target_code_norm`,
      [id],
    ),
    pool.query(
      `SELECT r.relation_type, r.relation_detail,
              s.id AS other_id, s.code AS other_code, s.name AS other_name, s.status AS other_status
       FROM standard_relations r
       JOIN standards s ON s.id = r.source_id
       WHERE r.target_id = $1
       ORDER BY r.relation_type, s.code`,
      [id],
    ),
    pool.query(
      `SELECT ib.id, ib.name, ib.province
       FROM standard_issuing_bodies sib
       JOIN issuing_bodies ib ON ib.id = sib.issuing_body_id
       WHERE sib.standard_id = $1
       ORDER BY ib.name`,
      [id],
    ),
    pool.query(
      `SELECT field, old_value, new_value, source, to_char(created_at, 'YYYY-MM-DD HH24:MI') AS created_at
       FROM standard_change_events
       WHERE standard_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id],
    ),
  ]);

  const relations: RelationView[] = [];
  const seen = new Set<string>();

  for (const row of outgoing.rows) {
    const type = String(row.relation_type) as 'replaces' | 'replaced_by';
    const otherCodeNorm = String(row.target_code_norm ?? '');
    const key = `${type}|${otherCodeNorm}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const targetId = row.target_id === null || row.target_id === undefined ? null : Number(row.target_id);
    relations.push({
      type,
      otherId: targetId,
      otherCode: String(row.other_code ?? otherCodeNorm),
      otherCodeNorm,
      otherName: (row.other_name as string | null) ?? null,
      otherStatus: (row.other_status as string | null) ?? null,
      detail: (row.relation_detail as string | null) ?? null,
      unresolved: targetId === null,
    });
  }

  for (const row of incoming.rows) {
    const type = invertRelation(String(row.relation_type));
    const otherCodeNorm = normCode(String(row.other_code ?? ''));
    const key = `${type}|${otherCodeNorm}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relations.push({
      type,
      otherId: Number(row.other_id),
      otherCode: String(row.other_code ?? ''),
      otherCodeNorm,
      otherName: (row.other_name as string | null) ?? null,
      otherStatus: (row.other_status as string | null) ?? null,
      detail: (row.relation_detail as string | null) ?? null,
      unresolved: false,
    });
  }

  relations.sort((a, b) => a.type.localeCompare(b.type) || a.otherCodeNorm.localeCompare(b.otherCodeNorm));

  return {
    ...item,
    statusRaw: (base.rows[0].status_raw as string | null) ?? null,
    sourceUrl: (base.rows[0].source_url as string | null) ?? null,
    issuingBodies: bodies.rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      province: (r.province as string | null) ?? null,
    })),
    sourceRows: sourceRows.rows.map((r) => ({
      id: Number(r.id),
      sourceSeq: (r.source_seq as string | null) ?? null,
      statusRaw: (r.status_raw as string | null) ?? null,
      categoryRaw: (r.category_raw as string | null) ?? null,
      domainRaw: (r.domain_raw as string | null) ?? null,
      codeRaw: (r.code_raw as string | null) ?? null,
      nameRaw: (r.name_raw as string | null) ?? null,
      publishDateRaw: (r.publish_date_raw as string | null) ?? null,
      implementDateRaw: (r.implement_date_raw as string | null) ?? null,
      abolishDateRaw: (r.abolish_date_raw as string | null) ?? null,
      replacedRaw: (r.replaced_raw as string | null) ?? null,
      relationRaw: (r.relation_raw as string | null) ?? null,
      issuingBodyRaw: (r.issuing_body_raw as string | null) ?? null,
      sourceUrl: (r.source_url as string | null) ?? null,
    })),
    relations,
    changeEvents: events.rows.map((r) => ({
      field: String(r.field),
      oldValue: (r.old_value as string | null) ?? null,
      newValue: (r.new_value as string | null) ?? null,
      source: String(r.source),
      createdAt: String(r.created_at ?? ''),
    })),
  };
}

export interface MetaInfo {
  counts: {
    standards: number;
    regulations: number;
    current: number;
    abolished: number;
    upcoming: number;
    conflicts: number;
    issuingBodies: number;
  };
  domains: { name: string; count: number }[];
  categories: { name: string; count: number }[];
  bodies: { id: number; name: string; count: number }[];
  regulationDomains: { name: string; count: number }[];
  lastImport: { id: number; sourceFile: string; finishedAt: string | null } | null;
}

export async function getMeta(): Promise<MetaInfo> {
  const [counts, domains, categories, bodies, bodiesInUse, regDomains, lastBatch] = await Promise.all([
    pool.query(
      `SELECT
         count(*) FILTER (WHERE record_type = 'standard')::int   AS standards,
         count(*) FILTER (WHERE record_type = 'regulation')::int AS regulations,
         count(*) FILTER (WHERE record_type = 'standard' AND status = '现行')::int    AS current,
         count(*) FILTER (WHERE record_type = 'standard' AND status = '已废止')::int  AS abolished,
         count(*) FILTER (WHERE record_type = 'standard' AND status = '即将实施')::int AS upcoming,
         count(*) FILTER (WHERE conflict_pending)::int           AS conflicts
       FROM standards`,
    ),
    pool.query(
      `SELECT domain AS name, count(*)::int AS n FROM standards
       WHERE record_type = 'standard' AND domain IS NOT NULL
       GROUP BY domain ORDER BY n DESC, domain`,
    ),
    pool.query(
      `SELECT category AS name, count(*)::int AS n FROM standards
       WHERE record_type = 'standard' AND category IS NOT NULL
       GROUP BY category ORDER BY n DESC, category`,
    ),
    pool.query(
      `SELECT ib.id, ib.name, count(*)::int AS n
       FROM issuing_bodies ib
       JOIN standard_issuing_bodies sib ON sib.issuing_body_id = ib.id
       JOIN standards s ON s.id = sib.standard_id
       WHERE s.record_type = 'standard'
       GROUP BY ib.id, ib.name
       ORDER BY n DESC, ib.name
       LIMIT 60`,
    ),
    pool.query(
      `SELECT count(DISTINCT sib.issuing_body_id)::int AS n
       FROM standard_issuing_bodies sib
       JOIN standards s ON s.id = sib.standard_id
       WHERE s.record_type = 'standard'`,
    ),
    pool.query(
      `SELECT domain AS name, count(*)::int AS n FROM standards
       WHERE record_type = 'regulation' AND domain IS NOT NULL
       GROUP BY domain ORDER BY n DESC, domain`,
    ),
    pool.query(
      `SELECT id, source_file, to_char(finished_at, 'YYYY-MM-DD HH24:MI') AS finished_at
       FROM import_batches WHERE status = 'succeeded' ORDER BY id DESC LIMIT 1`,
    ),
  ]);

  const c = counts.rows[0] ?? {};
  return {
    counts: {
      standards: Number(c.standards ?? 0),
      regulations: Number(c.regulations ?? 0),
      current: Number(c.current ?? 0),
      abolished: Number(c.abolished ?? 0),
      upcoming: Number(c.upcoming ?? 0),
      conflicts: Number(c.conflicts ?? 0),
      issuingBodies: Number(bodiesInUse.rows[0]?.n ?? 0),
    },
    domains: domains.rows.map((r) => ({ name: String(r.name), count: Number(r.n) })),
    categories: categories.rows.map((r) => ({ name: String(r.name), count: Number(r.n) })),
    bodies: bodies.rows.map((r) => ({ id: Number(r.id), name: String(r.name), count: Number(r.n) })),
    regulationDomains: regDomains.rows.map((r) => ({ name: String(r.name), count: Number(r.n) })),
    lastImport: lastBatch.rows[0]
      ? {
          id: Number(lastBatch.rows[0].id),
          sourceFile: String(lastBatch.rows[0].source_file),
          finishedAt: (lastBatch.rows[0].finished_at as string | null) ?? null,
        }
      : null,
  };
}
