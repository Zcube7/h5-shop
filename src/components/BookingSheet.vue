<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showImagePreview } from 'vant'
import { createOrder } from '@/api/order'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { servicePrice, discountText } from '@/constants/vip'
import { formatOptionLabel, formatPrice } from '@/utils/format'
import { demoFormValues } from '@/utils/demoForm'
import { matchesBoosterName } from '@/utils/orderBoosters'
import BoosterAvatar from './BoosterAvatar.vue'

const props = defineProps({
  goods: { type: Object, required: true },
  preferredId: { type: String, default: '' },
})
const emit = defineEmits(['refresh'])
const router = useRouter()
const show = ref(false)
const scrollEl = ref(null)
const step = ref(1)
const selection = ref(null)
const boosterIds = ref([])
const boosterSearch = ref('')
const searchInput = ref(null)
const searching = computed(() => !!boosterSearch.value.trim())
const visibleBoosters = computed(() => searching.value
  ? props.goods.boosters.filter((b) => matchesBoosterName(b.name, boosterSearch.value))
  : props.goods.boosters)
const qty = ref(1)
const values = ref([])
const remark = ref('')
const booking = reactive({ contactType: 'qq', contact: '', gameId: '', teamCode: '' })
let lastAttempt = null
watch(show, (visible) => {
  if (visible || !REAL_BACKEND) return
  lastAttempt = null
  booking.contact = booking.gameId = booking.teamCode = remark.value = ''
  values.value = []
})
const busy = ref(false)
const error = ref('')
const item = computed(() => props.goods.options.find((o) => o.id === selection.value))
const selectedBoosters = computed(() => boosterIds.value.map((id) => props.goods.boosters.find((b) => b.id === id)).filter(Boolean))
const selectedNames = computed(() => selectedBoosters.value.map((b) => b.name).join('、'))
const full = computed(() => boosterIds.value.length >= 2)
const quote = computed(() => item.value ? servicePrice(item.value, selectedBoosters.value) : null)
const amount = computed(() => quote.value?.price * qty.value || 0)
const groups = computed(() => {
  const map = new Map()
  for (const o of props.goods.options) {
    const key = o.group || '服务价位'
    if (!map.has(key)) map.set(key, [])
    map.get(key).push({ ...o, quote: servicePrice(o, selectedBoosters.value) })
  }
  return map
})

function limits(o) {
  return [o.minVip && `VIP${o.minVip} 起`, o.limit && `每人限 ${o.limit}`, o.dailyLimit && `每日限 ${o.dailyLimit}`,
    o.weeklyLimit && `每周限 ${o.weeklyLimit}`].filter(Boolean).join(' · ')
}

function changeStep(n) {
  boosterSearch.value = ''
  step.value = n
  nextTick(() => scrollEl.value?.scrollTo(0, 0))
}

function clearSearch() {
  boosterSearch.value = ''
  searchInput.value?.focus()
}

function choose(option) {
  if (option.blocked) return
  selection.value = option.id
  qty.value = Math.min(qty.value, option.max)
  error.value = ''
}

function toggleBooster(id) {
  if (busy.value) return
  if (!id) boosterIds.value = []
  else if (boosterIds.value.includes(id)) boosterIds.value = boosterIds.value.filter((value) => value !== id)
  else if (!full.value) boosterIds.value.push(id)
  error.value = ''
}

function open() {
  Object.assign(booking, { contactType: 'qq', contact: '', gameId: '', teamCode: '' })
  lastAttempt = null
  values.value = props.goods.form.map(() => '')
  remark.value = ''
  boosterIds.value = props.goods.boosters.some((b) => b.id === props.preferredId) ? [props.preferredId] : []
  error.value = props.preferredId && !boosterIds.value.length ? '所选打手当前无法接单，可在下一步重新选择' : ''
  qty.value = props.goods.min
  selection.value = null
  changeStep(1)
  show.value = true
}
defineExpose({ open })
// 价位或下单条件变化需要重新确认。打手状态单独处理，保留仍可接单的搭档和已填资料。
function bookingTerms(goods) {
  const { id, categoryId, title, unit, min, limit, options, vip, form } = goods
  return JSON.stringify([id, categoryId, title, unit, min, limit, options, vip, form])
}
watch(() => props.goods, (updated, previous) => {
  if (!show.value || busy.value) return
  if (!updated.onSale || !updated.options.length || !updated.vip) {
    show.value = false
    return
  }
  if (bookingTerms(updated) !== bookingTerms(previous)) {
    open()
    error.value = '商品或权益信息已更新，请重新选择价位'
    return
  }
  const removed = previous.boosters.filter((b) => boosterIds.value.includes(b.id) && !updated.boosters.some((s) => s.id === b.id))
  if (removed.length) {
    boosterIds.value = selectedBoosters.value.map((b) => b.id)
    error.value = removed.map((b) => b.name).join('、') + ' 暂时无法接单，请确认人选'
  } else if (selectedBoosters.value.some((b) => b.family !== previous.boosters.find((s) => s.id === b.id)?.family)) {
    error.value = '小窝成员已更新，请确认人选和金额'
  }
})

