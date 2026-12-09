import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config';
import { buildUrl, pageWindow, statusClass } from '../present';
import { getSiteInfo } from '../site';
import { renderView } from '../views';
import {
  getStandardDetail,
  searchStandards,
  type MetaInfo,
  type RecordType,
} from '../repositories/standards';
import { searchQuerySchema } from './api';

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

const HTML = 'text/html; charset=utf-8';

interface Common {
  title: string;
  description: string;
  site: MetaInfo | null;
  dataUpdatedAt: string;
  assetVersion: string;
  statusClass: typeof statusClass;
  buildUrl: typeof buildUrl;
}

function common(site: MetaInfo | null, title: string, description: string): Common {
  return {
    title,
    description,
    site,
    dataUpdatedAt: site?.lastImport?.finishedAt ?? '—',
    assetVersion: config.APP_VERSION,
    statusClass,
    buildUrl,
  };
}

/**
 * 输出 HTML 并设置缓存头。
 * 页面 HTML 交给 CDN 缓存（s-maxage），浏览器侧不长缓存（max-age=0），数据变更后靠 CDN 刷新生效。
 * 错误页一律 no-store。
 */
function sendHtml(reply: FastifyReply, html: string, status = 200, cacheSeconds = 0): unknown {
  reply.header(
    'Cache-Control',
    cacheSeconds > 0 ? `public, max-age=0, s-maxage=${cacheSeconds}` : 'no-store',
  );
  return reply.code(status).type(HTML).send(html);
}

async function renderError(
  reply: FastifyReply,
  status: number,
  title: string,
  message: string,
): Promise<unknown> {
  let site: MetaInfo | null = null;
  try {
    site = await getSiteInfo();
  } catch {
    site = null;
  }
  return sendHtml(
    reply,
    renderView('error', { ...common(site, `${title} —— StandardX`, message), heading: title, message }),
    status,
  );
}

async function renderList(
  request: FastifyRequest,
  reply: FastifyReply,
  recordType: RecordType,
  base: string,
): Promise<unknown> {
  const parsed = searchQuerySchema.safeParse(request.query);
  if (!parsed.success) {
    return renderError(reply, 400, '查询参数不合法', parsed.error.issues[0]?.message ?? '未知错误');
  }
  const q = parsed.data;

  const [result, site] = await Promise.all([
    searchStandards({
      q: q.q,
      status: q.status,
      domain: q.domain,
      category: q.category,
      bodyId: q.body,
      recordType,
      page: q.page,
      size: q.size,
    }),
    getSiteInfo(),
  ]);

  const totalPages = Math.max(1, Math.ceil(result.total / q.size));
  const params = { q: q.q, status: q.status, domain: q.domain, category: q.category, body: q.body };
  const isRegulation = recordType === 'regulation';

  return sendHtml(
    reply,
    renderView(isRegulation ? 'regulations' : 'search', {
      ...common(
        site,
        isRegulation ? '法规文件 —— StandardX' : '规范查询 —— StandardX',
        isRegulation
          ? '法律、行政法规、部门规章、规范性文件与公示公告检索'
          : '工程建设与电力行业规范标准检索：状态、实施日期与替代关系',
      ),
      result,
      query: q,
      params,
      base,
      totalPages,
      pages: pageWindow(q.page, totalPages),
    }),
    200,
    60,
  );
}

export async function registerPageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (_request, reply) => {
    const site = await getSiteInfo();
    return sendHtml(
      reply,
      renderView('index', {
        ...common(site, 'StandardX —— 规范标准查询平台', '工程建设与电力行业规范标准查询：是否现行、被谁替代、何时实施'),
      }),
      200,
      300,
    );
  });

  app.get('/search', async (request, reply) => renderList(request, reply, 'standard', '/search'));

  app.get('/regulations', async (request, reply) =>
    renderList(request, reply, 'regulation', '/regulations'),
  );

  app.get('/standards/:id', async (request, reply) => {
    const parsed = idParamSchema.safeParse(request.params);
    if (!parsed.success) {
      return renderError(reply, 400, '参数不合法', '规范编号必须是正整数');
    }
    const detail = await getStandardDetail(parsed.data.id);
    if (!detail) {
      return renderError(reply, 404, '未找到该规范', '这条记录不存在或已被重新导入覆盖，请返回重新检索。');
    }
    const site = await getSiteInfo();

    const replaces = detail.relations.filter((r) => r.type === 'replaces');
    const replacedBy = detail.relations.filter((r) => r.type === 'replaced_by');
    const distinctStatuses = [
      ...new Set(detail.sourceRows.map((r) => r.statusRaw).filter((s): s is string => Boolean(s))),
    ];

    return sendHtml(
      reply,
      renderView('detail', {
        ...common(
          site,
          `${detail.code || '（无标准号）'} ${detail.name} —— StandardX`,
          `${detail.name} 的状态、实施日期与替代关系`,
        ),
        detail,
        replaces,
        replacedBy,
        distinctStatuses,
      }),
      200,
      300,
    );
  });

  app.setNotFoundHandler(async (_request, reply) =>
    renderError(reply, 404, '页面不存在', '你访问的地址没有对应页面。'),
  );

  app.setErrorHandler(async (error, _request, reply) => {
    const err = error as { statusCode?: unknown; message?: unknown };
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
    const message =
      status >= 500 ? '服务内部错误，请稍后重试。' : String(err.message ?? '请求无法处理');
    return renderError(reply, status, status >= 500 ? '服务出错了' : '请求无法处理', message);
  });
}
