<script setup>
// 客服派单台：待派单 / 待接单 / 进行中 / 待确认 四列看板 + 打手状态。每 15 秒刷新一次
import { computed, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { workApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { duration, waitLevel } from '../../utils/demo'
import { yuan } from '../../utils/fmt'
import DispatchDialog from './DispatchDialog.vue'

const router = useRouter()
const admin = useAdminStore()
const auth = useAuthStore()

const COLUMNS = [
  { key: 'dispatching', title: '待派单', wait: '已等', color: '#ff7d00' },
  { key: 'assigned', title: '待接单', wait: '已等', color: '#3491fa' },
  { key: 'serving', title: '进行中', wait: '已服务', color: '#722ed1' },
  { key: 'confirming', title: '待确认', wait: '已等', color: '#0fc6c2' },
]
const TILES = [
  { key: 'dispatching', label: '待派单' },
  { key: 'assigned', label: '待接单' },
  { key: 'serving', label: '进行中' },
  { key: 'confirming', label: '待确认' },
  { key: 'refunding', label: '退款申请', link: '/orders?status=refunding' },
  { key: 'delivering', label: '待发货', link: '/orders?status=delivering' },
]

const data = ref(null)
const loading = ref(false)
const mine = ref(false)
const offset = ref(0) // 服务器时间 - 本机时间（按服务器时间算等了多久）
const tick = ref(Date.now())
const now = computed(() => tick.value + offset.value)
const focus = ref('') // 点了顶部数字：高亮那一列

async function load() {
  loading.value = true
  try {
    const d = await workApi.csBoard(mine.value)
    offset.value = d.serverNow - Date.now()
    tick.value = Date.now()
    data.value = d
  } catch {
    /* 静默：下次轮询再试 */
  } finally {
    loading.value = false
  }
}

let timer = 0
onMounted(() => {
  load()
  timer = window.setInterval(() => {
    tick.value = Date.now()
    if (!document.hidden) load()
  }, 15_000)
})
onActivated(load)
onBeforeUnmount(() => window.clearInterval(timer))
watch(mine, load)
// 抽屉里做了操作，看板跟着刷新
watch(() => admin.version, load)

// 进行中算从接单起服务了多久；其他状态算进入这个状态后等了多久
const waitOf = (o) => now.value - ((o.status === 'serving' && o.acceptedAt) || o.stateAt || o.paidAt || o.createdAt)
const lastReport = (o) => o.reports?.[o.reports.length - 1]

function onTile(t) {
  if (t.link) router.push(t.link)
  else focus.value = focus.value === t.key ? '' : t.key
}

// ---------- 操作 ----------
const dlg = reactive({ open: false, order: null })
const busyId = ref('')

function openDispatch(o) {
  dlg.order = o
  dlg.open = true
}

function onDispatched() {
  load()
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
    load()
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
  const reason = await prompt(
    '撤回订单',
    serving ? `打手 ${o.booster?.name} 正在服务，撤回后订单回到「待派单」。请写明原因（打手能看到）：` : `撤回后订单回到「待派单」，可以重新派给别人。原因（选填）：`,
    serving,
    '比如：买家要求换人',
  )
  if (reason !== null) run(o, () => workApi.withdraw(o.id, reason), '已撤回，订单回到待派单')
}

async function confirmDone(o) {
  const r = lastReport(o)
  const ok = await ElMessageBox.confirm(`打手报单：「${r?.text || '—'}」。确认后订单完成，打手这单的收入计入本月。`, '确认完成', {
    confirmButtonText: '确认完成',
    cancelButtonText: '再看看',
  })
    .then(() => true)
    .catch(() => false)
  if (ok) run(o, () => workApi.confirm(o.id), '已确认，订单完成')
}

async function rejectReport(o) {
  const reason = await prompt('驳回报单', '驳回后订单回到「进行中」，打手补充后重新报单。驳回原因（打手能看到）：', true, '比如：截图看不到战绩，请补一张结算截图')
  if (reason !== null) run(o, () => workApi.rejectReport(o.id, reason), '已驳回')
}

const counts = computed(() => data.value?.counts || {})
</script>

<template>
  <div class="board-page">
    <div class="tiles">
      <div v-for="t in TILES" :key="t.key" class="tile" :class="{ active: focus === t.key }" @click="onTile(t)">
        <div class="tl">{{ t.label }}</div>
        <div class="tv">{{ counts[t.key] ?? '—' }}</div>
        <div class="th muted">{{ t.link ? '去订单页处理 →' : focus === t.key ? '已高亮这一列' : '点一下高亮这一列' }}</div>
      </div>
    </div>

    <div class="panel boosters">
      <div class="b-head">
        <b>打手</b>
        <span class="muted">在线 {{ data?.boosters.filter((b) => b.online).length ?? 0 }} / {{ data?.boosters.length ?? 0 }}</span>
        <span class="spacer" />
        <el-switch v-model="mine" active-text="只看我负责的" />
        <el-button :icon="Refresh" :loading="loading" circle size="small" title="刷新" @click="load" />
      </div>
      <div class="chips">
        <div v-for="b in data?.boosters || []" :key="b.id" class="chip" :class="{ off: !b.online }" :title="b.gameNames.join('、')">
          <span class="dot" :class="{ on: b.online }" />
          <b>{{ b.name }}</b>
          <span :class="{ full: b.active >= b.maxActive }">{{ b.active }}/{{ b.maxActive }}</span>
          <span class="muted games">{{ b.gameNames.slice(0, 3).join(' · ') }}</span>
        </div>
      </div>
    </div>

    <div class="board">
      <div v-for="c in COLUMNS" :key="c.key" class="col" :class="{ dim: focus && focus !== c.key, hl: focus === c.key }">
        <div class="col-head" :style="{ borderTopColor: c.color }">
          <b>{{ c.title }}</b>
          <span class="count">{{ data?.columns[c.key].length ?? 0 }}</span>
          <span v-if="mine && c.key !== 'dispatching'" class="muted small">我负责的</span>
        </div>
        <div class="col-body">
          <div v-if="data && !data.columns[c.key].length" class="empty muted">没有订单</div>
          <div v-for="o in data?.columns[c.key] || []" :key="o.id" class="card" @click="admin.openOrder(o.id)">
            <div class="c-title ellipsis" :title="o.goods.title">{{ o.goods.title }}</div>
            <div class="c-meta">
              <span>× {{ o.quantity }} {{ o.goods.unit }}</span>
              <span class="money">{{ yuan(o.amount) }}</span>
            </div>
            <div class="c-meta muted">
              <span class="ellipsis">买家 {{ o.buyer.nickname }}</span>
              <span v-if="o.booster" class="nowrap">打手 <b class="bn">{{ o.booster.name }}</b></span>
            </div>
            <div v-if="c.key === 'confirming' && lastReport(o)" class="c-report ellipsis" :title="lastReport(o).text">报单：{{ lastReport(o).text }}</div>
            <div v-if="c.key === 'serving' && lastReport(o)?.rejectedAt" class="c-reject ellipsis">报单被驳回：{{ lastReport(o).rejectReason }}</div>
            <div class="c-foot">
              <span class="wait" :class="waitLevel(o.status, waitOf(o))">{{ c.wait }} {{ duration(waitOf(o)) }}</span>
              <span v-if="o.cs && c.key !== 'dispatching'" class="muted small">客服 {{ o.cs.name }}{{ o.cs.name === auth.name ? '（我）' : '' }}</span>
            </div>
            <div class="c-actions" @click.stop>
              <el-button v-if="o.actions.includes('dispatch')" size="small" type="primary" @click="openDispatch(o)">派单</el-button>
              <el-button v-if="o.actions.includes('redispatch')" size="small" @click="openDispatch(o)">改派</el-button>
              <el-button v-if="o.actions.includes('confirm')" size="small" type="primary" :loading="busyId === o.id" @click="confirmDone(o)">确认完成</el-button>
              <el-button v-if="o.actions.includes('reject')" size="small" :disabled="busyId === o.id" @click="rejectReport(o)">驳回</el-button>
              <el-button v-if="o.actions.includes('withdraw')" size="small" link type="danger" :disabled="busyId === o.id" @click="withdraw(o)">撤回</el-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <DispatchDialog v-model="dlg.open" :order="dlg.order" @done="onDispatched" />
  </div>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 12px;
  margin-bottom: 12px;
}
.tile {
  padding: 12px 14px;
  cursor: pointer;
  background: #fff;
  border: 1px solid transparent;
  border-radius: 8px;
  transition: border-color 0.15s;
}
.tile:hover,
.tile.active {
  border-color: #ffb199;
}
.tl {
  font-size: 13px;
  color: var(--text-2);
}
.tv {
  margin: 2px 0;
  font-size: 24px;
  font-weight: 600;
}
.th {
  font-size: 12px;
}
.boosters {
  padding: 12px 16px;
  margin-bottom: 12px;
}
.b-head {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-bottom: 10px;
}
.spacer {
  flex: 1;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.chip {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 4px 10px;
  font-size: 13px;
  background: #f7f8fa;
  border-radius: 14px;
}
.chip.off {
  opacity: 0.6;
}
.chip .games {
  font-size: 12px;
}
.dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  background: #c9cdd4;
  border-radius: 50%;
}
.dot.on {
  background: #00b42a;
}
.full {
  font-weight: 600;
  color: #f53f3f;
}
.board {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
}
.col {
  min-width: 0;
  background: #ebedf0;
  border-radius: 8px;
  transition: opacity 0.15s;
}
.col.dim {
  opacity: 0.45;
}
.col.hl {
  box-shadow: 0 0 0 2px #ffb199;
}
.col-head {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 10px 12px 8px;
  border-top: 3px solid;
  border-radius: 8px 8px 0 0;
}
.count {
  padding: 0 7px;
  font-size: 12px;
  line-height: 18px;
  color: var(--text-2);
  background: #fff;
  border-radius: 9px;
}
.small {
  font-size: 12px;
}
.col-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 120px;
  max-height: calc(100vh - 330px);
  padding: 0 8px 10px;
  overflow-y: auto;
}
.empty {
  padding: 30px 0;
  font-size: 13px;
  text-align: center;
}
.card {
  padding: 10px 12px;
  cursor: pointer;
  background: #fff;
  border-radius: 6px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}
.card:hover {
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}
.c-title {
  font-weight: 600;
}
.c-meta {
  display: flex;
  gap: 8px;
  justify-content: space-between;
  margin-top: 4px;
  font-size: 12px;
}
.bn {
  color: var(--text-1);
}
.c-report,
.c-reject {
  padding: 3px 6px;
  margin-top: 6px;
  font-size: 12px;
  border-radius: 3px;
}
.c-report {
  color: #0e7c78;
  background: #e8fffb;
}
.c-reject {
  color: #b35900;
  background: #fff7e8;
}
.c-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
}
.wait {
  font-size: 12px;
  color: var(--text-2);
}
.wait.warn {
  font-weight: 600;
  color: #d97b00;
}
.wait.danger {
  font-weight: 600;
  color: #f53f3f;
}
.c-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.c-actions:empty {
  display: none;
}
.c-actions .el-button + .el-button {
  margin-left: 0;
}
</style>
