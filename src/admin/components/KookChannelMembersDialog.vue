<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { kookApi, staffApi } from '../api'
import { useAdminStore } from '../stores/admin'
import RankTag from './RankTag.vue'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  channelId: { type: String, default: '' },
  channelName: { type: String, default: '' },
  kind: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'updated'])

const admin = useAdminStore()
const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
})

const loading = ref(false)
// 操作后的静默刷新：不盖遮罩，只让被操作那一行的按钮和「刷新成员」按钮转圈。
const syncing = ref(false)
let loadSeq = 0
const actingUserId = ref('')
const savingStaffId = ref('')
const activeTab = ref('members')
const data = ref(null)
const loadError = ref('')
const addUserId = ref('')
const memberKeyword = ref('')
const staffKeyword = ref('')
const staffFilter = ref('all')

const kindTitle = computed(() => (props.kind === 'cs' ? '客服频道' : props.kind === 'booster' ? '打手频道' : 'KOOK 频道'))
const staffTabLabel = computed(() => (props.kind === 'cs' ? '客服与管理员' : props.kind === 'booster' ? '打手' : '员工'))
const displayChannelName = computed(() => data.value?.channel?.name || props.channelName || '未命名频道')

const SOURCE_META = {
  user: { text: '个人授权', tone: 'good' },
  role: { text: '角色权限', tone: 'accent' },
  owner: { text: '服务器管理员', tone: '' },
  admin: { text: '服务器管理员', tone: '' },
  everyone: { text: '公开频道', tone: '' },
  user_deny: { text: '已禁止查看', tone: 'bad' },
}

const allGuildMembers = computed(() => {
  if (!data.value) return []
  return [
    ...(data.value.channelMembers || []),
    ...(data.value.deniedMembers || []),
    ...(data.value.otherMembers || []),
  ]
})

const addCandidates = computed(() => {
  if (!data.value) return []
  return [...(data.value.otherMembers || []), ...(data.value.deniedMembers || [])]
})

const visibleRoleNames = computed(() =>
  (data.value?.roleOverwrites || [])
    .filter((r) => r.allowView)
    .map((r) => r.roleName),
)

const filteredChannelRows = computed(() => {
  if (!data.value) return []
  const list = [...(data.value.channelMembers || []), ...(data.value.deniedMembers || [])]
  const q = memberKeyword.value.trim().toLowerCase()
  if (!q) return list
  return list.filter((m) =>
    [m.nickname, m.username, m.id, m.staff?.name || '', ...(m.roleNames || [])]
      .some((v) => String(v || '').toLowerCase().includes(q)),
  )
})

const filteredStaffRows = computed(() => {
  const list = data.value?.staff || []
  const q = staffKeyword.value.trim().toLowerCase()
  return list.filter((s) => {
    if (staffFilter.value === 'unlinked' && s.kookId) return false
    if (staffFilter.value === 'notInChannel' && (!s.kookId || s.inChannel)) return false
    if (staffFilter.value === 'ready' && !s.inChannel) return false
    if (!q) return true
    return [s.name, s.roleText, s.kookId, s.member?.nickname || '', s.member?.username || '']
      .some((v) => String(v || '').toLowerCase().includes(q))
  })
})

function memberLabel(m) {
  const tag = m.username ? `${m.username}#${m.identifyNum}` : m.id
  return `${m.nickname}（${tag}）`
}

async function load(refresh = false, { quiet = false } = {}) {
  if (!props.channelId) return
  // 连续操作时只采用最后一次请求的结果，避免旧结果覆盖新结果。
  const seq = ++loadSeq
  const busy = quiet && data.value ? syncing : loading
  busy.value = true
  if (busy === loading) loadError.value = ''
  try {
    const res = await kookApi.channelMembers(props.channelId, props.kind, refresh)
    if (seq !== loadSeq) return
    data.value = res
    loadError.value = ''
    if (res?.channel?.id && res?.channel?.name) {
      emit('updated', { id: res.channel.id, name: res.channel.name, isPrivate: res.channel.isPrivate })
    }
  } catch (err) {
    if (seq !== loadSeq) return
    if (busy === syncing) ElMessage.warning('成员列表刷新失败，可点「刷新成员」重试')
    else loadError.value = err?.message || '读取频道成员失败'
  } finally {
    busy.value = false
  }
}

watch(
  () => [props.modelValue, props.channelId, props.kind],
  ([open]) => {
    if (!open) return
    activeTab.value = 'members'
    addUserId.value = ''
    memberKeyword.value = ''
    staffKeyword.value = ''
    staffFilter.value = 'all'
    load(false)
  },
)

