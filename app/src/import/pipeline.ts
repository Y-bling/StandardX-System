import crypto from 'node:crypto';
import fs from 'node:fs';
import type { PoolClient } from 'pg';
import { pool } from '../db/pool';
import { readStandardsSheet } from './parser';
import { groupRows, GroupedStandard } from './grouping';
import {
  RELATION_KEYWORDS,
  RelationType,
  isRegulation,
  parseDate,
  parseIssuingBodies,
  parseRelations,
  yearOfCode,
  bigramsOf,
} from './normalize';

export interface ImportResult {
  batchId: number;
  sourceFile: string;
  totalRows: number;
  standards: number;
  removedRows: number;
  duplicateGroups: number;
  conflictGroups: number;
  conflictRows: number;
  noCodeRows: number;
  sourceRows: number;
  relations: number;
  unresolvedRefs: number;
  issuingBodies: number;
  regulationRows: number;
  durationMs: number;
}

const CHUNK = 500;

function tuplesOf(rows: unknown[][]): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const tuples: string[] = [];
  rows.forEach((row, r) => {
    const base = r * row.length;
    tuples.push('(' + row.map((_, c) => `$${base + c + 1}`).join(',') + ')');
    values.push(...row);
  });
  return { text: tuples.join(','), values };
}

async function insertStandards(
  client: PoolClient,
  groups: GroupedStandard[],
  batchId: number,
): Promise<Map<GroupedStandard, number>> {
  const idByGroup = new Map<GroupedStandard, number>();
  for (let i = 0; i < groups.length; i += CHUNK) {
    const chunk = groups.slice(i, i + CHUNK);
    const rows = chunk.map((g) => {
      const b = g.best;
      return [
        b.code,
        g.codeNorm,
        b.name,
        g.nameNorm,
        g.status,
        g.conflict ? null : b.status || null,
        b.category || null,
        b.domain || null,
        b.issuingBody || null,
        parseDate(b.publishDate),
        parseDate(b.implementDate),
        parseDate(b.abolishDate),
        b.sourceUrl || null,
        isRegulation(b.domain) ? 'regulation' : 'standard',
        g.conflict,
        g.rows.length,
        batchId,
        bigramsOf(g.nameNorm),
      ];
    });
    const { text, values } = tuplesOf(rows);
    const res = await client.query<{ id: string }>(
      `INSERT INTO standards (
         code, code_norm, name, name_norm, status, status_raw,
         category, domain, issuing_body_raw,
         publish_date, implement_date, abolish_date, source_url,
         record_type, conflict_pending, source_row_count, import_batch_id, name_bigrams
       ) VALUES ${text} RETURNING id`,
      values,
    );
    if (res.rows.length !== chunk.length) {
      throw new Error('标准插入返回行数与输入不一致');
    }
    chunk.forEach((g, r) => idByGroup.set(g, Number(res.rows[r].id)));
  }
  return idByGroup;
}

async function insertSourceRows(
  client: PoolClient,
  groups: GroupedStandard[],
  idByGroup: Map<GroupedStandard, number>,
  batchId: number,
): Promise<number> {
  let inserted = 0;
  let buffer: unknown[][] = [];
  const flush = async (): Promise<void> => {
    if (buffer.length === 0) return;
    const { text, values } = tuplesOf(buffer);
    await client.query(
      `INSERT INTO standard_source_rows (
         standard_id, import_batch_id, source_seq, status_raw, category_raw, domain_raw,
         code_raw, name_raw, publish_date_raw, implement_date_raw, abolish_date_raw,
         replaced_raw, relation_raw, issuing_body_raw, source_url
       ) VALUES ${text}`,
      values,
    );
    inserted += buffer.length;
    buffer = [];
  };

  for (const g of groups) {
    const standardId = idByGroup.get(g);
    if (standardId === undefined) throw new Error('分组缺少主键映射');
    for (const r of g.rows) {
      buffer.push([
        standardId,
        batchId,
        r.seq || null,
        r.status || null,
        r.category || null,
        r.domain || null,
        r.code || null,
        r.name || null,
        r.publishDate || null,
        r.implementDate || null,
        r.abolishDate || null,
        r.replaced || null,
        r.relation || null,
        r.issuingBody || null,
        r.sourceUrl || null,
      ]);
      if (buffer.length >= CHUNK) await flush();
    }
  }
  await flush();
  return inserted;
}

interface RelationDraft {
  sourceId: number;
  targetId: number | null;
  targetCodeNorm: string;
  type: RelationType;
  detail: string | null;
}

