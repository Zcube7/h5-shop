<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Download, Money, PieChart, Plus, RefreshRight, Search, User, Wallet } from '@element-plus/icons-vue'
import { FAMILY_SIZES, VIP_NAMES } from '@/constants/vip'
import { REAL_BACKEND } from '@/config'
import CustomerEditor from './CustomerEditor.vue'
import { usersApi } from '../../api'
import KookProfile from '../../components/KookProfile.vue'
import MeterBar from '../../components/MeterBar.vue'
import StatTile from '../../components/StatTile.vue'
import UserCell from '../../components/UserCell.vue'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { saveText } from '../../utils/file'
import { ago, date, dayStart, int, pct, yuan, yuanShort, yuanTrim } from '../../utils/fmt'

const DAY = 24 * 3600 * 1000
const ACTIVITY = [
  { value: 'active30', label: '近 30 天下过单' },
  { value: 'silent30', label: '超过 30 天没下单' },
  { value: 'never', label: '从未购买' },
]
const ACTIVITY_TEXT = Object.fromEntries(ACTIVITY.map((a) => [a.value, a.label]))
// 生日月份：本月、下月按北京时间计算，也可指定月份
const BIRTHDAY = [
  { value: 'this', label: '本月过生日' },
  { value: 'next', label: '下月过生日' },
  ...Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1).padStart(2, '0'), label: `${i + 1} 月生日` })),
]

const admin = useAdminStore()
const auth = useAuthStore()

// ---------- 顶部指标 + VIP 分层 ----------
const ov = ref(null)
async function loadOverview() {
  ov.value = await usersApi.overview().catch(() => ov.value)
}

/** 以后台设置的实际门槛显示每一档，最高一级没有上限。 */
function tierRange(level) {
  const t = ov.value?.thresholds || []
  if (level === 0) return `累计不到 ${yuanTrim(t[0])}`
  if (level === t.length) return `累计 ${yuanTrim(t[level - 1])} 起`
  return `${yuanTrim(t[level - 1])} ~ ${yuanTrim(t[level])}`
}

// 等级高的排在上面
const levels = computed(() => [...(ov.value?.levels || [])].reverse())
const people = computed(() => ov.value?.totalUsers || 0)
const editor = ref(null)
const groups = [
  ['', '全部顾客'], ['vip', 'VIP 顾客'], ['regular', '普通顾客'],
  ['registered', '已注册商城'], ['managed', '未注册商城'], ['pending', '待核对身份'],
]

// ---------- 用户列表 ----------
const saved = { keyword: '', kind: '', vip: '', active: '', status: '', birthday: '', hasPhone: '', range: null, orderBy: 'spent', order: 'desc', page: 1, size: 20 }
const q = reactive(saved)
const rows = ref([])
const total = ref(0)
const loading = ref(false)
const exporting = ref(false)
const listEl = ref(null)

function filters() {
  const [from, to] = q.range || []
  return {
    keyword: q.keyword,
    kind: q.kind,
    vip: q.vip,
    active: q.active,
    status: q.status,
    birthday: q.birthday,
    hasPhone: q.hasPhone,
    joinedFrom: dayStart(from),
    joinedTo: to ? dayStart(to) + DAY - 1 : '',
    orderBy: q.orderBy,
    order: q.order,
  }
}

let listVersion = 0
async function load() {
  const version = ++listVersion
  loading.value = true
  try {
    const res = await usersApi.list({ ...filters(), page: q.page, size: q.size })
    if (version !== listVersion) return
    rows.value = res.list
    total.value = res.total
  } catch {
    /* 已提示 */
  } finally {
    if (version === listVersion) loading.value = false
  }
}

function search() {
  q.page = 1
  load()
}

function reset() {
  Object.assign(q, { keyword: '', kind: '', vip: '', active: '', status: '', birthday: '', hasPhone: '', range: null })
  search()
}

function onSort({ prop, order }) {
  q.orderBy = order ? prop : 'spent'
  q.order = order === 'ascending' ? 'asc' : 'desc'
  search()
}

