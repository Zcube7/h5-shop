<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { DEFAULT_VIP_THRESHOLDS, VIP_NAMES } from '@/constants/vip'
import { settingsApi } from '../api'
import MeterBar from '../components/MeterBar.vue'
import MoneyInput from '../components/MoneyInput.vue'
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
  })
  storageChars.value = s.storageChars
}

onMounted(async () => {
  try {
    fill(await settingsApi.get())
    loaded.value = true
  } catch {
    /* 已提示 */
  }
})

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
    fill(await settingsApi.save({ ...form, vipThresholds: [...form.vipThresholds] }))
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
        <h3 class="panel-title">VIP 门槛 <span class="extra muted">按累计消费扣除退费后的金额定级。陪玩服务首次开始时计入消费。</span></h3>
        <el-form-item v-for="(rule, i) in vipRules" :key="i" :label="`${VIP_NAMES[i + 1]} 累计满`" :prop="`vipThresholds.${i}`" :rules="rule">
          <MoneyInput v-model="form.vipThresholds[i]" style="width: 200px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
        </el-form-item>
      </div>
    </el-form>

    <div v-if="REAL_BACKEND && loaded" id="set-kook" class="panel moved">
      <h3 class="panel-title">KOOK 机器人</h3>
      <p class="muted">派单通知频道、频道人员管理和新人欢迎私信已移到左侧「KOOK → KOOK 机器人」。</p>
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
