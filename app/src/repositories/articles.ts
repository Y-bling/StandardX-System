import { pool } from "../db/pool";
import { excerptOf, sanitizeHtml } from "../util/sanitize";

export type ArticleStatus = 'draft' | 'pending' | 'published' | 'offline';

export interface ArticleSummary {
  id: number;
  title: string;
  slug: string;
  summary: string | null;
  /** 公众号式摘要，独立于正文首段，列表页与分享卡片用 */
  digest: string | null;
  status: ArticleStatus;
  categoryId: number | null;
  categoryName: string | null;
  authorName: string | null;
  publishedAt: string | null;
  updatedAt: string;
  /** 封面图 id，编辑页要回填 */
  coverMediaId: number | null;
  /** 封面图地址（/media/:id），无封面为 null */
  coverUrl: string | null;
  viewCount: number;
}

export interface ArticleDetail extends ArticleSummary {
  /** 已净化的富文本 HTML */
  content: string;
  contentFormat: string;
  relatedStandards: { id: number; code: string; name: string; status: string }[];
}

/** 允许的状态流转：draft -> pending -> published / offline */
export const ALLOWED_TRANSITIONS: Record<ArticleStatus, ArticleStatus[]> = {
  draft: ['pending', 'offline'],
  pending: ['published', 'draft'],
  published: ['offline'],
  offline: ['draft'],
};

export function canTransition(from: ArticleStatus, to: ArticleStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

/** 时间统一格式化为 YYYY-MM-DD HH:mm，避免页面上出现 JS Date 的原始字符串 */
function fmtTime(value: unknown): string {
  if (value === null || value === undefined) return '';
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() +
    '-' +
    pad(d.getUTCMonth() + 1) +
    '-' +
    pad(d.getUTCDate()) +
    ' ' +
    pad(d.getUTCHours()) +
    ':' +
    pad(d.getUTCMinutes())
  );
}

function toSummary(row: Record<string, unknown>): ArticleSummary {
  return {
    id: Number(row.id),
    title: String(row.title),
    slug: String(row.slug),
    summary: (row.summary as string | null) ?? null,
    digest: (row.digest as string | null) ?? null,
    status: String(row.status) as ArticleStatus,
    categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
    categoryName: (row.category_name as string | null) ?? null,
    authorName: (row.author_name as string | null) ?? null,
    publishedAt: fmtTime(row.published_at) || null,
    updatedAt: fmtTime(row.updated_at),
    coverMediaId:
      row.cover_media_id === null || row.cover_media_id === undefined
        ? null
        : Number(row.cover_media_id),
    coverUrl: row.cover_media_id ? '/media/' + Number(row.cover_media_id) : null,
    viewCount: Number(row.view_count ?? 0),
  };
}

const ARTICLE_SELECT = [
  'SELECT a.id, a.title, a.slug, a.summary, a.digest, a.status, a.published_at, a.updated_at, a.category_id,',
  '         a.cover_media_id, a.view_count, a.content_format,',
  '         c.name AS category_name, u.nickname AS author_name',
  '    FROM articles a',
  '    LEFT JOIN categories c ON c.id = a.category_id',
  '    LEFT JOIN users u ON u.id = a.author_id',
].join('\n');

export interface ListArticlesInput {
  status?: ArticleStatus;
  categoryId?: number;
  page?: number;
  size?: number;
}

export async function listArticles(
  input: ListArticlesInput,
): Promise<{ items: ArticleSummary[]; total: number }> {
  const page = input.page ?? 1;
  const size = input.size ?? 20;
  const clauses: string[] = [];
  const values: unknown[] = [];
  if (input.status) {
    values.push(input.status);
    clauses.push("a.status = $" + values.length);
  }
  if (input.categoryId) {
    values.push(input.categoryId);
    clauses.push("a.category_id = $" + values.length);
  }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const { rows: countRows } = await pool.query(
    "SELECT count(*)::int AS n FROM articles a" + where,
    values,
  );
  values.push(size, (page - 1) * size);
  const { rows } = await pool.query(
    ARTICLE_SELECT +
      where +
      ' ORDER BY a.published_at DESC NULLS LAST, a.id DESC LIMIT $' +
      (values.length - 1) +
      ' OFFSET $' +
      values.length,
    values,
  );
  return {
    items: rows.map((r) => toSummary(r as Record<string, unknown>)),
    total: Number(countRows[0].n),
  };
}

export async function getArticleById(id: number): Promise<ArticleDetail | null> {
  const { rows } = await pool.query(ARTICLE_SELECT + " WHERE a.id = $1", [id]);
  if (rows.length === 0) return null;
  const base = rows[0] as Record<string, unknown>;
  const { rows: contentRows } = await pool.query(
    'SELECT content FROM articles WHERE id = $1',
    [id],
  );
  const { rows: links } = await pool.query(
    'SELECT s.id, s.code, s.name, s.status' +
      '  FROM article_standard_links l' +
      '  JOIN standards s ON s.id = l.standard_id' +
      ' WHERE l.article_id = $1 ORDER BY s.code',
    [id],
  );
  return {
    ...toSummary(base),
    content: sanitizeHtml(String(contentRows[0]?.content ?? '')),
    contentFormat: String(base.content_format ?? 'html'),
    relatedStandards: links.map((l) => ({
      id: Number(l.id),
      code: String(l.code),
      name: String(l.name),
      status: String(l.status),
    })),
  };
}

export async function getArticleBySlug(slug: string): Promise<ArticleDetail | null> {
  const { rows } = await pool.query(ARTICLE_SELECT + " WHERE a.slug = $1", [slug]);
  if (rows.length === 0) return null;
  return getArticleById(Number(rows[0].id));
}