/** 点 VIP 分层表的一行：列表只看这一档 */
function pickLevel(row) {
  q.kind = ''
  q.vip = row.level
  search()
  listEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function exportCsv() {
  exporting.value = true
  try {
    const { filename, text, count } = await usersApi.export(filters())
    saveText(filename, text)
    ElMessage.success(`已导出 ${count} 位用户`)
  } catch {
    /* 已提示 */
  } finally {
    exporting.value = false
  }
}

onMounted(() => {
  loadOverview()
  load()
})

// 抽屉里改了状态 / 备注，或者订单变了：刷新
watch(
  () => admin.version,
  () => {
    loadOverview()
    load()
  },
)
</script>

<template>
  <div>
    <div class="tiles">
      <template v-if="ov">
        <StatTile
          label="顾客总数"
          :icon="User"
          :value="int(people)"
          :hint="`已注册 ${int(people - ov.managedCount)} · 未注册 ${int(ov.managedCount)}`"
        />
        <StatTile label="近 30 天新增" :icon="Plus" :value="int(ov.newUsers30)" hint="按建档时间" />
        <StatTile label="付费用户" :icon="Wallet" :value="int(ov.payingUsers)" hint="至少有 1 笔有效订单" />
        <StatTile label="付费率" :icon="PieChart" :value="pct(ov.payRate)" hint="付费顾客 ÷ 全部顾客" />
        <StatTile label="ARPPU" :icon="Money" :value="yuanShort(ov.arppu)" hint="付费用户人均累计消费" />
        <StatTile label="复购率" :icon="RefreshRight" :value="pct(ov.repeatRate)" hint="买过 2 单以上 ÷ 付费用户" />
      </template>
    </div>

    <div v-if="ov" class="panel">
      <h3 class="panel-title">
        VIP 分层（{{ levels.length - 1 }} 档会员）
        <span class="extra muted">
          陪玩服务首次开始时计入消费，已扣除退费 · 全部顾客合计 {{ yuan(ov.totalSpent) }} · 点一行筛选下方列表
        </span>
      </h3>
      <el-table :data="levels" class="tier-table" @row-click="pickLevel">
        <el-table-column label="等级及消费门槛" min-width="210">
          <template #default="{ row }">
            <div class="tier">
              <VipTag :level="row.level" />
              <span class="muted small">{{ tierRange(row.level) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="小窝上限" width="86" align="right">
          <template #default="{ row }">{{ row.level ? `${FAMILY_SIZES[row.level]} 人` : '—' }}</template>
        </el-table-column>
        <el-table-column label="人数" width="120" align="right">
          <template #default="{ row }">
            {{ int(row.users) }}<span class="muted small"> · {{ pct(people ? row.users / people : 0, 0) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="累计消费合计" width="130" align="right">
          <template #default="{ row }"><span class="money">{{ yuan(row.spent) }}</span></template>
        </el-table-column>
        <el-table-column label="占总消费" min-width="120">
          <template #default="{ row }">
            <div class="share">
              <MeterBar :ratio="row.share" :height="6" />
              <span class="money">{{ pct(row.share) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="人均消费" width="110" align="right">
          <template #default="{ row }"><span class="money">{{ yuan(row.avg) }}</span></template>
        </el-table-column>
        <el-table-column label="近 30 天消费" width="120" align="right">
          <template #default="{ row }"><span class="money">{{ yuan(row.spent30) }}</span></template>
        </el-table-column>
        <el-table-column label="近 30 天下单人数" width="150" align="right">
          <template #default="{ row }">{{ int(row.buyers30) }}</template>
        </el-table-column>
      </el-table>
    </div>

    <div ref="listEl" class="panel">
      <h3 class="panel-title">
        顾客档案
        <span class="extra">
          <el-button v-if="REAL_BACKEND" @click="$router.push('/kook-members')">同步 KOOK 成员</el-button>
          <el-button :icon="Download" :loading="exporting" @click="exportCsv">导出 CSV</el-button>
          <el-button type="primary" :icon="Plus" @click="editor.edit()">新增顾客</el-button>
        </span>
      </h3>
      <el-tabs v-model="q.kind" @update:model-value="q.vip = ''; search()">
        <el-tab-pane v-for="[key, label] in groups" :key="key" :label="label" :name="key" />
      </el-tabs>
      <p v-if="q.kind === 'pending'" class="muted small">以下档案缺少 KOOK ID。核对本人后编辑档案，未绑定前不会自动授予 VIP 或发送升级私信。</p>
      <div class="toolbar">
        <el-input v-model="q.keyword" placeholder="顾客编号 / KOOK / 昵称或曾用名 / 手机" clearable :prefix-icon="Search" style="width: 292px" @keyup.enter="search" @clear="search" />
        <el-select v-model="q.vip" placeholder="VIP 等级" style="width: 110px" @change="search">
          <el-option label="全部等级" value="" />
          <el-option v-for="(n, i) in VIP_NAMES" :key="i" :label="n" :value="i" />
        </el-select>
        <el-select v-model="q.active" placeholder="活跃情况" style="width: 150px" @change="search">
          <el-option label="全部活跃情况" value="" />
          <el-option v-for="a in ACTIVITY" :key="a.value" :label="a.label" :value="a.value" />
        </el-select>
        <el-select v-model="q.status" placeholder="状态" style="width: 110px" @change="search">
          <el-option label="全部状态" value="" />
          <el-option label="正常" value="active" />
          <el-option label="已限制下单" value="disabled" />
        </el-select>
        <el-select v-model="q.birthday" placeholder="生日" style="width: 120px" @change="search">
          <el-option label="全部生日" value="" />
          <el-option v-for="b in BIRTHDAY" :key="b.value" :label="b.label" :value="b.value" />
        </el-select>
        <el-select v-model="q.hasPhone" placeholder="手机号" style="width: 120px" @change="search">
          <el-option label="全部手机号" value="" />
          <el-option label="已填手机号" value="yes" />
          <el-option label="未填手机号" value="no" />
        </el-select>
        <el-date-picker
          v-model="q.range"
          type="daterange"
          value-format="x"
          range-separator="至"
          start-placeholder="建档开始日期"
          end-placeholder="结束日期"
          style="width: 240px"
          @change="search"
        />
        <el-button type="primary" plain @click="search">查询</el-button>
        <el-button @click="reset">重置</el-button>
      </div>

      <el-table
        v-loading="loading"
        :data="rows"
        row-key="id"
        class="user-table"
        :default-sort="{ prop: q.orderBy, order: q.order === 'asc' ? 'ascending' : 'descending' }"
        @sort-change="onSort"
        @row-click="(row) => admin.openUser(row.id)"
      >
        <el-table-column label="本地顾客档案" min-width="210">
          <template #default="{ row }">
            <UserCell :user="row" :size="30">
              <template #tag>
                <span v-if="row.isMe" class="pill accent">商城当前用户</span>
                <span v-else-if="row.managed" class="pill" title="已建档，暂未开通商城登录">未注册</span>
                <span v-else class="pill good">已注册</span>
              </template>
              <template #sub>ID {{ row.id }}<template v-if="row.phone"> · {{ row.phone }}</template><template v-if="row.birthday"> · 生日 {{ row.birthday }}</template></template>
            </UserCell>
          </template>
        </el-table-column>
        <el-table-column v-if="auth.role === 'admin'" label="KOOK 身份" min-width="200">
          <template #default="{ row }">
            <KookProfile v-if="row.kookProfile" :profile="row.kookProfile" :kook-id="row.roster?.kookId" compact />
            <template v-else-if="row.roster">
              <div class="ellipsis" :title="[row.roster.kookName, row.roster.kookTag].filter(Boolean).join(' · ')">
                本地记录 · {{ row.roster.kookName }} <span class="muted small">{{ row.roster.kookTag }}</span>
              </div>
              <span v-if="row.roster.kookId" class="muted small">ID {{ row.roster.kookId }} · 暂无同步资料</span>
              <span v-else class="pill warn">待核对身份</span>
            </template>
            <span v-else class="muted small">{{ row.managed ? '待核对身份' : '未绑定' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="VIP" width="70">
          <template #default="{ row }">
            <VipTag :level="row.vipLevel" />
            <div v-if="row.vipFloored" class="floored" title="等级由 KOOK 顾客名册保底抬高">保底</div>
          </template>
        </el-table-column>
        <el-table-column label="累计消费" prop="spent" width="115" align="right" sortable="custom" :sort-orders="['descending', 'ascending']">
          <template #default="{ row }"><span class="money spent">{{ yuan(row.spent) }}</span></template>
        </el-table-column>
        <el-table-column label="有效订单" prop="orders" width="115" align="right" sortable="custom" :sort-orders="['descending', 'ascending']">
          <template #default="{ row }">{{ int(row.spendCount) }}</template>
        </el-table-column>
        <el-table-column label="客单价" width="95" align="right">
          <template #default="{ row }"><span class="money">{{ row.spendCount ? yuan(row.avg) : '—' }}</span></template>
        </el-table-column>
        <el-table-column label="最近下单" prop="lastAt" width="125" sortable="custom" :sort-orders="['descending', 'ascending']">
          <template #default="{ row }">
            <div>{{ ago(row.lastAt) }}</div>
            <div class="muted small">{{ ACTIVITY_TEXT[row.activity] }}</div>
          </template>
        </el-table-column>
        <el-table-column label="建档时间" prop="joinedAt" width="115" sortable="custom" :sort-orders="['descending', 'ascending']">
          <template #default="{ row }">{{ date(row.joinedAt) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <span v-if="row.status === 'disabled'" class="pill bad dot">已限制下单</span>
            <span v-else class="pill good dot">正常</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="103" fixed="right" align="center">
          <template #default="{ row }">
            <el-button link type="primary" @click.stop="editor.edit(row)">管理档案</el-button>
          </template>
        </el-table-column>
      </el-table>
      <CustomerEditor ref="editor" />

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
  </div>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 16px;
  min-height: 98px;
  margin-bottom: 16px;
}
@media (max-width: 1360px) {
  .tiles {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
.small {
  font-size: 12px;
}
.tier {
  display: flex;
  gap: 10px;
  align-items: center;
}
.share {
  display: flex;
  gap: 10px;
  align-items: center;
}
.share .money {
  flex: none;
  width: 48px;
  text-align: right;
}
.tier-table :deep(.el-table__row),
.user-table :deep(.el-table__row) {
  cursor: pointer;
}
.floored {
  margin-top: 2px;
  font-size: 11px;
  color: var(--brand-ink);
}
.spent {
  font-weight: 650;
  color: var(--text-1);
}
</style>
