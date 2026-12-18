<script setup>
// 仅本机真实版。机器人令牌只放在服务端数据目录，这里只显示是否已配置。
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { DEFAULT_WELCOME_CHANNEL_LINES, DEFAULT_WELCOME_CONTENT, DEFAULT_WELCOME_IMAGE } from '@/mock/seed.js'
import { kookApi } from '../api'
import { useKookSettings } from '../utils/useSettingsPatch'
import KookSettingsConflict from './KookSettingsConflict.vue'
import KookChannelMembersDialog from './KookChannelMembersDialog.vue'
import KookRoleSyncSection from './KookRoleSyncSection.vue'
import KookReportSettings from './KookReportSettings.vue'
import KookWelcomeEditor from './KookWelcomeEditor.vue'
import KookWelcomeRecordsDialog from './KookWelcomeRecordsDialog.vue'
import KookWelcomePreview from './KookWelcomePreview.vue'

const props = defineProps({
  initial: { type: Object, required: true },
  shopName: { type: String, default: '玩神电竞' },
})
const emit = defineEmits(['saved'])

const form = reactive({
  enabled: false, csChannelId: '', csChannelName: '', boosterChannelId: '', boosterChannelName: '', mentionAll: true, guildId: '',
  welcomeEnabled: false, welcomeGuildId: '', welcomeContent: '', welcomeImage: '',
  welcomeChannelEnabled: false, welcomeChannelId: '', welcomeChannelName: '', welcomeChannelLines: [...DEFAULT_WELCOME_CHANNEL_LINES],
  ...props.initial,
})
const { saving: savingDispatch, conflict: dispatchConflict, submit: submitDispatch } = useKookSettings(form, [
  'enabled', 'csChannelId', 'csChannelName', 'boosterChannelId', 'boosterChannelName', 'mentionAll',
])
const { saving: savingWelcome, conflict: welcomeConflict, submit: submitWelcome, saved: savedWelcome } = useKookSettings(form, [
  'welcomeEnabled', 'welcomeGuildId', 'welcomeContent', 'welcomeImage',
  'welcomeChannelEnabled', 'welcomeChannelId', 'welcomeChannelName', 'welcomeChannelLines',
])
const welcomeDirty = computed(() =>
  form.welcomeContent !== savedWelcome.welcomeContent || form.welcomeImage.trim() !== savedWelcome.welcomeImage
  || JSON.stringify(greetingLines.value) !== JSON.stringify(savedWelcome.welcomeChannelLines || []),
)
// 编辑框一行一句，原样保存每一行（含空行），服务端再去掉空行和重复。
const greetingText = computed({
  get: () => (form.welcomeChannelLines || []).join('\n'),
  set: (value) => { form.welcomeChannelLines = String(value).split('\n') },
})
const greetingLines = computed(() => [...new Set((form.welcomeChannelLines || []).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean))])
const isDefaultGreetings = computed(() => JSON.stringify(greetingLines.value) === JSON.stringify(DEFAULT_WELCOME_CHANNEL_LINES))

const imagePicker = ref(null)
const status = ref(null)
const publishing = ref('')
const testing = ref(false)
const testingWelcome = ref(false)
const uploadingImage = ref(false)
const welcomeCooldown = ref(0)
const loadingChannels = ref(false)
const channelsLoaded = ref(false)
const selectedGuildId = ref(props.initial?.guildId || '')
const botProfile = ref(null)
const channelData = ref({ guilds: [], guildId: '', guildName: '', channels: [], resolved: {} })
const membersDialog = reactive({ open: false, channelId: '', channelName: '', kind: '' })
const welcomeRecordsOpen = ref(false)
let timer = 0
let cooldownTimer = 0
let statusRevision = 0

const GATEWAY = {
  off: ['未启用', 'info'], connecting: ['连接中', 'warning'], retrying: ['重连中', 'warning'],
  online: ['在线', 'success'], unauthorized: ['令牌无效', 'danger'],
}
const TONE = { success: 'good', warning: 'warn', danger: 'bad', info: '' }
const gateway = computed(() => GATEWAY[status.value?.gateway] || ['未知', 'info'])
const totalQueued = computed(() => (status.value?.queued || 0) + (status.value?.roleSync?.queued || 0))
const totalFailed = computed(() => (status.value?.failed || 0) + (status.value?.roleSync?.failed || 0))
const time = (at) => new Date(at).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })

