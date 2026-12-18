<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ChatLineSquare, Download, Plus, Search } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import KookProfile from '../../components/KookProfile.vue'
import RankTag from '../../components/RankTag.vue'
import BoosterEditor from './BoosterEditor.vue'
import StaffAccount from './StaffAccount.vue'
import { REAL_BACKEND } from '@/config'
import { BOOSTER_RANKS, boosterRankOrder, ROLE_TEXT } from '@/constants/staff'
import { staffApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { saveText } from '../../utils/file'
import { ago, yuan } from '../../utils/fmt'

const auth = useAuthStore()
const admin = useAdminStore()
const isAdmin = computed(() => auth.role === 'admin')

const router = useRouter()
const rows = ref([])
const loading = ref(false)
// 筛选在服务端完成，导出用同一套条件。角色、状态、KOOK 只给管理员；打手专项条件管理员和客服都能用。
const f = reactive({ role: 'all', status: '', kook: '', game: '', online: '', rank: '', vacancy: false, keyword: '' })
const games = ref([])
const exporting = ref(false)
const showBoosterFilters = computed(() => !isAdmin.value || f.role === 'all' || f.role === 'booster')
const filtering = computed(() => !!(f.status || f.kook || f.game || f.online || f.rank || f.vacancy || f.keyword.trim()))
function params() {
  const out = { keyword: f.keyword.trim() }
  if (isAdmin.value) Object.assign(out, { role: f.role === 'all' ? '' : f.role, status: f.status, kook: REAL_BACKEND ? f.kook : '' })
  if (showBoosterFilters.value) Object.assign(out, { game: f.game, online: f.online, rank: f.rank, vacancy: f.vacancy ? '1' : '' })
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== ''))
}
const editing = ref(null)
const viewingKook = ref(null)
const account = ref(null)
const isSelf = (row) => auth.id ? row.id === auth.id : row.username === auth.username
let revision = 0

async function load() {
  const id = ++revision
  loading.value = true
  try {
    const data = await staffApi.list(params())
    if (id === revision) rows.value = data
  } catch {
    // 已提示，保留上次成功加载的列表。
  } finally {
    if (id === revision) loading.value = false
  }
}
function refresh(e) {
  if (e.key === 'h5shop:staff' || e.key === 'h5shop:orders') load()
}
// 关键字输入停顿后再查；其他条件改了立即查。
let typing = 0
watch(() => f.keyword, () => {
  window.clearTimeout(typing)
  typing = window.setTimeout(load, 300)
})
watch(() => [f.role, f.status, f.kook, f.game, f.online, f.rank, f.vacancy], load)
function resetFilters() {
  Object.assign(f, { status: '', kook: '', game: '', online: '', rank: '', vacancy: false, keyword: '' })
}
onMounted(() => {
  load()
  staffApi.games().then((list) => { games.value = list }).catch(() => {})
  window.addEventListener('storage', refresh)
  if (REAL_BACKEND) window.addEventListener('focus', load)
})
onUnmounted(() => {
  window.removeEventListener('storage', refresh)
  window.removeEventListener('focus', load)
})

function saved(record) {
  if (f.role !== 'all') f.role = record?.role || 'booster'
  if (f.keyword) f.keyword = ''
  load()
  admin.changed()
  if (REAL_BACKEND && record && isSelf(record)) admin.refreshShop()
}

// 新打手默认只有商城资料。需要使用打手工作台时，由管理员单独设置第一次登录的密码。
async function enableLogin(row) {
  if (!isAdmin.value || isSelf(row)) return
  if (REAL_BACKEND) {
    account.value = { record: row, passwordOnly: true }
    return
  }
  const result = await ElMessageBox.prompt(`为 ${row.name} 设置初始密码。登录账号为 ${row.username}。`, '开通打手登录', {
    inputType: 'password', inputPlaceholder: '6 到 32 位，不能包含空格', inputPattern: /^\S{6,32}$/,
    inputErrorMessage: '密码需为 6 到 32 位且不能包含空格', confirmButtonText: '开通登录', cancelButtonText: '取消',
  }).catch(() => null)
  if (!result) return
  try {
    await staffApi.setPassword(row.id, result.value)
    ElMessage.success('打手登录已开通')
    load()
  } catch {
    // 请求层已提示。
  }
}

