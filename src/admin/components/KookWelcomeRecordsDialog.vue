<script setup>
// 新人进服欢迎私信记录（仅管理员，本机真实版）。只列真实进服的新人，「发送欢迎测试私信」不在这里。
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
  sent: { text: '已发', tone: 'good' },
  pending: { text: '待发', tone: 'accent' },
  blocked: { text: '拒收', tone: 'warn' },
  failed: { text: '失败', tone: 'bad' },
  skipped: { text: '跳过', tone: '' },
}
const FILTERS = [['', '全部', 'all'], ['sent', '已发', 'sent'], ['blocked', '拒收', 'blocked'], ['failed', '失败', 'failed'], ['skipped', '跳过', 'skipped'], ['pending', '待发', 'pending']]

const query = reactive({ status: '', page: 1, pageSize: 20 })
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
    const res = await kookApi.welcomeRecords({ ...query })
    if (mine === seq) data.value = res
  } catch (err) {
    if (mine === seq) loadError.value = err?.message || '读取欢迎私信记录失败'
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

function setPage(page) {
  query.page = page
  load()
}

watch(() => props.modelValue, (open) => {
  if (!open) return
  query.status = ''
  query.page = 1
  load()
})
</script>

<template>
  <el-dialog v-model="visible" title="新人欢迎私信记录" width="min(900px, 94vw)" append-to-body destroy-on-close>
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
      <el-button size="small" :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
    </div>

    <div v-if="loadError" class="error">{{ loadError }}</div>
    <el-table v-else v-loading="loading" :data="data?.items || []" size="small" empty-text="暂无记录：开启欢迎私信后，有新人进服才会出现">
      <el-table-column label="进服时间" width="160">
        <template #default="{ row }">{{ time(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="KOOK 成员" min-width="200">
        <template #default="{ row }">
          <div v-if="row.nickname" class="who">
            <span>{{ row.nickname }}</span>
            <span class="muted small">{{ account(row) }}</span>
          </div>
          <span v-else class="muted">未能读取昵称</span>
        </template>
      </el-table-column>
      <el-table-column label="KOOK 用户 ID" width="130">
        <template #default="{ row }"><span class="mono">{{ row.userId }}</span></template>
      </el-table-column>
      <el-table-column label="状态" width="76">
        <template #default="{ row }">
          <span :class="['pill', STATUS[row.status]?.tone]">{{ STATUS[row.status]?.text || row.status }}</span>
        </template>
      </el-table-column>
      <el-table-column label="发送时间" width="160">
        <template #default="{ row }">{{ time(row.sentAt) }}</template>
      </el-table-column>
      <el-table-column label="说明" min-width="180">
        <template #default="{ row }">
          <span v-if="row.lastError" class="small">{{ row.lastError }}</span>
          <span v-else-if="row.attempts > 1" class="muted small">重试 {{ row.attempts - 1 }} 次后送达</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
    </el-table>

    <div class="foot">
      <span class="muted small">只列真实进服的新人，「发送欢迎测试私信」不计入。同一人在同一服务器只发一次。</span>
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
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px;
  border: 1px solid var(--line, #e5e6eb); background: #fff; color: var(--text-2, #4e5969); font-size: 13px; cursor: pointer;
}
.chip:hover { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.chip.on { border-color: var(--el-color-primary); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
.chip .n { font-size: 12px; opacity: .75; }
.who { display: flex; flex-direction: column; line-height: 1.4; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.small { font-size: 12px; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; flex-wrap: wrap; }
.error { color: var(--el-color-danger); padding: 24px 0; text-align: center; }
</style>
