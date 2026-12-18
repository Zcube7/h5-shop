<script setup>
// 客服代客下单：顾客在 KOOK 上找客服，客服在这里替顾客录单。提交后和买家下单一样进入派单台，并发 KOOK 新预约卡片。
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import { servicePrice } from '@/constants/vip'
import { assistedApi } from '../../api'
import { yuan } from '../../utils/fmt'

const router = useRouter()

const CONTACTS = [
  { value: 'kook', label: 'KOOK' },
  { value: 'qq', label: 'QQ' },
  { value: 'wechat', label: '微信' },
]

const customers = ref([])
const searching = ref(false)
const categories = ref([])
const quote = ref(null)
const quoting = ref(false)
const submitting = ref(false)
const done = ref(null)
// 网络中断后原样重试时沿用同一个请求编号，服务端据此去重，不会建出两张单；内容改了才换新编号。
let lastAttempt = null

const form = reactive({
  customer: null, // 已有顾客编号（数字），或新顾客的 KOOK 昵称（字符串）
  goodsId: '',
  optionId: '',
  quantity: 1,
  boosterIds: [],
  contactType: 'kook',
  contact: '',
  gameId: '',
  teamCode: '',
  remark: '',
  form: [],
})

const picked = computed(() => customers.value.find((c) => Number(c.userId) === form.customer) || null)
const isNew = computed(() => typeof form.customer === 'string' && form.customer.trim() !== '')
const customerName = computed(() => picked.value?.kookName || (isNew.value ? form.customer.trim() : ''))

let searchVersion = 0
async function searchCustomers(keyword) {
  const version = ++searchVersion
  searching.value = true
  try {
    const res = await assistedApi.customers(keyword)
    if (version !== searchVersion) return
    // 已选中的顾客保留在选项里，避免搜索后显示成编号。
    // 搜索结果不能静默换掉已经确认的绑定，提交时后端还会比对这份快照。
    const selected = picked.value
    customers.value = selected ? [selected, ...res.list.filter(c => c.userId !== selected.userId)] : res.list
  } catch {
    /* 已提示 */
  } finally {
    if (version === searchVersion) searching.value = false
  }
}

async function loadGoods() {
  try {
    categories.value = await assistedApi.goods()
  } catch {
    /* 已提示 */
  }
}

let quoteVersion = 0
async function loadQuote() {
  const version = ++quoteVersion
  if (!form.goodsId) {
    quote.value = null
    quoting.value = false
    return
  }
  quoting.value = true
  try {
    const q = await assistedApi.quote(form.goodsId, picked.value?.id ?? undefined, picked.value?.userId)
    if (version !== quoteVersion) return
    quote.value = q
    if (!q.options.some((o) => o.id === form.optionId && !o.blocked)) form.optionId = ''
    form.boosterIds = form.boosterIds.filter((id) => q.boosters.some((b) => b.id === id))
    form.quantity = Math.max(form.quantity, q.goods.min)
    form.form = q.goods.form.map((f, i) => form.form[i] ?? '')
  } catch {
    if (version === quoteVersion) quote.value = null
  } finally {
    if (version === quoteVersion) quoting.value = false
  }
}

watch(() => form.goodsId, loadQuote)
watch(() => picked.value?.userId, () => form.goodsId && loadQuote())
// 联系方式默认填顾客的 KOOK 昵称，客服改过就不再覆盖。
let autoContact = ''
watch(customerName, (name) => {
  if (form.contactType === 'kook' && (!form.contact || form.contact === autoContact)) form.contact = name
  autoContact = name
})

