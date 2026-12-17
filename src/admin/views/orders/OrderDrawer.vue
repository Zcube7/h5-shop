<script setup>
// 订单详情抽屉：挂在布局里只放一份，任何页面调 admin.openOrder(id) 打开
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, Delete, Plus } from '@element-plus/icons-vue'
import { DELIVER_MODE_TEXT, FORM_VISIBLE_TEXT, SERVICE_STATUSES, STATUS_META } from '@/constants/order'
import { REAL_BACKEND } from '@/config'
import { businessFields } from '../../utils/serviceFields'
import { formatOrderOption } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'
import { goodsApi, ordersApi, settingsApi, workApi } from '../../api'
import DispatchDialog from '../work/DispatchDialog.vue'
import ReservationAction from '../work/ReservationAction.vue'
import StatusTag from '../../components/StatusTag.vue'
import EmptyState from '../../components/EmptyState.vue'
import OrderSteps from '../../components/OrderSteps.vue'
import UserCell from '../../components/UserCell.vue'
import VipTag from '../../components/VipTag.vue'
import { useAuthStore } from '../../stores/auth'
import { useAdminStore } from '../../stores/admin'
import { copy } from '../../utils/clipboard'
import { dateTime, yuan } from '../../utils/fmt'
import { hallSizeOf } from '../../utils/hallLink'

// 能做的操作由接口按订单状态和角色算好（order.actions），这里只管按它显示按钮
const ALIAS = {
  deliver: ['deliver', 'deliverStock'],
  review: ['review'],
  dispatch: ['dispatch', 'redispatch'],
  rejectReport: ['reject'],
}

const admin = useAdminStore()
const auth = useAuthStore()
const staffDetails = computed(() => REAL_BACKEND && ['admin', 'cs'].includes(auth.role))
const canEditTeamCode = computed(() => staffDetails.value && order.value?.canEditTeamCode &&
  ['dispatching', 'assigned', 'awaitingStart', 'serving'].includes(order.value.status))
const order = ref(null)
const loading = ref(false)
const busy = ref(false)
const remark = ref('')
const savingRemark = ref(false)

const visible = computed({
  get: () => !!admin.orderId,
  set: (v) => {
    if (!v) admin.orderId = ''
  },
})

let revision = 0
async function load(id, refresh = false) {
  const request = ++revision
  loading.value = true
  try {
    const o = await ordersApi.detail(id)
    if (admin.orderId !== id || request !== revision) return
    // 打手在另一页接单时更新进度，保留客服尚未保存的备注。
    if (!refresh || !order.value || remark.value === (order.value.adminRemark || '')) remark.value = o.adminRemark || ''
    order.value = o
  } catch {
    if (!refresh && request === revision && admin.orderId === id) admin.orderId = ''
  } finally {
    if (request === revision) loading.value = false
  }
}

watch(
  () => admin.orderId,
  (id, _, onCleanup) => {
    if (!id) return
    if (order.value?.id !== id) order.value = null
    load(id)
    const onStorage = (event) => {
      if (['h5shop:orders', 'h5shop:users', 'h5shop:staff', 'h5shop:settings'].includes(event.key) && !busy.value && !savingRemark.value) load(id, true)
    }
    const refresh = () => { if (!loading.value && !busy.value && !savingRemark.value) load(id, true) }
    window.addEventListener('storage', onStorage)
    if (REAL_BACKEND) window.addEventListener('focus', refresh)
    // 其他浏览器的报名、接单和开始服务不会触发本页的 storage 事件。
    const timer = window.setInterval(() => {
      if (!document.hidden && !loading.value && !busy.value && !savingRemark.value && SERVICE_STATUSES.includes(order.value?.status)) load(id, true)
    }, 15_000)
    onCleanup(() => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('focus', refresh)
      window.clearInterval(timer)
    })
  },
  { immediate: true },
)

function has(action) {
  if (!order.value || (REAL_BACKEND && ['refund', 'deliver'].includes(action))) return false
  if ((action === 'confirm' || action === 'rejectReport') && (!admin.canReviewReports || order.value.status !== 'confirming')) return false
  return (ALIAS[action] || [action]).some((key) => order.value.actions?.includes(key))
}
const anyAction = computed(() => ['cancel', 'refund', 'aftersale', 'deliver', 'review', 'dispatch', 'withdraw', 'confirm', 'rejectReport', 'release', 'start'].some(has))
const isService = computed(() => order.value?.goods.deliverMode === 'service')
const hallOpen = computed(() => order.value?.status === 'dispatching' && (!order.value.offlineService || order.value.releasedAt != null))
const aftersaleNote = '系统只记录售后结果，退款由客服在平台外办理，不会自动退款。'
const pair = computed(() => order.value?.boosters?.length === 2)
const acceptedCount = computed(() => order.value?.boosters?.filter((b) => b.accepted).length || 0)
const teamNames = computed(() => pair.value ? order.value.boosters.map((b) => b.name).join('、') : order.value?.booster?.name || '')
const reports = computed(() => [...(order.value?.reports || [])].reverse())
const reportSection = ref(null)
const revoked = computed(() => order.value?.status === 'refunded')
// 被拒绝过、现在不在退款中：显示上次的拒绝原因
const rejected = computed(() => !!order.value?.refundRejectReason && order.value.status !== 'refunding')
// 新的在上；同一时刻的按记录先后倒排（先倒序再稳定排序）
const events = computed(() => [...(order.value?.events || [])].reverse().sort((a, b) => b.at - a.at))
function eventText(e) {
  if (!isService.value) return e.text
  if (e.text === '支付成功') return '旧版模拟支付记录'
  if (e.text === '商家同意退款，款项原路退回') return '旧版模拟退款记录'
  return e.text
}