async function changeUserPermission(userId, action, { confirmTitle = '', confirmText = '', successText = '' } = {}) {
  if (!userId) return
  if (confirmText) {
    const ok = await ElMessageBox.confirm(confirmText, confirmTitle || '确认操作', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      type: 'warning',
    }).then(() => true).catch(() => false)
    if (!ok) return
  }
  actingUserId.value = userId
  try {
    await kookApi.updateChannelUser({ channelId: props.channelId, userId, action })
    if (action === 'allow' && addUserId.value === userId) addUserId.value = ''
    ElMessage.success(successText || '频道成员权限已更新')
    await load(false, { quiet: true })
  } catch {
    // 请求层已提示错误
  } finally {
    actingUserId.value = ''
  }
}

async function onBindStaff(row, val) {
  const next = String(val ?? '').trim()
  if (next === String(row.kookId || '')) return
  if (next && !/^\d{1,20}$/.test(next)) {
    ElMessage.warning('KOOK 用户 ID 应为 1 ~ 20 位数字')
    return
  }
  savingStaffId.value = row.id
  try {
    await staffApi.setKook(row.id, next)
    ElMessage.success(next ? `已为「${row.name}」绑定 KOOK 账号` : `已解除「${row.name}」的 KOOK 绑定`)
    admin.changed()
    await load(false, { quiet: true })
  } catch {
    // 请求层已提示错误
  } finally {
    savingStaffId.value = ''
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="`${kindTitle} · KOOK 人员管理`"
    width="880px"
    destroy-on-close
    class="channel-members-dialog"
  >
    <div class="head-bar">
      <div class="head-info">
        <span class="channel-title"># {{ displayChannelName }}</span>
        <code class="channel-id">ID: {{ channelId }}</code>
        <span v-if="data?.channel" class="pill" :class="data.channel.isPrivate ? 'accent' : ''">
          {{ data.channel.isPrivate ? '私密频道' : '公开频道' }}
        </span>
        <span v-if="data?.channel?.guildName" class="muted small">服务器：{{ data.channel.guildName }}</span>
      </div>
      <el-button size="small" :icon="Refresh" :loading="loading || syncing" @click="load(true)">刷新成员</el-button>
    </div>

    <div v-if="loadError" class="error-box">{{ loadError }}</div>

    <div v-loading="loading" class="body-wrap">
      <template v-if="data">
        <div class="chips">
          <div class="chip"><span class="muted">频道内成员</span><b>{{ data.counts.inChannel }}</b></div>
          <div class="chip"><span class="muted">已绑定员工</span><b>{{ data.counts.staffBound }} / {{ data.counts.staffTotal }}</b></div>
          <div class="chip"><span class="muted">已在频道员工</span><b>{{ data.counts.staffInChannel }} / {{ data.counts.staffTotal }}</b></div>
          <div v-if="data.counts.denied > 0" class="chip warn-chip"><span class="muted">已禁止查看</span><b>{{ data.counts.denied }}</b></div>
        </div>

        <div v-if="visibleRoleNames.length" class="role-tip muted small">
          当前按服务器角色可见：{{ visibleRoleNames.join('、') }}
        </div>

        <el-tabs v-model="activeTab" class="tabs">
          <el-tab-pane :label="`频道成员权限（${data.counts.inChannel}）`" name="members">
            <div class="toolbar">
              <div class="add-row">
                <el-select
                  v-model="addUserId"
                  filterable
                  clearable
                  placeholder="搜索服务器成员，加入此频道（按昵称 / ID）"
                  style="width: 340px"
                  no-data-text="没有可添加的服务器成员"
                >
                  <el-option v-for="m in addCandidates" :key="m.id" :label="memberLabel(m)" :value="m.id">
                    <div class="opt-row">
                      <span>{{ memberLabel(m) }}</span>
                      <span v-if="m.staff" class="opt-staff">{{ m.staff.name }}（{{ m.staff.roleText }}）</span>
                    </div>
                  </el-option>
                </el-select>
                <el-button
                  type="primary"
                  :disabled="!addUserId"
                  :loading="Boolean(addUserId && actingUserId === addUserId)"
                  @click="changeUserPermission(addUserId, 'allow', { successText: '已将成员加入该频道' })"
                >
                  加入频道
                </el-button>
              </div>
              <el-input
                v-model="memberKeyword"
                clearable
                placeholder="筛选频道内成员 / 员工"
                style="width: 220px"
              />
            </div>

            <el-table :data="filteredChannelRows" row-key="id" size="small" max-height="380" empty-text="没有匹配的频道成员">
              <el-table-column label="KOOK 用户" min-width="230">
                <template #default="{ row }">
                  <div class="user-main">
                    <b>{{ row.nickname }}</b>
                    <span v-if="row.username" class="muted small">{{ row.username }}#{{ row.identifyNum }}</span>
                  </div>
                  <div class="muted small">
                    ID: {{ row.id }}
                    <template v-if="row.roleNames.length"> · {{ row.roleNames.join(' / ') }}</template>
                  </div>
                </template>
              </el-table-column>

              <el-table-column label="本店员工" min-width="170">
                <template #default="{ row }">
                  <template v-if="row.staff">
                    <span class="staff-name">{{ row.staff.name }}</span>
                    <span class="muted small ml-4">{{ row.staff.roleText }}</span>
                    <RankTag v-if="row.staff.role === 'booster'" :rank="row.staff.rank" size="small" class="ml-4" />
                  </template>
                  <span v-else class="muted small">未绑定本店员工</span>
                </template>
              </el-table-column>

              <el-table-column label="进频道方式" width="130">
                <template #default="{ row }">
                  <span class="pill" :class="SOURCE_META[row.source]?.tone || ''">
                    {{ SOURCE_META[row.source]?.text || '可查看' }}
                  </span>
                </template>
              </el-table-column>

              <el-table-column label="操作" width="170" align="right">
                <template #default="{ row }">
                  <template v-if="row.source === 'user'">
                    <el-button
                      link
                      type="danger"
                      size="small"
                      :loading="actingUserId === row.id"
                      @click="changeUserPermission(row.id, 'remove', {
                        confirmTitle: '移出频道',
                        confirmText: `确认清除「${row.nickname}」在该频道的个人授权？若是私密频道，移除后对方将看不到此频道。`,
                        successText: `已将「${row.nickname}」移出频道`,
                      })"
                    >
                      移出频道
                    </el-button>
                  </template>
                  <template v-else-if="row.source === 'role' || row.source === 'everyone'">
                    <el-button
                      link
                      type="warning"
                      size="small"
                      :loading="actingUserId === row.id"
                      @click="changeUserPermission(row.id, 'deny', {
                        confirmTitle: '禁止查看频道',
                        confirmText: `「${row.nickname}」目前通过${row.source === 'role' ? '服务器角色' : '公开频道权限'}可以看到该频道。确认单独禁止他查看该频道吗？`,
                        successText: `已禁止「${row.nickname}」查看该频道`,
                      })"
                    >
                      禁止查看
                    </el-button>
                  </template>
                  <template v-else-if="row.source === 'user_deny'">
                    <el-button
                      link
                      type="primary"
                      size="small"
                      :loading="actingUserId === row.id"
                      @click="changeUserPermission(row.id, 'allow', { successText: `已允许「${row.nickname}」进入频道` })"
                    >
                      允许进入
                    </el-button>
                    <el-button
                      link
                      size="small"
                      :loading="actingUserId === row.id"
                      @click="changeUserPermission(row.id, 'remove', { successText: `已清除「${row.nickname}」的个人权限覆盖` })"
                    >
                      清除禁止
                    </el-button>
                  </template>
                  <span v-else class="muted small">服务器管理员</span>
                </template>
              </el-table-column>
            </el-table>

            <div class="foot-tip muted small">
              说明：「加入频道 / 移出频道」调整的是该用户的个人频道权限（对私密频道立即生效）；通过服务器角色继承进入的成员需点击「禁止查看」或到 KOOK 服务器调整角色权限。
            </div>
          </el-tab-pane>

          <el-tab-pane :label="`店内员工绑定 · ${staffTabLabel}（${data.counts.staffTotal}）`" name="staff">
            <div class="toolbar">
              <el-radio-group v-model="staffFilter" size="small">
                <el-radio-button value="all">全部</el-radio-button>
                <el-radio-button value="unlinked">未绑定</el-radio-button>
                <el-radio-button value="notInChannel">未进频道</el-radio-button>
                <el-radio-button value="ready">已就绪</el-radio-button>
              </el-radio-group>
              <el-input
                v-model="staffKeyword"
                clearable
                placeholder="筛选员工姓名或 KOOK"
                style="width: 220px"
              />
            </div>

            <el-table :data="filteredStaffRows" row-key="id" size="small" max-height="380" empty-text="没有匹配的在职员工">
              <el-table-column label="员工" min-width="150">
                <template #default="{ row }">
                  <span class="staff-name">{{ row.name }}</span>
                  <span class="muted small ml-4">{{ row.roleText }}</span>
                  <RankTag v-if="row.role === 'booster'" :rank="row.rank" size="small" class="ml-4" />
                </template>
              </el-table-column>

              <el-table-column label="绑定 KOOK 账号" min-width="270">
                <template #default="{ row }">
                  <el-select
                    :model-value="row.kookId || ''"
                    filterable
                    allow-create
                    default-first-option
                    clearable
                    size="small"
                    style="width: 250px"
                    placeholder="选择 KOOK 成员或输入数字 ID"
                    :disabled="savingStaffId === row.id"
                    @change="(val) => onBindStaff(row, val)"
                  >
                    <el-option
                      v-if="row.kookId && !allGuildMembers.some((m) => m.id === row.kookId)"
                      :label="`KOOK ID ${row.kookId}（不在当前服务器）`"
                      :value="row.kookId"
                    />
                    <el-option
                      v-for="m in allGuildMembers"
                      :key="m.id"
                      :label="memberLabel(m)"
                      :value="m.id"
                    >
                      <div class="opt-row">
                        <span>{{ memberLabel(m) }}</span>
                        <span v-if="m.staff && m.staff.id !== row.id" class="opt-warn">已绑：{{ m.staff.name }}</span>
                      </div>
                    </el-option>
                  </el-select>
                </template>
              </el-table-column>

              <el-table-column label="频道状态" width="130">
                <template #default="{ row }">
                  <span v-if="row.inChannel" class="pill good">已在频道</span>
                  <span v-else-if="row.access === 'unlinked'" class="pill">未绑定 KOOK</span>
                  <span v-else-if="row.access === 'away'" class="pill warn">不在本服务器</span>
                  <span v-else-if="row.access === 'denied'" class="pill bad">已被禁止</span>
                  <span v-else class="pill warn">未在频道</span>
                </template>
              </el-table-column>

              <el-table-column label="快捷操作" width="120" align="right">
                <template #default="{ row }">
                  <el-button
                    v-if="row.access === 'none'"
                    link
                    type="primary"
                    size="small"
                    :loading="actingUserId === row.kookId"
                    @click="changeUserPermission(row.kookId, 'allow', { successText: `已将「${row.name}」拉进频道` })"
                  >
                    拉进频道
                  </el-button>
                  <el-button
                    v-else-if="row.access === 'denied'"
                    link
                    type="primary"
                    size="small"
                    :loading="actingUserId === row.kookId"
                    @click="changeUserPermission(row.kookId, 'allow', { successText: `已恢复「${row.name}」的频道权限` })"
                  >
                    允许进入
                  </el-button>
                  <span v-else class="muted small">
                    {{ row.inChannel ? '已就绪' : row.access === 'unlinked' ? '请先绑定' : '需核对服务器' }}
                  </span>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
      </template>
      <div v-else-if="!loading && !loadError" class="empty muted">正在等待频道成员数据…</div>
    </div>
  </el-dialog>
