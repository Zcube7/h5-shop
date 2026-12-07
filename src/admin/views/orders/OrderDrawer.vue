<script setup>
// 订单详情抽屉：挂在布局里只放一份，任何页面调 admin.openOrder(id) 打开
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CopyDocument, Delete, Plus } from '@element-plus/icons-vue'
import { DELIVER_MODE_TEXT, STATUS_META } from '@/constants/order'
import { goodsApi, ordersApi } from '../../api'
import StatusTag from '../../components/StatusTag.vue'
import UserCell from '../../components/UserCell.vue'
import VipTag from '../../components/VipTag.vue'
import { useAdminStore } from '../../stores/admin'
import { copy } from '../../utils/clipboard'
import { dateTime, yuan } from '../../utils/fmt'

// 每个状态下商家能做的操作（真正的校验在服务端）
const ACTIONS = {
  pending: ['cancel'],
  delivering: ['refund', 'deliver'],
  completed: ['refund'],
  refunding: ['reject', 'approve'],
}

const admin = useAdminStore()
const order = ref(null)
const loading = ref(false)
const busy = ref(false)
const remark = ref('')
const savingRemark = ref(false)

const visible = computed({
  get: () => !!admin.orderId,
  set: (v) => {
    if (!v) admin.orderId = ''
  },
})

async function load(id) {
  loading.value = true
  try {
    const o = await ordersApi.detail(id)
    if (admin.orderId !== id) return // 加载期间又换了别的订单
    order.value = o
    remark.value = o.adminRemark || ''
  } catch {
    admin.orderId = ''
  } finally {
    loading.value = false
  }
}

watch(
  () => admin.orderId,
  (id) => {
    if (!id) return
    if (order.value?.id !== id) order.value = null
    load(id)
  },
  { immediate: true },
)

const has = (a) => !!order.value && (ACTIONS[order.value.status] || []).includes(a)
const anyAction = computed(() => ['cancel', 'refund', 'deliver', 'reject', 'approve'].some(has))
const revoked = computed(() => order.value?.status === 'refunded')
// 被拒绝过、现在不在退款中：显示上次的拒绝原因
const rejected = computed(() => !!order.value?.refundRejectReason && order.value.status !== 'refunding')
// 新的在上；同一时刻的按记录先后倒排（先倒序再稳定排序）
const events = computed(() => [...(order.value?.events || [])].reverse().sort((a, b) => b.at - a.at))

const headline = computed(() => {
  const o = order.value
  if (!o) return ''
  switch (o.status) {
    case 'pending':
      return `等待买家付款，${dateTime(o.expireAt)} 前没付款会自动取消`
    case 'delivering':
      return o.goods.deliverMode === 'card' ? '付款时卡密不够，已转为人工发货：补充卡密后可以从库存发，也可以手动填写' : '买家已付款，等你发货'
    case 'completed':
      return `已交付 · ${dateTime(o.deliveredAt)}`
    case 'refunding':
      return `买家申请退款，等你审核（申请前的状态：${STATUS_META[o.refundFrom]?.text || '已完成'}）`
    case 'refunded':
      return `已退款 ${yuan(o.amount)} · ${dateTime(o.refundedAt)}`
    case 'cancelled':
      return `${o.cancelReason || '订单已取消'} · ${dateTime(o.cancelledAt)}`
    default:
      return ''
  }
})

const textLen = (s) => Array.from(String(s || '').trim()).length
const optionalReason = (v) => textLen(v) <= 50 || '最多 50 个字'
function lostNote(o) {
  if (!o.deliverables.length) return ''
  return o.goods.deliverMode === 'card' ? '已发出的卡密会标为「已失效」，不会回到库存。' : '已交付的内容会标为「已失效」。'
}

/** 执行一个订单操作：成功后换成接口返回的新订单；状态已经变了（409）就重新加载 */
async function run(fn, okText) {
  const id = order.value.id
  busy.value = true
  try {
    order.value = await fn()
    ElMessage.success(okText)
    admin.changed()
    return true
  } catch (err) {
    if (err?.code === 409) {
      load(id)
      admin.changed()
    }
    return false
  } finally {
    busy.value = false
  }
}

async function ask(kind, title, message, opts = {}) {
  const o = { cancelButtonText: '再想想', ...opts }
  try {
    if (kind === 'prompt') {
      const { value } = await ElMessageBox.prompt(message, title, o)
      return { value: (value || '').trim() }
    }
    await ElMessageBox.confirm(message, title, o)
    return { value: '' }
  } catch {
    return null
  }
}

