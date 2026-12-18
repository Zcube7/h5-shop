<script setup>
// 三、VIP 头衔与人员权限自动同步（仅管理员，本机真实版）。
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { MagicStick, Refresh } from '@element-plus/icons-vue'
import { BOOSTER_RANKS } from '@/constants/staff'
import { VIP_NAMES } from '@/constants/vip'
import {
  DEFAULT_BOOSTER_CARD_CONTENT,
  DEFAULT_VIP_CARD_CONTENT,
  EMPTY_BOOSTER_ROLE_IDS,
  EMPTY_VIP_ROLE_IDS,
} from '@/mock/seed.js'
import { renderBoosterUpgradeText, renderVipUpgradeText } from '@/utils/kookUpgradeCard.js'
import { kookApi, settingsApi } from '../api'
import KookRoleRecordsDialog from './KookRoleRecordsDialog.vue'
import KookWelcomePreview from './KookWelcomePreview.vue'
import RankTag from './RankTag.vue'
import VipTag from './VipTag.vue'

const props = defineProps({
  initial: { type: Object, required: true },
  status: { type: Object, default: null },
  shopName: { type: String, default: '玩神电竞' },
  botProfile: { type: Object, default: null },
})
const emit = defineEmits(['saved', 'reload', 'bot'])

const VIP_LEVELS = [1, 2, 3, 4, 5, 6, 0]

const form = reactive({
  roleSyncEnabled: Boolean(props.initial?.roleSyncEnabled),
  roleGuildId: String(props.initial?.roleGuildId || ''),
  vipRoleIds: { ...EMPTY_VIP_ROLE_IDS, ...(props.initial?.vipRoleIds || {}) },
  boosterRoleIds: { ...EMPTY_BOOSTER_ROLE_IDS, ...(props.initial?.boosterRoleIds || {}) },
  csRoleId: String(props.initial?.csRoleId || ''),
  extraStaffRoleIds: Array.isArray(props.initial?.extraStaffRoleIds) ? [...props.initial.extraStaffRoleIds] : [],
  vipCardEnabled: props.initial?.vipCardEnabled !== false,
  vipCardContent: props.initial?.vipCardContent ?? DEFAULT_VIP_CARD_CONTENT,
  vipCardImage: String(props.initial?.vipCardImage || ''),
  boosterCardEnabled: props.initial?.boosterCardEnabled !== false,
  boosterCardContent: props.initial?.boosterCardContent ?? DEFAULT_BOOSTER_CARD_CONTENT,
  boosterCardImage: String(props.initial?.boosterCardImage || ''),
})

const savedCards = reactive({
  vipContent: form.vipCardContent,
  vipImage: form.vipCardImage.trim(),
  boosterContent: form.boosterCardContent,
  boosterImage: form.boosterCardImage.trim(),
})

const cardTab = ref('vip')
const cardDirty = computed(() =>
  cardTab.value === 'vip'
    ? form.vipCardContent !== savedCards.vipContent || form.vipCardImage.trim() !== savedCards.vipImage
    : form.boosterCardContent !== savedCards.boosterContent || form.boosterCardImage.trim() !== savedCards.boosterImage,
)

const loadingRoles = ref(false)
const rolesLoaded = ref(false)
const roleData = ref({ guilds: [], guildId: '', guildName: '', roles: [] })
const saving = ref(false)
const testingCard = ref(false)
const cardCooldown = ref(0)
const uploadingCardImage = ref(false)
const cardImagePicker = ref(null)
const recordsOpen = ref(false)
let cooldownTimer = 0

onUnmounted(() => window.clearInterval(cooldownTimer))

const time = (at) => new Date(at).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' })
const roleColorHex = (c) => (Number(c) > 0 ? '#' + Number(c).toString(16).padStart(6, '0') : '#94a3b8')
const roleById = computed(() => new Map(roleData.value.roles.map((r) => [r.id, r])))

