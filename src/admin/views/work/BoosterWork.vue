<script setup>
// 打手工作台（电脑版）：接单状态、本月收入；待接单 / 进行中 / 待确认 / 已完成 / 收入明细
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, Refresh } from '@element-plus/icons-vue'
import { authApi, boosterApi } from '../../api'
import { copy } from '../../utils/clipboard'
import { demoScreenshot, duration, waitLevel } from '../../utils/demo'
import { dateTime, yuan } from '../../utils/fmt'
import { compressImage } from '../../utils/file'

const TABS = [
  { key: 'assigned', title: '待接单', wait: '派单后已等' },
  { key: 'serving', title: '进行中', wait: '已服务' },
  { key: 'confirming', title: '待确认', wait: '报单后已等' },
  { key: 'completed', title: '近 30 天完成' },
]

const data = ref(null)
const loading = ref(false)
const tab = ref('assigned')
const offset = ref(0)
const tick = ref(Date.now())
const now = computed(() => tick.value + offset.value)

async function load() {
  loading.value = true
  try {
    const d = await boosterApi.workbench()
    offset.value = d.serverNow - Date.now()
    tick.value = Date.now()
    data.value = d
  } catch {
    /* 静默 */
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
onBeforeUnmount(() => window.clearInterval(timer))

const waitOf = (o) => now.value - ((o.stage === 'serving' && o.acceptedAt) || o.stateAt || o.dispatchedAt || 0)

// ---------- 接单状态 ----------
const switching = ref(false)
async function toggleOnline(v) {
  switching.value = true
  try {
    await authApi.setStatus({ online: v })
    data.value.me.online = v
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
    await fn()
    ElMessage.success(okText)
  } catch {
    /* 已提示 */
  } finally {
    busyId.value = ''
    load()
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

const accept = (o) => run(o, () => boosterApi.accept(o.id), '已接单，可以开始服务了')

async function decline(o) {
  const r = await reasonOf('拒单', '拒单后这单回到客服那里重新派。原因（客服能看到）：', '比如：这个时间段有别的单了')
  if (r !== null) run(o, () => boosterApi.decline(o.id, r), '已拒单')
}

async function giveUp(o) {
  const r = await reasonOf('退单', '退单后这单回到客服那里重新派，这单不算你的收入。原因（客服能看到）：', '比如：段位太高打不动')
  if (r !== null) run(o, () => boosterApi.giveUp(o.id, r), '已退单')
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
  rep.images.push(demoScreenshot(['结算截图', '战绩截图', '段位截图'][rep.images.length % 3]))
}

async function submitReport() {
  const text = rep.text.trim()
  if (!text) return ElMessage.warning('请写完成说明')
  rep.busy = true
  try {
    await boosterApi.report(rep.order.id, text, rep.images)
    ElMessage.success('已报单，等客服确认')
    rep.open = false
    load()
  } catch {
    /* 已提示 */
  } finally {
    rep.busy = false
  }
}

// ---------- 详情（报单记录） ----------
const det = reactive({ open: false, loading: false, order: null })
async function openDetail(o) {
  Object.assign(det, { open: true, loading: true, order: o })
  try {
    det.order = await boosterApi.detail(o.id)
  } catch {
    det.open = false
  } finally {
    det.loading = false
  }
}

// ---------- 收入明细 ----------
const inc = reactive({ month: '', data: null, loading: false })
async function loadIncome(month = inc.month) {
  inc.loading = true
  try {
    inc.data = await boosterApi.orders(month)
    inc.month = inc.data.month
  } catch {
    /* 已提示 */
  } finally {
    inc.loading = false
  }
}
function onTab(name) {
  if (name === 'income' && !inc.data) loadIncome()
}

const list = computed(() => data.value?.tabs[tab.value] || [])
const STAGE_TEXT = { assigned: '待接单', serving: '进行中', confirming: '待确认', completed: '已完成', refunded: '已退款', refunding: '退款审核中', dispatching: '已退回' }
</script>

<template>
  <div v-loading="!data && loading" class="booster-page">
    <template v-if="data">
      <div class="panel me">
        <div class="me-name">
          <b>{{ data.me.name }}</b>
          <el-switch
            :model-value="data.me.online"
            :loading="switching"
            inline-prompt
            active-text="接单中"
            inactive-text="休息"
            style="--el-switch-on-color: #00b42a"
            @change="toggleOnline"
          />
        </div>
        <div class="me-stat">
          <span class="muted">本月完成</span>
          <b>{{ data.month.done }} 单</b>
        </div>
        <div class="me-stat">
          <span class="muted">本月收入</span>
          <b class="money price">{{ yuan(data.month.income) }}</b>
        </div>
        <div class="me-stat">
          <span class="muted">手上 / 上限</span>
          <b>{{ data.me.active }} / {{ data.me.maxActive }}</b>
        </div>
        <span class="spacer" />
        <el-button :icon="Refresh" :loading="loading" circle title="刷新" @click="load" />
      </div>

      <div class="panel">
        <el-tabs v-model="tab" @tab-change="onTab">
          <el-tab-pane v-for="t in TABS" :key="t.key" :name="t.key">
            <template #label>
              {{ t.title }}
              <el-badge v-if="t.key !== 'completed' && data.tabs[t.key].length" :value="data.tabs[t.key].length" :type="t.key === 'assigned' ? 'danger' : 'info'" class="tab-badge" />
            </template>
          </el-tab-pane>
          <el-tab-pane label="收入明细" name="income" />
        </el-tabs>

        <!-- 订单卡片 -->
        <template v-if="tab !== 'income'">
          <el-empty v-if="!list.length" :description="tab === 'assigned' ? '暂时没有新派给你的单' : '没有订单'" :image-size="80" />
          <div class="cards">
            <div v-for="o in list" :key="o.id" class="card" :class="{ paused: o.paused }">
              <div class="c-head">
                <img :src="o.goods.image.url" alt="" />
                <div class="c-title">
                  <div class="ellipsis" :title="o.goods.title">{{ o.goods.title }}</div>
                  <div class="muted small">× {{ o.quantity }} {{ o.goods.unit }} · 订单 {{ o.id }}</div>
                </div>
                <div class="c-split">
                  <div class="money price">{{ yuan(o.split) }}</div>
                  <div class="muted small">{{ o.orderTypeName }} · {{ o.ratio }}%</div>
                </div>
              </div>

              <el-alert v-if="o.paused" type="warning" :closable="false" show-icon title="买家申请退款，暂停服务，等客服处理" class="c-alert" />
              <el-alert v-if="o.lastReject" type="error" :closable="false" show-icon :title="`报单被驳回：${o.lastReject.reason}`" class="c-alert" />

              <div class="c-form">
                <div v-for="f in o.form" :key="f.label" class="kv">
                  <span class="k">{{ f.label }}</span>
                  <span class="v" :class="{ secret: f.visible === 'serving' }">{{ f.value || '—' }}</span>
                  <el-button v-if="f.visible === 'serving' && f.value" link :icon="CopyDocument" title="复制" @click="copy(f.value)" />
                </div>
                <div v-if="o.hasSecret && o.status === 'assigned'" class="kv muted small">接单后能看到游戏账号和密码</div>
                <div v-if="o.dispatchNote" class="kv"><span class="k">派单备注</span><span class="v note">{{ o.dispatchNote }}</span></div>
                <div v-if="o.cs" class="kv"><span class="k">负责客服</span><span class="v">{{ o.cs.name }} <span class="muted">{{ o.cs.contact }}</span></span></div>
              </div>

              <div class="c-foot">
                <span v-if="tab === 'completed'" class="muted small">
                  {{ o.status === 'refunded' ? `已退款 ${dateTime(o.refundedAt)}，不计收入` : `完成于 ${dateTime(o.completedAt)}` }}
                  <el-tag v-if="o.status === 'refunding'" size="small" type="warning">退款审核中</el-tag>
                </span>
                <span v-else class="wait" :class="waitLevel(o.stage, waitOf(o))">{{ TABS.find((t) => t.key === tab)?.wait }} {{ duration(waitOf(o)) }}</span>
                <span class="spacer" />
                <el-button size="small" link @click="openDetail(o)">详情</el-button>
                <template v-if="o.actions.includes('accept')">
                  <el-button size="small" :disabled="busyId === o.id" @click="decline(o)">拒单</el-button>
                  <el-button size="small" type="primary" :loading="busyId === o.id" @click="accept(o)">接单</el-button>
                </template>
                <template v-if="o.actions.includes('report')">
                  <el-button size="small" link type="danger" :disabled="busyId === o.id" @click="giveUp(o)">退单</el-button>
                  <el-button size="small" type="primary" @click="openReport(o)">报单</el-button>
                </template>
                <span v-if="o.stage === 'confirming' && !o.paused" class="muted small">等客服确认</span>
              </div>
            </div>
          </div>
        </template>

        <!-- 收入明细 -->
        <template v-else>
          <div v-loading="inc.loading" class="income">
            <div v-if="inc.data" class="inc-head">
              <el-select v-model="inc.month" style="width: 140px" @change="loadIncome">
                <el-option v-for="m in inc.data.months" :key="m" :label="m" :value="m" />
              </el-select>
              <span>完成 <b>{{ inc.data.done }}</b> 单</span>
              <span>收入 <b class="money price">{{ yuan(inc.data.income) }}</b></span>
              <span class="muted small">按客服确认完成的时间算月份；完成后退款的不计</span>
            </div>
            <el-table v-if="inc.data" :data="inc.data.list" size="small" empty-text="这个月没有订单">
              <el-table-column label="时间" width="150">
                <template #default="{ row }">{{ dateTime(row.completedAt || row.dispatchedAt) }}</template>
              </el-table-column>
              <el-table-column label="服务" min-width="220">
                <template #default="{ row }">{{ row.goods.title }} × {{ row.quantity }} {{ row.goods.unit }}</template>
              </el-table-column>
              <el-table-column label="类型 · 比例" width="120">
                <template #default="{ row }">{{ row.orderTypeName }} · {{ row.ratio }}%</template>
              </el-table-column>
              <el-table-column label="状态" width="110">
                <template #default="{ row }">{{ row.paused ? '退款审核中' : STAGE_TEXT[row.status] || row.status }}</template>
              </el-table-column>
              <el-table-column label="收入" width="110" align="right">
                <template #default="{ row }">
                  <span v-if="row.incomeCounted" class="money">{{ yuan(row.split) }}</span>
                  <span v-else class="muted">—</span>
                </template>
              </el-table-column>
            </el-table>
          </div>
        </template>
      </div>
    </template>

    <!-- 报单 -->
    <el-dialog v-model="rep.open" title="报单" width="620px" append-to-body :close-on-click-modal="false">
      <template v-if="rep.order">
        <p class="muted rep-tip">{{ rep.order.goods.title }} × {{ rep.order.quantity }} {{ rep.order.goods.unit }}。写清楚完成情况，附上结算截图，客服核对后订单完成。</p>
        <el-input v-model="rep.text" type="textarea" :rows="4" maxlength="300" show-word-limit placeholder="比如：双排 4 局赢 3 局，段位从钻石 2 打到钻石 1，结算截图已传" />
        <div class="shots">
          <div v-for="(u, i) in rep.images" :key="i" class="shot">
            <el-image :src="u" fit="cover" :preview-src-list="rep.images" :initial-index="i" preview-teleported />
            <el-button class="shot-del" circle size="small" type="danger" @click="rep.images.splice(i, 1)">×</el-button>
          </div>
          <template v-if="rep.images.length < 6">
            <button type="button" class="shot-add" @click="fileRef.click()">上传截图</button>
            <button type="button" class="shot-add" @click="addDemoShot">加一张演示截图</button>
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
    <el-dialog v-model="det.open" title="订单详情" width="620px" append-to-body>
      <div v-loading="det.loading">
        <template v-if="det.order">
          <div class="kv"><span class="k">服务</span><span class="v">{{ det.order.goods.title }} × {{ det.order.quantity }} {{ det.order.goods.unit }}</span></div>
          <div class="kv"><span class="k">状态</span><span class="v">{{ det.order.paused ? '退款审核中（暂停服务）' : STAGE_TEXT[det.order.status] || det.order.status }}</span></div>
          <div class="kv"><span class="k">预计收入</span><span class="v">{{ yuan(det.order.split) }}（{{ det.order.orderTypeName }} · {{ det.order.ratio }}%）</span></div>
          <div class="kv"><span class="k">派单时间</span><span class="v">{{ dateTime(det.order.dispatchedAt) }}</span></div>
          <div v-if="det.order.acceptedAt" class="kv"><span class="k">接单时间</span><span class="v">{{ dateTime(det.order.acceptedAt) }}</span></div>
          <div v-if="det.order.completedAt" class="kv"><span class="k">完成时间</span><span class="v">{{ dateTime(det.order.completedAt) }}</span></div>
          <h4 class="det-h">报单记录</h4>
          <div v-if="!det.order.reports.length" class="muted small">还没有报单</div>
          <div v-for="(r, i) in [...det.order.reports].reverse()" :key="i" class="report">
            <div class="r-head">
              <b>第 {{ det.order.reports.length - i }} 次报单</b>
              <span class="muted small">{{ dateTime(r.at) }}</span>
              <el-tag v-if="r.rejectedAt" size="small" type="danger" effect="plain">已驳回</el-tag>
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
.me {
  display: flex;
  gap: 36px;
  align-items: center;
  margin-bottom: 12px;
}
.me-name {
  display: flex;
  gap: 12px;
  align-items: center;
  font-size: 18px;
}
.me-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
}
.me-stat b {
  font-size: 20px;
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
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 12px;
}
.card {
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  border: 1px solid #e5e6eb;
  border-radius: 8px;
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
  border-radius: 6px;
}
.c-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
}
.c-title .small {
  font-weight: normal;
}
.c-split {
  flex: none;
  text-align: right;
}
.c-split .money {
  font-size: 16px;
  font-weight: 600;
}
.c-alert {
  margin-top: 8px;
}
.c-form {
  flex: 1;
  padding: 8px 10px;
  margin-top: 10px;
  background: #f7f8fa;
  border-radius: 6px;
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
  width: 72px;
  color: var(--text-3);
}
.kv .v {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.secret {
  font-family: ui-monospace, Consolas, monospace;
  color: #722ed1;
}
.note {
  color: #b35900;
}
.c-foot {
  display: flex;
  gap: 6px;
  align-items: center;
  margin-top: 10px;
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
.wait.warn {
  font-weight: 600;
  color: #d97b00;
}
.wait.danger {
  font-weight: 600;
  color: #f53f3f;
}
.inc-head {
  display: flex;
  gap: 20px;
  align-items: center;
  margin-bottom: 12px;
}
.rep-tip {
  margin-top: 0;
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
  color: #ff6034;
  border-color: #ff6034;
}
.det-h {
  margin: 16px 0 8px;
}
.report {
  padding: 10px 12px;
  margin-bottom: 8px;
  background: #f7f8fa;
  border-radius: 6px;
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
  color: #b35900;
}
</style>
