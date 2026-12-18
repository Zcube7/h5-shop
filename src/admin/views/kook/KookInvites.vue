<script setup>
// 推广渠道：每个推广来源（抖音账号、小红书、主播合作、老客推荐……）一条专属 KOOK 邀请链接，
// 比较各渠道带来的人进服、留存、活跃，以及对上 KOOK 顾客名册后的下单和消费。数据由服务端每小时统计一次。
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, Download, Plus, Refresh } from '@element-plus/icons-vue'
import { kookApi } from '../../api'
import ChartCard from '../../components/ChartCard.vue'
import EmptyState from '../../components/EmptyState.vue'
import MeterBar from '../../components/MeterBar.vue'
import { groupedBarOption } from '../../utils/charts'
import { copy } from '../../utils/clipboard'
import { yuan } from '../../utils/fmt'

const data = ref(null)
const loading = ref(false)
const refreshing = ref(false)
const showStopped = ref(false)

async function load() {
  loading.value = true
  try {
    data.value = await kookApi.invites()
  } catch {
    /* 请求层已提示 */
  } finally {
    loading.value = false
  }
}
async function refresh() {
  refreshing.value = true
  try {
    data.value = await kookApi.inviteRefresh()
    if (data.value.lastError) ElMessage.warning('部分渠道统计失败，已保留上次数据')
    else ElMessage.success('统计已更新')
  } catch {
    /* 请求层已提示 */
  } finally {
    refreshing.value = false
  }
}

// —— 服务器里已有的邀请链接和成员邀请排行（要调 KOOK 接口，打开页面后单独加载） ——
const found = ref(null)
const finding = ref(false)
async function discover(force = false) {
  finding.value = true
  try {
    found.value = await kookApi.inviteDiscover(force)
  } catch {
    /* 请求层已提示 */
  } finally {
    finding.value = false
  }
}
onMounted(async () => {
  await load()
  if (data.value?.ready) discover()
})

const TZ = { timeZone: 'Asia/Shanghai', hour12: false }
const hhmm = (ms) => (ms ? new Date(ms).toLocaleTimeString('zh-CN', { ...TZ, hour: '2-digit', minute: '2-digit' }) : '—')
const ymd = (ms) => (ms ? new Date(ms).toLocaleDateString('zh-CN', { ...TZ, year: 'numeric', month: '2-digit', day: '2-digit' }) : '—')
const int = (n) => Number(n || 0).toLocaleString('zh-CN')
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')

const links = computed(() => (data.value?.links || []).filter((l) => showStopped.value || l.status === 'active'))
const stoppedCount = computed(() => (data.value?.links || []).filter((l) => l.status !== 'active').length)
const sorted = computed(() => links.value.slice().sort((a, b) => Number(a.status !== 'active') - Number(b.status !== 'active') || b.total - a.total))

// —— 渠道对比图：进服人数最多的 10 个渠道，进服和留存并排 ——
const top = computed(() => sorted.value.filter((l) => l.total > 0).slice(0, 10))
const compareOption = computed(() =>
  groupedBarOption({
    categories: top.value.map((l) => l.label),
    series: [
      { name: '进服', data: top.value.map((l) => l.total) },
      { name: '留存', data: top.value.map((l) => l.kept) },
    ],
    fmtValue: (v) => `${int(v)} 人`,
  }),
)
const compareRows = computed(() => top.value.map((l) => ({ label: l.label, total: int(l.total), kept: int(l.kept), lost: int(l.lost), rate: pct(l.kept, l.total) })))

function validity(l) {
  if (l.status !== 'active') return `已停用 · ${ymd(l.stoppedAt)}`
  if (l.expired) return '已过期'
  const parts = [l.expireAt ? `${ymd(l.expireAt)} 到期` : '永久有效']
  if (l.maxUses) parts.push(`限 ${l.maxUses} 次`)
  return parts.join(' · ')
}
const copyLink = (url) => copy(url, '链接已复制')

// —— 新建 ——
const DURATIONS = [[0, '永久有效'], [604800, '7 天'], [86400, '1 天'], [43200, '12 小时'], [21600, '6 小时'], [3600, '1 小时'], [1800, '30 分钟']]
const TIMES = [[-1, '不限次数'], [100, '100 次'], [50, '50 次'], [25, '25 次'], [10, '10 次'], [5, '5 次'], [1, '1 次']]
const createOpen = ref(false)
const creating = ref(false)
const form = reactive({ label: '', note: '', channelId: '', duration: 0, times: -1 })
const channels = ref([])
async function openCreate() {
  Object.assign(form, { label: '', note: '', channelId: '', duration: 0, times: -1 })
  createOpen.value = true
  if (!channels.value.length) {
    try {
      channels.value = (await kookApi.channels({})).channels || []
    } catch {
      /* 频道读不到也能建，进服后落在默认频道 */
    }
  }
}
async function submitCreate() {
  creating.value = true
  try {
    const link = await kookApi.inviteCreate({ ...form })
    createOpen.value = false
    await load()
    ElMessageBox.alert(link.url, `「${link.label}」的专属链接`, { confirmButtonText: '复制链接', callback: (action) => action === 'confirm' && copyLink(link.url) })
  } catch {
    /* 请求层已提示 */
  } finally {
    creating.value = false
  }
}