const groups = computed(() => {
  const map = new Map()
  for (const o of quote.value?.options || []) {
    if (!map.has(o.group)) map.set(o.group, [])
    map.get(o.group).push(o)
  }
  return [...map].map(([name, items]) => ({ name, items }))
})
const option = computed(() => quote.value?.options.find((o) => o.id === form.optionId) || null)
const chosenBoosters = computed(() => (quote.value?.boosters || []).filter((b) => form.boosterIds.includes(b.id)))
const unitPrice = computed(() => (option.value ? servicePrice(option.value, chosenBoosters.value).price : 0))
const amount = computed(() => unitPrice.value * (form.quantity || 0))
const maxQty = computed(() => Math.max(quote.value?.goods.min || 1, option.value?.max || quote.value?.goods.limit || 1))

const missing = computed(() => {
  if (!customerName.value) return '请选择顾客'
  if (!form.goodsId) return '请选择服务'
  if (quoting.value) return '正在核对顾客报价，请稍候'
  if (!option.value) return '请选择价位'
  if (!form.contact.trim()) return '请填写联系方式'
  if (!form.gameId.trim()) return '请填写游戏 ID'
  if (!form.teamCode.trim()) return '请填写组队码'
  const need = quote.value.goods.form.find((f, i) => f.required && !String(form.form[i] || '').trim())
  return need ? `请填写${need.label}` : ''
})

function pickOption(o) {
  if (o.blocked) return
  form.optionId = o.id
  form.quantity = Math.min(Math.max(form.quantity, quote.value.goods.min), Math.max(quote.value.goods.min, o.max))
}

async function submit() {
  if (missing.value) return ElMessage.warning(missing.value)
  const who = isNew.value ? `新顾客「${customerName.value}」（将建档）` : `「${customerName.value}」顾客 ${picked.value.userId}（KOOK ${picked.value.kookId || '未绑定'}）`
  try {
    await ElMessageBox.confirm(
      `替 ${who} 下单：${quote.value.goods.title} · ${option.value.label} × ${form.quantity}，合计 ${yuan(amount.value)}。提交后进入派单台，并发 KOOK 新预约卡片。`,
      '确认代客下单', { confirmButtonText: '提交订单', cancelButtonText: '再看看' },
    )
  } catch {
    return
  }
  submitting.value = true
  try {
    const payload = {
      ...(isNew.value ? { kookName: customerName.value } : { customerId: picked.value.id, userId: picked.value.userId, kookId: picked.value.kookId }),
      goodsId: form.goodsId, optionId: form.optionId, quantity: form.quantity, preferredBoosterIds: form.boosterIds,
      expectedAmount: amount.value, contactType: form.contactType, contact: form.contact.trim(), gameId: form.gameId.trim(),
      teamCode: form.teamCode.trim(), adminRemark: form.remark.trim(), form: form.form.map((v) => String(v || '').trim()),
    }
    const signature = JSON.stringify(payload)
    if (lastAttempt?.signature !== signature) lastAttempt = { signature, key: crypto.randomUUID() }
    const res = await assistedApi.create(payload, { idempotencyKey: lastAttempt.key })
    lastAttempt = null
    // 重试命中已建好的订单时，服务端返回订单详情，顾客名取买家昵称。
    done.value = { id: res.id, amount: res.amount, name: res.customer?.kookName || res.buyer?.nickname || customerName.value }
    ElMessage.success('已提交订单')
  } catch (err) {
    // 价格或限购变了：重新报价，让客服确认后再提交。
    if (err?.code === 409) loadQuote()
  } finally {
    submitting.value = false
  }
}

function again() {
  Object.assign(form, { customer: null, optionId: '', quantity: 1, boosterIds: [], contact: '', gameId: '', teamCode: '', remark: '', form: [] })
  autoContact = ''
  done.value = null
  loadQuote()
}

searchCustomers('')
loadGoods()
</script>

