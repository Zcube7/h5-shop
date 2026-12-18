// 各角色的菜单和能进的页面。路由守卫、左侧菜单都用这一份（真正的权限在接口里检查）。
import { Connection, Cpu, DataLine, Promotion, DocumentAdd, DocumentChecked, Goods, Headset, House, Lightning, Menu as MenuIcon, Odometer, Picture, Postcard, Setting, Tickets, Trophy, User, UserFilled } from '@element-plus/icons-vue'
import { REAL_BACKEND } from '@/config'
import { ROLE_HOME } from '@/constants/staff'

const ADMIN = ['admin']
const STAFF = ['admin', 'cs']
const BOOSTER = ['booster']

/** 左侧菜单；todo = 菜单上的红点取哪个数 */
export const MENU = [
  { path: '/dashboard', group: 'work', title: '概览', icon: Odometer, roles: ADMIN },
  { path: '/work', group: 'work', title: '派单台', icon: Headset, roles: STAFF, todo: 'work' },
  { path: '/assisted', group: 'work', title: '代客下单', icon: DocumentAdd, roles: REAL_BACKEND ? STAFF : [] },
  { path: '/b/work', group: 'work', title: '我的接单', icon: Trophy, roles: BOOSTER },
  { path: '/b/hall', group: 'work', title: '抢单大厅', icon: Lightning, roles: BOOSTER },
  { path: '/orders', group: 'work', title: '订单', icon: Tickets, roles: STAFF, todo: 'orders' },
  { path: '/staff', group: 'people', title: '员工与打手', csTitle: '打手', icon: UserFilled, roles: STAFF },
  { path: '/families', group: 'people', title: 'VIP 小家庭', icon: House, roles: STAFF },
  { path: '/goods', group: 'goods', title: '商品', icon: Goods, roles: STAFF },
  // 「商城用户」是在商城注册的买家账号；「KOOK 顾客名册」是从 KOOK 整理的顾客（含 VIP 和板板），两者可关联。
  { path: '/users', group: 'people', title: '商城用户', icon: User, roles: ADMIN },
  { path: '/customers', group: 'people', title: 'KOOK 顾客名册', icon: Postcard, roles: ADMIN },
  { path: '/kook', group: 'kook', title: 'KOOK 看板', icon: DataLine, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/kook-invites', group: 'kook', title: '推广渠道', icon: Promotion, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/kook-members', group: 'kook', title: 'KOOK 成员', icon: Connection, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/kook-bot', group: 'kook', title: 'KOOK 机器人', icon: Cpu, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/categories', group: 'goods', title: '分类', icon: MenuIcon, roles: ADMIN },
  { path: '/banners', group: 'goods', title: 'Banner', icon: Picture, roles: ADMIN },
  { path: '/audit', group: 'system', title: '登录与操作日志', icon: DocumentChecked, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/settings', group: 'system', title: '设置', icon: Setting, roles: ADMIN },
]

/** 左侧菜单分组。组里没有当前角色能看的菜单时，整组不显示 */
export const MENU_GROUPS = [
  { key: 'work', title: '工作台' },
  { key: 'people', title: '人员' },
  { key: 'kook', title: 'KOOK' },
  { key: 'goods', title: '商品' },
  { key: 'system', title: '系统' },
]

export const menuOf = (role) => MENU.filter((m) => m.roles.includes(role)).map((m) => ({ ...m, title: role === 'cs' && m.csTitle ? m.csTitle : m.title }))

export const menuGroupsOf = (role) => {
  const items = menuOf(role)
  return MENU_GROUPS.map((g) => ({ ...g, items: items.filter((m) => m.group === g.key) })).filter((g) => g.items.length)
}

export const homeOf = (role) => ROLE_HOME[role] || '/login'

/** 页面属于哪个菜单，就按那个菜单的角色判断 */
export function canVisit(menuPath, role) {
  const m = MENU.find((x) => x.path === menuPath)
  return !m || m.roles.includes(role)
}
