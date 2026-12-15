<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showToast } from 'vant'
import PayPanel from '@/components/PayPanel.vue'
import OrderStatus from '@/components/OrderStatus.vue'
import ServiceProgress from '@/components/ServiceProgress.vue'
import TeamInfo from '@/components/TeamInfo.vue'
import { getOrder } from '@/api/order'
import { deliverTag } from '@/constants/order'
import { discountText, VIP_NAMES } from '@/constants/vip'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { useLiveRefresh } from '@/composables/useLiveRefresh'
import { useContact } from '@/composables/useContact'
import { canOrderAction, useOrderActions } from '@/composables/useOrderActions'
import { copyText } from '@/utils/clipboard'
import { formatOrderOption, formatPrice, formatTime } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'
import { goBack } from '@/utils/nav'

const route = useRoute()
const router = useRouter()
const actions = useOrderActions()
const { showContact } = useContact()

const order = ref(null)
const loading = ref(true)
const showPay = ref(false)
const remain = ref(0)

const can = (action) => canOrderAction(order.value, action)
const revoked = computed(() => order.value?.status === 'refunded')
const service = computed(() => order.value?.goods.deliverMode === 'service')
// 被商家拒绝过、现在又不在退款中：把拒绝原因告诉买家
const rejected = computed(() => !!order.value?.refundRejectReason && !['refunding', 'refunded'].includes(order.value.status))

let revision = 0
function setOrder(o) {
  if (o.version != null && o.version < order.value?.version) return
  revision++
  order.value = o
  remain.value = can('pay') ? Math.max(0, o.expireAt - Date.now()) : 0
  if (!can('pay')) showPay.value = false
}

// 另一个标签页派单、接单时更新进度。较早的请求不能覆盖刚完成的支付或退款。
function onStorage(event) {
  if (event.key === 'h5shop:orders') load(true)
}

async function load(silent = false) {
  const request = ++revision
  try {
    const updated = await getOrder(route.params.id, { silent })
    if (request === revision) setOrder(updated)
  } catch (e) {
    if (request === revision && [401, 403, 404].includes(e?.code)) order.value = null
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  if (USE_MOCK) window.addEventListener('storage', onStorage)
  await load()
  // 从确认订单页 / 订单列表「去支付」过来，自动弹出收银台；随后去掉 ?pay=1，刷新页面不会再弹
  if (route.query.pay === '1') {
    if (can('pay')) showPay.value = true
    router.replace({ path: route.path })
  }
})
onUnmounted(() => window.removeEventListener('storage', onStorage))
useLiveRefresh(() => load(true))

function onPaid(o) {
  setOrder(o)
  const next = { delivering: '等待商家发货', completed: '已自动发货' }[o.status]
  showToast({ type: 'success', message: next ? `支付成功\n${next}` : '支付成功' })
  window.scrollTo({ top: 0 })
}

async function run(fn) {
  const updated = await fn(order.value)
  if (updated) setOrder(updated)
}
</script>

