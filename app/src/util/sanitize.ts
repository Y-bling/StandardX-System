/**
 * 富文本 HTML 白名单净化器。
 *
 * 后台编辑器（公众号式）产出的是 HTML，必须在入库前净化：
 * 只保留允许的标签与属性，剥掉脚本、事件处理器与危险 URL。
 * 纯手写实现，不引入第三方净化库（ADR-021：不引入重型依赖）。
 *
 * 净化在两处执行：写入前（保证库里干净）与读取渲染前（兜底）。
 */

/** 允许的标签 */
const ALLOWED_TAGS = new Set([
  "p", "br", "span", "div",
  "h1", "h2", "h3", "h4",
  "strong", "b", "em", "i", "u", "s", "del", "strike",
  "blockquote", "pre", "code",
  "ul", "ol", "li",
  "a", "img", "hr", "figcaption", "figure",
]);

/** 自闭合标签（没有结束标签） */
const VOID_TAGS = new Set(["br", "img", "hr"]);

/** 这些标签连同内容一起丢弃 */
const DROP_WITH_CONTENT = new Set([
  "script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math",
]);

/** 各标签允许的属性 */
const ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(["href", "title", "target", "rel"]),
  img: new Set(["src", "alt", "title", "width", "height"]),
  span: new Set(["style"]),
  div: new Set(["style"]),
  p: new Set(["style"]),
  h1: new Set(["style"]),
  h2: new Set(["style"]),
  h3: new Set(["style"]),
  h4: new Set(["style"]),
  li: new Set(["style"]),
  blockquote: new Set(["style"]),
  pre: new Set(["style"]),
};

/** style 属性里允许的声明 */
const ALLOWED_STYLE_PROPS = new Set([
  "color", "background-color", "font-weight", "font-style", "font-size",
  "text-decoration", "text-align", "line-height",
]);

const SAFE_URL = /^(https?:\/\/|mailto:|\/|#)/i;

function escapeText(text: string): string {
  return text
    .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return value
    .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** URL 安全检查：只放行 http/https/mailto/站内相对路径 */
export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === "") return false;
  // 去掉控制字符与空白，防止 javascript: 这类绕过
  const cleaned = trimmed.replace(/[\u0000-\u0020]+/g, "");
  if (cleaned === "") return false;
  if (cleaned.startsWith("#") || cleaned.startsWith("/")) return !cleaned.startsWith("//");
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) return true; // 无协议的相对地址
  return SAFE_URL.test(cleaned);
}

/** 净化 style 声明：只保留白名单属性，值里不得出现 url()/expression/javascript */
export function sanitizeStyle(style: string): string {
  const kept: string[] = [];
  for (const decl of style.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (value === "") continue;
    const lower = value.toLowerCase();
    if (lower.includes("url(") || lower.includes("expression") || lower.includes("javascript")) {
      continue;
    }
    if (lower.includes("/*") || lower.includes("*/") || lower.includes("<")) continue;
    kept.push(prop + ": " + value.replace(/["\x27]/g, ""));
  }
  return kept.join("; ");
}

interface ParsedAttr {
  name: string;
  value: string;
}

/** 解析标签属性 */
function parseAttrs(raw: string): ParsedAttr[] {
  const attrs: ParsedAttr[] = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|\x27([^\x27]*)\x27|([^\s"\x27>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const name = match[1].toLowerCase();
    const value = match[3] ?? match[4] ?? match[5] ?? "";
    attrs.push({ name, value });
  }
  return attrs;
}

function sanitizeAttrs(tag: string, attrs: ParsedAttr[]): string {
  const allowed = ALLOWED_ATTRS[tag];
  if (!allowed) return "";
  const out: string[] = [];
  for (const attr of attrs) {
    // 事件处理器一律丢弃
    if (attr.name.startsWith("on")) continue;
    if (!allowed.has(attr.name)) continue;
    if (attr.name === "href" || attr.name === "src") {
      if (!isSafeUrl(attr.value)) continue;
    }
    if (attr.name === "style") {
      const style = sanitizeStyle(attr.value);
      if (style === "") continue;
      out.push(attr.name + "=\"" + escapeAttr(style) + "\"");
      continue;
    }
    if (attr.name === "target") {
      out.push("target=\"_blank\"");
      continue;
    }
    if (attr.name === "rel") continue;
    out.push(attr.name + "=\"" + escapeAttr(attr.value) + "\"");
  }
  // 外链强制 rel，避免 target=_blank 泄漏 window.opener
  if (tag === "a" && out.some((a) => a.startsWith("target="))) {
    out.push("rel=\"noopener noreferrer nofollow\"");
  }
  return out.length ? " " + out.join(" ") : "";
}
export function sanitizeHtml(input: string): string {
  if (!input) return "";
  let out = "";
  let i = 0;
  const len = input.length;

  while (i < len) {
    const lt = input.indexOf("<", i);
    if (lt === -1) {
      out += escapeText(input.slice(i));
      break;
    }
    out += escapeText(input.slice(i, lt));

    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (input.startsWith("<!", lt) || input.startsWith("<?", lt)) {
      const end = input.indexOf(">", lt);
      i = end === -1 ? len : end + 1;
      continue;
    }

    const closing = input[lt + 1] === "/";
    const nameStart = lt + (closing ? 2 : 1);
    const nameMatch = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(input.slice(nameStart));
    if (!nameMatch) {
      out += "&lt;";
      i = lt + 1;
      continue;
    }
    const tag = nameMatch[0].toLowerCase();
    const tagEnd = nameStart + nameMatch[0].length;
    const gt = input.indexOf(">", tagEnd);
    if (gt === -1) {
      out += escapeText(input.slice(lt));
      break;
    }
    const rawAttrs = input.slice(tagEnd, gt);

    if (DROP_WITH_CONTENT.has(tag)) {
      if (!closing) {
        const closeIdx = input.toLowerCase().indexOf("</" + tag, gt);
        if (closeIdx === -1) {
          i = len;
        } else {
          const closeEnd = input.indexOf(">", closeIdx);
          i = closeEnd === -1 ? len : closeEnd + 1;
        }
      } else {
        i = gt + 1;
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      i = gt + 1;
      continue;
    }

    if (closing) {
      out += "</" + tag + ">";
      i = gt + 1;
      continue;
    }

    const attrs = parseAttrs(rawAttrs);
    const attrStr = sanitizeAttrs(tag, attrs);
    out += "<" + tag + attrStr + ">";
    i = gt + 1;
  }

  return out;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function excerptOf(html: string, max = 120): string {
  const text = htmlToText(html).replace(/\s+/g, " ");
  return text.length <= max ? text : text.slice(0, max) + "…";
}
