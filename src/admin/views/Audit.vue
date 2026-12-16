<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Search } from '@element-plus/icons-vue'
import { REAL_BACKEND } from '@/config'
import { formatTime } from '@/utils/format'
import { auditApi } from '../api'
import AuditRecords from '../components/AuditRecords.vue'
import { useAuthStore } from '../stores/auth'
import { auditCriteria, auditRoles, countdown, knownLimit, realmText } from '../utils/audit'

const auth = useAuthStore()
const allowed = computed(() => REAL_BACKEND && auth.loggedIn && auth.role === 'admin' && !auth.mustChangePassword)
const empty = () => ({ category: '', result: '', keyword: '', from: '', to: '' })
const filters = reactive(empty())
const page = ref(1)
const size = 20
let criteria = auditCriteria(filters)
const data = ref(null)
const error = ref('')
const loading = ref(false)
const pending = ref(null)
const now = ref(Date.now())
const locked = row => row.lockedUntil > now.value
const limits = computed(() => (data.value?.limits || [])
  .filter(row => knownLimit(row) && row.failures > 0 && (locked(row) || row.clearAt > now.value))
  .sort((a, b) => Number(locked(b)) - Number(locked(a)) || b.failures - a.failures))
const lockedCount = computed(() => limits.value.filter(locked).length)
const globalLock = computed(() => data.value?.globalUntil > now.value)

let offset = 0
let revision = 0
let timer
let nextRefresh = 0
let disposed = false
async function load() {
  if (!allowed.value || disposed) return
  const request = ++revision
  loading.value = true
  try {
    const res = await auditApi.list({ ...criteria, page: page.value, size })
    if (request !== revision) return
    data.value = res
    error.value = ''
    now.value = res.serverNow
    offset = res.serverNow - Date.now()
    // 以服务端时间倒计时，到期时重新核对实际计数。
    nextRefresh = now.value + 30_000
    for (const time of [res.globalUntil, ...res.limits.flatMap(row => [row.lockedUntil, row.clearAt])]) {
      if (time > now.value && time < nextRefresh) nextRefresh = time
    }
  } catch (err) {
    if (request !== revision) return
    data.value = null
    error.value = err?.message || '暂时无法读取日志'
    nextRefresh = now.value + 30_000
  } finally {
    if (request === revision) loading.value = false
  }
}
function refresh() {
  if (!document.hidden && !loading.value && !pending.value) load()
}
onMounted(() => {
  if (!allowed.value) return
  load()
  window.addEventListener('focus', refresh)
  timer = window.setInterval(() => {
    now.value = Date.now() + offset
    if (now.value >= nextRefresh) refresh()
  }, 1000)
})
onBeforeUnmount(() => {
  disposed = true
  revision++
  window.clearInterval(timer)
  window.removeEventListener('focus', refresh)
})

function search() {
  if (filters.from && filters.to && filters.from > filters.to) return ElMessage.warning('结束日期不能早于开始日期')
  criteria = auditCriteria(filters)
  changePage(1)
}
function reset() {
  Object.assign(filters, empty())
  search()
}
function changePage(n) {
  page.value = n
  load()
}
async function unlock(row) {
  if (!allowed.value || pending.value || loading.value || !limits.value.includes(row)) return
  pending.value = row
  const verb = locked(row) ? '解除限制' : '清除计数'
  const message = '将清除' + auditRoles[row.role] + '「' + row.username + '」在「' + realmText[row.realm] + '」的 ' + row.failures +
    ' 次失败计数。不会修改密码或删除日志。' + (globalLock.value ? '全店保护以刷新后的状态为准。' : '')
  try {
    const ok = await ElMessageBox.confirm(message, verb, {
      type: 'warning', confirmButtonText: verb, cancelButtonText: '取消',
    }).then(() => true).catch(() => false)
    if (!ok || disposed || !allowed.value) return
    try {
      const { cleared } = await auditApi.unlock(row)
      if (cleared) ElMessage.success('已清除「' + row.username + '」的 ' + cleared + ' 次失败计数')
      else ElMessage.info('该账号已无需解限')
    } catch {
      // 接口已提示。版本冲突时也要刷新，不能直接重试覆盖新计数。
    }
    await load()
  } finally {
    pending.value = null
  }
}
</script>

