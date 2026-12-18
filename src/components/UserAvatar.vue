<script setup>
import ProfileAvatar from './ProfileAvatar.vue'

defineProps({
  name: { type: String, default: '' },
  src: { type: String, default: '' },
  kookAvatar: { type: String, default: '' },
  color: { type: String, default: '#ee4180' },
  size: { type: Number, default: 56 },
})
</script>

<template>
  <ProfileAvatar class="avatar" :avatar="src" :kook-avatar="kookAvatar" :name="name" :color="color" :size="size" />
</template>

<style scoped>
.avatar { border: 2px solid rgba(255, 255, 255, 0.85); }
</style>