const headline = computed(() => {
  const o = order.value
  if (!o) return ''
  switch (o.status) {
    case 'pending':
      return `等待买家付款，${dateTime(o.expireAt)} 前没付款会自动取消`
    case 'dispatching':
      return hallOpen.value ? '已开放报名，等待客服派单。' : '可直接派单，也可先放入抢单大厅让打手报名。'
    case 'assigned':
      return pair.value ? `已接单 ${acceptedCount.value}/2。两人都接单后，由客服开始服务。改派后需重新接单。` : `已派给 ${teamNames.value}，等待接单。`
    case 'awaitingStart':
      return `${teamNames.value} 已接单。请在线下核对款项和服务时间，准备就绪后点击「开始服务」。`
    case 'serving':
      return `${teamNames.value} 正在服务${o.startedAt ? '（' + dateTime(o.startedAt) + ' 开始）' : ''}`
    case 'confirming':
      return admin.canReviewReports ? '请核对报单说明和截图，确认完成或驳回补充。' : '打手已报单，等待管理员审核。'
    case 'delivering':
      return o.goods.deliverMode === 'card' ? '付款时卡密不够，已转为人工发货：补充卡密后可以从库存发，也可以手动填写' : '买家已付款，等你发货'
    case 'completed':
      return `${o.goods.deliverMode === 'service' ? '已完成' : '已交付'} · ${dateTime(o.deliveredAt)}`
    case 'refunding':
      return `已申请售后，等待审核。申请前为「${STATUS_META[o.refundFrom]?.text || '已完成'}」。`
    case 'refunded':
      return `已登记售后结果 · ${dateTime(o.refundedAt)}`
    case 'cancelled':
      return `${o.cancelReason || '订单已取消'} · ${dateTime(o.cancelledAt)}`
    default:
      return ''
  }
})

const textLen = (s) => Array.from(String(s || '').trim()).length
const optionalReason = (v) => textLen(v) <= 50 || '最多 50 个字'
function lostNote(o) {
  if (o.goods.deliverMode === 'service') return o.boosters?.length === 2 ? '通过后两名打手均不计收入。' : '通过后本单不计打手收入。'
  if (!o.deliverables.length) return ''
  return o.goods.deliverMode === 'card' ? '已发出的卡密会标为「已失效」，不会回到库存。' : '已交付的内容会标为「已失效」。'
}

/** 执行一个订单操作：成功后换成接口返回的新订单；状态已经变了（409）就重新加载 */
async function run(fn, okText) {
  const id = order.value.id
  busy.value = true
  try {
    const updated = await fn()
    onServiceUpdated(updated)
    ElMessage.success(okText)
    return true
  } catch (err) {
    if (err?.code === 409) {
      if (admin.orderId === id) load(id, true)
      admin.changed()
    }
    return false
  } finally {
    busy.value = false
  }
}

async function ask(kind, title, message, opts = {}) {
  const o = { cancelButtonText: '再想想', ...opts }
  try {
    if (kind === 'prompt') {
      const { value } = await ElMessageBox.prompt(message, title, o)
      return { value: (value || '').trim() }
    }
    await ElMessageBox.confirm(message, title, o)
    return { value: '' }
  } catch {
    return null
  }
}

async function editTeamCode() {
  if (!canEditTeamCode.value || busy.value) return
  const o = order.value
  const r = await ask('prompt', '修改组队码', '请与买家核对组队码。打手只能在服务进行中查看。', {
    inputValue: o.teamCode || '',
    inputPlaceholder: '1 到 50 个字符',
    inputValidator: (v) => {
      const code = (v || '').trim()
      if (!code || [...code].length > 50) return '请输入 1 到 50 个字符的组队码'
      if (code === o.teamCode) return '请输入新的组队码'
      return true
    },
    confirmButtonText: '保存',
  })
  if (r && admin.orderId === o.id && canEditTeamCode.value) {
    run(() => ordersApi.teamCode(o.id, r.value, o.version), '组队码已更新')
  }
}

