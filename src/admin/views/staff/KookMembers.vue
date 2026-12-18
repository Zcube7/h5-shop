<script setup>
// KOOK 成员同步：读取机器人所在服务器的成员，给员工绑定 KOOK 账号、更新顾客名册。
// 手动预览只在内存保留 30 分钟。已绑定人员的只读展示资料由看板统一同步。
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { BOOSTER_RANKS } from '@/constants/staff'
import { VIP_NAMES } from '@/constants/vip'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import { kookApi } from '../../api'
import RankTag from '../../components/RankTag.vue'
import { useAdminStore } from '../../stores/admin'
import { dateTime } from '../../utils/fmt'

const admin = useAdminStore()
const data = ref(null)
const guildId = ref('')
const reading = ref(false)
const applying = ref(false)
const pick = reactive({}) // staffId → 选中的 KOOK 成员 ID
const bindOn = reactive({}) // staffId → 是否勾选
const customerOn = reactive({}) // 成员 ID → 是否勾选
const newPick = reactive({}) // 新建员工 key → 选中的 KOOK 成员 ID
const newOn = reactive({}) // 新建员工 key → 是否勾选

const STATUS = {
  auto: { text: '自动匹配', tone: 'good' },
  choose: { text: '需选择', tone: 'warn' },
  missing: { text: '未找到', tone: '' },
  bound: { text: '已绑定', tone: 'accent' },
  away: { text: '已绑定 · 不在此服务器', tone: '' },
}
const ORDER = { auto: 0, choose: 1, missing: 2, bound: 3, away: 4 }
const KIND = { cs: '客服', booster: '打手', customer: '顾客', unknown: '未识别' }
const levelName = (n) => (n ? VIP_NAMES[n] : '普通')
const who = (m) => `${m.nickname}（${m.username}#${m.identifyNum}）`

const plan = computed(() => data.value?.plan || null)
const staffRows = computed(() => [...(plan.value?.staff || [])].sort((a, b) => ORDER[a.status] - ORDER[b.status]))
const customerRows = computed(() => [
  ...(plan.value?.customers.create || []).map((c) => ({ ...c, action: 'create' })),
  ...(plan.value?.customers.update || []).map((c) => ({ ...c, action: 'update' })),
])
// 新建员工：可建的在前；客服在前，打手按等级排
const newOrder = (g) => (g.problem ? 1000 : 0) + (g.role === 'cs' ? 0 : 1 + BOOSTER_RANKS.indexOf(g.candidates[0].rank))
const newRows = computed(() => [...(plan.value?.newStaff || [])].sort((a, b) => newOrder(a) - newOrder(b)))
const picked = (g) => g.candidates.find((c) => c.id === newPick[g.key]) || g.candidates[0]
const newCount = computed(() => newRows.value.filter((g) => newOn[g.key] && newPick[g.key] && !g.problem).length)
function selectNew(on) {
  for (const g of newRows.value) newOn[g.key] = on && !g.problem && !!newPick[g.key]
}
const bindCount = computed(() => staffRows.value.filter((r) => bindOn[r.staffId] && pick[r.staffId]).length)
const manual = c => !!(c.changes?.setId || c.changes?.relevel || c.namesake)
function selectCustomers(mode) {
  for (const c of customerRows.value) customerOn[c.id] = !c.problem && !manual(c) && (mode === 'all' || (mode === 'vip' && c.vipFloor > 0))
}
const customerCount = computed(() => customerRows.value.filter((c) => customerOn[c.id] && !c.problem).length)

function actionText(c) {
  if (c.action === 'create') return ['新增到名册']
  const t = []
  if (c.changes.setId) t.push('补 KOOK ID')
  if (c.changes.rename) t.push('改昵称')
  if (c.changes.relevel) t.push('更新等级')
  else if (c.changes.retag) t.push('更新标签')
  return t
}

