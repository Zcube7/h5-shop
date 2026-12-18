<script setup>
// 用户详情抽屉：挂在布局里只放一份，任何页面调 admin.openUser(id) 打开
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { dispatchableStaff } from '../../utils/serviceFields'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import { FAMILY_SIZES, VIP_NAMES } from '@/constants/vip'
import { maskPhone } from '@/utils/format'
import { ordersApi, staffApi, usersApi } from '../../api'
import ChartCard from '../../components/ChartCard.vue'
import KookProfile from '../../components/KookProfile.vue'
import MeterBar from '../../components/MeterBar.vue'
import StatusTag from '../../components/StatusTag.vue'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { useAuthStore } from '../../stores/auth'
import { barOption, centsToNum } from '../../utils/charts'
import { ago, date, dateTime, int, yuan } from '../../utils/fmt'

const ACTIVITY_TEXT = { active30: '近 30 天下过单', silent30: '超过 30 天没下单', never: '从未购买' }

const admin = useAdminStore()
const auth = useAuthStore() // 客服只能看、写备注；限制下单只有管理员能做
const user = ref(null)
const loading = ref(false)
const showPhone = ref(false)
const remark = ref('')
const savingRemark = ref(false)
const switching = ref(false)

const orders = reactive({ list: [], total: 0, page: 1, loading: false })

const visible = computed({
  get: () => !!admin.userId,
  set: (v) => {
    if (!v) admin.userId = ''
  },
})

const remarkDirty = computed(() => !!user.value && remark.value.trim() !== (user.value.adminRemark || ''))

// 会员档案单独读写。客服也可以打开用户抽屉，但不会请求档案。
const perks = ref(null)
const savedPerks = ref(null)
const staff = ref([])
const loadingPerks = ref(false)
const savingPerks = ref(false)
const familyLimit = computed(() => FAMILY_SIZES[user.value?.vip.level] || 0)
// 玩家固定的打手始终排在前面，不能用下拉框的清空或移除操作更换。
const showAllMembers = ref(false)
const fixedMembers = computed(() => user.value?.vipFamily?.members || [])
const fixedIds = computed(() => fixedMembers.value.map((b) => b.id))
const editableLimit = computed(() => Math.max(0, familyLimit.value - fixedIds.value.length))
const editableIds = computed({
  get: () => (perks.value?.familyIds || []).filter((id) => !fixedIds.value.includes(id)),
  set: (ids) => {
    perks.value.familyIds = [...fixedIds.value, ...ids.filter((id) => !fixedIds.value.includes(id))]
  },
})
const boosters = computed(() => dispatchableStaff(staff.value).filter((s) => s.role === 'booster' && s.status === 'active' && !fixedIds.value.includes(s.id)))
const unavailable = computed(() => editableIds.value.filter((id) => !boosters.value.some((s) => s.id === id)))
const familyChanged = computed(() => perks.value?.familyIds.join() !== savedPerks.value?.familyIds.join())
const perksDirty = computed(() => !!perks.value && (perks.value.birthday !== savedPerks.value.birthday || familyChanged.value))
const canSavePerks = computed(() => {
  if (!perksDirty.value) return false
  // 降级或打手停用后，仍可保留原有固定名单，只修改生日。
  if (fixedIds.value.length && !familyChanged.value) return true
  return !unavailable.value.length && editableIds.value.length <= editableLimit.value
})

function fillPerks(data) {
  savedPerks.value = data
  perks.value = { ...data, familyIds: [...data.familyIds] }
}

let perksRequest = 0
async function loadPerks() {
  const id = admin.userId
  const seq = ++perksRequest
  perks.value = null
  savedPerks.value = null
  staff.value = []
  if (!id || auth.role !== 'admin') {
    loadingPerks.value = false
    return
  }
  loadingPerks.value = true
  try {
    const [data, list] = await Promise.all([usersApi.perks(id), staffApi.list()])
    if (seq !== perksRequest) return
    staff.value = list
    fillPerks(data)
  } catch {
    /* 请求层已提示，保留独立重试入口 */
  } finally {
    if (seq === perksRequest) loadingPerks.value = false
  }
}
watch([() => admin.userId, () => auth.role], loadPerks, { immediate: true })

