import { reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { kookApi } from '../api'

export function useVipRoles(form) {
  const kookRoles = reactive({ loading: false, error: false, guildId: '', guildName: '', roles: [], matched: {} })
  let request = 0

  // KOOK 找不到指定服务器时可能返回默认服。只接受当前目标服的最新响应，读取候选绝不改草稿。
  async function loadVipRoles(guildId) {
    const seq = ++request
    Object.assign(kookRoles, {
      guildId, guildName: '', loading: !!guildId, error: false, roles: [], matched: {},
    })
    if (!guildId) return
    try {
      const res = await kookApi.vipRoles(guildId, { silent: true })
      if (seq !== request) return
      if (!res.tokenConfigured || res.guildId !== guildId) {
        kookRoles.error = true
        return
      }
      kookRoles.guildName = res.guildName
      kookRoles.roles = res.roles || []
      kookRoles.matched = res.matched || {}
    } catch {
      if (seq === request) kookRoles.error = true
    } finally {
      if (seq === request) kookRoles.loading = false
    }
  }

  function pickKookRole(i, roleId) {
    const tag = form.vipTags[i]
    const id = String(roleId || '').trim()
    if (!id) {
      tag.roleId = ''
      return
    }
    const role = kookRoles.roles.find(r => r.id === id)
    if (!role) return
    Object.assign(tag, { roleId: role.id, name: role.name, color: role.color, colorEnd: role.colorEnd })
    return true
  }

  function matchVipRoles() {
    let count = 0
    form.vipTags.forEach((_, i) => {
      const match = kookRoles.matched[i + 1]
      if (match?.id && pickKookRole(i, match.id)) count++
    })
    if (count) ElMessage.success(`已匹配 ${count} 档，请核对后保存设置`)
    else ElMessage.info('没有找到匹配的 VIP 身份组，请手动选择')
  }

  return { kookRoles, loadVipRoles, pickKookRole, matchVipRoles }
}
