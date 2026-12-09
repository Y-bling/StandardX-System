import { pool } from '../db/pool';
import { hashPassword } from './password';
import { createUser, loadUserAccount, ROLE_SUPER_ADMIN, setUserRoles } from './rbac';

/**
 * 创建首个超级管理员。
 * 注册流程只给 viewer 角色，没有自助提权通道；因此第一个管理员由运维用命令创建。
 * 用法：npm run create-admin -- <用户名> [密码]
 * 不传密码时随机生成并打印一次（只显示这一次）。
 */
export async function createSuperAdmin(
  username: string,
  password?: string,
): Promise<{ id: number; username: string; password?: string }> {
  const existing = await loadUserAccountByName(username);
  if (existing) {
    await setUserRoles(existing.id, [ROLE_SUPER_ADMIN]);
    return { id: existing.id, username };
  }

  const pwd = password ?? randomPassword();
  const hash = await hashPassword(pwd);
  const id = await createUser(username, hash, null);
  await setUserRoles(id, [ROLE_SUPER_ADMIN]);
  return { id, username, password: password ? undefined : pwd };
}

async function loadUserAccountByName(username: string): Promise<{ id: number } | null> {
  const { rows } = await pool.query(
    "SELECT id FROM users WHERE username = $1 LIMIT 1",
    [username],
  );
  if (rows.length === 0) return null;
  return { id: Number(rows[0].id) };
}

function randomPassword(): string {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 16; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return "Sx" + out + "7";
}

async function main(): Promise<void> {
  const [username, password] = process.argv.slice(2);
  if (!username) {
    console.error("用法：npm run create-admin -- <用户名> [密码]");
    process.exit(1);
  }
  const result = await createSuperAdmin(username, password);
  console.log("超级管理员已就绪：", result.username, "id=" + result.id);
  if (result.password) {
    console.log("随机初始密码（仅此一次显示）：", result.password);
  }
  await pool.end();
}

if (require.main === module) {
  main().catch((err) => {
    console.error("创建管理员失败：", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
