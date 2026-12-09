import { Pool } from 'pg';
import { config } from '../config';

// 2C4G 服务器下连接数收敛：pg 侧 max_connections=50，应用侧池上限 10
export const pool = new Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on('error', (err) => {
  console.error('[db] 空闲连接异常', err);
});