async function load() {
  const revision = ++statusRevision
  try {
    const current = await kookApi.status()
    if (revision !== statusRevision) return
    status.value = current
    if (status.value?.tokenConfigured && !channelsLoaded.value) {
      channelsLoaded.value = true
      loadChannels()
    }
  } catch {
    // 请求层已提示。
  }
}
onMounted(() => {
  load()
  timer = window.setInterval(() => { if (!document.hidden) load() }, 10_000)
})
onUnmounted(() => {
  window.clearInterval(timer)
  window.clearInterval(cooldownTimer)
})

const validId = (v) => !v || /^\d{1,20}$/.test(v.trim())

function findChannelInfo(id) {
  const key = String(id || '').trim()
  if (!key) return null
  return channelData.value.channels.find((c) => c.id === key) || channelData.value.resolved?.[key] || null
}

const CHANNEL_KEYS = {
  cs: ['csChannelId', 'csChannelName'],
  booster: ['boosterChannelId', 'boosterChannelName'],
  welcome: ['welcomeChannelId', 'welcomeChannelName'],
}

function channelDisplayName(kind) {
  const [idKey, nameKey] = CHANNEL_KEYS[kind]
  const id = String(form[idKey] || '').trim()
  const saved = String(form[nameKey] || '').trim()
  return findChannelInfo(id)?.name || saved
}

function channelOptionsFor(kind) {
  const id = String(form[CHANNEL_KEYS[kind][0]] || '').trim()
  const list = channelData.value.channels
  if (!id || list.some((c) => c.id === id)) return list
  const info = findChannelInfo(id)
  const name = info?.name || channelDisplayName(kind)
  return [
    {
      id,
      name: name || id,
      parentName: info?.guildName ? `其他服务器：${info.guildName}` : '',
      isPrivate: info?.isPrivate ?? false,
      customOnly: !name,
    },
    ...list,
  ]
}

function channelOptionLabel(c) {
  if (c.customOnly) return `${c.id}（自定义 ID）`
  const prefix = c.parentName ? `${c.parentName} / ` : ''
  return `${prefix}# ${c.name}（${c.id}）`
}

async function loadChannels({ guildId = selectedGuildId.value, extraIds = [] } = {}) {
  if (!status.value?.tokenConfigured) return
  loadingChannels.value = true
  try {
    const ids = [...new Set([form.csChannelId, form.boosterChannelId, form.welcomeChannelId, ...extraIds].map((v) => String(v || '').trim()).filter((v) => /^\d{1,20}$/.test(v)))]
    const res = await kookApi.channels({ guildId, channelIds: ids })
    if (!res) return
    channelData.value = {
      guilds: res.guilds || [],
      guildId: res.guildId || '',
      guildName: res.guildName || '',
      channels: res.channels || [],
      resolved: { ...(channelData.value.resolved || {}), ...(res.resolved || {}) },
    }
    if (res.guildId) selectedGuildId.value = res.guildId
    if (res.bot) botProfile.value = res.bot
    for (const [idKey, nameKey] of Object.values(CHANNEL_KEYS)) {
      const cid = String(form[idKey] || '').trim()
      if (!cid) continue
      const info = findChannelInfo(cid)
      if (info?.name) form[nameKey] = info.name
    }
  } catch {
    // 静默拉取失败不打断页面；管理员仍可手填数字 ID。
  } finally {
    loadingChannels.value = false
  }
}

function onChannelChange(kind, rawVal) {
  const [idKey, nameKey] = CHANNEL_KEYS[kind]
  const val = String(rawVal ?? '').trim()
  form[idKey] = val
  if (!val) {
    form[nameKey] = ''
    return
  }
  if (!/^\d{1,20}$/.test(val)) {
    form[nameKey] = ''
    return
  }
  const info = findChannelInfo(val)
  if (info?.name) {
    form[nameKey] = info.name
  } else {
    form[nameKey] = ''
    loadChannels({ extraIds: [val] })
  }
}

function openChannelMembers(kind) {
  const id = String(kind === 'cs' ? form.csChannelId : form.boosterChannelId).trim()
  if (!/^\d{1,20}$/.test(id)) {
    ElMessage.warning('请先选择或填写有效的数字频道 ID')
    return
  }
  membersDialog.channelId = id
  membersDialog.channelName = channelDisplayName(kind)
  membersDialog.kind = kind
  membersDialog.open = true
}

function onDialogUpdated({ id, name, isPrivate }) {
  if (!id || !name) return
  channelData.value.resolved = {
    ...(channelData.value.resolved || {}),
    [id]: { ...(findChannelInfo(id) || {}), id, name, isPrivate },
  }
  if (form.csChannelId.trim() === id) form.csChannelName = name
  if (form.boosterChannelId.trim() === id) form.boosterChannelName = name
}

