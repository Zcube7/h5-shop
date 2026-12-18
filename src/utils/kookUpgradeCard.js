// 顾客 VIP 升级与打手等级晋升私信贺卡文案渲染（服务端发卡与后台实时预览共用）。
import { FAMILY_SIZES, VIP_NAMES } from '../constants/vip.js'
import { oneLine } from './broadcast.js'

// 转义动态字段中的 KMarkdown 控制字符，防止昵称含特殊符号破坏排版或注入提及。
export const escapeKookMd = (value) => oneLine(value).replace(/[\\*~[\]()>\-_`:|#]/g, '\\$&')

export const VIP_PERK_TEXTS = [
  '常规商城陪玩预约服务',
  `绝密趣味单每周一次 9.7 折 · VIP 小家庭可绑 ${FAMILY_SIZES[1]} 名打手`,
  `绝密趣味单每周一次 9.7 折 · 小家庭打手 9.7 折 · 可绑 ${FAMILY_SIZES[2]} 名打手`,
  `绝密趣味单每周一次 9.5 折 · 小家庭打手 9.5 折 · 可绑 ${FAMILY_SIZES[3]} 名打手`,
  `绝密趣味单每周一次 9.5 折 · 机密小家庭 9.7 折 · 可绑 ${FAMILY_SIZES[4]} 名打手`,
  `机密趣味单每周一次 9.7 折 · 绝密全价单 9.7 折 · 可绑 ${FAMILY_SIZES[5]} 名打手`,
  `机密趣味单每周一次 9.7 折 · 绝密全价单 9.5 折 · 可绑 ${FAMILY_SIZES[6]} 名打手`,
]

export function vipPerkOf(level) {
  return VIP_PERK_TEXTS[level] || VIP_PERK_TEXTS[0]
}

function interpolate(template, vars) {
  return String(template ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\{(name|shop|level|oldLevel|rank|oldRank|role|perk)\}/g, (_, key) => vars[key] ?? '')
    .trimEnd()
}

export function renderVipUpgradeText(template, {
  name = '老板',
  shopName = '玩神电竞',
  levelNum = 3,
  oldLevelNum = 2,
  roleName = '',
} = {}) {
  const level = VIP_NAMES[levelNum] || `VIP${levelNum}`
  const oldLevel = VIP_NAMES[oldLevelNum] || '普通'
  return interpolate(template, {
    name: escapeKookMd(name || '老板'),
    shop: escapeKookMd(shopName || '玩神电竞'),
    level: escapeKookMd(level),
    oldLevel: escapeKookMd(oldLevel),
    role: escapeKookMd(roleName || level),
    perk: escapeKookMd(vipPerkOf(levelNum)),
  })
}

export function renderBoosterUpgradeText(template, {
  name = '打手',
  shopName = '玩神电竞',
  rank = '魔王',
  oldRank = 'PRO',
  roleName = '',
} = {}) {
  return interpolate(template, {
    name: escapeKookMd(name || '打手'),
    shop: escapeKookMd(shopName || '玩神电竞'),
    rank: escapeKookMd(rank),
    oldRank: escapeKookMd(oldRank || '原等级'),
    role: escapeKookMd(roleName || `玩神 ⋆ ${rank}`),
  })
}
