<script setup>
// KOOK 看板：服务器每天的新进、退出、活跃、回流和在线人数，以及员工此刻在 KOOK 上是否在线。
// 数据由服务端每 10 分钟拉一次成员名单记下来（见 server/kook-stats.mjs），这里只读。
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Connection, Refresh, Sunrise, SwitchButton, TrendCharts, User, UserFilled } from '@element-plus/icons-vue'
import { kookApi } from '../../api'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import ChartCard from '../../components/ChartCard.vue'
import EmptyState from '../../components/EmptyState.vue'
import RankTag from '../../components/RankTag.vue'
import StatTile from '../../components/StatTile.vue'
import { barOption, groupedBarOption, lineOption } from '../../utils/charts'

const days = ref(30)
const data = ref(null)
const loading = ref(false)
const refreshing = ref(false)
let timer = null

async function load() {
  loading.value = true
  try {
    data.value = await kookApi.dashboard(days.value)
  } catch {
    /* 请求层已提示 */
  } finally {
    loading.value = false
  }
}
async function refresh() {
  refreshing.value = true
  try {
    data.value = await kookApi.refreshDashboard(days.value)
  } catch {
    /* 请求层已提示 */
  } finally {
    refreshing.value = false
  }
}
onMounted(() => {
  load()
  // 页面开着时跟着服务端的采集节奏刷新（不额外触发采集）。
  timer = setInterval(() => { if (!document.hidden) load() }, 5 * 60e3)
})
onUnmounted(() => clearInterval(timer))

