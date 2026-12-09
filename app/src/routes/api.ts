import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getSiteInfo } from '../site';
import {
  getStandardDetail,
  searchStandards,
  suggestStandards,
  type RecordType,
} from '../repositories/standards';

/** 统一响应信封（docs/架构设计-v1.md §8.1） */
function envelope(request: FastifyRequest, data: unknown): Record<string, unknown> {
  return { code: 0, message: 'ok', data, request_id: request.id };
}

function fail(request: FastifyRequest, reply: FastifyReply, status: number, message: string): unknown {
  return reply.code(status).send({ code: status, message, data: null, request_id: request.id });
}

export const searchQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.string().trim().max(20).optional(),
  domain: z.string().trim().max(50).optional(),
  category: z.string().trim().max(50).optional(),
  body: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(50).default(20),
});

export type SearchQuery = z.infer<typeof searchQuerySchema>;

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });
const suggestQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

async function handleSearch(
  request: FastifyRequest,
  reply: FastifyReply,
  recordType: RecordType,
): Promise<unknown> {
  const parsed = searchQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    return fail(request, reply, 400, `查询参数不合法：${parsed.error.issues[0]?.message ?? '未知错误'}`);
  }
  const q = parsed.data;
  const result = await searchStandards({
    q: q.q,
    status: q.status,
    domain: q.domain,
    category: q.category,
    bodyId: q.body,
    recordType,
    page: q.page,
    size: q.size,
  });
  return reply.send(envelope(request, result));
}

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/standards', async (request, reply) => handleSearch(request, reply, 'standard'));

  app.get('/api/v1/regulations', async (request, reply) => handleSearch(request, reply, 'regulation'));

  app.get('/api/v1/standards/suggest', async (request, reply) => {
    const parsed = suggestQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return fail(request, reply, 400, `查询参数不合法：${parsed.error.issues[0]?.message ?? '未知错误'}`);
    }
    const items = await suggestStandards(parsed.data.q, parsed.data.limit);
    return reply.send(envelope(request, { items }));
  });

  app.get('/api/v1/standards/:id', async (request, reply) => {
    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) return fail(request, reply, 400, 'id 必须是正整数');
    const detail = await getStandardDetail(parsed.data.id);
    if (!detail) return fail(request, reply, 404, '未找到该规范');
    return reply.send(envelope(request, detail));
  });

  app.get('/api/v1/meta', async (request, reply) => {
    const meta = await getSiteInfo();
    return reply.send(envelope(request, meta));
  });
}
