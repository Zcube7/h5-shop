<script setup>
// 头像（昵称首字 + 底色，和商城一样）+ 昵称 + ID
// 插槽：tag 跟在昵称后面（比如「商城当前用户」）；sub 换掉第二行（默认是 ID）
defineProps({
  user: { type: Object, required: true }, // { id, nickname, avatarColor, status? }
  size: { type: Number, default: 32 },
  showId: { type: Boolean, default: true },
})
const initial = (name) => Array.from(name || '?')[0]
</script>

<template>
  <span class="user-cell">
    <span class="avatar" :style="{ width: `${size}px`, height: `${size}px`, background: user.avatarColor, fontSize: `${size * 0.45}px` }">
      {{ initial(user.nickname) }}
    </span>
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
.avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  color: #fff;
  border-radius: 50%;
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