<template>
  <main v-if="allowed" class="audit">
    <section class="panel">
      <div class="panel-title">
        <h2>当前登录限制</h2>
        <span v-if="data" class="summary">受限 {{ lockedCount }} 项 · 计数中 {{ limits.length - lockedCount }} 项</span>
        <el-button :icon="Refresh" :loading="loading" :disabled="!!pending" @click="load">刷新</el-button>
      </div>
      <div v-if="error" role="alert" class="warning">{{ error }}，请刷新重试。</div>
      <template v-else-if="data">
        <p v-if="globalLock" class="warning">全店短时保护中，约 {{ countdown(data.globalUntil - now) }} 后可重试。这里只能处理单个账号。</p>
        <p class="hint">各账号按入口分别计数，{{ data.windowMs / 60000 }} 分钟内失败 {{ data.threshold }} 次会触发限制。仅显示可管理的账号。</p>
        <ul v-if="limits.length" class="limits">
          <li v-for="row in limits" :key="row.realm + ':' + row.username">
            <div class="identity"><b>{{ row.username }}</b><span>{{ auditRoles[row.role] }} · {{ realmText[row.realm] }}</span></div>
            <div class="attempts">失败 {{ row.failures }} / {{ row.limit }} 次</div>
            <div class="status" :class="{ locked: locked(row) }">
              <b>{{ locked(row) ? '已受限' : '计数中' }}</b>
              {{ countdown((locked(row) ? row.lockedUntil : row.clearAt) - now) }} 后{{ locked(row) ? '解除' : '清零' }}
            </div>
            <el-button type="primary" plain :loading="pending === row" :disabled="loading || !!pending" @click="unlock(row)">
              {{ locked(row) ? '解除限制' : '清除计数' }}
            </el-button>
          </li>
        </ul>
        <p v-else class="empty">当前没有需要处理的账号</p>
      </template>
      <p v-else class="hint">正在读取限制信息…</p>
    </section>

    <section class="panel">
      <div class="panel-title">
        <h2>登录与操作记录</h2>
        <span v-if="data" class="summary">共 {{ data.total }} 条</span>
        <span v-if="data" class="extra">更新于 {{ formatTime(data.serverNow).slice(-8) }}</span>
      </div>
      <form class="filters" @submit.prevent="search">
        <el-select v-model="filters.category" placeholder="全部类型" aria-label="事件类型">
          <el-option label="全部类型" value="" />
          <el-option label="登录与账号" value="auth" />
          <el-option label="业务操作" value="operation" />
        </el-select>
        <el-select v-model="filters.result" placeholder="全部结果" aria-label="操作结果">
          <el-option label="全部结果" value="" />
          <el-option label="成功" value="success" />
          <el-option label="失败" value="failed" />
          <el-option label="受限" value="limited" />
        </el-select>
        <el-input v-model="filters.keyword" maxlength="80" class="keyword" :prefix-icon="Search" clearable aria-label="关键词" placeholder="账号、事件或对象" />
        <div class="dates" title="按北京时间筛选">
          <input v-model="filters.from" type="date" aria-label="开始日期（北京）" />
          <span>至</span>
          <input v-model="filters.to" type="date" aria-label="结束日期（北京）" />
        </div>
        <div class="buttons">
          <el-button type="primary" native-type="submit" :disabled="!!pending">查询</el-button>
          <el-button :disabled="!!pending" @click="reset">重置</el-button>
        </div>
      </form>
      <template v-if="data">
        <AuditRecords v-if="data.list.length" :rows="data.list" />
        <p v-else class="empty">没有符合条件的记录</p>
        <el-pagination v-if="data.total > size" class="pager" :current-page="page" :total="data.total" :page-size="size"
          layout="prev, pager, next" size="small" :pager-count="5" :disabled="loading || !!pending" @current-change="changePage" />
      </template>
      <p v-else class="empty">{{ error ? '暂时无法读取记录' : '正在加载记录…' }}</p>
    </section>
  </main>
</template>

<style scoped>
.audit { container: audit / inline-size; font-size: 14px; }
.panel-title { flex-wrap: wrap; }
h2 { font-size: 16px; margin: 0; }
.panel-title .el-button { margin-left: auto; }
.summary, .hint, .extra, .identity span { color: #64748b; font-size: 13px; font-weight: 400; }
.hint { margin: 0; line-height: 1.6; }
.empty { margin: 16px 0 0; padding: 28px 12px; text-align: center; background: var(--fill); color: #64748b; border: 1px dashed var(--line); border-radius: 8px; }
.warning { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px; color: var(--warn); background: var(--warn-tint); line-height: 1.6; }
.limits { padding: 0; margin: 12px 0 0; max-height: 310px; overflow: auto; }
.limits li {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(140px, 1fr) minmax(110px, 0.5fr) minmax(215px, 1fr) auto;
  border-top: 1px solid #edf0f4;
  padding: 12px 0;
  gap: 10px;
}
.identity { display: grid; gap: 4px; overflow-wrap: anywhere; }
.attempts, .status { color: var(--text-2); font-variant-numeric: tabular-nums; }
.status b { margin-right: 8px; font-weight: 500; }
.locked { color: #b45309; }
.filters { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
.filters .el-select { width: 126px; }
.keyword { flex: 1 1 180px; min-width: 0; }
.buttons { display: flex; }
.dates { display: flex; gap: 8px; align-items: center; color: var(--text-2); }
.dates input { width: 140px; min-width: 0; height: 32px; padding: 0 8px; border: 1px solid #dcdfe6; border-radius: 6px; font: inherit; color: inherit; background: white; }
.dates input:focus { outline: 1px solid var(--el-color-primary); }
@container audit (max-width: 700px) {
  .panel { padding: 14px; }
  .summary { order: 1; width: 100%; }
  .limits li { grid-template-columns: minmax(0, 1fr) auto; }
  .attempts { text-align: right; }
  .status { font-size: 13px; }
  .limits .el-button { justify-self: end; }
  .filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .filters .el-select { width: auto; }
  .dates, .keyword, .buttons { grid-column: 1 / -1; }
  .buttons .el-button, .dates input { flex: 1; }
  .pager { justify-content: center; }
}
</style>