async function savePerks() {
  const draft = perks.value
  if (!draft || draft.id !== admin.userId || auth.role !== 'admin' || !canSavePerks.value) return
  savingPerks.value = true
  try {
    const saved = await usersApi.savePerks({ ...draft, familyIds: [...fixedIds.value, ...editableIds.value] })
    if (perks.value !== draft) return
    fillPerks(saved)
    ElMessage.success('会员档案已保存')
    admin.changed()
  } catch {
    /* 校验失败保留正在编辑的内容 */
  } finally {
    savingPerks.value = false
  }
}

async function loadUser(id) {
  loading.value = true
  try {
    const u = await usersApi.detail(id)
    if (admin.userId !== id) return
    const sameUser = user.value?.id === id
    // 刷新同一个人时，正在编辑的备注不动
    if (!sameUser || !remarkDirty.value) remark.value = u.adminRemark || ''
    user.value = u
  } catch {
    admin.userId = ''
  } finally {
    loading.value = false
  }
}

async function loadOrders() {
  const id = admin.userId
  if (!id) return
  orders.loading = true
  try {
    const res = await ordersApi.list({ userId: id, page: orders.page, size: 8 })
    if (admin.userId !== id) return
    orders.list = res.list
    orders.total = res.total
  } catch {
    /* 已提示 */
  } finally {
    orders.loading = false
  }
}

watch(
  () => admin.userId,
  (id, _, onCleanup) => {
    showAllMembers.value = false
    if (!id) return
    if (user.value?.id !== id) {
      user.value = null
      showPhone.value = false
      orders.list = []
      orders.total = 0
    }
    orders.page = 1
    loadUser(id)
    loadOrders()
    const syncFamily = (event) => {
      if (!['h5shop:users', 'h5shop:staff', 'h5shop:orders', 'h5shop:settings'].includes(event.key)) return
      loadUser(id)
      if (!perksDirty.value && !savingPerks.value && ['h5shop:users', 'h5shop:staff'].includes(event.key)) loadPerks()
    }
    window.addEventListener('storage', syncFamily)
    onCleanup(() => window.removeEventListener('storage', syncFamily))
  },
  { immediate: true },
)

// 订单抽屉（叠在上面）里退了款、发了货：这里的消费数据跟着变
watch(
  () => admin.version,
  () => {
    if (!admin.userId) return
    loadUser(admin.userId)
    loadOrders()
  },
)

// ---------- VIP 进度 ----------
const vipBar = computed(() => {
  const v = user.value?.vip
  if (!v) return null
  if (!v.nextLevel) return { ratio: 1, left: v.name, right: '', text: '已是最高等级' }
  const from = v.level ? v.thresholds[v.level - 1] : 0
  const to = v.thresholds[v.nextLevel - 1]
  return {
    ratio: (v.spent - from) / (to - from),
    left: `${v.name} ${yuan(from)}`,
    right: `${v.nextName} ${yuan(to)}`,
    text: `再消费 ${yuan(v.need)} 升 ${v.nextName}`,
  }
})

// ---------- 常买分类、月度消费 ----------
const maxCat = computed(() => Math.max(1, ...(user.value?.topCategories || []).map((c) => c.amount)))

const monthlyOption = computed(() => {
  const m = user.value?.monthly || []
  return barOption({
    categories: m.map((x) => x.label),
    data: m.map((x) => centsToNum(x.amount)),
    name: '消费额',
    fmtValue: (v) => `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2 })}`,
  })
})
const monthlyRows = computed(() =>
  (user.value?.monthly || []).map((x) => ({ month: x.month, amount: yuan(x.amount), orders: `${int(x.orders)} 单` })),
)

