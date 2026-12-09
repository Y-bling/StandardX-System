import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAnyPermission, requirePermission } from '../auth/guard';
import {
  PERM_CONTENT_CREATE,
  PERM_CONTENT_EDIT,
  PERM_CONTENT_OFFLINE,
  PERM_CONTENT_PUBLISH,
  PERM_CONTENT_REVIEW,
  PERM_CONTENT_SUBMIT,
} from '../auth/rbac';
import {
  createArticle,
  getArticleById,
  listArticles,
  listCategories,
  listReviewLogs,
  transitionArticle,
  updateArticle,
  type ArticleStatus,
} from '../repositories/articles';

function envelope(request: FastifyRequest, data: unknown): Record<string, unknown> {
  return { code: 0, message: "ok", data, request_id: request.id };
}

function fail(request: FastifyRequest, reply: FastifyReply, status: number, message: string): unknown {
  return reply.code(status).send({ code: status, message, data: null, request_id: request.id });
}

const statusSchema = z.enum(["draft", "pending", "published", "offline"]);

/** 「能读内容」的权限集合：任一命中即可查看内容列表与详情 */
const CONTENT_READ_PERMISSIONS = [
  PERM_CONTENT_CREATE,
  PERM_CONTENT_EDIT,
  PERM_CONTENT_SUBMIT,
  PERM_CONTENT_REVIEW,
  PERM_CONTENT_PUBLISH,
  PERM_CONTENT_OFFLINE,
];

const listSchema = z.object({
  status: statusSchema.optional(),
  category: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  size: z.coerce.number().int().min(1).max(50).default(20),
});

const articleSchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(200, "标题最多 200 字"),
  summary: z.string().trim().max(500).optional(),
  digest: z.string().trim().max(300, "摘要最多 300 字").optional(),
  content: z.string().trim().min(1, "请填写正文"),
  contentFormat: z.enum(["html", "plain"]).optional(),
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  coverMediaId: z.coerce.number().int().positive().nullable().optional(),
});

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  // 中文标题 slug 化后可能为空，用时间戳兜底保证唯一性来源
  return base || "article-" + Date.now().toString(36);
}

