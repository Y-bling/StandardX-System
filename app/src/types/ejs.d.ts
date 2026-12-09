/**
 * ejs@7 未随包提供类型声明，这里按实际使用的 API 补一份最小声明。
 * 若将来引入 @types/ejs 或 ejs 自带类型，删除本文件即可。
 */
declare module 'ejs' {
  export interface RenderOptions {
    filename?: string;
    cache?: boolean;
    [key: string]: unknown;
  }

  export function render(
    template: string,
    data?: Record<string, unknown>,
    options?: RenderOptions,
  ): string;

  export function renderFile(
    path: string,
    data?: Record<string, unknown>,
    options?: RenderOptions,
  ): Promise<string>;

  export function compile(
    template: string,
    options?: RenderOptions,
  ): (data?: Record<string, unknown>) => string;

  export function escapeXML(value: unknown): string;
}