// KOOK 卡片按钮按绑定的账号识别操作人，相当于登录后台，所以只由管理员核对后绑定。
async function bindKook(row) {
  if (!isAdmin.value) return
  const result = await ElMessageBox.prompt(
    `填写 ${row.name} 本人的 KOOK 用户 ID（在 KOOK 开启开发者模式后，右键头像「复制 ID」）。留空并确定即解除绑定。绑定后，此人在 KOOK 卡片上点按钮等同于用该员工账号操作。`,
    'KOOK 账号绑定',
    {
      inputValue: row.kookId || '', inputPlaceholder: '纯数字', inputPattern: /^\d{0,20}$/,
      inputErrorMessage: '请填写 1 到 20 位数字，或留空解除', confirmButtonText: '保存', cancelButtonText: '取消',
    },
  ).catch(() => null)
  if (!result) return
  try {
    const res = await staffApi.setKook(row.id, result.value.trim())
    ElMessage.success(res.kookId ? '已绑定 KOOK 账号' : '已解除 KOOK 绑定')
    load()
  } catch {
    // 请求层已提示。
  }
}

const ORDER = { admin: 0, cs: 1, booster: 2 }
const shown = computed(() =>
  [...rows.value].sort((a, b) => ORDER[a.role] - ORDER[b.role] || boosterRankOrder(a.rank) - boosterRankOrder(b.rank) ||
    a.id.localeCompare(b.id, 'en', { numeric: true })),
)
const emptyText = computed(() => {
  if (filtering.value) return '没有符合条件的员工'
  if (f.role === 'admin') return '暂无管理员'
  if (f.role === 'cs') return '暂无客服，点击「新增客服」创建账号'
  return '暂无打手，点击「新增打手」添加资料'
})

// 工号与内部备注：只有管理员能看到和修改
const note = reactive({ open: false, row: null, employeeNo: '', internalNote: '', saving: false })
function editNote(row) {
  Object.assign(note, { open: true, row, employeeNo: row.employeeNo || '', internalNote: row.internalNote || '' })
}
async function saveNote() {
  if (note.saving) return
  note.saving = true
  try {
    await staffApi.setNote(note.row.id, note.employeeNo, note.internalNote)
    ElMessage.success('已保存工号与备注')
    note.open = false
    load()
  } catch {
    // 请求层已提示，弹窗保留填写内容。
  } finally {
    note.saving = false
  }
}

// 打手看他接的单，客服和管理员看他最后派出的单。
function relatedOrders(row) {
  router.push({ path: '/orders', query: row.role === 'booster' ? { boosterId: row.id } : { csId: row.id } })
}
function relatedWithdrawals(row) {
  router.push({ path: '/withdrawals', query: { tab: 'balances', keyword: row.phone || row.employeeNo || row.name } })
}

async function exportCsv(withNote) {
  exporting.value = true
  try {
    const { filename, text, count } = await staffApi.exportCsv({ ...params(), ...(withNote ? { withNote: '1' } : {}) })
    saveText(filename, text)
    ElMessage.success(`已导出 ${count} 名员工${withNote ? '（含内部备注）' : ''}`)
  } catch {
    /* 已提示 */
  } finally {
    exporting.value = false
  }
}
const ROLE_PILL = { admin: 'brand', cs: 'accent', booster: 'good' }

