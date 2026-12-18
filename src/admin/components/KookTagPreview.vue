<script setup>
// KOOK 身份组词条与成员昵称着色预览：同时展示个人资料卡里的「圆点胶囊词条」和聊天/成员栏里的「昵称变色」。
import { computed } from 'vue'
import { DEFAULT_KOOK_ROLE_COLOR, normalizeHexColor } from '@/constants/vip'

const props = defineProps({
  name: { type: String, default: '' },
  color: { type: String, default: '' },
  colorEnd: { type: String, default: '' },
  sampleNick: { type: String, default: '玩神老板' },
  dark: { type: Boolean, default: true },
  level: { type: Number, default: 1 },
})

const trimmedName = computed(() => String(props.name || '').trim())
const mainColor = computed(() => normalizeHexColor(props.color) || '')
const endColor = computed(() => {
  const end = normalizeHexColor(props.colorEnd) || ''
  return mainColor.value && end && end !== mainColor.value ? end : ''
})
const isGradient = computed(() => Boolean(mainColor.value && endColor.value))

const dotStyle = computed(() => {
  if (isGradient.value) {
    return { background: `linear-gradient(135deg, ${mainColor.value}, ${endColor.value})` }
  }
  const c = mainColor.value || DEFAULT_KOOK_ROLE_COLOR
  return {
    background: c,
    ...(mainColor.value ? { boxShadow: `0 0 0 2px ${c}2e` } : {}),
  }
})

const pillStyle = computed(() => {
  if (!mainColor.value) return {}
  return {
    borderColor: `${mainColor.value}4d`,
  }
})

const nickStyle = computed(() => {
  if (isGradient.value) {
    return {
      backgroundImage: `linear-gradient(90deg, ${mainColor.value}, ${endColor.value})`,
    }
  }
  if (mainColor.value) {
    return { color: mainColor.value }
  }
  return {}
})

const AVATAR_BG = ['#3b82f6', '#d97706', '#9333ea', '#4f46e5', '#db2777', '#e11d48']
const avatarBg = computed(() => AVATAR_BG[(Math.max(1, props.level) - 1) % AVATAR_BG.length])
const avatarChar = computed(() => String(props.sampleNick || '玩').trim().slice(0, 1) || '玩')
</script>

<template>
  <div class="kook-tag-preview" :class="dark ? 'is-dark' : 'is-light'">
    <span
      v-if="trimmedName"
      class="role-pill"
      :style="pillStyle"
      :title="`KOOK 身份组词条：${trimmedName}`"
    >
      <span class="role-dot" :style="dotStyle" aria-hidden="true" />
      <span class="role-text">{{ trimmedName }}</span>
    </span>
    <span v-else class="role-empty">未设置词条</span>

    <span class="divider" aria-hidden="true" />

    <span class="member-sample" :title="`KOOK 成员列表昵称效果：${sampleNick}`">
      <span class="member-avatar" :style="{ background: avatarBg }" aria-hidden="true">
        {{ avatarChar }}
        <span class="online-dot" />
      </span>
      <span
        class="member-nick"
        :class="{ 'is-gradient': isGradient }"
        :style="nickStyle"
      >{{ sampleNick }}</span>
    </span>
  </div>
</template>

<style scoped>
.kook-tag-preview {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
  max-width: 100%;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--ktp-border);
  background: var(--ktp-bg);
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.kook-tag-preview.is-dark {
  --ktp-bg: #2b2d31;
  --ktp-border: #3f4147;
  --ktp-pill-bg: #1e1f22;
  --ktp-pill-border: #3f4147;
  --ktp-pill-text: #f2f3f5;
  --ktp-nick: #dbdee1;
  --ktp-muted: #949ba4;
  --ktp-divider: #3f4147;
}

.kook-tag-preview.is-light {
  --ktp-bg: #f6f7f9;
  --ktp-border: #e2e5ec;
  --ktp-pill-bg: #ffffff;
  --ktp-pill-border: #dcdfe6;
  --ktp-pill-text: #1d2129;
  --ktp-nick: #2e3338;
  --ktp-muted: #86909c;
  --ktp-divider: #dcdfe6;
}

.role-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 190px;
  padding: 2px 9px 2px 7px;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
  color: var(--ktp-pill-text);
  background: var(--ktp-pill-bg);
  border: 1px solid var(--ktp-pill-border);
  border-radius: 5px;
}

.role-dot {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

.role-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.role-empty {
  font-size: 12px;
  color: var(--ktp-muted);
  white-space: nowrap;
}

.divider {
  flex: none;
  width: 1px;
  height: 16px;
  background: var(--ktp-divider);
}

.member-sample {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.member-avatar {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  font-size: 11px;
  font-weight: 650;
  color: #fff;
  border-radius: 50%;
}

.online-dot {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 7px;
  height: 7px;
  background: #23a55a;
  border: 1.5px solid var(--ktp-bg);
  border-radius: 50%;
}

.member-nick {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ktp-nick);
  white-space: nowrap;
}

.member-nick.is-gradient {
  color: transparent;
  -webkit-background-clip: text;
  background-clip: text;
}
</style>
