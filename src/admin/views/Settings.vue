<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import {
  DEFAULT_KOOK_ROLE_COLOR,
  DEFAULT_VIP_TAGS,
  DEFAULT_VIP_THRESHOLDS,
  KOOK_TAG_PALETTE,
  normalizeHexColor,
  normalizeVipTags,
  VIP_NAMES,
} from '@/constants/vip'
import { kookApi, settingsApi } from '../api'
import KookTagPreview from '../components/KookTagPreview.vue'
import MeterBar from '../components/MeterBar.vue'
import MoneyInput from '../components/MoneyInput.vue'
import VipTag from '../components/VipTag.vue'
import { useAdminStore } from '../stores/admin'
import { useAuthStore } from '../stores/auth'
import { pct } from '../utils/fmt'

// 浏览器给每个网站的 localStorage 大约 500 万字符
const STORAGE_LIMIT = 5_000_000

const router = useRouter()
const admin = useAdminStore()
const auth = useAuthStore()

const formRef = ref(null)
const loaded = ref(false)
const saving = ref(false)
const storageChars = ref(0)
const vipTagsSaved = ref(false)
const previewDark = ref(true)

const form = reactive({
  shopName: '',
  contact: '',
  notice: '',
  shopOpen: true,
  payTimeoutMin: 15,
  refundEnabled: true,
  refundDays: 7,
  lowStock: 5,
  vipThresholds: [...DEFAULT_VIP_THRESHOLDS],
  vipTags: normalizeVipTags(null),
})

const kookRoles = reactive({
  loading: false,
  loaded: false,
  tokenConfigured: false,
  guilds: [],
  guildId: '',
  guildName: '',
  roles: [],
  matched: {},
})

function fill(s) {
  Object.assign(form, {
    shopName: s.shopName,
    contact: s.contact,
    notice: s.notice,
    shopOpen: s.shopOpen !== false,
    payTimeoutMin: s.payTimeoutMin,
    refundEnabled: s.refundEnabled,
    refundDays: s.refundDays,
    lowStock: s.lowStock,
    vipThresholds: [...s.vipThresholds],
    vipTags: normalizeVipTags(s.vipTags).map((t) => ({ ...t })),
  })
  storageChars.value = s.storageChars
  vipTagsSaved.value = Boolean(s.vipTagsSaved)
}

function applyKookRolesToForm({ overwriteAll = false } = {}) {
  const byId = new Map(kookRoles.roles.map((r) => [r.id, r]))
  let updated = 0
  form.vipTags.forEach((tag, i) => {
    const lv = i + 1
    const linked = tag.roleId ? byId.get(tag.roleId) : null
    if (linked && !overwriteAll) {
      if (tag.name !== linked.name || tag.color !== linked.color || tag.colorEnd !== linked.colorEnd) {
        Object.assign(tag, { name: linked.name, color: linked.color, colorEnd: linked.colorEnd })
        updated += 1
      }
      return
    }
    const matched = kookRoles.matched?.[lv]
    if (!matched) return
    const canAutoLink = !vipTagsSaved.value || tag.name === matched.name
    if (overwriteAll || (!tag.roleId && canAutoLink)) {
      Object.assign(tag, {
        roleId: matched.id,
        name: matched.name,
        color: matched.color,
        colorEnd: matched.colorEnd,
      })
      updated += 1
    }
  })
  return updated
}

async function loadVipRoles({ guildId = kookRoles.guildId, silent = true, overwriteAll = false } = {}) {
  if (!REAL_BACKEND) return
  kookRoles.loading = true
  try {
    const res = await kookApi.vipRoles(guildId, { silent })
    if (!res) return
    kookRoles.loaded = true
    kookRoles.tokenConfigured = Boolean(res.tokenConfigured)
    kookRoles.guilds = res.guilds || []
    kookRoles.guildId = res.guildId || ''
    kookRoles.guildName = res.guildName || ''
    kookRoles.roles = res.roles || []
    kookRoles.matched = res.matched || {}
    if (kookRoles.tokenConfigured && kookRoles.roles.length) {
      const count = applyKookRolesToForm({ overwriteAll })
      if (!silent) {
        ElMessage.success(count ? `已从 KOOK 同步 ${count} 档 VIP 词条，保存设置后生效` : '已读取最新 KOOK 角色列表')
      }
    } else if (!silent && !kookRoles.tokenConfigured) {
      ElMessage.info('服务端尚未配置 KOOK 机器人令牌，可直接手动配置词条与预览颜色')
    }
  } catch {
    /* 非静默请求由请求层提示 */
  } finally {
    kookRoles.loading = false
  }
}

