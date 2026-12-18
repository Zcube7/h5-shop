import { reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { changedSettings, rebaseDraft, withSettingsBase } from '../../utils/settingsPatch.js'
import { settingsApi } from '../api'

const copy = value => JSON.parse(JSON.stringify(value))

// 每块设置一个独立基线。保存欢迎私信不能把尚未提交的频道、身份组或战报开关改回旧值。
export function useKookSettings(form, fields = Object.keys(form)) {
  const pick = source => copy(Object.fromEntries(fields.map(key => [key, source[key]])))
  const saved = reactive(pick(form))
  const saving = ref(false)
  const conflict = ref(false)

  async function submit(reload = false) {
    if (saving.value) return
    const base = { kook: saved }
    const sent = pick(form)
    const patch = changedSettings({ kook: sent }, base)
    if (!reload && !patch.kook) {
      ElMessage.info('没有需要保存的修改')
      return
    }
    saving.value = true
    try {
      const result = reload
        ? await settingsApi.get()
        : await settingsApi.save(withSettingsBase(patch, base))
      const latest = pick(result.kook)
      // 保存期间富文本编辑器和图片上传仍可能产生新修改。
      Object.assign(form, rebaseDraft(pick(form), reload ? saved : sent, latest))
      Object.assign(saved, copy(latest))
      conflict.value = false
      if (reload) ElMessage.success('已载入最新设置，未冲突的修改已保留，请核对后再保存')
      return result
    } catch (error) {
      // 请求层已提示，草稿和加载时的基线都保持不变。
      if (error?.code === 409) conflict.value = true
    } finally {
      saving.value = false
    }
  }

  return { saved, saving, conflict, submit }
}
