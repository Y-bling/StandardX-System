import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  clearSessionCookie,
  currentSession,
  destroySession,
  sessionIdOf,
  type SessionData,
} from '../auth/session';
import { PERM_CONTENT_CREATE, PERM_USER_MANAGE } from '../auth/rbac';
import { config } from '../config';
import { renderView } from '../views';

const HTML = "text/html; charset=utf-8";

export function sendHtml(reply: FastifyReply, html: string, status = 200): unknown {
  reply.header("Cache-Control", "no-store");
  return reply.code(status).type(HTML).send(html);
}

/** 后台通用错误页 */
export function errorPage(reply: FastifyReply, status: number, heading: string, message: string): unknown {
  return sendHtml(
    reply,
    renderView("error", {
      title: heading + " —— StandardX",
      description: message,
      heading,
      message,
      statusClass: () => "",
      buildUrl: () => "",
      assetVersion: config.APP_VERSION,
      dataUpdatedAt: "—",
      site: null,
    }),
    status,
  );
}

/** 未登录时跳转到登录页，并记住原本要去的地址 */
export async function requireAdminSession(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<SessionData | null> {
  const session = await currentSession(request);
  if (!session) {
    reply.redirect("/login?next=" + encodeURIComponent(request.url));
    return null;
  }
  if (session.user.status === "disabled") {
    await destroySession(sessionIdOf(request));
    clearSessionCookie(reply);
    reply.redirect("/login?error=disabled");
    return null;
  }
  return session;
}

export function adminCommon(session: SessionData, title: string, heading: string) {
  return {
    title,
    heading,
    user: session.user,
    csrf: session.csrf,
    assetVersion: config.APP_VERSION,
    roleLabel,
    canReadContent: session.user.permissions.includes(PERM_CONTENT_CREATE),
    canManageUsers: session.user.permissions.includes(PERM_USER_MANAGE),
  };
}

export const statusLabel: Record<string, string> = {
  draft: "草稿",
  pending: "待审核",
  published: "已发布",
  offline: "已下线",
};

export const roleLabel: Record<string, string> = {
  super_admin: "超级管理员",
  reviewer: "审核员",
  editor: "编辑",
  viewer: "只读观察员",
};
