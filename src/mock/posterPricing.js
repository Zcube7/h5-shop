import { secretPrices } from './secretPrices.js'
import { topPrices } from './topPrices.js'

const tariffs = {
  'df-secret': secretPrices,
  'df-top': topPrices,
  'df-peak': {
    '01': [
      ['单陪', '娱乐盲盒', 35], ['单陪', '技术盲盒', 45], ['单陪', '中生代盲盒', 70], ['单陪', '魔王', 100],
      ['双陪', '娱乐盲盒', 70], ['双陪', '技术盲盒', 85], ['双陪', '中生代盲盒', 135], ['双陪', '魔王', 188],
    ],
  },
  'df-blast': {
    '01': [
      ['陪玩', '娱乐陪', 40], ['陪玩', '技术陪', 50], ['陪玩', '顶级陪', 55], ['陪玩', 'PRO 陪', 60], ['陪玩', '魔王陪', 65],
      ['排位', '娱乐陪', 55], ['排位', '技术陪', 65], ['排位', '顶级陪', 70], ['排位', 'PRO 陪', 75], ['排位', '魔王陪', 80],
    ],
  },
  'df-trio': {
    '01': [
      ['3×3 安全箱代做', '包损', 628], ['3×3 安全箱代做', '不包损', 548],
      ['阶段任务', '第一阶段', 100], ['阶段任务', '第二阶段', 180], ['阶段任务', '第三阶段', 280], ['阶段任务', '第四阶段', 140],
      ['3×3 安全箱陪做', '娱乐陪做 · 1 小时', 50], ['3×3 安全箱陪做', '技术陪做 · 1 小时', 75], ['3×3 安全箱陪做', '全程陪跑', 2588],
      ['命运契约代做', '包损 · 1 个', 100], ['命运契约代做', '不包损 · 1 个', 80],
      ['命运契约陪做', '失去联系 · 保 3088W', 588], ['命运契约陪做', '擒贼擒王 · 保 4888W', 888],
    ],
  },
}

// 价位只在首次导入时生成编号，后续后台改名、调价、重排沿用原编号。
export function posterPricing(categoryId, code) {
  const hourly = categoryId === 'df-peak' || categoryId === 'df-blast'
  const main = categoryId === 'df-secret' || categoryId === 'df-top'
  const tariff = code === '01' || (categoryId === 'df-secret' && code === '17')
  const vipType = !main ? 'other' : tariff ? 'standard' : 'fun'
  const options = tariffs[categoryId][code].map(([group, label, yuan, limit = 0, dailyLimit = 0, minVip = 0], i) => ({
    id: 'p' + String(i + 1).padStart(2, '0'),
    group, label, price: Math.round(yuan * 100), limit, dailyLimit, minVip,
    weeklyLimit: group === '每周体验' ? 1 : 0,
    vipType: tariff && group.includes('体验') ? 'other' : '',
  }))
  return {
    options, vipType, vipDiscount: true, userLimit: 0, minVip: 0,
    unit: hourly ? '小时' : '单', limit: hourly ? 10 : 1,
  }
}
