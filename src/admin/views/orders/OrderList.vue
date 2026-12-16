<script setup>
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ChatLineSquare, CopyDocument, Download, Search } from '@element-plus/icons-vue'
import { REAL_BACKEND } from '@/config'
import { ADMIN_ORDER_TABS } from '@/constants/order'
import { formatOrderOption } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'
import { writeClipboard } from '@/utils/writeClipboard'
import { ordersApi } from '../../api'
import StatusTag from '../../components/StatusTag.vue'
import UserCell from '../../components/UserCell.vue'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { saveText } from '../../utils/file'
import { date, dateTime, dayStart, yuan } from '../../utils/fmt'

const DAY = 24 * 3600 * 1000
const tabs = REAL_BACKEND ? ADMIN_ORDER_TABS.filter((t) => !['pending', 'delivering'].includes(t.key)) : ADMIN_ORDER_TABS
const TODO_TABS = new Set(['dispatching', 'awaitingStart', 'delivering', 'refunding'])

const route = useRoute()
const router = useRouter()
const admin = useAdminStore()
const isTodo = (key) => TODO_TABS.has(key) || (key === 'confirming' && admin.canReviewReports)

// 筛选条件放在模块里：切到别的页面再回来，筛选和页码还在
const saved = { status: 'all', keyword: '', buyer: '', csId: '', boosterId: '', range: null, page: 1, size: 20 }
const q = reactive(saved)

const rows = ref([])
const total = ref(0)
const counts = ref({})
const loading = ref(false)
const exporting = ref(false)
// 「派单人」「打手」下拉：订单里出现过的人（含代为派单的管理员、已转岗或停用的员工）
const options = ref({ dispatchers: [], boosters: [] })
const withCurrent = (list, id) => (!id || list.some((o) => o.id === id) ? list : [...list, { id, name: id }])

const shortcuts = [
  { text: '今天', value: () => [today(), today()] },
  { text: '近 7 天', value: () => [today(6), today()] },
  { text: '近 30 天', value: () => [today(29), today()] },
]
function today(daysAgo = 0) {
  const d = new Date(date(Date.now()) + 'T00:00:00')
  d.setDate(d.getDate() - daysAgo)
  return d.getTime()
}

/** 当前筛选条件（日期选到天，结束日包含当天） */
function filters() {
  const [from, to] = q.range || []
  return {
    status: q.status, keyword: q.keyword, buyer: q.buyer, csId: q.csId, boosterId: q.boosterId,
    from: dayStart(from), to: to ? dayStart(to) + DAY - 1 : '',
  }
}

async function loadOptions() {
  options.value = await ordersApi.filterOptions().catch(() => options.value)
}

let revision = 0
async function load() {
  const request = ++revision
  loading.value = true
  try {
    // 页签数量跟随当前筛选（状态除外）
    const [res, c] = await Promise.all([ordersApi.list({ ...filters(), page: q.page, size: q.size }), ordersApi.counts({ ...filters(), status: '' })])
    if (request !== revision) return
    rows.value = res.list
    total.value = res.total
    counts.value = c
  } catch {
    /* 已提示 */
  } finally {
    if (request === revision) loading.value = false
  }
}

function search() {
  q.page = 1
  load()
}

function reset() {
  Object.assign(q, { keyword: '', buyer: '', csId: '', boosterId: '', range: null })
  search()
}

// 从概览的待办或员工页跳过来：/orders?status=delivering、/orders?csId=s2、/orders?boosterId=s4。
// 带参数进来时其他筛选清空，只按链接条件查，然后把地址还原。
function applyQuery(query) {
  const { status, csId, boosterId } = query
  if (!status && !csId && !boosterId) return false
  Object.assign(q, {
    status: status && tabs.some((t) => t.key === status) ? String(status) : 'all',
    csId: csId ? String(csId) : '', boosterId: boosterId ? String(boosterId) : '',
    keyword: '', buyer: '', range: null, page: 1,
  })
  router.replace({ query: {} })
  return true
}
watch(
  () => route.query,
  (query) => { if (applyQuery(query)) load() },
)

function onStorage(event) {
  if (event.key === 'h5shop:orders') load()
}
let timer = 0
function refresh() {
  if (!document.hidden && !loading.value) load()
}
onMounted(() => {
  if (REAL_BACKEND) {
    window.addEventListener('focus', refresh)
    timer = window.setInterval(refresh, 15_000)
  }
  window.addEventListener('storage', onStorage)
  applyQuery(route.query)
  loadOptions()
  load()
})
onBeforeUnmount(() => {
  window.removeEventListener('storage', onStorage)
  window.removeEventListener('focus', refresh)
  window.clearInterval(timer)
})