function roleOptionsFor(currentValue) {
  const cur = String(currentValue || '').trim()
  const list = roleData.value.roles
  if (!cur || list.some((r) => r.id === cur)) return list
  return [{ id: cur, name: cur, color: 0, customOnly: true }, ...list]
}

const extraRoleOptions = computed(() => {
  const list = roleData.value.roles
  const known = new Set(list.map((r) => r.id))
  const extras = (form.extraStaffRoleIds || [])
    .map((id) => String(id || '').trim())
    .filter((id) => id && !known.has(id))
    .map((id) => ({ id, name: id, color: 0, customOnly: true }))
  return [...extras, ...list]
})

function roleOptionLabel(r) {
  return r.customOnly ? `${r.id}（自定义角色 ID）` : `${r.name}（${r.id}）`
}

async function loadRoles(targetGuildId = form.roleGuildId) {
  if (!props.status?.tokenConfigured) return
  const gid = String(targetGuildId || '').trim()
  if (gid && !/^\d{1,20}$/.test(gid)) return
  loadingRoles.value = true
  try {
    const res = await kookApi.roles(gid)
    if (!res) return
    roleData.value = {
      guilds: res.guilds || [],
      guildId: res.guildId || '',
      guildName: res.guildName || '',
      roles: res.roles || [],
    }
    if (!form.roleGuildId && res.guildId) form.roleGuildId = res.guildId
    if (res.bot) emit('bot', res.bot)
  } catch {
    // 静默拉取失败不打断手动输入角色 ID。
  } finally {
    loadingRoles.value = false
  }
}

watch(
  () => props.status?.tokenConfigured,
  (ok) => {
    if (ok && !rolesLoaded.value) {
      rolesLoaded.value = true
      loadRoles()
    }
  },
  { immediate: true },
)

function onGuildChange(val) {
  const gid = String(val ?? '').trim()
  form.roleGuildId = gid
  if (/^\d{1,20}$/.test(gid)) loadRoles(gid)
}

function autoMatchRoles() {
  const list = roleData.value.roles
  if (!list.length) {
    ElMessage.warning('当前尚未读取到服务器角色，请先选择服务器并点击「刷新角色」')
    return
  }
  let matched = 0
  const extraSet = new Set(form.extraStaffRoleIds)
  for (const r of list) {
    const s = r.suggested
    if (!s) continue
    if (s.group === 'vip' && s.level >= 0 && s.level <= 6) {
      if (form.vipRoleIds[s.level] !== r.id) matched += 1
      form.vipRoleIds[s.level] = r.id
    } else if (s.group === 'booster' && BOOSTER_RANKS.includes(s.rank)) {
      if (form.boosterRoleIds[s.rank] !== r.id) matched += 1
      form.boosterRoleIds[s.rank] = r.id
    } else if (s.group === 'cs') {
      if (!form.csRoleId) {
        form.csRoleId = r.id
        matched += 1
      } else if (form.csRoleId !== r.id && !extraSet.has(r.id)) {
        extraSet.add(r.id)
        matched += 1
      }
    } else if (s.group === 'extraStaff' && r.id !== form.csRoleId && !extraSet.has(r.id)) {
      extraSet.add(r.id)
      matched += 1
    }
  }
  form.extraStaffRoleIds = [...extraSet].slice(0, 10)
  if (matched > 0) {
    ElMessage.success(`已按角色名称自动匹配 ${matched} 项映射，请核对后点击下方「保存身份与权限设置」`)
  } else {
    ElMessage.info('没有发现新的可匹配角色名称，你也可以在下拉框中手动选择或输入角色 ID')
  }
}

