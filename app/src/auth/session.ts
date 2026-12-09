import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config';
import { ensureRedis } from '../redis';

const SESSION_PREFIX = 'sx:sess:';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 天
export const SESSION_COOKIE = 'sx_sid';

export interface SessionUser {
  id: number;
  username: string;
  nickname: string | null;
  status: string;
  roles: string[];
  permissions: string[];
}

export interface SessionData {
  user: SessionUser;
  /** CSRF 令牌：随会话下发，状态变更请求必须回传 */
  csrf: string;
  createdAt: number;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function newSessionId(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function newCsrfToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

/** 写入会话到 Redis，TTL 7 天 */
export async function createSession(user: SessionUser): Promise<{ sid: string; data: SessionData }> {
  const redis = await ensureRedis();
  const sid = newSessionId();
  const data: SessionData = { user, csrf: newCsrfToken(), createdAt: Date.now() };
  await redis.set(SESSION_PREFIX + sid, JSON.stringify(data), 'EX', SESSION_TTL_SECONDS);
  return { sid, data };
}

export async function readSession(sid: string | undefined): Promise<SessionData | null> {
  if (!sid) return null;
  try {
    const redis = await ensureRedis();
    const raw = await redis.get(SESSION_PREFIX + sid);
    if (!raw) return null;
    return JSON.parse(raw) as SessionData;
  } catch {
    return null;
  }
}

export async function destroySession(sid: string | undefined): Promise<void> {
  if (!sid) return;
  try {
    const redis = await ensureRedis();
    await redis.del(SESSION_PREFIX + sid);
  } catch {
    /* Redis 不可用时静默失败：会话自然过期即可 */
  }
}

/** 会话内角色或权限变化时刷新缓存内容 */
export async function updateSession(sid: string, data: SessionData): Promise<void> {
  try {
    const redis = await ensureRedis();
    await redis.set(SESSION_PREFIX + sid, JSON.stringify(data), 'EX', SESSION_TTL_SECONDS);
  } catch {
    /* 忽略：下次读取仍会拿到旧快照，影响有限 */
  }
}

export function sessionIdOf(request: FastifyRequest): string | undefined {
  const cookies = parseCookies(request.headers.cookie);
  return cookies[SESSION_COOKIE];
}

export function setSessionCookie(reply: FastifyReply, sid: string): void {
  // 自行拼 Set-Cookie，避免为了一行代码引入 @fastify/cookie（ADR-021：不引入额外依赖）
  const parts = [
    SESSION_COOKIE + '=' + encodeURIComponent(sid),
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=' + SESSION_TTL_SECONDS,
  ];
  if (config.NODE_ENV === 'production') parts.push('Secure');
  reply.header('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    'Set-Cookie',
    SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
  );
}

/** 从请求中读取当前会话（可能为 null） */
export async function currentSession(request: FastifyRequest): Promise<SessionData | null> {
  return readSession(sessionIdOf(request));
}
