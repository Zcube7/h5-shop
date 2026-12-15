<script setup>
import { REAL_BACKEND } from '@/config'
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
    name: '成交订单',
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
const team = computed(() => data.value?.team)
const maxIncome = computed(() => Math.max(1, ...(team.value?.rank || []).map((r) => r.income)))
</script>

<template>
  <div v-if="data" class="dash">
    <div class="section-label">今日</div>
    <div class="grid4">
      <StatTile label="成交额" :value="yuanShort(t.gmv)" :current="t.gmv" :previous="y.gmv" compare-label="较昨日同时段" />
      <StatTile label="成交订单" :value="int(t.paidOrders)" :current="t.paidOrders" :previous="y.paidOrders" compare-label="较昨日同时段" />
      <StatTile label="退款额" :value="yuanShort(t.refundAmount)" :current="t.refundAmount" :previous="y.refundAmount" :up-is-good="false" compare-label="较昨日同时段" />
      <StatTile label="新增用户" :value="int(t.newUsers)" :current="t.newUsers" :previous="y.newUsers" compare-label="较昨日同时段" />
    </div>

    <div class="section-label">待处理</div>
    <div :class="REAL_BACKEND ? 'grid4' : 'grid6'">
      <StatTile label="待派单" :value="int(data.todo.dispatching)" hint="可直接派单或开放打手报名" clickable @click="router.push('/work')" />
      <StatTile label="待开始" :value="int(data.todo.awaitingStart)" hint="打手已接单，等客服开始服务" clickable @click="router.push('/work')" />
      <StatTile label="待审核报单" :value="int(data.todo.confirming)" hint="查看报单说明和截图" clickable @click="router.push('/orders?status=confirming')" />
      <StatTile v-if="!REAL_BACKEND" label="待发货" :value="int(data.todo.delivering)" hint="人工发货商品，付款后等你发货" clickable @click="router.push('/orders?status=delivering')" />
      <StatTile label="退款申请" :value="int(data.todo.refunding)" hint="买家申请了退款，等你审核" clickable @click="router.push('/orders?status=refunding')" />
      <StatTile
        v-if="!REAL_BACKEND"
        label="库存告急"
        :value="int(data.todo.lowStock)"
        hint="在售卡密商品，可售数不超过告急阈值"
        clickable
        @click="router.push({ path: '/goods', query: { status: 'on', mode: 'card', orderBy: 'stock', order: 'asc' } })"
      />
    </div>

    <template v-if="team">
      <div class="section-label">团队</div>
      <div class="grid6">
        <StatTile label="打手在线" :value="`${team.boostersOnline} / ${team.boostersTotal}`" hint="接单中 / 启用的打手" clickable @click="router.push('/staff')" />
        <StatTile label="进行中" :value="`${int(team.serving)} 单`" hint="打手正在服务" clickable @click="router.push('/work')" />
        <StatTile label="今日完成" :value="`${int(team.doneToday)} 单`" hint="管理员今天确认完成的服务单" />
        <StatTile label="本月服务流水" :value="yuanShort(team.month.gmv)" :hint="`本月完成 ${int(team.month.done)} 单`" />
        <StatTile label="本月打手分成" :value="yuanShort(team.month.share)" hint="按每单的类型和比例算" />
        <StatTile label="本月店铺留存" :value="yuanShort(team.month.keep)" hint="服务流水 - 打手分成" />
      </div>
      <div class="grid2">
        <div class="panel">
          <h3 class="panel-title">打手本月排行 <span class="extra muted">按收入；完成后退款的不计</span></h3>
          <div v-for="(r, i) in team.rank" :key="r.id" class="rank-row">
            <span class="rank" :class="{ top3: i < 3 && r.income > 0 }">{{ i + 1 }}</span>
            <div class="rank-main">
              <div>{{ r.name }} <span class="online" :class="{ on: r.online }">{{ r.online ? '接单中' : '休息' }}</span></div>
              <MeterBar :ratio="r.income / maxIncome" :height="6" />
            </div>
            <div class="rank-fig">
              <div>{{ yuan(r.income) }}</div>
              <div class="muted">{{ int(r.done) }} 单</div>
            </div>
          </div>
        </div>
        <div class="panel">
          <h3 class="panel-title">客服今日派单 <span class="extra muted">含改派</span></h3>
          <el-table :data="team.cs" size="small">
            <el-table-column prop="name" label="客服" />
            <el-table-column label="派单" align="right"><template #default="{ row }">{{ row.dispatches }} 次</template></el-table-column>
          </el-table>
        </div>
      </div>
    </template>

    <div class="filters">
      <el-radio-group v-model="days" size="default" @change="load">
        <el-radio-button :value="7">近 7 天</el-radio-button>
        <el-radio-button :value="30">近 30 天</el-radio-button>
      </el-radio-group>
      <span class="muted">陪玩服务按首次开始时间统计，其他商品按付款时间统计</span>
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
        title="成交订单数"
        subtitle="单位：单"
        :option="ordersOption"
        :loading="loading"
        :columns="[
          { key: 'date', label: '日期' },
          { key: 'orders', label: '成交订单', align: 'right' },
        ]"
        :rows="tableRows"
      />
    </div>

    <div class="bottom" :class="{ grid2: !REAL_BACKEND }">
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

      <div v-if="!REAL_BACKEND" class="panel">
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
.grid6,
.grid4,
.grid3,
.grid2 {
  display: grid;
  gap: 16px;
  margin-bottom: 20px;
}
.grid6 {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.grid4 {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.online {
  margin-left: 6px;
  font-size: 12px;
  color: var(--text-3);
}
.online.on {
  color: #00b42a;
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
