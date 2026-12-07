<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { WarningFilled } from '@element-plus/icons-vue'
import ChartCard from '../components/ChartCard.vue'
import MeterBar from '../components/MeterBar.vue'
import StatTile from '../components/StatTile.vue'
import { getDashboard } from '../api'
import { barOption, centsToNum, lineOption } from '../utils/charts'
import { int, yuan, yuanShort } from '../utils/fmt'

const router = useRouter()
const days = ref(7)
const data = ref(null)
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    data.value = await getDashboard(days.value)
  } finally {
    loading.value = false
  }
}
onMounted(load)

const t = computed(() => data.value?.today)
const y = computed(() => data.value?.yesterday)
const label = (d) => d.slice(5).replace('-', '/') // 2026-12-07 → 12/07

const gmvOption = computed(() => {
  const trend = data.value?.trend || []
  return lineOption({
    categories: trend.map((p) => label(p.date)),
    series: [
      { name: '成交额', data: trend.map((p) => centsToNum(p.gmv)) },
      { name: '退款额', data: trend.map((p) => centsToNum(p.refund)) },
    ],
    fmtValue: (v) => `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`,
  })
})
const ordersOption = computed(() => {
  const trend = data.value?.trend || []
  return barOption({
    categories: trend.map((p) => label(p.date)),
    data: trend.map((p) => p.orders),
    name: '支付订单',
    fmtValue: (v) => `${v} 单`,
  })
})
const tableRows = computed(() =>
  (data.value?.trend || [])
    .slice()
    .reverse()
    .map((p) => ({ date: p.date, gmv: yuan(p.gmv), refund: yuan(p.refund), orders: int(p.orders) })),
)
const maxQty = computed(() => Math.max(1, ...(data.value?.topGoods || []).map((g) => g.qty)))
</script>

<template>
  <div v-if="data" class="dash">
    <div class="section-label">今日</div>
    <div class="grid4">
      <StatTile label="成交额" :value="yuanShort(t.gmv)" :current="t.gmv" :previous="y.gmv" compare-label="较昨日同时段" />
      <StatTile label="支付订单" :value="int(t.paidOrders)" :current="t.paidOrders" :previous="y.paidOrders" compare-label="较昨日同时段" />
      <StatTile label="退款额" :value="yuanShort(t.refundAmount)" :current="t.refundAmount" :previous="y.refundAmount" :up-is-good="false" compare-label="较昨日同时段" />
      <StatTile label="新增用户" :value="int(t.newUsers)" :current="t.newUsers" :previous="y.newUsers" compare-label="较昨日同时段" />
    </div>

    <div class="section-label">待处理</div>
    <div class="grid3">
      <StatTile label="待发货" :value="int(data.todo.delivering)" hint="人工发货商品，付款后等你发货" clickable @click="router.push('/orders?status=delivering')" />
      <StatTile label="退款申请" :value="int(data.todo.refunding)" hint="买家申请了退款，等你审核" clickable @click="router.push('/orders?status=refunding')" />
      <StatTile
        label="库存告急"
        :value="int(data.todo.lowStock)"
        hint="在售卡密商品，可售数不超过告急阈值"
        clickable
        @click="router.push({ path: '/goods', query: { status: 'on', mode: 'card', orderBy: 'stock', order: 'asc' } })"
      />
    </div>

    <div class="filters">
      <el-radio-group v-model="days" size="default" @change="load">
        <el-radio-button :value="7">近 7 天</el-radio-button>
        <el-radio-button :value="30">近 30 天</el-radio-button>
      </el-radio-group>
      <span class="muted">按付款时间统计；退款额按退款完成时间统计</span>
    </div>

    <div class="grid2">
      <ChartCard
        title="成交额与退款额"
        subtitle="单位：元"
        :option="gmvOption"
        :loading="loading"
        :columns="[
          { key: 'date', label: '日期' },
          { key: 'gmv', label: '成交额', align: 'right' },
          { key: 'refund', label: '退款额', align: 'right' },
        ]"
        :rows="tableRows"
      />
      <ChartCard
        title="支付订单数"
        subtitle="单位：单"
        :option="ordersOption"
        :loading="loading"
        :columns="[
          { key: 'date', label: '日期' },
          { key: 'orders', label: '支付订单', align: 'right' },
        ]"
        :rows="tableRows"
      />
    </div>

    <div class="grid2 bottom">
      <div class="panel" :class="{ stale: loading }">
        <h3 class="panel-title">热销商品 Top 10 <span class="extra muted">按件数，不含已退款</span></h3>
        <div v-if="!data.topGoods.length" class="muted empty">这段时间还没有成交</div>
        <div v-for="(g, i) in data.topGoods" :key="g.id" class="rank-row">
          <span class="rank" :class="{ top3: i < 3 }">{{ i + 1 }}</span>
          <img :src="g.image" alt="" />
          <div class="rank-main">
            <div class="ellipsis">{{ g.title }}</div>
            <MeterBar :ratio="g.qty / maxQty" :height="6" />
          </div>
          <div class="rank-fig">
            <div>{{ int(g.qty) }} 件</div>
            <div class="muted">{{ yuan(g.amount) }}</div>
          </div>
        </div>
      </div>

      <div class="panel">
        <h3 class="panel-title">库存告急 <span class="extra muted">共 {{ data.todo.lowStock }} 件</span></h3>
        <div v-if="!data.lowStock.length" class="muted empty">库存都很充足</div>
        <div v-for="g in data.lowStock" :key="g.id" class="stock-row">
          <span class="ellipsis">{{ g.title }}</span>
          <span class="stock-state" :class="g.stock === 0 ? 'out' : 'low'">
            <el-icon><WarningFilled /></el-icon>{{ g.stock === 0 ? '已售罄' : `剩 ${g.stock} 件` }}
          </span>
          <el-button link type="primary" @click="router.push(`/goods/${g.id}/cards`)">补卡密</el-button>
        </div>
      </div>
    </div>
  </div>
  <div v-else v-loading="true" class="placeholder" />
</template>

<style scoped>
.section-label {
  margin: 4px 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: #666;
}
.grid4,
.grid3,
.grid2 {
  display: grid;
  gap: 16px;
  margin-bottom: 20px;
}
.grid4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.grid3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.grid2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.grid2 .panel + .panel {
  margin-top: 0;
}
.filters {
  display: flex;
  gap: 14px;
  align-items: center;
  margin-bottom: 14px;
  font-size: 12px;
}
.stale {
  opacity: 0.55;
  transition: opacity 0.2s;
}
.empty {
  padding: 24px 0;
  text-align: center;
}
.rank-row {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 7px 0;
}
.rank {
  flex: none;
  width: 20px;
  font-weight: 600;
  text-align: center;
  color: #86909c;
}
.rank.top3 {
  color: #1f2329;
}
.rank-row img {
  flex: none;
  width: 36px;
  height: 36px;
  object-fit: cover;
  border-radius: 4px;
}
.rank-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
}
.rank-fig {
  flex: none;
  width: 96px;
  font-size: 13px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.rank-fig .muted {
  font-size: 12px;
}
.stock-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 9px 0;
  font-size: 13px;
  border-bottom: 1px solid #f2f3f5;
}
.stock-row .ellipsis {
  flex: 1;
}
.stock-state {
  display: inline-flex;
  flex: none;
  gap: 4px;
  align-items: center;
  font-size: 12px;
}
.stock-state.out {
  color: #dc3c3d;
}
.stock-state.low {
  color: #b35900;
}
.placeholder {
  height: 400px;
}
</style>