const previewContent = computed(() => {
  if (cardTab.value === 'vip') {
    const sampleRoleId = form.vipRoleIds[3] || Object.values(form.vipRoleIds).find(Boolean) || ''
    const roleName = roleById.value.get(sampleRoleId)?.name || '𝒗3'
    return renderVipUpgradeText(form.vipCardContent, {
      name: '示例老板',
      shopName: props.shopName || '玩神电竞',
      levelNum: 3,
      oldLevelNum: 2,
      roleName,
    })
  }
  const sampleRoleId = form.boosterRoleIds['魔王'] || Object.values(form.boosterRoleIds).find(Boolean) || ''
  const roleName = roleById.value.get(sampleRoleId)?.name || '玩神 ⋆ 魔王'
  return renderBoosterUpgradeText(form.boosterCardContent, {
    name: '示例打手',
    shopName: props.shopName || '玩神电竞',
    rank: '魔王',
    oldRank: 'PRO',
    roleName,
  })
})

const previewImage = computed(() => (cardTab.value === 'vip' ? form.vipCardImage : form.boosterCardImage))

const VAR_HINTS = computed(() =>
  cardTab.value === 'vip'
    ? [
        ['{name}', '顾客昵称'],
        ['{level}', '新等级（如 VIP3）'],
        ['{oldLevel}', '原等级'],
        ['{role}', 'KOOK 头衔名'],
        ['{perk}', '等级专属权益'],
        ['{shop}', '店铺名称'],
      ]
    : [
        ['{name}', '打手昵称'],
        ['{rank}', '新等级（如 魔王）'],
        ['{oldRank}', '原等级'],
        ['{role}', 'KOOK 身份组名'],
        ['{shop}', '店铺名称'],
      ],
)

function insertVar(token) {
  if (cardTab.value === 'vip') {
    form.vipCardContent = (form.vipCardContent || '') + token
  } else {
    form.boosterCardContent = (form.boosterCardContent || '') + token
  }
}

async function resetCardTemplate() {
  const isVip = cardTab.value === 'vip'
  const ok = await ElMessageBox.confirm(
    `将${isVip ? '顾客 VIP 升级' : '打手晋升'}贺卡文案恢复为默认模板？（恢复后需点「保存身份与权限设置」生效）`,
    '恢复默认贺卡模板',
    { confirmButtonText: '恢复默认', cancelButtonText: '取消', type: 'warning' },
  ).catch(() => null)
  if (!ok) return
  if (isVip) form.vipCardContent = DEFAULT_VIP_CARD_CONTENT
  else form.boosterCardContent = DEFAULT_BOOSTER_CARD_CONTENT
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function pickCardImage() {
  cardImagePicker.value?.click()
}

async function onPickCardImage(event) {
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
    uploadingCardImage.value = true
    const dataUrl = await readAsDataUrl(file)
    const { url } = await kookApi.uploadAsset(dataUrl)
    if (cardTab.value === 'vip') form.vipCardImage = url
    else form.boosterCardImage = url
    ElMessage.success('贺卡配图已上传到 KOOK 图床，确认预览无误后请点击保存')
  } catch {
    // 请求层已提示。
  } finally {
    uploadingCardImage.value = false
    event.target.value = ''
  }
}

