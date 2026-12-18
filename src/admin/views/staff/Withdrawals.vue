<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CircleCheck, Clock, Coin, Download, Plus, Refresh, Search, Wallet } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import EmptyState from '../../components/EmptyState.vue'
import MoneyInput from '../../components/MoneyInput.vue'
import RankTag from '../../components/RankTag.vue'
import StatTile from '../../components/StatTile.vue'
import { ROLE_TEXT } from '@/constants/staff'
import { WITHDRAWAL_STATUS_TEXT } from '@/constants/withdrawal'
import { withdrawalsApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { saveText } from '../../utils/file'
import { dateTime, yuan } from '../../utils/fmt'

const route = useRoute()
const auth = useAuthStore()
const admin = useAdminStore()
const isAdmin = computed(() => auth.role === 'admin')

const tab = ref(route.query.tab === 'balances' ? 'balances' : 'records')
const roleScope = ref('') // '' = 全部可见角色, 'booster' = 仅打手, 'cs', 'admin'
const overview = ref({
  totalIncome: 0, totalWithdrawn: 0, totalLocked: 0, totalBalance: 0,
  positiveCount: 0, negativeCount: 0, staffCount: 0,
  counts: { all: 0, pending: 0, paid: 0, rejected: 0, voided: 0 },
})

const rec = reactive({
  status: 'pending', keyword: String(route.query.keyword || ''),
  page: 1, size: 20, total: 0, list: [], loading: false,
})
const bal = reactive({
  scope: '', status: '', keyword: String(route.query.keyword || ''),
  page: 1, size: 20, total: 0, list: [], loading: false,
})
const exporting = ref(false)
const busyId = ref('')

const STATUS_PILL = { pending: 'warn', paid: 'good', rejected: '', voided: 'bad' }
const ROLE_PILL = { admin: 'brand', cs: 'accent', booster: 'good' }

let ovRev = 0
async function loadOverview() {
  const r = ++ovRev
  try {
    const d = await withdrawalsApi.overview(isAdmin.value ? roleScope.value : '')
    if (r === ovRev) overview.value = d
  } catch {
    /* 已提示 */
  }
}

let recRev = 0
async function loadRecords() {
  const r = ++recRev
  rec.loading = true
  try {
    const d = await withdrawalsApi.list({
      ...(isAdmin.value && roleScope.value ? { role: roleScope.value } : {}),
      ...(rec.status ? { status: rec.status } : {}),
      ...(rec.keyword.trim() ? { keyword: rec.keyword.trim() } : {}),
      page: rec.page,
      size: rec.size,
    })
    if (r === recRev) {
      rec.list = d.list
      rec.total = d.total
    }
  } catch {
    /* 已提示 */
  } finally {
    if (r === recRev) rec.loading = false
  }
}

let balRev = 0
async function loadBalances() {
  const r = ++balRev
  bal.loading = true
  try {
    const d = await withdrawalsApi.balances({
      ...(isAdmin.value && roleScope.value ? { role: roleScope.value } : {}),
      ...(bal.scope ? { scope: bal.scope } : {}),
      ...(bal.status ? { status: bal.status } : {}),
      ...(bal.keyword.trim() ? { keyword: bal.keyword.trim() } : {}),
      page: bal.page,
      size: bal.size,
    })
    if (r === balRev) {
      bal.list = d.list
      bal.total = d.total
    }
  } catch {
    /* 已提示 */
  } finally {
    if (r === balRev) bal.loading = false
  }
}

async function reloadAll() {
  await Promise.all([loadOverview(), tab.value === 'records' ? loadRecords() : loadBalances()])
}

watch(roleScope, () => {
  rec.page = 1
  bal.page = 1
  reloadAll()
})
watch(() => rec.status, () => {
  rec.page = 1
  loadRecords()
})
watch(() => [bal.scope, bal.status], () => {
  bal.page = 1
  loadBalances()
})
watch(tab, (next) => {
  if (next === 'records') loadRecords()
  else loadBalances()
})

let recTimer = 0
watch(() => rec.keyword, () => {
  window.clearTimeout(recTimer)
  recTimer = window.setTimeout(() => {
    rec.page = 1
    loadRecords()
  }, 300)
})
let balTimer = 0
watch(() => bal.keyword, () => {
  window.clearTimeout(balTimer)
  balTimer = window.setTimeout(() => {
    bal.page = 1
    loadBalances()
  }, 300)
})

onMounted(async () => {
  await loadOverview()
  // 初次进入若当前没有待打款记录，自动展示全部提现记录或余额表，避免空白迷惑
  if (!route.query.tab && overview.value.counts.pending === 0 && overview.value.counts.all === 0) {
    tab.value = 'balances'
  } else if (overview.value.counts.pending === 0 && rec.status === 'pending') {
    rec.status = ''
  } else {
    if (tab.value === 'records') loadRecords()
    else loadBalances()
  }
  window.addEventListener('focus', reloadAll)
})
onUnmounted(() => {
  window.removeEventListener('focus', reloadAll)
  window.clearTimeout(recTimer)
  window.clearTimeout(balTimer)
})

function jumpPending() {
  tab.value = 'records'
  rec.status = 'pending'
  rec.page = 1
  loadRecords()
}

function jumpPositive() {
  tab.value = 'balances'
  bal.scope = 'positive'
  bal.page = 1
  loadBalances()
}

function viewRecordsOf(row) {
  rec.keyword = row.phone || row.employeeNo || row.name
  rec.status = ''
  rec.page = 1
  tab.value = 'records'
  loadRecords()
}

async function confirmPay(row) {
  const res = await ElMessageBox.prompt(
    `请确认已在线下向「${row.staff?.name || row.staffId}」转账 ${yuan(row.amount)}。可填写转账渠道或流水备注（选填）。`,
    '确认已打款',
    {
      confirmButtonText: '确认已打款',
      cancelButtonText: '取消',
      inputPlaceholder: '选填，如：微信已转 / 支付宝已转',
      inputValidator: (v) => (String(v || '').trim().length > 100 ? '备注最多 100 个字' : true),
    },
  ).catch(() => null)
  if (!res) return
  busyId.value = row.id
  try {
    await withdrawalsApi.pay(row.id, String(res.value || '').trim())
    ElMessage.success('已标记为已打款')
    admin.changed()
    await reloadAll()
  } catch {
    /* 已提示 */
  } finally {
    busyId.value = ''
  }
}

async function rejectRow(row) {
  const res = await ElMessageBox.prompt(
    `退回后，${yuan(row.amount)} 将解锁回到「${row.staff?.name || row.staffId}」的可提现余额中。请填写退回原因。`,
    '退回余额',
    {
      confirmButtonText: '确认退回',
      cancelButtonText: '取消',
      type: 'warning',
      inputPlaceholder: '必填，如：收款账号未填清楚，请核对后重提',
      inputValidator: (v) => {
        const s = String(v || '').trim()
        return !s ? '请填写退回原因' : s.length > 100 ? '原因最多 100 个字' : true
      },
    },
  ).catch(() => null)
  if (!res) return
  busyId.value = row.id
  try {
    await withdrawalsApi.reject(row.id, res.value.trim())
    ElMessage.success('已退回至可提现余额')
    admin.changed()
    await reloadAll()
  } catch {
    /* 已提示 */
  } finally {
    busyId.value = ''
  }
}

async function voidRow(row) {
  if (!isAdmin.value) return
  const res = await ElMessageBox.prompt(
    `冲正后，这笔 ${yuan(row.amount)} 将从「已提现」撤回至「${row.staff?.name || row.staffId}」的可提现余额，并保留冲正记录。请填写冲正原因。`,
    '冲正撤销已打款记录',
    {
      confirmButtonText: '确认冲正',
      cancelButtonText: '再想想',
      type: 'warning',
      inputPlaceholder: '必填，如：误点已打款，实际尚未转账',
      inputValidator: (v) => {
        const s = String(v || '').trim()
        return !s ? '请填写冲正原因' : s.length > 100 ? '原因最多 100 个字' : true
      },
    },
  ).catch(() => null)
  if (!res) return
  busyId.value = row.id
  try {
    await withdrawalsApi.void(row.id, res.value.trim())
    ElMessage.success('已冲正撤销，金额已退回余额')
    admin.changed()
    await reloadAll()
  } catch {
    /* 已提示 */
  } finally {
    busyId.value = ''
  }
}

// ---------- 直接登记线下打款弹窗（打手免登录也能核销余额） ----------
const direct = reactive({
  open: false, loadingCandidates: false, saving: false,
  candidates: [], staffId: '', amount: null, payeeInfo: '', note: '',
})
const pickedStaff = computed(() => direct.candidates.find((c) => c.id === direct.staffId) || null)

async function openDirect(preselected = null) {
  Object.assign(direct, {
    open: true, saving: false,
    staffId: preselected?.id || '',
    amount: preselected?.ledger?.availableAmount > 0 ? preselected.ledger.availableAmount : null,
    payeeInfo: '', note: '',
  })
  if (preselected) direct.candidates = [preselected]
  direct.loadingCandidates = true
  try {
    const res = await withdrawalsApi.balances({
      ...(isAdmin.value && roleScope.value ? { role: roleScope.value } : {}),
      scope: 'positive',
      size: 500,
    })
    const list = res.list.filter((r) => r.ledger.availableAmount > 0)
    if (preselected && !list.some((r) => r.id === preselected.id)) list.unshift(preselected)
    direct.candidates = list
  } catch {
    /* 已提示 */
  } finally {
    direct.loadingCandidates = false
  }
}

function onPickStaff(id) {
  const st = direct.candidates.find((c) => c.id === id)
  if (st && st.ledger.availableAmount > 0) direct.amount = st.ledger.availableAmount
}

async function submitDirect() {
  if (direct.saving) return
  if (!direct.staffId) return ElMessage.warning('请选择收款人员')
  if (!direct.amount || direct.amount <= 0) return ElMessage.warning('请填写有效的打款金额')
  if (pickedStaff.value && direct.amount > pickedStaff.value.ledger.availableAmount) {
    return ElMessage.warning('打款金额不能超过当前可提现额度')
  }
  direct.saving = true
  try {
    await withdrawalsApi.record({
      staffId: direct.staffId,
      amount: direct.amount,
      payeeInfo: direct.payeeInfo.trim(),
      note: direct.note.trim(),
    })
    ElMessage.success('已登记打款并扣减可提现余额')
    direct.open = false
    admin.changed()
    await reloadAll()
  } catch {
    /* 已提示 */
  } finally {
    direct.saving = false
  }
}

async function exportCsv(kind) {
  exporting.value = true
  try {
    const q = kind === 'balances'
      ? {
          kind: 'balances',
          ...(isAdmin.value && roleScope.value ? { role: roleScope.value } : {}),
          ...(bal.scope ? { scope: bal.scope } : {}),
          ...(bal.status ? { status: bal.status } : {}),
          ...(bal.keyword.trim() ? { keyword: bal.keyword.trim() } : {}),
        }
      : {
          kind: 'records',
          ...(isAdmin.value && roleScope.value ? { role: roleScope.value } : {}),
          ...(rec.status ? { status: rec.status } : {}),
          ...(rec.keyword.trim() ? { keyword: rec.keyword.trim() } : {}),
        }
    const { filename, text, count } = await withdrawalsApi.exportCsv(q)
    saveText(filename, text)
    ElMessage.success(`已导出 ${count} 条数据`)
  } catch {
    /* 已提示 */
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="withdrawals-page">
    <div v-if="isAdmin" class="scope-bar">
      <span class="muted small">统计范围：</span>
      <el-radio-group v-model="roleScope" size="small">
        <el-radio-button value="">全部人员</el-radio-button>
        <el-radio-button value="booster">仅打手</el-radio-button>
        <el-radio-button value="cs">客服</el-radio-button>
        <el-radio-button value="admin">管理员</el-radio-button>
      </el-radio-group>
      <span class="spacer" />
      <el-button size="small" :icon="Refresh" @click="reloadAll">刷新</el-button>
    </div>

    <div class="tiles">
      <StatTile
        label="待打款（提现锁定）"
        :value="`${overview.counts.pending} 笔 · ${yuan(overview.totalLocked)}`"
        :count="overview.counts.pending"
        tone="attention"
        :icon="Clock"
        hint="打手已申请或旧账锁定，待线下打款确认"
        clickable
        @click="jumpPending"
      />
      <StatTile
        label="剩余可提现总额"
        :value="yuan(overview.totalBalance)"
        :icon="Wallet"
        :hint="`${overview.positiveCount} 人有未提余额${overview.negativeCount ? ` · ${overview.negativeCount} 人欠款待抵扣` : ''}`"
        clickable
        @click="jumpPositive"
      />
      <StatTile
        label="累计已提现"
        :value="yuan(overview.totalWithdrawn)"
        :icon="CircleCheck"
        :hint="`新后台已登记打款 ${overview.counts.paid} 笔`"
      />
      <StatTile
        label="累计总收入"
        :value="yuan(overview.totalIncome)"
        tone="quiet"
        :icon="Coin"
        :hint="`覆盖 ${overview.staffCount} 名人员（含旧系统导入与新单完单）`"
      />
    </div>

    <div class="panel">
      <el-tabs v-model="tab">
        <el-tab-pane name="records">
          <template #label>
            提现与打款记录
            <el-badge v-if="overview.counts.pending" :value="overview.counts.pending" type="danger" class="tab-badge" />
          </template>
        </el-tab-pane>
        <el-tab-pane label="人员余额总表" name="balances" />
      </el-tabs>

      <!-- Tab 1：提现与打款记录 -->
      <template v-if="tab === 'records'">
        <div class="toolbar">
          <el-radio-group v-model="rec.status">
            <el-radio-button value="pending">待打款 ({{ overview.counts.pending }})</el-radio-button>
            <el-radio-button value="paid">已打款 ({{ overview.counts.paid }})</el-radio-button>
            <el-radio-button value="rejected">已退回 ({{ overview.counts.rejected }})</el-radio-button>
            <el-radio-button v-if="isAdmin || overview.counts.voided" value="voided">已冲正 ({{ overview.counts.voided }})</el-radio-button>
            <el-radio-button value="">全部 ({{ overview.counts.all }})</el-radio-button>
          </el-radio-group>
          <el-input
            v-model="rec.keyword"
            clearable
            :prefix-icon="Search"
            :placeholder="isAdmin ? '搜索姓名、工号、手机号或提现单号' : '搜索打手昵称、手机号或提现单号'"
            style="width: 260px"
          />
          <span class="spacer" />
          <el-button :icon="Download" :loading="exporting" @click="exportCsv('records')">导出记录 CSV</el-button>
          <el-button type="primary" :icon="Plus" @click="openDirect()">登记线下打款</el-button>
        </div>

        <el-table v-loading="rec.loading" :data="rec.list" row-key="id">
          <template #empty>
            <EmptyState :text="rec.status === 'pending' ? '当前没有待打款的提现申请' : '暂无提现与打款记录'" />
          </template>
          <el-table-column label="单号与时间" width="190">
            <template #default="{ row }">
              <div class="mono bold">{{ row.id }}</div>
              <div class="muted small">{{ dateTime(row.createdAt) }}</div>
              <span class="pill small">{{ row.sourceText }}</span>
            </template>
          </el-table-column>
          <el-table-column label="收款人员" min-width="210">
            <template #default="{ row }">
              <div v-if="row.staff" class="who">
                <div v-if="row.staff.role === 'booster'" class="portrait">
                  <BoosterAvatar :id="row.staff.id" :name="row.staff.name" :avatar="row.staff.avatar" :kook-avatar="row.staff.kookAvatar" />
                </div>
                <ProfileAvatar v-else :name="row.staff.name" :kook-avatar="row.staff.kookAvatar" :size="38"
                  :color="row.staff.role === 'cs' ? 'var(--accent)' : 'var(--brand)'" />
                <div class="person">
                  <div class="name-line">
                    <b>{{ row.staff.name }}</b>
                    <RankTag v-if="row.staff.role === 'booster' && row.staff.rank" :rank="row.staff.rank" size="small" />
                    <span v-else-if="isAdmin" class="pill small" :class="ROLE_PILL[row.staff.role]">{{ row.staff.roleText }}</span>
                  </div>
                  <div class="muted small mono">
                    <span v-if="row.staff.employeeNo">{{ row.staff.employeeNo }} · </span>
                    <span>{{ row.staff.phone || '未填手机' }}</span>
                  </div>
                </div>
              </div>
              <span v-else class="mono">{{ row.staffId }}</span>
            </template>
          </el-table-column>
          <el-table-column label="金额" width="130" align="right">
            <template #default="{ row }">
              <b class="money price">{{ yuan(row.amount) }}</b>
            </template>
          </el-table-column>
          <el-table-column label="收款说明" min-width="160">
            <template #default="{ row }">
              <span>{{ row.payeeInfo || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="状态与处理说明" min-width="210">
            <template #default="{ row }">
              <div>
                <span class="pill" :class="STATUS_PILL[row.status]">{{ WITHDRAWAL_STATUS_TEXT[row.status] || row.status }}</span>
              </div>
              <div v-if="row.handledAt" class="muted small">
                {{ row.handledByName || '后台' }} · {{ dateTime(row.handledAt) }}
              </div>
              <div v-if="row.handleNote" class="small meta">{{ row.handleNote }}</div>
              <div v-if="row.status === 'voided'" class="small bad-text">
                冲正：{{ row.voidedByName }}（{{ dateTime(row.voidedAt) }}）· {{ row.voidReason }}
              </div>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="185" fixed="right" align="right">
            <template #default="{ row }">
              <div class="actions">
                <template v-if="row.status === 'pending'">
                  <el-button type="primary" size="small" :loading="busyId === row.id" @click="confirmPay(row)">确认已打款</el-button>
                  <el-button size="small" :disabled="busyId === row.id" @click="rejectRow(row)">退回</el-button>
                </template>
                <el-button
                  v-else-if="row.status === 'paid' && isAdmin"
                  size="small"
                  type="danger"
                  text
                  :loading="busyId === row.id"
                  @click="voidRow(row)"
                >
                  冲正撤销
                </el-button>
                <span v-else class="muted small">—</span>
              </div>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="rec.total > rec.size" class="pager">
          <el-pagination
            v-model:current-page="rec.page"
            v-model:page-size="rec.size"
            :total="rec.total"
            :page-sizes="[20, 50, 100]"
            layout="total, sizes, prev, pager, next"
            @current-change="loadRecords"
            @size-change="() => { rec.page = 1; loadRecords() }"
          />
        </div>
      </template>

      <!-- Tab 2：人员余额总表 -->
      <template v-else>
        <div class="toolbar">
          <el-radio-group v-model="bal.scope">
            <el-radio-button value="">全部</el-radio-button>
            <el-radio-button value="positive">有未提余额</el-radio-button>
            <el-radio-button value="locked">有提现锁定</el-radio-button>
            <el-radio-button v-if="overview.negativeCount" value="negative">欠款待抵扣 ({{ overview.negativeCount }})</el-radio-button>
          </el-radio-group>
          <el-select v-if="isAdmin" v-model="bal.status" placeholder="在职状态" clearable style="width: 112px">
            <el-option label="在职" value="active" />
            <el-option label="已停用" value="disabled" />
          </el-select>
          <el-input
            v-model="bal.keyword"
            clearable
            :prefix-icon="Search"
            :placeholder="isAdmin ? '搜索姓名、工号或手机号' : '搜索打手昵称或手机号'"
            style="width: 240px"
          />
          <span class="spacer" />
          <el-button :icon="Download" :loading="exporting" @click="exportCsv('balances')">导出余额总表 CSV</el-button>
          <el-button type="primary" :icon="Plus" @click="openDirect()">登记线下打款</el-button>
        </div>

        <el-table v-loading="bal.loading" :data="bal.list" row-key="id">
          <template #empty>
            <EmptyState text="没有符合条件的人员账目" />
          </template>
          <el-table-column label="人员" min-width="220">
            <template #default="{ row }">
              <div class="who">
                <div v-if="row.role === 'booster'" class="portrait">
                  <BoosterAvatar :id="row.id" :name="row.name" :avatar="row.avatar" :kook-avatar="row.kookAvatar" />
                </div>
                <ProfileAvatar v-else :name="row.name" :kook-avatar="row.kookAvatar" :size="38"
                  :color="row.role === 'cs' ? 'var(--accent)' : 'var(--brand)'" />
                <div class="person">
                  <div class="name-line">
                    <b>{{ row.name }}</b>
                    <RankTag v-if="row.role === 'booster' && row.rank" :rank="row.rank" size="small" />
                    <span v-if="isAdmin" class="pill small" :class="ROLE_PILL[row.role]">{{ row.roleText }}</span>
                    <span v-if="row.status !== 'active'" class="pill small">已停用</span>
                  </div>
                  <div class="muted small mono">
                    <span v-if="row.employeeNo">工号 {{ row.employeeNo }} · </span>
                    <span>{{ row.phone || '未填手机' }}</span>
                  </div>
                </div>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="累计收入" min-width="170" align="right">
            <template #default="{ row }">
              <b class="num">{{ yuan(row.ledger.totalIncome) }}</b>
              <div v-if="row.ledger.legacyIncome || row.ledger.orderIncome" class="muted small">
                <span v-if="row.ledger.legacyIncome">旧账 {{ yuan(row.ledger.legacyIncome) }}</span>
                <span v-if="row.ledger.legacyIncome && row.ledger.orderIncome"> · </span>
                <span v-if="row.ledger.orderIncome">新单 {{ yuan(row.ledger.orderIncome) }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="提现锁定" width="130" align="right">
            <template #default="{ row }">
              <span v-if="row.ledger.lockedAmount" class="warn-text bold num">{{ yuan(row.ledger.lockedAmount) }}</span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="累计已提现" width="140" align="right">
            <template #default="{ row }">
              <span class="num">{{ yuan(row.ledger.withdrawnAmount) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="剩余可提现" width="155" align="right">
            <template #default="{ row }">
              <b class="num price" :class="row.ledger.balance < 0 ? 'bad-text' : row.ledger.balance > 0 ? 'money' : 'muted'">
                {{ yuan(row.ledger.balance) }}
              </b>
              <div v-if="row.ledger.refundingIncome" class="warn-text small">
                含售后冻结 {{ yuan(row.ledger.refundingIncome) }}
              </div>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="175" fixed="right" align="right">
            <template #default="{ row }">
              <div class="actions">
                <el-button
                  v-if="row.ledger.availableAmount > 0"
                  size="small"
                  type="primary"
                  plain
                  @click="openDirect(row)"
                >
                  登记打款
                </el-button>
                <el-button size="small" text @click="viewRecordsOf(row)">记录</el-button>
              </div>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="bal.total > bal.size" class="pager">
          <el-pagination
            v-model:current-page="bal.page"
            v-model:page-size="bal.size"
            :total="bal.total"
            :page-sizes="[20, 50, 100]"
            layout="total, sizes, prev, pager, next"
            @current-change="loadBalances"
            @size-change="() => { bal.page = 1; loadBalances() }"
          />
        </div>
      </template>
    </div>

    <!-- 直接登记线下打款 -->
    <el-dialog v-model="direct.open" title="登记线下打款" width="min(460px, 94vw)" append-to-body :close-on-click-modal="false">
      <el-form label-position="top" :disabled="direct.saving" @submit.prevent="submitDirect">
        <el-form-item label="收款人员">
          <el-select
            v-model="direct.staffId"
            filterable
            placeholder="搜索姓名、工号或手机号（仅列有可提余额人员）"
            :loading="direct.loadingCandidates"
            style="width: 100%"
            @change="onPickStaff"
          >
            <el-option
              v-for="c in direct.candidates"
              :key="c.id"
              :value="c.id"
              :label="`${c.name}${c.employeeNo ? ` (${c.employeeNo})` : ''}${c.phone ? ` · ${c.phone}` : ''} — 可提 ${yuan(c.ledger.availableAmount)}`"
            />
          </el-select>
          <div v-if="pickedStaff" class="balance-hint">
            当前可提现额度：<b class="money">{{ yuan(pickedStaff.ledger.availableAmount) }}</b>
            <el-button link type="primary" size="small" @click="direct.amount = pickedStaff.ledger.availableAmount">填入全部</el-button>
          </div>
        </el-form-item>
        <el-form-item label="已打款金额">
          <MoneyInput v-model="direct.amount" placeholder="0.00" />
        </el-form-item>
        <el-form-item label="收款渠道说明（选填）">
          <el-input v-model="direct.payeeInfo" maxlength="100" placeholder="如：微信转账 / 支付宝转账" />
        </el-form-item>
        <el-form-item label="打款备注（选填）">
          <el-input v-model="direct.note" maxlength="100" placeholder="如：结清历史未提余额" />
        </el-form-item>
        <p class="muted small tip">请确认已在线下完成转账后再保存。保存后立即扣减该人员的可提现余额并计入已提现。</p>
      </el-form>
      <template #footer>
        <el-button :disabled="direct.saving" @click="direct.open = false">取消</el-button>
        <el-button type="primary" :loading="direct.saving" @click="submitDirect">确认登记已打款</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.scope-bar {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-bottom: 12px;
}
.tiles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-bottom: 16px;
}
@media (max-width: 1100px) {
  .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .tiles { grid-template-columns: 1fr; }
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 14px;
}
.spacer { flex: 1; }
.tab-badge { margin-left: 6px; vertical-align: middle; }
.who { display: flex; gap: 10px; align-items: center; }
.portrait { flex: none; width: 38px; height: 38px; border-radius: 9px; overflow: hidden; }
.person { min-width: 0; line-height: 1.45; }
.name-line { display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: center; }
.price { font-size: 15px; font-weight: 650; }
.bold { font-weight: 600; }
.small { font-size: 12px; }
.meta { color: var(--text-2); }
.warn-text { color: var(--warn); }
.bad-text { color: var(--bad); }
.actions { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
.actions .el-button { margin: 0; }
.pager { display: flex; justify-content: flex-end; margin-top: 16px; }
.balance-hint { display: flex; gap: 8px; align-items: center; margin-top: 6px; font-size: 12px; color: var(--text-2); }
.tip { margin: 0; line-height: 1.5; }
</style>
