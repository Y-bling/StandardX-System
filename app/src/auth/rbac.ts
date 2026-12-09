import { pool } from '../db/pool';

export const ROLE_SUPER_ADMIN = 'super_admin';
export const ROLE_REVIEWER = 'reviewer';
export const ROLE_EDITOR = 'editor';
export const ROLE_VIEWER = 'viewer';

export const PERM_CONTENT_CREATE = 'content:create';
export const PERM_CONTENT_EDIT = 'content:edit';
export const PERM_CONTENT_SUBMIT = 'content:submit';
export const PERM_CONTENT_REVIEW = 'content:review';
export const PERM_CONTENT_PUBLISH = 'content:publish';
export const PERM_CONTENT_OFFLINE = 'content:offline';
export const PERM_STANDARD_IMPORT = 'standard:import';
export const PERM_STANDARD_EDIT = 'standard:edit';
export const PERM_USER_MANAGE = 'user:manage';
export const PERM_API_MANAGE = 'api:manage';

export interface AccountUser {
  id: number;
  username: string;
  nickname: string | null;
  status: string;
  roles: string[];
  permissions: string[];
}

/** 读取用户的角色与权限（角色权限来自 002_core.sql 的种子数据） */
export async function loadUserAccount(userId: number): Promise<AccountUser | null> {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.nickname, u.status,
            COALESCE(array_agg(DISTINCT r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles,
            COALESCE(array_agg(DISTINCT p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
       FROM users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
      WHERE u.id = $1
      GROUP BY u.id, u.username, u.nickname, u.status`,
    [userId],
  );
  if (rows.length === 0) return null;
  const row = rows[0] as {
    id: string; username: string; nickname: string | null; status: string;
    roles: string[]; permissions: string[];
  };
  return {
    id: Number(row.id),
    username: row.username,
    nickname: row.nickname,
    status: row.status,
    roles: row.roles,
    permissions: row.permissions,
  };
}

/** 用户名是否已被占用 */
export async function usernameTaken(username: string): Promise<boolean> {
  const { rows } = await pool.query('SELECT 1 FROM users WHERE username = $1 LIMIT 1', [username]);
  return rows.length > 0;
}

/** 注册账号：默认分配 viewer 角色（无内容权限），由管理员在后台提升 */
export async function createUser(
  username: string,
  passwordHash: string,
  nickname: string | null,
): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO users (username, password_hash, nickname, status)
     VALUES ($1, $2, $3, 'active') RETURNING id`,
    [username, passwordHash, nickname],
  );
  const userId = Number(rows[0].id);
  const { rows: roleRows } = await pool.query(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = $2
     ON CONFLICT DO NOTHING
     RETURNING role_id`,
    [userId, ROLE_VIEWER],
  );
  if (roleRows.length === 0) {
    await pool.query(
      `INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2`,
      [userId, ROLE_VIEWER],
    );
  }
  return userId;
}

/** 记录登录时间 */
export async function touchLogin(userId: number): Promise<void> {
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId]);
}

export async function updatePasswordHash(userId: number, passwordHash: string): Promise<void> {
  await pool.query(
    `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`,
    [userId, passwordHash],
  );
}

export async function listUsers(): Promise<AccountUser[]> {
  const { rows } = await pool.query('SELECT id FROM users ORDER BY id');
  const accounts: AccountUser[] = [];
  for (const r of rows) {
    const acc = await loadUserAccount(Number(r.id));
    if (acc) accounts.push(acc);
  }
  return accounts;
}

/** 覆盖式设置用户角色 */
export async function setUserRoles(userId: number, roles: string[]): Promise<void> {
  await pool.query('DELETE FROM user_roles WHERE user_id = $1', [userId]);
  if (roles.length === 0) return;
  await pool.query(
    `INSERT INTO user_roles (user_id, role_id)
     SELECT $1, id FROM roles WHERE code = ANY($2::text[])`,
    [userId, roles],
  );
}

export async function setUserStatus(userId: number, status: string): Promise<void> {
  await pool.query(
    `UPDATE users SET status = $2, updated_at = now() WHERE id = $1`,
    [userId, status],
  );
}