async function cancelOrder() {
  const o = order.value
  const card = o.goods.deliverMode === 'card' ? '，锁定的卡密放回库存' : ''
  const message = isService.value
    ? (o.releasedAt != null ? '取消后将关闭报名并清除已有报名记录。' : '取消后此单将无法派单。') + '如涉及款项，请在平台外处理。'
    : `取消后买家不能再付款${card}。`
  const r = await ask('prompt', '取消订单', message + '可选填取消原因，买家可见。', {
    confirmButtonText: '取消订单',
    inputPlaceholder: '比如：买家要求取消',
    inputValidator: optionalReason,
  })
  if (r) run(() => ordersApi.cancel(o.id, r.value, o.version), '订单已取消')
}

async function refund() {
  const o = order.value
  const r = await ask('prompt', '登记退款', `订单金额 ${yuan(o.amount)}。${aftersaleNote}${lostNote(o)}可选填原因，买家可见。`, {
    confirmButtonText: '确认登记',
    confirmButtonClass: 'el-button--danger',
    inputPlaceholder: isService.value ? '例如，无法按约定时间安排服务' : '比如：商品暂时无法发货',
    inputValidator: optionalReason,
  })
  if (r) run(() => ordersApi.refund(o.id, r.value, o.version), '已登记退款，请在线下处理款项')
}

// 顾客在 KOOK 上找客服要售后（或订单记在不能登录的代管账号下）：客服代为登记，之后照常审核。
async function aftersale() {
  const o = order.value
  const r = await ask('prompt', '代登记售后', `替顾客登记售后，订单进入「售后审核中」，服务暂停。之后照常由「同意售后 / 拒绝售后」处理。原因会显示在订单记录里。`, {
    confirmButtonText: '登记售后',
    inputPlaceholder: '例如：顾客在 KOOK 反馈打手中途离开，要求退款',
    inputValidator: (v) => (!textLen(v) ? '请填写售后原因' : optionalReason(v)),
  })
  if (r) run(() => ordersApi.aftersale(o.id, r.value, o.version), '已登记售后，请在审核里处理')
}

async function approve() {
  const o = order.value
  const r = await ask('confirm', '同意售后', `订单金额 ${yuan(o.amount)}。${aftersaleNote}${lostNote(o)}`, {
    confirmButtonText: '同意售后',
    type: 'warning',
  })
  if (r) run(() => ordersApi.review(o.id, true, undefined, o.version), '已同意售后，涉及退款请在线下办理')
}

async function reject() {
  const o = order.value
  const back = STATUS_META[o.refundFrom]?.text || '已完成'
  const r = await ask('prompt', '拒绝售后', `拒绝后订单回到「${back}」，买家能看到拒绝原因。`, {
    confirmButtonText: '拒绝售后',
    inputPlaceholder: isService.value ? '请说明服务完成情况和拒绝售后的原因' : '比如：兑换码已使用，无法退款',
    inputValidator: (v) => (!textLen(v) ? '请填写拒绝原因' : optionalReason(v)),
  })
  if (r) run(() => ordersApi.review(o.id, false, r.value, o.version), '已拒绝售后申请')
}

// ---------- 陪玩服务：派单、撤回、确认、驳回、改分成 ----------
const dispatchOpen = ref(false)
function onServiceUpdated(o) {
  admin.changed()
  if (!admin.orderId || (o && o.id !== admin.orderId)) return
  if (!o) return load(admin.orderId, true)
  // 不让提交前发出的刷新请求覆盖新状态。
  revision++
  loading.value = false
  if (!remarkDirty.value) remark.value = o.adminRemark || ''
  order.value = o
}

async function withdraw() {
  const o = order.value
  const serving = o.status === 'serving'
  const message = pair.value ? `将同时撤回 ${teamNames.value} 的派单，整单回到「待派单」。` : '撤回后订单回到「待派单」。'
  const r = await ask('prompt', '撤回订单', message + (serving ? '服务已开始，请填写撤回原因。' : '可以选填撤回原因。'), {
    confirmButtonText: '撤回',
    inputPlaceholder: '比如：买家要求换人',
    inputValidator: (v) => (serving && !textLen(v) ? '请填写原因' : textLen(v) <= 100 || '最多 100 个字'),
  })
  if (r) run(() => workApi.withdraw(o.id, r.value, o.version), '已撤回，订单回到待派单')
}

async function confirmDone() {
  if (!has('confirm')) return
  const o = order.value
  const income = pair.value ? o.boosters.map((b) => `${b.name} ${yuan(b.split)}`).join('、') : `打手 ${yuan(o.split)}`
  const clearTip = !REAL_BACKEND && o.form?.some((f) => f.visible === 'serving') ? '游戏账号和密码会自动清除。' : ''
  const r = await ask('confirm', '确认完成', `确认后本单将计入本月收入（${income}）。${clearTip}`, { confirmButtonText: '确认完成' })
  if (r && order.value?.id === o.id && has('confirm')) run(() => workApi.confirm(o.id, o.version), '审核通过，订单已完成')
}

