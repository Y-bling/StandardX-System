import { getMeta, type MetaInfo } from './repositories/standards';

/**
 * 站点级字典与统计（筛选项、数据更新时间）。
 * 单进程内存缓存 60 秒：字典变化极少，避免每个页面都打 6 条聚合查询。
 */
let cached: { at: number; value: MetaInfo } | null = null;
const TTL_MS = 60_000;

export async function getSiteInfo(): Promise<MetaInfo> {
  const now = Date.now();
  if (cached && now - cached.at < TTL_MS) return cached.value;
  const value = await getMeta();
  cached = { at: now, value };
  return value;
}

export function clearSiteInfoCache(): void {
  cached = null;
}
