<script setup>
// 打手接齐后等待客服开始服务，开始后才可查看服务资料和报单。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, Edit, Refresh } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import PartnerPanel from './PartnerPanel.vue'
import { REAL_BACKEND } from '@/config'
import { boosterFields } from '../../utils/serviceFields'
import { formatOrderOption } from '@/utils/format'
import EmptyState from '../../components/EmptyState.vue'
import MoneyInput from '../../components/MoneyInput.vue'
import BoosterEditor from '../staff/BoosterEditor.vue'
import { WITHDRAWAL_STATUS_TEXT } from '@/constants/withdrawal'
import { authApi, boosterApi } from '../../api'
import { useAuthStore } from '../../stores/auth'
import { copy } from '../../utils/clipboard'
import { demoScreenshot, duration, waitLevel } from '../../utils/demo'
import { dateTime, yuan } from '../../utils/fmt'
import { compressImage } from '../../utils/file'

const TABS = [
  { key: 'assigned', title: '待接单', wait: '派单后已等' },
  { key: 'awaitingStart', title: '待开始', wait: '接单后已等' },
  { key: 'serving', title: '进行中', wait: '已服务' },
  { key: 'confirming', title: '待确认', wait: '报单后已等' },
  { key: 'completed', title: '近 30 天完成' },
]

const auth = useAuthStore()
const data = ref(null)
const editing = ref(null)
const loading = ref(false)
const tab = ref('assigned')
const offset = ref(0)
const tick = ref(Date.now())
const now = computed(() => tick.value + offset.value)

let revision = 0
async function load() {
  const request = ++revision
  loading.value = true
  try {
    const d = await boosterApi.workbench()
    if (request !== revision) return
    offset.value = d.serverNow - Date.now()
    tick.value = Date.now()
    // 重新登录后直接显示手头的服务，轮询时不打断打手自己选中的标签。
    if (!data.value && REAL_BACKEND) {
      tab.value = ['assigned', 'serving', 'awaitingStart', 'confirming'].find(key => d.tabs[key]?.length) || 'assigned'
    }
    data.value = d
    auth.name = d.me.name
    if (tab.value === 'income') loadIncome()
    if (tab.value === 'withdrawals') loadWithdrawals()
    if (rep.open && !rep.busy && !d.tabs.serving.some((o) => o.id === rep.order.id && o.actions.includes('report'))) {
      rep.open = false
      ElMessage.info('订单状态已变，当前无需报单')
    }
  } catch {
    /* 静默 */
  } finally {
    if (request === revision) loading.value = false
  }
}

function profileSaved(profile) {
  Object.assign(data.value.me, profile)
  auth.name = profile.name
  auth.avatar = profile.avatar || ''
  auth.kookAvatar = profile.kookAvatar || ''
  load()
}

function refreshOrders() {
  load()
  if (det.open && det.order) openDetail(det.order)
}

function onStorage(event) {
  if (['h5shop:staff', 'h5shop:partners', 'h5shop:orders'].includes(event.key)) refreshOrders()
}

