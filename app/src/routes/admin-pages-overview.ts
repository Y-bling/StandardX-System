import type { FastifyInstance } from 'fastify';
import { listUsers, PERM_CONTENT_CREATE, PERM_CONTENT_REVIEW, PERM_USER_MANAGE } from '../auth/rbac';
import { listArticles, listCategories } from '../repositories/articles';
import { renderView } from '../views';
import {
  adminCommon,
  requireAdminSession,
  sendHtml,
  statusLabel,
} from './admin-shared';

export function registerAdminOverview(app: FastifyInstance): void {
  app.get("/admin", async (request, reply) => {
    const session = await requireAdminSession(request, reply);
    if (!session) return reply;

    const canReadContent = session.user.permissions.includes(PERM_CONTENT_CREATE);
    const canReview = session.user.permissions.includes(PERM_CONTENT_REVIEW);
    const canManageUsers = session.user.permissions.includes(PERM_USER_MANAGE);

    const [pending, published, users, categories] = await Promise.all([
      canReadContent
        ? listArticles({ status: "pending", page: 1, size: 5 })
        : Promise.resolve({ items: [], total: 0 }),
      canReadContent
        ? listArticles({ status: "published", page: 1, size: 5 })
        : Promise.resolve({ items: [], total: 0 }),
      canManageUsers ? listUsers() : Promise.resolve([]),
      canReadContent ? listCategories() : Promise.resolve([]),
    ]);

    return sendHtml(
      reply,
      renderView("admin/index", {
        ...adminCommon(session, "后台概览 —— StandardX", "后台概览"),
        pending,
        published,
        userCount: canManageUsers ? users.length : null,
        categories,
        statusLabel,
        canReadContent,
        canReview,
        canManageUsers,
      }),
    );
  });
}
