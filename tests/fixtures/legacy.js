// 现有测试用的初始数据：旧商品目录 + 旧演示订单，加上新版的员工账号（登录要用）
import { buildStaff } from '../../src/mock/demo.js'
import { buildInitialData } from './legacy-demo.js'

export const buildLegacyData = (t) => ({ ...buildInitialData(t), staff: buildStaff(t), images: [] })
