<script setup>
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Clock, CopyDocument, Refresh, Search, TopRight } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import { SERVICE_STATUSES, STATUS_META } from '@/constants/order'
import { REAL_BACKEND } from '@/config'
import { dispatchableStaff } from '../../utils/serviceFields'
import { formatOrderOption, formatTime } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'
import { writeClipboard } from '@/utils/writeClipboard'
import { workApi } from '../../api'
import UserCell from '../../components/UserCell.vue'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { duration, waitLevel } from '../../utils/demo'
import { filterBoardOrders } from '../../utils/dispatchBoard'
import { dateTime, yuan } from '../../utils/fmt'
import { hallBroadcast, hallSizeOf, needsPair } from '../../utils/hallLink'
import DispatchDialog from './DispatchDialog.vue'
import DispatchRoster from './DispatchRoster.vue'
import ReservationAction from './ReservationAction.vue'

const admin = useAdminStore()
const auth = useAuthStore()
const status = ref('')
const keyword = ref('')
const boosterId = ref('')
const table = ref(null)
const failed = ref(false)
const lastRefresh = ref('')
const data = ref(null)
const loading = ref(false)
const mine = ref(false)
const offset = ref(0)
const tick = ref(Date.now())
const now = computed(() => tick.value + offset.value)
const staff = computed(() => new Map((data.value?.boosters || []).map((b) => [b.id, b])))
const matching = computed(() => filterBoardOrders(data.value?.columns, { keyword: keyword.value, boosterId: boosterId.value }))
const rows = computed(() => status.value ? matching.value.filter((o) => o.status === status.value) : matching.value)
const tabs = computed(() => [
  { key: '', label: '全部', count: matching.value.length },
  ...SERVICE_STATUSES.map((key) => ({
    key, label: STATUS_META[key].text, count: matching.value.filter((o) => o.status === key).length,
  })),
])
const filtered = computed(() => !!(keyword.value || boosterId.value || mine.value || status.value))
function resetFilters() {
  keyword.value = status.value = boosterId.value = ''
  mine.value = false
}
watch([keyword, boosterId, status, mine], () => { if (table.value) table.value.scrollTop = 0 })

let revision = 0
async function load() {
  const request = ++revision
  loading.value = true
  try {
    const d = await workApi.csBoard(mine.value)
    if (request !== revision) return
    offset.value = d.serverNow - Date.now()
    tick.value = Date.now()
    data.value = { ...d, boosters: dispatchableStaff(d.boosters) }
    lastRefresh.value = formatTime(d.serverNow).slice(-8)
    failed.value = false
    if (boosterId.value && !staff.value.has(boosterId.value)) boosterId.value = ''
    if (dlg.open && dlg.order) {
      const fresh = Object.values(d.columns).flat().find((o) => o.id === dlg.order.id)
      // 同一订单更新报名和买家信息，保留弹窗中已选的人和已填备注。
      if (fresh?.status === dlg.order.status) dlg.order = fresh
      else {
        dlg.open = false
        ElMessage.info('订单状态已更新，请在派单台重新查看')
      }
    }
  } catch {
    if (request === revision) failed.value = true
  } finally {
    if (request === revision) loading.value = false
  }
}

