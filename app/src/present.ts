/** 展示层小工具：状态徽标样式与分页 URL 构造 */

const STATUS_CLASS: Record<string, string> = {
  现行: 'st-ok',
  已废止: 'st-danger',
  即将实施: 'st-info',
  已修订: 'st-warn',
  仅公示: 'st-muted',
  未知: 'st-muted',
  待确认: 'st-pending',
};

export function statusClass(status: string): string {
  return STATUS_CLASS[status] ?? 'st-muted';
}

export type QueryParams = Record<string, string | number | undefined | null>;

interface ChainNodeLike {
  children: ChainNodeLike[];
}

/** 统计替代链里的节点总数（含各级子节点） */
export function countChain(nodes: ChainNodeLike[]): number {
  return nodes.reduce((sum, n) => sum + 1 + countChain(n.children ?? []), 0);
}

/** 在保留现有参数的基础上覆盖若干键，值为 null / undefined / '' 时移除该键 */
export function buildUrl(base: string, params: QueryParams, overrides: QueryParams = {}): string {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...params, ...overrides })) {
    if (v === null || v === undefined || v === '') continue;
    merged[k] = String(v);
  }
  const qs = new URLSearchParams(merged).toString();
  return qs ? `${base}?${qs}` : base;
}

/** 生成页码序列：首尾 + 当前页附近，最多 7 个 */
export function pageWindow(current: number, totalPages: number): number[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages]);
  for (let p = current - 2; p <= current + 2; p += 1) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}
