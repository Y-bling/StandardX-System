/**
 * 规范化与解析规则（纯函数，无 IO）。
 *
 * 口径来源：scripts/dedup_standards.py（已验证），
 * 关键决策见 README/decisions.md ADR-013（不剥离版本后缀）、ADR-014（状态归一化）。
 */

/** 状态归一化映射（ADR-014） */
export const STATUS_MAP: Record<string, string> = {
  现行: '现行',
  现行有效: '现行',
  已废止: '已废止',
  废止: '已废止',
  作废: '已废止',
  即将实施: '即将实施',
  已修订: '已修订',
  仅公示: '仅公示',
  未知: '未知',
};

/** 状态真冲突时使用（ADR-010） */
export const PENDING_STATUS = '待确认';

/** 非技术标准类目，独立为「法规文件」板块（ADR-007） */
export const REGULATION_DOMAINS = new Set([
  '法律',
  '行政法规',
  '部门规章',
  '规范性文件',
  '公示公告',
  '其他文件',
  '行业/企业文件',
]);

/** 替代关系列的合法取值；其余值视为被污染的标准号 */
export const RELATION_KEYWORDS = new Set([
  '全部代替',
  '代替',
  '疑似替代（名称高度相近）',
  '部分代替（分部分标准）',
]);

/**
 * 规范化标准号：全角转半角、去空格、统一大写、2 位年份转 4 位。
 * 刻意不剥离括号内版本后缀（如「（2020年局部修订）」），避免误合并不同版本。
 */
export function normCode(raw: string): string {
  let c = (raw ?? '').trim();
  c = c.replace(/／/g, '/').replace(/—/g, '-').replace(/－/g, '-');
  c = c.replace(/（/g, '(').replace(/）/g, ')');
  c = c.replace(/\s+/g, '').toUpperCase();
  const m = c.match(/-(\d{2,4})$/);
  if (m && m.index !== undefined && m[1].length === 2) {
    const n = parseInt(m[1], 10);
    const full = n > 50 ? String(1900 + n) : String(2000 + n);
    c = c.slice(0, m.index + 1) + full;
  }
  return c;
}

/** 规范化标准名称：全角括号冒号转半角、乘号统一、去空格 */
export function normName(raw: string): string {
  let n = (raw ?? '').trim();
  n = n
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/×/g, 'x')
    .replace(/\u3000/g, '');
  return n.replace(/\s+/g, '');
}

/**
 * 取标准号中的发布年份（末尾的 -YYYY），无年份返回 null。
 * 用于判定替代关系方向：标准不可能替代比自己更新的标准。
 */
export function yearOfCode(codeNorm: string): number | null {
  const m = (codeNorm ?? '').match(/-(\d{4})$/);
  return m ? Number(m[1]) : null;
}

export function normStatus(raw: string): string {
  const s = (raw ?? '').trim();
  return STATUS_MAP[s] ?? s;
}

/** 解析日期：占位符「—」与非法值返回 null */
export function parseDate(raw: string): string | null {
  const s = (raw ?? '').trim();
  if (!s || s === '—' || s === '-' || s === '－') return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return s;
}

export function isRegulation(domain: string): boolean {
  return REGULATION_DOMAINS.has((domain ?? '').trim());
}

/**
 * 标准号识别：前缀（可含多段斜杠，各段允许带数字）+ 编号（可含小数点）+ 可选年份。
 * 例：DL/T 799.1-2010、GB50487-2008、NB/SH/T 0652-2010、DLGJ 26-82、DB11/T159.1-2023
 *
 * 前缀各段必须允许数字，否则地方标准号 DB11/T1004-2023 会被截断成 DB11 与 T1004-2023。
 * 拼接 prefix + num + year 后结果与分段方式无关，因此各段的贪婪匹配不会影响输出。
 */
const CODE_PATTERN =
  '([A-Z]{1,6}\\d{0,4}(?:\\/[A-Z]{1,4}\\d{0,4})*)\\s*(\\d[\\d.]*)\\s*(?:-\\s*(\\d{2,4}))?';

