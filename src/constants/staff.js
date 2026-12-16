// 员工角色、演示账号。后台页面和假后端共用。
export const ROLE = { ADMIN: 'admin', CS: 'cs', BOOSTER: 'booster' }
export const ROLE_TEXT = { admin: '管理员', cs: '客服', booster: '打手' }

// 打手服务等级，从高到低（明星最高）。未设置等级的打手排在同组最后。
export const BOOSTER_RANKS = ['明星', '魔王', 'PRO', '顶级', '技术S', '技术A', '娱乐']
export function boosterRankOrder(rank) {
  const index = BOOSTER_RANKS.indexOf(rank)
  return index < 0 ? BOOSTER_RANKS.length : index
}

/** 各角色登录后的首页（后台路由） */
export const ROLE_HOME = { admin: '/dashboard', cs: '/work', booster: '/b/work' }

/**
 * 演示账号（假数据模式下，登录页的快捷按钮和「切换角色」都用它；假后端也按它生成员工）。
 * 接真后端后，账号由管理员在「员工」页创建，这份名单只在演示里用。
 */
export const DEMO_ACCOUNTS = [
  { username: 'admin', password: 'admin123', name: '店主', role: 'admin' },
  { username: 'kefu1', password: 'kefu123', name: '小美', role: 'cs' },
  { username: 'kefu2', password: 'kefu123', name: '阿杰', role: 'cs' },
  { username: 'dashou1', password: 'dashou123', name: '夜神', role: 'booster' },
  { username: 'dashou2', password: 'dashou123', name: '阿强', role: 'booster' },
  { username: 'dashou3', password: 'dashou123', name: '凉月', role: 'booster' },
  { username: 'dashou4', password: 'dashou123', name: '北辰', role: 'booster' },
  { username: 'dashou5', password: 'dashou123', name: '小鹿', role: 'booster' },
  { username: 'dashou6', password: 'dashou123', name: '千帆', role: 'booster' },
]

/** 「切换角色」里列出的账号：管理员、两个客服、前三个打手 */
export const SWITCH_ACCOUNTS = ['admin', 'kefu1', 'kefu2', 'dashou1', 'dashou2', 'dashou3'].map((u) => DEMO_ACCOUNTS.find((a) => a.username === u))

export const demoAccount = (username) => DEMO_ACCOUNTS.find((a) => a.username === username) || null
