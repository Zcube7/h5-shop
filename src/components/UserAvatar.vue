<script setup>
import { computed, ref, watch } from 'vue'

const props = defineProps({
  name: { type: String, default: '' },
  src: { type: String, default: '' },
  color: { type: String, default: '#ff6034' },
  size: { type: Number, default: 56 },
})
const initial = computed(() => Array.from(props.name.trim())[0] || '?')
const failed = ref(false)
watch(() => props.src, () => { failed.value = false })
</script>

<template>
  <div
    class="avatar"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, background: color }"
  >
    <img v-if="src && !failed" :src="src" alt="头像" referrerpolicy="no-referrer" @error="failed = true" />
    <template v-else>{{ initial }}</template>
  </div>
</template>

<style scoped>
.avatar {
  overflow: hidden;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-weight: 600;
  border: 2px solid rgba(255, 255, 255, 0.85);
  border-radius: 50%;
}
.avatar img { width: 100%; height: 100%; object-fit: cover; }
</style>
