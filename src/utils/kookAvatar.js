import { isImageData, isStoredImage } from '../mock/util.js'

/** 保留 KOOK 原始签名和查询参数。显式检查地址前缀，拒绝解析器会自动修正的反斜线、空账号等写法。 */
export function safeKookAvatar(url) {
  if (typeof url !== 'string' || !/^https:\/\/img\.kookapp\.cn(?::443)?(?:\/|$)/i.test(url) ||
      /[\s\\\u0000-\u001f\u007f]/.test(url)) return ''
  try {
    const parsed = new URL(url)
    return parsed.origin === 'https://img.kookapp.cn' && !parsed.username && !parsed.password ? url : ''
  } catch {
    return ''
  }
}

/** 上传的本地头像优先。两个字段各自校验，避免借本地字段加载外部图片。 */
export function avatarSources(avatar, kookAvatar) {
  const local = typeof avatar === 'string' && (isStoredImage(avatar) || isImageData(avatar)) ? avatar : ''
  return [local, safeKookAvatar(kookAvatar)].filter(Boolean)
}

/** 仅提交本次选择的上传内容或明确的移除操作。预览地址及未修改的头像不写回。 */
export function avatarUploadPatch(edited) {
  return typeof edited === 'string' && (edited === '' || isImageData(edited)) ? { avatar: edited } : {}
}
