import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { likeEscape, tokenize } from '../src/repositories/query';
import type * as Repo from '../src/repositories/standards';

/**
 * 读取层集成测试：需要容器内的 PostgreSQL 且已导入数据。
 * 数据库不可用或未导入时整组跳过，不影响其它测试。
 */
describe('读取层集成', () => {
  let ready = false;
  let repo: typeof Repo | null = null;

  beforeAll(async () => {
    try {
      const mod = await import('../src/repositories/standards');
      const { pool } = await import('../src/db/pool');
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM standards');
      repo = mod;
      ready = Number(rows[0]?.n ?? 0) > 0;
    } catch {
      ready = false;
    }
  });

  afterAll(async () => {
    try {
      const { pool } = await import('../src/db/pool');
      await pool.end();
    } catch {
      /* 数据库不可用时无需关闭 */
    }
  });

  it('tokenize 与 likeEscape（纯函数，不依赖数据库）', () => {
    expect(tokenize(' 火力发电厂  金属 ')).toEqual(['火力发电厂', '金属']);
    expect(tokenize('')).toEqual([]);
    expect(tokenize(undefined)).toEqual([]);
    expect(tokenize('a b c d e f g')).toHaveLength(5);
    expect(likeEscape('100%_x')).toBe('100\\%\\_x');
  });

  it('标准号精确匹配排在最前', async () => {
    if (!ready || !repo) return;
    const result = await repo.searchStandards({
      q: 'GB50790-2013',
      recordType: 'standard',
      page: 1,
      size: 5,
    });
    expect(result.total).toBeGreaterThan(0);
    const first = result.items[0];
    expect(first).toBeDefined();
    expect((first?.code ?? '').replace(/\s+/g, '').toUpperCase()).toBe('GB50790-2013');
  });

  it('名称关键词检索有结果且条数一致', async () => {
    if (!ready || !repo) return;
    const result = await repo.searchStandards({
      q: '火力发电厂',
      recordType: 'standard',
      page: 1,
      size: 20,
    });
    expect(result.total).toBeGreaterThan(0);
    expect(result.items.length).toBeLessThanOrEqual(20);
    for (const item of result.items) {
      const haystack = `${item.code}${item.name}`.replace(/\s+/g, '');
      expect(haystack).toContain('火力发电厂');
    }
  });

  it('状态筛选与状态计数自洽', async () => {
    if (!ready || !repo) return;
    const all = await repo.searchStandards({ recordType: 'standard', page: 1, size: 1 });
    const sum = Object.values(all.statusCounts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(all.total);

    const current = await repo.searchStandards({
      status: '现行',
      recordType: 'standard',
      page: 1,
      size: 5,
    });
    for (const item of current.items) {
      expect(item.status).toBe('现行');
    }
  });

  it('法规板块与技术标准分离', async () => {
    if (!ready || !repo) return;
    const reg = await repo.searchStandards({ recordType: 'regulation', page: 1, size: 5 });
    expect(reg.total).toBeGreaterThan(0);
    for (const item of reg.items) {
      expect(item.recordType).toBe('regulation');
    }
  });

  it('冲突组详情聚合全部原始行（ADR-010 / ADR-018）', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      'SELECT id FROM standards WHERE conflict_pending ORDER BY id',
    );
    expect(rows.length).toBe(7);

    let totalRows = 0;
    for (const row of rows) {
      const detail = await repo.getStandardDetail(Number(row.id));
      expect(detail).not.toBeNull();
      if (!detail) continue;
      expect(detail.conflictPending).toBe(true);
      expect(detail.status).toBe('待确认');
      expect(detail.sourceRows.length).toBeGreaterThan(1);
      const statuses = new Set(detail.sourceRows.map((r) => r.statusRaw).filter(Boolean));
      expect(statuses.size).toBeGreaterThan(1);
      totalRows += detail.sourceRows.length;
    }
    expect(totalRows).toBe(19);
  });

  it('未解析的替代关系标记为源数据未收录', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      'SELECT source_id FROM standard_relations WHERE target_id IS NULL ORDER BY id LIMIT 1',
    );
    expect(rows.length).toBe(1);
    const detail = await repo.getStandardDetail(Number(rows[0].source_id));
    expect(detail).not.toBeNull();
    if (!detail) return;
    const unresolved = detail.relations.filter((r) => r.unresolved);
    expect(unresolved.length).toBeGreaterThan(0);
    for (const rel of unresolved) {
      expect(rel.otherId).toBeNull();
      expect(rel.otherName).toBeNull();
      expect(rel.otherCodeNorm).not.toBe('');
    }
  });

  it('替代关系不存在互替环', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n
       FROM standard_relations a
       JOIN standard_relations b
         ON a.source_id = b.target_id AND b.source_id = a.target_id
        AND a.relation_type = 'replaces' AND b.relation_type = 'replaces'`,
    );
    expect(Number(rows[0].n)).toBe(0);
  });

  it('按年份修正替代方向：旧标准指向新标准时记为被替代', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      "SELECT id FROM standards WHERE code_norm = 'DL/T1022-2006'",
    );
    expect(rows.length).toBe(1);
    const detail = await repo.getStandardDetail(Number(rows[0].id));
    expect(detail).not.toBeNull();
    if (!detail) return;

    const replacedByCodes = detail.chain.replacedBy.map((n) => n.codeNorm);
    expect(replacedByCodes).toContain('DL/T1022-2015');
    // 旧标准不应该是「替代」了新标准
    expect(detail.chain.replaces).toHaveLength(0);

    const { rows: newer } = await pool.query(
      "SELECT id FROM standards WHERE code_norm = 'DL/T1022-2015'",
    );
    const newerDetail = await repo.getStandardDetail(Number(newer[0].id));
    expect(newerDetail?.chain.replaces.map((n) => n.codeNorm)).toContain('DL/T1022-2006');
  });

  it('替代链返回树结构且不重复展开', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      "SELECT source_id FROM standard_relations WHERE relation_type = 'replaces' AND target_id IS NOT NULL LIMIT 1",
    );
    expect(rows.length).toBe(1);
    const detail = await repo.getStandardDetail(Number(rows[0].source_id));
    expect(detail).not.toBeNull();
    if (!detail) return;
    expect(Array.isArray(detail.chain.replaces)).toBe(true);
    expect(Array.isArray(detail.chain.replacedBy)).toBe(true);

    const seen = new Set<number>();
    const walk = (nodes: { id: number | null; children: unknown[] }[]): void => {
      for (const n of nodes) {
        if (n.id !== null) {
          expect(seen.has(n.id)).toBe(false);
          seen.add(n.id);
        }
        walk(n.children as { id: number | null; children: unknown[] }[]);
      }
    };
    walk(detail.chain.replaces);
    walk(detail.chain.replacedBy);
  });

  it('名称二元组已全部入库', async () => {
    if (!ready || !repo) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE cardinality(name_bigrams) > 0)::int AS with_bigrams
       FROM standards`,
    );
    expect(Number(rows[0].with_bigrams)).toBe(Number(rows[0].total));
    expect(Number(rows[0].total)).toBeGreaterThan(0);
  });

  it('子串零结果时用二元组近似召回（ADR-026）', async () => {
    if (!ready || !repo) return;
    // 关键词词序与名称完全不同，精确子串必然零结果
    const result = await repo.searchStandards({
      q: '工程设计规程调度',
      recordType: 'standard',
      page: 1,
      size: 10,
    });
    expect(result.fuzzy).toBe(true);
    expect(result.total).toBeGreaterThan(0);
    for (const item of result.items) {
      expect(item.name.replace(/\s+/g, '')).not.toContain('工程设计规程调度');
    }
    expect(result.items.some((i) => i.name.includes('电力调度数据网络工程设计规程'))).toBe(true);
  });

  it('精确子串命中时不启用近似召回', async () => {
    if (!ready || !repo) return;
    const result = await repo.searchStandards({
      q: '火力发电厂',
      recordType: 'standard',
      page: 1,
      size: 10,
    });
    expect(result.fuzzy).toBe(false);
    expect(result.total).toBeGreaterThan(0);
    for (const item of result.items) {
      expect(item.name.replace(/\s+/g, '')).toContain('火力发电厂');
    }
  });

  it('meta 统计与主表口径一致', async () => {
    if (!ready || !repo) return;
    const meta = await repo.getMeta();
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE record_type = 'standard')::int AS standards,
              count(*) FILTER (WHERE record_type = 'regulation')::int AS regulations
       FROM standards`,
    );
    expect(meta.counts.standards).toBe(Number(rows[0].standards));
    expect(meta.counts.regulations).toBe(Number(rows[0].regulations));
    expect(meta.counts.standards + meta.counts.regulations).toBe(Number(rows[0].total));
    expect(meta.domains.length).toBeGreaterThan(0);
    expect(meta.lastImport).not.toBeNull();
  });
});
