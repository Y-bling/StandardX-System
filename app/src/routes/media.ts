import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requirePermission } from '../auth/guard';
import { PERM_CONTENT_CREATE } from '../auth/rbac';
import { getMedia, saveMedia } from '../repositories/media';

function envelope(request: FastifyRequest, data: unknown): Record<string, unknown> {
  return { code: 0, message: "ok", data, request_id: request.id };
}

function fail(request: FastifyRequest, reply: FastifyReply, status: number, message: string): unknown {
  return reply.code(status).send({ code: status, message, data: null, request_id: request.id });
}

export async function registerMediaRoutes(app: FastifyInstance): Promise<void> {
  // 公开读取图片：/media/:id
  app.get('/media/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return fail(request, reply, 400, 'id 必须是正整数');
    }
    const media = await getMedia(id);
    if (!media) return fail(request, reply, 404, '图片不存在');
    // 图片内容不可变，可以长缓存
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    reply.header('Content-Type', media.mimeType);
    reply.header('Content-Length', String(media.content.length));
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(media.content);
  });

  // 后台上传：接收 base64（前端读文件后转 base64，避免引入 multipart 解析）
  app.post('/api/v1/admin/media', async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_CREATE);
    if (!session) return reply;
    const body = request.body as
      | { filename?: string; mimeType?: string; dataBase64?: string }
      | undefined;
    const dataBase64 = String(body?.dataBase64 ?? '');
    if (dataBase64 === '') return fail(request, reply, 400, '缺少图片数据');

    let buffer: Buffer;
    try {
      buffer = Buffer.from(dataBase64, 'base64');
    } catch {
      return fail(request, reply, 400, '图片数据不是合法的 base64');
    }
    if (buffer.length === 0) return fail(request, reply, 400, '图片内容为空');

    try {
      const meta = await saveMedia({
        filename: String(body?.filename ?? 'image').slice(0, 200),
        mimeType: String(body?.mimeType ?? 'image/png'),
        content: buffer,
        uploadedBy: session.user.id,
      });
      return reply.code(201).send(envelope(request, { ...meta, url: '/media/' + meta.id }));
    } catch (err) {
      const message = err instanceof Error ? err.message : '上传失败';
      return fail(request, reply, 400, message);
    }
  });
}