onMounted(async () => {
  try {
    fill(await settingsApi.get())
    loaded.value = true
    if (REAL_BACKEND) loadVipRoles({ silent: true, overwriteAll: false })
  } catch {
    /* 已提示 */
  }
})

function pickKookRole(i, roleId) {
  const tag = form.vipTags[i]
  if (!tag) return
  const id = String(roleId || '').trim()
  if (!id) {
    tag.roleId = ''
    return
  }
  const role = kookRoles.roles.find((r) => r.id === id)
  if (!role) return
  Object.assign(tag, {
    roleId: role.id,
    name: role.name,
    color: role.color,
    colorEnd: role.colorEnd,
  })
}

function onTagNameInput(i) {
  const tag = form.vipTags[i]
  if (!tag?.roleId) return
  const role = kookRoles.roles.find((r) => r.id === tag.roleId)
  if (role && tag.name.trim() !== role.name) {
    tag.roleId = ''
  }
}

function setTagColor(i, hex) {
  const tag = form.vipTags[i]
  if (!tag) return
  const next = normalizeHexColor(hex) ?? ''
  tag.color = next
  if (!next || tag.colorEnd === next) tag.colorEnd = ''
}

function setTagColorEnd(i, hex) {
  const tag = form.vipTags[i]
  if (!tag) return
  if (!tag.color) tag.color = DEFAULT_VIP_TAGS[i].color
  const next = normalizeHexColor(hex) ?? ''
  tag.colorEnd = next && next !== tag.color ? next : ''
}

function enableGradient(i) {
  const tag = form.vipTags[i]
  if (!tag) return
  if (!tag.color) tag.color = DEFAULT_VIP_TAGS[i].color
  tag.colorEnd = tag.color === '#f59e0b' ? '#ef4444' : '#f59e0b'
}

function swatchStyle(tag) {
  if (tag?.color && tag?.colorEnd) {
    return { background: `linear-gradient(135deg, ${tag.color}, ${tag.colorEnd})` }
  }
  return { background: tag?.color || DEFAULT_KOOK_ROLE_COLOR }
}

function roleDotStyle(role) {
  if (role?.color && role?.colorEnd) {
    return { background: `linear-gradient(135deg, ${role.color}, ${role.colorEnd})` }
  }
  return { background: role?.color || DEFAULT_KOOK_ROLE_COLOR }
}

function resetDefaultVipTags() {
  form.vipTags = DEFAULT_VIP_TAGS.map((t) => ({ ...t }))
  ElMessage.info('已填入默认词条，点击「保存设置」后生效')
}

const len = (s) => Array.from(String(s || '').trim()).length
const maxLen = (n, what) => ({
  validator: (_r, v, cb) => (len(v) > n ? cb(new Error(`${what}最多 ${n} 个字`)) : cb()),
  trigger: 'blur',
})

// 第 i 档门槛：必填、为正、比上一档高
const vipRule = (i) => ({
  validator: (_r, _v, cb) => {
    const v = form.vipThresholds
    if (v[i] === null || v[i] === undefined) return cb(new Error('请填写金额，最多两位小数'))
    if (v[i] <= 0) return cb(new Error('要大于 0'))
    if (i > 0 && v[i - 1] !== null && v[i] <= v[i - 1]) return cb(new Error(`要比 ${VIP_NAMES[i]} 的门槛高`))
    return cb()
  },
  trigger: 'blur',
})

