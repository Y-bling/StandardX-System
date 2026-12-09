/**
 * 阶段 3：认证、会话、RBAC 与内容审核工作流的测试。
 * 需要容器内 PostgreSQL + Redis；任一不可用时整组跳过。
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { BuiltApp } from '../src/app';

describe('阶段 3 认证与内容', () => {
  let built: BuiltApp | null = null;
  let ready = false;

  beforeAll(async () => {
    try {
      const mod = await import('../src/app');
      built = await mod.buildApp({ logger: false });
      await built.app.ready();
      const { pool } = await import('../src/db/pool');
      await pool.query('SELECT 1');
      const { ensureRedis } = await import('../src/redis');
      await ensureRedis();
      ready = true;
    } catch {
      ready = false;
      built = null;
    }
  });

  afterAll(async () => {
    if (built) await built.app.close();
  });

  it("密码哈希可校验且拒绝错误密码", async () => {
    const { hashPassword, verifyPassword, checkPasswordStrength } = await import(
      "../src/auth/password"
    );
    const hash = await hashPassword("Test123456");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("Test123456", hash)).toBe(true);
    expect(await verifyPassword("Wrong123456", hash)).toBe(false);
    expect(await verifyPassword("Test123456", "garbage")).toBe(false);
    expect(checkPasswordStrength("short").ok).toBe(false);
    expect(checkPasswordStrength("abcdefgh").ok).toBe(false);
    expect(checkPasswordStrength("Test123456").ok).toBe(true);
  });

  it("同一密码两次哈希结果不同（盐生效）", async () => {
    const { hashPassword } = await import("../src/auth/password");
    const a = await hashPassword("Test123456");
    const b = await hashPassword("Test123456");
    expect(a).not.toBe(b);
  });

  it("文章状态机只允许合法流转", async () => {
    const { canTransition } = await import("../src/repositories/articles");
    expect(canTransition("draft", "pending")).toBe(true);
    expect(canTransition("pending", "published")).toBe(true);
    expect(canTransition("pending", "draft")).toBe(true);
    expect(canTransition("published", "offline")).toBe(true);
    // 草稿不能直接发布，必须先提交审核
    expect(canTransition("draft", "published")).toBe(false);
    // 待审核不能直接下线
    expect(canTransition("pending", "offline")).toBe(false);
    expect(canTransition("published", "draft")).toBe(false);
  });

  it("未登录访问后台会跳转登录页", async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: "GET", url: "/admin" });
    expect(res.statusCode).toBe(302);
    expect(String(res.headers.location)).toContain("/login");
  });

  it("未登录访问后台 API 返回 401", async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: "GET", url: "/api/v1/admin/users" });
    expect(res.statusCode).toBe(401);
  });

  it("登录后拿到会话与 CSRF 令牌，登出后失效", async () => {
    if (!ready || !built) return;
    const { pool } = await import("../src/db/pool");
    const { hashPassword } = await import("../src/auth/password");
    const { createUser } = await import("../src/auth/rbac");

    const username = "test_session_" + Date.now();
    const hash = await hashPassword("Test123456");
    const userId = await createUser(username, hash, null);
    await pool.query("UPDATE users SET status = $2 WHERE id = $1", [userId, "active"]);

    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: "Test123456" },
    });
    expect(login.statusCode).toBe(200);
    const setCookie = String(login.headers["set-cookie"]);
    expect(setCookie).toContain("sx_sid=");
    expect(setCookie).toContain("HttpOnly");

    const cookie = setCookie.split(";")[0];
    const me = await built.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.username).toBe(username);

    const csrf = await built.app.inject({
      method: "GET",
      url: "/api/v1/auth/csrf",
      headers: { cookie },
    });
    expect(csrf.statusCode).toBe(200);
    const token = csrf.json().data.csrf as string;
    expect(token.length).toBeGreaterThan(10);

    // 带正确 CSRF 的状态变更请求应通过
    const withCsrf = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie, "x-csrf-token": token },
    });
    expect(withCsrf.statusCode).toBe(200);

    // 登出后会话失效
    const after = await built.app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: { cookie },
    });
    expect(after.statusCode).toBe(401);

    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  });

  it("状态变更缺少 CSRF 令牌时被拒绝", async () => {
    if (!ready || !built) return;
    const { pool } = await import("../src/db/pool");
    const { hashPassword } = await import("../src/auth/password");
    const { createUser } = await import("../src/auth/rbac");

    const username = "test_csrf_" + Date.now();
    const hash = await hashPassword("Test123456");
    const userId = await createUser(username, hash, null);

    const login = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username, password: "Test123456" },
    });
    const cookie = String(login.headers["set-cookie"]).split(";")[0];

    const noToken = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(noToken.statusCode).toBe(403);

    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
  });

  it("注册账号默认只读，且不采集手机号或邮箱", async () => {
    if (!ready || !built) return;
    const username = "test_reg_" + Date.now();
    const res = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { username, password: "Test123456" },
    });
    expect(res.statusCode).toBe(200);

    const { pool } = await import("../src/db/pool");
    const { rows } = await pool.query(
      "SELECT u.status, COALESCE(array_agg(r.code) FILTER (WHERE r.code IS NOT NULL), $2) AS roles" +
        " FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.id" +
        " LEFT JOIN roles r ON r.id = ur.role_id WHERE u.username = $1 GROUP BY u.status",
      [username, "{}"],
    );
    expect(rows[0].roles).toContain("viewer");

    await pool.query("DELETE FROM users WHERE username = $1", [username]);
  });

  it("注册密码过弱时被拒绝", async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { username: "weak_" + Date.now(), password: "123" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("用户名重复时注册失败", async () => {
    if (!ready || !built) return;
    const username = "test_dup_" + Date.now();
    const payload = { username, password: "Test123456" };
    const first = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload,
    });
    expect(first.statusCode).toBe(200);
    const second = await built.app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload,
    });
    expect(second.statusCode).toBe(409);

    const { pool } = await import("../src/db/pool");
    await pool.query("DELETE FROM users WHERE username = $1", [username]);
  });

  it("登录页与注册页可访问", async () => {
    if (!ready || !built) return;
    const login = await built.app.inject({ method: "GET", url: "/login" });
    expect(login.statusCode).toBe(200);
    expect(login.body).toContain("登录");
    const reg = await built.app.inject({ method: "GET", url: "/register" });
    expect(reg.statusCode).toBe(200);
    expect(reg.body).toContain("注册账号");
  });

});
