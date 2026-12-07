<script setup>
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { showToast } from 'vant'
import { REFUND_REASONS } from '@/constants/order'
import { finishRefundSheet, OTHER_REASON, refundSheet as s } from '@/composables/useRefundReason'

const route = useRoute()
const needNote = computed(() => s.reason === OTHER_REASON)

// 弹层挂在 App 上，换页面（包括按手机返回键）时要当作取消关掉，不然会盖在下一个页面上
watch(
  () => route.fullPath,
  () => {
    if (s.show) finishRefundSheet(null)
  },
)

function submit() {
  if (!s.reason) return showToast('请选择退款原因')
  const note = s.note.trim()
  if (needNote.value && !note) return showToast('请写一下退款原因')
  finishRefundSheet(needNote.value ? note : note ? `${s.reason}：${note}` : s.reason)
}

// 点遮罩、点关闭都算取消
function onShowChange(v) {
  if (!v) finishRefundSheet(null)
}
</script>

<template>
  <van-popup
    :show="s.show"
    position="bottom"
    round
    closeable
    safe-area-inset-bottom
    class="refund-sheet"
    @update:show="onShowChange"
  >
    <div class="title">申请退款</div>
    <div class="tip">
      {{
        s.delivering
          ? '提交后由商家审核，同意后款项原路退回。'
          : '提交后由商家审核；同意后款项原路退回，这个订单的兑换码 / 链接随之失效。'
      }}
    </div>
    <van-radio-group v-model="s.reason">
      <van-cell-group inset>
        <van-cell v-for="r in REFUND_REASONS" :key="r" :title="r" clickable @click="s.reason = r">
          <template #right-icon><van-radio :name="r" /></template>
        </van-cell>
      </van-cell-group>
    </van-radio-group>
    <van-cell-group inset class="note">
      <van-field
        v-model="s.note"
        type="textarea"
        rows="2"
        autosize
        :maxlength="needNote ? 50 : 30"
        show-word-limit
        :placeholder="needNote ? '请写一下退款原因（必填）' : '补充说明（选填）'"
      />
    </van-cell-group>
    <div class="actions">
      <van-button block round type="primary" @click="submit">提交申请</van-button>
    </div>
  </van-popup>
</template>

<style scoped>
.refund-sheet {
  padding: 16px 0 8px;
  background: var(--page-bg, #f7f8fa);
}
.title {
  font-size: 16px;
  font-weight: 600;
  text-align: center;
}
.tip {
  margin: 8px 16px 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-3);
}
.note {
  margin-top: 10px;
}
.actions {
  padding: 16px;
}
</style>
