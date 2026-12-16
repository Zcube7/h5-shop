<script setup>
// 派单 / 改派弹窗：上面是订单信息（含仅客服可见的联系方式），下面选打手、写派单备注
import { computed, h, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Check, Search } from '@element-plus/icons-vue'
import { REAL_BACKEND } from '@/config'
import { businessFields, dispatchableStaff } from '../../utils/serviceFields'
import { FORM_VISIBLE_TEXT } from '@/constants/order'
import { boosterRankOrder } from '@/constants/staff'
import { formatOrderOption } from '@/utils/format'
import { matchesBoosterName, preferredBoostersOf } from '@/utils/orderBoosters'
import { staffApi, workApi } from '../../api'
import { dateTime, yuan } from '../../utils/fmt'
import { hallSizeOf } from '../../utils/hallLink'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** 订单（管理员 / 客服视图） */
  order: { type: Object, default: null },
  /** 派单台复用实时打手名单，订单详情单独获取。 */
  roster: { type: Array, default: null },
})
const emit = defineEmits(['update:modelValue', 'done'])

const open = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
})

const staffList = ref([])
const keyword = ref('')
// 搜索只影响候选表格，已选标签、可派状态和提交名单始终按完整列表计算。
const filteredBoosters = computed(() => boosters.value.filter((b) => matchesBoosterName(b.name, keyword.value)))
const loading = ref(false)
const busy = ref(false)
const picked = ref([])
const note = ref('')

const redispatch = computed(() => props.order?.status === 'assigned')
const categoryId = computed(() => props.order?.goods.categoryId)
const preferences = computed(() => preferredBoostersOf(props.order))
const hallGroups = computed(() => props.order?.hallGroups || [])
const fixedMembers = computed(() => props.order?.buyer?.vipFamily?.members || [])
const showAllMembers = ref(false)
const compareRank = (a, b) => boosterRankOrder(a.rank) - boosterRankOrder(b.rank)
const currentIds = computed(() => {
  const o = props.order
  if (!redispatch.value) return []
  if (o.boosterIds?.length) return o.boosterIds
  if (o.boosters?.length) return o.boosters.map((b) => b.id)
  return o.boosterId ? [o.boosterId] : []
})
const chosen = computed(() => picked.value.map((id) => boosters.value.find((b) => b.id === id)).filter(Boolean))
const chosenPair = computed(() => chosen.value.length === 2 && chosen.value[0].partner?.id === chosen.value[1].id)
const unchanged = computed(() => redispatch.value && picked.value.length === currentIds.value.length && currentIds.value.every((id) => picked.value.includes(id)))
const canSubmit = computed(() => !loading.value && !busy.value && chosen.value.length === picked.value.length && chosen.value.length > 0 && chosen.value.length <= 2 && !unchanged.value)

const boosters = computed(() => {
  const list = dispatchableStaff(props.roster ?? staffList.value)
  return list.map((s) => {
    const current = currentIds.value.includes(s.id)
    // 改派保留原打手时，这一单不重复占用接单名额。
    const otherActive = Math.max(0, s.active - Number(current))
    return { ...s, current, otherActive, full: otherActive >= s.maxActive, done30: s.done30 ?? s.perf30?.done ?? 0, fit: s.games.includes(categoryId.value) }
  }).sort((a, b) =>
    Number(b.fit) - Number(a.fit) ||
    Number(b.online) - Number(a.online) ||
    Number(a.full) - Number(b.full) ||
    compareRank(a, b) ||
    a.otherActive / a.maxActive - b.otherActive / b.maxActive,
  )
})

watch(boosters, (list) => {
  if (!open.value || loading.value || !picked.value.length) return
  if (picked.value.some((id) => !list.some((s) => s.id === id))) {
    open.value = false
    ElMessage.info('已选打手不可用，请重新核对人选')
  }
})

// 允许报名人数刷新，但不能让旧的派单操作悄悄变成改派。
const assignment = computed(() => ({
  status: props.order?.status, stateAt: props.order?.stateAt, ids: currentIds.value,
}))
watch(() => open.value && props.order ? JSON.stringify(assignment.value) : '', (next, prev) => {
  if (prev && next && !busy.value) {
    open.value = false
    ElMessage.info('派单信息已变化，请重新核对人选')
  }
})