// 操作列只露出最常用的一个按钮，其余放进「更多」。每项调用的仍是原来的函数，二次确认不变。
function primaryOf(row) {
  if (row.role === 'booster') return { text: '编辑资料', run: () => { editing.value = row } }
  if (isAdmin.value && REAL_BACKEND) return { text: '编辑账号', run: () => { account.value = { record: row } } }
  return null
}
function moreOf(row) {
  if (!isAdmin.value) {
    return [
      { key: 'withdrawals', text: '余额与提现', run: () => relatedWithdrawals(row) },
      { key: 'orders', text: '查看相关订单', run: () => relatedOrders(row) },
    ]
  }
  const items = [
    { key: 'note', text: '工号与备注', run: () => editNote(row) },
    { key: 'withdrawals', text: '余额与提现', run: () => relatedWithdrawals(row) },
    { key: 'orders', text: '查看相关订单', run: () => relatedOrders(row) },
  ]
  if (REAL_BACKEND && row.role === 'booster') items.push({ key: 'account', text: '编辑账号', run: () => { account.value = { record: row } } })
  if (REAL_BACKEND && row.status === 'active') items.push({ key: 'kook', text: row.kookId ? '改 KOOK' : '绑定 KOOK', run: () => bindKook(row) })
  if (!isSelf(row) && row.status === 'active' && (REAL_BACKEND || (row.role === 'booster' && !row.hasLogin))) {
    items.push({ key: 'login', text: row.hasLogin ? '重置密码' : '开通登录', run: () => enableLogin(row) })
  }
  if (!isSelf(row)) items.push({ key: 'toggle', text: row.status === 'active' ? '停用' : '启用', danger: row.status === 'active', divided: items.length > 0, run: () => toggle(row) })
  return items
}
function runMore(row, key) {
  moreOf(row).find((m) => m.key === key)?.run()
}

async function toggle(r) {
  if (!isAdmin.value || isSelf(r)) return
  const disable = r.status === 'active'
  const kookRevokeTip = REAL_BACKEND && r.kookId ? '若已开启 KOOK 身份与权限自动同步，还会立即移除其派单频道个人权限与员工身份组。' : ''
  const tip = disable
    ? `停用后 ${r.name} 将退出登录，无法再次登录。${r.role === 'booster' ? '待接单、待开始及进行中的订单会退回待派单，同时解除固排、撤销报名。' : ''}${kookRevokeTip}`
    : r.hasLogin ? `启用后 ${r.name} 可以重新登录。` : `启用后恢复 ${r.name} 的资料，后台登录需要单独开通。`
  const ok = await ElMessageBox.confirm(tip, disable ? '停用账号' : '启用账号', {
    confirmButtonText: disable ? '停用' : '启用',
    cancelButtonText: '再想想',
    type: disable ? 'warning' : 'info',
  })
    .then(() => true)
    .catch(() => false)
  if (!ok) return
  try {
    const res = await staffApi.setStatus(r.id, disable ? 'disabled' : 'active')
    ElMessage.success(disable ? `已停用${res.returned ? `，${res.returned} 单退回待派单` : ''}` : '已启用')
    load()
    admin.changed()
  } catch {
    /* 已提示 */
  }
}
</script>

