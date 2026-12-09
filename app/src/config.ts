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
});

export const config = schema.parse(process.env);
export type Config = z.infer<typeof schema>;
