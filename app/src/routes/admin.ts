import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requirePermission } from '../auth/guard';
import {
  listUsers,
  loadUserAccount,
  setUserRoles,
  setUserStatus,
  PERM_USER_MANAGE,
} from '../auth/rbac';

function envelope(request: FastifyRequest, data: unknown): Record<string, unknown> {
  return { code: 0, message: "ok", data, request_id: request.id };
}

function fail(request: FastifyRequest, reply: FastifyReply, status: number, message: string): unknown {
  return reply.code(status).send({ code: status, message, data: null, request_id: request.id });
}

const rolesSchema = z.object({
  roles: z.array(z.string().max(40)).max(8),
});

const statusSchema = z.object({
  status: z.enum(["active", "disabled", "pending"]),
});

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  // 用户列表
  app.get("/api/v1/admin/users", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_USER_MANAGE);
    if (!session) return reply;
    const items = await listUsers();
    return reply.send(envelope(request, { items }));
  });

  // 单个用户
  app.get("/api/v1/admin/users/:id", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_USER_MANAGE);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const account = await loadUserAccount(id);
    if (!account) return fail(request, reply, 404, "用户不存在");
    return reply.send(envelope(request, account));
  });

  // 调整角色
  app.put("/api/v1/admin/users/:id/roles", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_USER_MANAGE);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const parsed = rolesSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const target = await loadUserAccount(id);
    if (!target) return fail(request, reply, 404, "用户不存在");

    // 防呆：不能移除自己的超级管理员角色，避免把最后一个管理员锁在门外
    if (id === session.user.id && target.roles.includes("super_admin")) {
      const stillAdmin = parsed.data.roles.includes("super_admin");
      if (!stillAdmin) {
        return fail(request, reply, 409, "不能移除自己的超级管理员角色");
      }
    }

    await setUserRoles(id, parsed.data.roles);
    const updated = await loadUserAccount(id);
    return reply.send(envelope(request, updated));
  });

  // 启用 / 停用账号
  app.put("/api/v1/admin/users/:id/status", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_USER_MANAGE);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const parsed = statusSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    if (id === session.user.id && parsed.data.status === "disabled") {
      return fail(request, reply, 409, "不能停用自己的账号");
    }
    const target = await loadUserAccount(id);
    if (!target) return fail(request, reply, 404, "用户不存在");
    await setUserStatus(id, parsed.data.status);
    return reply.send(envelope(request, { id, status: parsed.data.status }));
  });
}
