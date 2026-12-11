<script setup>
import { onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ChatLineSquare, Download, Search } from '@element-plus/icons-vue'
import { ADMIN_ORDER_TABS } from '@/constants/order'
import { ordersApi } from '../../api'
import StatusTag from '../../components/StatusTag.vue'
import UserCell from '../../components/UserCell.vue'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { saveText } from '../../utils/file'
import { dateTime, yuan } from '../../utils/fmt'

const DAY = 24 * 3600 * 1000
// 需要商家处理的页签，数量标成醒目色
const TODO_TABS = new Set(['dispatching', 'confirming', 'delivering', 'refunding'])

const route = useRoute()
const router = useRouter()
const admin = useAdminStore()

// 筛选条件放在模块里：切到别的页面再回来，筛选和页码还在
const saved = { status: 'all', keyword: '', buyer: '', range: null, page: 1, size: 20 }
const q = reactive(saved)

const rows = ref([])
const total = ref(0)
const counts = ref({})
const loading = ref(false)
const exporting = ref(false)

const shortcuts = [
  { text: '今天', value: () => [today(), today()] },
  { text: '近 7 天', value: () => [today() - 6 * DAY, today()] },
  { text: '近 30 天', value: () => [today() - 29 * DAY, today()] },
]
function today() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 当前筛选条件（日期选到天，结束日包含当天） */
function filters() {
  const [from, to] = q.range || []
  return { status: q.status, keyword: q.keyword, buyer: q.buyer, from: from || '', to: to ? Number(to) + DAY - 1 : '' }
}

async function load() {
  loading.value = true
  try {
    const [res, c] = await Promise.all([ordersApi.list({ ...filters(), page: q.page, size: q.size }), ordersApi.counts()])
    rows.value = res.list
    total.value = res.total
    counts.value = c
  } catch {
    /* 已提示 */
  } finally {
    loading.value = false
  }
}

function search() {
  q.page = 1
  load()
}

function reset() {
  Object.assign(q, { keyword: '', buyer: '', range: null })
  search()
}

// 从概览的待办跳过来：/orders?status=delivering
watch(
  () => route.query.status,
  (s) => {
    if (!s) return
    q.status = ADMIN_ORDER_TABS.some((t) => t.key === s) ? String(s) : 'all'
    Object.assign(q, { keyword: '', buyer: '', range: null })
    router.replace({ query: {} })
    search()
  },
)

onMounted(() => {
  if (route.query.status) {
    q.status = ADMIN_ORDER_TABS.some((t) => t.key === route.query.status) ? String(route.query.status) : 'all'
    Object.assign(q, { keyword: '', buyer: '', range: null, page: 1 })
    router.replace({ query: {} })
  }
  load()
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
</script>

<template>
  <div class="panel">
    <el-tabs v-model="q.status" class="tabs" @tab-change="search">
      <el-tab-pane v-for="t in ADMIN_ORDER_TABS" :key="t.key" :name="t.key">
        <template #label>
          <span>{{ t.title }}</span>
          <span v-if="counts[t.key] !== undefined" class="count" :class="{ todo: TODO_TABS.has(t.key) && counts[t.key] > 0 }">{{ counts[t.key] }}</span>
        </template>
      </el-tab-pane>
    </el-tabs>

    <div class="toolbar">
      <el-input v-model="q.keyword" placeholder="订单号 / 商品名" clearable :prefix-icon="Search" style="width: 200px" @keyup.enter="search" @clear="search" />
      <el-input v-model="q.buyer" placeholder="买家 ID / 昵称" clearable style="width: 160px" @keyup.enter="search" @clear="search" />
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
              <div class="ellipsis">{{ row.goods.title }}</div>
              <div class="muted small">
                <span class="mono">{{ row.id }}</span> · {{ yuan(row.goods.price) }} × {{ row.quantity }}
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
        </template>
      </el-table-column>
      <el-table-column label="处理人" width="120">
        <template #default="{ row }">
          <template v-if="row.goods.deliverMode === 'service'">
            <div v-if="row.booster" class="small">打手 {{ row.booster.name }}</div>
            <div v-if="row.cs" class="muted small">客服 {{ row.cs.name }}</div>
            <span v-if="!row.booster && !row.cs" class="muted small">未派单</span>
          </template>
          <span v-else class="muted small">—</span>
        </template>
      </el-table-column>
      <el-table-column label="实付" width="110" align="right">
        <template #default="{ row }">
          <span class="money">{{ yuan(row.amount) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="130">
        <template #default="{ row }">
          <div class="status-cell">
            <StatusTag :status="row.status" />
            <el-tooltip v-if="row.adminRemark" :content="`后台备注：${row.adminRemark}`" placement="top">
              <el-icon class="remark-icon"><ChatLineSquare /></el-icon>
            </el-tooltip>
          </div>
          <div v-if="row.status === 'refunding'" class="muted small ellipsis" :title="row.refundReason">{{ row.refundReason }}</div>
        </template>
      </el-table-column>
      <el-table-column label="下单时间" width="150">
        <template #default="{ row }">{{ dateTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="" width="70" align="right">
        <template #default>
          <el-button link type="primary">详情</el-button>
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
.count {
  display: inline-block;
  min-width: 18px;
  padding: 0 6px;
  margin-left: 6px;
  font-size: 12px;
  line-height: 18px;
  color: var(--text-2);
  text-align: center;
  background: #f2f3f5;
  border-radius: 9px;
}
.count.todo {
  color: #fff;
  background: #f53f3f;
}
.table :deep(.el-table__row) {
  cursor: pointer;
}
.small {
  font-size: 12px;
}
.buyer {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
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