// 新的预览到达时：自动匹配和名册变更默认勾选，需选择的等管理员挑。
function resetSelection() {
  for (const k of Object.keys(pick)) delete pick[k]
  for (const k of Object.keys(bindOn)) delete bindOn[k]
  for (const k of Object.keys(customerOn)) delete customerOn[k]
  for (const k of Object.keys(newPick)) delete newPick[k]
  for (const k of Object.keys(newOn)) delete newOn[k]
  for (const g of plan.value?.newStaff || []) {
    newPick[g.key] = g.status === 'auto' && !g.problem ? g.candidates[0].id : ''
    newOn[g.key] = !!newPick[g.key]
  }
  for (const r of plan.value?.staff || []) {
    pick[r.staffId] = r.status === 'auto' ? r.candidates[0].id : ''
    bindOn[r.staffId] = r.status === 'auto'
  }
  selectCustomers('all')
}

let timer = 0
let lastFetched = null
async function refresh() {
  try {
    data.value = await kookApi.members()
  } catch {
    return
  }
  if (data.value.guildId && !guildId.value) guildId.value = data.value.guildId
  if (data.value.status === 'loading') {
    timer = window.setTimeout(refresh, 1000)
    return
  }
  reading.value = false
  if (data.value.status === 'error') ElMessage.error('读取失败：' + data.value.error)
  if (data.value.fetchedAt !== lastFetched) {
    lastFetched = data.value.fetchedAt
    resetSelection()
  }
}
async function read() {
  if (reading.value) return
  reading.value = true
  try {
    await kookApi.fetchMembers(guildId.value)
    window.clearTimeout(timer)
    timer = window.setTimeout(refresh, 600)
  } catch {
    reading.value = false
  }
}
onMounted(refresh)
onBeforeUnmount(() => window.clearTimeout(timer))

async function apply() {
  const bind = staffRows.value.filter((r) => bindOn[r.staffId] && pick[r.staffId]).map((r) => ({ staffId: r.staffId, kookId: pick[r.staffId] }))
  const create = newRows.value.filter((g) => newOn[g.key] && newPick[g.key] && !g.problem).map((g) => ({ key: g.key, kookId: newPick[g.key] }))
  const selected = customerRows.value.filter(c => customerOn[c.id] && !c.problem)
  const customers = selected.map(c => ({
    kookId: c.id, userId: c.userId || '', updatedAt: c.updatedAt ?? null, confirmed: manual(c),
  }))
  const review = selected.filter(manual).map(c =>
    `${c.userId ? '顾客 ' + c.userId : '同名新顾客'} 对应 KOOK ${c.id}` +
    (c.changes?.relevel ? `，保底由 ${levelName(c.from.vipFloor)} 改为 ${levelName(c.vipFloor)}` : '') + '。')
  if (!bind.length && !create.length && !customers.length) return ElMessage.info('还没有勾选要应用的项')
  const ok = await ElMessageBox.confirm(
    review.join(' ') +
      `绑定 ${bind.length} 名已有员工，新建 ${create.length} 名员工并绑定 KOOK 账号，更新顾客档案 ${customers.length} 条。` +
      '新建的员工不开通登录，打手专区先全选，之后可在「员工与打手」里修改。绑定后，此人在 KOOK 卡片上点按钮等同于用该员工账号操作。',
    '应用所选', { type: 'warning', confirmButtonText: '应用', cancelButtonText: '再看看' },
  ).then(() => true).catch(() => false)
  if (!ok) return
  applying.value = true
  try {
    const res = await kookApi.applyMembers({ fetchedAt: data.value.fetchedAt, bind, create, customers })
    ElMessage.success(`已绑定 ${res.bound} 人、新建员工 ${res.staffCreated} 人，名册新增 ${res.created} 条、更新 ${res.updated} 条`)
    lastFetched = null
    await refresh()
    admin.changed()
  } catch {
    /* 已提示，多半是数据过期，重新读取即可 */
  } finally {
    applying.value = false
  }
}
</script>