const rules = {
  shopName: [{ required: true, message: '请填写店铺名称', trigger: 'blur' }, maxLen(12, '店铺名称')],
  contact: [maxLen(50, '客服联系方式')],
  notice: [maxLen(100, '首页公告')],
}
const vipRules = DEFAULT_VIP_THRESHOLDS.map((_, i) => vipRule(i))

async function save() {
  try {
    await formRef.value.validate()
  } catch {
    ElMessage.warning('有几项没填对，请看标红的地方')
    return
  }
  saving.value = true
  try {
    fill(await settingsApi.save({
      ...form,
      vipThresholds: [...form.vipThresholds],
      vipTags: form.vipTags.map((t) => ({ ...t })),
    }))
    ElMessage.success('已保存，商城刷新页面后生效')
    admin.refreshShop()
    admin.changed() // VIP 门槛变了，用户页的等级要重算
  } catch {
    /* 已提示 */
  } finally {
    saving.value = false
  }
}

const usage = computed(() => storageChars.value / STORAGE_LIMIT)
const wan = (n) => `${(n / 10000).toFixed(1)} 万`

async function resetDemo() {
  try {
    await ElMessageBox.confirm(
      '商品、卡密、订单、用户、Banner、设置都会恢复成初始演示数据，商城里的订单和个人信息也会清空，之后需要重新登录。确定恢复吗？',
      '恢复初始演示数据',
      { type: 'warning', confirmButtonText: '恢复', cancelButtonText: '再想想', confirmButtonClass: 'el-button--danger' },
    )
  } catch {
    return
  }
  try {
    await settingsApi.reset()
  } catch {
    return
  }
  auth.clear()
  ElMessage.success('已恢复初始演示数据，请重新登录')
  router.replace({ name: 'login' })
}

// 左侧分组导航：点击跳到对应卡片，滚动时高亮当前所在的分组
const anchors = computed(() => [
  { id: 'set-shop', title: '店铺信息' },
  { id: 'set-trade', title: '交易规则' },
  { id: 'set-vip', title: 'VIP 门槛' },
  ...(REAL_BACKEND ? [{ id: 'set-kook', title: 'KOOK 机器人' }] : []),
  ...(USE_MOCK ? [{ id: 'set-demo', title: '演示数据' }] : []),
])
const current = ref('set-shop')
function jump(id) {
  current.value = id
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
function onScroll() {
  const line = 120
  let hit = anchors.value[0]?.id
  for (const a of anchors.value) {
    const top = document.getElementById(a.id)?.getBoundingClientRect().top
    if (top != null && top <= line) hit = a.id
  }
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) hit = anchors.value.at(-1)?.id
  if (hit) current.value = hit
}
onMounted(() => window.addEventListener('scroll', onScroll, { passive: true }))
onUnmounted(() => window.removeEventListener('scroll', onScroll))
</script>

