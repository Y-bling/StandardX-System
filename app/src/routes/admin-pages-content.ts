import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { checkCsrf } from '../auth/guard';
import {
  PERM_CONTENT_CREATE,
  PERM_CONTENT_EDIT,
  PERM_CONTENT_OFFLINE,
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
import { renderView } from '../views';
import type { SessionData } from '../auth/session';
import {
  adminCommon,
  canViewContent,
  errorPage,
  requireAdminSession,
  sendHtml,
  statusLabel,
} from './admin-shared';

/** 表单里「未分类」「不设封面」提交的是空字符串，先归一成 undefined 再校验 */
const optionalId = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? undefined : v),
  z.coerce.number().int().positive().optional(),
);

const articleBodySchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(200),
  summary: z.string().trim().max(500).optional(),
  digest: z.string().trim().max(300, "摘要最多 300 字").optional(),
  content: z.string().trim().min(1, "请填写正文").max(2000000, "正文过长"),
  contentFormat: z.enum(["html", "plain"]).optional(),
  categoryId: optionalId,
  coverMediaId: optionalId,
});

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "article-" + Date.now().toString(36);
}

/** 模板需要的权限标记集中在这里，避免各处漏传导致模板渲染报错 */
function formFlags(session: SessionData) {
  return {
    canCreate: session.user.permissions.includes(PERM_CONTENT_CREATE),
    canEdit: session.user.permissions.includes(PERM_CONTENT_EDIT),
    canSubmit: session.user.permissions.includes(PERM_CONTENT_SUBMIT),
    canReview: session.user.permissions.includes(PERM_CONTENT_REVIEW),
    canOffline: session.user.permissions.includes(PERM_CONTENT_OFFLINE),
  };
}