/** 文章写入的统一入参：后台表单与 JSON API 共用 */
export interface ArticleWriteInput {
  title: string;
  slug?: string;
  /** 旧字段，保留兼容；为空时用 digest 填充 */
  summary?: string | null;
  /** 公众号式摘要：列表页与分享卡片用 */
  digest?: string | null;
  content: string;
  contentFormat?: 'html' | 'plain';
  categoryId: number | null;
  /** 封面图 id（media_files.id） */
  coverMediaId?: number | null;
}

/**
 * 正文规范化：写入前一律净化 HTML。
 * plain 格式按空行分段转成 <p>，与 html 格式共用同一套白名单。
 */
function normalizeContent(content: string, format: 'html' | 'plain'): string {
  const raw = content ?? '';
  if (format === 'plain') {
    return raw
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter((p) => p !== '')
      .map((p) => '<p>' + sanitizeHtml(p).replace(/\n/g, '<br>') + '</p>')
      .join('');
  }
  return sanitizeHtml(raw);
}

/** 摘要缺省时从正文自动截取，公众号式发布里摘要通常也是自动生成的 */
function resolveDigest(digest: string | null | undefined, cleanContent: string): string | null {
  const manual = (digest ?? '').trim();
  if (manual !== '') return manual.slice(0, 300);
  const auto = excerptOf(cleanContent, 120);
  return auto === '' ? null : auto;
}

export async function createArticle(
  input: ArticleWriteInput & { slug: string; authorId: number },
): Promise<number> {
  const format = input.contentFormat ?? 'html';
  const content = normalizeContent(input.content, format);
  const digest = resolveDigest(input.digest, content);
  const summary = (input.summary ?? '').trim() || digest || null;
  const { rows } = await pool.query(
    "INSERT INTO articles" +
      " (title, slug, summary, digest, content, content_format, category_id, cover_media_id, author_id, status)" +
      " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'draft') RETURNING id",
    [
      input.title,
      input.slug,
      summary,
      digest,
      content,
      format,
      input.categoryId,
      input.coverMediaId ?? null,
      input.authorId,
    ],
  );
  return Number(rows[0].id);
}

export async function updateArticle(input: {
  id: number;
  title: string;
  summary?: string | null;
  digest?: string | null;
  content: string;
  contentFormat?: 'html' | 'plain';
  categoryId: number | null;
  coverMediaId?: number | null;
}): Promise<void> {
  const format = input.contentFormat ?? 'html';
  const content = normalizeContent(input.content, format);
  const digest = resolveDigest(input.digest, content);
  const summary = (input.summary ?? '').trim() || digest || null;
  await pool.query(
    "UPDATE articles SET title = $2, summary = $3, digest = $4, content = $5, content_format = $6," +
      " category_id = $7, cover_media_id = $8, updated_at = now()" +
      " WHERE id = $1",
    [
      input.id,
      input.title,
      summary,
      digest,
      content,
      format,
      input.categoryId,
      input.coverMediaId ?? null,
    ],
  );
}

/** 状态流转，同时写审核日志 */
export async function transitionArticle(input: {
  articleId: number;
  to: ArticleStatus;
  reviewerId: number | null;
  comment: string | null;
}): Promise<{ ok: boolean; message?: string }> {
  const { rows } = await pool.query('SELECT status FROM articles WHERE id = $1', [input.articleId]);
  if (rows.length === 0) return { ok: false, message: "文章不存在" };
  const from = String(rows[0].status) as ArticleStatus;
  if (!canTransition(from, input.to)) {
    return { ok: false, message: "不允许从「" + from + "」流转到「" + input.to + "」" };
  }
  let action = "reopen";
  if (input.to === 'pending') action = 'submit';
  else if (input.to === 'published') action = 'approve';
  else if (input.to === 'offline') action = 'offline';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "UPDATE articles SET status = $2, updated_at = now()," +
        " published_at = CASE WHEN $2 = 'published' THEN now() ELSE published_at END" +
        " WHERE id = $1",
      [input.articleId, input.to],
    );
    await client.query(
      "INSERT INTO review_logs (target_type, target_id, action, reviewer_id, comment, before_snapshot, after_snapshot)" +
        " VALUES ('article', $1, $2, $3, $4, $5, $6)",
      [input.articleId, action, input.reviewerId, input.comment, { status: from }, { status: input.to }],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return { ok: true };
}

export async function listCategories(): Promise<{ id: number; name: string; slug: string }[]> {
  const { rows } = await pool.query(
    'SELECT id, name, slug FROM categories ORDER BY sort_order, id',
  );
  return rows.map((r) => ({ id: Number(r.id), name: String(r.name), slug: String(r.slug) }));
}

export async function listReviewLogs(articleId: number): Promise<{
  action: string;
  comment: string | null;
  reviewerName: string | null;
  createdAt: string;
}[]> {
  const { rows } = await pool.query(
    'SELECT l.action, l.comment, u.nickname AS reviewer_name, l.created_at' +
      '  FROM review_logs l' +
      '  LEFT JOIN users u ON u.id = l.reviewer_id' +
      " WHERE l.target_type = 'article' AND l.target_id = $1" +
      ' ORDER BY l.created_at DESC',
    [articleId],
  );
  return rows.map((r) => ({
    action: String(r.action),
    comment: (r.comment as string | null) ?? null,
    reviewerName: (r.reviewer_name as string | null) ?? null,
    createdAt: fmtTime(r.created_at),
  }));
}
