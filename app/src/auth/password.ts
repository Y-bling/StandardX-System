import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

/** scrypt 参数：N=16384 在 2C4G 机器上单次约 60–100ms，足够抗暴力破解又不至于拖垮登录 */
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const SALT_LEN = 16;

/**
 * 生成密码哈希，格式：scrypt$N$R$P$salt(base64)$hash(base64)
 * 用 Node 内置 crypto，不引入 bcrypt / argon2 原生依赖（ADR-021：不引入重型依赖）。
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LEN);
  const dk = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), dk.toString('base64')].join('$');
}

/** 校验密码；格式非法或长度不符一律判失败，不抛错 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallel = Number(parts[3]);
  if (!Number.isFinite(cost) || !Number.isFinite(blockSize) || !Number.isFinite(parallel)) {
    return false;
  }
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], 'base64');
    expected = Buffer.from(parts[5], 'base64');
  } catch {
    return false;
  }
  if (expected.length === 0) return false;
  try {
    const actual = await scrypt(password.normalize('NFKC'), salt, expected.length, {
      N: cost,
      r: blockSize,
      p: parallel,
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** 密码强度：至少 8 位，且同时含字母与数字 */
export function checkPasswordStrength(password: string): { ok: boolean; message?: string } {
  if (password.length < 8) return { ok: false, message: '密码至少 8 位' };
  if (password.length > 128) return { ok: false, message: '密码不能超过 128 位' };
  if (!/[A-Za-z]/.test(password)) return { ok: false, message: '密码需包含字母' };
  if (!/[0-9]/.test(password)) return { ok: false, message: '密码需包含数字' };
  return { ok: true };
}
