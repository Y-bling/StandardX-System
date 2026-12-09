import fs from 'node:fs';
import path from 'node:path';
import ejs from 'ejs';
import { config } from './config';

/**
 * 渲染 EJS 模板。
 * 传 filename 让 include('partials/xxx') 能按相对路径解析。
 * 开发态每次读盘（模板改动立即生效），生产态缓存模板文本。
 */
const cache = new Map<string, string>();

export function renderView(view: string, data: Record<string, unknown>): string {
  const file = path.join(config.VIEWS_DIR, `${view}.ejs`);
  let template = cache.get(file);
  if (!template || config.NODE_ENV !== 'production') {
    template = fs.readFileSync(file, 'utf8');
    cache.set(file, template);
  }
  return ejs.render(template, data, { filename: file });
}
