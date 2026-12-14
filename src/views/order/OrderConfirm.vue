<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getGoodsDetail } from '@/api/goods'
import { createOrder } from '@/api/order'
import { USE_MOCK } from '@/config'
import { deliverTag, FORM_VISIBLE_TEXT } from '@/constants/order'
import { demoFormValues } from '@/utils/demoForm'
import { formatPrice } from '@/utils/format'
import { goBack } from '@/utils/nav'

const route = useRoute()
const router = useRouter()

const goods = ref(null)
const loading = ref(true)
const qty = ref(1)
const remark = ref('')
const orderForm = ref(null)
const values = ref([])
const submitting = ref(false)

const total = computed(() => (goods.value ? goods.value.price * qty.value : 0))
// 数量上限 = 限购数和库存里较小的那个（stock 为 null 表示不限库存）
const minQty = computed(() => goods.value?.min || 1)
const maxQty = computed(() => Math.max(minQty.value, Math.min(goods.value.remainingLimit ?? goods.value.limit, goods.value.stock ?? Infinity)))
// 不能买的原因：已下架 / 已售罄
const blocked = computed(() => (!goods.value.onSale ? '已下架' : goods.value.stock === 0 ? '已售罄' : goods.value.purchaseBlock || ''))
const manual = computed(() => goods.value.deliverMode === 'manual')
const quantityHint = computed(() => {
  const { limit, stock } = goods.value
  return stock === null ? `每单最多 ${limit} 件` : `每单最多 ${limit} 件 · 库存 ${stock} 件`
})

// 陪玩和人工代充都可以有下单字段。提交时保留空的选填项，和商品定义一一对应。
const fields = computed(() => goods.value?.form || [])
const rulesFor = (field) => [
  { required: field.required, formatter: (v) => v.trim(), message: `请填写${field.label}` },
  { validator: (v) => [...v.trim()].length <= 50, message: '最多填写 50 个字' },
]

let loadId = 0
async function loadGoods(id, quantity) {
  const requestId = ++loadId
  const detail = id ? await getGoodsDetail(id).catch(() => null) : null
  if (requestId !== loadId) return
  if (detail?.deliverMode === 'service') {
    router.replace({ path: `/goods/${detail.id}`, query: { book: '1' } })
    return
  }
  goods.value = detail
  loading.value = false
  values.value = fields.value.map(() => '')
  if (detail) {
    const q = parseInt(quantity, 10)
    qty.value = Number.isFinite(q) ? Math.min(Math.max(q, minQty.value), maxQty.value) : minQty.value
  }
}

watch(
  () => route.query.goodsId,
  (id) => {
    goods.value = null
    loading.value = true
    submitting.value = false
    remark.value = ''
    values.value = []
    loadGoods(id, route.query.qty)
  },
  { immediate: true },
)

async function submit() {
  if (!goods.value || submitting.value || blocked.value) return
  const item = goods.value
  submitting.value = true
  try {
    const form = values.value.map((v) => v.trim())
    const order = await createOrder({ goodsId: item.id, quantity: qty.value, remark: remark.value.trim(), form })
    if (item !== goods.value) return
    // 用 replace：从订单页返回时直接回到商品详情，不会回到这里重复下单
    router.replace({ path: `/order/${order.id}`, query: { pay: '1' } })
  } catch (e) {
    if (item !== goods.value) return
    // 库存刚被别人买走、商品刚下架：刷新一下商品信息，数量上限跟着变
    if (e?.code === 409) await loadGoods(item.id, qty.value)
    submitting.value = false
  }
}
</script>

