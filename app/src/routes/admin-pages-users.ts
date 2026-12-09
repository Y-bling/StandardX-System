import type { FastifyInstance } from 'fastify';
import { checkCsrf } from '../auth/guard';
import {
  listUsers,
  loadUserAccount,
  setUserRoles,
  setUserStatus,
  PERM_USER_MANAGE,
} from '../auth/rbac';
import { hashPassword, checkPasswordStrength } from '../auth/password';
import { pool } from '../db/pool';
import { renderView } from '../views';
import {
  adminCommon,
  errorPage,
  requireAdminSession,
  roleLabel,
  sendHtml,
} from './admin-shared';

export function registerUserAdmin(app: FastifyInstance): void {
  // 用户列表
  app.get("/admin/users", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!session.user.permissions.includes(PERM_USER_MANAGE)) {
      return errorPage(reply, 403, "无权限", "没有用户管理权限。");
    }
    const users = await listUsers();
    const q = request.query as { msg?: string };
    return sendHtml(
      reply,
      renderView("admin/users", {
        ...adminCommon(session, "用户管理 —— StandardX", "用户管理", "users"),
        users,
        roleLabel,
        message: q.msg ?? null,
      }),
    );
  });

  // 调整角色
  app.post("/admin/users/:id/roles", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!session.user.permissions.includes(PERM_USER_MANAGE)) {
      reply.code(403).send("没有用户管理权限");
      return reply;
    }
    const id = Number((request.params as { id: string }).id);
    const body = request.body as Record<string, string | string[]>;
    if (!checkCsrf(session, String(body._csrf ?? ""))) {
      reply.code(403).send("CSRF 校验失败");
      return reply;
    }
    const raw = body.roles;
    const roles = Array.isArray(raw) ? raw.map(String) : raw ? [String(raw)] : [];
    const target = await loadUserAccount(id);
    if (!target) {
      reply.code(404).send("用户不存在");
      return reply;
    }
    if (id === session.user.id && target.roles.includes("super_admin") && !roles.includes("super_admin")) {
      reply.code(409).send("不能移除自己的超级管理员角色");
      return reply;
    }
    await setUserRoles(id, roles);
    return reply.redirect("/admin/users?msg=" + encodeURIComponent("角色已更新"));
  });

  // 启用 / 停用
  app.post("/admin/users/:id/status", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!session.user.permissions.includes(PERM_USER_MANAGE)) {
      reply.code(403).send("没有用户管理权限");
      return reply;
    }
    const id = Number((request.params as { id: string }).id);
    const body = request.body as Record<string, string>;
    if (!checkCsrf(session, String(body._csrf ?? ""))) {
      reply.code(403).send("CSRF 校验失败");
      return reply;
    }
    const status = body.status === "disabled" ? "disabled" : "active";
    if (id === session.user.id && status === "disabled") {
      reply.code(409).send("不能停用自己的账号");
      return reply;
    }
    await setUserStatus(id, status);
    return reply.redirect("/admin/users?msg=" + encodeURIComponent("状态已更新"));
  });

  // 管理员重置密码（ADR-032：账号无邮箱 / 手机号，找回 = 管理员重置）
  app.post("/admin/users/:id/reset-password", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!session.user.permissions.includes(PERM_USER_MANAGE)) {
      reply.code(403).send("没有用户管理权限");
      return reply;
    }
    const id = Number((request.params as { id: string }).id);
    const body = request.body as Record<string, string>;
    if (!checkCsrf(session, String(body._csrf ?? ""))) {
      reply.code(403).send("CSRF 校验失败");
      return reply;
    }
    const newPassword = String(body.newPassword ?? "");
    const strength = checkPasswordStrength(newPassword);
    if (!strength.ok) {
      reply.code(400).send(strength.message ?? "密码强度不足");
      return reply;
    }
    const target = await loadUserAccount(id);
    if (!target) {
      reply.code(404).send("用户不存在");
      return reply;
    }
    const hash = await hashPassword(newPassword);
    await pool.query(
      "UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1",
      [id, hash],
    );
    await pool.query(
      "UPDATE users SET password_reset_by = $2, password_reset_at = now(), password_reset_note = $3 WHERE id = $1",
      [id, session.user.id, body.note ?? null],
    );
    return reply.redirect(
      "/admin/users?msg=" + encodeURIComponent("已重置 " + target.username + " 的密码"),
    );
  });
}