<template>
  <div v-if="done" class="panel done">
    <h3>已提交订单</h3>
    <p>订单号 <b class="num">{{ done.id }}</b> · 顾客「{{ done.name }}」 · {{ yuan(done.amount) }}</p>
    <p class="muted">订单已进入派单台的待派单，KOOK 客服频道会收到新预约卡片。</p>
    <div class="actions">
      <el-button type="primary" @click="router.push('/work')">去派单台</el-button>
      <el-button @click="again">再下一单</el-button>
    </div>
  </div>

  <template v-else>
    <div class="panel">
      <h3 class="panel-title">顾客</h3>
      <el-select
        v-model="form.customer" filterable remote allow-create clearable
        :remote-method="searchCustomers" :loading="searching" placeholder="搜索顾客编号、昵称、曾用名或 KOOK ID，也可输入新昵称"
        style="width: min(510px, 100%)"
      >
        <template #prefix>
          <ProfileAvatar v-if="picked" :avatar="picked.avatar" :kook-avatar="picked.kookAvatar" :name="picked.kookName" :size="22" />
        </template>
        <el-option v-for="c in customers" :key="c.userId" :label="c.kookName" :value="Number(c.userId)">
          <span class="person-option">
            <ProfileAvatar :avatar="c.avatar" :kook-avatar="c.kookAvatar" :name="c.kookName" :size="24" />
            <span class="ellipsis" :title="c.kookName">
              {{ c.kookName }}
              <span v-if="c.shopName && c.shopName !== c.kookName" class="muted small"> · 本地 {{ c.shopName }}</span>
            </span>
            <span class="num">· {{ c.userId }}</span>
            <span class="opt-meta">{{ c.vipName }} · KOOK {{ c.kookId || '未绑定' }}</span>
          </span>
        </el-option>
      </el-select>
      <div v-if="picked" class="who">
        <span class="pill brand">{{ picked.vipName }}</span>
        <span>顾客 {{ picked.userId }}</span>
        <span v-if="picked.shopName && picked.shopName !== picked.kookName" class="muted small">本地昵称 {{ picked.shopName }}</span>
        <span :class="['pill', picked.kookId ? 'good' : 'warn']">KOOK {{ picked.kookId || '未绑定，请核对本人' }}</span>
      </div>
      <div v-else-if="isNew" class="who">
        <span class="pill warn">新顾客</span>
        <span class="muted small">提交后建立普通顾客档案，待管理员核对 KOOK ID。</span>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">服务</h3>
      <el-select v-model="form.goodsId" filterable placeholder="选择商品" style="width: 420px">
        <el-option-group v-for="c in categories" :key="c.id" :label="c.name">
          <el-option v-for="g in c.goods" :key="g.id" :label="g.title" :value="g.id" />
        </el-option-group>
      </el-select>

      <div v-if="quote" v-loading="quoting" class="quote">
        <div class="muted small">按 {{ quote.vip.name }} 报价，限购和会员价与顾客自己下单一致。</div>
        <div v-for="g in groups" :key="g.name" class="group">
          <div v-if="g.name" class="group-name">{{ g.name }}</div>
          <div class="options">
            <button
              v-for="o in g.items" :key="o.id" type="button" class="option"
              :class="{ on: form.optionId === o.id, off: !!o.blocked }" :disabled="!!o.blocked" @click="pickOption(o)"
            >
              <b class="num">{{ yuan(servicePrice(o, chosenBoosters).price) }}</b>
              <span>{{ o.label }}</span>
              <small v-if="o.blocked">{{ o.blocked }}</small>
              <small v-else-if="o.benefit">{{ o.benefit }}</small>
            </button>
          </div>
        </div>
        <el-form label-width="90px" class="inline-form">
          <el-form-item label="数量">
            <el-input-number v-model="form.quantity" :min="quote.goods.min" :max="maxQty" :disabled="!option" />
            <span class="unit">{{ quote.goods.unit }}</span>
          </el-form-item>
          <el-form-item label="意向打手">
            <el-select v-model="form.boosterIds" multiple :multiple-limit="2" clearable placeholder="不指定（最多 2 人，只列当前可接单的）" style="width: 360px">
              <el-option v-for="b in quote.boosters" :key="b.id" :label="b.name + (b.family ? '（小窝）' : '')" :value="b.id">
                <span class="person-option">
                  <span class="portrait"><BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" :kook-avatar="b.kookAvatar" /></span>
                  <span class="ellipsis">{{ b.name }}</span>
                  <span v-if="b.family" class="pill brand">小窝</span>
                </span>
              </el-option>
            </el-select>
          </el-form-item>
        </el-form>
      </div>
    </div>

    <div class="panel">
      <h3 class="panel-title">下单资料</h3>
      <el-form label-width="90px" class="inline-form">
        <el-form-item label="联系方式" required>
          <el-radio-group v-model="form.contactType">
            <el-radio-button v-for="c in CONTACTS" :key="c.value" :value="c.value">{{ c.label }}</el-radio-button>
          </el-radio-group>
          <el-input v-model="form.contact" maxlength="50" :placeholder="form.contactType === 'kook' ? 'KOOK 昵称' : '号码'" style="width: 240px; margin-left: 12px" />
        </el-form-item>
        <el-form-item label="游戏 ID" required>
          <el-input v-model="form.gameId" maxlength="50" style="width: 300px" />
        </el-form-item>
        <el-form-item label="组队码" required>
          <el-input v-model="form.teamCode" maxlength="50" style="width: 300px" />
          <span class="muted small hint-inline">之后可以在订单详情里改</span>
        </el-form-item>
        <el-form-item v-for="(f, i) in quote?.goods.form || []" :key="f.label" :label="f.label" :required="f.required">
          <el-input v-model="form.form[i]" maxlength="50" style="width: 300px" />
        </el-form-item>
        <el-form-item label="后台备注">
          <el-input v-model="form.remark" maxlength="200" show-word-limit placeholder="比如期望开局时间、顾客特殊要求" style="width: 420px" />
          <div class="muted small field-hint">只有客服和管理员能看到，顾客和打手都看不到。要让打手知道的事，派单时写在派单备注里。</div>
        </el-form-item>
      </el-form>
      <p class="muted small">联系方式、游戏 ID、组队码不会出现在 KOOK 卡片上；接单打手在服务开始后才能看到游戏 ID 和组队码。</p>
    </div>

    <div class="panel bar">
      <span class="muted">合计</span>
      <b class="num total">{{ yuan(amount) }}</b>
      <span v-if="missing" class="muted small">{{ missing }}</span>
      <span class="spacer" />
      <el-button type="primary" :loading="submitting" :disabled="!!missing" @click="submit">提交订单</el-button>
    </div>
  </template>
