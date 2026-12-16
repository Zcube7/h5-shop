<script setup>
// 仅本机真实版。机器人令牌只放在服务端数据目录，这里只显示是否已配置。
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { kookApi, settingsApi } from '../api'

const props = defineProps({ initial: { type: Object, required: true } })
const emit = defineEmits(['saved'])

const form = reactive({ enabled: false, csChannelId: '', boosterChannelId: '', mentionAll: true, ...props.initial })
const status = ref(null)
const saving = ref(false)
const testing = ref(false)
let timer = 0

const GATEWAY = {
  off: ['未启用', 'info'], connecting: ['连接中', 'warning'], retrying: ['重连中', 'warning'],
  online: ['在线', 'success'], unauthorized: ['令牌无效', 'danger'],
}
const TONE = { success: 'good', warning: 'warn', danger: 'bad', info: '' }
const gateway = computed(() => GATEWAY[status.value?.gateway] || ['未知', 'info'])
const time = (at) => new Date(at).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })

async function load() {
  try {
    status.value = await kookApi.status()
  } catch {
    // 请求层已提示。
  }
}
onMounted(() => {
  load()
  timer = window.setInterval(() => { if (!document.hidden) load() }, 10_000)
})
onUnmounted(() => window.clearInterval(timer))

const validId = (v) => !v || /^\d{1,20}$/.test(v.trim())

async function save() {
  if (!validId(form.csChannelId) || !validId(form.boosterChannelId)) {
    ElMessage.warning('频道 ID 只能是数字')
    return
  }
  saving.value = true
  try {
    const s = await settingsApi.save({ kook: { ...form, csChannelId: form.csChannelId.trim(), boosterChannelId: form.boosterChannelId.trim() } })
    Object.assign(form, s.kook)
    emit('saved', s)
    ElMessage.success('KOOK 通知设置已保存')
    load()
  } catch {
    // 请求层已提示。
  } finally {
    saving.value = false
  }
}

async function test() {
  testing.value = true
  try {
    await kookApi.test()
    ElMessage.success('正在发送测试卡片，几秒后刷新状态')
    window.setTimeout(load, 3000)
  } catch {
    // 请求层已提示。
  } finally {
    testing.value = false
  }
}

async function retry() {
  try {
    const { count } = await kookApi.retry()
    ElMessage.success(count ? `已重新排队 ${count} 条消息` : '没有需要重试的消息')
    load()
  } catch {
    // 请求层已提示。
  }
}
</script>

<template>
  <div class="panel">
    <h3 class="panel-title">KOOK 通知 <span class="extra muted">新预约提醒客服，开放报名和派单通知打手，打手可直接在卡片上报名、接单</span></h3>
    <div v-if="status" class="state">
      <div class="cell">
        <span class="label">机器人令牌</span>
        <span class="pill dot" :class="status.tokenConfigured ? 'good' : 'bad'">{{ status.tokenConfigured ? '已配置' : '未配置' }}</span>
      </div>
      <div class="cell">
        <span class="label">连接</span>
        <span class="pill dot" :class="TONE[gateway[1]]">{{ gateway[0] }}</span>
      </div>
      <div class="cell">
        <span class="label">待发</span>
        <b class="num">{{ status.queued }}</b>
      </div>
      <div class="cell" :class="{ alert: status.failed }">
        <span class="label">失败</span>
        <b class="num">{{ status.failed }}</b>
      </div>
      <el-button v-if="status.failed || status.paused" size="small" class="retry" @click="retry">重试</el-button>
    </div>
    <div v-if="status && !status.tokenConfigured" class="hint">
      {{ status.tokenError || '把机器人令牌保存到本店数据目录下的 kook.token 文件，然后重启服务。令牌不经过网页，也不会写进数据库或备份。' }}
    </div>
    <div v-if="status?.paused" class="error">已暂停发送：{{ status.paused }}</div>
    <div v-else-if="status?.lastError" class="hint">最近一次错误：{{ status.lastError }}</div>
    <div v-if="status?.lastTest" :class="status.lastTest.ok ? 'hint' : 'error'">
      测试（{{ time(status.lastTest.at) }}）：{{ status.lastTest.message }}
    </div>

    <el-form label-width="130px" class="form">
      <el-form-item label="开启通知">
        <el-switch v-model="form.enabled" />
        <div class="hint">关闭后不再发送新卡片，已发出卡片上的按钮也会停用，点击时提示员工打开网页处理。</div>
      </el-form-item>
      <el-form-item label="客服频道 ID">
        <el-input v-model="form.csChannelId" placeholder="新预约卡片发到这里" maxlength="20" style="width: 260px" />
      </el-form-item>
      <el-form-item label="打手频道 ID">
        <el-input v-model="form.boosterChannelId" placeholder="开放报名和派单卡片发到这里" maxlength="20" style="width: 260px" />
      </el-form-item>
      <el-form-item label="@全体成员">
        <el-switch v-model="form.mentionAll" />
        <div class="hint">买家没有指定足够人数时 @全体成员。机器人需要在打手频道有「提及@全体成员」权限。</div>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" :loading="saving" @click="save">保存 KOOK 设置</el-button>
        <el-button :loading="testing" :disabled="!status?.tokenConfigured" @click="test">发送测试卡片</el-button>
      </el-form-item>
    </el-form>
    <div class="hint">员工需要在「员工与打手」里由管理员绑定 KOOK 账号，才会被 @ 到，也才能在卡片上操作。</div>
  </div>
</template>

<style scoped>
.state {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 150px)) auto;
  gap: 10px;
  align-items: stretch;
  margin-bottom: 10px;
}
.cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 10px 12px;
  background: var(--fill);
  border: 1px solid var(--line-soft);
  border-radius: 8px;
}
.cell .label { font-size: 12px; color: var(--text-3); }
.cell b { font-size: 18px; font-weight: 650; line-height: 22px; }
.cell.alert { background: var(--bad-tint); border-color: #f8caca; }
.cell.alert b { color: var(--bad); }
.retry { align-self: center; justify-self: start; }
.hint { margin: 4px 0; font-size: 12px; color: var(--text-3, #86909c); }
.error { margin: 4px 0; padding: 6px 10px; font-size: 12px; color: var(--bad); background: var(--bad-tint); border-radius: 6px; }
@media (max-width: 760px) {
  .state { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.form { margin-top: 12px; }
.form .hint { width: 100%; }
</style>