async function rejectReport() {
  if (!has('rejectReport')) return
  const { id, version } = order.value
  const message = pair.value ? '两人将继续服务，任意一人可重新报单。两名打手都能看到驳回原因。' : '订单回到「进行中」，打手可查看原因并重新报单。'
  const r = await ask('prompt', '驳回报单', message, {
    confirmButtonText: '驳回',
    inputPlaceholder: '比如：截图看不到战绩，请补一张结算截图',
    inputValidator: (v) => (!textLen(v) ? '请填写驳回原因' : textLen(v) <= 100 || '最多 100 个字'),
  })
  if (r && order.value?.id === id && has('rejectReport')) run(() => workApi.rejectReport(id, r.value, version), '报单已驳回')
}

const sp = reactive({ open: false, types: [], type: '', ratio: 0, version: undefined })
async function openSplit() {
  const s = await settingsApi.get().catch(() => null)
  if (!s) return
  sp.types = s.orderTypes
  sp.type = sp.types.some((t) => t.id === order.value.orderType) ? order.value.orderType : sp.types[0]?.id
  sp.ratio = order.value.ratio
  sp.version = order.value.version
  sp.open = true
}
function onSplitType(id) {
  const t = sp.types.find((x) => x.id === id)
  if (t) sp.ratio = t.ratio
}
async function submitSplit() {
  if (order.value.version !== sp.version) {
    sp.open = false
    return ElMessage.warning('订单已更新，请重新核对分成')
  }
  if (await run(() => workApi.split(order.value.id, sp.type, sp.ratio, sp.version), '分成已修改')) sp.open = false
}
const splitPreview = computed(() => (order.value ? Math.round((order.value.amount * (Number(sp.ratio) || 0)) / 100) : 0))

// ---------- 发货 ----------
const dlg = reactive({ open: false, canStock: false, stock: 0, fromStock: false, groups: [] })

// 抽屉关了或换了订单（比如按浏览器返回键换了页面），发货弹窗跟着关，不然它会留在别的页面上
watch(
  () => admin.orderId,
  () => {
    dlg.open = false
  },
)

async function openDeliver() {
  const o = order.value
  // 字段名按商品当前的设置预填（商品删了就给一个通用的）
  const g = await goodsApi.detail(o.goods.id, { silent: true }).catch(() => null)
  const labels = g?.deliver?.fields?.length ? g.deliver.fields : ['交付内容']
  dlg.canStock = o.goods.deliverMode === 'card' && !!g
  dlg.stock = g?.cardStats?.unused ?? 0
  dlg.fromStock = dlg.canStock && dlg.stock >= o.quantity
  dlg.groups = Array.from({ length: o.quantity }, () => ({ fields: labels.map((label) => ({ label, value: '' })) }))
  dlg.open = true
}

const newGroup = () => ({ fields: dlg.groups[0]?.fields.map((f) => ({ label: f.label, value: '' })) || [{ label: '交付内容', value: '' }] })

async function submitDeliver() {
  const payload = dlg.fromStock ? { fromStock: true } : { groups: dlg.groups }
  if (await run(() => ordersApi.deliver(order.value.id, payload, order.value.version), '已发货')) dlg.open = false
}

// ---------- 备注 ----------
const remarkDirty = computed(() => !!order.value && remark.value.trim() !== (order.value.adminRemark || ''))

async function saveRemark() {
  savingRemark.value = true
  try {
    const updated = await ordersApi.remark(order.value.id, remark.value, order.value.version)
    onServiceUpdated(updated)
    if (updated.id === admin.orderId) remark.value = updated.adminRemark
    ElMessage.success('备注已保存')
  } catch (err) {
    if (err?.code === 409 && admin.orderId) load(admin.orderId, true)
  } finally {
    savingRemark.value = false
  }
}

/** 备注改了没保存，离开前问一下 */
async function canLeave() {
  if (!remarkDirty.value) return true
  return !!(await ask('confirm', '备注还没保存', '离开后这次修改的备注会丢失，确定离开吗？', { confirmButtonText: '不保存，离开', type: 'warning' }))
}

async function beforeClose(done) {
  if (await canLeave()) done()
}

async function openBuyer() {
  if (await canLeave()) admin.openUser(order.value.buyer.id)
}
</script>

