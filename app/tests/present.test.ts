import { describe, expect, it } from 'vitest';
import { buildUrl, pageWindow, statusClass } from '../src/present';

describe('buildUrl', () => {
  it('保留未覆盖的参数', () => {
    expect(buildUrl('/search', { q: 'gb', status: '现行' })).toBe('/search?q=gb&status=%E7%8E%B0%E8%A1%8C');
  });

  it('覆盖指定键', () => {
    expect(buildUrl('/search', { q: 'gb', page: 3 }, { page: 1 })).toBe('/search?q=gb&page=1');
  });

  it('null / undefined / 空串会被移除', () => {
    expect(buildUrl('/search', { q: 'gb', status: '现行' }, { status: null })).toBe('/search?q=gb');
    expect(buildUrl('/search', { q: '' })).toBe('/search');
  });

  it('无参数时不带问号', () => {
    expect(buildUrl('/search', {})).toBe('/search');
  });
});

describe('pageWindow', () => {
  it('总页数不超过 7 时全部返回', () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('总页数很大时保留首尾与当前页附近', () => {
    const pages = pageWindow(10, 40);
    expect(pages[0]).toBe(1);
    expect(pages[pages.length - 1]).toBe(40);
    expect(pages).toContain(10);
    expect(pages).toContain(8);
    expect(pages).toContain(12);
    expect(pages.length).toBeLessThanOrEqual(7);
  });

  it('结果升序且不重复', () => {
    const pages = pageWindow(2, 40);
    expect([...new Set(pages)]).toEqual(pages);
    expect([...pages].sort((a, b) => a - b)).toEqual(pages);
  });
});

describe('statusClass', () => {
  it('已知状态映射到对应样式', () => {
    expect(statusClass('现行')).toBe('st-ok');
    expect(statusClass('已废止')).toBe('st-danger');
    expect(statusClass('待确认')).toBe('st-pending');
  });

  it('未知状态回落到中性样式', () => {
    expect(statusClass('不存在的状态')).toBe('st-muted');
  });
});