function onReportsSaved(settings) {
  emit('saved', settings)
  load()
}

async function saveDispatch(reload = false) {
  if (publishing.value || savingDispatch.value) return
  if (!reload && (!validId(form.csChannelId) || !validId(form.boosterChannelId))) {
    ElMessage.warning('频道 ID 只能是数字')
    return
  }
  const s = await submitDispatch(reload)
  if (!s) return
  emit('saved', s)
  if (!reload) ElMessage.success('派单频道通知设置已保存')
  await load()
}

// 发布目标必须与服务端当前保存的打手频道一致，不向表单里临时选择的频道发送。
const workbench = computed(() => {
  const card = status.value?.workbench
  return card?.channelId === form.boosterChannelId.trim() ? card : null
})
const workbenchHint = computed(() => {
  if (!status.value) return '正在读取机器人状态…'
  if (!status.value.tokenConfigured) return '请先配置机器人令牌。'
  if (!form.enabled) return '请先开启并保存派单通知。'
  const id = form.boosterChannelId.trim()
  if (!id || !validId(id)) return '请先选择打手频道并保存派单通知设置。'
  if (!status.value.enabled || status.value.boosterChannelId !== id) return '请先保存派单通知设置，确认打手频道。'
  return ''
})

async function publishWorkbench(replace = false) {
  if (publishing.value || savingDispatch.value || workbenchHint.value || (replace && !workbench.value)) return
  const channelId = form.boosterChannelId.trim()
  const name = channelDisplayName('booster')
  const target = name ? `# ${name}（ID ${channelId}）` : `ID ${channelId}`
  const current = workbench.value
  const action = replace ? '补发' : current ? '更新' : '发布'
  const note = replace ? '请确认原卡已删除。补发后只有新卡可用。'
    : current ? '将直接更新原卡，不会新增频道消息。' : '频道内所有人都能看到卡片，操作结果仅点击者本人可见。'
  publishing.value = replace ? 'replace' : 'publish'
  try {
    const ok = await ElMessageBox.confirm(
      `确定在打手频道 ${target} ${action}工作台吗？${note}`,
      `${action}打手工作台`,
      { confirmButtonText: `确认${action}`, cancelButtonText: '取消', type: replace ? 'warning' : 'info' },
    ).catch(() => null)
    if (!ok) return
    if (workbenchHint.value || form.boosterChannelId.trim() !== channelId || current?.publishedAt !== workbench.value?.publishedAt) {
      ElMessage.warning('频道设置或工作台已变更，请重新确认')
      return
    }
    const result = await kookApi.publishWorkbench(channelId, replace)
    // 丢弃发布前发出的轮询响应，避免按钮短暂退回“发布”。
    statusRevision++
    if (status.value.boosterChannelId === channelId) status.value.workbench = result
    const message = result.created ? '打手工作台已发布' : '打手工作台已更新'
    if (result.pinned) ElMessage.success(message + '并置顶')
    else ElMessage.warning(message + '，可在 KOOK 里手动置顶，不影响使用')
  } catch {
    // 请求层已提示。
  } finally {
    publishing.value = ''
  }
}

async function saveWelcome(reload = false) {
  if (!reload && !validId(form.welcomeGuildId)) {
    ElMessage.warning('欢迎服务器 ID 只能是数字')
    return
  }
  if (!reload && !validId(form.welcomeChannelId)) {
    ElMessage.warning('欢迎频道 ID 只能是数字')
    return
  }
  const s = await submitWelcome(reload)
  if (!s) return
  emit('saved', s)
  if (!reload) ElMessage.success('新人欢迎设置已保存')
  load()
}

async function test() {
  testing.value = true
  try {
    await kookApi.test()
    ElMessage.success('正在发送频道测试卡片，几秒后刷新状态')
    window.setTimeout(load, 3000)
  } catch {
    // 请求层已提示。
  } finally {
    testing.value = false
  }
}

async function resetWelcome() {
  const ok = await ElMessageBox.confirm(
    '将欢迎文案和配图恢复为默认模板？（恢复后需点「保存欢迎设置」才会生效）',
    '恢复默认模板',
    { confirmButtonText: '恢复默认', cancelButtonText: '取消', type: 'warning' },
  ).catch(() => null)
  if (!ok) return
  form.welcomeContent = DEFAULT_WELCOME_CONTENT
  form.welcomeImage = DEFAULT_WELCOME_IMAGE
}