<template>
  <div class="page-with-bar">
    <van-nav-bar title="订单详情" left-arrow fixed placeholder right-text="刷新" @click-left="goBack(router, '/orders')" @click-right="load()" />

    <template v-if="order">
      <OrderStatus :order="order" :remain="remain" @expired="load()" />

      <div v-if="rejected" class="card reject">
        <van-icon name="info-o" class="reject-icon" />
        <div>
          <div class="reject-title">{{ service ? '售后申请未通过' : '商家拒绝了退款申请' }}</div>
          <div class="reject-reason">{{ order.refundRejectReason }}</div>
          <div class="muted">{{ formatTime(order.refundRejectedAt) }} · 有疑问可以联系客服</div>
        </div>
      </div>

      <ServiceProgress v-if="service" :order="order" />
      <TeamInfo v-if="REAL_BACKEND && service" :order="order" @updated="setOrder" @refresh="load()" />

      <div v-if="order.deliverables.length" class="card deliver" :class="{ revoked }">
        <h3 class="card-title">
          交付内容
          <van-tag v-if="revoked" type="default">已失效</van-tag>
        </h3>
        <div v-for="(g, gi) in order.deliverables" :key="gi" class="group">
          <div v-if="g.title" class="group-title">{{ g.title }}</div>
          <div v-for="f in g.fields" :key="f.label" class="field">
            <span class="label">{{ f.label }}</span>
            <span class="value">{{ f.value }}</span>
            <van-button v-if="!revoked" size="mini" round plain type="primary" @click="copyText(f.value)">复制</van-button>
          </div>
        </div>
      </div>

      <div class="card goods" @click="!order.goods.retired && router.push(`/goods/${order.goods.id}`)">
        <img :src="order.goods.image.url" alt="" />
        <div class="info">
          <div class="title ellipsis-2">{{ order.goods.title }}</div>
          <div v-if="order.goods.optionLabel" class="muted">{{ formatOrderOption(order.goods) }}</div>
          <div v-if="order.goods.retired" class="muted">历史商品 · 已下架</div>
          <div class="muted">¥{{ formatPrice(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }}</div>
        </div>
        <div class="amount">
          <span class="muted">{{ !service && order.paidAt ? '实付' : '订单金额' }}</span>
          <span class="price"><small>¥</small>{{ formatPrice(order.amount) }}</span>
        </div>
      </div>

      <van-cell-group v-if="service && order.goods.vipLevel != null" inset title="服务预约" class="kv-cells">
        <van-cell title="意向打手" :value="preferredBoosterNames(order) || '不指定'" />
        <van-cell title="下单时等级" :value="VIP_NAMES[order.goods.vipLevel]" />
        <template v-if="order.goods.rate < 100">
          <van-cell title="原价" :value="`¥${formatPrice(order.goods.basePrice * order.quantity)}`" />
          <van-cell :title="`${order.goods.benefit} · ${discountText(order.goods.rate)}`" :value="`−¥${formatPrice(order.goods.basePrice * order.quantity - order.amount)}`" />
        </template>
      </van-cell-group>

      <van-cell-group v-if="order.form?.length" inset title="下单信息" class="kv-cells">
        <van-cell v-for="field in order.form" :key="field.label" :title="field.label">
          <template #value>
            <span v-if="field.cleared" class="muted">订单结束，已清除</span>
            <span v-else-if="field.visible === 'serving' && field.value">已填写 · 已隐藏</span>
            <span v-else>{{ field.value || '未填写' }}</span>
          </template>
        </van-cell>
      </van-cell-group>

      <van-cell-group inset class="info-cells kv-cells" :title="REAL_BACKEND ? '订单信息 · 北京时间' : undefined">
        <van-cell title="订单编号" :value="order.id" is-link arrow-direction="" @click="copyText(order.id, '订单号已复制')">
          <template #right-icon><van-icon name="description-o" class="copy-icon" /></template>
        </van-cell>
        <van-cell title="交付方式" :value="deliverTag(order.goods.deliverMode)" />
        <van-cell title="下单时间" :value="formatTime(order.createdAt)" />
        <van-cell v-if="order.releasedAt != null" title="进入大厅时间" :value="formatTime(order.releasedAt)" />
        <van-cell v-if="service && order.startedAt" title="开始时间" :value="formatTime(order.startedAt)" />
        <template v-if="!service && order.paidAt">
          <van-cell title="支付时间" :value="formatTime(order.paidAt)" />
          <van-cell title="支付方式" value="模拟钱包" />
        </template>
        <van-cell v-if="order.deliveredAt" :title="service ? '完成时间' : '发货时间'" :value="formatTime(order.deliveredAt)" />
        <van-cell v-if="order.cancelledAt" title="取消时间" :value="formatTime(order.cancelledAt)" />
        <van-cell v-if="order.status === 'refunding'" :title="service ? '申请售后' : '申请退款'" :value="formatTime(order.refundRequestedAt)" />
        <van-cell v-if="order.refundedAt" :title="service ? '售后处理' : '退款时间'" :value="formatTime(order.refundedAt)" />
        <van-cell v-if="order.remark" title="备注" :value="order.remark" />
      </van-cell-group>

      <van-cell-group inset class="info-cells">
        <van-cell title="联系客服" icon="service-o" is-link @click="showContact" />
      </van-cell-group>

      <div v-if="can('cancel') || can('pay') || can('refund') || can('refundCancel') || can('rebuy')" class="fixed-bottom-bar">
        <van-button v-if="can('cancel')" round @click="run(actions.cancel)">取消订单</van-button>
        <van-button v-if="can('pay')" round type="primary" @click="showPay = true">去支付</van-button>
        <van-button v-if="can('refund')" round @click="run(actions.refund)">{{ service ? '申请售后' : '申请退款' }}</van-button>
        <van-button v-if="can('refundCancel')" round @click="run(actions.refundCancel)">{{ service ? '撤销申请' : '撤销退款申请' }}</van-button>
        <van-button v-if="can('rebuy')" round type="primary" plain @click="actions.rebuy(order)">再次购买</van-button>
      </div>
    </template>

    <van-loading v-else-if="loading" class="state" vertical>加载中...</van-loading>
    <van-empty v-else description="订单不存在">
      <van-button round type="primary" to="/orders">查看全部订单</van-button>
    </van-empty>

    <PayPanel v-if="can('pay')" v-model:show="showPay" :order="order" @success="onPaid" @expired="load()" />
  </div>
</template>

<style scoped>
.reject {
  display: flex;
  gap: 8px;
  font-size: 13px;
  line-height: 1.6;
  background: #fff7e8;
}
.reject-icon {
  margin-top: 3px;
  font-size: 16px;
  color: #ff976a;
}
.reject-title {
  font-weight: 600;
}
.reject-reason {
  color: var(--text-1);
  overflow-wrap: anywhere;
}
.reject .muted {
  font-size: 12px;
}
.deliver .card-title {
  display: flex;
  align-items: center;
  gap: 6px;
}
.group + .group {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed #ebedf0;
}
.group-title {
  margin-bottom: 4px;
  font-size: 12px;
  color: var(--text-3);
}
.field {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 13px;
}
.field .label {
  flex: none;
  width: 56px;
  color: var(--text-3);
}
.field .value {
  flex: 1;
  min-width: 0;
  font-family: Menlo, Consolas, monospace;
  word-break: break-all;
}
.revoked .value {
  color: var(--text-3);
  text-decoration: line-through;
}
.goods {
  display: flex;
  gap: 10px;
  align-items: center;
}
.goods img {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border-radius: 6px;
}
.goods .info {
  flex: 1;
  min-width: 0;
  font-size: 13px;
}
.goods .info .muted {
  margin-top: 6px;
  font-size: 12px;
}
.amount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: 12px;
}
.amount .price {
  font-size: 16px;
}
.info-cells {
  margin-top: 10px;
}
/* 标题列固定宽度，值列占满剩下的：18 位订单号一行放得下 */
.kv-cells :deep(.van-cell__title) {
  flex: none;
  width: 5em;
}
.kv-cells :deep(.van-cell__value) {
  flex: 1;
  overflow-wrap: anywhere;
}
.copy-icon {
  margin-left: 4px;
  font-size: 16px;
  line-height: inherit;
  color: var(--text-3);
}
.state {
  padding: 80px 0;
}
</style>