async function saveRoleSync() {
  const gid = String(form.roleGuildId || '').trim()
  if (gid && !/^\d{1,20}$/.test(gid)) {
    ElMessage.warning('目标 KOOK 服务器 ID 只能是 1 ~ 20 位数字')
    return
  }
  const cleanVip = {}
  for (const lv of VIP_LEVELS) cleanVip[lv] = String(form.vipRoleIds[lv] || '').trim()
  const cleanBooster = {}
  for (const r of BOOSTER_RANKS) cleanBooster[r] = String(form.boosterRoleIds[r] || '').trim()

  saving.value = true
  try {
    const s = await settingsApi.save({
      kook: {
        roleSyncEnabled: form.roleSyncEnabled,
        roleGuildId: gid,
        vipRoleIds: cleanVip,
        boosterRoleIds: cleanBooster,
        csRoleId: String(form.csRoleId || '').trim(),
        extraStaffRoleIds: (form.extraStaffRoleIds || []).map((x) => String(x || '').trim()).filter(Boolean),
        vipCardEnabled: form.vipCardEnabled,
        vipCardContent: form.vipCardContent,
        vipCardImage: form.vipCardImage.trim(),
        boosterCardEnabled: form.boosterCardEnabled,
        boosterCardContent: form.boosterCardContent,
        boosterCardImage: form.boosterCardImage.trim(),
      },
    })
    Object.assign(form, {
      roleSyncEnabled: s.kook.roleSyncEnabled,
      roleGuildId: s.kook.roleGuildId,
      vipRoleIds: { ...EMPTY_VIP_ROLE_IDS, ...s.kook.vipRoleIds },
      boosterRoleIds: { ...EMPTY_BOOSTER_ROLE_IDS, ...s.kook.boosterRoleIds },
      csRoleId: s.kook.csRoleId || '',
      extraStaffRoleIds: [...(s.kook.extraStaffRoleIds || [])],
      vipCardEnabled: s.kook.vipCardEnabled,
      vipCardContent: s.kook.vipCardContent,
      vipCardImage: s.kook.vipCardImage || '',
      boosterCardEnabled: s.kook.boosterCardEnabled,
      boosterCardContent: s.kook.boosterCardContent,
      boosterCardImage: s.kook.boosterCardImage || '',
    })
    savedCards.vipContent = form.vipCardContent
    savedCards.vipImage = form.vipCardImage.trim()
    savedCards.boosterContent = form.boosterCardContent
    savedCards.boosterImage = form.boosterCardImage.trim()
    emit('saved', s)
    emit('reload')
    ElMessage.success('KOOK 身份与权限同步设置已保存')
  } catch {
    // 请求层已提示。
  } finally {
    saving.value = false
  }
}

async function sendTestCard(kind) {
  const label = kind === 'booster' ? '打手晋升' : '顾客 VIP 升级'
  const dirty = kind === 'vip'
    ? (form.vipCardContent !== savedCards.vipContent || form.vipCardImage.trim() !== savedCards.vipImage)
    : (form.boosterCardContent !== savedCards.boosterContent || form.boosterCardImage.trim() !== savedCards.boosterImage)
  const prefix = dirty ? '提示：当前有未保存的贺卡修改，测试将按上次已保存的内容发送。\n\n' : ''
  const res = await ElMessageBox.prompt(
    `${prefix}填写接收「${label}测试贺卡」的 KOOK 用户 ID（纯数字）；留空则发送到你当前账号绑定的 KOOK。`,
    `发送${label}测试贺卡`,
    {
      inputPlaceholder: '留空发给当前管理员绑定的 KOOK',
      inputPattern: /^(\d{1,20})?$/,
      inputErrorMessage: 'KOOK 用户 ID 应为 1 ~ 20 位数字',
      confirmButtonText: '发送',
      cancelButtonText: '取消',
    },
  ).catch(() => null)
  if (!res) return
  testingCard.value = true
  try {
    await kookApi.testRoleCard(kind, res.value.trim())
    ElMessage.success(`正在发送${label}测试贺卡，几秒后刷新状态`)
    cardCooldown.value = 5
    window.clearInterval(cooldownTimer)
    cooldownTimer = window.setInterval(() => {
      if (cardCooldown.value <= 1) {
        cardCooldown.value = 0
        window.clearInterval(cooldownTimer)
      } else {
        cardCooldown.value -= 1
      }
    }, 1000)
    window.setTimeout(() => emit('reload'), 3000)
  } catch {
    // 请求层已提示。
  } finally {
    testingCard.value = false
  }
}
</script>