watch([open, () => props.order?.id], ([visible, orderId], _, onCleanup) => {
  if (!visible || !orderId) return
  const o = props.order
  keyword.value = ''
  showAllMembers.value = false
  picked.value = []
  staffList.value = []
  // 买家留言仅客服可见，不能自动复制到两名打手都会收到的派单备注。
  note.value = redispatch.value ? o.dispatchNote || '' : ''
  function selectInitial() {
    // 首次派单参考买家的意向，改派时保留客服已经安排的实际人选。
    const initial = redispatch.value ? currentIds.value : preferences.value.map((b) => b.id)
    picked.value = [...new Set(initial)].filter((id) => boosters.value.some((b) => b.id === id)).slice(0, 2)
  }
  if (props.roster) return selectInitial()

  // 从订单详情打开时也要跟进绑定和解绑，刷新不重置已选名单、搜索词和备注。
  let revision = 0
  loading.value = true
  async function refresh() {
    const request = ++revision
    try {
      const list = await staffApi.list()
      if (request !== revision) return
      staffList.value = list.filter((s) => s.role === 'booster' && s.status === 'active')
      if (loading.value) selectInitial()
    } catch {
      if (request === revision && loading.value) open.value = false
    } finally {
      if (request === revision) loading.value = false
    }
  }
  function onStorage(e) {
    if (['h5shop:partners', 'h5shop:staff'].includes(e.key)) refresh()
  }
  refresh()
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', refresh)
  const timer = window.setInterval(() => { if (!document.hidden) refresh() }, 15000)
  onCleanup(() => {
    revision++
    window.clearInterval(timer)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', refresh)
  })
})

function toggle(b) {
  if (busy.value || loading.value) return
  const index = picked.value.indexOf(b.id)
  if (index >= 0) picked.value.splice(index, 1)
  else if (picked.value.length < 2) picked.value.push(b.id)
  else ElMessage.warning('最多选择 2 名打手，请先取消一名')
}

function groupSelected(group) {
  return group.members.every((b) => picked.value.includes(b.id))
}

const partialPair = computed(() => hallGroups.value.some((group) =>
  group.members.length === 2 && !groupSelected(group) && group.members.some((b) => picked.value.includes(b.id)),
))

function groupDisabled(group) {
  return busy.value || loading.value ||
    group.members.some((b) => !boosters.value.some((s) => s.id === b.id)) ||
    (group.members.length === 1 && picked.value.length === 2 && !groupSelected(group))
}

function toggleGroup(group) {
  if (groupDisabled(group)) return
  if (group.members.length === 1) return toggle(group.members[0])
  picked.value = groupSelected(group) ? [] : group.members.map((b) => b.id)
}

const rowClass = ({ row }) => picked.value.includes(row.id) ? 'picked' : ''

