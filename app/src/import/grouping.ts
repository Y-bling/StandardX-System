import { SourceRow } from './parser';
import { PENDING_STATUS, normCode, normName, normStatus } from './normalize';

export interface GroupedStandard {
  key: string;
  codeNorm: string;
  nameNorm: string;
  /** 冲突组取信息最多的一行作为展示值；非冲突组即唯一行 */
  best: SourceRow;
  rows: SourceRow[];
  statusRawSet: string[];
  statusNormSet: string[];
  conflict: boolean;
  /** 归一化状态；冲突组为「待确认」 */
  status: string;
}

export interface GroupingStats {
  totalRows: number;
  keptStandards: number;
  removedRows: number;
  duplicateGroups: number;
  conflictGroups: number;
  conflictRows: number;
  noCodeRows: number;
}

export interface GroupingResult {
  groups: GroupedStandard[];
  stats: GroupingStats;
}

const PUBLIC_FIELDS: (keyof SourceRow)[] = [
  'status',
  'category',
  'domain',
  'code',
  'name',
  'publishDate',
  'implementDate',
  'abolishDate',
  'replaced',
  'relation',
  'issuingBody',
  'sourceUrl',
];

function score(row: SourceRow): [number, number, number, number, number] {
  const publicCount = PUBLIC_FIELDS.filter((f) => (row[f] ?? '').trim() !== '').length;
  const totalCount = Object.values(row).filter((v) => (v ?? '').trim() !== '').length;
  const hasReplaced = (row.replaced ?? '').trim() !== '' ? 1 : 0;
  const hasRelation = (row.relation ?? '').trim() !== '' ? 1 : 0;
  const seq = /^d+$/.test(row.seq ?? '') ? Number(row.seq) : Number.MAX_SAFE_INTEGER;
  return [publicCount, totalCount, hasReplaced, hasRelation, -seq];
}

function compareScore(a: SourceRow, b: SourceRow): number {
  const sa = score(a);
  const sb = score(b);
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] !== sb[i]) return sb[i] - sa[i];
  }
  return 0;
}

/**
 * 按 (code_norm, name_norm) 分组。
 * 状态真冲突的组不做自动裁决：整组原始行全部保留，status 记为「待确认」（ADR-010）。
 * 标准号缺失的行不参与分组，各自独立成条（唯一索引对其不做约束）。
 */
export function groupRows(rows: SourceRow[]): GroupingResult {
  const buckets = new Map<string, SourceRow[]>();
  const noCode: SourceRow[] = [];

  for (const row of rows) {
    const codeNorm = normCode(row.code);
    if (!codeNorm) {
      noCode.push(row);
      continue;
    }
    const key = `${codeNorm}\u0000${normName(row.name)}`;
    const list = buckets.get(key);
    if (list) list.push(row);
    else buckets.set(key, [row]);
  }

  const groups: GroupedStandard[] = [];
  let duplicateGroups = 0;
  let conflictGroups = 0;
  let conflictRows = 0;
  let removedRows = 0;

  for (const [key, list] of buckets) {
    const sorted = [...list].sort(compareScore);
    const best = sorted[0];
    const statusRawSet = [...new Set(list.map((r) => r.status.trim()).filter(Boolean))];
    const statusNormSet = [...new Set(statusRawSet.map(normStatus))];
    const conflict = statusNormSet.length > 1;

    if (list.length > 1) {
      duplicateGroups += 1;
      removedRows += list.length - 1;
    }
    if (conflict) {
      conflictGroups += 1;
      conflictRows += list.length;
    }

    const [codeNorm, nameNorm] = key.split('\u0000');
    groups.push({
      key,
      codeNorm,
      nameNorm,
      best,
      rows: list,
      statusRawSet,
      statusNormSet,
      conflict,
      status: conflict ? PENDING_STATUS : (statusNormSet[0] ?? '未知'),
    });
  }

  for (const row of noCode) {
    groups.push({
      key: `\u0000${normName(row.name)}\u0000${row.seq}`,
      codeNorm: '',
      nameNorm: normName(row.name),
      best: row,
      rows: [row],
      statusRawSet: row.status ? [row.status] : [],
      statusNormSet: row.status ? [normStatus(row.status)] : [],
      conflict: false,
      status: row.status ? normStatus(row.status) : '未知',
    });
  }

  return {
    groups,
    stats: {
      totalRows: rows.length,
      keptStandards: groups.length,
      removedRows,
      duplicateGroups,
      conflictGroups,
      conflictRows,
      noCodeRows: noCode.length,
    },
  };
}