// ---------- 操作 ----------
async function toggleStatus() {
  const u = user.value
  const disable = u.status !== 'disabled'
  try {
    await ElMessageBox.confirm(
      disable ? `限制后「${u.nickname}」在商城提交订单会提示「账号已被限制下单」，已有订单不受影响。` : `恢复后「${u.nickname}」可以正常下单。`,
      disable ? '限制下单' : '恢复下单',
      { type: disable ? 'warning' : 'info', confirmButtonText: disable ? '限制下单' : '恢复', cancelButtonText: '再想想' },
    )
  } catch {
    return
  }
  switching.value = true
  try {
    const { status } = await usersApi.setStatus(u.id, disable ? 'disabled' : 'active')
    u.status = status
    ElMessage.success(disable ? '已限制下单' : '已恢复下单')
    admin.changed()
  } catch {
    /* 已提示 */
  } finally {
    switching.value = false
  }
}

async function saveRemark() {
  savingRemark.value = true
  try {
    const { adminRemark } = await usersApi.remark(user.value.id, remark.value)
    user.value.adminRemark = adminRemark
    remark.value = adminRemark
    ElMessage.success('备注已保存')
    admin.changed()
  } catch {
    /* 已提示 */
  } finally {
    savingRemark.value = false
  }
}

async function beforeClose(done) {
  if (remarkDirty.value || perksDirty.value) {
    try {
      await ElMessageBox.confirm('关闭后会丢失尚未保存的修改，确定关闭吗？', '有修改尚未保存', {
        type: 'warning',
        confirmButtonText: '不保存，关闭',
        cancelButtonText: '再想想',
      })
    } catch {
      return
    }
  }
  done()
}

</script>

