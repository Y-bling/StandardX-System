import Fastify, { type FastifyInstance } from 'fastify';
import Redis from 'ioredis';
import { config } from './config';
import { pool } from './db/pool';
import { registerApiRoutes } from './routes/api';
import { registerPageRoutes } from './routes/pages';

export interface BuiltApp {
  app: FastifyInstance;
  redis: Redis;
}

/**
 * 构建 Fastify 实例并注册全部路由。
 * 拆出来是为了让测试能用 app.inject() 直接打页面与接口，不必起真实端口。
 */
export async function buildApp(opts: { logger?: boolean } = {}): Promise<BuiltApp> {
  const app = Fastify({
    logger: opts.logger === false ? false : { level: config.LOG_LEVEL },
    trustProxy: true,
  });

  const redis = new Redis(config.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
  });

  redis.on('error', (err) => {
    app.log.error({ err }, '[redis] 连接异常');
  });

  app.get('/healthz', async (_request, reply) => {
    const checks: Record<string, string> = {};
    let healthy = true;

    try {
      await pool.query('SELECT 1');
      checks.postgres = 'ok';
    } catch {
      checks.postgres = 'fail';
      healthy = false;
    }

    try {
      if (redis.status === 'wait') {
        await redis.connect();
      }
      await redis.ping();
      checks.redis = 'ok';
    } catch {
      checks.redis = 'fail';
      healthy = false;
    }

    return reply.code(healthy ? 200 : 503).send({
      status: healthy ? 'ok' : 'degraded',
      checks,
      version: config.APP_VERSION,
      env: config.NODE_ENV,
    });
  });

  await registerApiRoutes(app);
  await registerPageRoutes(app);

  return { app, redis };
}