// —— 导入已有链接 ——
const importOpen = ref(false)
const KIND = { staff: ['员工', 'accent'], customer: ['KOOK 顾客', 'good'], member: ['成员', ''] }
function openImport() {
  importOpen.value = true
  if (!found.value) discover()
}
async function importOne(item) {
  const res = await ElMessageBox.prompt(`给这条链接起个来源名称。创建人：${item.creator.name}，已带来 ${item.invitees} 人。`, '导入邀请链接', {
    inputValue: `${item.creator.name}的邀请`.slice(0, 20), inputPattern: /^.{1,20}$/u, inputErrorMessage: '1 到 20 个字',
    confirmButtonText: '导入', cancelButtonText: '取消',
  }).catch(() => null)
  if (!res) return
  try {
    const saved = await kookApi.inviteImport({ urlCode: item.urlCode, label: res.value })
    found.value.items = found.value.items.filter((i) => i.urlCode !== item.urlCode)
    if (saved.syncError) ElMessage.warning('已导入，第一次统计失败，稍后会自动重试')
    else ElMessage.success('已导入并完成第一次统计')
    await load()
  } catch {
    /* 请求层已提示 */
  }
}

// —— 改名、停用 ——
async function rename(l) {
  const res = await ElMessageBox.prompt('来源名称', '修改推广渠道', {
    inputValue: l.label, inputPattern: /^.{1,20}$/u, inputErrorMessage: '1 到 20 个字', confirmButtonText: '保存', cancelButtonText: '取消',
  }).catch(() => null)
  if (!res) return
  try {
    await kookApi.inviteUpdate({ urlCode: l.urlCode, label: res.value, note: l.note })
    await load()
  } catch {
    /* 请求层已提示 */
  }
}
async function stop(l) {
  const tip = l.origin === 'created'
    ? `停用后会在 KOOK 上删除这条链接，之后点链接进不来。已归属订单保留。确定停用「${l.label}」吗？`
    : `这条链接是 ${l.creator || '成员'} 自己建的，停用后链接仍然有效，继续跟踪进服数据 30 天。确定停用「${l.label}」吗？`
  const ok = await ElMessageBox.confirm(tip, '停用推广渠道', { confirmButtonText: '停用', cancelButtonText: '取消', type: 'warning' }).then(() => true, () => false)
  if (!ok) return
  try {
    await kookApi.inviteStop(l.urlCode)
    ElMessage.success('已停用')
    await load()
  } catch {
    /* 请求层已提示 */
  }
}
</script>

