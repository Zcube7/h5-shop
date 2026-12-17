<script setup>
// 仅本机真实版。机器人令牌只放在服务端数据目录，这里只显示是否已配置。
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { DEFAULT_WELCOME_CONTENT, DEFAULT_WELCOME_IMAGE } from '@/mock/seed.js'
import { kookApi, settingsApi } from '../api'
import KookWelcomeEditor from './KookWelcomeEditor.vue'
import KookWelcomePreview from './KookWelcomePreview.vue'

const props = defineProps({ initial: { type: Object, required: true } })
const emit = defineEmits(['saved'])

const form = reactive({
  enabled: false, csChannelId: '', boosterChannelId: '', mentionAll: true, guildId: '',
  welcomeEnabled: false, welcomeGuildId: '', welcomeContent: '', welcomeImage: '',
  ...props.initial,
})
const savedWelcome = reactive({
  content: props.initial?.welcomeContent || '',
  image: props.initial?.welcomeImage || '',
})
const welcomeDirty = computed(() =>
  form.welcomeContent !== savedWelcome.content || form.welcomeImage.trim() !== savedWelcome.image,
)

const imagePicker = ref(null)
const status = ref(null)
const savingDispatch = ref(false)
const savingWelcome = ref(false)
const testing = ref(false)
const testingWelcome = ref(false)
const uploadingImage = ref(false)
const welcomeCooldown = ref(0)
let timer = 0
let cooldownTimer = 0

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
onUnmounted(() => {
  window.clearInterval(timer)
  window.clearInterval(cooldownTimer)
})

const validId = (v) => !v || /^\d{1,20}$/.test(v.trim())

async function saveDispatch() {
  if (!validId(form.csChannelId) || !validId(form.boosterChannelId)) {
    ElMessage.warning('频道 ID 只能是数字')
    return
  }
  savingDispatch.value = true
  try {
    const s = await settingsApi.save({
      kook: {
        enabled: form.enabled,
        csChannelId: form.csChannelId.trim(),
        boosterChannelId: form.boosterChannelId.trim(),
        mentionAll: form.mentionAll,
      },
    })
    Object.assign(form, s.kook)
    emit('saved', s)
    ElMessage.success('派单频道通知设置已保存')
    load()
  } catch {
    // 请求层已提示。
  } finally {
    savingDispatch.value = false
  }
}

async function saveWelcome() {
  if (!validId(form.welcomeGuildId)) {
    ElMessage.warning('欢迎服务器 ID 只能是数字')
    return
  }
  savingWelcome.value = true
  try {
    const s = await settingsApi.save({
      kook: {
        welcomeEnabled: form.welcomeEnabled,
        welcomeGuildId: form.welcomeGuildId.trim(),
        welcomeContent: form.welcomeContent,
        welcomeImage: form.welcomeImage.trim(),
      },
    })
    Object.assign(form, s.kook)
    savedWelcome.content = form.welcomeContent || ''
    savedWelcome.image = form.welcomeImage || ''
    emit('saved', s)
    ElMessage.success('新人欢迎私信设置已保存')
    load()
  } catch {
    // 请求层已提示。
  } finally {
    savingWelcome.value = false
  }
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
    '将欢迎文案和配图恢复为默认模板？（恢复后需点「保存欢迎私信设置」才会生效）',
    '恢复默认模板',
    { confirmButtonText: '恢复默认', cancelButtonText: '取消', type: 'warning' },
  ).catch(() => null)
  if (!ok) return
  form.welcomeContent = DEFAULT_WELCOME_CONTENT
  form.welcomeImage = DEFAULT_WELCOME_IMAGE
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

