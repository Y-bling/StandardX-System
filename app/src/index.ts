import { buildApp } from './app';
import { config } from './config';
import { pool } from './db/pool';

const start = async (): Promise<void> => {
  const { app, redis } = await buildApp();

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

  try {
    await app.listen({ port: config.PORT, host: '0.0.0.0' });
  } catch (err) {
    app.log.error({ err }, '[app] 启动失败');
    process.exit(1);
  }
};

void start();