export function registerArticleAdmin(app: FastifyInstance): void {
  // 内容列表（需内容编辑权限，避免只读账号看到草稿）
  app.get("/admin/articles", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!canViewContent(session)) {
      return errorPage(reply, 403, "无权限", "当前账号没有内容管理权限。");
    }
    const q = request.query as { status?: string; page?: string };
    const status = ["draft", "pending", "published", "offline"].includes(q.status ?? "")
      ? (q.status as ArticleStatus)
      : undefined;
    const page = Math.max(1, Number(q.page ?? 1) || 1);
    const [result, categories] = await Promise.all([
      listArticles({ status, page, size: 20 }),
      listCategories(),
    ]);
    return sendHtml(
      reply,
      renderView("admin/articles", {
        ...adminCommon(session, "内容管理 —— StandardX", "内容管理", "articles"),
        result,
        categories,
        status,
        page,
        statusLabel,
        canCreate: session.user.permissions.includes(PERM_CONTENT_CREATE),
        canReview: session.user.permissions.includes(PERM_CONTENT_REVIEW),
        canSubmit: session.user.permissions.includes(PERM_CONTENT_SUBMIT),
        canOffline: session.user.permissions.includes(PERM_CONTENT_OFFLINE),
      }),
    );
  });

  // 新建内容表单
  app.get("/admin/articles/new", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    if (!session.user.permissions.includes(PERM_CONTENT_CREATE)) {
      return errorPage(reply, 403, "无权限", "当前账号没有创建内容的权限。");
    }
    const categories = await listCategories();
    return sendHtml(
      reply,
      renderView("admin/article-form", {
        ...adminCommon(session, "新建内容 —— StandardX", "新建内容", "article-new"),
        articleId: null,
        formValues: {
          title: "",
          content: "",
          digest: "",
          coverMediaId: null,
          categoryId: null,
        },
        categories,
        logs: [],
        statusLabel,
        ...formFlags(session),
        editor: true,
        error: null,
      }),
    );
  });

  // 编辑内容表单
  app.get("/admin/articles/:id", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    // 审核员需要能打开待审内容才能审核，因此这里放行任一内容类权限
    if (!canViewContent(session)) {
      return errorPage(reply, 403, "无权限", "当前账号没有内容查看权限。");
    }
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return errorPage(reply, 400, "参数不合法", "文章 id 必须是正整数。");
    }
    const article = await getArticleById(id);
    if (!article) {
      return errorPage(reply, 404, "未找到该内容", "这条内容不存在或已被删除。");
    }
    const [categories, logs] = await Promise.all([listCategories(), listReviewLogs(id)]);
    return sendHtml(
      reply,
      renderView("admin/article-form", {
        ...adminCommon(session, article.title + " —— StandardX", "编辑内容", "articles"),
        articleId: article.id,
        formValues: {
          title: article.title,
          content: article.content,
          digest: article.digest ?? "",
          coverMediaId: article.coverMediaId,
          categoryId: article.categoryId,
        },
        categories,
        logs,
        statusLabel,
        ...formFlags(session),
        editor: true,
        error: null,
      }),
    );
  });

  // 保存（新建）
  app.post("/admin/articles", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    const body = request.body as Record<string, string>;
    if (!checkCsrf(session, body._csrf)) {
      return errorPage(reply, 403, "CSRF 校验失败", "请刷新页面后重试。");
    }
    if (!session.user.permissions.includes(PERM_CONTENT_CREATE)) {
      return errorPage(reply, 403, "无权限", "当前账号没有创建内容的权限。");
    }
    const parsed = articleBodySchema.safeParse(body);
    if (!parsed.success) {
      const categories = await listCategories();
      return sendHtml(
        reply,
        renderView("admin/article-form", {
          ...adminCommon(session, "新建内容 —— StandardX", "新建内容", "article-new"),
          articleId: null,
          formValues: {
            title: String(body.title ?? ""),
            content: String(body.content ?? ""),
            digest: String(body.digest ?? ""),
            coverMediaId: Number(body.coverMediaId) || null,
            categoryId: Number(body.categoryId) || null,
          },
          categories,
          logs: [],
          statusLabel,
          ...formFlags(session),
          editor: true,
          error: parsed.error.issues[0]?.message ?? "参数不合法",
        }),
        400,
      );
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
    return reply.redirect("/admin/articles/" + id);
  });

  // 保存（编辑）
  app.post("/admin/articles/:id/update", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    const body = request.body as Record<string, string>;
    if (!checkCsrf(session, body._csrf)) {
      return errorPage(reply, 403, "CSRF 校验失败", "请刷新页面后重试。");
    }
    if (!session.user.permissions.includes(PERM_CONTENT_EDIT)) {
      return errorPage(reply, 403, "无权限", "当前账号没有编辑内容的权限。");
    }
    const existing = await getArticleById(id);
    if (!existing) {
      return errorPage(reply, 404, "未找到该内容", "这条内容不存在。");
    }
    if (existing.status !== "draft" && existing.status !== "offline") {
      return errorPage(reply, 409, "当前状态不可编辑", "只有草稿或已下线的内容可以编辑。");
    }
    const parsed = articleBodySchema.safeParse(body);
    if (!parsed.success) {
      const categories = await listCategories();
      return sendHtml(
        reply,
        renderView("admin/article-form", {
          ...adminCommon(session, existing.title + " —— StandardX", "编辑内容", "articles"),
          articleId: id,
          formValues: {
            title: String(body.title ?? existing.title),
            content: String(body.content ?? existing.content),
            digest: String(body.digest ?? existing.digest ?? ""),
            coverMediaId: Number(body.coverMediaId) || existing.coverMediaId,
            categoryId: Number(body.categoryId) || existing.categoryId,
          },
          categories,
          logs: [],
          statusLabel,
          ...formFlags(session),
          editor: true,
          error: parsed.error.issues[0]?.message ?? "参数不合法",
        }),
        400,
      );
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
    return reply.redirect("/admin/articles/" + id);
  });

  // 状态流转：提交审核 / 审核通过 / 驳回 / 下线
  app.post("/admin/articles/:id/transition", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;
    const id = Number((request.params as { id: string }).id);
    const body = request.body as Record<string, string>;
    if (!checkCsrf(session, body._csrf)) {
      reply.code(403).send("CSRF 校验失败");
      return reply;
    }
    const action = String(body.action ?? "");
    const need =
      action === "submit"
        ? PERM_CONTENT_SUBMIT
        : action === "approve" || action === "reject"
          ? PERM_CONTENT_REVIEW
          : action === "offline"
            ? PERM_CONTENT_OFFLINE
            : "";
    if (!need || !session.user.permissions.includes(need)) {
      reply.code(403).send("没有该操作权限");
      return reply;
    }
    const to: ArticleStatus =
      action === "submit"
        ? "pending"
        : action === "approve"
          ? "published"
          : action === "reject"
            ? "draft"
            : "offline";
    const result = await transitionArticle({
      articleId: id,
      to,
      reviewerId: session.user.id,
      comment: body.comment ?? null,
    });
    if (!result.ok) {
      reply.code(409).send(result.message ?? "状态流转失败");
      return reply;
    }
    return reply.redirect("/admin/articles/" + id);
  });
}