</template>

<style scoped>
.person-option {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
  height: 100%;
}
.portrait {
  flex: none;
  width: 24px;
  height: 24px;
  overflow: hidden;
  border-radius: 50%;
}
.opt-meta {
  flex: none;
  margin-left: auto;
  font-size: 12px;
  color: var(--text-3);
}
.who {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.quote {
  margin-top: 14px;
}
.group {
  margin-top: 12px;
}
.group-name {
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 600;
}
.options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 120px;
  padding: 8px 12px;
  text-align: left;
  font: inherit;
  font-size: 13px;
  color: var(--el-text-color-primary);
  background: #fff;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.option b {
  font-size: 16px;
  color: var(--price);
}
.option small {
  font-size: 12px;
  color: var(--text-3);
}
.option.on {
  border-color: var(--brand);
  background: var(--brand-tint);
}
.option.off {
  cursor: not-allowed;
  opacity: 0.55;
}
.inline-form {
  margin-top: 14px;
}
.unit,
.hint-inline {
  margin-left: 10px;
}
.field-hint {
  width: 100%;
  line-height: 1.5;
  margin-top: 4px;
}
.bar {
  display: flex;
  gap: 12px;
  align-items: center;
}
.bar .spacer {
  flex: 1;
}
.total {
  font-size: 22px;
  color: var(--price);
}
.done h3 {
  margin: 0 0 8px;
}
.done p {
  margin: 4px 0;
}
.done .actions {
  margin-top: 16px;
}
</style>
