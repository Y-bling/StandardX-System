/**
 * 阶段 3：内容发布与审核工作流、后台管理页面的测试。
 * 需要容器内 PostgreSQL + Redis；任一不可用时整组跳过。
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { BuiltApp } from '../src/app';

describe('阶段 3 内容与审核', () => {
  let built: BuiltApp | null = null;
  let ready = false;
  let adminCookie = '';
  let adminCsrf = '';
  let articleId = 0;
  let adminUserId = 0;

  beforeAll(async () => {
    try {
      const mod = await import('../src/app');
      built = await mod.buildApp({ logger: false });
      await built.app.ready();
      const { pool } = await import('../src/db/pool');
      await pool.query('SELECT 1');
      const { ensureRedis } = await import('../src/redis');
      await ensureRedis();

      const { hashPassword } = await import('../src/auth/password');
      const { createUser, setUserRoles } = await import('../src/auth/rbac');
      const username = 'test_admin_' + Date.now();
      const hash = await hashPassword('Test123456');
      const userId = await createUser(username, hash, null);
      adminUserId = userId;
      await setUserRoles(userId, ['super_admin']);

      const login = await built.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username, password: 'Test123456' },
      });
      adminCookie = String(login.headers['set-cookie']).split(';')[0];
      const csrf = await built.app.inject({
        method: 'GET',
        url: '/api/v1/auth/csrf',
        headers: { cookie: adminCookie },
      });
      adminCsrf = csrf.json().data.csrf as string;
      ready = true;
    } catch {
      ready = false;
      built = null;
    }
  });

  afterAll(async () => {
    if (built) {
      const { pool } = await import('../src/db/pool');
      await pool.query('DELETE FROM articles WHERE id = $1', [articleId]);
      await pool.query('DELETE FROM users WHERE id = $1', [adminUserId]);
      await built.app.close();
    }
  });

  it('新建内容后状态为草稿', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/articles',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {
        title: '测试内容 ' + Date.now(),
        summary: '摘要',
        content: '正文',
        categoryId: 1,
      },
    });
    expect(res.statusCode).toBe(201);
    articleId = res.json().data.id as number;

    const detail = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/articles/' + articleId,
      headers: { cookie: adminCookie },
    });
    expect(detail.json().data.status).toBe('draft');
  });

  it('未发布内容不出现在公开列表', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/api/v1/articles' });
    expect(res.statusCode).toBe(200);
    const ids = (res.json().data.items as { id: number }[]).map((i) => i.id);
    expect(ids).not.toContain(articleId);
  });

  it('草稿不能直接发布，必须先提交审核', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/articles/' + articleId + '/approve',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
  });

  it('提交审核后状态变为待审核', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/articles/' + articleId + '/submit',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('pending');
  });

  it('待审核队列包含该内容', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/review-queue',
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const ids = (res.json().data.items as { id: number }[]).map((i) => i.id);
    expect(ids).toContain(articleId);
  });

  it('审核通过后进入公开列表，并留下审核日志', async () => {
    if (!ready || !built) return;
    const approve = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/articles/' + articleId + '/approve',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { comment: '内容完整，通过' },
    });
    expect(approve.statusCode).toBe(200);

    const list = await built.app.inject({ method: 'GET', url: '/api/v1/articles' });
    const ids = (list.json().data.items as { id: number }[]).map((i) => i.id);
    expect(ids).toContain(articleId);

    const detail = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/articles/' + articleId,
      headers: { cookie: adminCookie },
    });
    const logs = detail.json().data.reviewLogs as { action: string }[];
    expect(logs.map((l) => l.action)).toContain('submit');
    expect(logs.map((l) => l.action)).toContain('approve');
  });

  it('已发布内容不能直接编辑', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/articles/' + articleId,
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { title: '改标题', content: '改正文' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('无权限账号访问后台 API 返回 403', async () => {
    if (!ready || !built) return;
    const { pool } = await import('../src/db/pool');
    const { hashPassword } = await import('../src/auth/password');
    const { createUser } = await import('../src/auth/rbac');
    const username = 'test_viewer_' + Date.now();
    const hash = await hashPassword('Test123456');
    const userId = await createUser(username, hash, null);

    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username, password: 'Test123456' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0];

    const res = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/users',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(403);

    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  });

  it('管理员重置密码后可用新密码登录', async () => {
    if (!ready || !built) return;
    const { pool } = await import('../src/db/pool');
    const { hashPassword } = await import('../src/auth/password');
    const { createUser } = await import('../src/auth/rbac');
    const username = 'test_reset_' + Date.now();
    const hash = await hashPassword('Test123456');
    const userId = await createUser(username, hash, null);

    const reset = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/users/' + userId + '/reset-password',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { newPassword: 'Reset12345', note: '测试重置' },
    });
    expect(reset.statusCode).toBe(200);

    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username, password: 'Reset12345' },
    });
    expect(login.statusCode).toBe(200);

    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  });

  it('审核员角色（无 content:create）也能进入内容列表与待审队列', async () => {
    if (!ready || !built) return;
    const { pool } = await import('../src/db/pool');
    const { hashPassword } = await import('../src/auth/password');
    const { createUser, setUserRoles } = await import('../src/auth/rbac');
    const username = 'test_reviewer_' + Date.now();
    const hash = await hashPassword('Test123456');
    const userId = await createUser(username, hash, null);
    // reviewer 角色只有 review / publish / offline / edit，没有 create
    await setUserRoles(userId, ['reviewer']);

    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username, password: 'Test123456' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0];

    const list = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/articles',
      headers: { cookie },
    });
    expect(list.statusCode).toBe(200);

    const queue = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/review-queue',
      headers: { cookie },
    });
    expect(queue.statusCode).toBe(200);

    // 后台页面也要能进
    const page = await built.app.inject({
      method: 'GET',
      url: '/admin/articles',
      headers: { cookie },
    });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('内容管理');

    await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  });

  it('管理员不能移除自己的超级管理员角色', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/users/' + adminUserId + '/roles',
      headers: { cookie: adminCookie, 'x-csrf-token': adminCsrf },
      payload: { roles: ['viewer'] },
    });
    expect(res.statusCode).toBe(409);
  });

});