<template>
  <div class="section-box">
    <div class="section-head">
      <h4>三、VIP 头衔与人员权限自动同步</h4>
      <span class="muted">订单完成升 VIP 自动授衔并发贺卡，后台调升打手发贺卡（降级不发），员工停用立即收回频道与身份组权限</span>
    </div>

    <div class="perm-tip">
      <b>KOOK 机器人权限要求：</b>请在 KOOK「服务器设置 → 角色权限」中为机器人角色勾选<b>「管理角色权限」</b>与<b>「频道管理」</b>，并在左侧角色列表将<b>机器人角色拖动到所有需要自动颁发/收回的 VIP 及员工身份组上方</b>。
    </div>

    <el-form label-width="130px" class="form">
      <el-form-item label="开启自动同步">
        <el-switch v-model="form.roleSyncEnabled" />
        <div class="hint">请只在正式运行的一台服务上开启。关闭时不会调用 KOOK 修改任何角色或发送升级贺卡。</div>
      </el-form-item>

      <el-form-item label="目标 KOOK 服务器">
        <div class="row-actions">
          <el-select
            :model-value="form.roleGuildId"
            filterable
            allow-create
            default-first-option
            clearable
            placeholder="选择 KOOK 服务器，或直接输入数字服务器 ID"
            style="width: 300px"
            :disabled="loadingRoles"
            @change="onGuildChange"
          >
            <el-option
              v-for="g in roleData.guilds"
              :key="g.id"
              :label="`${g.name}（${g.id}）`"
              :value="g.id"
            />
          </el-select>
          <el-button
            size="small"
            :icon="Refresh"
            :loading="loadingRoles"
            :disabled="!status?.tokenConfigured"
            @click="loadRoles(form.roleGuildId)"
          >
            刷新角色
          </el-button>
          <el-button
            size="small"
            type="primary"
            plain
            :icon="MagicStick"
            :disabled="!roleData.roles.length"
            @click="autoMatchRoles"
          >
            按角色名一键匹配
          </el-button>
        </div>
        <div class="hint">
          <template v-if="roleData.guildName && roleData.guildId === form.roleGuildId.trim()">
            当前服务器：<b>{{ roleData.guildName }}</b>（已读取 {{ roleData.roles.length }} 个可分配身份组）
          </template>
          <template v-else>
            可从下拉框选择机器人所在的服务器，或直接粘贴数字服务器 ID。
          </template>
        </div>
      </el-form-item>

      <!-- 角色 ID 映射表：左 VIP、右 打手与员工 -->
      <div class="mapping-grid">
        <div class="map-card">
          <div class="map-head">
            <b>顾客 VIP 等级 ↔ KOOK 角色 ID</b>
            <span class="muted small">订单首次确认完成并跨档升 VIP 时，自动授予新头衔、移除旧头衔。VIP1～6 和「设置 → VIP 门槛」的 Tag 是同一份，改哪边都行</span>
          </div>
          <div class="map-rows">
            <div v-for="lv in VIP_LEVELS" :key="lv" class="map-row">
              <div class="map-label">
                <VipTag v-if="lv > 0" :level="lv" />
                <span v-else class="pill">普通顾客</span>
                <span v-if="lv === 0" class="muted tiny">选填（如板板）</span>
              </div>
              <el-select
                v-model="form.vipRoleIds[lv]"
                filterable
                allow-create
                default-first-option
                clearable
                :value-on-clear="''"
                :placeholder="lv > 0 ? `选择 ${VIP_NAMES[lv]} 角色或填数字 ID` : '选填：升 VIP 时自动移除该普通角色'"
                class="map-select"
              >
                <el-option
                  v-for="r in roleOptionsFor(form.vipRoleIds[lv])"
                  :key="r.id"
                  :label="roleOptionLabel(r)"
                  :value="r.id"
                >
                  <div class="role-opt">
                    <span class="role-name">
                      <i class="color-dot" :style="{ background: roleColorHex(r.color) }" />
                      {{ r.customOnly ? r.id : r.name }}
                    </span>
                    <span class="role-id">{{ r.customOnly ? '自定义' : r.id }}</span>
                  </div>
                </el-option>
              </el-select>
            </div>
          </div>
        </div>

        <div class="map-card">
          <div class="map-head">
            <b>打手等级与员工身份组 ↔ KOOK 角色 ID</b>
            <span class="muted small">后台改打手等级自动换组；员工停用时移除派单频道权限与全部员工身份组</span>
          </div>
          <div class="map-rows">
            <div v-for="rank in BOOSTER_RANKS" :key="rank" class="map-row">
              <div class="map-label">
                <RankTag :rank="rank" />
              </div>
              <el-select
                v-model="form.boosterRoleIds[rank]"
                filterable
                allow-create
                default-first-option
                clearable
                :value-on-clear="''"
                :placeholder="`选择「${rank}」角色或填数字 ID`"
                class="map-select"
              >
                <el-option
                  v-for="r in roleOptionsFor(form.boosterRoleIds[rank])"
                  :key="r.id"
                  :label="roleOptionLabel(r)"
                  :value="r.id"
                >
                  <div class="role-opt">
                    <span class="role-name">
                      <i class="color-dot" :style="{ background: roleColorHex(r.color) }" />
                      {{ r.customOnly ? r.id : r.name }}
                    </span>
                    <span class="role-id">{{ r.customOnly ? '自定义' : r.id }}</span>
                  </div>
                </el-option>
              </el-select>
            </div>

            <div class="map-divider" />

            <div class="map-row">
              <div class="map-label">
                <span class="pill accent">客服身份组</span>
              </div>
              <el-select
                v-model="form.csRoleId"
                filterable
                allow-create
                default-first-option
                clearable
                :value-on-clear="''"
                placeholder="选填：客服入职/转岗/停用时同步"
                class="map-select"
              >
                <el-option
                  v-for="r in roleOptionsFor(form.csRoleId)"
                  :key="r.id"
                  :label="roleOptionLabel(r)"
                  :value="r.id"
                >
                  <div class="role-opt">
                    <span class="role-name">
                      <i class="color-dot" :style="{ background: roleColorHex(r.color) }" />
                      {{ r.customOnly ? r.id : r.name }}
                    </span>
                    <span class="role-id">{{ r.customOnly ? '自定义' : r.id }}</span>
                  </div>
                </el-option>
              </el-select>
            </div>

            <div class="map-row">
              <div class="map-label">
                <span class="pill">附加员工组</span>
              </div>
              <el-select
                v-model="form.extraStaffRoleIds"
                multiple
                collapse-tags
                collapse-tags-tooltip
                filterable
                allow-create
                default-first-option
                clearable
                placeholder="选填：如售后、打手通用组（停用时一并移除）"
                class="map-select"
              >
                <el-option
                  v-for="r in extraRoleOptions"
                  :key="r.id"
                  :label="roleOptionLabel(r)"
                  :value="r.id"
                >
                  <div class="role-opt">
                    <span class="role-name">
                      <i class="color-dot" :style="{ background: roleColorHex(r.color) }" />
                      {{ r.customOnly ? r.id : r.name }}
                    </span>
                    <span class="role-id">{{ r.customOnly ? '自定义' : r.id }}</span>
                  </div>
                </el-option>
              </el-select>
            </div>
          </div>
        </div>
      </div>

      <!-- 升级私信贺卡配置与预览 -->
      <div class="card-box">
        <div class="card-tabs">
          <button type="button" :class="['tab-btn', { on: cardTab === 'vip' }]" @click="cardTab = 'vip'">
            顾客 VIP 升级贺卡
          </button>
          <button type="button" :class="['tab-btn', { on: cardTab === 'booster' }]" @click="cardTab = 'booster'">
            打手晋升贺卡（降级不发）
          </button>
        </div>

        <div class="welcome-layout">
          <div class="welcome-editor">
            <el-form-item :label="cardTab === 'vip' ? '发送 VIP 贺卡' : '发送晋升贺卡'">
              <el-switch v-if="cardTab === 'vip'" v-model="form.vipCardEnabled" />
              <el-switch v-else v-model="form.boosterCardEnabled" />
              <span class="inline-hint muted">
                {{ cardTab === 'vip' ? '顾客消费满额升入更高等级时自动私信发送' : '后台手动调高在职打手等级时私信发送，降级或清空等级不发送' }}
              </span>
            </el-form-item>

            <el-form-item label="贺卡文案">
              <div class="var-bar">
                <span class="muted tiny">点击插入变量：</span>
                <button
                  v-for="[token, desc] in VAR_HINTS"
                  :key="token"
                  type="button"
                  class="var-chip"
                  :title="desc"
                  @click="insertVar(token)"
                >
                  <code>{{ token }}</code> {{ desc }}
                </button>
                <el-button link type="primary" size="small" @click="resetCardTemplate">恢复默认</el-button>
              </div>
              <el-input
                v-if="cardTab === 'vip'"
                v-model="form.vipCardContent"
                type="textarea"
                :rows="6"
                maxlength="2000"
                show-word-limit
                placeholder="支持 KMarkdown 加粗 **文字**、链接与服务器表情"
              />
              <el-input
                v-else
                v-model="form.boosterCardContent"
                type="textarea"
                :rows="6"
                maxlength="2000"
                show-word-limit
                placeholder="支持 KMarkdown 加粗 **文字**、链接与服务器表情"
              />
            </el-form-item>

            <el-form-item label="贺卡配图（选填）">
              <div class="image-row">
                <el-input
                  v-if="cardTab === 'vip'"
                  v-model="form.vipCardImage"
                  placeholder="https://img.kookapp.cn/...（选填）"
                  maxlength="500"
                />
                <el-input
                  v-else
                  v-model="form.boosterCardImage"
                  placeholder="https://img.kookapp.cn/...（选填）"
                  maxlength="500"
                />
                <el-button :loading="uploadingCardImage" :disabled="!status?.tokenConfigured" @click="pickCardImage">本地上传图片</el-button>
                <input ref="cardImagePicker" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden @change="onPickCardImage">
              </div>
              <div class="hint">可上传庆祝海报（自动传至 KOOK 图床并回填地址），留空则发送纯文字贺卡。</div>
            </el-form-item>
          </div>

          <KookWelcomePreview
            :content="previewContent"
            :image="previewImage"
            :dirty="cardDirty"
            :bot-name="botProfile?.username || ''"
            :bot-avatar="botProfile?.avatar || ''"
          />
        </div>
      </div>

      <el-form-item v-if="status?.roleSync" label="同步执行统计">
        <div class="sync-meta">
          <span>
            待执行 <b>{{ status.roleSync.queued }}</b> ·
            已完成 <b>{{ status.roleSync.sent }}</b> ·
            拒收私信 <b>{{ status.roleSync.blocked }}</b> ·
            跳过 <b>{{ status.roleSync.skipped }}</b> ·
            失败 <b :class="{ warn: status.roleSync.failed }">{{ status.roleSync.failed }}</b>
          </span>
          <el-button link type="primary" @click="recordsOpen = true">查看记录</el-button>
          <div v-if="status.roleSync.lastError" class="error">{{ status.roleSync.lastError }}</div>
        </div>
      </el-form-item>

      <el-form-item>
        <div class="btn-row">
          <el-button type="primary" :loading="saving" @click="saveRoleSync">保存身份与权限设置</el-button>
          <el-button
            :loading="testingCard"
            :disabled="!status?.tokenConfigured || cardCooldown > 0"
            @click="sendTestCard('vip')"
          >
            {{ cardCooldown > 0 ? `发送测试贺卡 (${cardCooldown}s)` : '发送 VIP 升级测试贺卡' }}
          </el-button>
          <el-button
            :loading="testingCard"
            :disabled="!status?.tokenConfigured || cardCooldown > 0"
            @click="sendTestCard('booster')"
          >
            {{ cardCooldown > 0 ? `发送测试贺卡 (${cardCooldown}s)` : '发送打手晋升测试贺卡' }}
          </el-button>
        </div>
        <div class="hint">测试贺卡仅向指定 KOOK 账号发送一次私信卡片预览效果，不会改动任何人的 KOOK 身份组。</div>
        <div v-if="status?.roleSync?.lastTest" :class="status.roleSync.lastTest.ok ? 'hint' : 'error'">
          贺卡测试（{{ time(status.roleSync.lastTest.at) }}）：{{ status.roleSync.lastTest.message }}
        </div>
      </el-form-item>
    </el-form>

    <KookRoleRecordsDialog v-model="recordsOpen" />
  </div>
