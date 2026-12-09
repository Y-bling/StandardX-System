import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkPasswordStrength, hashPassword, verifyPassword } from '../auth/password';
import {
  createUser,
  loadUserAccount,
  touchLogin,
  updatePasswordHash,
  usernameTaken,
  PERM_USER_MANAGE,
} from '../auth/rbac';
import { requirePermission } from '../auth/guard';
import {
  clearSessionCookie,
  createSession,
  currentSession,
  destroySession,
  sessionIdOf,
  setSessionCookie,
} from '../auth/session';

const usernameSchema = z
  .string()
  .trim()
  .min(3, "用户名至少 3 个字符")
  .max(32, "用户名最多 32 个字符")
  .regex(/^[A-Za-z0-9_\u4e00-\u9fa5]+$/, '用户名只能包含字母、数字、下划线或中文');

const registerSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1, "请输入密码").max(128),
  nickname: z.string().trim().max(32).optional(),
});

const loginSchema = z.object({
  username: z.string().trim().min(1, "请输入用户名"),
  password: z.string().min(1, "请输入密码"),
});

function envelope(request: FastifyRequest, data: unknown): Record<string, unknown> {
  return { code: 0, message: "ok", data, request_id: request.id };
}

function fail(request: FastifyRequest, reply: FastifyReply, status: number, message: string): unknown {
  return reply.code(status).send({ code: status, message, data: null, request_id: request.id });
}

/** 查询用户密码哈希（仅用于登录校验） */
async function findPasswordHash(username: string): Promise<{ id: number; hash: string } | null> {
  const { pool } = await import("../db/pool");
  const { rows } = await pool.query(
    "SELECT id, password_hash FROM users WHERE username = $1 LIMIT 1",
    [username],
  );
  if (rows.length === 0) return null;
  return { id: Number(rows[0].id), hash: String(rows[0].password_hash) };
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  // 注册：账号 + 密码，不采集手机号 / 邮箱（ADR-005）
  app.post("/api/v1/auth/register", async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const { username, password, nickname } = parsed.data;

    const strength = checkPasswordStrength(password);
    if (!strength.ok) return fail(request, reply, 400, strength.message ?? "密码强度不足");

    if (await usernameTaken(username)) {
      return fail(request, reply, 409, "该用户名已被占用");
    }

    const hash = await hashPassword(password);
    const userId = await createUser(username, hash, nickname || null);
    const account = await loadUserAccount(userId);
    if (!account) return fail(request, reply, 500, "创建账号失败");

    const { sid } = await createSession({
      id: account.id,
      username: account.username,
      nickname: account.nickname,
      status: account.status,
      roles: account.roles,
      permissions: account.permissions,
    });
    setSessionCookie(reply, sid);
    return reply.send(envelope(request, { id: account.id, username: account.username }));
  });

  // 登录
  app.post("/api/v1/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const { username, password } = parsed.data;
    const found = await findPasswordHash(username);
    if (!found) return fail(request, reply, 401, "用户名或密码不正确");

    const ok = await verifyPassword(password, found.hash);
    if (!ok) return fail(request, reply, 401, "用户名或密码不正确");

    const account = await loadUserAccount(found.id);
    if (!account) return fail(request, reply, 401, "用户名或密码不正确");
    if (account.status === "disabled") return fail(request, reply, 403, "账号已被停用");

    await touchLogin(account.id);
    const { sid } = await createSession({
      id: account.id,
      username: account.username,
      nickname: account.nickname,
      status: account.status,
      roles: account.roles,
      permissions: account.permissions,
    });
    setSessionCookie(reply, sid);
    return reply.send(
      envelope(request, {
        id: account.id,
        username: account.username,
        nickname: account.nickname,
        roles: account.roles,
      }),
    );
  });

  // 当前会话
  app.get("/api/v1/auth/me", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return fail(request, reply, 401, "未登录");
    return reply.send(envelope(request, session.user));
  });

  // 登出
  app.post("/api/v1/auth/logout", async (request, reply) => {
    await destroySession(sessionIdOf(request));
    clearSessionCookie(reply);
    return reply.send(envelope(request, { ok: true }));
  });

  // 管理员重置他人密码（ADR-032：无邮箱 / 手机号，找回 = 管理员重置）
  app.post("/api/v1/admin/users/:id/reset-password", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_USER_MANAGE);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return fail(request, reply, 400, "用户 id 必须是正整数");
    }
    const body = request.body as { newPassword?: string; note?: string } | undefined;
    const newPassword = String(body?.newPassword ?? "");
    const strength = checkPasswordStrength(newPassword);
    if (!strength.ok) return fail(request, reply, 400, strength.message ?? "密码强度不足");

    const { pool } = await import("../db/pool");
    const { rows } = await pool.query("SELECT id FROM users WHERE id = $1", [id]);
    if (rows.length === 0) return fail(request, reply, 404, "用户不存在");

    const hash = await hashPassword(newPassword);
    await updatePasswordHash(id, hash);
    await pool.query(
      "UPDATE users SET password_reset_by = $2, password_reset_at = now(), password_reset_note = $3 WHERE id = $1",
      [id, session.user.id, body?.note ?? null],
    );
    return reply.send(envelope(request, { id, resetBy: session.user.username }));
  });

  // 自助修改密码：需校验旧密码
  app.post("/api/v1/auth/change-password", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return fail(request, reply, 401, "未登录");
    const body = request.body as { oldPassword?: string; newPassword?: string } | undefined;
    const strength = checkPasswordStrength(String(body?.newPassword ?? ""));
    if (!strength.ok) return fail(request, reply, 400, strength.message ?? "密码强度不足");

    const found = await findPasswordHash(session.user.username);
    if (!found) return fail(request, reply, 404, "用户不存在");
    const ok = await verifyPassword(String(body?.oldPassword ?? ""), found.hash);
    if (!ok) return fail(request, reply, 401, "原密码不正确");

    const hash = await hashPassword(String(body?.newPassword));
    await updatePasswordHash(session.user.id, hash);
    return reply.send(envelope(request, { ok: true }));
  });

  // CSRF 令牌下发：前端表单提交时带上
  app.get("/api/v1/auth/csrf", async (request, reply) => {
    const session = await currentSession(request);
    if (!session) return fail(request, reply, 401, "未登录");
    return reply.send(envelope(request, { csrf: session.csrf }));
  });
}
