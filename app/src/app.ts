import Fastify, { type FastifyInstance } from 'fastify';
import Redis from 'ioredis';
import { config } from './config';
import { pool } from './db/pool';
import { registerCsrfGuard } from './auth/csrf';
import { registerAdminRoutes } from './routes/admin';
import { registerAdminPageRoutes } from './routes/admin-pages';
import { registerApiRoutes } from './routes/api';
import { registerAuthRoutes } from './routes/auth';
import { registerContentRoutes } from './routes/content';
import { registerMediaRoutes } from './routes/media';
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

  // 表单解析：后台管理系统的登录、注册、保存等都用浏览器原生表单提交（application/x-www-form-urlencoded）。
  // Fastify 默认不解析该类型，这里用 Node 内置 URLSearchParams 实现，不引入 @fastify/formbody（ADR-021）。
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => {
      try {
        const params = new URLSearchParams(body as string);
        const parsed: Record<string, string | string[]> = {};
        for (const [key, value] of params) {
          const current = parsed[key];
          if (current === undefined) parsed[key] = value;
          else if (Array.isArray(current)) current.push(value);
          else parsed[key] = [current, value];
        }
        done(null, parsed);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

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

  await registerCsrfGuard(app);
  await registerApiRoutes(app);
  await registerAuthRoutes(app);
  await registerContentRoutes(app);
  await registerMediaRoutes(app);
  await registerAdminRoutes(app);
  await registerAdminPageRoutes(app);
  await registerPageRoutes(app);

  return { app, redis };
}
