<script setup>
// 打手等级标签：每个等级一种颜色，明星用金色渐变加星标。文字本身就是等级，颜色只帮助一眼区分。
import { computed } from 'vue'

const props = defineProps({
  rank: { type: String, default: '' },
  /** small：派单台头像条等紧凑位置 */
  size: { type: String, default: 'default' },
})

const TONES = {
  明星: 'star',
  魔王: 'demon',
  PRO: 'pro',
  顶级: 'top',
  技术S: 'tech-s',
  技术A: 'tech-a',
  娱乐: 'fun',
}
const tone = computed(() => TONES[props.rank] || 'fun')
</script>

<template>
  <span v-if="rank" class="rank-tag" :class="[tone, size]" :title="'打手等级：' + rank">
    <span v-if="rank === '明星'" class="star-mark" aria-hidden="true">★</span>{{ rank }}
  </span>
</template>

<style scoped>
.rank-tag {
  display: inline-flex;
  flex: none;
  gap: 2px;
  align-items: center;
  padding: 1px 8px;
  font-size: 12px;
  font-weight: 700;
  line-height: 18px;
  letter-spacing: 0.02em;
  white-space: nowrap;
  border: 1px solid transparent;
  border-radius: 999px;
}
.rank-tag.small {
  padding: 0 6px;
  font-size: 11px;
  line-height: 16px;
}
.star-mark {
  font-size: 11px;
}
.star {
  color: #7a4a00;
  background: linear-gradient(135deg, #fff3c4, #ffd36b);
  border-color: #f0b93a;
  box-shadow: 0 1px 4px rgba(240, 185, 58, 0.45);
}
.demon {
  color: #fff;
  background: linear-gradient(135deg, #e0435f, #a3123a);
  border-color: #a3123a;
}
.pro {
  color: #fff;
  background: linear-gradient(135deg, #5b8def, #2563eb);
  border-color: #2563eb;
}
.top {
  color: #9a3412;
  background: #ffedd5;
  border-color: #fdba74;
}
.tech-s {
  color: #0f766e;
  background: #ccfbf1;
  border-color: #5eead4;
}
.tech-a {
  color: #3f6212;
  background: #ecfccb;
  border-color: #bef264;
}
.fun {
  color: #475569;
  background: #f1f5f9;
  border-color: #cbd5e1;
}
</style>