<template>
  <div class="kook-members">
    <div class="panel head">
      <div class="controls">
        <el-select v-model="guildId" placeholder="选择服务器" style="width: 220px" :disabled="reading" no-data-text="先点「读取成员」">
          <el-option v-for="g in data?.guilds || []" :key="g.id" :label="g.name" :value="g.id" />
        </el-select>
        <el-button type="primary" :icon="Refresh" :loading="reading" @click="read">读取成员</el-button>
        <span v-if="reading" class="muted small">正在读取成员和角色，KOOK 接口较慢，通常需要 5～15 秒…</span>
        <span v-else-if="data?.fetchedAt" class="muted small">读取于 {{ dateTime(data.fetchedAt) }} · 「{{ data.guildName }}」 · 30 分钟内有效</span>
        <span v-else-if="data?.expired" class="muted small">上次读取的结果已过期，请重新读取</span>
      </div>
      <p class="tip">
        已绑定账号的头像、昵称和角色随看板每 10 分钟自动更新。此处用于手动核对绑定和业务资料。绑定后员工可在 KOOK 卡片上直接操作，请按账号 ID 核对本人。
      </p>
      <div v-if="plan" class="chips">
        <div class="chip"><span class="muted">成员</span><b class="num">{{ plan.counts.members }}</b></div>
        <div class="chip"><span class="muted">员工角色</span><b class="num">{{ plan.counts.staffRoles }}</b></div>
        <div class="chip"><span class="muted">顾客角色</span><b class="num">{{ plan.counts.customerRoles }}</b></div>
        <div class="chip"><span class="muted">未识别</span><b class="num">{{ plan.counts.unknown }}</b></div>
      </div>
    </div>

    <template v-if="plan">
      <div class="panel">
        <h3 class="panel-title">员工绑定 <span class="extra muted">只列在职的客服和打手</span></h3>
        <el-table :data="staffRows" row-key="staffId" size="small" empty-text="没有在职的客服和打手">
          <el-table-column width="44">
            <template #default="{ row }">
              <el-checkbox v-if="row.status === 'auto' || row.status === 'choose'" v-model="bindOn[row.staffId]" :disabled="!pick[row.staffId]" :aria-label="'绑定 ' + row.name" />
            </template>
          </el-table-column>
          <el-table-column label="员工" min-width="170">
            <template #default="{ row }">
              <span class="name">{{ row.name }}</span>
              <span class="muted small role">{{ row.roleText }}</span>
              <RankTag v-if="row.role === 'booster'" :rank="row.rank" size="small" class="rank" />
            </template>
          </el-table-column>
          <el-table-column label="状态" width="170">
            <template #default="{ row }">
              <span class="pill dot" :class="STATUS[row.status].tone">{{ STATUS[row.status].text }}</span>
              <div v-if="row.conflict" class="hint small">同一 KOOK 账号匹配到多名员工</div>
            </template>
          </el-table-column>
          <el-table-column label="KOOK 成员" min-width="280">
            <template #default="{ row }">
              <template v-if="row.status === 'auto'">
                <ProfileAvatar class="candidate" :kook-avatar="row.candidates[0].avatar" :name="row.candidates[0].nickname" :size="22" />
                {{ who(row.candidates[0]) }}
                <span v-if="row.candidates[0].mismatch" class="hint small">KOOK 上是{{ KIND[row.candidates[0].kind] }}</span>
                <span v-if="row.candidates[0].customerTag" class="muted small"> · 也是顾客 {{ row.candidates[0].customerTag }}</span>
              </template>
              <el-select
                v-else-if="row.status === 'choose'"
                v-model="pick[row.staffId]"
                placeholder="选择对应的 KOOK 成员"
                size="small"
                clearable
                style="width: 260px"
                @change="(v) => (bindOn[row.staffId] = !!v)"
              >
                <el-option v-for="c in row.candidates" :key="c.id" :label="who(c)" :value="c.id">
                  <ProfileAvatar class="candidate" :kook-avatar="c.avatar" :name="c.nickname" :size="22" />
                  {{ who(c) }} · {{ c.id }}<span v-if="c.mismatch" class="hint small"> · KOOK 上是{{ KIND[c.kind] }}</span>
                </el-option>
              </el-select>
              <template v-else-if="row.status === 'bound'">
                <ProfileAvatar class="candidate" :kook-avatar="row.member.avatar" :name="row.member.nickname" :size="22" />
                {{ who(row.member) }}
              </template>
              <span v-else-if="row.status === 'away'" class="muted small">KOOK ID {{ row.kookId }}</span>
              <span v-else class="muted small">没有找到同名成员，可在「员工与打手」里手动绑定</span>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div v-if="newRows.length" class="panel">
        <h3 class="panel-title">
          新建员工
          <span class="extra">
            <span class="muted">KOOK 上是员工、系统里还没有 · 勾选：</span>
            <el-button link type="primary" size="small" @click="selectNew(true)">全部</el-button>
            <el-button link type="primary" size="small" @click="selectNew(false)">全不选</el-button>
          </span>
        </h3>
        <p class="tip sub">新建的员工不开通登录（需要时在「员工与打手」里开通），打手专区先全选；KOOK 原昵称写进内部备注。</p>
        <el-table :data="newRows" row-key="key" size="small">
          <el-table-column width="44">
            <template #default="{ row }">
              <el-checkbox v-model="newOn[row.key]" :disabled="!!row.problem || !newPick[row.key]" :aria-label="'新建 ' + row.name" />
            </template>
          </el-table-column>
          <el-table-column label="新员工" min-width="170">
            <template #default="{ row }">
              <span class="name">{{ row.name || '（空）' }}</span>
              <span class="muted small role">{{ row.roleText }}</span>
              <RankTag v-if="row.role === 'booster'" :rank="picked(row).rank" size="small" class="rank" />
            </template>
          </el-table-column>
          <el-table-column label="KOOK 成员" min-width="320">
            <template #default="{ row }">
              <span v-if="row.problem" class="hint small">{{ row.problem }}，已跳过</span>
              <template v-else-if="row.status === 'auto'">
                <ProfileAvatar class="candidate" :kook-avatar="row.candidates[0].avatar" :name="row.candidates[0].nickname" :size="22" />
                {{ who(row.candidates[0]) }}
                <span v-if="row.candidates[0].customerTag" class="muted small"> · 也是顾客 {{ row.candidates[0].customerTag }}</span>
              </template>
              <template v-else>
                <el-select
                  v-model="newPick[row.key]"
                  placeholder="KOOK 上有同名账号，选一个"
                  size="small"
                  clearable
                  style="width: 260px"
                  @change="(v) => (newOn[row.key] = !!v)"
                >
                  <el-option v-for="c in row.candidates" :key="c.id" :label="who(c)" :value="c.id">
                    <ProfileAvatar class="candidate" :kook-avatar="c.avatar" :name="c.nickname" :size="22" />
                    {{ who(c) }} · {{ c.id }}<span class="muted small"> · {{ c.tag }}</span>
                  </el-option>
                </el-select>
              </template>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div class="panel">
        <h3 class="panel-title">
          KOOK 顾客名册
          <span class="extra">
            <span class="muted">已对上且无变化 {{ plan.customers.same }} 人 · 勾选：</span>
            <el-button link type="primary" size="small" @click="selectCustomers('all')">全部</el-button>
            <el-button link type="primary" size="small" @click="selectCustomers('vip')">只要有等级的</el-button>
            <el-button link type="primary" size="small" @click="selectCustomers('none')">全不选</el-button>
          </span>
        </h3>
        <p class="muted small">同名、补绑和修改保底需要单独勾选。请核对本人，消费升级获得的身份组不建议写入历史保底。</p>
        <el-table :data="customerRows" row-key="id" size="small" empty-text="名册已和 KOOK 一致">
          <el-table-column width="44">
            <template #default="{ row }">
              <el-checkbox v-model="customerOn[row.id]" :disabled="!!row.problem" :aria-label="'同步 ' + row.nickname" />
            </template>
          </el-table-column>
          <el-table-column label="变更" width="200">
            <template #default="{ row }">
              <span v-for="t in actionText(row)" :key="t" class="pill" :class="row.action === 'create' ? 'accent' : 'warn'">{{ t }}</span>
            </template>
          </el-table-column>
          <el-table-column label="KOOK 成员" min-width="220">
            <template #default="{ row }">
              <ProfileAvatar class="candidate" :kook-avatar="row.avatar" :name="row.nickname" :size="22" />
              {{ who(row) }}
              <div class="muted small">KOOK ID {{ row.id }}<template v-if="row.userId"> · 顾客 {{ row.userId }}</template></div>
              <div v-if="row.changes?.setId || row.namesake" class="hint small">{{ row.namesake ? '已有同名顾客，将另建档案' : '仅昵称相同，须核对本人' }}</div>
              <span v-if="row.kind !== 'customer'" class="muted small"> · 也是{{ KIND[row.kind] }}<template v-if="row.rank">（{{ row.rank }}）</template></span>
              <div v-if="row.changes?.rename" class="muted small">名册原昵称：{{ row.from.kookName }}</div>
              <div v-if="row.problem" class="hint small">{{ row.problem }}，已跳过</div>
            </template>
          </el-table-column>
          <el-table-column label="KOOK 角色" min-width="140">
            <template #default="{ row }"><span class="muted">{{ row.tag }}</span></template>
          </el-table-column>
          <el-table-column label="等级" width="150">
            <template #default="{ row }">
              <template v-if="row.action === 'update' && row.changes.relevel">{{ levelName(row.from.vipFloor) }} → <b>{{ levelName(row.vipFloor) }}</b></template>
              <template v-else>{{ levelName(row.vipFloor) }}</template>
              <div v-if="row.linked && row.changes?.relevel" class="muted small">勾选后将改写历史保底</div>
            </template>
          </el-table-column>
        </el-table>
      </div>

      <div v-if="plan.unknown.length || plan.rosterAway.length" class="panel">
        <h3 class="panel-title">只列不改</h3>
        <details v-if="plan.rosterAway.length" class="small">
          <summary><b>名册里有、但在此服务器找不到（{{ plan.rosterAway.length }}）</b><span class="muted"> · 已离开，或改了昵称</span></summary>
          <p>{{ plan.rosterAway.map((c) => c.kookName).join('、') }}</p>
        </details>
        <details v-if="plan.unknown.length" class="small">
          <summary><b>没有员工或顾客角色（{{ plan.unknown.length }}）</b></summary>
          <p>{{ plan.unknown.map((m) => m.nickname).join('、') }}</p>
        </details>
      </div>

      <div class="bar">
        <span class="muted">已选：绑定 {{ bindCount }} 名员工 · 新建 {{ newCount }} 名员工 · 名册 {{ customerCount }} 条</span>
        <el-button type="primary" :loading="applying" :disabled="!bindCount && !newCount && !customerCount" @click="apply">应用所选</el-button>
      </div>
    </template>
    <div v-else-if="!reading && data && data.status !== 'loading'" class="panel empty muted">
      {{ data.status === 'error' ? '读取失败：' + data.error : '选择服务器后点「读取成员」，第一次读取会列出机器人所在的服务器。' }}
    </div>
  </div>
</template>

<style scoped>
.candidate {
  margin-right: 6px;
  vertical-align: middle;
}
.kook-members .panel + .panel {
  margin-top: 16px;
}
.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.tip {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-3);
}
.tip.sub {
  margin: -4px 0 8px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 12px;
}
.chip {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 96px;
  padding: 8px 14px;
  font-size: 12px;
  background: var(--fill);
  border-radius: 8px;
}
.chip b {
  font-size: 20px;
  font-weight: 650;
}
.name {
  font-weight: 600;
}
.role,
.rank {
  margin-left: 6px;
}
.small {
  font-size: 12px;
}
.hint {
  margin-left: 6px;
  color: var(--warn);
}
.pill + .pill {
  margin-left: 4px;
}
details + details {
  margin-top: 8px;
}
details summary {
  cursor: pointer;
}
details p {
  margin: 6px 0 0 16px;
  line-height: 1.7;
  word-break: break-all;
}
.empty {
  padding: 40px 20px;
  text-align: center;
}
.bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
  padding: 12px 16px;
  margin-top: 16px;
  background: rgba(255, 255, 255, 0.95);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: 0 -4px 12px rgba(15, 23, 42, 0.05);
}
</style>
