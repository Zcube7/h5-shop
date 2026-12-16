<script setup>
// 图表卡片：标题 + 「图表 / 表格」切换。表格视图是图表的无障碍替身，每个数都能直接读到。
// 刷新数据时保留上一张图、调淡，不闪骨架屏。
import { ref } from 'vue'
import EChart from './EChart.vue'

defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: '' },
  option: { type: Object, required: true },
  height: { type: Number, default: 260 },
  /** 表格视图：columns = [{ key, label, align? }]，rows = [{ [key]: 显示文字 }] */
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
})

const view = ref('chart')
</script>

<template>
  <div class="panel chart-card" :class="{ stale: loading }">
    <div class="head">
      <div>
        <div class="title">{{ title }}</div>
        <div v-if="subtitle" class="sub">{{ subtitle }}</div>
      </div>
      <el-segmented
        v-if="columns.length"
        v-model="view"
        size="small"
        :options="[
          { label: '图表', value: 'chart' },
          { label: '表格', value: 'table' },
        ]"
      />
    </div>
    <EChart v-show="view === 'chart'" :option="option" :height="height" />
    <el-table v-if="view === 'table'" :data="rows" size="small" :max-height="height" class="table">
      <el-table-column v-for="c in columns" :key="c.key" :prop="c.key" :label="c.label" :align="c.align || 'left'" />
    </el-table>
  </div>
</template>

<style scoped>
.chart-card {
  transition: opacity 0.2s;
}
.chart-card.stale {
  opacity: 0.55;
}
.head {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 8px;
}
.title {
  font-size: 15px;
  font-weight: 650;
  color: var(--text-1);
}
.sub {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-3);
}
.table :deep(.cell) {
  font-variant-numeric: tabular-nums;
}
</style>