const int = (n) => (n == null ? '—' : Number(n).toLocaleString('zh-CN'))
// 天按北京时间切分，页面上的时间也一律显示北京时间，不随看后台的人所在时区变化。
const TZ = { timeZone: 'Asia/Shanghai', hour12: false }
const hhmm = (ms) => (ms ? new Date(ms).toLocaleTimeString('zh-CN', { ...TZ, hour: '2-digit', minute: '2-digit' }) : '—')
const mdhm = (ms) => (ms ? new Date(ms).toLocaleString('zh-CN', { ...TZ, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
const label = (d) => d.slice(5).replace('-', '/')
function ago(ms) {
  if (!ms) return ''
  const m = Math.round((Date.now() - ms) / 60e3)
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟前`
  if (m < 24 * 60) return `${Math.round(m / 60)} 小时前`
  return `${Math.round(m / 1440)} 天前`
}

const ready = computed(() => data.value?.ready)
const series = computed(() => data.value?.series || [])
const t = computed(() => data.value?.todayStats || {})
const y = computed(() => series.value.at(-2) || {})

// —— 每日新进与退出 ——
const flowOption = computed(() =>
  groupedBarOption({
    categories: series.value.map((r) => label(r.day)),
    series: [
      { name: '新进', data: series.value.map((r) => r.joins) },
      { name: '退出', data: series.value.map((r) => r.exits) },
    ],
    fmtValue: (v) => `${int(v)} 人`,
  }),
)
const flowRows = computed(() =>
  series.value.slice().reverse().map((r) => ({
    day: r.day, joins: int(r.joins), exits: int(r.exits), net: (r.joins - r.exits > 0 ? '+' : '') + (r.joins - r.exits), returns: int(r.returns),
  })),
)

// —— 每日活跃 ——
const activeOption = computed(() =>
  lineOption({
    categories: series.value.map((r) => label(r.day)),
    series: [{ name: '活跃人数', data: series.value.map((r) => r.active) }],
    fmtValue: (v) => (v == null ? '还没开始统计' : `${int(v)} 人`),
  }),
)
const activeRows = computed(() => series.value.slice().reverse().map((r) => ({ day: r.day, active: r.active == null ? '—' : int(r.active), returns: int(r.returns) })))

// —— 今天的在线人数（每 10 分钟一格，和昨天同时段对比） ——
const SLOT = 10 * 60e3
const slots = Array.from({ length: 144 }, (_, i) => `${String(Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}`)
function bucket(points, upTo = 144) {
  const out = Array(upTo).fill(null)
  for (const [offset, v] of points || []) {
    const i = Math.floor(offset / SLOT)
    if (i >= 0 && i < upTo) out[i] = Math.max(out[i] ?? 0, v)
  }
  return out
}
const onlineOption = computed(() => {
  const today = data.value?.online?.today || []
  const nowSlot = today.length ? Math.floor(today.at(-1)[0] / SLOT) + 1 : 0
  return lineOption({
    categories: slots,
    series: [
      { name: '今天', data: bucket(today, nowSlot) },
      { name: '昨天', data: bucket(data.value?.online?.yesterday) },
    ],
    fmtValue: (v) => (v == null ? '—' : `${int(v)} 人在线`),
  })
})
const onlineRows = computed(() => {
  const today = bucket(data.value?.online?.today)
  const yest = bucket(data.value?.online?.yesterday)
  return slots.map((s, i) => ({ time: s, today: today[i] == null ? '—' : int(today[i]), yesterday: yest[i] == null ? '—' : int(yest[i]) })).filter((r) => r.today !== '—' || r.yesterday !== '—')
})

// —— 每日在线峰值 ——
const peakOption = computed(() =>
  barOption({
    categories: series.value.map((r) => label(r.day)),
    data: series.value.map((r) => r.peakOnline ?? 0),
    name: '在线峰值',
    fmtValue: (v) => `${int(v)} 人`,
  }),
)
const peakRows = computed(() => series.value.slice().reverse().map((r) => ({ day: r.day, peak: r.peakOnline == null ? '—' : int(r.peakOnline), avg: r.avgOnline == null ? '—' : int(r.avgOnline), members: r.members == null ? '—' : int(r.members) })))

// —— 员工在线 ——
const ROLE = { admin: '管理员', cs: '客服', booster: '打手' }
const sortStaff = (list) => list.slice().sort((a, b) => Number(b.online) - Number(a.online) || (b.activeAt || 0) - (a.activeAt || 0))
const staffGroups = computed(() => {
  const all = data.value?.staff || []
  return [
    { key: 'cs', title: '客服与管理员', list: sortStaff(all.filter((s) => s.role !== 'booster')) },
    { key: 'booster', title: '打手', list: sortStaff(all.filter((s) => s.role === 'booster')) },
  ].map((g) => ({ ...g, online: g.list.filter((s) => s.online).length }))
})

// —— 最近新进 ——
const WELCOME = { sent: ['已发', 'good'], pending: ['待发', 'accent'], blocked: ['拒收', 'warn'], failed: ['失败', 'bad'], skipped: ['跳过', ''] }
</script>

<template>
  <div class="kook-dash">
    <div class="filters">
      <el-radio-group v-model="days" @change="load">
        <el-radio-button :value="7">近 7 天</el-radio-button>
        <el-radio-button :value="30">近 30 天</el-radio-button>
        <el-radio-button :value="90">近 90 天</el-radio-button>
      </el-radio-group>
      <el-button :icon="Refresh" :loading="refreshing" :disabled="!ready" @click="refresh">立即采集</el-button>
      <span v-if="data?.ready" class="muted small">
        {{ data.guildName || 'KOOK 服务器' }} · 最近采集 {{ hhmm(data.lastSyncAt) }}（{{ ago(data.lastSyncAt) || '还没采集' }}），每 10 分钟自动采集一次 · 北京时间
        <template v-if="data.profileCoverage?.bound"> · 已获取头像 {{ int(data.profileCoverage.avatars) }} / {{ int(data.profileCoverage.bound) }} 个绑定账号</template>
      </span>
    </div>

    <div v-if="data && !data.ready" class="panel">
      <EmptyState :text="data.reason || data.lastError || '还没有可统计的 KOOK 服务器'" />
    </div>
    <div v-else-if="data?.lastError" class="panel warning" role="alert">最近一次采集失败：{{ data.lastError }}。稍后会自动重试，也可以点「立即采集」。</div>
    <div v-else-if="data?.profileWarning" class="panel warning" role="alert">{{ data.profileWarning }} 服务器成员资料已正常采集。</div>
    <div v-if="ready && !data.now && !data.lastError" class="panel muted">服务启动后约半分钟进行第一次采集，请稍后刷新页面。</div>

    <template v-if="ready && data.now">
      <div class="grid6">
        <StatTile label="服务器人数" :icon="UserFilled" :value="int(data.now.members)" :current="data.now.members" :previous="data.membersWeekAgo" compare-label="较 7 天前" />
        <StatTile label="当前在线" :icon="Connection" :value="int(data.now.online)" :hint="`KOOK 统计 · ${hhmm(data.now.at)}`" />
        <StatTile label="今日新进" :icon="User" :value="int(t.joins)" :hint="`昨天 ${int(y.joins)}`" />
        <StatTile label="今日退出" :icon="SwitchButton" :value="int(t.exits)" :hint="`昨天 ${int(y.exits)}`" />
        <StatTile label="今日活跃" :icon="TrendCharts" :value="int(t.active)" :hint="y.active == null ? '昨天还没开始统计' : `昨天 ${int(y.active)}`" />
        <StatTile label="今日回流" :icon="Sunrise" :value="int(t.returns)" :hint="`昨天 ${int(y.returns)} · 退出后重进或 7 天未活跃后回来`" />
      </div>

      <div class="grid2">
        <ChartCard
          title="每日新进与退出"
          :subtitle="`近 ${days} 天，按北京时间算天`"
          :option="flowOption"
          :loading="loading"
          :columns="[{ key: 'day', label: '日期' }, { key: 'joins', label: '新进', align: 'right' }, { key: 'exits', label: '退出', align: 'right' }, { key: 'net', label: '净增', align: 'right' }, { key: 'returns', label: '回流', align: 'right' }]"
          :rows="flowRows"
        />
        <ChartCard
          title="每日活跃人数"
          :subtitle="data.trackingSince ? `${data.trackingSince} 开始统计，之前的日子没有数据` : '还没开始统计'"
          :option="activeOption"
          :loading="loading"
          :columns="[{ key: 'day', label: '日期' }, { key: 'active', label: '活跃', align: 'right' }, { key: 'returns', label: '回流', align: 'right' }]"
          :rows="activeRows"
        />
        <ChartCard
          title="今天的在线人数"
          subtitle="每 10 分钟一个点，和昨天同时段对比"
          :option="onlineOption"
          :loading="loading"
          :columns="[{ key: 'time', label: '时间' }, { key: 'today', label: '今天', align: 'right' }, { key: 'yesterday', label: '昨天', align: 'right' }]"
          :rows="onlineRows"
        />
        <ChartCard
          title="每日在线峰值"
          :subtitle="`近 ${days} 天，标出最高的一天`"
          :option="peakOption"
          :loading="loading"
          :columns="[{ key: 'day', label: '日期' }, { key: 'peak', label: '峰值在线', align: 'right' }, { key: 'avg', label: '平均在线', align: 'right' }, { key: 'members', label: '服务器人数', align: 'right' }]"
          :rows="peakRows"
        />
      </div>

      <div class="grid2 lists">
        <div class="panel">
          <h3 class="panel-title">员工在线 <span class="extra muted">{{ hhmm(data.membersAt) }} 采集</span></h3>
          <p class="muted small lead">绑定了 KOOK 的在职员工此刻是否在 KOOK 上在线，最多晚 10 分钟。</p>
          <EmptyState v-if="!data.staff.length" compact text="还没有员工绑定 KOOK 账号" />
          <div v-for="g in staffGroups" v-show="g.list.length" :key="g.key" class="staff-group">
            <div class="group-head"><b>{{ g.title }}</b> <span class="muted small">在线 {{ g.online }} / {{ g.list.length }}</span></div>
            <div v-for="s in g.list" :key="s.id" class="staff-row">
              <ProfileAvatar :avatar="s.avatar" :kook-avatar="s.kookAvatar" :name="s.name" :size="24" />
              <span class="name ellipsis">{{ s.name }}</span>
              <span class="muted small">{{ ROLE[s.role] }}</span>
              <RankTag v-if="s.role === 'booster' && s.rank" :rank="s.rank" size="small" />
              <span class="grow" />
              <span v-if="s.inGuild === false" class="pill small">不在服务器</span>
              <span v-else-if="s.online" class="pill dot good small">在线</span>
              <span v-else class="pill small">离线<template v-if="s.activeAt"> · {{ ago(s.activeAt) }}活跃</template></span>
            </div>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title">最近新进 <span class="extra muted">最近 20 人</span></h3>
          <EmptyState v-if="!data.recentJoins.length" compact text="还没有新进记录" />
          <el-table v-else :data="data.recentJoins" size="small" max-height="420">
            <el-table-column label="进服时间" width="104">
              <template #default="{ row }">{{ mdhm(row.at) }}</template>
            </el-table-column>
            <el-table-column label="成员" min-width="120">
              <template #default="{ row }">
                <span v-if="row.nickname">{{ row.nickname }}</span>
                <span v-else class="muted small">ID {{ row.userId }}</span>
                <span v-if="row.inGuild === false" class="muted small"> · 已退出</span>
              </template>
            </el-table-column>
            <el-table-column label="记录方式" width="80">
              <template #default="{ row }"><span class="muted small">{{ row.source === 'event' ? '实时' : '名单补记' }}</span></template>
            </el-table-column>
            <el-table-column label="欢迎私信" width="80">
              <template #default="{ row }">
                <span v-if="WELCOME[row.welcome]" class="pill small" :class="WELCOME[row.welcome][1]">{{ WELCOME[row.welcome][0] }}</span>
                <span v-else class="muted small">—</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>

      <details class="panel notes">
        <summary>数字怎么算的</summary>
        <ul class="muted small">
          <li>新进：KOOK 实时推送的进服事件；机器人离线期间进来的人，下次采集时按入服时间补记。看板启用前 30 天的新进按成员入服时间补算，只含还在服务器里的人。</li>
          <li>退出：KOOK 实时推送的退服事件；漏掉的在下次采集时发现名单里没有了再补记。看板启用前的退出无法补算。</li>
          <li>活跃：KOOK 成员资料里的「最近活跃时间」落在当天的人。启用当天开始统计，之前的日子没有数据。</li>
          <li>回流：退出后又重新加入，或 7 天以上没活跃后又活跃。</li>
          <li>在线：KOOK 给出的在线人数，每次采集记一个点；员工在线状态以最近一次采集为准，最多晚 10 分钟。</li>
          <li>顾客、员工和打手共用本轮采集。头像按已绑定的 KOOK 账号去重统计，店内自传头像优先显示。</li>
          <li>仅为已绑定账号保存展示资料和曾用名，不保存聊天内容。采样保留 180 天，进出记录保留 400 天。</li>
        </ul>
      </details>
    </template>
  </div>
</template>

<style scoped>
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin-bottom: 16px;
}
.grid6,
.grid2 {
  display: grid;
  gap: 16px;
  margin-bottom: 16px;
}
.grid6 {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.grid2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.grid2 .panel + .panel,
.grid2 :deep(.panel + .panel) {
  margin-top: 0;
}
.warning {
  color: var(--el-color-danger);
}
.lead {
  margin: -4px 0 10px;
}
.staff-group + .staff-group {
  margin-top: 14px;
}
.group-head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  margin-bottom: 6px;
}
.staff-row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}
.staff-row .name {
  max-width: 9em;
}
.grow {
  flex: 1;
}
.notes summary {
  cursor: pointer;
  font-weight: 600;
}
.notes ul {
  margin: 10px 0 0;
  padding-left: 18px;
  line-height: 1.8;
}
@media (max-width: 1200px) {
  .grid6 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@media (max-width: 900px) {
  .grid2 {
    grid-template-columns: minmax(0, 1fr);
  }
  .grid6 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
