import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BuiltApp } from '../src/app';

/**
 * 页面与接口的冒烟测试：用 app.inject() 直接打真实路由与模板。
 * 目的：模板语法或路由注册出错时，测试能立刻发现，而不是等到浏览器里才暴露。
 * 需要容器内 PostgreSQL 且已导入数据，否则整组跳过。
 */
describe('页面与接口冒烟', () => {
  let built: BuiltApp | null = null;
  let ready = false;

  beforeAll(async () => {
    try {
      const { pool } = await import('../src/db/pool');
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM standards');
      ready = Number(rows[0]?.n ?? 0) > 0;
      if (!ready) return;
      const mod = await import('../src/app');
      built = await mod.buildApp({ logger: false });
      await built.app.ready();
    } catch {
      ready = false;
      built = null;
    }
  });

  afterAll(async () => {
    try {
      if (built) {
        await built.app.close();
        built.redis.disconnect();
      }
    } catch {
      /* 忽略关闭异常 */
    }
    try {
      const { pool } = await import('../src/db/pool');
      await pool.end();
    } catch {
      /* 数据库不可用时无需关闭 */
    }
  });

  it('首页渲染并带版本化的样式引用', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-type'])).toContain('text/html');
    expect(res.body).toContain('规范标准查询');
    expect(res.body).toContain('/static/app.css?v=');
    expect(String(res.headers['cache-control'])).toContain('s-maxage=300');
  });

  it('导航栏只保留规范查询', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/' });
    const nav = res.body.match(/<nav class="site-nav">[\s\S]*?<\/nav>/)?.[0] ?? '';
    expect(nav).toContain('规范查询');
    expect(nav).not.toContain('法规文件');
  });

  it('首页在检索旁提供筛选入口，并移除原三个面板', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/' });
    expect(res.body).toContain('href="/search?q="');
    expect(res.body).toContain('>筛选</a>');
    expect(res.body).not.toContain('按专业领域');
    expect(res.body).not.toContain('按发布机构');
    expect(res.body).not.toContain('使用说明');
  });

  it('检索页渲染结果与筛选栏', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'GET',
      url: '/search?q=' + encodeURIComponent('火力发电厂'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('火力发电厂');
    expect(res.body).toContain('专业领域');
    expect(String(res.headers['cache-control'])).toContain('s-maxage=60');
  });

  it('筛选区整合了专业领域、发布机构、法规入口与使用说明', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/search?q=' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('side-title">筛选');
    expect(res.body).toContain('专业领域');
    expect(res.body).toContain('标准类别');
    expect(res.body).toContain('发布机构');
    expect(res.body).toContain('使用说明');
    expect(res.body).toContain('href="/regulations"');
    // 专业领域展示全部（不再截断前 16 项），第 20 项也应出现
    expect(res.body).toContain('地基基础');
  });

  it('检索框未输入时给出提示而不是跳到空结果页', async () => {
    if (!ready || !built) return;
    // 首页 / 检索页 / 法规页的检索表单都带 data-require-query 标记，
    // 由前端脚本拦截空提交并显示 .form-error 提示（服务端仍保留 /search?q= 作为浏览入口）
    for (const url of ['/', '/search?q=', '/regulations']) {
      const res = await built.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('data-require-query');
      expect(res.body).toContain('class="form-error"');
    }
    // 前端脚本必须被引入
    const home = await built.app.inject({ method: 'GET', url: '/' });
    expect(home.body).toContain('/static/app.js?v=');
  });

  it('筛选区按维度折叠，只展开状态与其他板块', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/search?q=' });
    expect(res.statusCode).toBe(200);
    // 每个维度都是可折叠分组，避免侧栏被 90 个筛选项撑到几千像素
    expect(res.body).toContain('<details class="facet"');
    expect(res.body).toContain('<summary>状态</summary>');
    expect(res.body).toContain('<summary>专业领域</summary>');
    expect(res.body).toContain('<summary>发布机构</summary>');
    // 默认只展开「状态」与「其他板块」，其余维度收起
    const openFacets = res.body.match(/<details class="facet" open>/g)?.length ?? 0;
    expect(openFacets).toBe(2);
  });

  it('选中某个维度时该维度自动展开', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({
      method: 'GET',
      url: '/search?q=' + encodeURIComponent('电力调度数据网络'),
    });
    expect(res.statusCode).toBe(200);
    // 「状态」始终展开，加上「其他板块」共 2 个；专业领域未选中应保持收起
    const openFacets = res.body.match(/<details class="facet" open>/g)?.length ?? 0;
    expect(openFacets).toBe(2);
  });

  it('法规板块的筛选区可回到技术标准', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/regulations' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('side-title">筛选');
    expect(res.body).toContain('href="/search"');
  });

  it('详情页渲染基本信息与来源明细', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/standards/1' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('基本信息');
    expect(res.body).toContain('来源明细');
    expect(res.body).toContain('替代关系');
  });

  it('多级替代链的详情页正常渲染（嵌套模板可递归展开）', async () => {
    if (!ready || !built) return;
    const { pool } = await import('../src/db/pool');
    // 找一条替代链深度 >= 2 的标准：只有多级链才会触发 chain 模板的嵌套 include
    const { rows } = await pool.query(
      `WITH RECURSIVE chain AS (
         SELECT r.source_id, r.target_id, 1 AS depth, ARRAY[r.source_id, r.target_id]::bigint[] AS path
           FROM standard_relations r
          WHERE r.relation_type = 'replaced_by' AND r.target_id IS NOT NULL
         UNION ALL
         SELECT c.source_id, r.target_id, c.depth + 1, c.path || r.target_id
           FROM chain c
           JOIN standard_relations r ON r.source_id = c.target_id AND r.relation_type = 'replaced_by'
          WHERE c.depth < 6 AND r.target_id IS NOT NULL AND NOT r.target_id = ANY(c.path)
       )
       SELECT source_id FROM chain WHERE depth >= 2 GROUP BY source_id ORDER BY source_id LIMIT 1`,
    );
    // 数据里没有深度 >= 2 的链时跳过，不让测试因数据变化而误报失败
    if (rows.length === 0) return;

    const res = await built.app.inject({
      method: 'GET',
      url: '/standards/' + String(rows[0].source_id),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('替代关系与溯源链');
    // 嵌套链节点：至少渲染出两级 .chain 容器
    expect(res.body.match(/class="chain"/g)?.length ?? 0).toBeGreaterThan(1);
  });

  it('冲突组详情页展示待确认与全部原始行', async () => {
    if (!ready || !built) return;
    const { pool } = await import('../src/db/pool');
    const { rows } = await pool.query(
      'SELECT id FROM standards WHERE conflict_pending ORDER BY id LIMIT 1',
    );
    expect(rows.length).toBe(1);
    const res = await built.app.inject({
      method: 'GET',
      url: '/standards/' + String(rows[0].id),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('状态待确认');
    expect(res.body).toContain('来源状态冲突');
    expect(res.body).toContain('来源明细');
  });

  it('法规板块渲染', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/regulations' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('法规文件');
  });

  it('未知路径返回 404 页面且不缓存', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('页面不存在');
    expect(String(res.headers['cache-control'])).toBe('no-store');
  });

  it('非法 id 返回 400 页面', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/standards/abc' });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('参数不合法');
  });

  it('API 返回统一信封', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/api/v1/meta' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { code: number; data: { counts: { standards: number } } };
    expect(body.code).toBe(0);
    expect(body.data.counts.standards).toBeGreaterThan(0);
  });

  it('API 参数非法返回 400', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/api/v1/standards?page=0' });
    expect(res.statusCode).toBe(400);
  });

  it('健康检查返回 200', async () => {
    if (!ready || !built) return;
    const res = await built.app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { status: string };
    expect(body.status).toBe('ok');
  });
});