let timer = 0
onMounted(() => {
  load()
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', refreshOrders)
  timer = window.setInterval(() => {
    tick.value = Date.now()
    if (!document.hidden) refreshOrders()
  }, 15_000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', refreshOrders)
})

function waitOf(o) {
  const since = o.stage === 'serving' ? o.startedAt : o.stage === 'awaitingStart' ? o.acceptedAt : null
  return now.value - (since ?? o.stateAt ?? o.dispatchedAt ?? now.value)
}
const waitingForPartner = (o) => o.teamSize === 2 && o.status === 'assigned' && o.acceptedByMe
const teamHint = (o) => {
  if (o.paused) return ''
  if (waitingForPartner(o)) return '你已接单，等待队友接单'
  if (o.actions.includes('accept')) return o.acceptedCount ? '队友已接单，等你接单' : '两人都接单后，等待客服开始服务'
  if (o.actions.includes('report')) return '任意一人可代表两人报单'
  return ''
}
const incomeLabel = (o) => o.status === 'refunded' ? '售后完成，不计收入' : o.incomeCounted ? '本人收入' : '本人预计收入'
const incomeAmount = (o) => o.status === 'refunded' ? '—' : yuan(o.split)
const shareText = (o) => o.teamSize === 2 ? `全组分成 ${o.ratio}%` : `${o.ratio}%`

// ---------- 接单状态 ----------
const switching = ref(false)
async function toggleOnline(v) {
  switching.value = true
  try {
    await authApi.setStatus({ online: v })
    data.value.me.online = v
    data.value.me.shift = v ? 'on' : 'break'
    ElMessage.success(v ? '已开始接单' : '已切到休息，客服派单时会看到你在休息')
  } catch {
    /* 已提示 */
  } finally {
    switching.value = false
  }
}

// ---------- 操作 ----------
const busyId = ref('')
async function run(o, fn, okText) {
  busyId.value = o.id
  try {
    const updated = await fn()
    ElMessage.success(typeof okText === 'function' ? okText(updated) : okText)
  } catch {
    /* 已提示 */
  } finally {
    await load()
    busyId.value = ''
  }
}

async function reasonOf(title, message, placeholder) {
  try {
    const { value } = await ElMessageBox.prompt(message, title, {
      confirmButtonText: '确定',
      cancelButtonText: '再想想',
      inputPlaceholder: placeholder,
      inputValidator: (v) => (!String(v || '').trim() ? '请填写原因' : String(v).trim().length > 100 ? '最多 100 个字' : true),
    })
    return value.trim()
  } catch {
    return null
  }
}

const accept = (o) => run(o, () => boosterApi.accept(o.id, o.version), (updated) =>
  waitingForPartner(updated) ? '已接单，等待队友接单' : '已接单，请等待客服开始服务')

async function decline(o) {
  const message = o.teamSize === 2 ? '拒单后你和队友一起退出，整单退回客服重新派单。' : '拒单后订单退回客服重新派单。'
  const r = await reasonOf('拒单', message + '请填写原因，客服可见。', '比如：这个时间段有别的单了')
  if (r !== null) run(o, () => boosterApi.decline(o.id, r, o.version), '已拒单')
}

async function giveUp(o) {
  const message = o.teamSize === 2 ? '退单后整单退回客服，你和队友都不计收入。' : '退单后订单退回客服，这单不计收入。'
  const r = await reasonOf('退单', message + '请填写原因，客服可见。', '比如：临时有事无法继续')
  if (r !== null) run(o, () => boosterApi.giveUp(o.id, r, o.version), '已退单')
}

// ---------- 报单 ----------
const rep = reactive({ open: false, order: null, text: '', images: [], busy: false })
const fileRef = ref(null)

function openReport(o) {
  Object.assign(rep, { open: true, order: o, text: '', images: [], busy: false })
}

async function onFiles(e) {
  const files = [...(e.target.files || [])]
  e.target.value = ''
  for (const f of files) {
    if (rep.images.length >= 6) return ElMessage.warning('截图最多 6 张')
    try {
      rep.images.push((await compressImage(f, { maxW: 1080, quality: 0.72 })).url)
    } catch (err) {
      ElMessage.error(err.message || '图片处理失败')
    }
  }
}

function addDemoShot() {
  if (rep.images.length >= 6) return ElMessage.warning('截图最多 6 张')
  rep.images.push(demoScreenshot(['结算截图', '战绩截图', '任务截图'][rep.images.length % 3]))
}

async function submitReport() {
  const text = rep.text.trim()
  if (!text) return ElMessage.warning('请写完成说明')
  rep.busy = true
  try {
    await boosterApi.report(rep.order.id, text, rep.images, rep.order.version)
    ElMessage.success('已报单，等待管理员审核')
    rep.open = false
    load()
  } catch (err) {
    if (err?.code === 409) {
      rep.open = false
      load()
    }
  } finally {
    rep.busy = false
  }
}

// ---------- 详情（报单记录） ----------
const det = reactive({ open: false, loading: false, order: null })
let detailRevision = 0
async function openDetail(o) {
  const request = ++detailRevision
  Object.assign(det, { open: true, loading: true, order: o })
  try {
    const detail = await boosterApi.detail(o.id)
    if (request === detailRevision) det.order = detail
  } catch {
    if (request === detailRevision) det.open = false
  } finally {
    if (request === detailRevision) det.loading = false
  }
}

// ---------- 收入明细 ----------
const inc = reactive({ month: '', data: null, loading: false })
let incomeRequest = 0
async function loadIncome(month = inc.month) {
  const request = ++incomeRequest
  inc.loading = true
  try {
    const result = await boosterApi.orders(month)
    if (request !== incomeRequest) return
    inc.data = result
    inc.month = result.month
  } catch {
    /* 已提示 */
  } finally {
    if (request === incomeRequest) inc.loading = false
  }
}
function onTab(name) {
  if (name === 'income') loadIncome()
  if (name === 'withdrawals') loadWithdrawals()
}

// ---------- 余额与提现 ----------
const wd = reactive({ list: [], loading: false, open: false, amount: null, payeeInfo: '', busy: false })
const STATUS_PILL = { pending: 'warn', paid: 'good', rejected: '', voided: 'bad' }
let wdReq = 0
async function loadWithdrawals() {
  const r = ++wdReq
  wd.loading = true
  try {
    const res = await boosterApi.withdrawals()
    if (r !== wdReq) return
    wd.list = res.list
    if (data.value) data.value.ledger = res.ledger
  } catch {
    /* 已提示 */
  } finally {
    if (r === wdReq) wd.loading = false
  }
}
function openWithdraw() {
  const avail = data.value?.ledger?.availableAmount || 0
  if (avail <= 0) return
  Object.assign(wd, { open: true, amount: avail, payeeInfo: '', busy: false })
}
async function submitWithdraw() {
  if (wd.busy) return
  const avail = data.value?.ledger?.availableAmount || 0
  if (!wd.amount || wd.amount <= 0) return ElMessage.warning('请填写有效的提现金额')
  if (wd.amount > avail) return ElMessage.warning('提现金额不能超过当前可提现余额')
  wd.busy = true
  try {
    const res = await boosterApi.applyWithdrawal(wd.amount, wd.payeeInfo.trim())
    if (data.value) data.value.ledger = res.ledger
    ElMessage.success('提现申请已提交，等待客服或管理员线下打款')
    wd.open = false
    tab.value = 'withdrawals'
    await loadWithdrawals()
  } catch {
    /* 已提示 */
  } finally {
    wd.busy = false
  }
}

const list = computed(() => data.value?.tabs[tab.value] || [])
const STAGE_TEXT = { assigned: '待接单', awaitingStart: '待客服开始', serving: '进行中', confirming: '待管理员审核', completed: '已完成', refunded: '售后已处理', refunding: '售后审核中', dispatching: '已退回' }
const stageText = (o) => waitingForPartner(o) ? '等待队友接单' : STAGE_TEXT[o.status] || o.status
</script>

<template>
  <div v-loading="!data && loading" class="booster-page">
    <template v-if="data">
      <div class="panel me">
        <div class="me-name">
          <div class="portrait">
            <BoosterAvatar :id="data.me.id" :name="data.me.name" :avatar="data.me.avatar" :kook-avatar="data.me.kookAvatar" />
          </div>
          <div class="identity">
            <div class="me-title">
              <b class="ellipsis" :title="data.me.name">{{ data.me.name }}</b>
              <span v-if="data.me.rank" class="pill brand">{{ data.me.rank }}</span>
            </div>
            <el-button link type="primary" :icon="Edit" :disabled="switching" @click="editing = data.me">编辑个人资料</el-button>
          </div>
          <el-switch
            :model-value="data.me.online"
            :loading="switching"
            inline-prompt
            active-text="接单中"
            :inactive-text="!data.me.online && data.me.shift === 'off' ? '已下班' : '休息'"
            style="--el-switch-on-color: #047857; --el-switch-off-color: #64748b"
            @change="toggleOnline"
          />
        </div>
        <div class="me-stats">
          <div class="me-stat">
            <span class="muted">本月完成</span>
            <b class="num">{{ data.month.done }} 单</b>
          </div>
          <div class="me-stat income">
            <span class="muted">本月个人收入</span>
            <b class="money num">{{ yuan(data.month.income) }}</b>
          </div>
          <div v-if="data.ledger" class="me-stat wallet">
            <span class="muted">可提现余额</span>
            <b class="num" :class="data.ledger.availableAmount < 0 ? 'bad-text' : 'money'">{{ yuan(data.ledger.availableAmount) }}</b>
          </div>
          <div v-if="data.ledger && data.ledger.lockedAmount" class="me-stat">
            <span class="muted">提现待打款</span>
            <b class="num warn-text">{{ yuan(data.ledger.lockedAmount) }}</b>
          </div>
          <div class="me-stat" :class="{ full: data.me.active >= data.me.maxActive }">
            <span class="muted">手上 / 上限</span>
            <b class="num">{{ data.me.active }} / {{ data.me.maxActive }}</b>
          </div>
        </div>
        <span class="spacer" />
        <div class="me-actions">
          <el-button v-if="data.ledger" type="success" plain :disabled="data.ledger.availableAmount <= 0" @click="openWithdraw">申请提现</el-button>
          <el-button type="primary" @click="$router.push('/b/hall')">抢单大厅</el-button>
          <el-button :icon="Refresh" :loading="loading" circle title="刷新" @click="load" />
        </div>
      </div>

      <PartnerPanel class="partners" @changed="refreshOrders" />
      <div class="panel">
        <el-tabs v-model="tab" @tab-change="onTab">
          <el-tab-pane v-for="t in TABS" :key="t.key" :name="t.key">
            <template #label>
              {{ t.title }}
              <el-badge v-if="t.key !== 'completed' && data.tabs[t.key]?.length" :value="data.tabs[t.key].length" :type="t.key === 'assigned' ? 'danger' : 'info'" class="tab-badge" />
            </template>
          </el-tab-pane>
          <el-tab-pane label="收入明细" name="income" />
          <el-tab-pane label="余额与提现" name="withdrawals" />
        </el-tabs>

        <!-- 订单卡片 -->
        <template v-if="tab !== 'income' && tab !== 'withdrawals'">
          <EmptyState v-if="!list.length" :text="tab === 'assigned' ? '暂时没有新派给你的单' : '没有订单'" />
          <div class="cards">
            <div v-for="o in list" :key="o.id" class="card" :class="['st-' + o.status, { paused: o.paused }]">
              <div class="c-head">
                <img :src="o.goods.image.url" alt="" />
                <div class="c-title">
                  <div class="ellipsis" :title="o.goods.title">{{ o.goods.title }}</div>
                  <div v-if="o.goods.optionLabel" class="muted small">{{ formatOrderOption(o.goods) }}</div>
                  <div class="muted small">× {{ o.quantity }} {{ o.goods.unit }} · 订单 {{ o.id }}</div>
                </div>
                <div class="c-split">
                  <div class="muted small">{{ incomeLabel(o) }}</div>
                  <div class="money price">{{ incomeAmount(o) }}</div>
                  <div class="muted small">{{ o.orderTypeName }} · {{ shareText(o) }}</div>
                </div>
              </div>

              <div v-if="o.teamSize === 2" class="team">
                <div class="team-head">
                  <span>{{ o.teammate ? '固排 · ' + o.teammate : '双人订单' }}</span>
                  <span class="nowrap">已接单 {{ o.acceptedCount }}/2</span>
                </div>
                <div v-if="teamHint(o)" class="small">{{ teamHint(o) }}</div>
              </div>
              <el-alert v-if="o.paused" type="warning" :closable="false" show-icon title="买家已申请售后，请等待客服处理" class="c-alert" />
              <el-alert v-else-if="o.status === 'awaitingStart'" type="info" :closable="false" show-icon title="请等待客服开始服务，订单转为「进行中」后再开工。" class="c-alert" />
              <el-alert v-if="o.lastReject" type="error" :closable="false" show-icon :title="`报单被驳回：${o.lastReject.reason}`" class="c-alert" />

              <div class="c-form">
                <div v-for="f in boosterFields(o)" :key="f.label" class="kv">
                  <span class="k">{{ f.label }}</span>
                  <span class="v" :class="{ secret: f.visible === 'serving' }">{{ f.value || '—' }}</span>
                  <el-button v-if="f.visible === 'serving' && f.value" link :icon="CopyDocument" title="复制" @click="copy(f.value)" />
                </div>
                <div v-if="!REAL_BACKEND && o.hasSecret && ['assigned', 'awaitingStart'].includes(o.status)" class="kv muted small">客服开始服务后，可查看游戏账号和密码</div>
                <div v-if="o.dispatchNote" class="kv"><span class="k">派单备注</span><span class="v note">{{ o.dispatchNote }}</span></div>
                <div v-if="o.cs" class="kv"><span class="k">负责客服</span><span class="v">{{ o.cs.name }} <span class="muted">{{ o.cs.contact }}</span></span></div>
              </div>

              <div class="c-foot">
                <span v-if="tab === 'completed'" class="muted small">
                  {{ o.status === 'refunded' ? `售后已处理 ${dateTime(o.refundedAt)}，不计收入` : `完成于 ${dateTime(o.completedAt)}` }}
                  <span v-if="o.status === 'refunding'" class="pill warn">售后审核中</span>
                </span>
                <span v-else class="wait" :class="waitLevel(o.stage, waitOf(o))">{{ TABS.find((t) => t.key === tab)?.wait }} {{ duration(waitOf(o)) }}</span>
                <span class="spacer" />
                <el-button size="small" link @click="openDetail(o)">详情</el-button>
                <el-button v-if="o.actions.includes('decline')" size="small" :disabled="busyId === o.id" @click="decline(o)">拒单</el-button>
                <el-button v-if="o.actions.includes('accept')" size="small" type="primary" :loading="busyId === o.id" @click="accept(o)">接单</el-button>
                <el-button v-if="o.actions.includes('giveUp')" size="small" link type="danger" :disabled="busyId === o.id" @click="giveUp(o)">退单</el-button>
                <el-button v-if="o.status === 'serving' && o.actions.includes('report')" size="small" type="primary" :disabled="busyId === o.id" @click="openReport(o)">报单</el-button>
                <span v-if="o.stage === 'confirming' && !o.paused" class="muted small">等待管理员审核</span>
              </div>
            </div>
          </div>
        </template>

        <!-- 收入明细 -->
        <template v-else-if="tab === 'income'">
          <div v-loading="inc.loading" class="income">
            <div v-if="inc.data" class="inc-head">
              <el-select v-model="inc.month" style="width: 140px" @change="loadIncome">
                <el-option v-for="m in inc.data.months" :key="m" :label="m" :value="m" />
              </el-select>
              <span>完成 <b>{{ inc.data.done }}</b> 单</span>
              <span>本人收入 <b class="money price">{{ yuan(inc.data.income) }}</b></span>
              <span class="muted small">按管理员确认完成的月份统计。双人单只计本人分成，售后通过的订单不计。</span>
            </div>
            <el-table v-if="inc.data" :data="inc.data.list" size="small" empty-text="这个月没有订单">
              <el-table-column label="时间" width="150">
                <template #default="{ row }">{{ dateTime(row.completedAt || row.dispatchedAt) }}</template>
              </el-table-column>
              <el-table-column label="服务" min-width="220">
                <template #default="{ row }">
                  {{ row.goods.title }} × {{ row.quantity }} {{ row.goods.unit }}
                  <div v-if="row.goods.optionLabel" class="muted small">{{ formatOrderOption(row.goods) }}</div>
                  <div v-if="row.teamSize === 2" class="muted">双人单{{ row.teammate ? ' · 固排 ' + row.teammate : '' }}</div>
                </template>
              </el-table-column>
              <el-table-column label="类型 · 全单分成比例" width="155">
                <template #default="{ row }">{{ row.orderTypeName }} · {{ row.ratio }}%</template>
              </el-table-column>
              <el-table-column label="状态" width="110">
                <template #default="{ row }">{{ stageText(row) }}</template>
              </el-table-column>
              <el-table-column label="本人收入" width="110" align="right">
                <template #default="{ row }">
                  <span v-if="row.incomeCounted" class="money">{{ yuan(row.split) }}</span>
                  <span v-else class="muted">—</span>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </template>

        <!-- 余额与提现记录 -->
        <template v-else>
          <div v-loading="wd.loading" class="income">
            <div v-if="data.ledger" class="inc-head">
              <span>累计收入 <b>{{ yuan(data.ledger.totalIncome) }}</b></span>
              <span>累计已提现 <b>{{ yuan(data.ledger.withdrawnAmount) }}</b></span>
              <span v-if="data.ledger.lockedAmount">待打款 <b class="warn-text">{{ yuan(data.ledger.lockedAmount) }}</b></span>
              <span>当前可提现 <b class="money price">{{ yuan(data.ledger.availableAmount) }}</b></span>
              <span v-if="data.ledger.refundingIncome" class="warn-text small">（另有 {{ yuan(data.ledger.refundingIncome) }} 售后审核中暂冻结）</span>
              <span class="spacer" />
              <el-button type="primary" size="small" :disabled="data.ledger.availableAmount <= 0" @click="openWithdraw">申请提现</el-button>
            </div>
            <el-table :data="wd.list" size="small" empty-text="还没有提现记录">
              <el-table-column label="提现单号" width="165">
                <template #default="{ row }"><span class="mono">{{ row.id }}</span></template>
              </el-table-column>
              <el-table-column label="申请时间" width="155">
                <template #default="{ row }">{{ dateTime(row.createdAt) }}</template>
              </el-table-column>
              <el-table-column label="提现金额" width="120" align="right">
                <template #default="{ row }"><b class="money">{{ yuan(row.amount) }}</b></template>
              </el-table-column>
              <el-table-column label="收款说明" min-width="160">
                <template #default="{ row }">{{ row.payeeInfo || '—' }}</template>
              </el-table-column>
              <el-table-column label="状态" width="110">
                <template #default="{ row }">
                  <span class="pill" :class="STATUS_PILL[row.status]">{{ WITHDRAWAL_STATUS_TEXT[row.status] || row.status }}</span>
                </template>
              </el-table-column>
              <el-table-column label="处理说明" min-width="190">
                <template #default="{ row }">
                  <span v-if="row.status === 'voided'" class="bad-text small">已冲正：{{ row.voidReason }}</span>
                  <span v-else-if="row.handledAt" class="muted small">{{ dateTime(row.handledAt) }}{{ row.handleNote ? ` · ${row.handleNote}` : '' }}</span>
                  <span v-else class="muted small">等待客服或管理员线下转账</span>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </template>
      </div>
    </template>

    <BoosterEditor v-if="editing" self-edit :record="editing" @close="editing = null" @saved="profileSaved" />

    <!-- 申请提现 -->
    <el-dialog v-model="wd.open" title="申请提现" width="min(440px, 94vw)" append-to-body :close-on-click-modal="false">
      <el-form v-if="data?.ledger" label-position="top" :disabled="wd.busy" @submit.prevent="submitWithdraw">
        <div class="rep-tip">
          当前可提现余额：<b class="money">{{ yuan(data.ledger.availableAmount) }}</b>
          <el-button link type="primary" size="small" @click="wd.amount = data.ledger.availableAmount">全部提现</el-button>
          <div class="muted small">提交后对应金额将锁定为「待打款」，客服或管理员在线下转账后标记为「已打款」。</div>
        </div>
        <el-form-item label="提现金额">
          <MoneyInput v-model="wd.amount" placeholder="0.00" />
        </el-form-item>
        <el-form-item label="收款方式与账号说明（选填）">
          <el-input v-model="wd.payeeInfo" maxlength="100" placeholder="如：微信 / 支付宝收款账号，方便财务核对" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="wd.busy" @click="wd.open = false">取消</el-button>
        <el-button type="primary" :loading="wd.busy" @click="submitWithdraw">提交提现申请</el-button>
      </template>
    </el-dialog>

    <!-- 报单 -->
    <el-dialog v-model="rep.open" title="报单" width="min(620px, 96vw)" append-to-body :close-on-click-modal="false">
      <template v-if="rep.order">
        <div class="rep-tip">
          <b>{{ rep.order.goods.title }} × {{ rep.order.quantity }} {{ rep.order.goods.unit }}</b>
          <div v-if="rep.order.goods.optionLabel">{{ formatOrderOption(rep.order.goods) }}</div>
          <div class="muted">请写清楚完成情况并附上结算截图。管理员审核通过后，订单完成。</div>
        </div>
        <p v-if="rep.order.teamSize === 2" class="team">本次代表两人报单，队友无需重复提交。</p>
        <el-input v-model="rep.text" type="textarea" :rows="4" maxlength="300" show-word-limit placeholder="请填写实际完成的任务、局数或时长。套餐有保底要求时，请注明达成情况。" />
        <div class="shots">
          <div v-for="(u, i) in rep.images" :key="i" class="shot">
            <el-image :src="u" fit="cover" :preview-src-list="rep.images" :initial-index="i" preview-teleported />
            <el-button class="shot-del" circle size="small" type="danger" @click="rep.images.splice(i, 1)">×</el-button>
          </div>
          <template v-if="rep.images.length < 6">
            <button type="button" class="shot-add" @click="fileRef.click()">上传截图</button>
            <button v-if="!REAL_BACKEND" type="button" class="shot-add" @click="addDemoShot">加一张演示截图</button>
          </template>
          <input ref="fileRef" type="file" accept="image/*" multiple hidden @change="onFiles" />
        </div>
        <p class="muted small">截图最多 6 张，会先压缩再上传。</p>
      </template>
      <template #footer>
        <el-button @click="rep.open = false">取消</el-button>
        <el-button type="primary" :loading="rep.busy" @click="submitReport">提交报单</el-button>
      </template>
    </el-dialog>

    <!-- 详情 -->
    <el-dialog v-model="det.open" title="订单详情" width="min(620px, 96vw)" append-to-body>
      <div v-loading="det.loading">
        <template v-if="det.order">
          <div class="kv"><span class="k">服务</span><span class="v">{{ det.order.goods.title }} × {{ det.order.quantity }} {{ det.order.goods.unit }}</span></div>
          <div v-if="det.order.goods.optionLabel" class="kv"><span class="k">价位</span><span class="v">{{ formatOrderOption(det.order.goods) }}</span></div>
          <div class="kv"><span class="k">状态</span><span class="v">{{ stageText(det.order) }}{{ det.order.paused && !det.order.completedAt ? '（暂停服务）' : '' }}</span></div>
          <template v-if="REAL_BACKEND">
            <div v-for="f in boosterFields(det.order)" :key="f.label" class="kv">
              <span class="k">{{ f.label }}</span>
              <span class="v" :class="{ secret: f.visible === 'serving' }">{{ f.value || '—' }}</span>
              <el-button v-if="f.visible === 'serving' && f.value" link :icon="CopyDocument" title="复制" @click="copy(f.value)" />
            </div>
          </template>
          <template v-if="det.order.teamSize === 2">
            <div v-if="det.order.teammate" class="kv"><span class="k">固排</span><span class="v">{{ det.order.teammate }}</span></div>
            <div class="kv"><span class="k">接单进度</span><span class="v">{{ det.order.acceptedCount }}/2 人已接单 · {{ det.order.acceptedByMe ? '我已接单' : '我未接单' }}</span></div>
          </template>
          <div class="kv">
            <span class="k">{{ incomeLabel(det.order) }}</span>
            <span class="v">{{ incomeAmount(det.order) }}（{{ det.order.orderTypeName }} · {{ shareText(det.order) }}）</span>
          </div>
          <div v-if="det.order.teamSize === 2" class="kv muted small">两人均分全单打手分成，无法平分时首位打手多得 1 分钱。</div>
          <div class="kv"><span class="k">派单时间</span><span class="v">{{ dateTime(det.order.dispatchedAt) }}</span></div>
          <div v-if="det.order.acceptedAt" class="kv"><span class="k">{{ det.order.teamSize === 2 ? '全员接单' : '接单时间' }}</span><span class="v">{{ dateTime(det.order.acceptedAt) }}</span></div>
          <div v-if="det.order.startedAt" class="kv"><span class="k">开始服务</span><span class="v">{{ dateTime(det.order.startedAt) }}</span></div>
          <div v-if="det.order.completedAt" class="kv"><span class="k">完成时间</span><span class="v">{{ dateTime(det.order.completedAt) }}</span></div>
          <h4 class="det-h">报单记录</h4>
          <div v-if="!det.order.reports.length" class="muted small">还没有报单</div>
          <div v-for="(r, i) in [...det.order.reports].reverse()" :key="i" class="report">
            <div class="r-head">
              <b>第 {{ det.order.reports.length - i }} 次报单</b>
              <span class="muted small">{{ dateTime(r.at) }}</span>
              <span v-if="r.rejectedAt" class="pill bad">已驳回</span>
            </div>
            <div>{{ r.text }}</div>
            <div v-if="r.images.length" class="r-imgs">
              <el-image v-for="(u, j) in r.images" :key="j" :src="u" fit="cover" :preview-src-list="r.images" :initial-index="j" preview-teleported />
            </div>
            <div v-if="r.rejectedAt" class="r-reject">驳回原因：{{ r.rejectReason }}（{{ dateTime(r.rejectedAt) }}）</div>
          </div>
        </template>
      </div>
    </el-dialog>
  </div>
</template>

<style scoped>
.partners { margin-bottom: 12px; }
.me {
  display: flex;
  flex-wrap: wrap;
  gap: 16px 32px;
  align-items: center;
  margin-bottom: 12px;
}
.me-name {
  display: flex;
  gap: 12px;
  align-items: center;
  font-size: 18px;
}
.portrait { width: 52px; height: 52px; border-radius: 12px; overflow: hidden; }
.identity { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.me-title { display: flex; align-items: center; gap: 8px; }
.identity b { max-width: 190px; }
.identity .el-button { padding: 0; }
.me-stats {
  display: flex;
  gap: 10px;
}
.me-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 108px;
  padding: 8px 14px;
  font-size: 12px;
  background: var(--fill);
  border-radius: 8px;
}
.me-stat b {
  font-size: 20px;
  font-weight: 650;
  white-space: nowrap;
}
.me-stat.income {
  background: var(--brand-tint);
}
.me-stat.income b {
  color: var(--brand-ink);
}
.me-stat.wallet {
  background: var(--good-tint, #ecfdf5);
}
.warn-text { color: var(--warn); }
.bad-text { color: var(--bad); }
.me-stat.full b {
  color: var(--bad);
}
.me-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
.spacer {
  flex: 1;
}
.tab-badge {
  margin-left: 4px;
  vertical-align: 1px;
}
.tab-badge :deep(.el-badge__content) {
  position: static;
  transform: none;
}
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(380px, 100%), 1fr));
  gap: 12px;
}
.card {
  display: flex;
  flex-direction: column;
  padding: 14px 16px;
  background: #fff;
  border: 1px solid var(--line);
  border-top: 3px solid var(--tone, var(--line));
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.card.paused {
  background: #fffbf3;
}
.c-head {
  display: flex;
  gap: 10px;
  align-items: center;
}
.c-head img {
  flex: none;
  width: 44px;
  height: 44px;
  object-fit: cover;
  object-position: center top;
  border-radius: 6px;
}
.c-title {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-weight: 600;
}
.c-title .small {
  font-weight: normal;
}
.c-split {
  flex: none;
  max-width: 45%;
  overflow-wrap: anywhere;
  text-align: right;
}
.team {
  padding: 8px 10px;
  margin-top: 8px;
  font-size: 13px;
  color: #355797;
  overflow-wrap: anywhere;
  background: #f0f5ff;
  border-radius: 6px;
}
.team-head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.team .small {
  margin-top: 4px;
}
.c-split .money {
  font-size: 18px;
  font-weight: 700;
}
.c-alert {
  margin-top: 8px;
}
.c-form {
  flex: 1;
  padding: 8px 12px;
  margin-top: 10px;
  background: var(--fill);
  border-radius: 8px;
}
.kv {
  display: flex;
  gap: 10px;
  align-items: baseline;
  padding: 2px 0;
  font-size: 13px;
}
.kv .k {
  flex: none;
  width: 82px;
  color: var(--text-3);
}
.kv .v {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.secret {
  font-family: ui-monospace, Consolas, monospace;
  color: #6d42bc;
}
.note {
  color: var(--warn);
}
.c-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding-top: 10px;
  margin-top: 12px;
  border-top: 1px solid var(--line-soft);
}
.c-foot .el-button + .el-button {
  margin-left: 0;
}
.small {
  font-size: 12px;
}
.wait {
  font-size: 12px;
  color: var(--text-2);
}
.wait.warn,
.wait.danger {
  padding: 1px 8px;
  font-weight: 600;
  border-radius: 999px;
}
.wait.warn {
  color: var(--warn);
  background: var(--warn-tint);
}
.wait.danger {
  color: var(--bad);
  background: var(--bad-tint);
}
.inc-head {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  align-items: center;
  margin-bottom: 12px;
}
.rep-tip {
  margin-bottom: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.shots {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
.shot {
  position: relative;
}
.shot .el-image,
.shot-add {
  width: 120px;
  height: 80px;
  border-radius: 6px;
}
.shot-del {
  position: absolute;
  top: -8px;
  right: -8px;
}
.shot-add {
  font: inherit;
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
  background: #f7f8fa;
  border: 1px dashed #c9cdd4;
}
.shot-add:hover {
  color: var(--accent);
  border-color: var(--accent);
}
.det-h {
  margin: 16px 0 8px;
}
.report {
  padding: 10px 12px;
  margin-bottom: 8px;
  background: var(--fill);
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
@media (max-width: 600px) {
  .panel { padding: 12px; }
  .me { gap: 12px 16px; }
  .me-name { width: 100%; flex-wrap: wrap; }
  .me-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; width: 100%; }
  .me-stat { min-width: 0; padding: 8px 10px; }
  .me-stat b { font-size: 16px; }
  .me .spacer { display: none; }
  .me-actions { width: 100%; }
  .me-actions .el-button--primary { flex: 1; height: 40px; font-size: 15px; }
  .card { padding: 12px; }
  /* 手机上主操作按钮放大，好点 */
  .c-foot .el-button:not(.is-link) { height: 36px; padding: 0 16px; font-size: 14px; }
  .c-foot .el-button--primary:not(.is-link) { min-width: 84px; }
  .c-head { align-items: flex-start; }
  .c-title .ellipsis { white-space: normal; }
  .c-split { max-width: 36%; }
}
</style>