<template>
  <div class="page-with-bar">
    <van-nav-bar title="确认订单" left-arrow fixed placeholder @click-left="goBack(router)" />

    <template v-if="goods">
      <van-notice-bar v-if="blocked" color="#ee0a24" background="#fff1f0" left-icon="warning-o" :scrollable="false" wrapable>
        商品{{ blocked }}，暂时不能购买。
      </van-notice-bar>
      <van-notice-bar v-else left-icon="info-o" :scrollable="false" wrapable>
        {{
          manual
            ? `虚拟商品，付款后由商家人工发货${goods.deliverTip ? `（${goods.deliverTip}）` : ''}，无需填写收货地址。`
            : '虚拟商品，付款后自动发货，无需填写收货地址。'
        }}
      </van-notice-bar>

      <div class="card goods">
        <img :src="goods.image.url" alt="" />
        <div class="info">
          <div class="title ellipsis-2">{{ goods.title }}</div>
          <div class="muted">{{ goods.subtitle }}</div>
          <div class="price"><small>¥</small>{{ formatPrice(goods.price) }}</div>
        </div>
      </div>

      <van-cell-group inset>
        <van-cell class="quantity" :title="goods.unit === '小时' ? '购买时长' : '购买数量'" :label="quantityHint" center>
          <template #value>
            <van-stepper v-model="qty" :min="minQty" :max="maxQty" integer :disabled="!!blocked || submitting" />
          </template>
        </van-cell>
        <van-cell title="交付方式" :value="goods.deliverFields.length ? `${deliverTag(goods.deliverMode)} · ${goods.deliverFields.join(' + ')}` : deliverTag(goods.deliverMode)" />
      </van-cell-group>

      <van-form
        ref="orderForm"
        autocomplete="off"
        :submit-on-enter="false"
        :disabled="!!blocked || submitting"
        scroll-to-error
        scroll-to-error-position="center"
        @submit="submit"
      >
        <van-cell-group v-if="fields.length" inset>
          <template #title>
            <div class="form-heading">
              <span>下单信息 · 每项最多 50 字</span>
              <van-button v-if="USE_MOCK" size="small" type="primary" plain round :disabled="!!blocked || submitting" @click="values = demoFormValues(fields)">
                填入演示资料
              </van-button>
            </div>
            <div v-if="USE_MOCK" class="demo-hint">演示订单会保存在本机浏览器，请只填写虚构资料。</div>
          </template>
          <van-field
            v-for="(field, i) in fields"
            :key="field.label"
            v-model="values[i]"
            :name="`field-${i}`"
            :label="field.label"
            :required="field.required"
            :rules="rulesFor(field)"
            :placeholder="field.required ? '请填写' : '选填'"
            :type="field.label.includes('密码') ? 'password' : 'text'"
            :autocomplete="field.label.includes('密码') ? 'new-password' : 'off'"
            autocapitalize="off"
            autocorrect="off"
            :spellcheck="false"
          >
            <template #extra>
              <span class="visibility">{{ FORM_VISIBLE_TEXT[field.visible] }}</span>
            </template>
          </van-field>
        </van-cell-group>
        <van-cell-group inset class="sum">
          <van-field v-model="remark" label="备注" placeholder="选填，最多 50 字" maxlength="50" />
          <van-cell title="商品金额" :value="`¥${formatPrice(total)}`" />
        </van-cell-group>
      </van-form>

      <van-submit-bar
        :price="total"
        :button-text="blocked || '提交订单'"
        :disabled="!!blocked"
        :loading="submitting"
        safe-area-inset-bottom
        @submit="orderForm.submit()"
      />
    </template>

    <van-loading v-else-if="loading" class="state" vertical>加载中...</van-loading>
    <van-empty v-else description="商品不存在或已下架">
      <van-button round type="primary" to="/home">回推荐页</van-button>
    </van-empty>
  </div>
</template>

<style scoped>
.goods {
  display: flex;
  gap: 12px;
}
.goods img {
  width: 88px;
  height: 88px;
  object-fit: cover;
  border-radius: 8px;
}
.info {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  font-size: 14px;
}
.info .muted {
  margin-top: 4px;
  font-size: 12px;
}
.info .price {
  margin-top: auto;
  font-size: 16px;
}
.quantity :deep(.van-cell__value) {
  flex: none;
  margin-left: 6px;
}
@media (max-width: 360px) {
  .van-form {
    --van-field-label-width: 5.8em;
    --van-field-label-margin-right: 6px;
  }
}
.form-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.demo-hint {
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-2);
}
.visibility {
  flex: none;
  margin-left: 8px;
  font-size: 12px;
  color: var(--text-2);
}
.sum {
  margin-top: 10px;
}
.state {
  padding: 80px 0;
}
</style>