async function cancelOrder() {
  const o = order.value
  const card = o.goods.deliverMode === 'card' ? '，锁定的卡密放回库存' : ''
  const r = await ask('prompt', '取消订单', `取消后买家不能再付款${card}。可以填写取消原因（选填，买家能看到）：`, {
    confirmButtonText: '取消订单',
    inputPlaceholder: '比如：买家要求取消',
    inputValidator: optionalReason,
  })
  if (r) run(() => ordersApi.cancel(o.id, r.value), '订单已取消')
}

async function refund() {
  const o = order.value
  const r = await ask('prompt', '退款', `直接给买家退款 ${yuan(o.amount)}，订单变为「已退款」。${lostNote(o)}可以填写退款原因（选填，买家能看到）：`, {
    confirmButtonText: '确认退款',
    confirmButtonClass: 'el-button--danger',
    inputPlaceholder: '比如：商品暂时无法发货',
    inputValidator: optionalReason,
  })
  if (r) run(() => ordersApi.refund(o.id, r.value), '已退款')
}

async function approve() {
  const o = order.value
  const r = await ask('confirm', '同意退款', `同意后订单变为「已退款」，${yuan(o.amount)} 原路退回给买家。${lostNote(o)}`, {
    confirmButtonText: '同意退款',
    type: 'warning',
  })
  if (r) run(() => ordersApi.review(o.id, true), '已同意退款')
}

async function reject() {
  const o = order.value
  const back = STATUS_META[o.refundFrom]?.text || '已完成'
  const r = await ask('prompt', '拒绝退款', `拒绝后订单回到「${back}」，拒绝原因买家能看到：`, {
    confirmButtonText: '拒绝退款',
    inputPlaceholder: '比如：兑换码已使用，无法退款',
    inputValidator: (v) => (!textLen(v) ? '请填写拒绝原因' : optionalReason(v)),
  })
  if (r) run(() => ordersApi.review(o.id, false, r.value), '已拒绝退款')
}

// ---------- 发货 ----------
const dlg = reactive({ open: false, canStock: false, stock: 0, fromStock: false, groups: [] })

// 抽屉关了或换了订单（比如按浏览器返回键换了页面），发货弹窗跟着关，不然它会留在别的页面上
watch(
  () => admin.orderId,
  () => {
    dlg.open = false
  },
)

async function openDeliver() {
  const o = order.value
  // 字段名按商品当前的设置预填（商品删了就给一个通用的）
  const g = await goodsApi.detail(o.goods.id, { silent: true }).catch(() => null)
  const labels = g?.deliver?.fields?.length ? g.deliver.fields : ['交付内容']
  dlg.canStock = o.goods.deliverMode === 'card' && !!g
  dlg.stock = g?.cardStats?.unused ?? 0
  dlg.fromStock = dlg.canStock && dlg.stock >= o.quantity
  dlg.groups = Array.from({ length: o.quantity }, () => ({ fields: labels.map((label) => ({ label, value: '' })) }))
  dlg.open = true
}

const newGroup = () => ({ fields: dlg.groups[0]?.fields.map((f) => ({ label: f.label, value: '' })) || [{ label: '交付内容', value: '' }] })

async function submitDeliver() {
  const payload = dlg.fromStock ? { fromStock: true } : { groups: dlg.groups }
  if (await run(() => ordersApi.deliver(order.value.id, payload), '已发货')) dlg.open = false
}

// ---------- 备注 ----------
const remarkDirty = computed(() => !!order.value && remark.value.trim() !== (order.value.adminRemark || ''))

async function saveRemark() {
  savingRemark.value = true
  try {
    order.value = await ordersApi.remark(order.value.id, remark.value)
    remark.value = order.value.adminRemark
    ElMessage.success('备注已保存')
    admin.changed()
  } catch {
    /* 已提示 */
  } finally {
    savingRemark.value = false
  }
}

/** 备注改了没保存，离开前问一下 */
async function canLeave() {
  if (!remarkDirty.value) return true
  return !!(await ask('confirm', '备注还没保存', '离开后这次修改的备注会丢失，确定离开吗？', { confirmButtonText: '不保存，离开', type: 'warning' }))
}

async function beforeClose(done) {
  if (await canLeave()) done()
}

async function openBuyer() {
  if (await canLeave()) admin.openUser(order.value.buyer.id)
}
</script>

