<script setup>
import { reactive } from 'vue'
import { ElMessage } from 'element-plus'
import { useKookSettings } from '../utils/useSettingsPatch'
import KookSettingsConflict from './KookSettingsConflict.vue'

const props = defineProps({
  initial: { type: Object, required: true },
  reports: Object,
})
const emit = defineEmits(['saved'])
const batchLabels = { daily: '打手日报', weekly: '打手周报', adminDaily: '经营日报', adminWeekly: '经营周报' }

function options(kook) {
  return {
    reportDailyEnabled: kook.reportDailyEnabled === true,
    reportWeeklyEnabled: kook.reportWeeklyEnabled === true,
    reportQueryEnabled: kook.reportQueryEnabled === true,
    reportAdminDailyEnabled: kook.reportAdminDailyEnabled === true,
    reportAdminWeeklyEnabled: kook.reportAdminWeeklyEnabled === true,
  }
}
const form = reactive(options(props.initial))

const { saving, conflict, submit } = useKookSettings(form)

async function save(reload = false) {
  const settings = await submit(reload)
  if (!settings) return
  emit('saved', settings)
  if (!reload) ElMessage.success('战报与经营报告设置已保存')
}
</script>

<template>
  <el-form label-width="130px" class="reports" :disabled="saving">
    <el-form-item label="打手个人战报">
      <el-switch v-model="form.reportDailyEnabled" active-text="日报" aria-label="打手个人日报" />
      <el-switch v-model="form.reportWeeklyEnabled" active-text="周报" aria-label="打手个人周报" />
      <span v-if="reports" class="pill accent num">{{ reports.eligible }} 名打手符合条件</span>
      <span class="detail muted">只私信打手本人。没有订单也会收到已开启的战报。</span>
    </el-form-item>
    <el-form-item label="打手私信查询">
      <el-switch v-model="form.reportQueryEnabled" aria-label="允许打手私信查询个人战报" />
      <span class="note">打手可私信机器人「今日战报」「昨日战报」「本周战报」或「上周战报」。</span>
    </el-form-item>
    <el-form-item label="管理员经营报告">
      <el-switch v-model="form.reportAdminDailyEnabled" active-text="日报" aria-label="管理员经营日报" />
      <el-switch v-model="form.reportAdminWeeklyEnabled" active-text="周报" aria-label="管理员经营周报" />
      <span v-if="reports" class="pill accent num">{{ reports.adminEligible }} 名管理员符合条件</span>
      <span class="detail muted">店铺经营数据和待办只逐一私信管理员，客服不可见。</span>
    </el-form-item>
    <el-form-item label="接收条件">
      <span class="muted">打手和管理员均需在职、绑定 KOOK、开通后台登录并修改临时密码。</span>
    </el-form-item>
    <el-form-item v-if="reports?.latest?.length" label="最近发送">
      <div v-for="row in reports.latest" :key="row.kind" class="batch num">
        <b>{{ batchLabels[row.kind] }}</b>
        <span class="muted">{{ row.label }}</span>
        <span>已发 {{ row.sent }}</span>
        <span>待发 {{ row.pending }}</span>
        <span>跳过 {{ row.skipped }}</span>
        <span :class="{ failed: row.failed }">失败 {{ row.failed }}</span>
      </div>
    </el-form-item>
    <el-form-item>
      <KookSettingsConflict v-if="conflict" :loading="saving" @reload="save(true)" />
      <el-button type="primary" :loading="saving" @click="save()">保存战报与经营报告设置</el-button>
    </el-form-item>
  </el-form>
</template>

<style scoped>
.reports :deep(.el-form-item) { margin-bottom: 10px; }
.reports :deep(.el-form-item__content) { gap: 4px 12px; font-size: 13px; line-height: 1.6; }
.note { flex: 1; min-width: 180px; color: var(--text-2); }
.detail { width: 100%; }
.batch { display: flex; flex-wrap: wrap; gap: 2px 14px; align-items: baseline; width: 100%; }
.failed { color: var(--bad); font-weight: 600; }
</style>
