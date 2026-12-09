/** 检索查询词处理（纯函数，不依赖数据库） */

/** 替代链节点（由 buildChainTree 组织成树） */
export interface ChainNode {
  id: number | null;
  parentId: number | null;
  code: string;
  codeNorm: string;
  name: string | null;
  status: string | null;
  depth: number;
  /** 目标标准不在库中（源数据未收录） */
  unresolved: boolean;
  detail: string | null;
}

export interface ChainTree {
  id: number | null;
  code: string;
  codeNorm: string;
  name: string | null;
  status: string | null;
  unresolved: boolean;
  detail: string | null;
  children: ChainTree[];
}

/**
 * 把扁平的替代链节点组织成树。
 * 根节点是 originId 对应的标准本身，返回值是它的各级下游。
 */
export function buildChainTree(nodes: ChainNode[], originId: number): ChainTree[] {
  const byParent = new Map<number, ChainNode[]>();
  for (const n of nodes) {
    if (n.parentId === null) continue;
    const list = byParent.get(n.parentId);
    if (list) list.push(n);
    else byParent.set(n.parentId, [n]);
  }

  const build = (parentId: number): ChainTree[] =>
    (byParent.get(parentId) ?? []).map((n) => ({
      id: n.id,
      code: n.code,
      codeNorm: n.codeNorm,
      name: n.name,
      status: n.status,
      unresolved: n.unresolved,
      detail: n.detail,
      children: n.id === null ? [] : build(n.id),
    }));

  return build(originId);
}


/** 转义 LIKE 通配符，避免用户输入的 % 与 _ 变成通配 */
export function likeEscape(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** 查询词按空白拆成最多 5 个关键词，AND 语义 */
export function tokenize(q?: string): string[] {
  if (!q) return [];
  return q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5);
}