<template>
  <el-drawer v-model="visible" size="580px" append-to-body :before-close="beforeClose" class="order-drawer">
    <template #header>
      <div v-if="order" class="dh">
        <span>订单</span>
        <span class="mono">{{ order.id }}</span>
        <el-button link :icon="CopyDocument" title="复制订单号" @click="copy(order.id, '订单号已复制')" />
      </div>
      <span v-else>订单详情</span>
    </template>

    <div v-loading="loading && !order" class="body">
      <template v-if="order">
        <div class="status-box" :style="{ borderLeftColor: STATUS_META[order.status]?.color }">
          <StatusTag :status="order.status" class="big" />
          <div class="headline">{{ headline }}</div>
          <div v-if="order.status === 'refunding'" class="sub">
            退款原因：{{ order.refundReason }} · 申请于 {{ dateTime(order.refundRequestedAt) }}
          </div>
          <div v-if="rejected" class="sub warn">上次退款申请已拒绝：{{ order.refundRejectReason }}（{{ dateTime(order.refundRejectedAt) }}）</div>
        </div>

        <section class="drawer-section">
          <h4>商品</h4>
          <div class="goods-cell">
            <img :src="order.goods.image.url" alt="" />
            <div class="t">
              <div class="ellipsis">{{ order.goods.title }}</div>
              <div class="muted meta">
                {{ yuan(order.goods.price) }} × {{ order.quantity }} · {{ DELIVER_MODE_TEXT[order.goods.deliverMode] }} · {{ order.goods.id }}
              </div>
            </div>
            <div class="amount">
              <span class="muted">实付</span>
              <b class="money price">{{ yuan(order.amount) }}</b>
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h4>买家</h4>
          <div class="buyer" title="查看用户详情" @click="openBuyer">
            <UserCell :user="order.buyer" />
            <VipTag :level="order.buyer.vipLevel" />
            <span class="grow" />
            <el-button link type="primary">用户详情</el-button>
          </div>
          <div class="kv">
            <span class="k">买家留言</span>
            <span class="v">{{ order.remark || '—' }}</span>
          </div>
        </section>

        <section class="drawer-section">
          <h4>
            交付内容
            <el-tag v-if="revoked && order.deliverables.length" size="small" type="info" effect="plain">已失效</el-tag>
          </h4>
          <div v-if="!order.deliverables.length" class="muted">{{ order.status === 'delivering' ? '还没有发货' : '没有交付内容' }}</div>
          <div v-for="(g, gi) in order.deliverables" :key="gi" class="dv-group" :class="{ revoked }">
            <div v-if="g.title" class="dv-title">{{ g.title }}</div>
            <div v-for="(f, fi) in g.fields" :key="fi" class="kv">
              <span class="k">{{ f.label }}</span>
              <span class="v mono">{{ f.value }}</span>
              <el-button link :icon="CopyDocument" title="复制" @click="copy(f.value)" />
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h4>订单信息</h4>
          <div class="kv"><span class="k">下单时间</span><span class="v">{{ dateTime(order.createdAt) }}</span></div>
          <div v-if="order.paidAt" class="kv"><span class="k">付款时间</span><span class="v">{{ dateTime(order.paidAt) }}</span></div>
          <div v-if="order.deliveredAt" class="kv"><span class="k">交付时间</span><span class="v">{{ dateTime(order.deliveredAt) }}</span></div>
          <template v-if="order.refundRequestedAt">
            <div class="kv"><span class="k">退款原因</span><span class="v">{{ order.refundReason }}</span></div>
            <div class="kv"><span class="k">申请退款</span><span class="v">{{ dateTime(order.refundRequestedAt) }}</span></div>
          </template>
          <div v-if="order.refundedAt" class="kv"><span class="k">退款时间</span><span class="v">{{ dateTime(order.refundedAt) }}</span></div>
          <div v-if="order.cancelledAt" class="kv"><span class="k">取消时间</span><span class="v">{{ dateTime(order.cancelledAt) }}</span></div>
        </section>

        <section class="drawer-section">
          <h4>处理记录</h4>
          <el-timeline class="timeline">
            <el-timeline-item v-for="(e, i) in events" :key="i" :timestamp="dateTime(e.at)" :type="i === 0 ? 'primary' : ''" placement="top">
              {{ e.text }}
            </el-timeline-item>
          </el-timeline>
        </section>

        <section class="drawer-section">
          <h4>后台备注 <span class="muted note">只有后台能看到</span></h4>
          <el-input v-model="remark" type="textarea" :rows="3" maxlength="200" show-word-limit placeholder="比如：已和买家沟通，补发了兑换码" />
          <div class="remark-bar">
            <el-button size="small" type="primary" plain :disabled="!remarkDirty" :loading="savingRemark" @click="saveRemark">保存备注</el-button>
          </div>
        </section>
      </template>
    </div>

    <template v-if="order && anyAction" #footer>
      <div class="footer">
        <el-button v-if="has('cancel')" :loading="busy" @click="cancelOrder">取消订单</el-button>
        <el-button v-if="has('refund')" type="danger" plain :loading="busy" @click="refund">退款</el-button>
        <el-button v-if="has('reject')" :loading="busy" @click="reject">拒绝退款</el-button>
        <el-button v-if="has('approve')" type="primary" :loading="busy" @click="approve">同意退款</el-button>
        <el-button v-if="has('deliver')" type="primary" :loading="busy" @click="openDeliver">发货</el-button>
      </div>
    </template>
  </el-drawer>

  <el-dialog v-model="dlg.open" title="发货" width="600px" append-to-body :close-on-click-modal="false">
    <template v-if="order">
      <el-radio-group v-if="dlg.canStock" v-model="dlg.fromStock" class="dlg-mode">
        <el-radio :value="true" :disabled="dlg.stock < order.quantity">从卡密库存发（可售 {{ dlg.stock }} 条）</el-radio>
        <el-radio :value="false">手动填写</el-radio>
      </el-radio-group>
      <p v-if="dlg.fromStock" class="muted">从库存取 {{ order.quantity }} 条可售卡密交付给买家，这些卡密记为已售。</p>
      <template v-else>
        <p class="muted dlg-tip">
          买家会在订单详情里看到这些内容。买了 {{ order.quantity }} 件，最多填 {{ order.quantity }} 份；每份最多 6 项。
        </p>
        <div v-for="(g, gi) in dlg.groups" :key="gi" class="dlg-group">
          <div class="dlg-group-head">
            <b>{{ dlg.groups.length > 1 ? `第 ${gi + 1} 份` : '交付内容' }}</b>
            <el-button v-if="dlg.groups.length > 1" link type="danger" @click="dlg.groups.splice(gi, 1)">删除这份</el-button>
          </div>
          <div v-for="(f, fi) in g.fields" :key="fi" class="dlg-row">
            <el-input v-model="f.label" placeholder="名称" maxlength="8" class="dlg-label" />
            <el-input v-model="f.value" placeholder="内容，比如兑换码、网盘链接" maxlength="500" />
            <el-button :icon="Delete" link type="danger" :disabled="g.fields.length === 1" @click="g.fields.splice(fi, 1)" />
          </div>
          <el-button v-if="g.fields.length < 6" :icon="Plus" link type="primary" @click="g.fields.push({ label: '', value: '' })">添加一项</el-button>
        </div>
        <el-button v-if="dlg.groups.length < order.quantity" :icon="Plus" plain size="small" @click="dlg.groups.push(newGroup())">添加一份</el-button>
      </template>
    </template>
    <template #footer>
      <el-button @click="dlg.open = false">取消</el-button>
      <el-button type="primary" :loading="busy" @click="submitDeliver">确认发货</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.dh {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-1);
}
/* 抽屉默认字号是 16px，正文统一成 14px，次要信息 12px */
.body {
  min-height: 300px;
  font-size: 14px;
}
.meta {
  margin-top: 2px;
  font-size: 12px;
}
.status-box {
  padding: 12px 14px;
  margin-bottom: 22px;
  background: #f7f8fa;
  border-left: 4px solid;
  border-radius: 4px;
}
.status-box .big {
  font-size: 16px;
  font-weight: 600;
}
.headline {
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-2);
}
.sub {
  margin-top: 4px;
  font-size: 13px;
  color: var(--text-2);
}
.sub.warn {
  color: #b35900;
}
.drawer-section h4 {
  display: flex;
  gap: 8px;
  align-items: center;
}
.note {
  font-size: 12px;
  font-weight: normal;
}
.goods-cell .t {
  flex: 1;
}
.amount {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  font-size: 12px;
}
.amount b {
  font-size: 16px;
}
.buyer {
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 8px 10px;
  margin-bottom: 8px;
  cursor: pointer;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}
