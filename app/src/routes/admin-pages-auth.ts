import type { FastifyInstance } from 'fastify';
import { createUser, loadUserAccount, usernameTaken } from '../auth/rbac';
import { hashPassword, checkPasswordStrength, verifyPassword } from '../auth/password';
import { pool } from '../db/pool';
import { createSession, setSessionCookie } from '../auth/session';
import { renderView } from '../views';
import { config } from '../config';

export function registerAuthForms(app: FastifyInstance): void {
  // 登录页
  app.get("/login", async (request, reply) => {
    const q = request.query as { next?: string; error?: string };
    const messages: Record<string, string> = {
      invalid: "用户名或密码不正确",
      disabled: "账号已被停用，请联系管理员",
    };
    return reply
      .header("Cache-Control", "no-store")
      .type("text/html; charset=utf-8")
      .send(
        renderView("login", {
          title: "登录 —— StandardX",
          heading: "登录",
          message: q.error ? messages[q.error] ?? null : null,
          next: q.next ?? "/admin",
          assetVersion: config.APP_VERSION,
        }),
      );
  });

  // 注册页
  app.get("/register", async (request, reply) => {
    const q = request.query as { error?: string };
    const messages: Record<string, string> = {
      username: "用户名至少 3 个字符",
      password: "密码至少 8 位，且需包含字母和数字",
      taken: "该用户名已被占用",
      failed: "注册失败，请稍后重试",
    };
    return reply
      .header("Cache-Control", "no-store")
      .type("text/html; charset=utf-8")
      .send(
        renderView("register", {
          title: "注册 —— StandardX",
          heading: "注册账号",
          message: q.error ? messages[q.error] ?? null : null,
          assetVersion: config.APP_VERSION,
        }),
      );
  });

  // 登录表单提交
  app.post("/login", async (request, reply) => {
    const body = request.body as Record<string, string>;
    const username = String(body.username ?? "").trim();
    const password = String(body.password ?? "");
    const { rows } = await pool.query(
      "SELECT id, password_hash FROM users WHERE username = $1 LIMIT 1",
      [username],
    );
    const ok = rows.length > 0 && (await verifyPassword(password, String(rows[0].password_hash)));
    if (!ok) {
      return reply.redirect("/login?error=invalid");
    }
    const account = await loadUserAccount(Number(rows[0].id));
    if (!account || account.status === "disabled") {
      return reply.redirect("/login?error=disabled");
    }
    const { sid } = await createSession({
      id: account.id,
      username: account.username,
      nickname: account.nickname,
      status: account.status,
      roles: account.roles,
      permissions: account.permissions,
    });
    setSessionCookie(reply, sid);
    const next = String(body.next ?? "/admin");
    return reply.redirect(next.startsWith("/") ? next : "/admin");
  });

  // 注册表单提交
  app.post("/register", async (request, reply) => {
    const body = request.body as Record<string, string>;
    const username = String(body.username ?? "").trim();
    const password = String(body.password ?? "");
    if (username.length < 3) {
      return reply.redirect("/register?error=username");
    }
    const strength = checkPasswordStrength(password);
    if (!strength.ok) {
      return reply.redirect("/register?error=password");
    }
    if (await usernameTaken(username)) {
      return reply.redirect("/register?error=taken");
    }
    const hash = await hashPassword(password);
    const id = await createUser(username, hash, String(body.nickname ?? "").trim() || null);
    const account = await loadUserAccount(id);
    if (!account) {
      return reply.redirect("/register?error=failed");
    }
    const { sid } = await createSession({
      id: account.id,
      username: account.username,
      nickname: account.nickname,
      status: account.status,
      roles: account.roles,
      permissions: account.permissions,
    });
    setSessionCookie(reply, sid);
    return reply.redirect("/admin");
  });
}