<template>
  <div v-loading="!loaded" class="settings">
    <nav v-if="loaded" class="anchors" aria-label="设置分组">
      <a v-for="a in anchors" :key="a.id" :href="'#' + a.id" :class="{ on: current === a.id }" @click.prevent="jump(a.id)">{{ a.title }}</a>
    </nav>
    <div class="sections">
      <el-form v-if="loaded" ref="formRef" :model="form" :rules="rules" label-width="130px" class="form">
        <div id="set-shop" class="panel">
          <h3 class="panel-title">店铺信息</h3>
          <el-form-item label="店铺名称" prop="shopName">
            <el-input v-model="form.shopName" maxlength="12" show-word-limit style="width: 320px" />
          </el-form-item>
          <el-form-item label="客服联系方式" prop="contact">
            <el-input v-model="form.contact" maxlength="50" show-word-limit placeholder="比如：微信 xxx，工作日 9:00-18:00" style="width: 480px" />
            <div class="hint">商城里点「联系客服」时显示</div>
          </el-form-item>
          <el-form-item label="首页公告" prop="notice">
            <el-input v-model="form.notice" type="textarea" :rows="2" maxlength="100" show-word-limit placeholder="留空则首页不显示公告栏" style="width: 480px" />
          </el-form-item>
          <el-form-item v-if="REAL_BACKEND" label="商城前台">
            <el-switch v-model="form.shopOpen" active-text="开放" inactive-text="关闭" inline-prompt />
            <div class="hint">关闭后买家打不开商城，也不能注册、登录和下单；后台照常使用，客服可以在「代客下单」里替顾客录单。</div>
          </el-form-item>
        </div>

        <div id="set-trade" class="panel">
          <h3 class="panel-title">交易规则</h3>
          <el-form-item v-if="!REAL_BACKEND" label="虚拟商品付款时限">
            <el-input-number v-model="form.payTimeoutMin" :min="5" :max="120" :step="5" step-strictly controls-position="right" />
            <span class="unit">分钟</span>
            <div class="hint">仅适用于新建的普通虚拟商品订单。超时自动取消并释放卡密。陪玩服务由客服线下收款，不受此限制。</div>
          </el-form-item>
          <el-form-item label="允许申请售后">
            <el-switch v-model="form.refundEnabled" />
            <div class="hint">关闭后买家无法提交申请，客服仍可处理售后。陪玩服务如需退费，由客服在平台外办理。</div>
          </el-form-item>
          <el-form-item label="售后期限">
            <span class="unit first">完成后</span>
            <el-input-number v-model="form.refundDays" :min="1" :max="90" :disabled="!form.refundEnabled" controls-position="right" />
            <span class="unit">天内可申请</span>
            <div class="hint">此期限从订单完成时开始计算。</div>
          </el-form-item>
          <el-form-item v-if="!REAL_BACKEND" label="库存告急阈值">
            <el-input-number v-model="form.lowStock" :min="0" :max="999" controls-position="right" />
            <span class="unit">条</span>
            <div class="hint">在售卡密商品的可售数不超过这个数，就会出现在概览的「库存告急」里</div>
          </el-form-item>
        </div>

        <div id="set-vip" class="panel">
          <div class="vip-head">
            <div>
              <h3 class="panel-title vip-panel-title">VIP 门槛与对应 Tag</h3>
              <p class="vip-desc muted">
                按累计消费扣除退费后的金额定级（陪玩服务首次开始时计入消费），右侧展示每档对应的 KOOK 身份组 Tag 名称与显示词条预览。这里关联的 KOOK 角色和「KOOK 机器人 → 身份同步」是同一份，开启同步后顾客升级会自动佩戴。
              </p>
            </div>
            <div class="vip-tools">
              <template v-if="REAL_BACKEND && kookRoles.tokenConfigured">
                <el-select
                  v-if="kookRoles.guilds.length > 1"
                  v-model="kookRoles.guildId"
                  size="small"
                  style="width: 150px"
                  placeholder="选择 KOOK 服务器"
                  @change="(gid) => loadVipRoles({ guildId: gid, silent: false, overwriteAll: false })"
                >
                  <el-option v-for="g in kookRoles.guilds" :key="g.id" :label="g.name || g.id" :value="g.id" />
                </el-select>
                <span v-else-if="kookRoles.guildName" class="pill good" :title="`KOOK 服务器 ID：${kookRoles.guildId}`">
                  KOOK：{{ kookRoles.guildName }}
                </span>
                <el-button
                  size="small"
                  :icon="Refresh"
                  :loading="kookRoles.loading"
                  @click="loadVipRoles({ silent: false, overwriteAll: true })"
                >从 KOOK 匹配词条</el-button>
              </template>
              <span v-else-if="REAL_BACKEND && kookRoles.loaded" class="pill" title="未配置 KOOK 机器人令牌时可手动维护词条与预览色">
                本地词条配置
              </span>

              <div class="preview-theme" role="group" aria-label="KOOK 预览主题">
                <button type="button" :class="{ active: previewDark }" @click="previewDark = true">KOOK 深色</button>
                <button type="button" :class="{ active: !previewDark }" @click="previewDark = false">浅色</button>
              </div>
            </div>
          </div>

          <div class="vip-table">
            <div class="vip-grid-head">
              <span>等级与消费门槛</span>
              <span>对应 Tag 名称与配色</span>
              <span>KOOK 显示词条预览</span>
            </div>

            <div v-for="(rule, i) in vipRules" :key="i" class="vip-row">
              <div class="vip-col-threshold">
                <div class="vip-label">
                  <VipTag :level="i + 1" />
                  <span class="vip-label-text">累计满</span>
                </div>
                <el-form-item :prop="`vipThresholds.${i}`" :rules="rule" label-width="0" class="vip-threshold-item">
                  <MoneyInput v-model="form.vipThresholds[i]" style="width: 164px" />
                </el-form-item>
              </div>

              <div class="vip-col-tag">
                <div class="tag-editor">
                  <el-popover placement="bottom-start" :width="252" trigger="click">
                    <template #reference>
                      <button
                        type="button"
                        class="color-swatch-btn"
                        :title="`点击调整 ${VIP_NAMES[i + 1]} 词条颜色（${form.vipTags[i].color || 'KOOK 默认无色'}）`"
                        :aria-label="`${VIP_NAMES[i + 1]} 词条颜色`"
                      >
                        <span class="swatch-dot" :style="swatchStyle(form.vipTags[i])" />
                      </button>
                    </template>
                    <div class="color-popover">
                      <div class="pop-title">KOOK 角色词条颜色</div>
                      <div class="palette-grid">
                        <button
                          v-for="c in KOOK_TAG_PALETTE"
                          :key="c || 'default'"
                          type="button"
                          class="palette-item"
                          :class="{ active: (form.vipTags[i].color || '') === c && !form.vipTags[i].colorEnd, 'is-default': !c }"
                          :title="c || 'KOOK 默认（无自定义色）'"
                          @click="setTagColor(i, c)"
                        >
                          <span class="palette-dot" :style="{ background: c || DEFAULT_KOOK_ROLE_COLOR }" />
                        </button>
                      </div>
                      <div class="custom-color-row">
                        <span class="custom-label">自定义主色</span>
                        <label class="native-color-wrap">
                          <input
                            type="color"
                            :value="form.vipTags[i].color || '#409eff'"
                            @input="(e) => setTagColor(i, e.target.value)"
                          >
                          <span class="mono">{{ form.vipTags[i].color || '默认无色' }}</span>
                        </label>
                      </div>
                      <div class="custom-color-row">
                        <span class="custom-label">助力渐变色</span>
                        <template v-if="form.vipTags[i].colorEnd">
                          <label class="native-color-wrap">
                            <input
                              type="color"
                              :value="form.vipTags[i].colorEnd"
                              @input="(e) => setTagColorEnd(i, e.target.value)"
                            >
                            <span class="mono">{{ form.vipTags[i].colorEnd }}</span>
                          </label>
                          <button type="button" class="link-btn" @click="form.vipTags[i].colorEnd = ''">关闭</button>
                        </template>
                        <button v-else type="button" class="link-btn" @click="enableGradient(i)">开启双色渐变</button>
                      </div>
                    </div>
                  </el-popover>

                  <el-input
                    v-model="form.vipTags[i].name"
                    maxlength="40"
                    clearable
                    :placeholder="`填写 ${VIP_NAMES[i + 1]} 对应 Tag 名称`"
                    class="tag-name-input"
                    @input="onTagNameInput(i)"
                  />

                  <el-select
                    v-if="kookRoles.roles.length"
                    :model-value="form.vipTags[i].roleId"
                    filterable
                    clearable
                    placeholder="选 KOOK 角色"
                    class="kook-role-select"
                    @change="(rid) => pickKookRole(i, rid)"
                  >
                    <el-option v-for="r in kookRoles.roles" :key="r.id" :label="r.name" :value="r.id">
                      <span class="role-opt">
                        <span class="role-opt-dot" :style="roleDotStyle(r)" />
                        <span class="role-opt-name">{{ r.name }}</span>
                        <span v-if="r.vipLevel" class="role-opt-hint">VIP{{ r.vipLevel }}</span>
                      </span>
                    </el-option>
                  </el-select>
                </div>

                <div class="tag-meta">
                  <span class="tag-current-label">
                    当前 Tag：<b :class="{ muted: !form.vipTags[i].name.trim() }">{{ form.vipTags[i].name.trim() || '未设置' }}</b>
                  </span>
                  <span v-if="form.vipTags[i].roleId" class="tag-source good">已关联 KOOK 身份组</span>
                  <span v-else-if="form.vipTags[i].colorEnd" class="tag-source">渐变色词条</span>
                </div>
              </div>

              <div class="vip-col-preview">
                <KookTagPreview
                  :level="i + 1"
                  :name="form.vipTags[i].name"
                  :color="form.vipTags[i].color"
                  :color-end="form.vipTags[i].colorEnd"
                  :dark="previewDark"
                />
              </div>
            </div>
          </div>

          <div class="vip-footer">
            <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
            <el-button text @click="resetDefaultVipTags">恢复默认词条</el-button>
          </div>
        </div>
      </el-form>

      <div v-if="REAL_BACKEND && loaded" id="set-kook" class="panel moved">
        <h3 class="panel-title">KOOK 机器人</h3>
        <p class="muted">派单通知频道、频道人员管理、新人欢迎私信和身份同步已移到左侧「KOOK → KOOK 机器人」。</p>
        <router-link :to="{ name: 'kook-bot' }"><el-button type="primary" plain size="small">去 KOOK 机器人</el-button></router-link>
      </div>

      <div v-if="USE_MOCK && loaded" id="set-demo" class="panel">
        <h3 class="panel-title">演示数据</h3>
        <div class="storage">
          <div class="storage-head">
            <span>本地存储已用 <b>{{ pct(usage) }}</b></span>
            <span class="muted">约 {{ wan(storageChars) }} / {{ wan(STORAGE_LIMIT) }} 字符</span>
          </div>
          <MeterBar :ratio="usage" />
          <div class="hint">演示模式下，上传的图片和订单保存在这个浏览器里。海报会按比例压缩至 1200 像素宽以内，普通商品图最多 750 像素宽。</div>
        </div>
        <div class="reset">
          <div>
            <div>恢复初始演示数据</div>
            <div class="hint">清空这个浏览器里的全部商城和后台数据，恢复成第一次打开时的样子</div>
          </div>
          <el-button type="danger" plain @click="resetDemo">恢复初始数据</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.moved p {
  margin: 0 0 12px;
}
.settings {
  display: grid;
  grid-template-columns: 148px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
  min-height: 300px;
}
.sections {
  min-width: 0;
}
.sections > .panel,
.form .panel {
  scroll-margin-top: calc(var(--admin-header-h) + 16px);
}
/* 左侧分组导航。外层 el-main 自带滚动容器，sticky 不生效，所以不做吸顶 */
.anchors {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.anchors a {
  padding: 7px 12px;
  font-size: 13px;
  color: var(--text-2);
  text-decoration: none;
  border-radius: 6px;
}
.anchors a:hover {
  background: var(--fill);
}
.anchors a.on {
  font-weight: 650;
  color: var(--accent);
  background: var(--accent-tint);
}
@media (max-width: 900px) {
  .settings {
    grid-template-columns: minmax(0, 1fr);
  }
  .anchors {
    flex-direction: row;
    flex-wrap: wrap;
  }
}
.form .panel + .panel {
  margin-top: 16px;
}
.form + .panel,
.sections > .panel + .panel {
  margin-top: 16px;
}
.hint {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
}
.unit {
  margin-left: 8px;
  color: var(--text-2);
}
.unit.first {
  margin: 0 8px 0 0;
}

/* —— VIP 门槛与对应 KOOK Tag —— */
.vip-head {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 14px;
}
.vip-panel-title {
  margin-bottom: 4px;
}
.vip-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
}
.vip-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.preview-theme {
  display: inline-flex;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--fill);
}
.preview-theme button {
  padding: 4px 10px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
  background: transparent;
  border: 0;
}
.preview-theme button.active {
  font-weight: 600;
  color: #fff;
  background: #5865f2;
}

