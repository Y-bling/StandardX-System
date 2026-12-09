import { pool } from "../db/pool";

export type ArticleStatus = 'draft' | 'pending' | 'published' | 'offline';

export interface ArticleSummary {
  id: number;
  title: string;
  slug: string;
  summary: string | null;
  status: ArticleStatus;
  categoryId: number | null;
  categoryName: string | null;
  authorName: string | null;
  publishedAt: string | null;
  updatedAt: string;
}

export interface ArticleDetail extends ArticleSummary {
  content: string;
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
    status: String(row.status) as ArticleStatus,
    categoryId: row.category_id === null || row.category_id === undefined ? null : Number(row.category_id),
    categoryName: (row.category_name as string | null) ?? null,
    authorName: (row.author_name as string | null) ?? null,
    publishedAt: fmtTime(row.published_at) || null,
    updatedAt: fmtTime(row.updated_at),
  };
}

const ARTICLE_SELECT = [
  'SELECT a.id, a.title, a.slug, a.summary, a.status, a.published_at, a.updated_at, a.category_id,',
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
    content: String(contentRows[0]?.content ?? ''),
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

export async function createArticle(input: {
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  categoryId: number | null;
  authorId: number;
}): Promise<number> {
  const { rows } = await pool.query(
    "INSERT INTO articles (title, slug, summary, content, category_id, author_id, status)" +
      " VALUES ($1, $2, $3, $4, $5, $6, 'draft') RETURNING id",
    [input.title, input.slug, input.summary, input.content, input.categoryId, input.authorId],
  );
  return Number(rows[0].id);
}

export async function updateArticle(input: {
  id: number;
  title: string;
  summary: string | null;
  content: string;
  categoryId: number | null;
}): Promise<void> {
  await pool.query(
    "UPDATE articles SET title = $2, summary = $3, content = $4, category_id = $5, updated_at = now()" +
      " WHERE id = $1",
    [input.id, input.title, input.summary, input.content, input.categoryId],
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