async function resetGreetingLines() {
  const ok = await ElMessageBox.confirm(
    `将频道随机欢迎语恢复为默认预设的 ${DEFAULT_WELCOME_CHANNEL_LINES.length} 句？（恢复后需点「保存欢迎设置」才会生效）`,
    '恢复默认欢迎语',
    { confirmButtonText: '恢复默认', cancelButtonText: '取消', type: 'warning' },
  ).catch(() => null)
  if (!ok) return
  form.welcomeChannelLines = [...DEFAULT_WELCOME_CHANNEL_LINES]
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function pickImage() {
  imagePicker.value?.click()
}

async function onPickImage(event) {
  const file = event.target.files?.[0]
  if (!file) return
  try {
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      ElMessage.warning('请选择 JPG、PNG、WebP 或 GIF 格式的图片')
      return
    }
    if (file.size > 8 * 1024 * 1024) {
      ElMessage.warning('图片大小不能超过 8MB')
      return
    }
    uploadingImage.value = true
    const dataUrl = await readAsDataUrl(file)
    const { url } = await kookApi.uploadAsset(dataUrl)
    form.welcomeImage = url
    ElMessage.success('图片已上传到 KOOK 图床，确认右侧预览无误后请点「保存欢迎私信设置」')
  } catch {
    // 请求层已提示。
  } finally {
    uploadingImage.value = false
    event.target.value = ''
  }
}

