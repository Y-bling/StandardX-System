/** 检索查询词处理（纯函数，不依赖数据库） */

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
