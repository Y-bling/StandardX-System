import Redis from 'ioredis';
import { config } from './config';

let client: Redis | null = null;

/**
 * 全局共享的 Redis 连接。
 * 会话存储与站点字典缓存都走这里（ADR-031：会话存 Redis，不落 PostgreSQL）。
 */
export function getRedis(): Redis {
  if (!client) {
    client = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
    });
    client.on('error', (err) => {
      console.error('[redis] 连接异常', err.message);
    });
  }
  return client;
}

/**
 * 确保连接可用。Redis 不可用时抛错，由调用方决定降级还是返回 503。
 */
export async function ensureRedis(): Promise<Redis> {
  const r = getRedis();
  if (r.status === 'wait') {
    await r.connect();
  }
  if (r.status !== 'ready') {
    throw new Error('redis 未就绪：' + r.status);
  }
  return r;
}
