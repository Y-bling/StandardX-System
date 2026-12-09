import type { FastifyInstance, FastifyRequest } from 'fastify';
import { checkCsrf } from './guard';
import { currentSession } from './session';

/**
 * CSRF 防护：所有状态变更类请求（POST / PUT / PATCH / DELETE）必须回传会话内的 csrf 令牌。
 * 未登录请求放行（登录 / 注册接口自身不需要 CSRF）。
 */
export async function registerCsrfGuard(app: FastifyInstance): Promise<void> {
  app.addHook("onRequest", async (request: FastifyRequest, reply) => {
    const method = request.method.toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
    if (!request.url.startsWith("/api/")) return;

    const session = await currentSession(request);
    if (!session) return; // 未登录请求由各自接口处理

    const header = request.headers["x-csrf-token"];
    const token = Array.isArray(header) ? header[0] : header;
    if (checkCsrf(session, token)) return;

    reply
      .code(403)
      .send({ code: 403, message: "CSRF 校验失败，请刷新页面后重试", data: null, request_id: request.id });
  });
}
