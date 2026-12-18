<script setup>
import { computed, ref, watch } from 'vue'
import { avatarSources } from '@/utils/kookAvatar'

const props = defineProps({
  avatar: { type: String, default: '' },
  kookAvatar: { type: String, default: '' },
  name: { type: String, default: '' },
  color: { type: String, default: '' },
  size: { type: Number, default: 40 },
})
const initial = computed(() => Array.from(props.name?.trim() || '')[0] || '?')
const sources = computed(() => avatarSources(props.avatar, props.kookAvatar))
const failed = ref(new Set())
const src = computed(() => sources.value.find(url => !failed.value.has(url)))
const loaded = ref(false)
const image = ref(null)

watch(sources, next => {
  for (const url of failed.value) {
    if (!next.includes(url)) failed.value.delete(url)
  }
})
watch(src, () => { loaded.value = false })

function onImage(event) {
  // 列表行复用时，上一位用户的图片请求可能更晚完成。
  if (event.currentTarget !== image.value) return
  if (event.type === 'error') failed.value.add(src.value)
  else loaded.value = true
}
</script>

<template>
  <span
    class="profile-avatar"
    :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, backgroundColor: color || '#ee4180' }"
    role="img"
    :aria-label="name ? name + '的头像' : '头像'"
  >
    <span v-if="!loaded" aria-hidden="true">{{ initial }}</span>
    <img v-if="src" :key="src" ref="image" alt="" referrerpolicy="no-referrer"
      :src="src" :class="{ loaded }" @load="onImage" @error="onImage" />
  </span>
</template>

<style scoped>
.profile-avatar {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 50%;
  color: #fff;
  line-height: 1;
  font-weight: 600;
}
.profile-avatar img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  visibility: hidden;
}
.profile-avatar img.loaded { visibility: visible; }
</style>
