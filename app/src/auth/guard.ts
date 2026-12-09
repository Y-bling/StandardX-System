import type { FastifyReply, FastifyRequest } from 'fastify';
import { currentSession, type SessionData } from './session';

/** 需要登录才能访问 */
export async function requireUser(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<SessionData | null> {
  const session = await currentSession(request);
  if (!session) {
    reply.code(401).send({ code: 401, message: "请先登录", data: null, request_id: request.id });
    return null;
  }
  if (session.user.status === "disabled") {
    reply.code(403).send({ code: 403, message: "账号已被停用", data: null, request_id: request.id });
    return null;
  }
  return session;
}

/** 需要具备指定权限（任一命中即可） */
export async function requirePermission(
  request: FastifyRequest,
  reply: FastifyReply,
  permission: string,
): Promise<SessionData | null> {
  const session = await requireUser(request, reply);
  if (!session) return null;
  if (!session.user.permissions.includes(permission)) {
    reply
      .code(403)
      .send({ code: 403, message: "没有该操作权限", data: null, request_id: request.id });
    return null;
  }
  return session;
}

/**
 * 需要具备指定权限之一（任一命中即可）。
 * 用于「能读内容」这类语义——审核员有 content:review 但没有 content:create，
 * 只判单个权限会让审核员够不到待审核队列。
 */
export async function requireAnyPermission(
  request: FastifyRequest,
  reply: FastifyReply,
  permissions: string[],
): Promise<SessionData | null> {
  const session = await requireUser(request, reply);
  if (!session) return null;
  if (!permissions.some((p) => session.user.permissions.includes(p))) {
    reply
      .code(403)
      .send({ code: 403, message: "没有该操作权限", data: null, request_id: request.id });
    return null;
  }
  return session;
}

/** 校验 CSRF 令牌：状态变更类请求必须带上会话内的 csrf */
export function checkCsrf(session: SessionData, token: string | undefined): boolean {
  return typeof token === "string" && token.length > 0 && token === session.csrf;
}
