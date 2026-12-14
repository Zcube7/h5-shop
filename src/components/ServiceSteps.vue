<script setup>
import { computed } from 'vue'
import { SERVICE_STATUSES } from '@/constants/order'

// 详情页预览整个流程。下单后只按当前状态标记步骤，改派、驳回时也能回到上一步。
const props = defineProps({ status: { type: String, default: '' } })
const steps = ['客服派单', '打手接单', '等待开始', '打手服务', '管理员核对']
const current = computed(() => (props.status === 'completed' ? steps.length : SERVICE_STATUSES.indexOf(props.status)))
</script>

<template>
  <ol class="steps" aria-label="服务流程">
    <li v-for="(step, i) in steps" :key="step" :class="{ done: i < current }" :aria-current="i === current ? 'step' : undefined">
      <span class="step-index">{{ i < current ? '✓' : i + 1 }}</span>
      {{ step }}
    </li>
  </ol>
</template>

<style scoped>
.steps {
  display: flex;
  margin: 0;
  padding: 0;
  list-style: none;
  text-align: center;
  color: var(--text-2);
  font-size: 12px;
}
.steps li {
  position: relative;
  flex: 1;
}
.steps li + li::before {
  content: '';
  position: absolute;
  top: 10px;
  left: calc(-50% + 15px);
  width: calc(100% - 30px);
  height: 1px;
  background: #e2ddfa;
}
.step-index {
  display: block;
  width: 20px;
  margin: 0 auto 6px;
  line-height: 20px;
  border-radius: 50%;
  color: #6350bf;
  background: #f1effe;
}
.done .step-index {
  color: #fff;
  background: #6350bf;
}
li[aria-current] {
  font-weight: 600;
  color: #5742b8;
}
li[aria-current] .step-index {
  box-shadow: inset 0 0 0 1.5px currentColor;
}
</style>
