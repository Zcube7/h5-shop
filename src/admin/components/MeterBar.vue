<script setup>
// 细条形进度：蓝色填充 + 同色系浅色底。数值由旁边的文字给出，条只表示比例
import { C } from '../utils/charts'

defineProps({
  /** 0 ~ 1 */
  ratio: { type: Number, default: 0 },
  height: { type: Number, default: 8 },
})
</script>

<template>
  <div class="meter" :style="{ height: `${height}px`, background: C.track }" role="presentation">
    <div class="fill" :style="{ width: `${Math.max(0, Math.min(1, ratio)) * 100}%`, background: C.s1 }" />
  </div>
</template>

<style scoped>
.meter {
  overflow: hidden;
  width: 100%;
  border-radius: 999px;
}
.fill {
  height: 100%;
  border-radius: 999px;
}
</style>