async function insertRelations(
  client: PoolClient,
  groups: GroupedStandard[],
  idByGroup: Map<GroupedStandard, number>,
  batchId: number,
): Promise<{ total: number; unresolved: number }> {
  // code_norm -> 代表标准：优先非冲突，其次来源行多，其次 id 小
  const byCode = new Map<string, { id: number; conflict: boolean; count: number }>();
  for (const g of groups) {
    if (!g.codeNorm) continue;
    const id = idByGroup.get(g);
    if (id === undefined) continue;
    const cand = { id, conflict: g.conflict, count: g.rows.length };
    const cur = byCode.get(g.codeNorm);
    const better =
      !cur ||
      (cand.conflict !== cur.conflict && !cand.conflict) ||
      (cand.conflict === cur.conflict && cand.count > cur.count) ||
      (cand.conflict === cur.conflict && cand.count === cur.count && cand.id < cur.id);
    if (better) byCode.set(g.codeNorm, cand);
  }

  const drafts: RelationDraft[] = [];
  let unresolved = 0;

  for (const g of groups) {
    const sourceId = idByGroup.get(g);
    if (sourceId === undefined) continue;

    const sourceYear = yearOfCode(g.codeNorm);
    const merged = new Map<string, { targetCodeNorm: string; type: RelationType; detail: string | null }>();
    for (const row of g.rows) {
      const rel = (row.relation ?? '').trim();
      const detail = RELATION_KEYWORDS.has(rel) ? rel : null;
      for (const p of parseRelations(row.replaced, row.relation)) {
        // 方向判定：源数据在「旧标准」那一行把被替代的新标准号填进了替代标准列，
        // 且多数没写「被…代替」关键词，解析器无法区分方向。
        // 规则：目标年份晚于本标准年份 = 本标准被它替代（replaced_by）。
        // 标准不可能替代比自己更新的标准，因此年份是可靠的方向信号。
        let type = p.type;
        if (type === 'replaces' && sourceYear !== null) {
          const targetYear = yearOfCode(p.targetCodeNorm);
          if (targetYear !== null && targetYear > sourceYear) type = 'replaced_by';
        }
        const k = `${p.targetCodeNorm}\u0000${type}`;
        if (!merged.has(k)) merged.set(k, { targetCodeNorm: p.targetCodeNorm, type, detail });
      }
    }

    for (const rel of merged.values()) {
      const target = byCode.get(rel.targetCodeNorm);
      const targetId = target ? target.id : null;
      if (targetId === sourceId) continue;
      if (targetId === null) unresolved += 1;

      drafts.push({
        sourceId,
        targetId,
        targetCodeNorm: rel.targetCodeNorm,
        type: rel.type,
        detail: rel.detail,
      });

      if (targetId !== null && g.codeNorm) {
        drafts.push({
          sourceId: targetId,
          targetId: sourceId,
          targetCodeNorm: g.codeNorm,
          type: rel.type === 'replaces' ? 'replaced_by' : 'replaces',
          detail: rel.detail,
        });
      }
    }
  }

  let inserted = 0;
  for (let i = 0; i < drafts.length; i += CHUNK) {
    const chunk = drafts.slice(i, i + CHUNK);
    const { text, values } = tuplesOf(
      chunk.map((d) => [d.sourceId, d.targetId, d.targetCodeNorm, d.type, d.detail, batchId]),
    );
    const res = await client.query(
      `INSERT INTO standard_relations (
         source_id, target_id, target_code_norm, relation_type, relation_detail, import_batch_id
       ) VALUES ${text}
       ON CONFLICT (source_id, target_code_norm, relation_type) DO NOTHING`,
      values,
    );
    inserted += res.rowCount ?? 0;
  }

  return { total: inserted, unresolved };
}