async function testWelcome(channel = false) {
  const prefix = welcomeDirty.value ? '提示：当前有尚未保存的修改，测试将按上次已保存的内容发送。\n\n' : ''
  const where = channelDisplayName('welcome') ? `# ${channelDisplayName('welcome')}` : `频道 ${form.welcomeChannelId}`
  const res = await ElMessageBox.prompt(
    prefix + (channel
      ? `会在欢迎频道（${where}）公开发一条测试欢迎，频道里所有人都能看到。填写要 @ 的 KOOK 用户 ID（纯数字）；留空则 @ 你当前账号绑定的 KOOK。`
      : '填写接收测试私信的 KOOK 用户 ID（纯数字）；留空则发送到你当前账号绑定的 KOOK。'),
    channel ? '在欢迎频道发送测试' : '发送欢迎测试私信',
    {
      inputPlaceholder: '留空发给当前管理员绑定的 KOOK',
      inputPattern: /^(\d{1,20})?$/,
      inputErrorMessage: 'KOOK 用户 ID 应为 1 ~ 20 位数字',
      confirmButtonText: '发送',
      cancelButtonText: '取消',
    },
  ).catch(() => null)
  if (!res) return
  testingWelcome.value = true
  try {
    await kookApi.testWelcome(res.value.trim(), channel)
    ElMessage.success(channel ? '正在欢迎频道发送测试，几秒后刷新状态' : '正在发送欢迎测试私信，几秒后刷新状态')
    welcomeCooldown.value = 5
    window.clearInterval(cooldownTimer)
    cooldownTimer = window.setInterval(() => {
      if (welcomeCooldown.value <= 1) {
        welcomeCooldown.value = 0
        window.clearInterval(cooldownTimer)
      } else {
        welcomeCooldown.value -= 1
      }
    }, 1000)
    window.setTimeout(load, 3000)
  } catch {
    // 请求层已提示。
  } finally {
    testingWelcome.value = false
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
    <h3 class="panel-title">KOOK 机器人 <span class="extra muted">派单通知、欢迎私信、身份同步、个人战报和经营报告共用一个机器人</span></h3>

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
        <b class="num">{{ totalQueued }}</b>
      </div>
      <div class="cell" :class="{ alert: totalFailed }">
        <span class="label">失败</span>
        <b class="num">{{ totalFailed }}</b>
      </div>
      <el-button v-if="totalFailed || status.paused" size="small" class="retry" @click="retry">重试</el-button>
    </div>
    <div v-if="status && !status.tokenConfigured" class="hint">
      {{ status.tokenError || '把机器人令牌保存到本店数据目录下的 kook.token 文件，然后重启服务。令牌不经过网页，也不会写进数据库或备份。' }}
    </div>
    <div v-if="status?.paused" class="error">已暂停发送：{{ status.paused }}</div>
    <div v-else-if="status?.lastError" class="hint">最近一次错误：{{ status.lastError }}</div>

    <!-- 一、派单频道通知 -->
    <div class="section-box">
      <div class="section-head">
        <h4>一、派单频道通知</h4>
        <span class="muted">新预约提醒客服，开放报名和派单通知打手，员工可直接在卡片上点按钮操作</span>
      </div>
      <el-form label-width="130px" class="form" :disabled="savingDispatch">
        <el-form-item label="开启派单通知">
          <el-switch v-model="form.enabled" />
          <div class="hint">关闭后不再往频道发新卡片，已发出卡片上的按钮也会停用，点击时提示员工打开网页处理。</div>
        </el-form-item>
        <el-form-item v-if="status?.tokenConfigured" label="KOOK 服务器">
          <div class="channel-row">
            <el-select
              v-if="channelData.guilds.length > 1"
              v-model="selectedGuildId"
              placeholder="选择服务器"
              style="width: 240px"
              :disabled="loadingChannels"
              @change="(g) => loadChannels({ guildId: g })"
            >
              <el-option v-for="g in channelData.guilds" :key="g.id" :label="g.name" :value="g.id" />
            </el-select>
            <span v-else-if="channelData.guildName" class="guild-name">{{ channelData.guildName }}</span>
            <span v-else class="muted small">{{ loadingChannels ? '正在读取服务器和频道…' : '可点击右侧刷新频道列表，或直接输入数字频道 ID' }}</span>
            <el-button size="small" :icon="Refresh" :loading="loadingChannels" @click="loadChannels()">刷新频道</el-button>
          </div>
        </el-form-item>
        <el-form-item label="客服频道">
          <div class="channel-row">
            <el-select
              :model-value="form.csChannelId"
              filterable
              allow-create
              default-first-option
              clearable
              placeholder="选择 KOOK 文字频道，或直接输入数字 ID（新预约卡片发到这里）"
              style="width: 340px"
              no-data-text="暂无文字频道，可直接输入数字 ID"
              @change="(v) => onChannelChange('cs', v)"
            >
              <el-option v-for="c in channelOptionsFor('cs')" :key="c.id" :label="channelOptionLabel(c)" :value="c.id">
                <div class="chan-opt">
                  <span><template v-if="c.parentName">{{ c.parentName }} / </template>{{ c.customOnly ? c.id : `# ${c.name}` }}</span>
                  <span class="chan-opt-id">{{ c.customOnly ? '自定义' : c.id }}</span>
                </div>
              </el-option>
            </el-select>
            <el-button
              :disabled="!status?.tokenConfigured || !/^\d{1,20}$/.test(form.csChannelId.trim())"
              @click="openChannelMembers('cs')"
            >
              KOOK 人员管理
            </el-button>
          </div>
          <div v-if="form.csChannelId.trim()" class="hint">
            <template v-if="channelDisplayName('cs')">
              当前频道：<b># {{ channelDisplayName('cs') }}</b> · ID：<code>{{ form.csChannelId.trim() }}</code>
              <template v-if="findChannelInfo(form.csChannelId)"> · {{ findChannelInfo(form.csChannelId).isPrivate ? '私密频道' : '公开频道' }}</template>
            </template>
            <template v-else>
              ID：<code>{{ form.csChannelId.trim() }}</code>（暂未在 KOOK 查到频道名称，可点「刷新频道」）
            </template>
          </div>
        </el-form-item>
        <el-form-item label="打手频道">
          <div class="channel-row">
            <el-select
              :model-value="form.boosterChannelId"
              filterable
              allow-create
              default-first-option
              clearable
              placeholder="选择 KOOK 文字频道，或直接输入数字 ID（报名/派单卡片发到这里）"
              style="width: 340px"
              no-data-text="暂无文字频道，可直接输入数字 ID"
              @change="(v) => onChannelChange('booster', v)"
            >
              <el-option v-for="c in channelOptionsFor('booster')" :key="c.id" :label="channelOptionLabel(c)" :value="c.id">
                <div class="chan-opt">
                  <span><template v-if="c.parentName">{{ c.parentName }} / </template>{{ c.customOnly ? c.id : `# ${c.name}` }}</span>
                  <span class="chan-opt-id">{{ c.customOnly ? '自定义' : c.id }}</span>
                </div>
              </el-option>
            </el-select>
            <el-button
              :disabled="!status?.tokenConfigured || !/^\d{1,20}$/.test(form.boosterChannelId.trim())"
              @click="openChannelMembers('booster')"
            >
              KOOK 人员管理
            </el-button>
          </div>
          <div v-if="form.boosterChannelId.trim()" class="hint">
            <template v-if="channelDisplayName('booster')">
              当前频道：<b># {{ channelDisplayName('booster') }}</b> · ID：<code>{{ form.boosterChannelId.trim() }}</code>
              <template v-if="findChannelInfo(form.boosterChannelId)"> · {{ findChannelInfo(form.boosterChannelId).isPrivate ? '私密频道' : '公开频道' }}</template>
            </template>
            <template v-else>
              ID：<code>{{ form.boosterChannelId.trim() }}</code>（暂未在 KOOK 查到频道名称，可点「刷新频道」）
            </template>
          </div>
        </el-form-item>
        <el-form-item label="@全体成员">
          <el-switch v-model="form.mentionAll" />
          <div class="hint">买家没有指定足够人数时 @全体成员。机器人需要在打手频道有「提及@全体成员」权限。</div>
        </el-form-item>
        <el-form-item>
          <KookSettingsConflict v-if="dispatchConflict" :loading="savingDispatch" @reload="saveDispatch(true)" />
          <div class="btn-row">
            <el-button type="primary" :loading="savingDispatch" :disabled="!!publishing" @click="saveDispatch()">保存派单通知设置</el-button>
            <el-button :loading="testing" :disabled="!status?.tokenConfigured" @click="test">发送频道测试卡片</el-button>
          </div>
          <div class="hint">「发送频道测试卡片」会往上面的客服、打手频道各发一张带「点我测试」按钮的卡片，用于验证频道权限和员工点击绑定回复。</div>
          <div v-if="status?.lastTest" :class="status.lastTest.ok ? 'hint' : 'error'">
            频道卡片测试（{{ time(status.lastTest.at) }}）：{{ status.lastTest.message }}
          </div>
        </el-form-item>
        <el-form-item label="打手工作台">
          <div class="btn-row workbench-row">
            <el-button
              type="primary" plain
              :loading="publishing === 'publish'"
              :disabled="!!workbenchHint || savingDispatch || !!publishing"
              @click="publishWorkbench()"
            >{{ workbench ? '更新打手工作台' : '发布打手工作台' }}</el-button>
            <template v-if="workbench">
              <span class="pill dot" :class="workbench.pinned ? 'good' : 'warn'">{{ workbench.pinned ? '已置顶' : '未自动置顶' }}</span>
              <span class="muted small">{{ time(workbench.publishedAt) }} 发布</span>
              <el-button
                link type="primary"
                :loading="publishing === 'replace'"
                :disabled="!!workbenchHint || savingDispatch || !!publishing"
                @click="publishWorkbench(true)"
              >原卡已删除，补发</el-button>
            </template>
          </div>
          <div class="hint">打手频道共用一张卡，可切换接单状态、查看订单、收入、业绩和固排。点击结果仅本人可见。</div>
          <div v-if="workbenchHint" class="hint">{{ workbenchHint }}</div>
          <div v-else-if="workbench && !workbench.pinned" class="hint">卡片可正常使用。请有权限的管理员在 KOOK 里手动置顶。</div>
        </el-form-item>
      </el-form>
      <div class="hint">员工需要在「员工与打手」里由管理员绑定 KOOK 账号，才会被 @ 到，也才能在卡片上操作。</div>
    </div>

    <!-- 二、新人进服欢迎私信 -->
    <div class="section-box">
      <div class="section-head">
        <h4>二、新人进服欢迎</h4>
        <span class="muted">新用户加入指定服务器时，自动私信发一条欢迎卡片，也可以同时在欢迎频道 @ 新人发一条（可独立开启，不依赖派单通知）</span>
      </div>
      <el-form label-width="130px" class="form" :disabled="savingWelcome">
        <el-form-item label="开启新人欢迎私信">
          <el-switch v-model="form.welcomeEnabled" />
          <div class="hint">同一用户退服重进或服务重启都不会重复发送；请只在正式运行的一台机器上开启。</div>
        </el-form-item>
        <el-form-item label="欢迎服务器 ID">
          <el-input v-model="form.welcomeGuildId" placeholder="必须明确填写服务器 ID" maxlength="20" style="width: 260px" />
          <div class="hint">为避免测试机与正式机对同一服务器重复发送，不自动沿用成员同步服务器。</div>
        </el-form-item>
        <el-form-item label="同时在频道欢迎">
          <el-switch v-model="form.welcomeChannelEnabled" />
          <div class="hint">新人进服时，私信之后再在欢迎频道发一条同样内容的欢迎，开头 @ 这位新人。和私信一样每人只发一次；私信被拒收也照样在频道欢迎。需要先开启上面的欢迎私信。</div>
        </el-form-item>
        <el-form-item v-if="form.welcomeChannelEnabled" label="欢迎频道">
          <el-select
            :model-value="form.welcomeChannelId"
            filterable
            allow-create
            default-first-option
            clearable
            placeholder="选择 KOOK 文字频道，或直接输入数字 ID"
            style="width: 340px"
            no-data-text="暂无文字频道，可直接输入数字 ID"
            @change="(v) => onChannelChange('welcome', v)"
          >
            <el-option v-for="c in channelOptionsFor('welcome')" :key="c.id" :label="channelOptionLabel(c)" :value="c.id">
              <div class="chan-opt">
                <span><template v-if="c.parentName">{{ c.parentName }} / </template>{{ c.customOnly ? c.id : `# ${c.name}` }}</span>
                <span class="chan-opt-id">{{ c.customOnly ? '自定义' : c.id }}</span>
              </div>
            </el-option>
          </el-select>
          <div v-if="form.welcomeChannelId.trim()" class="hint">
            <template v-if="channelDisplayName('welcome')">
              当前频道：<b># {{ channelDisplayName('welcome') }}</b> · ID：<code>{{ form.welcomeChannelId.trim() }}</code>
            </template>
            <template v-else>
              ID：<code>{{ form.welcomeChannelId.trim() }}</code>（暂未在 KOOK 查到频道名称，可在上方「派单频道通知」里点「刷新频道」）
            </template>
          </div>
          <div class="hint">机器人在这个频道需要有“发送文字消息”的权限。</div>
        </el-form-item>
        <el-form-item v-if="form.welcomeChannelEnabled" label="频道随机欢迎语">
          <el-input
            v-model="greetingText"
            type="textarea"
            :autosize="{ minRows: 4, maxRows: 12 }"
            placeholder="一行一句，例如：欢迎 {user} 来到玩神电竞！"
          />
          <div class="hint">
            每位新人随机抽一句放在频道欢迎卡片的第一行，<code>{user}</code> 是 @ 新人的位置；没写 <code>{user}</code> 的句子会把 @ 放在开头。
            按普通文字发送，最多 300 句、每句不超过 100 字；清空则第一行只 @ 新人。私信不带欢迎语。
            当前 <b>{{ greetingLines.length }}</b> 句。
            <el-button v-if="!isDefaultGreetings" link type="primary" @click="resetGreetingLines">恢复默认预设（{{ DEFAULT_WELCOME_CHANNEL_LINES.length }} 句）</el-button>
          </div>
        </el-form-item>

        <div class="welcome-layout">
          <div class="welcome-editor">
            <el-form-item label="欢迎文案">
              <KookWelcomeEditor
                v-model="form.welcomeContent"
                :guild-id="form.welcomeGuildId.trim() || form.guildId"
                @reset="resetWelcome"
              />
            </el-form-item>
            <el-form-item label="配图链接（选填）">
              <div class="image-row">
                <el-input v-model="form.welcomeImage" placeholder="https://img.kookapp.cn/..." maxlength="500" />
                <el-button :loading="uploadingImage" :disabled="!status?.tokenConfigured" @click="pickImage">本地上传图片</el-button>
                <input ref="imagePicker" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onPickImage">
              </div>
              <div class="hint">支持直接上传本地图片（自动传至 KOOK 图床并回填链接），或粘贴 <code>img.kookapp.cn</code> 链接；留空则只发文字。</div>
            </el-form-item>
          </div>
          <KookWelcomePreview
            :content="form.welcomeContent"
            :image="form.welcomeImage"
            :dirty="welcomeDirty"
            :bot-name="botProfile?.username || ''"
            :bot-avatar="botProfile?.avatar || ''"
            :channel-name="form.welcomeChannelEnabled ? (channelDisplayName('welcome') || '欢迎频道') : ''"
            :greetings="greetingLines"
          />
        </div>

        <el-form-item v-if="status?.welcome" label="欢迎发送统计">
          <div class="welcome-meta">
            <span>待发 <b>{{ status.welcome.pending }}</b> · 已发 <b>{{ status.welcome.sent }}</b> · 拒收 <b>{{ status.welcome.blocked }}</b> · 失败 <b :class="{ warn: status.welcome.failed }">{{ status.welcome.failed }}</b></span>
            <el-button link type="primary" @click="welcomeRecordsOpen = true">查看记录</el-button>
            <div v-if="status.welcome.lastError" class="error">{{ status.welcome.lastError }}</div>
            <div v-if="status.welcome.channelLastError" class="error">频道欢迎最近一次失败：{{ status.welcome.channelLastError }}</div>
            <div v-else-if="status.welcome.channelLastSentAt" class="hint">频道欢迎最近一次发送：{{ time(status.welcome.channelLastSentAt) }}</div>
          </div>
        </el-form-item>

        <el-form-item>
          <KookSettingsConflict v-if="welcomeConflict" :loading="savingWelcome" @reload="saveWelcome(true)" />
          <div class="btn-row">
            <el-button type="primary" :loading="savingWelcome" @click="saveWelcome()">保存欢迎设置</el-button>
            <el-button :loading="testingWelcome" :disabled="!status?.tokenConfigured || welcomeCooldown > 0" @click="testWelcome(false)">
              {{ welcomeCooldown > 0 ? `发送欢迎测试私信 (${welcomeCooldown}s)` : '发送欢迎测试私信' }}
            </el-button>
            <el-button
              v-if="status?.welcome?.channelEnabled"
              :loading="testingWelcome"
              :disabled="!status?.tokenConfigured || welcomeCooldown > 0"
              @click="testWelcome(true)"
            >
              在欢迎频道测试
            </el-button>
          </div>
          <div class="hint">测试私信只发给指定的 KOOK 用户；频道测试会在已保存的欢迎频道公开发一条并 @ 指定用户。两种测试都不占用真实进服的去重名额。</div>
          <div v-if="status?.welcome?.lastTest" :class="status.welcome.lastTest.ok ? 'hint' : 'error'">
            欢迎测试（{{ time(status.welcome.lastTest.at) }}）：{{ status.welcome.lastTest.message }}
          </div>
        </el-form-item>
      </el-form>
    </div>

    <!-- 三、VIP 头衔与人员权限自动同步 -->
    <KookRoleSyncSection
      :initial="props.initial"
      :status="status"
      :shop-name="props.shopName"
      :bot-profile="botProfile"
      @saved="emit('saved', $event)"
      @reload="load"
      @bot="(b) => { if (!botProfile) botProfile = b }"
    />

    <div class="section-box">
      <div class="section-head">
        <h4>四、战报与经营报告</h4>
        <span class="muted">按北京时间发送，日报为每天 24:00，周报为周日 24:00（周一至周日）。两项都开时周日晚发两份。</span>
      </div>
      <KookReportSettings :initial="initial" :reports="status?.reports" @saved="onReportsSaved" />
    </div>

    <KookWelcomeRecordsDialog v-model="welcomeRecordsOpen" />
    <KookChannelMembersDialog
      v-model="membersDialog.open"
      :channel-id="membersDialog.channelId"
      :channel-name="membersDialog.channelName"
      :kind="membersDialog.kind"
      @updated="onDialogUpdated"
    />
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

.section-box {
  margin-top: 16px;
  padding: 16px 16px 6px;
  border: 1px solid var(--line-soft, #e5e6eb);
  border-radius: 10px;
  background: var(--fill-soft, #fafbfc);
}
.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line-soft, #ebeef5);
}
.section-head h4 { margin: 0; font-size: 14px; font-weight: 600; color: var(--text-1); }
.section-head span { font-size: 12px; }

.hint { margin: 4px 0; font-size: 12px; color: var(--text-3, #86909c); width: 100%; }
.error { margin: 4px 0; padding: 6px 10px; font-size: 12px; color: var(--bad); background: var(--bad-tint); border-radius: 6px; width: 100%; }
.form { margin-top: 8px; }
.btn-row { display: flex; flex-wrap: wrap; gap: 10px; width: 100%; }
.btn-row .el-button { margin-left: 0; }
.workbench-row { align-items: center; }
.workbench-row .small { font-size: 12px; }
.channel-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  width: 100%;
}
.guild-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.chan-opt {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}
.chan-opt-id {
  font-size: 11px;
  color: var(--text-3, #86909c);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.welcome-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 390px;
  gap: 16px;
  align-items: start;
  margin-bottom: 12px;
}
.welcome-editor { min-width: 0; }
.image-row {
  display: flex;
  gap: 8px;
  width: 100%;
  align-items: center;
}
.image-row .el-input { flex: 1; min-width: 0; }
.welcome-meta { width: 100%; font-size: 13px; color: var(--text-2, #4e5969); }
.welcome-meta .el-button { margin-left: 10px; vertical-align: baseline; }
.warn { color: var(--bad, #f53f3f); }

@media (max-width: 760px) {
  .state { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 1100px) {
  .welcome-layout { grid-template-columns: 1fr; }
}
</style>
