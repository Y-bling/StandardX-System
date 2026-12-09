/**
 * 阶段 3 增强：公众号式编辑器、后台左侧模块导航、封面图与摘要。
 * 需要容器内 PostgreSQL + Redis；任一不可用时整组跳过。
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import type { BuiltApp } from '../src/app';

// 1x1 透明 PNG
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('阶段 3 编辑器与后台导航', () => {
  let built: BuiltApp | null = null;
  let ready = false;
  let cookie = '';
  let csrf = '';
  let adminUserId = 0;
  let viewerUserId = 0;
  const articleIds: number[] = [];
  const mediaIds: number[] = [];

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
      const username = 'test_editor_' + Date.now();
      const hash = await hashPassword('Test123456');
      adminUserId = await createUser(username, hash, null);
      await setUserRoles(adminUserId, ['super_admin']);

      const login = await built.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { username, password: 'Test123456' },
      });
      cookie = String(login.headers['set-cookie']).split(';')[0];
      const token = await built.app.inject({
        method: 'GET',
        url: '/api/v1/auth/csrf',
        headers: { cookie },
      });
      csrf = token.json().data.csrf as string;
      ready = true;
    } catch {
      ready = false;
      built = null;
    }
  });

  afterAll(async () => {
    if (!built) return;
    const { pool } = await import('../src/db/pool');
    if (articleIds.length) {
      await pool.query('DELETE FROM articles WHERE id = ANY($1::bigint[])', [articleIds]);
    }
    if (mediaIds.length) {
      await pool.query('DELETE FROM media_files WHERE id = ANY($1::bigint[])', [mediaIds]);
    }
    if (adminUserId) await pool.query('DELETE FROM users WHERE id = $1', [adminUserId]);
    if (viewerUserId) await pool.query('DELETE FROM users WHERE id = $1', [viewerUserId]);
    await built.app.close();
  });

  it('后台页面渲染左侧模块导航并按分组归类', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'GET',
      url: '/admin',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="admin-shell"');
    expect(res.body).toContain('class="admin-side"');
    expect(res.body).toContain('nav-group-title">工作台');
    expect(res.body).toContain('nav-group-title">内容管理');
    expect(res.body).toContain('nav-group-title">系统管理');
    expect(res.body).toContain('href="/admin/articles"');
    expect(res.body).toContain('href="/admin/users"');
    // 当前模块高亮
    expect(res.body).toContain('class="on"');
  });

  it('新建内容页是公众号式编辑器：工具栏、封面、摘要、预览', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'GET',
      url: '/admin/articles/new',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="editor-form"');
    expect(res.body).toContain('editor-toolbar');
    expect(res.body).toContain('data-cmd="bold"');
    expect(res.body).toContain('data-cmd="formatBlock"');
    expect(res.body).toContain('data-action="image"');
    expect(res.body).toContain('id="coverInput"');
    expect(res.body).toContain('id="digestField"');
    expect(res.body).toContain('id="editorPreview"');
    expect(res.body).toContain('id="editorBody"');
    expect(res.body).toContain('/static/editor.js?v=');
  });

  it('只读账号的侧边栏不显示用户管理入口', async () => {
    if (!ready || !built) return;
    const { hashPassword } = await import('../src/auth/password');
    const { createUser } = await import('../src/auth/rbac');
    const username = 'test_viewer_nav_' + Date.now();
    const hash = await hashPassword('Test123456');
    viewerUserId = await createUser(username, hash, null);

    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { username, password: 'Test123456' },
    });
    const viewerCookie = String(login.headers['set-cookie']).split(';')[0];

    const res = await built.app.inject({
      method: 'GET',
      url: '/admin',
      headers: { cookie: viewerCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('class="admin-shell"');
    expect(res.body).not.toContain('href="/admin/users"');
  });

  it('上传的封面图可以通过 /media/:id 读回', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/media',
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { filename: 'cover.png', mimeType: 'image/png', dataBase64: PNG_BASE64 },
    });
    expect(res.statusCode).toBe(201);
    const id = Number(res.json().data.id);
    mediaIds.push(id);
    expect(res.json().data.url).toBe('/media/' + id);

    const read = await built.app.inject({ method: 'GET', url: '/media/' + id });
    expect(read.statusCode).toBe(200);
    expect(String(read.headers['content-type'])).toContain('image/png');
    expect(read.rawPayload.length).toBeGreaterThan(0);
  });

  it('内容可以挂封面图，并在列表与编辑页回填', async () => {
    if (!ready || !built) return;
    const upload = await built.app.inject({
      method: 'POST',
      url: '/api/v1/admin/media',
      headers: { cookie, 'x-csrf-token': csrf },
      payload: { filename: 'cover.png', mimeType: 'image/png', dataBase64: PNG_BASE64 },
    });
    expect(upload.statusCode).toBe(201);
    const mediaId = Number(upload.json().data.id);
    mediaIds.push(mediaId);

    const title = '带封面的内容 ' + Date.now();
    const payload = new URLSearchParams();
    payload.set('_csrf', csrf);
    payload.set('title', title);
    payload.set('content', '<p>正文</p>');
    payload.set('digest', '手写摘要');
    payload.set('coverMediaId', String(mediaId));
    payload.set('categoryId', '1');

    const res = await built.app.inject({
      method: 'POST',
      url: '/admin/articles',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: payload.toString(),
    });
    expect(res.statusCode).toBe(302);
    const id = Number(String(res.headers['location'] ?? '').split('/').pop());
    articleIds.push(id);

    const list = await built.app.inject({
      method: 'GET',
      url: '/admin/articles',
      headers: { cookie },
    });
    expect(list.body).toContain(title);
    expect(list.body).toContain('/media/' + mediaId);

    const form = await built.app.inject({
      method: 'GET',
      url: '/admin/articles/' + id,
      headers: { cookie },
    });
    expect(form.body).toContain('src="/media/' + mediaId + '"');
    expect(form.body).toContain('手写摘要');
  });

  it('保存时净化正文脚本，未填摘要时自动截取正文', async () => {
    if (!ready || !built) return;
    const payload = new URLSearchParams();
    payload.set('_csrf', csrf);
    payload.set('title', '带脚本的内容 ' + Date.now());
    payload.set('content', '<p>正文第一段</p><script>alert(1)</script><p>正文第二段</p>');
    payload.set('categoryId', '');

    const res = await built.app.inject({
      method: 'POST',
      url: '/admin/articles',
      headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
      payload: payload.toString(),
    });
    expect(res.statusCode).toBe(302);
    const id = Number(String(res.headers['location'] ?? '').split('/').pop());
    expect(id).toBeGreaterThan(0);
    articleIds.push(id);

    const detail = await built.app.inject({
      method: 'GET',
      url: '/admin/articles/' + id,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    // 页面本身带 editor.js 的 script 标签，这里只校验用户提交的内容已被净化
    expect(detail.body).not.toContain('alert(1)');
    expect(detail.body).not.toContain('&lt;script&gt;alert');

    const api = await built.app.inject({
      method: 'GET',
      url: '/api/v1/admin/articles/' + id,
      headers: { cookie },
    });
    const data = api.json().data as { content: string; digest: string | null };
    expect(data.content).toContain('正文第一段');
    expect(data.content).not.toContain('script');
    expect(data.digest).toContain('正文第一段');
  });
});