// 抽屉里处理了订单：刷新列表和数量
watch(
  () => admin.version,
  () => load(),
)

async function exportCsv() {
  exporting.value = true
  try {
    const { filename, text, count } = await ordersApi.export(filters())
    saveText(filename, text)
    ElMessage.success(`已导出 ${count} 条订单`)
  } catch {
    /* 已提示 */
  } finally {
    exporting.value = false
  }
}

async function copyId(id) {
  if (await writeClipboard(id)) ElMessage.success('已复制订单号')
  else ElMessage.warning('复制失败，请手动复制订单号')
}
</script>

<template>
  <div class="panel">
    <el-tabs v-model="q.status" class="tabs" @tab-change="search">
      <el-tab-pane v-for="t in tabs" :key="t.key" :name="t.key">
        <template #label>
          <span>{{ t.title }}</span>
          <span v-if="counts[t.key] !== undefined" class="count" :class="{ todo: isTodo(t.key) && counts[t.key] > 0 }">{{ counts[t.key] }}</span>
        </template>
      </el-tab-pane>
    </el-tabs>

    <div class="toolbar">
      <el-input v-model="q.keyword" placeholder="订单号 / 商品名" clearable :prefix-icon="Search" style="width: 200px" @keyup.enter="search" @clear="search" />
      <el-input v-model="q.buyer" placeholder="买家 ID / 昵称" clearable style="width: 160px" @keyup.enter="search" @clear="search" />
      <el-select v-model="q.csId" placeholder="派单人" clearable filterable style="width: 130px" title="最后一次派单的人" @change="search">
        <el-option v-for="o in withCurrent(options.dispatchers, q.csId)" :key="o.id" :label="o.name" :value="o.id" />
      </el-select>
      <el-select v-model="q.boosterId" placeholder="打手" clearable filterable style="width: 130px" title="当前或最终派单名单里的打手" @change="search">
        <el-option v-for="o in withCurrent(options.boosters, q.boosterId)" :key="o.id" :label="o.name" :value="o.id" />
      </el-select>
      <el-date-picker
        v-model="q.range"
        type="daterange"
        value-format="x"
        range-separator="至"
        start-placeholder="下单开始日期"
        end-placeholder="结束日期"
        :shortcuts="shortcuts"
        style="width: 260px"
        @change="search"
      />
      <el-button type="primary" plain @click="search">查询</el-button>
      <el-button @click="reset">重置</el-button>
      <span class="spacer" />
      <el-button :icon="Download" :loading="exporting" @click="exportCsv">导出 CSV</el-button>
    </div>

    <el-table v-loading="loading" :data="rows" row-key="id" class="table" @row-click="(row) => admin.openOrder(row.id)">
      <el-table-column label="商品" min-width="250">
        <template #default="{ row }">
          <div class="goods-cell">
            <img :src="row.goods.image.url" alt="" />
            <div class="t">
              <div class="ellipsis" :title="row.goods.title">{{ row.goods.title }}</div>
              <div v-if="row.goods.optionLabel" class="small">{{ formatOrderOption(row.goods) }}</div>
              <div v-if="row.goods.retired" class="muted small">历史商品 · 已下架</div>
              <div class="muted small">
                <button type="button" class="order-id mono" :title="'复制订单号 ' + row.id" @click.stop="copyId(row.id)">{{ row.id }}<el-icon><CopyDocument /></el-icon></button>
                · {{ yuan(row.goods.price) }} × {{ row.quantity }} {{ row.goods.unit }}
              </div>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="买家" min-width="170">
        <template #default="{ row }">
          <div class="buyer">
            <UserCell :user="row.buyer" :size="28" />
            <VipTag v-if="row.buyer.vipLevel" :level="row.buyer.vipLevel" />
          </div>
          <div v-if="preferredBoosterNames(row)" class="small preference">意向打手 · {{ preferredBoosterNames(row) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="处理人" width="120">
        <template #default="{ row }">
          <template v-if="row.goods.deliverMode === 'service'">
            <template v-if="row.boosters?.length === 2">
              <div v-for="b in row.boosters" :key="b.id" class="small ellipsis" :title="b.name">
                <span v-if="row.status === 'assigned' || row.status === 'awaitingStart'" :class="b.accepted ? 'accepted' : 'muted'">{{ b.accepted ? '已接' : '待接' }}</span>
                <span v-else>打手</span>
                {{ b.name }}
              </div>
            </template>
            <div v-else-if="row.booster" class="small ellipsis" :title="row.booster.name">打手 {{ row.booster.name }}</div>
            <div v-if="row.cs" class="muted small">客服 {{ row.cs.name }}</div>
            <span v-if="!row.booster && !row.cs" class="muted small">未派单</span>
          </template>
          <span v-else class="muted small">—</span>
        </template>
      </el-table-column>
      <el-table-column label="订单金额" width="110" align="right">
        <template #default="{ row }">
          <span class="money amount">{{ yuan(row.amount) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="130">
        <template #default="{ row }">
          <div class="status-cell">
            <span v-if="row.goods.deliverMode === 'service' && row.status === 'refunding'" class="pill warn dot">售后审核中</span>
            <span v-else-if="row.goods.deliverMode === 'service' && row.status === 'refunded'" class="pill dot" title="仅记录售后结果，退款由客服在平台外办理">售后已处理</span>
            <StatusTag v-else :status="row.status" />
            <el-tooltip v-if="row.adminRemark" :content="`后台备注：${row.adminRemark}`" placement="top">
              <el-icon class="remark-icon"><ChatLineSquare /></el-icon>
            </el-tooltip>
          </div>
          <div v-if="row.boosters?.length === 2 && row.status === 'assigned'" class="small muted">
            已接单 {{ row.boosters.filter(b => b.accepted).length }}/2
          </div>
          <div v-if="row.status === 'dispatching' && row.offlineService" class="small muted">
            {{ row.releasedAt == null ? '未开放报名' : `已报名 ${row.hallCount || 0} 人` }}
          </div>
          <div v-if="row.status === 'awaitingStart'" class="small muted">等待客服开始</div>
          <div v-if="row.status === 'confirming'" class="small muted">{{ admin.canReviewReports ? '请核对报单' : '等待管理员审核' }}</div>
          <div v-if="row.status === 'refunding'" class="muted small ellipsis" :title="row.refundReason">{{ row.refundReason }}</div>
        </template>
      </el-table-column>
      <el-table-column :label="REAL_BACKEND ? '下单时间（北京）' : '下单时间'" width="150">
        <template #default="{ row }">{{ dateTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="" width="86" align="right">
        <template #default="{ row }">
          <el-button link type="primary" @click.stop="admin.openOrder(row.id)">{{ row.status === 'confirming' ? (admin.canReviewReports ? '审核' : '报单详情') : '详情' }}</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="q.page"
        v-model:page-size="q.size"
        :total="total"
        :page-sizes="[20, 50, 100]"
        layout="total, sizes, prev, pager, next"
        background
        @current-change="load"
        @size-change="search"
      />
    </div>
  </div>
</template>

<style scoped>
.tabs :deep(.el-tabs__header) {
  margin-bottom: 14px;
}
.tabs :deep(.el-tabs__nav-wrap::after) {
  height: 1px;
  background: var(--line-soft);
}
.count {
  display: inline-block;
  min-width: 20px;
  padding: 0 6px;
  margin-left: 6px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: var(--text-2);
  text-align: center;
  background: var(--info-tint);
  border-radius: 6px;
}
.tabs :deep(.is-active) .count {
  color: var(--accent);
  background: var(--accent-tint);
}
.count.todo,
.tabs :deep(.is-active) .count.todo {
  color: #fff;
  background: #ef4444;
}
.amount {
  font-size: 14px;
  font-weight: 650;
  color: var(--text-1);
}
.order-id {
  display: inline-flex;
  gap: 3px;
  align-items: center;
  padding: 0;
  font-size: 12px;
  color: inherit;
  cursor: pointer;
  background: none;
  border: 0;
}
.order-id:hover {
  color: var(--accent);
}
.order-id .el-icon {
  opacity: 0.6;
}
.table :deep(.el-table__row) {
  cursor: pointer;
}
.goods-cell img {
  object-position: center top;
}
.small {
  font-size: 12px;
}
.accepted {
  color: var(--good);
}
.buyer {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
.preference {
  margin-top: 4px;
  line-height: 1.5;
  color: var(--text-2);
  overflow-wrap: anywhere;
}
.status-cell {
  display: flex;
  gap: 6px;
  align-items: center;
}
.remark-icon {
  color: var(--text-3);
}
</style>