<template>
  <el-drawer v-model="visible" size="min(580px, 100vw)" append-to-body :before-close="beforeClose" class="order-drawer">
    <template #header>
      <div v-if="order" class="dh">
        <span>订单</span>
        <span class="mono">{{ order.id }}</span>
        <el-button link :icon="CopyDocument" title="复制订单号" @click="copy(order.id, '订单号已复制')" />
      </div>
      <span v-else>订单详情</span>
    </template>

    <div v-loading="loading && !order" class="body">
      <template v-if="order">
        <div class="status-box" :class="'st-' + order.status">
          <div class="status-line">
            <span v-if="isService && order.status === 'refunding'" class="pill warn dot big-pill">售后审核中</span>
            <span v-else-if="isService && revoked" class="pill dot big-pill">售后已处理</span>
            <StatusTag v-else :status="order.status" class="big" />
            <span class="grow" />
            <span class="total"><span class="muted">订单金额</span><b class="money">{{ yuan(order.amount) }}</b></span>
          </div>
          <div class="headline">{{ headline }}</div>
          <el-button v-if="order.status === 'confirming' && reports.length" link type="primary" @click="reportSection?.scrollIntoView({ block: 'start' })">
            查看报单和截图（{{ reports[0].images.length }} 张）
          </el-button>
          <div v-if="hallOpen" class="sub">抢单大厅需 {{ hallSizeOf(order) }} 人 · 已报名 {{ order.hallCount || 0 }} 人</div>
          <div v-if="order.status === 'refunding'" class="sub">
            售后原因：{{ order.refundReason }} · 申请于 {{ dateTime(order.refundRequestedAt) }}
          </div>
          <div v-if="order.status === 'refunding' || revoked" class="sub warn">{{ aftersaleNote }}</div>
          <div v-if="rejected" class="sub warn">上次售后申请已拒绝：{{ order.refundRejectReason }}（{{ dateTime(order.refundRejectedAt) }}）</div>
          <OrderSteps :order="order" class="steps" />
        </div>

        <section class="drawer-section">
          <h4>商品</h4>
          <div class="goods-cell">
            <img :src="order.goods.image.url" alt="" />
            <div class="t">
              <div>{{ order.goods.title }}</div>
              <div v-if="order.goods.optionLabel">{{ formatOrderOption(order.goods) }}</div>
              <div v-if="order.goods.retired" class="muted">历史商品 · 已下架</div>
              <div v-if="order.goods.benefit" class="muted">VIP{{ order.goods.vipLevel }} · {{ order.goods.benefit }} {{ order.goods.rate / 10 }} 折</div>
              <div class="muted meta">
                {{ yuan(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }} · {{ DELIVER_MODE_TEXT[order.goods.deliverMode] }} · {{ order.goods.id }}
              </div>
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h4>买家</h4>
          <div class="buyer" title="查看用户详情" @click="openBuyer">
            <UserCell :user="order.buyer" />
            <VipTag :level="order.buyer.vipLevel" />
            <span class="grow" />
            <el-button link type="primary">用户详情</el-button>
          </div>
          <div class="kv">
            <span class="k">买家留言</span>
            <span class="v">{{ order.remark || '—' }}</span>
          </div>
        </section>

        <template v-if="isService">
          <section class="drawer-section">
            <h4>下单信息</h4>
            <div class="kv"><span class="k">意向打手</span><span class="v">{{ preferredBoosterNames(order) || '不指定' }}</span></div>
            <template v-if="staffDetails">
              <div class="kv">
                <span class="k">{{ ({ qq: 'QQ', wechat: '微信', kook: 'KOOK' })[order.contactType] || '联系方式' }}</span>
                <span class="v">{{ order.contact || '—' }}</span>
                <el-button v-if="order.contact" link :icon="CopyDocument" title="复制联系方式" @click="copy(order.contact)" />
                <span class="pill">仅客服和管理员</span>
              </div>
              <div class="kv">
                <span class="k">游戏 ID</span><span class="v">{{ order.gameId || '—' }}</span>
                <el-button v-if="order.gameId" link :icon="CopyDocument" title="复制游戏 ID" @click="copy(order.gameId)" />
              </div>
              <div class="kv">
                <span class="k">组队码</span><span class="v">{{ order.teamCode || '—' }}</span>
                <el-button v-if="order.teamCode" link :icon="CopyDocument" title="复制组队码" @click="copy(order.teamCode)" />
                <el-button v-if="canEditTeamCode" link type="primary" :disabled="busy || savingRemark" @click="editTeamCode">修改组队码</el-button>
              </div>
            </template>
            <div v-for="f in businessFields(order.form)" :key="f.label" class="kv">
              <span class="k">{{ f.label }}</span>
              <span class="v" :class="{ secret: f.visible === 'serving' }">{{ f.cleared ? '（订单结束，已清除）' : f.value || '—' }}</span>
              <span class="pill" :class="f.visible === 'booster' ? 'good' : f.visible === 'serving' ? 'warn' : ''">{{ FORM_VISIBLE_TEXT[f.visible] }}</span>
            </div>
          </section>

          <section class="drawer-section">
            <h4>服务</h4>
            <div class="kv"><span class="k">负责客服</span><span class="v">{{ order.cs?.name || '—' }}</span></div>
            <div v-if="order.assistedBy" class="kv"><span class="k">代客下单</span><span class="v">{{ order.assistedBy.name }}</span></div>
            <template v-if="pair">
              <div v-for="(b, i) in order.boosters" :key="b.id" class="kv">
                <span class="k">打手 {{ i + 1 }}</span>
                <span class="v">{{ b.name }}</span>
                <span class="pill dot" :class="{ good: b.accepted }">{{ b.accepted ? '已接单' : '未接单' }}</span>
                <span class="money">{{ revoked ? '不计收入' : '分成 ' + yuan(b.split) }}</span>
              </div>
            </template>
            <div v-else class="kv"><span class="k">打手</span><span class="v">{{ order.booster?.name || '还没派单' }}</span></div>
            <div v-if="order.dispatchNote" class="kv"><span class="k">派单备注</span><span class="v">{{ order.dispatchNote }}</span></div>
            <div v-if="order.dispatchedAt" class="kv"><span class="k">派单时间</span><span class="v">{{ dateTime(order.dispatchedAt) }}</span></div>
            <div v-if="order.acceptedAt" class="kv"><span class="k">{{ pair ? '全员接单' : '接单时间' }}</span><span class="v">{{ dateTime(order.acceptedAt) }}</span></div>
            <div v-if="order.startedAt" class="kv"><span class="k">开始服务</span><span class="v">{{ dateTime(order.startedAt) }}</span></div>
            <div class="kv">
              <span class="k">{{ pair ? '打手总分成' : '打手分成' }}</span>
              <span class="v">
                {{ order.orderTypeName }} · {{ order.ratio }}% · <b class="money">{{ yuan(order.split) }}</b>
                <span class="muted">{{ order.incomeCounted ? '（已计入打手收入）' : revoked || order.status === 'cancelled' ? '（不计收入）' : '（完成后计入）' }}</span>
              </span>
              <el-button v-if="has('split')" link type="primary" size="small" @click="openSplit">修改</el-button>
            </div>
          </section>

          <section ref="reportSection" class="drawer-section">
            <h4>报单记录</h4>
            <EmptyState v-if="!reports.length" compact text="还没有报单" />
            <div v-for="(r, i) in reports" :key="i" class="report">
              <div class="r-head">
                <b>第 {{ reports.length - i }} 次</b>
                <span class="muted">{{ dateTime(r.at) }}</span>
                <span v-if="r.rejectedAt" class="pill bad">已驳回</span>
              </div>
              <div>{{ r.text }}</div>
              <div v-if="r.images.length" class="r-imgs">
                <el-image v-for="(u, j) in r.images" :key="j" :src="u" fit="cover" :preview-src-list="r.images" :initial-index="j" preview-teleported />
              </div>
              <div v-if="r.rejectedAt" class="r-reject">驳回原因：{{ r.rejectReason }}（{{ dateTime(r.rejectedAt) }}）</div>
            </div>
          </section>
        </template>

        <section v-if="!REAL_BACKEND && (!isService || order.deliverables.length)" class="drawer-section">
          <h4>
            交付内容
            <span v-if="revoked && order.deliverables.length" class="pill">已失效</span>
          </h4>
          <div v-if="!order.deliverables.length" class="muted">{{ order.status === 'delivering' ? '还没有发货' : '没有交付内容' }}</div>
          <div v-for="(g, gi) in order.deliverables" :key="gi" class="dv-group" :class="{ revoked }">
            <div v-if="g.title" class="dv-title">{{ g.title }}</div>
            <div v-for="(f, fi) in g.fields" :key="fi" class="kv">
              <span class="k">{{ f.label }}</span>
              <span class="v mono">{{ f.value }}</span>
              <el-button link :icon="CopyDocument" title="复制" @click="copy(f.value)" />
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h4>订单信息</h4>
          <div class="kv"><span class="k">下单时间</span><span class="v">{{ dateTime(order.createdAt) }}</span></div>
          <div v-if="order.releasedAt != null" class="kv"><span class="k">开放报名</span><span class="v">{{ dateTime(order.releasedAt) }}</span></div>
          <div v-if="!isService && order.paidAt" class="kv"><span class="k">付款时间</span><span class="v">{{ dateTime(order.paidAt) }}</span></div>
          <div v-if="order.deliveredAt" class="kv"><span class="k">{{ isService ? '完成时间' : '交付时间' }}</span><span class="v">{{ dateTime(order.deliveredAt) }}</span></div>
          <template v-if="order.refundRequestedAt">
            <div class="kv"><span class="k">售后原因</span><span class="v">{{ order.refundReason }}</span></div>
            <div class="kv"><span class="k">申请售后</span><span class="v">{{ dateTime(order.refundRequestedAt) }}</span></div>
          </template>
          <div v-if="order.refundedAt" class="kv"><span class="k">售后处理时间</span><span class="v">{{ dateTime(order.refundedAt) }}</span></div>
          <div v-if="order.cancelledAt" class="kv"><span class="k">取消时间</span><span class="v">{{ dateTime(order.cancelledAt) }}</span></div>
        </section>

        <section class="drawer-section">
          <h4>处理记录</h4>
          <el-timeline class="timeline">
            <el-timeline-item v-for="(e, i) in events" :key="i" :timestamp="dateTime(e.at)" :type="i === 0 ? 'primary' : ''" placement="top">
              {{ eventText(e) }}<span v-if="e.by" class="muted by"> · {{ e.by }}</span>
            </el-timeline-item>
          </el-timeline>
        </section>

        <section class="drawer-section">
          <h4>后台备注 <span class="muted note">只有后台能看到</span></h4>
          <el-input v-model="remark" type="textarea" :rows="3" maxlength="200" show-word-limit :placeholder="isService ? '例如，已与买家确认服务时间和套餐' : '比如：已和买家沟通，补发了兑换码'" />
          <div class="remark-bar">
            <el-button size="small" type="primary" plain :disabled="!remarkDirty" :loading="savingRemark" @click="saveRemark">保存备注</el-button>
          </div>
        </section>
      </template>
    </div>

    <template v-if="order && anyAction" #footer>
      <div class="footer">
        <el-button v-if="has('cancel')" :loading="busy" @click="cancelOrder">取消订单</el-button>
        <ReservationAction v-if="visible && (has('release') || has('start'))" :order="order" :disabled="busy || savingRemark || loading" @done="onServiceUpdated" />
        <el-button v-if="has('refund')" type="danger" plain :loading="busy" @click="refund">登记退款</el-button>
        <el-button v-if="has('aftersale')" type="warning" plain :loading="busy" @click="aftersale">代登记售后</el-button>
        <el-button v-if="has('review')" :loading="busy" @click="reject">拒绝售后</el-button>
        <el-button v-if="has('review')" type="primary" :loading="busy" @click="approve">同意售后</el-button>
        <el-button v-if="has('deliver')" type="primary" :loading="busy" @click="openDeliver">发货</el-button>
        <el-button v-if="has('withdraw')" :loading="busy" @click="withdraw">撤回</el-button>
        <el-button v-if="has('rejectReport')" :loading="busy" @click="rejectReport">驳回报单</el-button>
        <el-button v-if="has('confirm')" type="primary" :loading="busy" @click="confirmDone">确认完成</el-button>
        <el-button v-if="has('dispatch')" type="primary" :loading="busy" @click="dispatchOpen = true">{{ has('redispatch') ? '改派' : '派单' }}</el-button>
      </div>
    </template>
  </el-drawer>

  <DispatchDialog v-model="dispatchOpen" :order="order" @done="onServiceUpdated" />

  <el-dialog v-model="sp.open" title="修改订单类型和分成" width="440px" append-to-body>
    <el-form label-width="90px">
      <el-form-item label="订单类型">
        <el-select v-model="sp.type" @change="onSplitType">
          <el-option v-for="t in sp.types" :key="t.id" :label="`${t.name}（默认 ${t.ratio}%）`" :value="t.id" />
        </el-select>
      </el-form-item>
      <el-form-item :label="pair ? '总分成比例' : '打手分成'">
        <el-input-number v-model="sp.ratio" :min="0" :max="100" :step="5" />
        <span class="muted" style="margin-left: 8px">%</span>
      </el-form-item>
      <el-form-item :label="pair ? '打手合计' : '打手拿到'">
        <b class="money">{{ yuan(splitPreview) }}</b>
        <span class="muted" style="margin-left: 8px">店铺留 {{ yuan((order?.amount || 0) - splitPreview) }}</span>
      </el-form-item>
      <template v-if="pair">
        <el-form-item v-for="(b, i) in order.boosters" :key="b.id" :label="'打手 ' + (i + 1)">
          <span class="member-share">{{ b.name }} · {{ yuan(i === 0 ? Math.ceil(splitPreview / 2) : Math.floor(splitPreview / 2)) }}</span>
        </el-form-item>
        <p class="muted">两人均分，无法平分时第 1 位打手多得 1 分钱。</p>
      </template>
    </el-form>
    <p class="muted" style="margin: 0; font-size: 12px">只改这一单。修改会记进处理记录。</p>
    <template #footer>
      <el-button @click="sp.open = false">取消</el-button>
      <el-button type="primary" :loading="busy" @click="submitSplit">保存</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="dlg.open" title="发货" width="600px" append-to-body :close-on-click-modal="false">
    <template v-if="order">
      <el-radio-group v-if="dlg.canStock" v-model="dlg.fromStock" class="dlg-mode">
        <el-radio :value="true" :disabled="dlg.stock < order.quantity">从卡密库存发（可售 {{ dlg.stock }} 条）</el-radio>
        <el-radio :value="false">手动填写</el-radio>
      </el-radio-group>
      <p v-if="dlg.fromStock" class="muted">从库存取 {{ order.quantity }} 条可售卡密交付给买家，这些卡密记为已售。</p>
      <template v-else>
        <p class="muted dlg-tip">
          买家会在订单详情里看到这些内容。买了 {{ order.quantity }} 件，最多填 {{ order.quantity }} 份；每份最多 6 项。
        </p>
        <div v-for="(g, gi) in dlg.groups" :key="gi" class="dlg-group">
          <div class="dlg-group-head">
            <b>{{ dlg.groups.length > 1 ? `第 ${gi + 1} 份` : '交付内容' }}</b>
            <el-button v-if="dlg.groups.length > 1" link type="danger" @click="dlg.groups.splice(gi, 1)">删除这份</el-button>
          </div>
          <div v-for="(f, fi) in g.fields" :key="fi" class="dlg-row">
            <el-input v-model="f.label" placeholder="名称" maxlength="8" class="dlg-label" />
            <el-input v-model="f.value" placeholder="内容，比如兑换码、网盘链接" maxlength="500" />
            <el-button :icon="Delete" link type="danger" :disabled="g.fields.length === 1" @click="g.fields.splice(fi, 1)" />
          </div>
          <el-button v-if="g.fields.length < 6" :icon="Plus" link type="primary" @click="g.fields.push({ label: '', value: '' })">添加一项</el-button>
        </div>
        <el-button v-if="dlg.groups.length < order.quantity" :icon="Plus" plain size="small" @click="dlg.groups.push(newGroup())">添加一份</el-button>
      </template>
    </template>
    <template #footer>
      <el-button @click="dlg.open = false">取消</el-button>
      <el-button type="primary" :loading="busy" @click="submitDeliver">确认发货</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.dh {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-1);
}
/* 抽屉默认字号是 16px，正文统一成 14px，次要信息 12px */
.body {
  min-height: 300px;
  font-size: 14px;
}
.meta {
  margin-top: 2px;
  font-size: 12px;
}
.status-box {
  padding: 16px 18px 18px;
  margin-bottom: 14px;
  background: #fff;
  border: 1px solid var(--line);
  border-top: 3px solid var(--tone, var(--accent));
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.status-line {
  display: flex;
  gap: 10px;
  align-items: center;
}
.big-pill {
  padding: 4px 12px;
  font-size: 14px;
  line-height: 22px;
}
.total {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: 12px;
  line-height: 1.3;
}
.total b {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-1);
}
.headline {
  margin-top: 10px;
  font-size: 14px;
  font-weight: 500;
  color: var(--text-1);
}
.steps {
  padding-top: 16px;
  margin-top: 14px;
  border-top: 1px dashed var(--line);
}
.headline, .member-share {
  overflow-wrap: anywhere;
}
.sub {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-2);
}
.sub.warn {
  color: var(--warn);
}
/* 每个分组一张小卡片 */
.drawer-section {
  padding: 14px 16px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.drawer-section + .drawer-section {
  margin-top: 12px;
}
.drawer-section h4 {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 10px;
  font-size: 14px;
  font-weight: 650;
}
.drawer-section h4::before {
  content: '';
  flex: none;
  width: 3px;
  height: 13px;
  background: var(--accent);
  border-radius: 2px;
}
.note {
  font-size: 12px;
  font-weight: normal;
}
.goods-cell .t {
  flex: 1;
  overflow-wrap: anywhere;
}
.goods-cell img {
  object-position: center top;
}
.amount {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  font-size: 12px;
}
.amount b {
  font-size: 16px;
}
.buyer {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 10px;
  margin-bottom: 8px;
  cursor: pointer;
  background: var(--fill);
  border: 1px solid var(--line-soft);
  border-radius: 8px;
  transition: border-color 0.15s;
}
.buyer:hover {
  border-color: #cfd8e6;
}
.grow {
  flex: 1;
}
.kv {
  display: flex;
  gap: 12px;
  align-items: baseline;
  padding: 5px 0;
  font-size: 13px;
}
.kv + .kv {
  border-top: 1px dashed var(--line-soft);
}
.kv .k {
  flex: none;
  width: 72px;
  color: var(--text-3);
}
.kv .v {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.dv-group {
  padding: 8px 12px;
  background: var(--fill);
  border-radius: 6px;
}
.dv-group + .dv-group {
  margin-top: 8px;
}
.dv-group.revoked .v {
  color: var(--text-3);
  text-decoration: line-through;
}
.dv-title {
  margin-bottom: 2px;
  font-size: 12px;
  color: var(--text-3);
}
.timeline {
  padding-left: 2px;
}
.timeline :deep(.el-timeline-item) {
  padding-bottom: 12px;
}
.secret {
  font-family: ui-monospace, Consolas, monospace;
  color: #6d42bc;
}
.by {
  font-size: 12px;
}
.report {
  padding: 10px 12px;
  margin-bottom: 8px;
  font-size: 13px;
  background: var(--fill);
  border: 1px solid var(--line-soft);
  border-radius: 8px;
}
.r-head {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 4px;
}
.r-imgs {
  display: flex;
  gap: 6px;
  margin-top: 6px;
}
.r-imgs .el-image {
  width: 96px;
  height: 64px;
  border-radius: 4px;
}
.r-reject {
  margin-top: 6px;
  font-size: 12px;
  color: var(--warn);
}
.remark-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
.footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
.footer .el-button + .el-button {
  margin-left: 0;
}
.dlg-mode {
  margin-bottom: 8px;
}
.dlg-tip {
  margin-top: 0;
}
.dlg-group {
  padding: 10px 12px;
  margin-bottom: 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}
.dlg-group-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
}
.dlg-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
.dlg-label {
  flex: none;
  width: 120px;
}
</style>