.buyer:hover {
  background: #f7f8fa;
}
.grow {
  flex: 1;
}
.kv {
  display: flex;
  gap: 12px;
  align-items: baseline;
  padding: 4px 0;
  font-size: 13px;
}
.kv .k {
  flex: none;
  width: 72px;
  color: var(--text-3);
}
.kv .v {
  flex: 1;
  min-width: 0;
  word-break: break-all;
}
.dv-group {
  padding: 8px 12px;
  background: #f7f8fa;
  border-radius: 6px;
}
.dv-group + .dv-group {
  margin-top: 8px;
}
.dv-group.revoked .v {
  color: var(--text-3);
  text-decoration: line-through;
}
.dv-title {
  margin-bottom: 2px;
  font-size: 12px;
  color: var(--text-3);
}
.timeline {
  padding-left: 2px;
}
.timeline :deep(.el-timeline-item) {
  padding-bottom: 12px;
}
.remark-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
.footer {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.footer .el-button + .el-button {
  margin-left: 0;
}
.dlg-mode {
  margin-bottom: 8px;
}
.dlg-tip {
  margin-top: 0;
}
.dlg-group {
  padding: 10px 12px;
  margin-bottom: 10px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
}
.dlg-group-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
}
.dlg-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
.dlg-label {
  flex: none;
  width: 120px;
}
</style>
