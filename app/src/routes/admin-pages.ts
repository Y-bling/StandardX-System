import type { FastifyInstance } from 'fastify';
import { registerArticleAdmin } from './admin-pages-content';
import { registerUserAdmin } from './admin-pages-users';
import { registerAuthForms } from './admin-pages-auth';
import { registerAdminOverview } from './admin-pages-overview';

/**
 * 后台管理系统页面路由。
 * 拆成多个文件是为了避免单文件过大：
 * - admin-pages-overview.ts  概览
 * - admin-pages-content.ts   内容 CRUD 与审核状态流转
 * - admin-pages-users.ts     用户与角色管理、管理员重置密码
 * - admin-pages-auth.ts      登录 / 注册表单
 * 公共辅助函数在 admin-shared.ts。
 */
export async function registerAdminPageRoutes(app: FastifyInstance): Promise<void> {
  registerAdminOverview(app);
  registerArticleAdmin(app);
  registerUserAdmin(app);
  registerAuthForms(app);
}