</template>

<style scoped>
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

.perm-tip {
  margin-bottom: 14px;
  padding: 9px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-2, #4e5969);
  background: #fff;
  border: 1px solid var(--line-soft, #e5e6eb);
  border-left: 3px solid var(--accent, #3b82f6);
  border-radius: 6px;
}

.form { margin-top: 8px; }
.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  width: 100%;
}
.row-actions .el-button { margin-left: 0; }

.mapping-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}
.map-card {
  padding: 12px 14px;
  background: #fff;
  border: 1px solid var(--line-soft, #e5e6eb);
  border-radius: 8px;
}
.map-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-bottom: 10px;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--line-soft, #f0f2f5);
}
.map-head b { font-size: 13px; color: var(--text-1); }
.map-rows { display: flex; flex-direction: column; gap: 8px; }
.map-row {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}
.map-label {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}
.map-select { width: 100%; }
.map-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--line-soft, #f0f2f5);
}

.role-opt {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
}
.role-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.color-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.role-id {
  font-size: 11px;
  color: var(--text-3, #86909c);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.card-box {
  padding: 12px 14px 4px;
  margin-bottom: 14px;
  background: #fff;
  border: 1px solid var(--line-soft, #e5e6eb);
  border-radius: 8px;
}
.card-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 3px;
  margin-bottom: 12px;
  background: var(--fill, #f2f3f5);
  border-radius: 8px;
}
.tab-btn {
  padding: 5px 14px;
  font-size: 13px;
  color: var(--text-2);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}
.tab-btn.on {
  font-weight: 600;
  color: var(--accent, #165dff);
  background: #fff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.welcome-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 390px;
  gap: 16px;
  align-items: start;
  margin-bottom: 8px;
}
.welcome-editor { min-width: 0; }
.inline-hint { margin-left: 10px; font-size: 12px; }
.var-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
  width: 100%;
  margin-bottom: 6px;
}
.var-chip {
  padding: 2px 7px;
  font-size: 11px;
  color: var(--text-2);
  background: var(--fill, #f2f3f5);
  border: 1px solid var(--line-soft, #e5e6eb);
  border-radius: 4px;
  cursor: pointer;
}
.var-chip:hover {
  color: var(--accent);
  border-color: var(--accent);
}
.var-chip code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--accent);
}
.image-row {
  display: flex;
  gap: 8px;
  width: 100%;
  align-items: center;
}
.image-row .el-input { flex: 1; min-width: 0; }

.sync-meta { width: 100%; font-size: 13px; color: var(--text-2, #4e5969); }
.sync-meta .el-button { margin-left: 10px; vertical-align: baseline; }
.btn-row { display: flex; flex-wrap: wrap; gap: 10px; width: 100%; }
.btn-row .el-button { margin-left: 0; }
.hint { margin: 4px 0; font-size: 12px; color: var(--text-3, #86909c); width: 100%; }
.error { margin: 4px 0; padding: 6px 10px; font-size: 12px; color: var(--bad); background: var(--bad-tint); border-radius: 6px; width: 100%; }
.warn { color: var(--bad, #f53f3f); }
.small { font-size: 12px; }
.tiny { font-size: 11px; }

@media (max-width: 1060px) {
  .mapping-grid { grid-template-columns: 1fr; }
  .welcome-layout { grid-template-columns: 1fr; }
}
</style>
