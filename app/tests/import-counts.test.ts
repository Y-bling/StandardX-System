import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readStandardsSheet } from '../src/import/parser';
import { groupRows } from '../src/import/grouping';

/**
 * 交叉校验：TS 清洗结果必须与人工核对过的去重副本口径一致。
 * 基准来自 规范标准汇总总表_去重版.xlsx（由 scripts/dedup_standards.py 生成并核对）。
 * 若此处失败，说明两套实现已经漂移，必须先对齐再改代码。
 */
const FILE = process.env.IMPORT_SOURCE ?? '/data/规范标准汇总总表_原始.xlsx';

describe.runIf(fs.existsSync(FILE))('导入口径交叉校验', () => {
  const rows = readStandardsSheet(FILE);
  const { groups, stats } = groupRows(rows);

  it('读取全部数据行', () => {
    expect(rows.length).toBe(24374);
  });

  // 与去重副本（23,256 行）的口径差异说明：
  // 去重副本把状态冲突组拆成 19 条独立记录；数据库采用「主表一条 + 溯源表全保留」，
  // 因此主表为 23,244 条（= 23,256 - 19 + 7），被合并行数多 12。
  // 全部 24,374 条原始行仍完整保留在 standard_source_rows，无数据丢失。
  it('去重后主表标准条数', () => {
    expect(groups.length).toBe(23244);
  });

  it('被合并行数与重复分组数', () => {
    expect(stats.removedRows).toBe(1130);
    expect(stats.duplicateGroups).toBe(763);
  });

  it('状态真冲突组与保留行数（ADR-010）', () => {
    expect(stats.conflictGroups).toBe(7);
    expect(stats.conflictRows).toBe(19);
  });

  it('标准号缺失行数', () => {
    expect(stats.noCodeRows).toBe(52);
  });

  it('冲突组状态记为待确认且整组保留', () => {
    const conflicted = groups.filter((g) => g.conflict);
    expect(conflicted.length).toBe(7);
    for (const g of conflicted) {
      expect(g.status).toBe('待确认');
      expect(g.statusNormSet.length).toBeGreaterThan(1);
      expect(g.rows.length).toBeGreaterThan(1);
    }
  });

  it('版本后缀不同的记录不被合并（ADR-013）', () => {
    const plain = groups.find((g) => g.codeNorm === 'GB50790-2013');
    const versioned = groups.find((g) => g.codeNorm.startsWith('GB50790-2013('));
    expect(plain).toBeDefined();
    expect(versioned).toBeDefined();
    expect(plain).not.toBe(versioned);
  });

  it('2 位年份与 4 位年份判为同一条', () => {
    const jgj124 = groups.filter((g) => g.codeNorm === 'JGJ124-1999');
    expect(jgj124.length).toBe(1);
  });

  it('法规类目占比（ADR-007）', () => {
    const reg = groups.filter((g) =>
      ['法律', '行政法规', '部门规章', '规范性文件', '公示公告', '其他文件', '行业/企业文件'].includes(
        g.best.domain,
      ),
    );
    expect(reg.length).toBe(254);
  });
});
