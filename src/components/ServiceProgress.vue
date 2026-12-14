<script setup>
import { computed } from 'vue'
import { showImagePreview } from 'vant'
import ServiceSteps from './ServiceSteps.vue'
import { SERVICE_STATUSES } from '@/constants/order'
import { formatTime } from '@/utils/format'
import { copyText } from '@/utils/clipboard'

const props = defineProps({ order: { type: Object, required: true } })
const stage = computed(() => (props.order.status === 'refunding' ? props.order.refundFrom : props.order.status))
const showSteps = computed(() => SERVICE_STATUSES.includes(stage.value) || stage.value === 'completed')
const history = computed(() => [...(props.order.events || [])].reverse())
const preview = (index) => showImagePreview({ images: props.order.report.images, startPosition: index })
</script>

<template>
  <section class="card progress">
    <h3 class="card-title">{{ order.status === 'refunding' ? '申请售后前的进度' : '服务进度' }}</h3>
    <ServiceSteps v-if="showSteps" :status="stage" />
    <details v-if="history.length" class="history">
      <summary>查看处理记录</summary>
      <ol>
        <li v-for="(event, i) in history" :key="i">
          <time>{{ formatTime(event.at) }}</time>
          <span>{{ event.text }}</span>
        </li>
      </ol>
    </details>
    <div v-if="order.cs" class="agent">
      <div>
        <strong>负责客服 · {{ order.cs.name }}</strong>
        <div v-if="order.cs.contact" class="contact">{{ order.cs.contact }}</div>
      </div>
      <van-button v-if="order.cs.contact" size="small" round plain type="primary" @click="copyText(order.cs.contact)">复制联系方式</van-button>
    </div>
  </section>

  <section v-if="order.report" class="card">
    <h3 class="card-title">服务结果</h3>
    <div class="report">{{ order.report.text }}</div>
    <div v-if="order.report.images?.length" class="images">
      <button v-for="(src, i) in order.report.images" :key="i" type="button" @click="preview(i)">
        <img :src="src" :alt="`服务截图 ${i + 1}`" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.progress,
.report {
  font-size: 13px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.history {
  margin-top: 10px;
  color: var(--text-2);
}
summary {
  padding: 4px 0;
  text-align: center;
  cursor: pointer;
}
ol {
  margin: 0;
  padding: 4px 0;
}
li {
  display: grid;
  grid-template-columns: 1fr 1.2fr;
  gap: 8px;
  padding-block: 4px;
}
time {
  font-size: 12px;
  color: var(--text-2);
}
.agent {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  border-top: 1px solid #ebedf0;
  margin-top: 8px;
  padding-top: 10px;
}
.agent .van-button {
  flex: none;
}
.contact {
  color: var(--text-2);
}
.report {
  white-space: pre-wrap;
}
.images {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-top: 10px;
}
.images button {
  border: 0;
  padding: 0;
  background: transparent;
  cursor: zoom-in;
}
.images img {
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: 6px;
}
</style>
