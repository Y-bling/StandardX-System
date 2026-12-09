/**
 * 富文本净化器测试：重点是 XSS 防护，净化器一旦失效内容就能带进页面执行脚本。
 */
import { describe, expect, it } from "vitest";
import { excerptOf, htmlToText, isSafeUrl, sanitizeHtml, sanitizeStyle } from "../src/util/sanitize";

describe("富文本净化", () => {
  it("剥掉 script 标签及其内容", () => {
    const out = sanitizeHtml("<p>前</p><script>alert(1)</script><p>后</p>");
    expect(out).not.toContain("script");
    expect(out).not.toContain("alert");
    expect(out).toContain("<p>前</p>");
    expect(out).toContain("<p>后</p>");
  });

  it("剥掉 iframe、object、svg 等危险容器", () => {
    expect(sanitizeHtml("<iframe src=\"https://evil.test\"></iframe>")).not.toContain("iframe");
    expect(sanitizeHtml("<object data=\"x\"></object>")).not.toContain("object");
    expect(sanitizeHtml("<svg onload=\"alert(1)\"></svg>")).not.toContain("svg");
  });

  it("剥掉事件处理器属性", () => {
    const out = sanitizeHtml('<a href="https://a.test" onclick="alert(1)">链接</a>');
    expect(out).not.toContain("onclick");
    expect(out).toContain("https://a.test");
    expect(out).toContain("链接");
  });

  it("剥掉 img 的 onerror", () => {
    const out = sanitizeHtml('<img src="/a.png" onerror="alert(1)" alt="图">');
    expect(out).not.toContain("onerror");
    expect(out).toContain("/a.png");
  });

  it("拦截 javascript: 协议的链接与图片", () => {
    expect(sanitizeHtml('<a href="javascript:alert(1)">x</a>')).not.toContain("javascript:");
    expect(sanitizeHtml('<img src="javascript:alert(1)">')).not.toContain("javascript:");
    expect(sanitizeHtml('<a href="java\nscript:alert(1)">x</a>')).not.toContain("script:");
  });

  it("拦截 data: 协议的图片（可绕过脚本）", () => {
    expect(sanitizeHtml('<img src="data:text/html;base64,PHNjcmlwdD4=">')).not.toContain("data:");
  });

  it("放行安全的链接与图片地址", () => {
    expect(sanitizeHtml('<a href="https://a.test/x?y=1">x</a>')).toContain("https://a.test/x?y=1");
    expect(sanitizeHtml('<a href="/standards/1">x</a>')).toContain("/standards/1");
    expect(sanitizeHtml('<img src="/static/a.png">')).toContain("/static/a.png");
    expect(sanitizeHtml('<a href="mailto:a@b.test">x</a>')).toContain("mailto:");
  });

  it("target=_blank 自动补 rel=noopener", () => {
    const out = sanitizeHtml('<a href="https://a.test" target="_blank">x</a>');
    expect(out).toContain("noopener");
  });

  it("保留允许的排版标签", () => {
    const html = "<p><strong>粗</strong><em>斜</em><u>下划线</u></p><h2>标题</h2><ul><li>项</li></ul><blockquote>引用</blockquote>";
    const out = sanitizeHtml(html);
    expect(out).toContain("<strong>粗</strong>");
    expect(out).toContain("<em>斜</em>");
    expect(out).toContain("<u>下划线</u>");
    expect(out).toContain("<h2>标题</h2>");
    expect(out).toContain("<ul>");
    expect(out).toContain("<li>项</li>");
    expect(out).toContain("<blockquote>引用</blockquote>");
  });

  it("丢弃不允许的标签但保留其文字", () => {
    const out = sanitizeHtml("<marquee>滚动文字</marquee>");
    expect(out).not.toContain("marquee");
    expect(out).toContain("滚动文字");
  });

  it("转义裸文本里的尖括号，不当成标签执行", () => {
    const out = sanitizeHtml("1 < 2 且 3 > 2");
    expect(out).toContain("&lt;");
    expect(out).toContain("&gt;");
  });

  it("保留实体但不重复转义", () => {
    const out = sanitizeHtml("A &amp; B &nbsp; C");
    expect(out).toContain("&amp;");
    expect(out).not.toContain("&amp;amp;");
  });

  it("style 只保留白名单属性", () => {
    const out = sanitizeHtml('<span style="color: red; position: fixed; top: 0">x</span>');
    expect(out).toContain("color: red");
    expect(out).not.toContain("position");
  });

  it("style 里剔除 url() 与 expression", () => {
    expect(sanitizeStyle("background-image: url(javascript:alert(1))")).toBe("");
    expect(sanitizeStyle("width: expression(alert(1))")).toBe("");
    expect(sanitizeStyle("color: red")).toBe("color: red");
  });

  it("空输入返回空字符串", () => {
    expect(sanitizeHtml("")).toBe("");
    expect(sanitizeHtml("   ")).toBe("   ");
  });

  it("URL 安全检查", () => {
    expect(isSafeUrl("https://a.test")).toBe(true);
    expect(isSafeUrl("/a")).toBe(true);
    expect(isSafeUrl("#a")).toBe(true);
    expect(isSafeUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeUrl("//evil.test")).toBe(false);
    expect(isSafeUrl("")).toBe(false);
  });

  it("HTML 转纯文本", () => {
    expect(htmlToText("<p>第一段</p><p>第二段</p>")).toContain("第一段");
    expect(htmlToText("<p>带<b>粗体</b></p>")).toBe("带粗体");
  });

  it("摘要截断并加省略号", () => {
    expect(excerptOf("<p>短文本</p>", 120)).toBe("短文本");
    const long = excerptOf("<p>" + "啊".repeat(300) + "</p>", 20);
    expect(long.length).toBe(21);
    expect(long.endsWith("…")).toBe(true);
  });
});