</template>

<style scoped>
.head-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line-soft, #ebeef5);
}
.head-info {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.channel-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-1);
}
.channel-id {
  padding: 2px 6px;
  font-size: 12px;
  background: var(--fill, #f5f7fa);
  border-radius: 4px;
  color: var(--text-2);
}
.error-box {
  margin-top: 12px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--bad, #f53f3f);
  background: var(--bad-tint, #fff1f0);
  border-radius: 6px;
}
.body-wrap {
  min-height: 220px;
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
  min-width: 110px;
  padding: 8px 12px;
  font-size: 12px;
  background: var(--fill, #f7f8fa);
  border-radius: 8px;
}
.chip b {
  font-size: 17px;
  font-weight: 650;
}
.warn-chip {
  background: var(--bad-tint, #fff1f0);
}
.warn-chip b {
  color: var(--bad, #f53f3f);
}
.role-tip {
  margin-top: 8px;
}
.tabs {
  margin-top: 10px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.add-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.opt-row {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
}
.opt-staff {
  font-size: 12px;
  color: var(--brand, #165dff);
}
.opt-warn {
  font-size: 12px;
  color: var(--warn, #ff7d00);
}
.user-main {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: baseline;
}
.staff-name {
  font-weight: 600;
}
.ml-4 {
  margin-left: 4px;
}
.small {
  font-size: 12px;
}
.foot-tip {
  margin-top: 10px;
  line-height: 1.6;
}
.empty {
  padding: 40px 20px;
  text-align: center;
}
</style>
