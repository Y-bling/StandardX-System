import Fastify from 'fastify';
import Redis from 'ioredis';
import { config } from './config';
import { pool } from './db/pool';
import { registerApiRoutes } from './routes/api';
import { registerPageRoutes } from './routes/pages';

const app = Fastify({
  logger: { level: config.LOG_LEVEL },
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
    version: '0.1.0',
    env: config.NODE_ENV,
  });
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info(`[app] 收到 ${signal}，开始优雅退出`);
  try {
    await app.close();
    await pool.end();
    redis.disconnect();
    process.exit(0);
  } catch (err) {
    app.log.error({ err }, '[app] 退出过程出错');
    process.exit(1);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

const start = async (): Promise<void> => {
  try {
    await registerApiRoutes(app);
    await registerPageRoutes(app);
    await app.listen({ port: config.PORT, host: '0.0.0.0' });
  } catch (err) {
    app.log.error({ err }, '[app] 启动失败');
    process.exit(1);
  }
};

void start();
