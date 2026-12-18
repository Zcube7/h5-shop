import { ERR } from '../api/errors.js'
import { BOOSTER_RANKS } from '../constants/staff.js'
import { safeKookAvatar } from '../utils/kookAvatar.js'
import { fail, isImageData, isStoredImage, textLen } from './util.js'

// 仅为六个演示编号提供虚构的展示资料。昵称、接单状态和专长均来自当前员工记录。
const DEMO_PROFILES = {
  s4: { gender: 'male', rank: '魔王', bio: '熟悉烽火地带，组队时喜欢语音沟通。' },
  s5: { gender: 'male', rank: 'PRO', bio: '爱打全面战场，也欢迎新手一起玩。' },
  s6: { gender: 'female', rank: '技术A', bio: '擅长默契配合，耐心陪你熟悉地图。' },
  s7: { gender: 'female', rank: '顶级', bio: '喜欢三三组队，轻松聊天不催进度。' },
  s8: { gender: 'female', rank: '技术S', bio: '常玩绝密和巅峰赛，乐意陪你复盘。' },
  s9: { gender: 'male', rank: '娱乐', bio: '熟悉机密和绝密，节奏可以一起商量。' },
}
const EMPTY_PROFILE = { gender: '', rank: '', bio: '' }

// 只在返回视图时按当前绑定查头像。接单状态、姓名、等级和上传头像始终由店铺管理。
export function staffAvatars(st, profiles) {
  const avatar = st.role === 'booster' && st.profile?.avatar
  const kookAvatar = st.kookId && safeKookAvatar(profiles?.get(st.kookId)?.avatar)
  return { ...(avatar && { avatar }), ...(kookAvatar && { kookAvatar }) }
}

// 首次编辑前，旧员工记录仍显示原有资料。保存后以整份资料为准，主动清空的字段不再回填。
export function boosterProfile(st, profiles) {
  const { gender, rank, bio, avatar } = st.profile ?? DEMO_PROFILES[st.id] ?? EMPTY_PROFILE
  // 旧版自由填写的等级不自动换算，保留其他资料并等待重新选择。
  return { gender, rank: BOOSTER_RANKS.includes(rank) ? rank : '', bio, avatar: avatar || '', ...staffAvatars(st, profiles) }
}

const editable = new Set(['id', 'name', 'gender', 'rank', 'bio', 'avatar', 'games', 'online'])

function readText(value, label, max) {
  if (typeof value !== 'string') fail(ERR.BAD_REQUEST, `${label}格式不正确`)
  const text = value.trim()
  if (textLen(text) > max) fail(ERR.BAD_REQUEST, `${label}最多 ${max} 个字`)
  return text
}

export function readAvatar(avatar) {
  if (typeof avatar !== 'string' || avatar.length > 200000 ||
      (avatar && !isStoredImage(avatar) && !isImageData(avatar))) {
    fail(ERR.BAD_REQUEST, '请上传体积合适的 JPG、PNG 或 WebP 头像')
  }
  return avatar
}

export function readBoosterInput(d, existing) {
  if (Object.keys(d).some((key) => !editable.has(key))) fail(ERR.FORBIDDEN, '仅可修改打手展示资料和接单信息')
  const current = existing ? boosterProfile(existing) : EMPTY_PROFILE
  const {
    name = existing?.name || '', gender = current.gender,
    rank = current.rank, bio = current.bio, avatar = current.avatar || '',
    online = existing?.online ?? true,
  } = d
  const nickname = readText(name, '昵称', 20)
  if (!nickname) fail(ERR.BAD_REQUEST, '请填写打手昵称')
  if (!['male', 'female', ''].includes(gender)) fail(ERR.BAD_REQUEST, '性别选项无效')
  if (rank !== '' && !BOOSTER_RANKS.includes(rank)) fail(ERR.BAD_REQUEST, '请选择有效的打手等级')
  if (typeof online !== 'boolean') fail(ERR.BAD_REQUEST, '接单状态无效')
  const profile = {
    avatar: readAvatar(avatar), gender, rank,
    bio: readText(bio, '文字介绍', 200),
  }
  return { name: nickname, profile, online: existing?.status === 'disabled' ? false : online }
}
