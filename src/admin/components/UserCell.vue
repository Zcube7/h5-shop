<script setup>
import ProfileAvatar from '@/components/ProfileAvatar.vue'

// 插槽：tag 跟在昵称后面（比如「商城当前用户」）；sub 换掉第二行（默认是 ID）
defineProps({
  user: { type: Object, required: true },
  size: { type: Number, default: 32 },
  showId: { type: Boolean, default: true },
})
</script>

<template>
  <span class="user-cell">
    <ProfileAvatar :avatar="user.avatar" :kook-avatar="user.kookAvatar" :name="user.nickname" :color="user.avatarColor" :size="size" />
    <span class="t">
      <span class="name-row">
        <span class="name ellipsis">{{ user.nickname }}</span>
        <slot name="tag" />
      </span>
      <span v-if="showId" class="muted id">
        <slot name="sub">ID {{ user.id }}<template v-if="user.status === 'disabled'"> · 已限制下单</template></slot>
      </span>
    </span>
  </span>
</template>

<style scoped>
.user-cell {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}
.t {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.35;
}
/* 昵称太长时只缩昵称（省略号），后面的标签保持完整 */
.name-row {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
.name {
  min-width: 0;
}
.id {
  font-size: 12px;
}
</style>