async function syncIssuingBodies(
  client: PoolClient,
  groups: GroupedStandard[],
  idByGroup: Map<GroupedStandard, number>,
): Promise<number> {
  const bodyMap = new Map<string, string | null>();
  const aliasPairs = new Map<string, { name: string; raw: string }>();

  for (const g of groups) {
    for (const row of g.rows) {
      const raw = (row.issuingBody ?? '').trim();
      if (!raw) continue;
      for (const ref of parseIssuingBodies(raw)) {
        if (!bodyMap.has(ref.name)) bodyMap.set(ref.name, ref.province);
        aliasPairs.set(`${ref.name}\u0000${raw}`, { name: ref.name, raw });
      }
    }
  }

  const names = [...bodyMap.keys()];
  for (let i = 0; i < names.length; i += CHUNK) {
    const chunk = names.slice(i, i + CHUNK);
    const { text, values } = tuplesOf(chunk.map((n) => [n, bodyMap.get(n) ?? null]));
    await client.query(
      `INSERT INTO issuing_bodies (name, province) VALUES ${text}
       ON CONFLICT (name) DO UPDATE SET province = EXCLUDED.province`,
      values,
    );
  }

  const { rows: bodyRows } = await client.query<{ id: number; name: string }>(
    'SELECT id, name FROM issuing_bodies',
  );
  const idByName = new Map(bodyRows.map((r) => [r.name, Number(r.id)]));

  const aliases = [...aliasPairs.values()];
  for (let i = 0; i < aliases.length; i += CHUNK) {
    const chunk = aliases.slice(i, i + CHUNK);
    const { text, values } = tuplesOf(
      chunk.map((a) => [idByName.get(a.name), a.raw]),
    );
    await client.query(
      `INSERT INTO issuing_body_aliases (issuing_body_id, name_raw) VALUES ${text}
       ON CONFLICT (issuing_body_id, name_raw) DO NOTHING`,
      values,
    );
  }

  const links: unknown[][] = [];
  for (const g of groups) {
    const standardId = idByGroup.get(g);
    if (standardId === undefined) continue;
    const raw = (g.best.issuingBody ?? '').trim();
    if (!raw) continue;
    for (const ref of parseIssuingBodies(raw)) {
      const bodyId = idByName.get(ref.name);
      if (bodyId === undefined) continue;
      links.push([standardId, bodyId]);
    }
  }
  for (let i = 0; i < links.length; i += CHUNK) {
    const chunk = links.slice(i, i + CHUNK);
    const { text, values } = tuplesOf(chunk);
    await client.query(
      `INSERT INTO standard_issuing_bodies (standard_id, issuing_body_id) VALUES ${text}
       ON CONFLICT DO NOTHING`,
      values,
    );
  }

  return names.length;
}

export async function runImport(file: string): Promise<ImportResult> {
  const started = Date.now();
  if (!fs.existsSync(file)) {
    throw new Error(`导入源文件不存在：${file}`);
  }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

  const rows = readStandardsSheet(file);
  const { groups, stats } = groupRows(rows);

  const client = await pool.connect();
  let batchId = 0;
  try {
    await client.query('BEGIN');

    const guard = await client.query<{ articles: string; links: string; events: string }>(
      `SELECT (SELECT count(*) FROM articles) AS articles,
              (SELECT count(*) FROM article_standard_links) AS links,
              (SELECT count(*) FROM standard_change_events) AS events`,
    );
    const g = guard.rows[0];
    if (Number(g.articles) > 0 || Number(g.links) > 0 || Number(g.events) > 0) {
      throw new Error(
        '已存在文章、关联或变更记录，全量重载会破坏数据；请改用增量导入（阶段 3 实现）',
      );
    }

    const batchRes = await client.query<{ id: string }>(
      `INSERT INTO import_batches (source_file, file_sha256, total_rows, status)
       VALUES ($1, $2, $3, 'running') RETURNING id`,
      [file, sha256, rows.length],
    );
    batchId = Number(batchRes.rows[0].id);

    await client.query(
      `TRUNCATE standard_relations, standard_source_rows, standard_issuing_bodies,
                article_standard_links, standard_change_events,
                issuing_body_aliases, issuing_bodies, standards
       RESTART IDENTITY`,
    );

    const idByGroup = await insertStandards(client, groups, batchId);
    const sourceRows = await insertSourceRows(client, groups, idByGroup, batchId);
    const rel = await insertRelations(client, groups, idByGroup, batchId);
    const bodies = await syncIssuingBodies(client, groups, idByGroup);

    const regRes = await client.query<{ n: string }>(
      "SELECT count(*) AS n FROM standards WHERE record_type = 'regulation'",
    );

    await client.query(
      `UPDATE import_batches
          SET kept_rows = $2, removed_rows = $3, conflict_groups = $4, conflict_rows = $5,
              status = 'succeeded', finished_at = now(), note = $6
        WHERE id = $1`,
      [
        batchId,
        groups.length,
        stats.removedRows,
        stats.conflictGroups,
        stats.conflictRows,
        `关系 ${rel.total} 条，其中目标缺失 ${rel.unresolved} 条；发布机构 ${bodies} 个`,
      ],
    );

    await client.query('COMMIT');

    return {
      batchId,
      sourceFile: file,
      totalRows: rows.length,
      standards: groups.length,
      removedRows: stats.removedRows,
      duplicateGroups: stats.duplicateGroups,
      conflictGroups: stats.conflictGroups,
      conflictRows: stats.conflictRows,
      noCodeRows: stats.noCodeRows,
      sourceRows,
      relations: rel.total,
      unresolvedRefs: rel.unresolved,
      issuingBodies: bodies,
      regulationRows: Number(regRes.rows[0].n),
      durationMs: Date.now() - started,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (batchId > 0) {
      await pool
        .query("UPDATE import_batches SET status = 'failed', finished_at = now() WHERE id = $1", [
          batchId,
        ])
        .catch(() => undefined);
    }
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}