<template>
  <div class="panel">
    <div class="toolbar">
      <el-radio-group v-if="isAdmin" v-model="f.role">
        <el-radio-button value="all">全部</el-radio-button>
        <el-radio-button v-if="REAL_BACKEND" value="admin">管理员</el-radio-button>
        <el-radio-button value="cs">客服</el-radio-button>
        <el-radio-button value="booster">打手</el-radio-button>
      </el-radio-group>
      <el-input v-model="f.keyword" clearable :placeholder="isAdmin ? (REAL_BACKEND ? '姓名、工号、手机号、KOOK ID、现名或曾用名' : '搜索姓名、账号、工号或手机号') : '搜索昵称或手机号'"
        :prefix-icon="Search" :style="{ width: isAdmin && REAL_BACKEND ? '360px' : '215px' }" />
      <span class="spacer" />
      <el-dropdown v-if="isAdmin" trigger="click" @command="(cmd) => exportCsv(cmd === 'note')">
        <el-button :icon="Download" :loading="exporting">导出 CSV<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="plain">按当前筛选导出</el-dropdown-item>
            <el-dropdown-item command="note">导出并包含内部备注</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
      <template v-if="REAL_BACKEND && isAdmin">
        <el-button :icon="Plus" @click="account = { record: { role: 'admin' } }">新增管理员</el-button>
        <el-button type="primary" plain :icon="Plus" @click="account = { record: { role: 'cs' } }">新增客服</el-button>
      </template>
      <el-button type="primary" :icon="Plus" @click="editing = {}">新增打手</el-button>
    </div>
    <div class="filters">
      <template v-if="isAdmin">
        <el-select v-model="f.status" placeholder="在职状态" clearable style="width: 112px">
          <el-option label="在职" value="active" />
          <el-option label="已停用" value="disabled" />
        </el-select>
        <el-select v-if="REAL_BACKEND" v-model="f.kook" placeholder="KOOK 绑定" clearable style="width: 120px">
          <el-option label="已绑定 KOOK" value="bound" />
          <el-option label="未绑定 KOOK" value="unbound" />
        </el-select>
      </template>
      <template v-if="showBoosterFilters">
        <el-select v-model="f.game" placeholder="擅长专区" clearable filterable style="width: 150px">
          <el-option v-for="g in games" :key="g.id" :label="g.name" :value="g.id" />
        </el-select>
        <el-select v-model="f.online" placeholder="接单状态" clearable style="width: 112px">
          <el-option label="接单中" value="on" />
          <el-option label="休息" value="off" />
        </el-select>
        <el-select v-model="f.rank" placeholder="等级" clearable style="width: 100px">
          <el-option v-for="r in BOOSTER_RANKS" :key="r" :label="r" :value="r" />
        </el-select>
        <el-checkbox v-model="f.vacancy" title="在职、已开通登录、手上单数小于接单上限">只看有空位</el-checkbox>
      </template>
      <el-button v-if="filtering" link type="primary" @click="resetFilters">清空筛选</el-button>
      <span class="spacer" />
      <span class="muted small">共 {{ rows.length }} 人</span>
    </div>

    <el-table v-loading="loading" :data="shown" row-key="id" :empty-text="emptyText">
      <el-table-column :label="isAdmin ? '员工与打手' : '打手资料'" :min-width="isAdmin && REAL_BACKEND ? 265 : 220">
        <template #default="{ row }">
          <div class="who">
            <div v-if="row.role === 'booster'" class="portrait">
              <BoosterAvatar :id="row.id" :name="row.name" :avatar="row.avatar" :kook-avatar="row.kookAvatar" />
            </div>
            <ProfileAvatar v-else-if="row.kookAvatar" :name="row.name" :kook-avatar="row.kookAvatar"
              :size="44" :color="row.role === 'cs' ? 'var(--accent)' : 'var(--brand)'" />
            <div v-else class="initial" :class="'role-' + row.role" aria-hidden="true">{{ Array.from(row.name || '?')[0] }}</div>
            <div class="person">
              <div class="name-line">
                <b>{{ row.name }}</b>
                <RankTag v-if="row.role === 'booster'" :rank="row.rank" />
              <el-tooltip v-if="isAdmin && row.internalNote" :content="'内部备注：' + row.internalNote" placement="top">
                <el-icon class="note-icon" aria-label="有内部备注"><ChatLineSquare /></el-icon>
              </el-tooltip>
              </div>
              <div v-if="row.employeeNo" class="small mono employee-no">工号 {{ row.employeeNo }}</div>
              <div v-if="row.phone" class="small mono meta">手机 {{ row.phone }}</div>
              <div v-if="row.role === 'booster' && row.gender" class="small meta">{{ row.gender === 'male' ? '男神' : '女神' }}</div>
              <div v-if="isAdmin" class="muted small mono">{{ row.username }}</div>
              <template v-if="REAL_BACKEND && isAdmin">
                <button v-if="row.kookProfile" type="button" class="kook-link"
                  :aria-label="'查看' + row.name + '的 KOOK 资料'" @click="viewingKook = row">
                  <KookProfile :profile="row.kookProfile" :kook-id="row.kookId" compact />
                </button>
                <div v-if="!row.kookProfile || row.mustChangePassword" class="badges">
                  <span v-if="!row.kookProfile" class="pill" :class="row.kookId ? '' : 'warn'">{{ row.kookId ? 'KOOK ' + row.kookId + ' · 待同步' : '未绑定 KOOK' }}</span>
                  <span v-if="row.mustChangePassword" class="pill warn">下次登录需改密</span>
                </div>
              </template>
            </div>
          </div>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="角色" width="90">
        <template #default="{ row }">
          <span class="pill" :class="ROLE_PILL[row.role]">{{ ROLE_TEXT[row.role] }}</span>
        </template>
      </el-table-column>
      <el-table-column label="接单状态" width="130">
        <template #default="{ row }">
          <span v-if="REAL_BACKEND && row.hasLogin === false" class="small hint">未开通登录<span v-if="row.role === 'booster'">，不可接单</span></span>
          <template v-else-if="row.role === 'booster'">
            <span class="pill dot" :class="{ good: row.online }">{{ row.online ? '接单中' : '休息' }}</span>
            <span class="load small" :class="{ full: row.active >= row.maxActive }">{{ row.active }}/{{ row.maxActive }} 单</span>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column :label="isAdmin ? '擅长专区 / 联系方式' : '擅长专区与介绍'" min-width="195">
        <template #default="{ row }">
          <template v-if="row.role === 'booster'">
            <span v-for="g in row.gameNames" :key="g" class="game">{{ g }}</span>
            <div v-if="row.bio" class="small ellipsis meta" :title="row.bio">{{ row.bio }}</div>
          </template>
          <span v-else class="muted">{{ row.contact || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="近 30 天 / 余额" :min-width="isAdmin ? 205 : 150">
        <template #default="{ row }">
          <template v-if="!isAdmin">
            完成 {{ row.done30 }} 单
            <div v-if="row.ledger && (row.ledger.balance || row.ledger.lockedAmount)" class="small meta">
              可提 <b class="money">{{ yuan(row.ledger.balance) }}</b>
              <span v-if="row.ledger.lockedAmount" class="hint"> · 待打款 {{ yuan(row.ledger.lockedAmount) }}</span>
            </div>
          </template>
          <template v-else-if="row.role === 'booster'">
            完成 <b>{{ row.perf30.done }}</b> 单 · 收入 <b class="money">{{ yuan(row.perf30.income) }}</b>
            <div v-if="row.ledger && (row.ledger.balance || row.ledger.lockedAmount || row.ledger.totalIncome)" class="small meta">
              可提 <b :class="row.ledger.balance < 0 ? 'bad-text' : 'money'">{{ yuan(row.ledger.balance) }}</b>
              <span v-if="row.ledger.lockedAmount" class="hint"> · 待打款 {{ yuan(row.ledger.lockedAmount) }}</span>
            </div>
            <div class="muted small">拒单 {{ row.perf30.declines }} · 退单 {{ row.perf30.giveups }} · 平均用时 {{ row.perf30.avgMinutes ? `${row.perf30.avgMinutes} 分钟` : '—' }}</div>
          </template>
          <template v-else-if="row.role === 'cs' || row.role === 'admin'">
            派单 <b>{{ row.perf30.dispatches }}</b> 次
            <template v-if="row.role === 'admin'"> · 审核通过 <b>{{ row.perf30.confirms }}</b> 单</template>
            <div v-if="row.ledger && (row.ledger.balance || row.ledger.lockedAmount)" class="small meta">
              可提 <b class="money">{{ yuan(row.ledger.balance) }}</b>
            </div>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="最近登录" width="110">
        <template #default="{ row }">
          <span class="muted small">{{ row.lastLoginAt ? ago(row.lastLoginAt) : '没登录过' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" fixed="right" :width="isAdmin ? 178 : 100" align="right">
        <template #default="{ row }">
          <div class="actions">
            <span v-if="isAdmin && row.status !== 'active'" class="pill">已停用</span>
            <el-button v-if="primaryOf(row)" size="small" @click="primaryOf(row).run()">{{ primaryOf(row).text }}</el-button>
            <el-dropdown v-if="moreOf(row).length" trigger="click" @command="(key) => runMore(row, key)">
              <el-button size="small" text>更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-for="m in moreOf(row)" :key="m.key" :command="m.key" :divided="m.divided" :class="{ 'danger-item': m.danger }">{{ m.text }}</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </template>
      </el-table-column>
    </el-table>
    <el-dialog v-if="isAdmin && viewingKook" :model-value="true" :title="'KOOK 资料 · ' + viewingKook.name"
      width="min(505px, 94vw)" append-to-body @close="viewingKook = null">
      <KookProfile :profile="viewingKook.kookProfile" :kook-id="viewingKook.kookId" />
      <p class="muted small">KOOK 在线状态仅供参考。店铺接单状态和岗位由后台单独管理。</p>
    </el-dialog>
    <BoosterEditor v-if="editing" :record="editing" @close="editing = null" @saved="saved" />
    <StaffAccount v-if="REAL_BACKEND && isAdmin && account" v-bind="account" @close="account = null" @saved="saved" />
    <el-dialog v-model="note.open" title="工号与内部备注" width="min(460px, 94vw)" append-to-body>
      <el-form v-if="note.row" label-width="76px" @submit.prevent="saveNote">
        <el-form-item label="员工">{{ note.row.name }}<span class="muted small">（{{ ROLE_TEXT[note.row.role] }}）</span></el-form-item>
        <el-form-item label="工号">
          <el-input v-model="note.employeeNo" maxlength="16" placeholder="选填，如 KF-001" />
          <div class="muted small">1～16 位字母、数字或短横线，保存时转成大写；留空表示不设工号。</div>
        </el-form-item>
        <el-form-item label="内部备注">
          <el-input v-model="note.internalNote" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="只有管理员能看到" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="note.open = false">取消</el-button>
        <el-button type="primary" :loading="note.saving" @click="saveNote">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.toolbar {
  gap: 12px;
}
.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin: -4px 0 14px;
}
.filters .spacer {
  flex: 1;
}
.name-line {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
}
.note-icon {
  vertical-align: -2px;
  color: var(--warn);
  cursor: help;
}
.employee-no {
  color: var(--text-2);
}
.who {
  display: flex;
  gap: 12px;
  align-items: center;
}
.portrait { flex: none; width: 44px; height: 44px; border-radius: 10px; overflow: hidden; }
.initial {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  font-size: 17px;
  font-weight: 650;
  color: #fff;
  background: #64748b;
  border-radius: 10px;
}
.initial.role-admin { background: linear-gradient(135deg, var(--brand-2), var(--brand)); }
.initial.role-cs { background: linear-gradient(135deg, #5b8def, var(--accent)); }
.person { min-width: 0; overflow-wrap: anywhere; line-height: 1.5; }
.kook-link {
  display: block;
  width: 100%;
  margin-top: 5px;
  padding: 5px 0 0;
  border: 0;
  border-top: 1px solid var(--line);
  background: transparent;
  text-align: left;
  color: var(--brand);
  font: inherit;
  cursor: pointer;
}
.kook-link:hover { text-decoration: underline; }
.person b { font-weight: 650; }
.meta { color: var(--text-2); }
.hint { color: var(--warn); }
.badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.badges .pill { font-weight: 500; }
.actions { display: flex; justify-content: flex-end; align-items: center; gap: 6px; }
.actions .el-button { margin: 0; }
.small {
  font-size: 12px;
}
.load {
  margin-left: 6px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.full {
  font-weight: 600;
  color: var(--bad);
}
.game {
  display: inline-block;
  padding: 0 7px;
  margin: 1px 4px 1px 0;
  font-size: 12px;
  line-height: 20px;
  color: var(--text-2);
  background: var(--info-tint);
  border-radius: 4px;
}
</style>
