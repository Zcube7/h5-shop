// 各角色的菜单和能进的页面。路由守卫、左侧菜单都用这一份（真正的权限在接口里检查）。
import { DocumentChecked, Goods, Headset, House, Lightning, Menu as MenuIcon, Odometer, Picture, Setting, Tickets, Trophy, User, UserFilled } from '@element-plus/icons-vue'
import { REAL_BACKEND } from '@/config'
import { ROLE_HOME } from '@/constants/staff'

const ADMIN = ['admin']
const STAFF = ['admin', 'cs']
const BOOSTER = ['booster']

/** 左侧菜单；todo = 菜单上的红点取哪个数 */
export const MENU = [
  { path: '/dashboard', title: '概览', icon: Odometer, roles: ADMIN },
  { path: '/work', title: '派单台', icon: Headset, roles: STAFF, todo: 'work' },
  { path: '/b/work', title: '我的接单', icon: Trophy, roles: BOOSTER },
  { path: '/b/hall', title: '抢单大厅', icon: Lightning, roles: BOOSTER },
  { path: '/orders', title: '订单', icon: Tickets, roles: STAFF, todo: 'orders' },
  { path: '/staff', title: '员工与打手', csTitle: '打手', icon: UserFilled, roles: STAFF },
  { path: '/families', title: 'VIP 小家庭', icon: House, roles: STAFF },
  { path: '/goods', title: '商品', icon: Goods, roles: STAFF },
  { path: '/users', title: '用户', icon: User, roles: ADMIN },
  { path: '/categories', title: '分类', icon: MenuIcon, roles: ADMIN },
  { path: '/banners', title: 'Banner', icon: Picture, roles: ADMIN },
  { path: '/audit', title: '登录与操作日志', icon: DocumentChecked, roles: REAL_BACKEND ? ADMIN : [] },
  { path: '/settings', title: '设置', icon: Setting, roles: ADMIN },
]

export const menuOf = (role) => MENU.filter((m) => m.roles.includes(role)).map((m) => ({ ...m, title: role === 'cs' && m.csTitle ? m.csTitle : m.title }))

export const homeOf = (role) => ROLE_HOME[role] || '/login'

/** 页面属于哪个菜单，就按那个菜单的角色判断 */
export function canVisit(menuPath, role) {
  const m = MENU.find((x) => x.path === menuPath)
  return !m || m.roles.includes(role)
}