async function testWelcome() {
  const prefix = welcomeDirty.value ? '提示：当前有尚未保存的修改，测试将按上次已保存的内容发送。\n\n' : ''
  const res = await ElMessageBox.prompt(
    prefix + '填写接收测试私信的 KOOK 用户 ID（纯数字）；留空则发送到你当前账号绑定的 KOOK。',
    '发送欢迎测试私信',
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
    await kookApi.testWelcome(res.value.trim())
    ElMessage.success('正在发送欢迎测试私信，几秒后刷新状态')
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
    <h3 class="panel-title">KOOK 机器人 <span class="extra muted">同一个机器人令牌即可同时负责派单频道通知和新人欢迎私信</span></h3>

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

    <!-- 一、派单频道通知 -->
    <div class="section-box">
      <div class="section-head">
        <h4>一、派单频道通知</h4>
        <span class="muted">新预约提醒客服，开放报名和派单通知打手，员工可直接在卡片上点按钮操作</span>
      </div>
      <el-form label-width="130px" class="form">
        <el-form-item label="开启派单通知">
          <el-switch v-model="form.enabled" />
          <div class="hint">关闭后不再往频道发新卡片，已发出卡片上的按钮也会停用，点击时提示员工打开网页处理。</div>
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
          <div class="btn-row">
            <el-button type="primary" :loading="savingDispatch" @click="saveDispatch">保存派单通知设置</el-button>
            <el-button :loading="testing" :disabled="!status?.tokenConfigured" @click="test">发送频道测试卡片</el-button>
          </div>
          <div class="hint">「发送频道测试卡片」会往上面的客服、打手频道各发一张带「点我测试」按钮的卡片，用于验证频道权限和员工点击绑定回复。</div>
          <div v-if="status?.lastTest" :class="status.lastTest.ok ? 'hint' : 'error'">
            频道卡片测试（{{ time(status.lastTest.at) }}）：{{ status.lastTest.message }}
          </div>
        </el-form-item>
      </el-form>
      <div class="hint">员工需要在「员工与打手」里由管理员绑定 KOOK 账号，才会被 @ 到，也才能在卡片上操作。</div>
    </div>

    <!-- 二、新人进服欢迎私信 -->
    <div class="section-box">
      <div class="section-head">
        <h4>二、新人进服欢迎私信</h4>
        <span class="muted">新用户加入指定服务器时，自动私信发送一条欢迎卡片（可独立开启，不依赖派单通知）</span>
      </div>
      <el-form label-width="130px" class="form">
        <el-form-item label="开启新人欢迎私信">
          <el-switch v-model="form.welcomeEnabled" />
          <div class="hint">同一用户退服重进或服务重启都不会重复发送；请只在正式运行的一台机器上开启。</div>
        </el-form-item>
        <el-form-item label="欢迎服务器 ID">
          <el-input v-model="form.welcomeGuildId" placeholder="必须明确填写服务器 ID" maxlength="20" style="width: 260px" />
          <div class="hint">为避免测试机与正式机对同一服务器重复发送，不自动沿用成员同步服务器。</div>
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
          <KookWelcomePreview :content="form.welcomeContent" :image="form.welcomeImage" :dirty="welcomeDirty" />
        </div>

        <el-form-item v-if="status?.welcome" label="欢迎发送统计">
          <div class="welcome-meta">
            <span>待发 <b>{{ status.welcome.pending }}</b> · 已发 <b>{{ status.welcome.sent }}</b> · 拒收 <b>{{ status.welcome.blocked }}</b> · 失败 <b :class="{ warn: status.welcome.failed }">{{ status.welcome.failed }}</b></span>
            <div v-if="status.welcome.lastError" class="error">{{ status.welcome.lastError }}</div>
          </div>
        </el-form-item>

        <el-form-item>
          <div class="btn-row">
            <el-button type="primary" :loading="savingWelcome" @click="saveWelcome">保存欢迎私信设置</el-button>
            <el-button :loading="testingWelcome" :disabled="!status?.tokenConfigured || welcomeCooldown > 0" @click="testWelcome">
              {{ welcomeCooldown > 0 ? `发送欢迎测试私信 (${welcomeCooldown}s)` : '发送欢迎测试私信' }}
            </el-button>
          </div>
          <div class="hint">「发送欢迎测试私信」会直接私信发一条给指定的 KOOK 用户预览效果，不会占用真实进服的去重名额。</div>
          <div v-if="status?.welcome?.lastTest" :class="status.welcome.lastTest.ok ? 'hint' : 'error'">
            欢迎私信测试（{{ time(status.welcome.lastTest.at) }}）：{{ status.welcome.lastTest.message }}
          </div>
        </el-form-item>
      </el-form>
    </div>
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
.warn { color: var(--bad, #f53f3f); }

@media (max-width: 760px) {
  .state { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 1100px) {
  .welcome-layout { grid-template-columns: 1fr; }
}
</style>