export function extractCodes(text: string): string[] {
  const out: string[] = [];
  if (!text) return out;
  const re = new RegExp(CODE_PATTERN, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const prefix = m[1];
    const num = m[2];
    const year = m[3];
    out.push(year ? `${prefix}${num}-${year}` : `${prefix}${num}`);
  }
  return out;
}

/**
 * 生成中文检索用的二元组（bigram）。
 * 中文连续片段按相邻两字切分；非中文片段保留整词（转小写）。
 * 例：「直流架空输电线路设计规范」→ 直流, 流架, 架空, 空输, 输电, 电线, 线路, 路设, 设计, 计规, 规范
 * 用途：子串检索零结果时用二元组近似匹配补召回（见 ADR-026）。
 */
export function bigramsOf(text: string): string[] {
  const out: string[] = [];
  const s = (text ?? '').trim();
  if (!s) return out;
  const segments = s.match(/[\u4e00-\u9fff]+|[^\u4e00-\u9fff]+/g) ?? [];
  for (const seg of segments) {
    if (/^[\u4e00-\u9fff]+$/.test(seg)) {
      if (seg.length === 1) {
        out.push(seg);
        continue;
      }
      for (let i = 0; i + 1 < seg.length; i += 1) out.push(seg.slice(i, i + 2));
    } else {
      for (const w of seg.split(/[\s._/\\-]+/)) {
        if (w) out.push(w.toLowerCase());
      }
    }
  }
  return [...new Set(out)];
}

export type RelationType = 'replaces' | 'replaced_by';

export interface ParsedRelation {
  targetCodeNorm: string;
  type: RelationType;
}

/**
 * 解析替代关系。
 * - 「替代标准」列主要记录本标准替代的旧标准（replaces）
 * - 少数行混入反向信息（被 … 代替 / 后被 … 替代），识别为 replaced_by
 * - 「替代关系」列被污染（值本身是标准号）时，把标准号并入 replaces
 */
export function parseRelations(replacedRaw: string, relationRaw: string): ParsedRelation[] {
  const out: ParsedRelation[] = [];
  const push = (code: string, type: RelationType): void => {
    const c = normCode(code);
    if (c) out.push({ targetCodeNorm: c, type });
  };

  for (const seg of (replacedRaw ?? '').split(/[;；、,，]/)) {
    const s = seg.trim();
    if (!s) continue;
    const codes = extractCodes(s);
    if (codes.length === 0) continue;
    const isReverse = /(被|后被)[^。；;]{0,40}(代替|替代)/.test(s);
    for (const c of codes) push(c, isReverse ? 'replaced_by' : 'replaces');
  }

  const rel = (relationRaw ?? '').trim();
  if (rel && !RELATION_KEYWORDS.has(rel)) {
    for (const c of extractCodes(rel)) push(c, 'replaces');
  }

  return out;
}

/** 发布机构拆分与归一（ADR-015） */
export interface IssuingBodyRef {
  name: string;
  province: string | null;
}

export function parseIssuingBodies(raw: string): IssuingBodyRef[] {
  let s = (raw ?? '').trim();
  if (!s) return [];

  const extra: string[] = [];
  s = s.replace(/[（(]联合([^）)]*)[）)]/g, (_m: string, inner: string) => {
    extra.push(inner);
    return '';
  });
  s = s.replace(/[／/]/g, '、');

  const parts = s
    .split('、')
    .map((p) => p.trim())
    .filter(Boolean)
    .concat(extra.map((e) => e.trim()).filter(Boolean));

  const seen = new Set<string>();
  const out: IssuingBodyRef[] = [];
  for (const part of parts) {
    const ref = toCanonicalBody(part);
    if (!ref.name || seen.has(ref.name)) continue;
    seen.add(ref.name);
    out.push(ref);
  }
  return out;
}

function toCanonicalBody(part: string): IssuingBodyRef {
  const p = part.trim();
  const local = p.match(/^(.+?)(住房和城乡建设主管部门)[（(]地方标准[）)]$/);
  if (local) {
    return { name: local[2], province: local[1] };
  }
  const tagged = p.match(/^(.+?)[（(]地方标准[）)]$/);
  if (tagged) {
    return { name: tagged[1], province: null };
  }
  return { name: p, province: null };
}
