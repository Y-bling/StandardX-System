import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  MIGRATIONS_DIR: z.string().default('/app/migrations'),
  IMPORT_SOURCE: z.string().default('/data/规范标准汇总总表_原始.xlsx'),
  /** EJS 模板目录；开发态由 bind mount 提供，生产镜像在 Dockerfile 中 COPY 到 /app/views */
  VIEWS_DIR: z.string().default('/app/views'),
  /** 静态资源版本号：拼进 /static/app.css?v=，配合 CDN 长缓存，样式变更时改版本即可刷新 */
  APP_VERSION: z.string().default('0.1.3'),
});

export const config = schema.parse(process.env);
export type Config = z.infer<typeof schema>;
