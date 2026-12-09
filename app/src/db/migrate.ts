import fs from 'node:fs';
import path from 'node:path';
import { pool } from './pool';
import { config } from '../config';

/**
 * 迁移执行器：按文件名顺序执行 migrations/*.sql，每个文件一个事务。
 * 已执行的文件记录在 schema_migrations，重复执行会跳过。
 */
async function main(): Promise<void> {
  const dir = config.MIGRATIONS_DIR;
  if (!fs.existsSync(dir)) {
    throw new Error(`迁移目录不存在：${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const { rows } = await client.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations',
    );
    const applied = new Set(rows.map((r) => r.filename));

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[migrate] 跳过（已执行） ${file}`);
        continue;
      }
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`[migrate] 已执行 ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`迁移失败 ${file}：${(err as Error).message}`);
      }
    }
    console.log('[migrate] 完成');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[migrate] 出错', err);
  process.exit(1);
});
