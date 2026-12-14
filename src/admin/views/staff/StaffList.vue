<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search } from '@element-plus/icons-vue'
import BoosterAvatar from '@/components/BoosterAvatar.vue'
import BoosterEditor from './BoosterEditor.vue'
import { boosterRankOrder, ROLE_TEXT } from '@/constants/staff'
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
const keyword = ref('')
const editing = ref(null)
let revision = 0

async function load() {
  const id = ++revision
  loading.value = true
  try {
    const data = await staffApi.list()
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
onMounted(() => {
  load()
  window.addEventListener('storage', refresh)
})
onUnmounted(() => window.removeEventListener('storage', refresh))

function saved() {
  if (role.value !== 'all') role.value = 'booster'
  keyword.value = ''
  load()
  admin.changed()
}

// 新打手默认只有商城资料。需要使用打手工作台时，由管理员单独设置第一次登录的密码。
async function enableLogin(row) {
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

const ORDER = { admin: 0, cs: 1, booster: 2 }
const shown = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return rows.value
    .filter((r) => (role.value === 'all' || r.role === role.value) && r.name.toLowerCase().includes(term))
    .sort((a, b) => ORDER[a.role] - ORDER[b.role] || boosterRankOrder(a.rank) - boosterRankOrder(b.rank) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }))
})
const ROLE_TAG = { admin: 'danger', cs: 'primary', booster: 'success' }

async function toggle(r) {
  const disable = r.status === 'active'
  const tip = disable
    ? `停用后 ${r.name} 马上退出登录、不能再登录${r.role === 'booster' ? '；他手上待接单、进行中的单会退回「待派单」' : ''}。`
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
      <el-radio-group v-if="isAdmin" v-model="role">
        <el-radio-button value="all">全部</el-radio-button>
        <el-radio-button value="cs">客服</el-radio-button>
        <el-radio-button value="booster">打手</el-radio-button>
      </el-radio-group>
      <el-input v-model="keyword" clearable placeholder="搜索昵称" :prefix-icon="Search" style="width: 200px" />
      <span class="spacer" />
      <el-button type="primary" :icon="Plus" @click="editing = {}">新增打手</el-button>
    </div>

    <el-table v-loading="loading" :data="shown" row-key="id">
      <el-table-column :label="isAdmin ? '员工与打手' : '打手资料'" min-width="182">
        <template #default="{ row }">
          <div class="who">
            <div v-if="row.role === 'booster'" class="portrait">
              <BoosterAvatar :id="row.id" :name="row.name" :avatar="row.avatar" />
            </div>
            <div class="person">
              <b>{{ row.name }}</b>
              <div v-if="row.role === 'booster'" class="small meta">
                {{ [row.gender === 'male' ? '男神' : row.gender === 'female' ? '女神' : '', row.rank].filter(Boolean).join(' · ') }}
              </div>
              <div v-if="isAdmin" class="muted small">{{ row.username }}</div>
            </div>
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
      <el-table-column :label="isAdmin ? '擅长专区 / 联系方式' : '擅长专区与介绍'" min-width="195">
        <template #default="{ row }">
          <template v-if="row.role === 'booster'">
            <span v-for="g in row.gameNames" :key="g" class="game">{{ g }}</span>
            <div v-if="row.bio" class="small ellipsis meta" :title="row.bio">{{ row.bio }}</div>
          </template>
          <span v-else class="muted">{{ row.contact || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="近 30 天" :min-width="isAdmin ? 200 : 110">
        <template #default="{ row }">
          <template v-if="!isAdmin">完成 {{ row.done30 }} 单</template>
          <template v-else-if="row.role === 'booster'">
            完成 <b>{{ row.perf30.done }}</b> 单 · 收入 <b class="money">{{ yuan(row.perf30.income) }}</b>
            <div class="muted small">拒单 {{ row.perf30.declines }} · 退单 {{ row.perf30.giveups }} · 平均用时 {{ row.perf30.avgMinutes ? `${row.perf30.avgMinutes} 分钟` : '—' }}</div>
          </template>
          <template v-else-if="row.role === 'cs' || row.role === 'admin'">
            派单 <b>{{ row.perf30.dispatches }}</b> 次
            <template v-if="row.role === 'admin'"> · 审核通过 <b>{{ row.perf30.confirms }}</b> 单</template>
          </template>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column v-if="isAdmin" label="最近登录" width="110">
        <template #default="{ row }">
          <span class="muted small">{{ row.lastLoginAt ? ago(row.lastLoginAt) : '没登录过' }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" fixed="right" :width="isAdmin ? 154 : 114" align="right">
        <template #default="{ row }">
          <div class="actions">
            <el-button v-if="row.role === 'booster'" link type="primary" @click="editing = row">编辑资料</el-button>
            <template v-if="isAdmin">
              <el-button v-if="row.username !== auth.username" link :type="row.status === 'active' ? 'danger' : 'primary'" @click="toggle(row)">
                {{ row.status === 'active' ? '停用' : '启用' }}
              </el-button>
              <el-button v-if="row.role === 'booster' && !row.hasLogin && row.status === 'active'" link type="primary" @click="enableLogin(row)">开通登录</el-button>
              <el-tag v-if="row.status !== 'active'" size="small" type="info">已停用</el-tag>
            </template>
          </div>
        </template>
      </el-table-column>
    </el-table>
    <BoosterEditor v-if="editing" :record="editing" @close="editing = null" @saved="saved" />
  </div>
</template>

<style scoped>
.toolbar {
  gap: 16px;
  margin-bottom: 12px;
}
.who {
  display: flex;
  gap: 10px;
  align-items: center;
}
.portrait { flex: none; width: 46px; height: 46px; border-radius: 10px; overflow: hidden; }
.person { min-width: 0; overflow-wrap: anywhere; line-height: 1.5; }
.meta { color: var(--text-2); }
.actions { display: flex; justify-content: flex-end; gap: 6px 12px; flex-wrap: wrap; }
.actions .el-button { margin: 0; }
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
