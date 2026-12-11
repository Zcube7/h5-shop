<script setup>
// 用户详情抽屉：挂在布局里只放一份，任何页面调 admin.openUser(id) 打开
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { maskPhone } from '@/utils/format'
import { ordersApi, usersApi } from '../../api'
import ChartCard from '../../components/ChartCard.vue'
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
  (id) => {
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
  if (remarkDirty.value) {
    try {
      await ElMessageBox.confirm('离开后这次修改的备注会丢失，确定关闭吗？', '备注还没保存', {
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

const initial = (name) => Array.from(name || '?')[0]
</script>

<template>
  <el-drawer v-model="visible" size="640px" append-to-body :before-close="beforeClose" title="用户详情">
    <div v-loading="loading && !user" class="body">
      <template v-if="user">
        <div class="profile">
          <span class="avatar" :style="{ background: user.avatarColor }">{{ initial(user.nickname) }}</span>
          <div class="who">
            <div class="name-row">
              <span class="name">{{ user.nickname }}</span>
              <VipTag :level="user.vip.level" />
              <el-tag v-if="user.isMe" size="small" effect="plain">商城当前用户</el-tag>
              <el-tag v-if="user.status === 'disabled'" size="small" type="danger" effect="plain">已限制下单</el-tag>
            </div>
            <div class="muted meta">
              <span>ID {{ user.id }}</span>
              <span>注册于 {{ date(user.joinedAt) }}</span>
              <span v-if="user.phone">
                手机 {{ showPhone ? user.phone : maskPhone(user.phone) }}
                <el-button link type="primary" size="small" @click="showPhone = !showPhone">{{ showPhone ? '隐藏' : '显示' }}</el-button>
              </span>
              <span v-if="user.email">{{ user.email }}</span>
            </div>
            <div v-if="user.bio" class="muted bio">{{ user.bio }}</div>
          </div>
        </div>

        <section class="drawer-section">
          <h4>VIP 等级</h4>
          <div class="vip-box">
            <div class="vip-head">
              <span>累计消费 <b class="money">{{ yuan(user.vip.spent) }}</b></span>
              <span class="muted">{{ vipBar.text }}</span>
            </div>
            <MeterBar :ratio="vipBar.ratio" />
            <div class="vip-ends muted">
              <span>{{ vipBar.left }}</span>
              <span>{{ vipBar.right }}</span>
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h4>消费概况 <span class="muted note">累计消费 = 实付 − 已退款</span></h4>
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
            subtitle="按付款月份，单位：元；不含已退款"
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
            <el-table-column label="实付" width="100" align="right">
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
  margin-bottom: 22px;
}
.avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  font-size: 22px;
  font-weight: 600;
  color: #fff;
  border-radius: 50%;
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
  align-items: baseline;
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
.vip-ends {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 12px;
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
  width: 80px;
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