<template>
  <div class="kook-invites">
    <div class="filters">
      <el-button type="primary" :icon="Plus" :disabled="!data?.ready" @click="openCreate">新建推广链接</el-button>
      <el-button :icon="Download" :disabled="!data?.ready" @click="openImport">导入已有链接</el-button>
      <el-button :icon="Refresh" :loading="refreshing" :disabled="!data?.ready" @click="refresh">立即统计</el-button>
      <el-checkbox v-if="stoppedCount" v-model="showStopped">显示已停用（{{ stoppedCount }}）</el-checkbox>
      <span v-if="data?.ready" class="muted small">最近统计 {{ hhmm(data.lastSyncAt) }} · 每小时自动统计 · 北京时间</span>
    </div>

    <div v-if="data && !data.ready" class="panel"><EmptyState :text="data.reason || 'KOOK 机器人还没配置好'" /></div>
    <div v-else-if="data?.lastError" class="panel warning" role="alert">有渠道统计失败：{{ data.lastError }}。稍后会自动重试。</div>

    <template v-if="data?.ready">
      <div class="panel">
        <h3 class="panel-title">渠道对比 <span class="extra muted">首获、回流按顾客统计。每笔消费只计入下单时的一个渠道。</span></h3>
        <EmptyState v-if="!sorted.length" text="还没有推广渠道。点「新建推广链接」给每个来源建一条专属链接，或把成员已经在用的链接导入进来。" />
        <el-table v-else v-loading="loading" :data="sorted" size="small" row-key="urlCode" :row-class-name="({ row }) => (row.status !== 'active' ? 'stopped' : '')">
          <el-table-column label="推广来源" min-width="190" fixed>
            <template #default="{ row }">
              <div class="label">{{ row.label }}</div>
              <div class="muted small link">
                <span class="ellipsis">{{ row.url }}</span>
                <el-button link :icon="CopyDocument" size="small" aria-label="复制链接" @click="copyLink(row.url)" />
              </div>
              <div class="muted small">{{ validity(row) }}<template v-if="row.channelName"> · 进 #{{ row.channelName }}</template><template v-if="row.origin === 'imported'"> · {{ row.creator || '成员' }}建的</template></div>
              <div v-if="row.syncError" class="hint small">统计失败：{{ row.syncError }}</div>
            </template>
          </el-table-column>
          <el-table-column label="进服" width="70" align="right"><template #default="{ row }"><b class="num">{{ int(row.total) }}</b></template></el-table-column>
          <el-table-column label="留存" width="70" align="right"><template #default="{ row }"><span class="num">{{ int(row.kept) }}</span></template></el-table-column>
          <el-table-column label="已离开" width="70" align="right"><template #default="{ row }"><span class="num">{{ int(row.lost) }}</span></template></el-table-column>
          <el-table-column label="留存率" width="120">
            <template #default="{ row }">
              <div class="rate"><MeterBar :ratio="row.total ? row.kept / row.total : 0" :height="6" /><span class="num">{{ pct(row.kept, row.total) }}</span></div>
            </template>
          </el-table-column>
          <el-table-column label="近 7 / 30 天进服" width="120" align="right"><template #default="{ row }"><span class="num">{{ int(row.joined7) }} / {{ int(row.joined30) }}</span></template></el-table-column>
          <el-table-column label="7 天内活跃" width="100" align="right">
            <template #default="{ row }"><span class="num">{{ int(row.active7) }}</span> <span class="muted small">{{ pct(row.active7, row.kept) }}</span></template>
          </el-table-column>
          <el-table-column label="首获 / 最近回流" width="125" align="right">
            <template #default="{ row }"><span class="num" :title="`当前对上成员 ${row.matched} 人，其中顾客 ${row.roster} 人`">{{ int(row.firstCustomers) }} / {{ int(row.returningCustomers) }}</span></template>
          </el-table-column>
          <el-table-column label="消费人数 / 单数" width="122" align="right"><template #default="{ row }"><span class="num">{{ int(row.buyers) }} / {{ int(row.orders) }}</span></template></el-table-column>
          <el-table-column label="归属消费" width="110" align="right"><template #default="{ row }"><span class="num">{{ yuan(row.spent) }}</span></template></el-table-column>
          <el-table-column label="" width="110" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="rename(row)">改名</el-button>
              <el-button v-if="row.status === 'active'" link type="danger" size="small" @click="stop(row)">停用</el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="grid2">
        <ChartCard
          v-if="top.length"
          title="进服与留存"
          subtitle="进服人数最多的 10 个渠道"
          :option="compareOption"
          :loading="loading"
          :columns="[{ key: 'label', label: '推广来源' }, { key: 'total', label: '进服', align: 'right' }, { key: 'kept', label: '留存', align: 'right' }, { key: 'lost', label: '已离开', align: 'right' }, { key: 'rate', label: '留存率', align: 'right' }]"
          :rows="compareRows"
        />
        <div class="panel">
          <h3 class="panel-title">
            成员邀请排行
            <span class="extra">
              <span class="muted">按服务器里全部邀请链接汇总</span>
              <el-button link size="small" :icon="Refresh" :loading="finding" @click="discover(true)">刷新</el-button>
            </span>
          </h3>
          <p class="muted small lead">谁拉来的人最多：老顾客、员工自己建的邀请链接都算，含后来离开的人。<template v-if="found">共 {{ int(found.total) }} 条链接，{{ hhmm(found.at) }} 读取。</template></p>
          <div v-if="finding && !found" v-loading="true" class="placeholder" />
          <EmptyState v-else-if="found && !found.ranking.length" compact text="还没有人通过邀请链接拉人进来" />
          <ol v-else-if="found" class="ranking">
            <li v-for="(r, i) in found.ranking.slice(0, 15)" :key="r.id">
              <span class="rank" :class="i < 3 ? 'top' + (i + 1) : ''">{{ i + 1 }}</span>
              <span class="ellipsis name">{{ r.name }}</span>
              <span class="pill small" :class="KIND[r.kind][1]">{{ r.kind === 'staff' ? r.staffName || '员工' : KIND[r.kind][0] }}</span>
              <span class="grow" />
              <span class="muted small">{{ r.links }} 条链接</span>
              <b class="num">{{ int(r.invitees) }} 人</b>
            </li>
          </ol>
        </div>
      </div>

      <details class="panel notes">
        <summary>数字怎么算的</summary>
        <ul class="muted small">
          <li>进服、留存、已离开：KOOK 统计的、通过这条链接进服的人数。留存率 = 留存 ÷ 进服。</li>
          <li>7 天内活跃：留下的人里，最近 7 天在 KOOK 上有活动的人数和比例，比「人还在」更能看出质量。</li>
          <li>用进服时间和 # 后的编号匹配同服成员，再按 KOOK ID 核对顾客。找不到或有多个可能人选时不猜测。</li>
          <li>首获按顾客最早能确认的渠道统计。多次进服的顾客只在最近一次确认的回流渠道计一次回流。</li>
          <li>订单按创建时的进服渠道归属。服务首次开始后计入消费，退款从原渠道扣回。换绑或换渠道不转移旧单，来源不明的订单不计入。</li>
          <li>例如顾客从甲进服后下单，退出后从乙回来又下一单。甲计首获和第一单，乙计回流和第二单。消费人数按各渠道分别去重。</li>
          <li>停用时只删除机器人新建的链接。停用后继续尝试采集 30 天，已归属订单仍会随服务和退款状态更新。</li>
        </ul>
      </details>
    </template>

    <el-dialog v-model="createOpen" title="新建推广链接" width="480px" append-to-body>
      <el-form label-width="86px" @submit.prevent="submitCreate">
        <el-form-item label="来源名称" required>
          <el-input v-model="form.label" maxlength="20" show-word-limit placeholder="例如：抖音账号 A、主播合作 C" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.note" maxlength="60" show-word-limit placeholder="选填，例如投放的视频、合作期" />
        </el-form-item>
        <el-form-item label="进服后到">
          <el-select v-model="form.channelId" filterable clearable placeholder="服务器默认频道" style="width: 100%">
            <el-option v-for="c in channels" :key="c.id" :label="(c.parentName ? c.parentName + ' / ' : '') + c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="有效期">
          <el-select v-model="form.duration" style="width: 100%">
            <el-option v-for="[v, t] in DURATIONS" :key="v" :label="t" :value="v" />
          </el-select>
        </el-form-item>
        <el-form-item label="使用次数">
          <el-select v-model="form.times" style="width: 100%">
            <el-option v-for="[v, t] in TIMES" :key="v" :label="t" :value="v" />
          </el-select>
        </el-form-item>
        <p class="muted small">长期投放建议「永久有效、不限次数」，这样统计不会中断。</p>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" :loading="creating" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="importOpen" title="导入已有链接" width="760px" append-to-body>
      <p class="muted small">服务器里成员自己建的邀请链接，按带来的人数排序。导入后起个来源名称，就和新建的渠道一起统计。</p>
      <div v-if="finding && !found" v-loading="true" class="placeholder" />
      <el-table v-else-if="found" :data="found.items" size="small" max-height="460" empty-text="没有可导入的链接">
        <el-table-column label="创建人" min-width="160">
          <template #default="{ row }">
            {{ row.creator.name }}
            <span class="pill small" :class="KIND[row.creator.kind][1]">{{ KIND[row.creator.kind][0] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="链接" min-width="150"><template #default="{ row }"><span class="muted small">{{ row.url }}</span></template></el-table-column>
        <el-table-column label="频道" min-width="100"><template #default="{ row }">{{ row.channelName || '服务器' }}</template></el-table-column>
        <el-table-column label="已带来" width="80" align="right"><template #default="{ row }"><b class="num">{{ int(row.invitees) }}</b></template></el-table-column>
        <el-table-column label="创建" width="100"><template #default="{ row }">{{ ymd(row.createdAt) }}</template></el-table-column>
        <el-table-column label="" width="70"><template #default="{ row }"><el-button link type="primary" size="small" @click="importOne(row)">导入</el-button></template></el-table-column>
      </el-table>
    </el-dialog>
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
.grid2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-top: 16px;
}
.grid2 :deep(.panel + .panel),
.grid2 .panel + .panel {
  margin-top: 0;
}
.warning {
  color: var(--el-color-danger);
}
.label {
  font-weight: 600;
}
.link {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 220px;
}
.rate {
  display: flex;
  gap: 8px;
  align-items: center;
}
.rate :deep(.meter) {
  flex: 1;
}
:deep(tr.stopped) {
  opacity: 0.55;
}
.lead {
  margin: -4px 0 10px;
}
.placeholder {
  min-height: 120px;
}
.ranking {
  list-style: none;
  margin: 0;
  padding: 0;
}
.ranking li {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 0;
  border-top: 1px solid var(--el-border-color-lighter);
}
.ranking .rank {
  width: 22px;
  text-align: center;
  color: var(--el-text-color-secondary);
  font-variant-numeric: tabular-nums;
}
.ranking .rank.top1,
.ranking .rank.top2,
.ranking .rank.top3 {
  font-weight: 700;
  color: var(--el-text-color-primary);
}
.ranking .name {
  max-width: 10em;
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
.notes {
  margin-top: 16px;
}
@media (max-width: 900px) {
  .grid2 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