let timer = 0
function onStorage(event) {
  if (['h5shop:orders', 'h5shop:staff', 'h5shop:partners', 'h5shop:users', 'h5shop:settings'].includes(event.key)) load()
}
onMounted(() => {
  load()
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', load)
  timer = window.setInterval(() => {
    tick.value = Date.now()
    if (!document.hidden) load()
  }, 15_000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', load)
})
watch(mine, load)
// 抽屉里做了操作，看板跟着刷新
watch(() => admin.version, load)

// 进行中算从接单起服务了多久；其他状态算进入这个状态后等了多久
const waitOf = (o) => now.value - ((o.status === 'serving' && (o.startedAt || o.acceptedAt)) || o.stateAt || o.createdAt)
const lastReport = (o) => o.reports?.[o.reports.length - 1]
const canReview = (o, action) => admin.canReviewReports && o.status === 'confirming' && o.actions.includes(action)
const isPair = (o) => o.boosters?.length === 2
const isPartnerTeam = (o) => isPair(o) && staff.value.get(o.boosters[0].id)?.partner?.id === o.boosters[1].id

const assignees = (o) => o.boosters?.length ? o.boosters : o.booster ? [o.booster] : []
function elapsed(o) {
  const ms = waitOf(o)
  if (ms < 60000) return '刚刚更新'
  return (o.status === 'serving' ? '已服务 ' : '已等 ') + duration(ms)
}

async function copyId(id) {
  if (await writeClipboard(id)) ElMessage.success('已复制订单号')
  else ElMessage.warning('复制失败，请手动复制订单号')
}

async function copyBroadcast(order) {
  const text = hallBroadcast(order)
  if (await writeClipboard(text)) {
    ElMessage.success('已复制，粘贴后请手动 @ 对应成员')
    return
  }
  const message = h('div', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' } }, text)
  await ElMessageBox.alert(message, '请手动选择并复制播报', { confirmButtonText: '关闭' }).catch(() => {})
}

const resizing = ref('')
async function setHallSize(order, size) {
  if (resizing.value || size === hallSizeOf(order)) return
  resizing.value = order.id
  try {
    await workApi.setHallSize(order.id, size, order.version)
    ElMessage.success(`大厅需求已调整为 ${size} 人`)
  } catch {
    /* 接口层已提示，重新获取最新报名情况 */
  } finally {
    await load()
    resizing.value = ''
  }
}

// ---------- 操作 ----------
const dlg = reactive({ open: false, order: null })
const busyId = ref('')

function openDispatch(o) {
  dlg.order = o
  dlg.open = true
  if (!loading.value) load()
}

function onDispatched() {
  admin.changed()
}

function onReservation(updated) {
  if (updated?.status === 'serving' && status.value === 'awaitingStart') status.value = 'serving'
  admin.changed()
}

async function run(o, fn, okText) {
  busyId.value = o.id
  try {
    await fn()
    ElMessage.success(okText)
  } catch {
    /* 已提示 */
  } finally {
    busyId.value = ''
    admin.changed()
  }
}

async function prompt(title, message, required, placeholder) {
  try {
    const { value } = await ElMessageBox.prompt(message, title, {
      confirmButtonText: '确定',
      cancelButtonText: '再想想',
      inputPlaceholder: placeholder,
      inputValidator: (v) => (required && !String(v || '').trim() ? '请填写原因' : String(v || '').trim().length > 100 ? '最多 100 个字' : true),
    })
    return (value || '').trim()
  } catch {
    return null
  }
}

async function withdraw(o) {
  const serving = o.status === 'serving'
  const message = isPair(o)
    ? `将同时撤回 ${o.boosters.map((b) => b.name).join('、')} 的派单，整单回到「待派单」。`
    : '撤回后订单回到「待派单」。'
  const reason = await prompt(
    '撤回订单',
    message + (serving ? '服务已开始，请填写撤回原因。' : '可以选填撤回原因。'),
    serving,
    '比如：买家要求换人',
  )
  if (reason !== null) run(o, () => workApi.withdraw(o.id, reason, o.version), '已撤回，订单回到待派单')
}

async function confirmDone(o) {
  if (!canReview(o, 'confirm')) return
  const r = lastReport(o)
  const income = isPair(o) ? o.boosters.map((b) => `${b.name} ${yuan(b.split)}`).join('、') : `打手 ${yuan(o.split)}`
  const ok = await ElMessageBox.confirm(`报单内容「${r?.text || '—'}」。确认后本单将计入本月收入（${income}）。`, '确认完成', {
    confirmButtonText: '确认完成',
    cancelButtonText: '再看看',
  })
    .then(() => true)
    .catch(() => false)
  if (ok && canReview(o, 'confirm')) run(o, () => workApi.confirm(o.id, o.version), '审核通过，订单已完成')
}

async function rejectReport(o) {
  if (!canReview(o, 'reject')) return
  const message = isPair(o) ? '两人将继续服务，任意一人可重新报单。两名打手都能看到驳回原因。' : '订单回到「进行中」，打手可查看原因并重新报单。'
  const reason = await prompt('驳回报单', message, true, '比如：截图看不到战绩，请补一张结算截图')
  if (reason !== null && canReview(o, 'reject')) run(o, () => workApi.rejectReport(o.id, reason, o.version), '报单已驳回')
}

</script>

<template>
  <div class="board-page">
    <DispatchRoster v-model="boosterId" :boosters="data?.boosters || []" />

    <section class="board" aria-label="派单队列">
      <div class="board-head">
        <div class="states" role="group" aria-label="按订单状态筛选">
          <button v-for="t in tabs" :key="t.key" type="button" :aria-pressed="status === t.key" @click="status = t.key">
            {{ t.label }} <span>{{ data ? t.count : '—' }}</span>
          </button>
        </div>
        <div class="links">
          <router-link to="/orders?status=refunding">
            退款申请 <b :class="{ pending: data?.counts.refunding }">{{ data?.counts.refunding ?? '—' }}</b><el-icon><TopRight /></el-icon>
          </router-link>
          <router-link v-if="!REAL_BACKEND" to="/orders?status=delivering">
            待发货 <b>{{ data?.counts.delivering ?? '—' }}</b><el-icon><TopRight /></el-icon>
          </router-link>
        </div>
      </div>

      <div class="tools">
        <el-input v-model="keyword" class="search" clearable :prefix-icon="Search" placeholder="搜索订单号、商品、买家或打手" aria-label="搜索派单台" />
        <el-tag v-if="staff.has(boosterId)" closable @close="boosterId = ''">打手 · {{ staff.get(boosterId).name }}</el-tag>
        <button v-if="filtered" type="button" class="reset" @click="resetFilters">重置</button>
        <span class="space" />
        <el-switch v-model="mine" active-text="只看我负责的" title="待派单为公共队列，始终显示" />
        <span class="updated">{{ failed ? '刷新失败' : lastRefresh ? lastRefresh + ' 更新' : '加载中' }}</span>
        <el-button :icon="Refresh" :loading="loading" title="刷新" aria-label="刷新派单台" @click="load" />
      </div>
      <div ref="table" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col" class="order-info">订单信息</th>
              <th scope="col" class="state">订单状态</th>
              <th scope="col" class="buyer">买家</th>
              <th scope="col" class="players">打手</th>
              <th scope="col" class="payment">订单金额</th>
              <th scope="col" class="owner">客服</th>
              <th scope="col" class="actions">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="o in rows" :key="o.id" class="order-row" :class="'wait-' + (waitLevel(o.status, waitOf(o)) || 'ok')" :data-status="o.status" @click="admin.openOrder(o.id)">
              <td class="order-info">
                <div class="product">
                  <img v-if="o.goods.image?.url" :src="o.goods.image.url" alt="" loading="lazy" />
                  <div>
                    <button type="button" class="title" :title="o.goods.title" @click.stop="admin.openOrder(o.id)">{{ o.goods.title }}</button>
                    <div v-if="o.goods.optionLabel" class="option">{{ formatOrderOption(o.goods) }}</div>
                    <button type="button" class="order-id" :title="'复制订单号 · 下单时间 ' + dateTime(o.createdAt)" @click.stop="copyId(o.id)">
                      {{ o.id }}<el-icon><CopyDocument /></el-icon>
                    </button>
                  </div>
                </div>
                <div v-if="o.status === 'serving' && lastReport(o)?.rejectedAt" class="report rejected">
                  报单驳回 · {{ lastReport(o).rejectReason }}
                </div>
                <div v-if="o.status === 'confirming' && lastReport(o)" class="report" :title="lastReport(o).text">
                  <button type="button" class="report-link" @click.stop="admin.openOrder(o.id)">查看报单</button> · {{ lastReport(o).text }}
                </div>
              </td>
              <td class="state">
                <span class="stage">{{ STATUS_META[o.status].text }}</span>
                <span v-if="isPair(o)" class="team-status">{{ o.status === 'assigned' ? '已接 ' + o.boosters.filter(b => b.accepted).length + '/2' : '双人' }}</span>
                <div class="wait" :class="waitLevel(o.status, waitOf(o))" :title="'下单时间 ' + dateTime(o.createdAt)">
                  <el-icon><Clock /></el-icon>{{ elapsed(o) }}
                </div>
              </td>
              <td class="buyer" :title="o.buyer.nickname + ' · ID ' + o.buyer.id">
                <UserCell :user="o.buyer" :size="30">
                  <template #sub>
                    ID {{ o.buyer.id }}
                    <span v-if="o.buyer.vipLevel" class="vip" :title="o.status === 'dispatching' ? 'VIP 优先派单' : ''">VIP{{ o.buyer.vipLevel }}</span>
                  </template>
                </UserCell>
              </td>
              <td class="players">
                <div v-if="o.actions.includes('release')" class="unassigned">可直接派单</div>
                <div v-else-if="o.status === 'dispatching'" class="hall" @click.stop>
                  <button type="button" class="applicants" title="查看抢单大厅报名" @click="openDispatch(o)">
                    {{ o.hallCount || 0 }} 人报名
                  </button>
                  <el-select
                    :model-value="hallSizeOf(o)" size="small" :disabled="!!resizing" aria-label="大厅需要人数"
                    :title="needsPair(o) ? '已有两位意向打手或固排报名，需要两人' : '调整抢单大厅需要人数'"
                    @change="setHallSize(o, $event)"
                  >
                    <el-option label="需 1 人" :value="1" :disabled="needsPair(o)" />
                    <el-option label="需 2 人" :value="2" />
                  </el-select>
                </div>
                <div v-else-if="!assignees(o).length" class="unassigned">尚未派单</div>
                <div v-if="isPartnerTeam(o)" class="team-badge">固排搭档</div>
                <div v-for="b in assignees(o)" :key="b.id" class="person" :title="b.name">
                  <span class="avatar" aria-hidden="true"><BoosterAvatar :id="b.id" :name="b.name" :avatar="staff.get(b.id)?.avatar" :kook-avatar="staff.get(b.id)?.kookAvatar" /></span>
                  <strong>{{ b.name }}</strong>
                  <span v-if="o.status === 'assigned'" class="response" :class="{ accepted: b.accepted }">{{ b.accepted ? '已接单' : '待接单' }}</span>
                  <span v-else-if="isPair(o)" class="share">分成 {{ yuan(b.split) }}</span>
                </div>
                <div v-if="preferredBoosterNames(o)" class="intent">意向 · {{ preferredBoosterNames(o) }}</div>
                <div v-else-if="o.status === 'dispatching'" class="sub">买家未指定</div>
              </td>
              <td class="payment">
                <strong class="money">{{ yuan(o.amount) }}</strong>
                <div class="sub">{{ o.quantity }} {{ o.goods.unit }}</div>
              </td>
              <td class="owner">
                <template v-if="o.cs && o.status !== 'dispatching'">
                  <span>{{ o.cs.name }}</span><small v-if="o.cs.name === auth.name" class="me">我</small>
                </template>
                <span v-else-if="o.status === 'dispatching' && o.releasedBy">{{ o.releasedBy }}</span>
                <span v-else class="unassigned">待分配</span>
              </td>
              <td class="actions" @click.stop>
                <div class="action-buttons">
                  <el-button v-if="o.actions.includes('dispatch')" type="primary" @click="openDispatch(o)">派单</el-button>
                  <ReservationAction v-if="o.actions.includes('release') || o.actions.includes('start')" :order="o" @done="onReservation" />
                  <el-button v-if="o.status === 'dispatching' && !o.actions.includes('release')" link type="primary" :disabled="resizing === o.id" @click="copyBroadcast(o)">复制播报</el-button>
                  <el-button v-if="o.actions.includes('redispatch')" plain type="primary" @click="openDispatch(o)">改派</el-button>
                  <span v-if="o.status === 'confirming' && !admin.canReviewReports" class="unassigned">等待管理员审核</span>
                  <el-button v-if="canReview(o, 'confirm')" type="primary" :loading="busyId === o.id" @click="confirmDone(o)">确认完成</el-button>
                  <el-button v-if="o.status === 'serving'" @click="admin.openOrder(o.id)">详情</el-button>
                  <el-button v-if="canReview(o, 'reject')" link type="danger" :disabled="busyId === o.id" @click="rejectReport(o)">驳回</el-button>
                  <el-button v-if="o.actions.includes('withdraw')" link type="danger" :disabled="busyId === o.id" @click="withdraw(o)">撤回</el-button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="!rows.length" class="empty" role="status">
          <template v-if="!data">{{ failed ? '加载失败，请刷新重试' : '正在加载订单…' }}</template>
          <template v-else-if="filtered">没有符合条件的订单 <button type="button" class="reset" @click="resetFilters">清空筛选</button></template>
          <template v-else>当前没有需要处理的订单</template>
        </div>
      </div>
    </section>
    <DispatchDialog v-model="dlg.open" :order="dlg.order" :roster="data?.boosters" @done="onDispatched" />
  </div>
</template>

<style scoped>
.board-page {
  --accent: #2563eb;
  --faint: #64748b;
  --border: #e5e9f0;
  --el-color-primary: var(--accent);
  container: desk / inline-size;
  color: #1e293b;
  font-size: 14px;
}
.board {
  margin-top: 14px;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  background: white;
}
button:not(.el-button) {
  border: 0;
  background: none;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
}
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.board-head, .states, .states button, .links, .links a, .tools, .action-buttons, .person, .wait, .product, .order-id {
  display: flex;
  align-items: center;
}
.board-head, .tools {
  flex-wrap: wrap;
  gap: 10px;
  padding: 0 18px;
  border-bottom: 1px solid var(--border);
}
.board-head { justify-content: space-between; }
.states { gap: 18px; max-width: 100%; overflow: auto; }
.states button {
  flex: none;
  position: relative;
  gap: 7px;
  height: 55px;
  color: #435167;
  font-weight: 500;
}
.states button span, .links b { min-width: 20px; padding: 1px 6px; text-align: center; border-radius: 6px; background: #eef2f7; font-size: 12px; line-height: 18px; font-weight: 600; }
.states button[aria-pressed="true"] { color: var(--accent); font-weight: 650; }
.states button[aria-pressed="true"] span { background: #e8f0ff; }
.states button[aria-pressed="true"]::after { content: ''; position: absolute; inset: auto 0 0; height: 3px; background: var(--accent); border-radius: 3px 3px 0 0; }
.links { gap: 18px; color: #526076; font-size: 13px; }
.links a { gap: 5px; color: inherit; text-decoration: none; }
.links b.pending { background: #ffefeb; color: #bd4029; }
.board-head button:hover, .links a:hover, button.reset, .product button:hover { color: var(--accent); }
.tools { padding-block: 12px; }
.space { flex: 1; }
.search { width: 310px; max-width: 100%; }
.tools :deep(.el-switch__label) { font-weight: normal; font-size: 13px; }
.tools .el-button { padding: 8px; margin: 0; }
.updated { font-size: 12px; color: var(--faint); margin-left: 8px; }
.table-wrap { overflow: auto; max-height: max(410px, calc(100dvh - 320px)); scrollbar-width: thin; }
table { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; line-height: 1.45; }
.order-info { width: 25%; }
.state { width: 13%; }
.buyer { width: 16%; }
.players { width: 16%; }
.payment { width: 10%; }
.owner { width: 7%; }
.actions { width: 13%; text-align: center; }
th, td { text-align: left; padding: 14px 8px; overflow-wrap: anywhere; }
th { position: sticky; top: 0; z-index: 1; font-size: 13px; color: #536178; font-weight: 600; padding-block: 11px; background: #f6f8fb; border-bottom: 1px solid var(--border); }
.order-info { padding-left: 18px; }
tr + tr td { border-top: 1px solid #edf0f4; }
.order-row { cursor: pointer; }
.order-row:hover { background: #f7faff; }
.product { gap: 11px; }
.product > div { min-width: 0; }
.product img { flex: none; width: 46px; height: 58px; object-fit: cover; object-position: top; border-radius: 6px; background: #f1f4f8; }
button.title { display: block; font-weight: 600; overflow-wrap: anywhere; }
.option { margin-top: 3px; font-size: 13px; color: #536178; }
button.order-id { gap: 5px; margin-top: 5px; color: var(--faint); font-size: 12px; font-variant-numeric: tabular-nums; }
.stage { display: inline-flex; gap: 6px; align-items: center; border-radius: 6px; padding: 3px 9px; font-size: 13px; color: var(--tone); background: var(--tint); font-weight: 600; }
.stage::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.team-status { display: inline-block; margin-left: 5px; color: var(--tone); font-weight: 500; font-size: 12px; white-space: nowrap; }
[data-status="dispatching"] { --tone: #b45309; --tint: #fff3de; }
[data-status="awaitingStart"] { --tone: #9b4325; --tint: #ffede4; }
[data-status="assigned"] { --tone: #1d5fcb; --tint: #eaf2ff; }
[data-status="serving"] { --tone: #08775d; --tint: #e3f7f0; }
[data-status="confirming"] { --tone: #6d42bc; --tint: #f2ecff; }
.wait, .sub, .intent, .share { color: var(--faint); font-size: 12px; margin-top: 6px; }
.wait { gap: 4px; flex-wrap: wrap; }
.wait.warn, .wait.danger { width: fit-content; padding: 1px 7px; border-radius: 999px; font-weight: 600; }
.wait.warn { color: #a45307; background: #fff3de; }
.wait.danger { color: #c13434; background: #ffecec; }
.action-buttons .el-button--danger { color: #c13434; }
/* 等太久的单整行加浅底色，左边一道橙色竖线，扫一眼就能找到 */
.order-row.wait-danger td { background: #fffaf7; }
.order-row.wait-danger td:first-child { box-shadow: inset 3px 0 0 #f97316; }
.order-row.wait-danger:hover td { background: #fff4ec; }
.buyer :deep(.name) { font-weight: 600; }
.buyer :deep(.id) { margin-top: 4px; color: var(--faint); }
.vip { display: inline-block; margin-left: 4px; padding: 0 4px; border-radius: 4px; font-size: 11px; font-weight: 650; line-height: 16px; color: #915512; background: #fff1d6; }
.person { gap: 6px; }
.team-badge { display: inline-block; padding: 2px 6px; margin-bottom: 5px; border-radius: 4px; background: #f1edff; color: #5938a6; font-size: 12px; }
.person + .person { margin-top: 6px; }
.avatar { display: block; flex: none; width: 25px; height: 25px; overflow: hidden; border-radius: 50%; }
.person strong { min-width: 0; font-weight: 600; }
.response, .share { flex: none; margin: 0; color: #8f5a09; font-size: 12px; }
.accepted { color: #08775d; }
.share { color: var(--faint); }
.unassigned { font-size: 13px; color: #66768b; }
.hall { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.hall .el-select { width: 80px; max-width: 100%; }
button.applicants { font-size: 13px; font-weight: 600; color: var(--accent); }
button.applicants:hover { text-decoration: underline; }
.intent { color: #3257a1; }
.money { font-size: 15px; }
.owner { font-size: 13px; }
.me { display: inline-block; font-size: 11px; color: #2652ab; background: #eaf2ff; padding: 1px 4px; margin-left: 4px; border-radius: 4px; }
.action-buttons { gap: 7px; flex-wrap: wrap; justify-content: center; }
.action-buttons .el-button { margin: 0; font-size: 13px; border-radius: 6px; }
.action-buttons .el-button:not(.is-link) { padding: 6px 12px; height: 30px; }
.action-buttons :deep(.el-button) { max-width: 100%; }
.action-buttons :deep(.el-button span) { white-space: normal; line-height: 1.35; }
.action-buttons :deep(.el-button:not(.is-link)) { padding: 6px 9px; height: auto; margin: 0; }
.report { margin-top: 7px; line-height: 1.55; padding: 4px 7px; font-size: 12px; border-radius: 4px; color: #096759; background: #e9f9f5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.report-link { font-weight: 600; text-decoration: underline; text-underline-offset: 2px; }
.rejected { color: #a33922; background: #fff3ec; }
.empty { padding: 64px 14px; text-align: center; color: var(--faint); }
@container desk (max-width: 1110px) {
  .stage { padding-inline: 6px; gap: 4px; }
  th, td { padding-inline: 5px; }
  .order-info { padding-left: 12px; }
  .action-buttons { gap: 4px; }
  .action-buttons .el-button:not(.is-link) { padding: 6px 9px; }
  .product { gap: 8px; }
  .states { gap: 17px; }
  .money { font-size: 14px; }
}
@container desk (max-width: 915px) {
  .board-head, .tools { padding-inline: 12px; }
  .links { margin-left: auto; padding-block: 8px; }
  .updated { display: none; }
  .table-wrap { max-height: none; }
  table, tbody { display: block; }
  thead { display: none; }
  .order-row {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, 1fr);
    grid-template-areas: 'item item state payment' 'buyer players owner buttons';
    gap: 14px;
    align-items: center;
    padding: 16px;
    border-bottom: 1px solid var(--border);
  }
  .order-row td { width: auto; padding: 0; border: none; }
  /* 卡片布局下底色和竖线画在整张卡片上，不画在每个格子上 */
  .order-row.wait-danger td, .order-row.wait-danger:hover td { background: none; box-shadow: none; }
  .order-row.wait-danger { background: #fffaf7; box-shadow: inset 3px 0 0 #f97316; }
  .order-info { grid-area: item; }
  .state { grid-area: state; }
  .payment { grid-area: payment; text-align: right; }
  .buyer { grid-area: buyer; align-self: start; }
  .players { grid-area: players; align-self: start; }
  .owner { grid-area: owner; align-self: start; }
  .buyer::before, .players::before, .owner::before { display: block; color: var(--faint); font-size: 12px; margin-bottom: 4px; }
  .buyer::before { content: '买家'; }
  .players::before { content: '打手'; }
  .owner::before { content: '客服'; }
  .actions { grid-area: buttons; }
  .action-buttons { justify-content: flex-end; gap: 12px; }
}
@container desk (max-width: 620px) {
  .order-row {
    grid-template-columns: repeat(2, minmax(0,1fr));
    grid-template-areas: 'item item' 'state payment' 'buyer players' 'owner buttons';
  }
  .tools .space { display: none; }
  .tools .el-button { margin-left: auto; }
}
@container desk (max-width: 500px) {
  .states { width: 100%; justify-content: space-between; gap: 4px; }
  .states button { flex-direction: column; justify-content: center; font-size: 12px; height: 60px; gap: 2px; }
  .board-head { gap: 0; }
  .links { margin: 0; width: 100%; justify-content: flex-end; }
  .tools .search { width: 100%; }
  .order-row { padding: 12px; gap: 11px; }
  .product img { width: 40px; height: 50px; }
  .action-buttons { gap: 6px; }
  .person { flex-wrap: wrap; }
}
</style>
