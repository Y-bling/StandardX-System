/**
 * 后台左侧模块导航（ADR-037）。
 *
 * 导航结构集中在这里定义，模板只负责渲染。
 * 以后要新增后台模块，只需要在这里加一个分组或条目，
 * 侧边栏自动出现，不必改各个页面。
 */

export interface AdminNavItem {
  key: string;
  label: string;
  href: string;
  /** 需要的权限（任一命中即可见）；为空表示所有登录用户都能看到 */
  perms: string[];
  active: boolean;
}

export interface AdminNavGroup {
  key: string;
  label: string;
  items: AdminNavItem[];
}

/** 「能读内容」的权限集合，与 admin-shared.canViewContent 保持一致 */
const CONTENT_PERMS = [
  'content:create',
  'content:edit',
  'content:submit',
  'content:review',
  'content:publish',
  'content:offline',
];

const NAV: { key: string; label: string; items: Omit<AdminNavItem, 'active'>[] }[] = [
  {
    key: 'workbench',
    label: '工作台',
    items: [{ key: 'overview', label: '后台概览', href: '/admin', perms: [] }],
  },
  {
    key: 'content',
    label: '内容管理',
    items: [
      { key: 'articles', label: '全部内容', href: '/admin/articles', perms: CONTENT_PERMS },
      { key: 'article-new', label: '新建内容', href: '/admin/articles/new', perms: ['content:create'] },
      { key: 'article-pending', label: '待审核', href: '/admin/articles?status=pending', perms: ['content:review'] },
    ],
  },
  {
    key: 'system',
    label: '系统管理',
    items: [{ key: 'users', label: '用户与角色', href: '/admin/users', perms: ['user:manage'] }],
  },
  {
    key: 'site',
    label: '站点',
    items: [
      { key: 'site-home', label: '首页', href: '/', perms: [] },
      { key: 'site-search', label: '规范查询', href: '/search', perms: [] },
      { key: 'site-regulations', label: '法规文件', href: '/regulations', perms: [] },
    ],
  },
];

/** 按当前账号权限裁剪导航，并标记当前所在模块 */
export function buildAdminNav(
  permissions: string[],
  activeKey: string,
): AdminNavGroup[] {
  return NAV.map((group) => ({
    key: group.key,
    label: group.label,
    items: group.items
      .filter(
        (item) =>
          item.perms.length === 0 || item.perms.some((p) => permissions.includes(p)),
      )
      .map((item) => ({ ...item, active: item.key === activeKey })),
  })).filter((group) => group.items.length > 0);
}