<template>
  <el-drawer v-model="visible" size="min(640px, 100vw)" append-to-body :before-close="beforeClose" title="顾客详情" class="card-drawer">
    <div v-loading="loading && !user" class="body">
      <template v-if="user">
        <div class="profile">
          <ProfileAvatar :avatar="user.avatar" :kook-avatar="user.kookAvatar" :name="user.nickname" :color="user.avatarColor" :size="52" />
          <div class="who">
            <div class="name-row">
              <span class="name">{{ user.nickname }}</span>
              <VipTag :level="user.vip.level" />
              <span v-if="user.isMe" class="pill accent">商城当前用户</span>
              <span v-if="user.managed" class="pill" title="已建档，暂未开通商城登录">未注册商城</span>
              <span v-if="user.status === 'disabled'" class="pill bad dot">已限制下单</span>
            </div>
            <div class="muted meta">
              <span>ID {{ user.id }}</span>
              <span>建档于 {{ date(user.joinedAt) }}</span>
              <span v-if="user.registeredAt">注册于 {{ date(user.registeredAt) }}</span>
              <span v-if="user.phone">
                手机 {{ showPhone ? user.phone : maskPhone(user.phone) }}
                <el-button link type="primary" size="small" @click="showPhone = !showPhone">{{ showPhone ? '隐藏' : '显示' }}</el-button>
              </span>
              <span v-if="user.email">{{ user.email }}</span>
            </div>
            <div v-if="user.bio" class="muted bio">{{ user.bio }}</div>
          </div>
        </div>

        <section v-if="auth.role === 'admin' && (user.roster || user.kookProfile)" class="drawer-section">
          <h4>KOOK 资料 <span class="muted note">仅管理员可见</span></h4>
          <dl v-if="user.roster" class="kv-grid local-record">
            <dt>本地记录</dt>
            <dd>{{ user.roster.kookName }} <span class="muted">{{ user.roster.kookTag }}</span></dd>
            <template v-if="!user.kookProfile">
              <dt>KOOK ID</dt>
              <dd v-if="user.roster.kookId">{{ user.roster.kookId }} <span class="muted">· 暂无同步资料</span></dd>
              <dd v-else><span class="pill warn">待核对身份</span></dd>
            </template>
          </dl>
          <KookProfile v-if="user.kookProfile" :profile="user.kookProfile" :kook-id="user.roster?.kookId" />
        </section>

        <section class="drawer-section">
          <h4>VIP 等级</h4>
          <div class="vip-box">
            <div class="vip-head">
              <span>累计消费 <b class="money">{{ yuan(user.vip.spent) }}</b></span>
              <span class="muted">{{ vipBar.text }}</span>
            </div>
            <MeterBar :ratio="vipBar.ratio" />
            <div v-if="auth.role === 'admin' && user.roster" class="vip-floor">
              本地档案保底 {{ user.roster.vipFloor ? VIP_NAMES[user.roster.vipFloor] : '普通' }}<template v-if="user.vip.floor > 0 && user.vip.level === user.vip.floor">，当前等级由保底决定</template>
            </div>
            <div class="vip-ends muted">
              <span>{{ vipBar.left }}</span>
              <span>{{ vipBar.right }}</span>
            </div>
          </div>
        </section>

        <section v-if="fixedIds.length" class="drawer-section">
          <h4>
            VIP 小家庭
            <span class="muted note">已固定 {{ fixedIds.length }} 名打手 · 最近确认 {{ dateTime(user.vipFamily.lockedAt) }}</span>
            <el-button v-if="fixedIds.length > 4" link type="primary" size="small" :aria-expanded="showAllMembers" @click="showAllMembers = !showAllMembers">
              {{ showAllMembers ? '收起' : '查看全部' }}
            </el-button>
          </h4>
          <div class="fixed-members">
            <div v-for="b in showAllMembers ? fixedMembers : fixedMembers.slice(0, 4)" :key="b.id" class="fixed-member">
              <b>{{ b.name }}</b>
              <span v-if="b.rank" class="pill">{{ b.rank }}</span>
              <span v-if="!b.active" class="pill bad">已停用</span>
            </div>
          </div>
        </section>

        <section v-if="auth.role === 'admin'" class="drawer-section">
          <h4>会员档案 <span class="muted note">仅管理员可见</span></h4>
          <div v-loading="loadingPerks" class="perks">
            <el-form v-if="perks" :disabled="savingPerks" label-position="left" label-width="90px" @submit.prevent>
              <el-form-item label="已核实生日">
                <el-input v-model="perks.birthday" maxlength="5" placeholder="MM-DD" clearable class="birthday" />
                <span class="muted small">只填月日，如 02-29。未核实请留空。</span>
              </el-form-item>
              <el-form-item :label="fixedIds.length ? '其他名额' : '小窝打手'">
                <el-select
                  v-if="editableLimit"
                  v-model="editableIds"
                  multiple
                  filterable
                  clearable
                  :collapse-tags="!!fixedIds.length"
                  collapse-tags-tooltip
                  :max-collapse-tags="2"
                  :multiple-limit="editableLimit"
                  placeholder="按昵称或账号搜索可选打手"
                >
                  <el-option v-for="s in boosters" :key="s.id" :label="`${s.name}（${s.username}）`" :value="s.id" />
                  <el-option
                    v-for="id in unavailable"
                    :key="id"
                    :value="id"
                    :label="`${staff.find((s) => s.id === id)?.name || id}（不可用）`"
                    disabled
                  />
                </el-select>
                <span v-else-if="fixedIds.length" class="muted small">玩家已确认的成员不可更换，当前等级没有其他名额。</span>
                <span v-else class="muted small">普通用户可先登记生日，升至 VIP1 后可添加打手。</span>
                <div v-if="unavailable.length" class="perks-warning">
                  {{ fixedIds.length ? '修改其他名额时，请移除停用或转岗的打手。' : '有打手已停用或转岗，请移除后再保存。' }}
                  <el-button link type="primary" @click="editableIds = editableIds.filter((id) => !unavailable.includes(id))">移除不可用打手</el-button>
                </div>
                <div v-if="editableIds.length > editableLimit" class="perks-warning">
                  <template v-if="fixedIds.length">其他打手已登记 {{ editableIds.length }} 人，调整时最多可留 {{ editableLimit }} 人。</template>
                  <template v-else>当前等级最多可选 {{ familyLimit }} 人，请调整名单。</template>
                  <el-button v-if="!editableLimit" link type="primary" @click="editableIds = []">{{ fixedIds.length ? '清空其他名额' : '清空名单' }}</el-button>
                </div>
              </el-form-item>
              <div class="perks-actions">
                <span v-if="fixedIds.length" class="muted small">
                  {{ user.vip.name }} · 玩家已固定 {{ fixedIds.length }} 人
                  <template v-if="editableLimit"> · 其他名额已选 {{ editableIds.length }} / {{ editableLimit }} 人</template>
                </span>
                <span v-else-if="familyLimit" class="muted small">{{ user.vip.name }} 小窝已选 {{ perks.familyIds.length }} / {{ familyLimit }} 人</span>
                <el-button
                  type="primary"
                  plain
                  size="small"
                  :loading="savingPerks"
                  :disabled="!canSavePerks"
                  @click="savePerks"
                >保存会员档案</el-button>
              </div>
            </el-form>
            <el-button v-else-if="!loadingPerks" link type="primary" @click="loadPerks">重新加载会员档案</el-button>
          </div>
        </section>

        <section class="drawer-section">
          <h4>消费概况 <span class="muted note">陪玩服务首次开始时计入消费，已扣除退费</span></h4>
          <div class="figs">
            <div class="fig">
              <div class="k">累计消费</div>
              <div class="v money">{{ yuan(user.summary.spent) }}</div>
            </div>
            <div class="fig">
              <div class="k">有效订单</div>
              <div class="v">{{ int(user.summary.spendCount) }} 单</div>
            </div>
            <div class="fig">
              <div class="k">客单价</div>
              <div class="v money">{{ user.summary.spendCount ? yuan(user.summary.avg) : '—' }}</div>
            </div>
            <div class="fig">
              <div class="k">退款</div>
              <div class="v">
                {{ int(user.summary.refundCount) }} 次<span v-if="user.summary.refundCount" class="muted small"> · {{ yuan(user.summary.refundAmount) }}</span>
              </div>
            </div>
            <div class="fig">
              <div class="k">首次下单</div>
              <div class="v">{{ date(user.summary.firstAt) }}</div>
            </div>
            <div class="fig">
              <div class="k">最近下单</div>
              <div class="v">{{ ago(user.summary.lastAt) }}</div>
            </div>
            <div class="fig">
              <div class="k">全部订单</div>
              <div class="v">{{ int(user.summary.orderCount) }} 笔</div>
            </div>
            <div class="fig">
              <div class="k">活跃情况</div>
              <div class="v">{{ ACTIVITY_TEXT[user.activity] }}</div>
            </div>
          </div>
        </section>

        <section v-if="user.topCategories.length" class="drawer-section">
          <h4>常买分类</h4>
          <div v-for="c in user.topCategories" :key="c.categoryId" class="cat-row">
            <span class="cat-name ellipsis">{{ c.name }}</span>
            <MeterBar :ratio="c.amount / maxCat" :height="6" class="cat-bar" />
            <span class="cat-fig money">{{ yuan(c.amount) }}</span>
            <span class="cat-count muted">{{ c.count }} 单</span>
          </div>
        </section>

        <section class="drawer-section">
          <ChartCard
            title="近 6 个月消费"
            subtitle="按成交月份统计，单位为元，已扣除退费"
            :option="monthlyOption"
            :height="200"
            :columns="[
              { key: 'month', label: '月份' },
              { key: 'amount', label: '消费额', align: 'right' },
              { key: 'orders', label: '订单', align: 'right' },
            ]"
            :rows="monthlyRows"
            :loading="loading"
            class="flat"
          />
        </section>

        <section class="drawer-section">
          <h4>订单 <span class="muted note">共 {{ orders.total }} 笔，点一行看详情</span></h4>
          <el-table v-loading="orders.loading" :data="orders.list" size="small" class="orders" @row-click="(row) => admin.openOrder(row.id)">
            <el-table-column label="商品" min-width="200">
              <template #default="{ row }">
                <div class="ellipsis">{{ row.goods.title }}</div>
                <div class="muted mono small">{{ row.id }}</div>
              </template>
            </el-table-column>
            <el-table-column label="订单金额" width="100" align="right">
              <template #default="{ row }"><span class="money">{{ yuan(row.amount) }}</span></template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }"><StatusTag :status="row.status" /></template>
            </el-table-column>
            <el-table-column label="下单时间" width="140">
              <template #default="{ row }">{{ dateTime(row.createdAt) }}</template>
            </el-table-column>
          </el-table>
          <div v-if="orders.total > 8" class="pager">
            <el-pagination v-model:current-page="orders.page" :total="orders.total" :page-size="8" layout="prev, pager, next" size="small" @current-change="loadOrders" />
          </div>
        </section>

        <section class="drawer-section">
          <h4>管理</h4>
          <div v-if="auth.role === 'admin'" class="manage">
            <div>
              <div>下单权限</div>
              <div class="muted small">
                {{ user.status === 'disabled' ? '已限制：提交订单会被拒绝' : '正常：可以下单' }}
              </div>
            </div>
            <el-button :type="user.status === 'disabled' ? 'primary' : 'danger'" plain :loading="switching" @click="toggleStatus">
              {{ user.status === 'disabled' ? '恢复下单' : '限制下单' }}
            </el-button>
          </div>
          <div class="remark-label">后台备注 <span class="muted small">只有后台能看到</span></div>
          <el-input v-model="remark" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="比如：老客户，常买字体" />
          <div class="remark-bar">
            <el-button size="small" type="primary" plain :disabled="!remarkDirty" :loading="savingRemark" @click="saveRemark">保存备注</el-button>
          </div>
        </section>
      </template>
    </div>
  </el-drawer>
