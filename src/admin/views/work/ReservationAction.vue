<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { formatOrderOption } from '@/utils/format'
import { preferredBoosterNames } from '@/utils/orderBoosters'
import { workApi } from '../../api'
import { yuan } from '../../utils/fmt'
import { hallSizeOf, needsPair } from '../../utils/hallLink'

const props = defineProps({
  order: { type: Object, required: true },
  disabled: Boolean,
})
const emit = defineEmits(['done'])
const open = ref(false)
const busy = ref(false)
const size = ref(2)
const action = computed(() => ['release', 'start'].find((key) => props.order.actions?.includes(key)))
const releasing = computed(() => action.value === 'release')
const title = computed(() => releasing.value ? '开放报名' : '开始服务')
const assignment = computed(() => ({
  status: props.order.status, stateAt: props.order.stateAt, ids: props.order.boosterIds || [],
}))
const snapshot = ref(null)
const pairOnly = computed(() => needsPair(props.order))
const canSubmit = computed(() => {
  if (!open.value || !action.value || props.disabled || busy.value) return false
  return releasing.value ? size.value === 2 || (size.value === 1 && !pairOnly.value) : !!snapshot.value?.ids.length
})

function review() {
  if (!action.value || props.disabled || open.value || busy.value) return
  size.value = hallSizeOf(props.order)
  snapshot.value = assignment.value
  open.value = true
}

// 派单台会刷新报名人数。仅当核对的订单、金额或操作变化时要求重新确认。
watch([() => props.order.id, () => props.order.amount, () => props.order.version, action, () => JSON.stringify(assignment.value)], () => {
  if (!open.value || busy.value) return
  open.value = false
  ElMessage.info('订单已变化，请重新核对')
})

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  const { id, amount, version } = props.order
  const release = releasing.value
  try {
    const updated = release
      ? await workApi.release(id, size.value, amount, version)
      : await workApi.start(id, snapshot.value, version)
    open.value = false
    ElMessage.success(release ? '已开放报名，可在派单台选择打手' : '服务已开始')
    emit('done', updated)
  } catch (err) {
    // 请求层已提示错误。冲突时通知父页面重新获取最新订单。
    if (err?.code === 409) {
      open.value = false
      emit('done', null)
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <template v-if="action">
    <el-button type="primary" :plain="releasing" :disabled="disabled" :loading="busy" @click.stop="review">{{ title }}</el-button>
    <el-dialog
      v-model="open"
      :title="title"
      width="min(460px, calc(100vw - 24px))"
      top="6vh"
      append-to-body
      :close-on-click-modal="false"
      :close-on-press-escape="!busy"
      :show-close="!busy"
    >
      <div class="review">
        <div class="summary">
          <strong>{{ order.goods.title }}</strong>
          <div v-if="order.goods.optionLabel" class="option">{{ formatOrderOption(order.goods) }}</div>
          <dl>
            <dt>订单号</dt>
            <dd class="mono">{{ order.id }}</dd>
            <dt>{{ releasing ? '指定打手' : '接单打手' }}</dt>
            <dd>{{ releasing ? (preferredBoosterNames(order) || '未指定') : order.boosters.map((b) => b.name).join('、') }}</dd>
            <dt>订单总额</dt>
            <dd class="total">
              <b class="money">{{ yuan(order.amount) }}</b>
              <span>{{ yuan(order.goods.price) }} × {{ order.quantity }} {{ order.goods.unit }}</span>
            </dd>
          </dl>
        </div>
        <template v-if="releasing">
          <div class="size">
            <span>需要打手</span>
            <el-radio-group v-model="size" :disabled="busy" aria-label="大厅需要人数">
              <el-radio-button :value="1" :disabled="pairOnly">1 人</el-radio-button>
              <el-radio-button :value="2">2 人</el-radio-button>
            </el-radio-group>
          </div>
          <p v-if="pairOnly">买家已指定两名打手，本单需 2 人。</p>
          <p>开放后打手可以在抢单大厅报名，最终人选由客服决定。也可以关闭此窗口，直接派单。</p>
        </template>
        <template v-else>
          <p>打手已全部接单。请先在平台外处理好收款，再开始服务。</p>
          <p>开始后将计时，打手可查看服务资料并报单。系统不会收款或扣款。</p>
        </template>
      </div>
      <template #footer>
        <el-button :disabled="busy" @click="open = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!canSubmit" @click="submit">
          {{ releasing ? '确认开放报名' : '确认开始服务' }}
        </el-button>
      </template>
    </el-dialog>
  </template>
</template>

<style scoped>
.review {
  max-height: calc(88vh - 126px);
  max-height: calc(88dvh - 126px);
  overflow-y: auto;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.6;
}
.summary {
  padding: 12px 14px;
  margin-bottom: 14px;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-light);
  border-radius: 8px;
}
.summary dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 12px;
  align-items: baseline;
  margin: 10px 0 0;
  font-size: 13px;
}
.summary dd {
  margin: 0;
}
.summary dt, .option, .total span, .review p {
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.total, .size {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: center;
}
.total b {
  font-size: 18px;
}
.size {
  margin-bottom: 12px;
}
.review p {
  margin: 10px 0;
}
</style>