.vip-table {
  border: 1px solid var(--line-soft);
  border-radius: 8px;
  overflow: hidden;
}
.vip-grid-head {
  display: grid;
  grid-template-columns: 266px minmax(220px, 1fr) minmax(256px, auto);
  gap: 14px;
  padding: 9px 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
  background: var(--fill);
  border-bottom: 1px solid var(--line-soft);
}
.vip-row {
  display: grid;
  grid-template-columns: 266px minmax(220px, 1fr) minmax(256px, auto);
  gap: 14px;
  align-items: start;
  padding: 12px 14px;
  background: #fff;
}
.vip-row + .vip-row {
  border-top: 1px solid var(--line-soft);
}
.vip-row:hover {
  background: #fafcff;
}

.vip-col-threshold {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.vip-label {
  display: inline-flex;
  flex: none;
  gap: 6px;
  align-items: center;
  width: 92px;
  height: 32px;
}
.vip-label-text {
  font-size: 13px;
  color: var(--text-2);
}
.vip-threshold-item {
  margin-bottom: 0;
}
.vip-threshold-item :deep(.el-form-item__error) {
  position: static;
  padding-top: 3px;
}

.vip-col-tag {
  min-width: 0;
}
.tag-editor {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.color-swatch-btn {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  cursor: pointer;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 6px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.color-swatch-btn:hover {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-tint);
}
.swatch-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.12);
}
.tag-name-input {
  flex: 1 1 150px;
  min-width: 140px;
  max-width: 220px;
}
.kook-role-select {
  width: 148px;
}
.tag-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-3);
}
.tag-current-label b {
  font-weight: 600;
  color: var(--text-1);
}
.tag-current-label b.muted {
  font-weight: 400;
  color: var(--text-3);
}
.tag-source {
  padding: 0 6px;
  font-size: 11px;
  line-height: 17px;
  color: var(--text-2);
  background: var(--fill);
  border-radius: 4px;
}
.tag-source.good {
  color: var(--good);
  background: var(--good-tint);
}