</template>

<style scoped>
.body {
  min-height: 300px;
}
.profile {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  padding: 16px;
  margin-bottom: 12px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.local-record {
  margin-bottom: 10px;
}
.who {
  min-width: 0;
}
.name-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.name {
  font-size: 18px;
  font-weight: 600;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  align-items: center;
  margin-top: 6px;
  font-size: 13px;
}
.bio {
  margin-top: 4px;
  font-size: 13px;
}
.drawer-section h4 {
  display: flex;
  gap: 8px;
  align-items: center;
}
.note,
.small {
  font-size: 12px;
  font-weight: normal;
}
.vip-box {
  padding: 12px 14px;
  background: #f7f8fa;
  border-radius: 6px;
}
.vip-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
}
.vip-head b {
  font-size: 16px;
}
.vip-floor {
  margin-top: 6px;
  font-size: 12px;
  color: var(--brand-ink);
}
.vip-ends {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 12px;
}
.fixed-members {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  max-height: 240px;
  overflow-y: auto;
}
.fixed-member {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding: 10px 12px;
  overflow-wrap: anywhere;
  background: #fff8ea;
  border-radius: 6px;
}
.perks {
  min-height: 48px;
}
.perks .el-form-item {
  margin-bottom: 10px;
}
.birthday {
  width: 120px;
  margin-right: 12px;
}
.perks-warning {
  width: 100%;
  font-size: 12px;
  color: #b65c00;
}
.perks-actions {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
}
.figs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.fig {
  padding: 10px 12px;
  background: #f7f8fa;
  border-radius: 6px;
}
.fig .k {
  font-size: 12px;
  color: #666;
}
.fig .v {
  margin-top: 4px;
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}
.fig .v .small {
  font-weight: normal;
}
.cat-row {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 5px 0;
  font-size: 13px;
}
.cat-name {
  flex: none;
  width: 150px;
}
.cat-bar {
  flex: 1;
}
.cat-fig {
  flex: none;
  width: 90px;
  text-align: right;
}
.cat-count {
  flex: none;
  width: 44px;
  text-align: right;
}
.flat {
  padding: 0;
}
.orders :deep(.el-table__row) {
  cursor: pointer;
}
.manage {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  margin-bottom: 14px;
  font-size: 13px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}
.remark-label {
  margin-bottom: 8px;
  font-size: 13px;
}
.remark-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
</style>
