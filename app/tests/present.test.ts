import { describe, expect, it } from 'vitest';
import { buildUrl, countChain, pageWindow, statusClass } from '../src/present';
import { buildChainTree, type ChainNode } from '../src/repositories/query';

describe('buildChainTree', () => {
  const node = (id: number | null, parentId: number, code: string, depth: number): ChainNode => ({
    id,
    parentId,
    code,
    codeNorm: code,
    name: id === null ? null : `名称${code}`,
    status: id === null ? null : '现行',
    depth,
    unresolved: id === null,
    detail: null,
  });

  it('按父子关系组织成多级树', () => {
    const tree = buildChainTree(
      [node(2, 1, 'A', 1), node(3, 2, 'B', 2), node(null, 3, 'C', 3)],
      1,
    );
    expect(tree).toHaveLength(1);
    expect(tree[0].code).toBe('A');
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].code).toBe('B');
    expect(tree[0].children[0].children).toHaveLength(1);
    expect(tree[0].children[0].children[0].code).toBe('C');
    expect(tree[0].children[0].children[0].unresolved).toBe(true);
    // 未收录的节点没有下级
    expect(tree[0].children[0].children[0].children).toHaveLength(0);
  });

  it('同一父节点下保持传入顺序', () => {
    const tree = buildChainTree(
      [node(2, 1, 'A', 1), node(3, 1, 'B', 1), node(4, 1, 'C', 1)],
      1,
    );
    expect(tree.map((n) => n.code)).toEqual(['A', 'B', 'C']);
  });

  it('没有节点时返回空数组', () => {
    expect(buildChainTree([], 1)).toEqual([]);
  });
});

describe('countChain', () => {
  it('统计包含各级子节点的总数', () => {
    const tree = buildChainTree(
      [
        { id: 2, parentId: 1, code: 'A', codeNorm: 'A', name: 'a', status: '现行', depth: 1, unresolved: false, detail: null },
        { id: 3, parentId: 2, code: 'B', codeNorm: 'B', name: 'b', status: '现行', depth: 2, unresolved: false, detail: null },
      ],
      1,
    );
    expect(countChain(tree)).toBe(2);
  });
});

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