.vip-col-preview {
  display: flex;
  align-items: center;
  min-height: 32px;
}

.vip-footer {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 16px;
}

@media (max-width: 1120px) {
  .vip-grid-head {
    display: none;
  }
  .vip-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

/* 词条配色弹窗（渲染在 body 弹层中，但类名独立） */
.color-popover {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12px;
}
.pop-title {
  font-weight: 650;
  color: var(--text-1);
}
.palette-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 6px;
}
.palette-item {
  display: grid;
  place-items: center;
  height: 28px;
  padding: 0;
  cursor: pointer;
  background: var(--fill);
  border: 1px solid transparent;
  border-radius: 6px;
}
.palette-item:hover {
  border-color: var(--line);
}
.palette-item.active {
  background: var(--accent-tint);
  border-color: var(--accent);
}
.palette-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
}
.custom-color-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}
.custom-label {
  color: var(--text-2);
}
.native-color-wrap {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 2px 8px 2px 4px;
  cursor: pointer;
  background: var(--fill);
  border: 1px solid var(--line);
  border-radius: 6px;
}
.native-color-wrap input[type='color'] {
  width: 18px;
  height: 18px;
  padding: 0;
  cursor: pointer;
  background: none;
  border: 0;
}
.link-btn {
  padding: 0;
  font-size: 12px;
  color: var(--accent);
  cursor: pointer;
  background: none;
  border: 0;
}
.link-btn:hover {
  text-decoration: underline;
}

.role-opt {
  display: flex;
  gap: 7px;
  align-items: center;
}
.role-opt-dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.role-opt-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}
.role-opt-hint {
  font-size: 11px;
  color: var(--text-3);
}

.storage {
  max-width: 560px;
}
.storage-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
}
.reset {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  max-width: 560px;
  padding-top: 16px;
  margin-top: 18px;
  font-size: 14px;
  border-top: 1px solid #f2f3f5;
}
</style>
