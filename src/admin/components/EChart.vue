<script setup>
// ECharts 容器：等元素有了宽高再初始化（抽屉、折叠面板里一开始是 0 宽），跟着容器大小自动缩放
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { echarts } from '../utils/charts'

const props = defineProps({
  option: { type: Object, required: true },
  height: { type: Number, default: 260 },
})

const el = ref(null)
const chart = shallowRef(null)
let ro = null

function ensure() {
  if (chart.value || !el.value || !el.value.clientWidth) return
  chart.value = echarts.init(el.value, null, { renderer: 'canvas' })
  chart.value.setOption(props.option)
}

onMounted(() => {
  ensure()
  ro = new ResizeObserver(() => {
    if (chart.value) chart.value.resize()
    else ensure()
  })
  ro.observe(el.value)
})

watch(
  () => props.option,
  (o) => chart.value?.setOption(o, true),
)

onBeforeUnmount(() => {
  ro?.disconnect()
  chart.value?.dispose()
})
</script>

<template>
  <div ref="el" class="echart" :style="{ height: `${height}px` }" />
</template>

<style scoped>
.echart {
  width: 100%;
}
</style>