export async function registerContentRoutes(app: FastifyInstance): Promise<void> {
  // 公开：已发布文章列表
  app.get("/api/v1/articles", async (request, reply) => {
    const parsed = listSchema.safeParse(request.query);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const q = parsed.data;
    const result = await listArticles({
      status: "published",
      categoryId: q.category,
      page: q.page,
      size: q.size,
    });
    return reply.send(envelope(request, result));
  });

  // 公开：文章详情（只暴露已发布）
  app.get("/api/v1/articles/:id", async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const article = await getArticleById(id);
    if (!article) return fail(request, reply, 404, "文章不存在");
    if (article.status !== "published") {
      return fail(request, reply, 404, "文章不存在");
    }
    return reply.send(envelope(request, article));
  });

  // 后台：文章列表（可按状态过滤）
  app.get("/api/v1/admin/articles", async (request, reply) => {
    const session = await requireAnyPermission(request, reply, CONTENT_READ_PERMISSIONS);
    if (!session) return reply;
    const parsed = listSchema.safeParse(request.query);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const q = parsed.data;
    const result = await listArticles({
      status: q.status,
      categoryId: q.category,
      page: q.page,
      size: q.size,
    });
    return reply.send(envelope(request, result));
  });

  // 后台：单篇详情（含审核日志）
  app.get("/api/v1/admin/articles/:id", async (request, reply) => {
    const session = await requireAnyPermission(request, reply, CONTENT_READ_PERMISSIONS);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const article = await getArticleById(id);
    if (!article) return fail(request, reply, 404, "文章不存在");
    const logs = await listReviewLogs(id);
    return reply.send(envelope(request, { ...article, reviewLogs: logs }));
  });

  // 后台：新建文章
  app.post("/api/v1/admin/articles", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_CREATE);
    if (!session) return reply;
    const parsed = articleSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const d = parsed.data;
    const id = await createArticle({
      title: d.title,
      slug: slugify(d.title) + "-" + Math.random().toString(36).slice(2, 8),
      summary: d.summary || null,
      digest: d.digest || null,
      content: d.content,
      contentFormat: d.contentFormat ?? "html",
      categoryId: d.categoryId ?? null,
      coverMediaId: d.coverMediaId ?? null,
      authorId: session.user.id,
    });
    return reply.code(201).send(envelope(request, { id }));
  });

  // 后台：编辑文章（仅草稿可改，避免已发布内容被静默篡改）
  app.put("/api/v1/admin/articles/:id", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_EDIT);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const parsed = articleSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(request, reply, 400, parsed.error.issues[0]?.message ?? "参数不合法");
    }
    const existing = await getArticleById(id);
    if (!existing) return fail(request, reply, 404, "文章不存在");
    if (existing.status !== "draft" && existing.status !== "offline") {
      return fail(request, reply, 409, "只有草稿或已下线的内容可以编辑");
    }
    const d = parsed.data;
    await updateArticle({
      id,
      title: d.title,
      summary: d.summary || null,
      digest: d.digest || null,
      content: d.content,
      contentFormat: d.contentFormat ?? "html",
      categoryId: d.categoryId ?? null,
      coverMediaId: d.coverMediaId ?? null,
    });
    return reply.send(envelope(request, { id }));
  });

  // 后台：提交审核
  app.post("/api/v1/admin/articles/:id/submit", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_SUBMIT);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const body = request.body as { comment?: string } | undefined;
    const result = await transitionArticle({
      articleId: id,
      to: "pending",
      reviewerId: session.user.id,
      comment: body?.comment ?? null,
    });
    if (!result.ok) return fail(request, reply, 409, result.message ?? "状态流转失败");
    return reply.send(envelope(request, { id, status: "pending" }));
  });

  // 后台：审核通过并发布
  app.post("/api/v1/admin/articles/:id/approve", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_REVIEW);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const body = request.body as { comment?: string } | undefined;
    const result = await transitionArticle({
      articleId: id,
      to: "published",
      reviewerId: session.user.id,
      comment: body?.comment ?? null,
    });
    if (!result.ok) return fail(request, reply, 409, result.message ?? "状态流转失败");
    return reply.send(envelope(request, { id, status: "published" }));
  });

  // 后台：审核驳回，退回草稿
  app.post("/api/v1/admin/articles/:id/reject", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_REVIEW);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const body = request.body as { comment?: string } | undefined;
    const result = await transitionArticle({
      articleId: id,
      to: "draft",
      reviewerId: session.user.id,
      comment: body?.comment ?? null,
    });
    if (!result.ok) return fail(request, reply, 409, result.message ?? "状态流转失败");
    return reply.send(envelope(request, { id, status: "draft" }));
  });

  // 后台：下线
  app.post("/api/v1/admin/articles/:id/offline", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_OFFLINE);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) return fail(request, reply, 400, "id 必须是正整数");
    const body = request.body as { comment?: string } | undefined;
    const result = await transitionArticle({
      articleId: id,
      to: "offline",
      reviewerId: session.user.id,
      comment: body?.comment ?? null,
    });
    if (!result.ok) return fail(request, reply, 409, result.message ?? "状态流转失败");
    return reply.send(envelope(request, { id, status: "offline" }));
  });

  // 栏目字典
  app.get("/api/v1/admin/categories", async (request, reply) => {
    const session = await requireAnyPermission(request, reply, CONTENT_READ_PERMISSIONS);
    if (!session) return reply;
    const items = await listCategories();
    return reply.send(envelope(request, { items }));
  });

  // 后台：待审核队列
  app.get("/api/v1/admin/review-queue", async (request, reply) => {
    const session = await requirePermission(request, reply, PERM_CONTENT_REVIEW);
    if (!session) return reply;
    const result = await listArticles({ status: "pending" as ArticleStatus, page: 1, size: 50 });
    return reply.send(envelope(request, result));
  });
}