function warningFor(b) {
  const issues = [
    !b.online && '正在休息',
    b.full && `已有 ${b.otherActive} 单（上限 ${b.maxActive}）`,
    !b.fit && '未将本单玩法列为擅长玩法',
  ].filter(Boolean)
  return issues.length ? `${b.name} · ${issues.join('，')}` : ''
}

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  try {
    const { id: orderId, version } = props.order
    if (REAL_BACKEND && !Number.isSafeInteger(version)) return ElMessage.error('请刷新订单后再派单')
    const expected = assignment.value
    const boosterIds = chosen.value.map((b) => b.id)
    const warnings = chosen.value.map(warningFor).filter(Boolean)
    if (warnings.length) {
      const message = h('div', { style: { overflowWrap: 'anywhere' } }, warnings.map((w) => h('div', w)))
      const ok = await ElMessageBox.confirm(message, '仍要派给已选打手吗？', { confirmButtonText: '继续派单', cancelButtonText: '重新选择', type: 'warning' })
        .then(() => true)
        .catch(() => false)
      if (!ok || !open.value || props.order?.id !== orderId) return
    }
    const o = await workApi.dispatch(orderId, boosterIds, note.value.trim(), expected, version)
    ElMessage.success(`已${redispatch.value ? '改派' : '派单'}给 ${boosterIds.length} 名打手`)
    open.value = false
    emit('done', o)
  } catch (error) {
    /* 已提示；状态变了（409）由调用方刷新 */
    if (error?.code === 409) open.value = false
    emit('done', null)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="open"
    :title="redispatch ? '改派' : '派单'"
    width="min(840px, 96vw)"
    top="3vh"
    append-to-body
    :close-on-click-modal="false"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    class="dispatch-dialog"
  >
    <template v-if="order">
      <div class="info">
        <div class="info-head">
          <b>{{ order.goods.title }}</b>
          <span v-if="order.goods.optionLabel">{{ formatOrderOption(order.goods) }}</span>
          <span class="muted">× {{ order.quantity }} {{ order.goods.unit || '件' }} · 订单金额 {{ yuan(order.amount) }} · 买家 {{ order.buyer.nickname }}</span>
        </div>
        <div class="preferences">
          <span>意向打手</span>
          <span v-if="!preferences.length" class="muted">不指定</span>
          <el-tag v-for="b in preferences" :key="b.id" :title="b.name" effect="plain">
            <span class="name ellipsis">{{ b.name }}</span>
            <span v-if="!loading && !boosters.some((s) => s.id === b.id)">（暂不可派）</span>
          </el-tag>
          <span v-if="preferences.length" class="muted">客服可调整人选</span>
        </div>
        <div v-if="fixedMembers.length" class="fixed-members">
          <div class="family-head">
            <b>VIP 小家庭 · 已固定 {{ fixedMembers.length }} 人</b>
            <span class="muted">仅供参考，本单可另选 1 至 2 人。</span>
            <el-button v-if="fixedMembers.length > 4" link type="primary" size="small" :aria-expanded="showAllMembers" @click="showAllMembers = !showAllMembers">
              {{ showAllMembers ? '收起' : '查看全部' }}
            </el-button>
          </div>
          <div class="family-list">
            <span v-for="b in showAllMembers ? fixedMembers : fixedMembers.slice(0, 4)" :key="b.id">
              {{ b.name }}<span v-if="b.rank">（{{ b.rank }}）</span>
              <el-tag v-if="!b.active" size="small" type="danger">已停用</el-tag>
            </span>
          </div>
        </div>
        <div class="form-grid">
          <div v-for="f in businessFields(order.form)" :key="f.label" class="fv">
            <span class="k">{{ f.label }}</span>
            <span class="v">{{ f.visible === 'serving' ? '••••••（开始服务后打手可见）' : f.value || '—' }}</span>
            <el-tag v-if="f.visible !== 'booster'" size="small" type="info" effect="plain">{{ FORM_VISIBLE_TEXT[f.visible] }}</el-tag>
          </div>
          <div class="fv">
            <span class="k">买家留言</span>
            <span class="v">{{ order.remark || '—' }}</span>
            <el-tag size="small" type="info" effect="plain">仅客服</el-tag>
          </div>
        </div>
      </div>

      <section v-if="order.status === 'dispatching' && (!order.offlineService || order.releasedAt != null)" class="applicants" aria-label="抢单大厅报名">
        <div class="applicants-head">
          <b>大厅需 {{ hallSizeOf(order) }} 人 · 已报名 {{ order.hallCount || 0 }} 人</b>
          <el-tag v-if="preferences.length >= hallSizeOf(order)" size="small" effect="plain">定向通知</el-tag>
          <span class="muted">{{ hallGroups.length ? '单人可分别选，点击固排可替换为整组，再次点击取消。' : '暂无报名，可直接从下方选择打手。' }}</span>
        </div>
        <div v-if="hallGroups.length" class="applicant-list">
          <button
            v-for="group in hallGroups" :key="group.members.map((b) => b.id).join(',')"
            type="button" class="applicant" :aria-pressed="groupSelected(group)" :disabled="groupDisabled(group)"
            :title="group.members.map((b) => b.name).join('、') + ' · ' + dateTime(group.at) + ' 报名'"
            @click="toggleGroup(group)"
          >
            <span class="group-type">{{ group.members.length === 2 ? '固排' : '单人' }}</span>
            <span v-for="b in group.members" :key="b.id" class="group-member">
              <span class="ellipsis">{{ b.name }}</span>
              <small v-if="b.rank">{{ b.rank }}</small>
            </span>
            <el-icon v-if="groupSelected(group)"><Check /></el-icon>
          </button>
        </div>
      </section>

      <div class="selection" aria-live="polite">
        <b>选择打手</b>
        <span class="count">已选 {{ chosen.length }} / 2 人</span>
        <el-tag v-for="b in chosen" :key="b.id" :title="b.name" :closable="!busy" @close="toggle(b)">
          <span class="name ellipsis">{{ b.name }}</span>
        </el-tag>
        <span v-if="chosenPair" class="partner-label">固排搭档</span>
        <span v-if="unchanged" class="muted">请先更换人选</span>
        <el-input
          v-model="keyword"
          class="booster-search"
          size="small"
          clearable
          :disabled="busy"
          :prefix-icon="Search"
          placeholder="搜索打手昵称"
          aria-label="搜索打手昵称"
          maxlength="40"
        />
      </div>
      <div v-if="!redispatch && partialPair" class="pair-warning" role="status">
        已选打手中有固排搭档未选中。可点击上方固排整组选中，或按当前人选派单。
      </div>
      <div class="instructions">
        <span v-if="chosen.length === 2">两人接齐后，由客服点击「开始服务」。任一人可报单，总分成均分，余下的 1 分归首位。</span>
        <span v-else>可选 1 或 2 人。打手全部接单后，由客服点击「开始服务」。</span>
        <span v-if="redispatch">改派后，所有选中的打手都需重新接单。</span>
      </div>
      <el-table v-loading="loading" :data="filteredBoosters" size="small" max-height="240" row-key="id" class="b-table" :row-class-name="rowClass" @row-click="toggle">
        <template #empty>
          <template v-if="!loading && keyword.trim()">
            未找到匹配的打手
            <el-button link type="primary" :disabled="busy" @click="keyword = ''">清除搜索</el-button>
          </template>
          <span v-else-if="!loading">暂无可派打手</span>
        </template>
        <el-table-column width="40">
          <template #default="{ row }">
            <span class="check" @click.stop>
              <el-checkbox
                :model-value="picked.includes(row.id)"
                :disabled="busy || (picked.length >= 2 && !picked.includes(row.id))"
                :aria-label="`选择打手 ${row.name}`"
                @change="toggle(row)"
              />
            </span>
          </template>
        </el-table-column>
        <el-table-column label="打手" width="178">
          <template #default="{ row }">
            <div class="who">
              <span class="dot" :class="{ on: row.online }" />
              <span class="ellipsis" :title="row.name">{{ row.name }}</span>
              <el-tag v-if="fixedMembers.some((b) => b.id === row.id)" size="small" type="warning">小窝成员</el-tag>
              <el-tag v-if="row.current" size="small" effect="plain">当前</el-tag>
            </div>
            <div v-if="row.partner" class="partner-label partner-name" :title="'固排搭档 · ' + row.partner.name">
              <span>固排</span><span class="partner-nick">{{ row.partner.name }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="rank" label="等级" width="76" sortable :sort-method="compareRank" :sort-orders="['ascending', null]">
          <template #default="{ row }">
            <el-tag v-if="row.rank" size="small" type="info" effect="plain">{{ row.rank }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="70">
          <template #default="{ row }"><span :class="row.online ? 'on-text' : 'muted'">{{ row.online ? '接单中' : '休息' }}</span></template>
        </el-table-column>
        <el-table-column :label="redispatch ? '其他单 / 上限' : '手上 / 上限'" width="108" align="center">
          <template #default="{ row }">
            <span :class="{ full: row.full }">{{ row.otherActive }} / {{ row.maxActive }}</span>
          </template>
        </el-table-column>
        <el-table-column label="擅长玩法（高亮匹配本单）" min-width="210">
          <template #default="{ row }">
            <span v-for="(g, i) in row.games" :key="g" class="game" :class="{ hit: g === categoryId }">{{ row.gameNames[i] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="近 30 天完成" width="100" align="right">
          <template #default="{ row }">{{ row.done30 }} 单</template>
        </el-table-column>
      </el-table>

      <div class="sub-title">派单备注 <span class="muted">所选打手都能看到，请确认内容后再派单</span></div>
      <el-input v-model="note" :disabled="busy" type="textarea" :rows="2" maxlength="100" show-word-limit placeholder="例如，买家晚上 10 点后有空" />
    </template>
    <template #footer>
      <el-button :disabled="busy" @click="open = false">取消</el-button>
      <el-button type="primary" :loading="busy" :disabled="!canSubmit" @click="submit">{{ redispatch ? '确认改派' : '确认派单' }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
:global(.el-dialog.dispatch-dialog) {
  display: flex;
  flex-direction: column;
  max-height: 94vh;
  max-height: 94dvh;
  margin-bottom: 3vh;
}
:global(.dispatch-dialog .el-dialog__body) {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.info {
  padding: 12px 14px;
  background: #f7f8fa;
  border-radius: 6px;
}
.info-head {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: baseline;
  margin-bottom: 8px;
  overflow-wrap: anywhere;
}
.preferences {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin-bottom: 8px;
  font-size: 13px;
}
.preferences :deep(.el-tag__content) {
  display: flex;
  align-items: center;
}
.fixed-members {
  padding: 8px 10px;
  margin-bottom: 8px;
  font-size: 13px;
  overflow-wrap: anywhere;
  background: #fff8ea;
  border-radius: 4px;
}
.fixed-members b {
  color: #985909;
}
.family-head, .family-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: center;
}
.family-list {
  max-height: 120px;
  margin-top: 5px;
  overflow-y: auto;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 20px;
}
.fv {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 13px;
}
.fv .k {
  flex: none;
  width: 70px;
  color: var(--text-3);
}
.fv .v {
  min-width: 0;
  word-break: break-all;
}
.applicants {
  margin-top: 12px;
  font-size: 13px;
}
.applicants-head, .applicant-list, .applicant, .group-member {
  display: flex;
  align-items: center;
  gap: 6px;
}
.applicants-head, .applicant-list {
  flex-wrap: wrap;
}
.applicants-head .muted { font-size: 12px; }
.applicant-list {
  max-height: 118px;
  overflow-y: auto;
  margin-top: 7px;
}
.applicant {
  max-width: 100%;
  min-width: 0;
  padding: 6px 8px;
  font: inherit;
  color: var(--el-text-color-primary);
  background: #fff;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  cursor: pointer;
}
.applicant[aria-pressed="true"], .applicant:enabled:hover {
  color: var(--el-color-primary);
  border-color: currentColor;
  background: var(--el-color-primary-light-9);
}
.applicant:disabled { opacity: .55; cursor: not-allowed; }
.applicant:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
.group-type, .group-member small, .applicant .el-icon { flex: none; }
.group-type, .group-member small { font-size: 12px; color: var(--el-text-color-regular); }
.group-member { min-width: 0; font-weight: 600; }
.group-member .ellipsis { max-width: 132px; }
.group-member + .group-member { border-left: 1px solid var(--el-border-color); padding-left: 6px; }
.group-member small { font-weight: 400; }
.pair-warning { color: #985909; font-size: 13px; line-height: 1.6; }
.sub-title {
  margin: 16px 0 8px;
  font-weight: 600;
}
.sub-title .muted {
  margin-left: 6px;
  font-size: 12px;
  font-weight: normal;
}
.b-table :deep(.el-table__row) {
  cursor: pointer;
}
.selection, .who, .check {
  display: flex;
  align-items: center;
}
.selection {
  flex-wrap: wrap;
  gap: 8px;
  min-height: 26px;
  margin: 14px 0 6px;
}
.count {
  color: var(--el-color-primary);
}
.booster-search {
  flex: 0 1 200px;
  margin-left: auto;
}
.name {
  display: block;
  max-width: min(190px, 48vw);
}
.who .el-tag {
  flex: none;
  margin-left: 6px;
}
.partner-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px;
  border-radius: 4px;
  color: #5938a6;
  background: #f1edff;
  font-size: 12px;
  line-height: 18px;
}
.partner-name { display: flex; width: fit-content; max-width: calc(100% - 13px); margin: 3px 0 0 13px; }
.partner-name span:first-child { flex: none; }
.partner-nick { border-left: 1px solid #ccbef2; padding-left: 5px; overflow-wrap: anywhere; font-weight: 600; }
.instructions {
  margin-bottom: 8px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-2);
}
.b-table :deep(.el-table__row.picked) {
  --el-table-tr-bg-color: var(--el-color-primary-light-9);
}
.check {
  width: fit-content;
}
.dot {
  flex: none;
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
.on-text {
  color: #00b42a;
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
.game.hit {
  color: #fff;
  background: var(--brand);
}
@media (max-width: 600px) {
  :global(.el-dialog.dispatch-dialog) { padding: 12px; }
  .info { padding: 9px; }
  .info-head { gap: 4px 10px; }
  .form-grid { grid-template-columns: minmax(0, 1fr); }
  .fv { flex-wrap: wrap; gap: 4px; }
  .fv .k { width: auto; }
  .booster-search { flex-basis: 100%; }
  .applicant-list { max-height: 148px; }
  .applicant { flex: 1 1 100%; }
  .group-member { flex: 1; flex-direction: column; align-items: start; gap: 2px; }
  .group-member .ellipsis { max-width: 100%; }
}
</style>
