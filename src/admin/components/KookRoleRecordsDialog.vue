<script setup>
// KOOK 身份组与频道权限自动同步记录（仅管理员，本机真实版）。
import { computed, reactive, ref, watch } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { kookApi } from '../api'

const props = defineProps({ modelValue: { type: Boolean, default: false } })
const emit = defineEmits(['update:modelValue'])
const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
})

const STATUS = {
  sent: { text: '已完成', tone: 'good' },
  queued: { text: '待执行', tone: 'accent' },
  blocked: { text: '拒收私信', tone: 'warn' },
  failed: { text: '失败', tone: 'bad' },
  skipped: { text: '跳过', tone: '' },
}

const KIND_META = {
  vip_upgrade: { text: '顾客升 VIP', tone: 'brand' },
  booster_rank: { text: '打手等级', tone: 'good' },
  staff_disable: { text: '员工停用', tone: 'bad' },
  staff_role: { text: '员工身份', tone: 'accent' },
}

const FILTERS = [
  ['', '全部', 'all'],
  ['sent', '已完成', 'sent'],
  ['blocked', '拒收私信', 'blocked'],
  ['failed', '失败', 'failed'],
  ['skipped', '跳过', 'skipped'],
  ['queued', '待执行', 'queued'],
]

const KINDS = [
  ['', '全部类型'],
  ['vip_upgrade', '顾客升 VIP'],
  ['booster_rank', '打手等级变更'],
  ['staff_disable', '员工停用撤权'],
  ['staff_role', '员工身份同步'],
]

const query = reactive({ status: '', kind: '', page: 1, pageSize: 20 })
const data = ref(null)
const loading = ref(false)
const loadError = ref('')
let seq = 0

const time = (at) => (at ? new Date(at).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) : '—')
const account = (row) => (row.username ? `${row.username}#${row.identifyNum}` : '')

async function load() {
  const mine = ++seq
  loading.value = true
  loadError.value = ''
  try {
    const res = await kookApi.roleSyncRecords({ ...query })
    if (mine === seq) data.value = res
  } catch (err) {
    if (mine === seq) loadError.value = err?.message || '读取同步记录失败'
  } finally {
    if (mine === seq) loading.value = false
  }
}

function setStatus(status) {
  if (query.status === status) return
  query.status = status
  query.page = 1
  load()
}

function onKindChange() {
  query.page = 1
  load()
}

function setPage(page) {
  query.page = page
  load()
}

watch(() => props.modelValue, (open) => {
  if (!open) return
  query.status = ''
  query.kind = ''
  query.page = 1
  load()
})
</script>

<template>
  <el-dialog v-model="visible" title="KOOK 身份与权限同步记录" width="min(980px, 95vw)" append-to-body destroy-on-close>
    <div class="bar">
      <div class="filters" role="group" aria-label="按状态筛选">
        <button
          v-for="[value, label, key] in FILTERS"
          :key="key"
          type="button"
          :class="['chip', { on: query.status === value }]"
          @click="setStatus(value)"
        >
          {{ label }}<span class="n">{{ data?.counts?.[key] ?? 0 }}</span>
        </button>
      </div>
      <div class="bar-right">
        <el-select v-model="query.kind" size="small" style="width: 136px" @change="onKindChange">
          <el-option v-for="[val, label] in KINDS" :key="val" :label="label" :value="val" />
        </el-select>
        <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
      </div>
    </div>

    <div v-if="loadError" class="error">{{ loadError }}</div>
    <el-table v-else v-loading="loading" :data="data?.items || []" size="small" empty-text="暂无同步记录：开启身份与权限同步后，发生顾客升 VIP、打手调级或员工停用时会记录在这里">
      <el-table-column label="触发时间" width="152">
        <template #default="{ row }">{{ time(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="类型" width="102">
        <template #default="{ row }">
          <span :class="['pill', KIND_META[row.kind]?.tone]">{{ KIND_META[row.kind]?.text || row.kind }}</span>
        </template>
      </el-table-column>
      <el-table-column label="对象 / KOOK 账号" min-width="170">
        <template #default="{ row }">
          <div class="who">
            <span><b>{{ row.subjectName || row.subjectId }}</b><span v-if="row.nickname && row.nickname !== row.subjectName" class="muted small">（{{ row.nickname }}）</span></span>
            <span v-if="row.userId" class="muted small mono">KOOK {{ row.userId }}<template v-if="account(row)"> · {{ account(row) }}</template></span>
            <span v-else class="muted small">未记录 KOOK ID</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="变更内容" min-width="210">
        <template #default="{ row }">
          <span class="small">{{ row.summary || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <span :class="['pill', STATUS[row.status]?.tone]">{{ STATUS[row.status]?.text || row.status }}</span>
        </template>
      </el-table-column>
      <el-table-column label="完成时间" width="152">
        <template #default="{ row }">{{ time(row.sentAt) }}</template>
      </el-table-column>
      <el-table-column label="说明" min-width="180">
        <template #default="{ row }">
          <span v-if="row.lastError" class="small">{{ row.lastError }}</span>
          <span v-else-if="row.attempts > 1" class="muted small">重试 {{ row.attempts - 1 }} 次后完成</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
    </el-table>

    <div class="foot">
      <span class="muted small">「发送测试贺卡」不写入此记录。失败任务修复权限后可在设置页顶部点击「重试」。</span>
      <el-pagination
        v-if="(data?.total || 0) > query.pageSize"
        small
        layout="prev, pager, next"
        :total="data.total"
        :page-size="query.pageSize"
        :current-page="query.page"
        @current-change="setPage"
      />
    </div>
  </el-dialog>
</template>

<style scoped>
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.bar-right { display: flex; align-items: center; gap: 8px; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
  border: 1px solid var(--line, #e5e6eb); background: #fff; color: var(--text-2, #4e5969); font-size: 13px; cursor: pointer;
}
.chip:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.chip.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.chip .n { font-size: 12px; opacity: .75; }
.who { display: flex; flex-direction: column; line-height: 1.45; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.small { font-size: 12px; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.error { color: var(--el-color-danger); padding: 24px 0; text-align: center; }
</style>