function benefits() {
  showImagePreview({ images: ['./vip/benefits.jpg'], closeable: true, showIndex: false })
}

async function submit() {
  if (busy.value || !item.value || item.value.blocked) return
  if (step.value === 1) return changeStep(2)
  const data = props.goods
  if (REAL_BACKEND) {
    for (const [key, label] of [['contact', '联系方式'], ['gameId', '游戏 ID'], ['teamCode', '组队码']]) {
      const length = [...booking[key].trim()].length
      if (!length || length > 50) {
        error.value = label + '需填写 1 至 50 个字符'
        scrollEl.value?.querySelector('.' + key + ' input')?.focus()
        return
      }
    }
  }
  const missing = data.form.findIndex((f, i) => f.required && !values.value[i]?.trim())
  if (missing >= 0) {
    error.value = '请填写' + data.form[missing].label
    scrollEl.value?.querySelectorAll('.order-field input')[missing]?.focus()
    return
  }
  busy.value = true
  error.value = ''
  try {
    const payload = {
      goodsId: data.id, quantity: qty.value, optionId: item.value.id,
      preferredBoosterIds: [...boosterIds.value], expectedAmount: amount.value,
      form: values.value.map((v) => v.trim()), remark: remark.value.trim(),
      ...(REAL_BACKEND && {
        contactType: booking.contactType, contact: booking.contact.trim(),
        gameId: booking.gameId.trim(), teamCode: booking.teamCode.trim(),
      }),
    }
    // 网络中断后原样重试沿用请求编号。只在本次弹窗的内存中保存。
    if (REAL_BACKEND) {
      const signature = JSON.stringify(payload)
      if (lastAttempt?.signature !== signature) lastAttempt = { signature, key: crypto.randomUUID() }
    }
    const order = await createOrder(payload, { idempotencyKey: lastAttempt?.key })
    lastAttempt = null
    show.value = false
    await router.push('/order/' + order.id)
  } catch (e) {
    if ([404, 409].includes(e?.code)) {
      show.value = false
      emit('refresh')
    } else error.value = e?.message || '提交失败，请重试'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <van-popup v-model:show="show" round position="bottom" teleport="body" :close-on-click-overlay="!busy" class="booking-sheet">
    <div class="booking">
      <header>
        <button v-if="step === 2" type="button" aria-label="返回选择价位" :disabled="busy" @click="changeStep(1)"><van-icon name="arrow-left" /></button>
        <img v-else :src="goods.image.url" alt="" />
        <div class="heading">
          <h2>{{ step === 1 ? '选择价位' : '选择打手' }}<small>{{ step }} / 2</small></h2>
          <span>{{ selectedNames ? selectedNames + ' · ' : '' }}{{ goods.title }}</span>
        </div>
        <button type="button" aria-label="关闭" :disabled="busy" @click="show = false"><van-icon name="cross" /></button>
      </header>
      <div v-if="goods.vip" class="member">
        <van-icon name="vip-card-o" size="18" />
        <strong>{{ goods.vip.name }}{{ goods.vip.level ? '' : '用户' }}</strong>
        <span v-if="quote?.benefit">{{ quote.benefit }} {{ discountText(quote.rate) }}</span>
        <span v-else-if="goods.vip.weeklyUsed">本周趣味单优惠已用</span>
        <button type="button" @click="benefits">VIP 权益 <van-icon name="arrow" /></button>
      </div>

      <div ref="scrollEl" class="body">
        <template v-if="step === 1">
          <p v-if="goods.userLimit" class="hint">本商品每人累计限购 {{ goods.userLimit }} {{ goods.unit }}</p>
          <section v-for="[name, options] in groups" :key="name">
            <h3>{{ name }}</h3>
            <div class="choices">
              <button
                v-for="option in options" :key="option.id" type="button" class="choice"
                :disabled="!!option.blocked" :aria-pressed="option.id === selection" @click="choose(option)"
              >
                <span class="money">¥{{ formatPrice(option.quote.price) }}<small>/{{ goods.unit }}</small></span>
                <b>{{ formatOptionLabel(option.label) }}</b>
                <span v-if="option.blocked" class="rule">{{ option.blocked }}</span>
                <template v-else>
                  <span v-if="limits(option)" class="rule">{{ limits(option) }}</span>
                  <span v-if="option.quote.rate < 100" class="saving">{{ discountText(option.quote.rate) }} <s>¥{{ formatPrice(option.price) }}</s></span>
                  <span v-else-if="option.familyRate" class="saving">小窝打手 {{ discountText(option.familyRate) }}</span>
                </template>
                <van-icon v-if="option.id === selection" name="checked" class="check" />
              </button>
            </div>
          </section>
        </template>
        <template v-else-if="item">
          <div class="summary">
            <span>{{ [item.group, formatOptionLabel(item.label)].filter(Boolean).join(' · ') }}</span>
            <b>× {{ qty }} {{ goods.unit }}</b>
          </div>
          <h3 class="people-title">
            意向打手<small>选填，最多 2 人</small>
            <span aria-live="polite">已选 {{ boosterIds.length }}/2</span>
          </h3>
          <div v-if="goods.boosters.length" class="booster-search" role="search">
            <van-icon name="search" size="18" />
            <input ref="searchInput" v-model="boosterSearch" type="search" autocomplete="off" enterkeyhint="search"
              placeholder="搜索打手昵称" aria-label="搜索打手昵称" :disabled="busy" maxlength="40" />
            <button v-if="boosterSearch" type="button" aria-label="清空搜索" :disabled="busy" @click="clearSearch">
              <van-icon name="clear" size="17" />
            </button>
          </div>
          <div v-if="searching && selectedBoosters.length" class="picked">
            已选
            <button v-for="b in selectedBoosters" :key="b.id" type="button" :aria-label="'取消选择' + b.name"
              :disabled="busy" @click="toggleBooster(b.id)">{{ b.name }} <van-icon name="cross" /></button>
          </div>
          <div v-if="searching && !visibleBoosters.length" class="no-match" role="status">
            没有匹配的打手
            <button type="button" :disabled="busy" @click="clearSearch">查看全部</button>
          </div>
          <div v-else class="choices" role="group" aria-label="意向打手">
            <button v-if="!searching" type="button" class="choice person" :aria-pressed="!boosterIds.length" :disabled="busy" @click="toggleBooster()">
              <van-icon name="friends-o" class="avatar" /><b>不指定</b>
              <van-icon v-if="!boosterIds.length" name="checked" class="check" />
            </button>
            <button
              v-for="b in visibleBoosters" :key="b.id" type="button" class="choice person"
              :aria-pressed="boosterIds.includes(b.id)" :disabled="busy || (full && !boosterIds.includes(b.id))" @click="toggleBooster(b.id)"
            >
              <span class="avatar" aria-hidden="true"><BoosterAvatar :id="b.id" :name="b.name" :avatar="b.avatar" :kook-avatar="b.kookAvatar" /></span>
              <b>{{ b.name }}<small v-if="b.family">小窝</small><span v-if="b.rank" class="rank">{{ b.rank }}</span></b>
              <van-icon v-if="boosterIds.includes(b.id)" name="checked" class="check" />
            </button>
          </div>
          <p v-if="!goods.boosters.length" class="hint">暂无可接单打手，可不指定，由客服后续安排。</p>
          <p v-else-if="goods.boosters.length === 1" class="hint">当前仅 1 人可接单，也可不指定，由客服安排。</p>
          <p v-else class="hint">{{ full ? '已选满，点已选打手可取消后换人。' : '可同时选择两名打手。' }}最终安排以客服派单为准。</p>
          <h3 v-if="REAL_BACKEND || goods.form.length">下单资料
            <button v-if="USE_MOCK" class="demo" type="button" @click="values = demoFormValues(goods.form)">填入演示资料</button>
          </h3>
          <p v-if="goods.form.length && USE_MOCK" class="hint">本地演示，请勿填写真实账号、密码或联系方式。</p>
          <div v-if="REAL_BACKEND" class="booking-info" @input="error = ''">
            <div class="contact-options" role="group" aria-label="联系方式">
              <span>联系方式</span>
              <button v-for="kind in ['qq', 'wechat']" :key="kind" type="button" :aria-pressed="booking.contactType === kind"
                :disabled="busy" @click="booking.contactType = kind">{{ kind === 'qq' ? 'QQ' : '微信' }}</button>
            </div>
            <van-field v-model="booking.contact" class="contact" :label="booking.contactType === 'qq' ? 'QQ 号' : '微信号'" required
              maxlength="50" autocomplete="off" :disabled="busy" placeholder="仅供客服联系你" />
            <van-field v-model="booking.gameId" class="gameId" label="游戏 ID" required maxlength="50"
              autocomplete="off" :disabled="busy" placeholder="填写游戏内 ID" />
            <van-field v-model="booking.teamCode" class="teamCode" label="组队码" required maxlength="50"
              autocomplete="off" :disabled="busy" placeholder="可在订单详情更新" />
            <p class="hint">联系方式仅你、客服和管理员可见。服务进行中，接单打手可查看游戏 ID 和组队码。请勿填写密码或验证码。</p>
          </div>
          <van-field v-for="(field, i) in goods.form" :key="field.label" v-model="values[i]" :label="field.label" class="order-field"
            :type="field.label.includes('密码') ? 'password' : 'text'" autocomplete="off" :required="field.required"
            :disabled="busy" maxlength="50" :placeholder="(field.required ? '请填写' : '选填') + (field.visible === 'staff' ? '，仅客服可见' : '')" @update:model-value="error = ''" />
          <van-field v-model="remark" label="备注" placeholder="选填，如期望开局时间" maxlength="50" :disabled="busy" />
        </template>
      </div>

      <footer>
        <div v-if="step === 1 && item && goods.limit > 1" class="quantity">
          <span>数量（{{ goods.unit }}）<small>本次最多 {{ item.max }}</small></span>
          <van-stepper v-model="qty" :min="goods.min" :max="item.max" integer :disable-input="true" />
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-if="step === 2" class="hint">提交后由客服派单。打手接单后，客服会联系你线下结算，再安排开始服务。</p>
        <div class="actions">
          <div v-if="item" class="total" aria-live="polite">
            <span>合计 <b>¥{{ formatPrice(amount) }}</b></span>
            <small v-if="quote.rate < 100">已优惠 ¥{{ formatPrice(item.price * qty - amount) }}</small>
          </div>
          <span v-else class="prompt">{{ goods.options.some(o => !o.blocked) ? '请选择一个价位' : '暂无可购价位' }}</span>
          <van-button round type="primary" :loading="busy" :disabled="!item || !!item.blocked" @click="submit">{{ step === 1 ? '下单' : '提交订单' }}</van-button>
        </div>
      </footer>
    </div>
  </van-popup>
</template>

<style scoped>
.booking {
  display: flex;
  flex-direction: column;
  max-height: 88vh;
  max-height: 88dvh;
  color: #1b3031;
  font-size: 14px;
  --van-field-label-width: 80px;
  --van-cell-horizontal-padding: 8px;
}
header, .member, .actions, .quantity, .summary, .person {
  display: flex;
  align-items: center;
  gap: 10px;
}
header { padding: 16px; }
header img { width: 46px; height: 46px; object-fit: cover; object-position: top; border-radius: 9px; }
button:not(.van-button) { cursor: pointer; font: inherit; border: 0; padding: 0; color: inherit; background: none; }
header button:not(.van-button) { flex: none; width: 32px; height: 32px; background: #f3f5f6; border-radius: 50%; }
.heading { min-width: 0; flex: 1; }
.heading span { display: block; font-size: 12px; color: var(--text-2); line-height: 1.4; overflow-wrap: anywhere; }
h2, h3, p { margin: 0; }
h2 { font-size: 18px; margin-bottom: 4px; }
h3 { font-size: 15px; margin: 18px 0 10px; }
small { margin-left: 6px; font-size: 12px; color: #808a90; font-weight: normal; }
.member { margin-inline: 16px; padding: 10px 12px; gap: 5px; color: #564091; background: #f3f0ff; border-radius: 10px; font-size: 12px; }
.member button:not(.van-button) { margin-left: auto; white-space: nowrap; }
.member strong { white-space: nowrap; }
.body { min-height: 0; padding: 0 16px 16px; overflow-y: auto; overscroll-behavior: contain; }
.choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
button.choice {
  position: relative;
  text-align: left;
  padding: 11px 21px 11px 12px;
  border-radius: 11px;
  border: 1px solid #e7ebed;
  background: #f8f9fa;
  overflow-wrap: anywhere;
}
.choice:only-child { grid-column: 1 / -1; }
button.choice[aria-pressed="true"] { border-color: var(--brand); background: var(--brand-tint); color: var(--brand-ink); }
button.choice:disabled { color: #84888b; background: #f6f6f6; cursor: default; }
.choice:disabled .money { color: inherit; }
.check { position: absolute; right: 6px; top: 9px; color: var(--brand); }
.money { display: block; color: #df421d; font-size: 16px; font-weight: 700; margin-bottom: 6px; }
.money small { margin-left: 3px; font-size: 11px; }
.rule, .saving, .hint, .total small { display: block; font-size: 12px; line-height: 1.55; margin: 5px 0 0; color: #697378; }
.saving, .total small { color: #7054ad; }
.hint { margin-top: 10px; }
.avatar { flex: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; overflow: hidden; color: #14665c; background: #dff2ed; }
.person b { min-width: 0; line-height: 1.4; }
.person small { display: inline-block; white-space: nowrap; }
.person .rank { display: block; font-weight: 500; font-size: 11px; color: #97540a; }
.person .check { top: 50%; transform: translateY(-50%); }
.people-title { display: flex; align-items: center; }
.people-title span { margin-left: auto; color: #c93e12; font-size: 13px; font-weight: 500; }
.booster-search, .picked, .picked button { display: flex; align-items: center; gap: 7px; }
.booster-search { padding: 0 10px; border-radius: 10px; background: #f4f6f8; margin-bottom: 10px; color: #69757d; }
.booster-search:focus-within { box-shadow: inset 0 0 0 1px var(--brand); }
.booster-search input { flex: 1; min-width: 0; height: 38px; background: transparent; border: 0; outline: 0; color: #1b3031; font: inherit; }
.booster-search input::-webkit-search-cancel-button { display: none; }
.booster-search button { width: 30px; height: 38px; }
.picked { flex-wrap: wrap; color: #697378; margin-bottom: 10px; font-size: 13px; }
.picked button:not(.van-button) { max-width: 100%; overflow-wrap: anywhere; padding: 6px 10px; border-radius: 16px; color: var(--brand-ink); background: var(--brand-tint); }
.no-match { text-align: center; padding: 18px 0; color: #697378; font-size: 13px; }
.no-match button:not(.van-button) { margin-left: 6px; color: #c93e12; }
.person:disabled { opacity: .55; }
.summary, .quantity, .actions { justify-content: space-between; }
.summary { margin-top: 14px; padding: 12px; background: #f5f7f8; border-radius: 8px; overflow-wrap: anywhere; }
.summary b { white-space: nowrap; }
button.demo { float: right; color: #c93e12; font-size: 13px; }
.contact-options { display: flex; align-items: center; gap: 8px; padding: 6px 8px; }
.contact-options span { width: var(--van-field-label-width); }
.contact-options button:not(.van-button) { flex: 1; min-height: 34px; padding: 5px; border-radius: 8px; color: #495652; background: #f4f5f6; }
.contact-options button:not(.van-button)[aria-pressed=true] { background: var(--brand-tint); color: var(--brand-ink); box-shadow: inset 0 0 0 1px var(--brand); }
footer { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid #eceff0; }
footer p.hint, footer p[role="alert"], .quantity { margin: 0 0 10px; }
footer p[role="alert"] { color: var(--price); font-size: 13px; }
.actions .van-button { width: 44%; font-weight: 600; }
.total b { font-size: 20px; color: var(--price); }
.prompt { color: var(--text-2); }
@media (max-width: 350px) {
  button.choice { padding-left: 8px; font-size: 13px; }
  .actions .van-button { width: 40%; }
  .total b { font-size: 17px; }
}
@media (max-height: 440px) {
  .booking { max-height: 100dvh; }
  header { padding-block: 8px; }
  footer { padding-block: 8px calc(8px + env(safe-area-inset-bottom)); }
}
</style>
