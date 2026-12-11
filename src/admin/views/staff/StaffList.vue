<script setup>
// 员工：管理员看全部员工和近 30 天业绩，可以停用 / 启用；客服只看打手（派单参考）
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ROLE_TEXT } from '@/constants/staff'
import { staffApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { ago, yuan } from '../../utils/fmt'

const auth = useAuthStore()
const admin = useAdminStore()
const isAdmin = computed(() => auth.role === 'admin')

const rows = ref([])
const loading = ref(false)
const role = ref('all')

async function load() {
  loading.value = true
  try {
    rows.value = await staffApi.list()
  } finally {
    loading.value = false
  }
}
onMounted(load)

const ORDER = { admin: 0, cs: 1, booster: 2 }
const shown = computed(() =>
  rows.value.filter((r) => role.value === 'all' || r.role === role.value).sort((a, b) => ORDER[a.role] - ORDER[b.role] || a.id.localeCompare(b.id, 'en', { numeric: true })),
)
const ROLE_TAG = { admin: 'danger', cs: 'primary', booster: 'success' }

async function toggle(r) {
  const disable = r.status === 'active'
  const tip = disable
    ? `停用后 ${r.name} 马上退出登录、不能再登录${r.role === 'booster' ? '；他手上待接单、进行中的单会退回「待派单」' : ''}。`
    : `启用后 ${r.name} 可以重新登录。`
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
      <el-radio-group v-if="isAdmin" v-model="role">
        <el-radio-button value="all">全部</el-radio-button>
        <el-radio-button value="cs">客服</el-radio-button>
        <el-radio-button value="booster">打手</el-radio-button>
      </el-radio-group>
      <span class="muted">{{ isAdmin ? '近 30 天业绩按完成 / 操作时间统计。演示版：新增、编辑员工和重置密码下一轮再做。' : '派单时参考：在线状态、手上单数、擅长游戏。' }}</span>
    </div>

    <el-table v-loading="loading" :data="shown" row-key="id">
      <el-table-column label="员工" min-width="150">
        <template #default="{ row }">
          <div class="who">
            <b>{{ row.name }}</b>
            <span v-if="isAdmin" class="muted small">{{ row.username }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="角色" width="90">
        <template #default="{ row }">
          <el-tag size="small" effect="plain" :type="ROLE_TAG[row.role]">{{ ROLE_TEXT[row.role] }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="接单状态" width="130">
        <template #default="{ row }">
          <template v-if="row.role === 'booster'">
            <span class="dot" :class="{ on: row.online }" />{{ row.online ? '接单中' : '休息' }}
            <span class="muted small" :class="{ full: row.active >= row.maxActive }"> · {{ row.active }}/{{ row.maxActive }}</span>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column label="擅长游戏 / 联系方式" min-width="220">
        <template #default="{ row }">
          <template v-if="row.role === 'booster'">
            <span v-for="g in row.gameNames" :key="g" class="game">{{ g }}</span>
          </template>
          <span v-else class="muted">{{ row.contact || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="近 30 天" min-width="260">
        <template #default="{ row }">
          <template v-if="!isAdmin">完成 {{ row.done30 }} 单</template>
          <template v-else-if="row.role === 'booster'">
            完成 <b>{{ row.perf30.done }}</b> 单 · 收入 <b class="money">{{ yuan(row.perf30.income) }}</b>
            <div class="muted small">拒单 {{ row.perf30.declines }} · 退单 {{ row.perf30.giveups }} · 平均用时 {{ row.perf30.avgMinutes ? `${row.perf30.avgMinutes} 分钟` : '—' }}</div>
          </template>
          <template v-else-if="row.role === 'cs'">派单 <b>{{ row.perf30.dispatches }}</b> 次 · 确认完成 <b>{{ row.perf30.confirms }}</b> 单</template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="最近登录" width="110">
        <template #default="{ row }">
          <span class="muted small">{{ row.lastLoginAt ? ago(row.lastLoginAt) : '没登录过' }}</span>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="账号" width="120" align="right">
        <template #default="{ row }">
          <el-tag v-if="row.status !== 'active'" size="small" type="info">已停用</el-tag>
          <el-button v-if="row.username !== auth.username" link :type="row.status === 'active' ? 'danger' : 'primary'" @click="toggle(row)">
            {{ row.status === 'active' ? '停用' : '启用' }}
          </el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<style scoped>
.toolbar {
  gap: 16px;
  margin-bottom: 12px;
}
.toolbar .muted {
  font-size: 13px;
}
.who {
  display: flex;
  gap: 8px;
  align-items: baseline;
}
.small {
  font-size: 12px;
}
.dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  vertical-align: 1px;
  background: #c9cdd4;
  border-radius: 50%;
}
.dot.on {
  background: #00b42a;
}
.full {
  font-weight: 600;
  color: #f53f3f;
}
.game {
  display: inline-block;
  padding: 0 6px;
  margin: 1px 4px 1px 0;
  font-size: 12px;
  line-height: 20px;
  color: var(--text-2);
  background: #f2f3f5;
  border-radius: 3px;
}
</style>
