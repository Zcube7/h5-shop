<script setup>
import { computed, ref, watch } from 'vue'
import { parseKookMarkdown } from '../utils/kookMarkdown'

const props = defineProps({
  content: { type: String, default: '' },
  image: { type: String, default: '' },
  dirty: { type: Boolean, default: false },
  botName: { type: String, default: '玩神小助手' },
  botAvatar: { type: String, default: '' },
  // 有值时可切换到「欢迎频道」视图：同一张卡，第一行 @ 新人。
  channelName: { type: String, default: '' },
  // 频道视图第一行从这些欢迎语里随机抽一句，{user} 显示成 @新成员。
  greetings: { type: Array, default: () => [] },
})

const view = ref('dm')
const inChannel = computed(() => view.value === 'channel' && !!props.channelName)
watch(() => props.channelName, (name) => { if (!name) view.value = 'dm' })

const dark = ref(true)
const emojiStage = ref({})
const imageError = ref(false)
const avatarError = ref(false)
const imageSrc = computed(() => String(props.image || '').trim())
const avatarSrc = computed(() => {
  const url = String(props.botAvatar || '').trim()
  return /^https:\/\/img\.kookapp\.cn\//.test(url) ? url : ''
})
const displayBotName = computed(() => String(props.botName || '').trim() || '玩神小助手')
const avatarLetter = computed(() => displayBotName.value.slice(0, 1) || '玩')
const lines = computed(() => parseKookMarkdown(props.content))
const hasBody = computed(() => lines.value.length > 0 || !!imageSrc.value)
const showMention = computed(() => inChannel.value && hasBody.value)
const greetingIndex = ref(0)
const greeting = computed(() => props.greetings[greetingIndex.value % Math.max(1, props.greetings.length)] || '')
// 拆成文字和 @ 两种片段，按普通文字显示。
const greetingParts = computed(() => {
  const line = greeting.value
  if (!line) return [{ mention: true }]
  if (!line.includes('{user}')) return [{ mention: true }, { text: ' ' + line }]
  return line.split('{user}').flatMap((text, i) => (i ? [{ mention: true }, { text }] : [{ text }])).filter((p) => p.mention || p.text)
})
function nextGreeting() {
  const n = props.greetings.length
  if (n < 2) return
  let i = greetingIndex.value
  while (i === greetingIndex.value) i = Math.floor(Math.random() * n)
  greetingIndex.value = i
}
watch(() => props.greetings.length, () => { greetingIndex.value = 0 })
const nowLabel = computed(() => {
  const d = new Date()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `今天 ${hh}:${mm}`
})

watch(() => props.content, () => { emojiStage.value = {} })
watch(imageSrc, () => { imageError.value = false })
watch(avatarSrc, () => { avatarError.value = false })

function emojiSrc(token, key) {
  return emojiStage.value[key] === 'gif' ? token.gifSrc : token.src
}
function onEmojiError(key) {
  emojiStage.value = {
    ...emojiStage.value,
    [key]: emojiStage.value[key] ? 'broken' : 'gif',
  }
}
</script>

<template>
  <div class="kook-preview" :class="dark ? 'dark' : 'light'">
    <div class="bar">
      <div class="bar-left">
        <span class="title">{{ inChannel ? `KOOK 频道效果预览 · # ${channelName}` : 'KOOK 私信效果预览' }}</span>
        <span v-if="dirty" class="badge-dirty">未保存</span>
      </div>
      <div class="bar-right">
        <div v-if="channelName" class="theme-switch" role="group" aria-label="预览位置">
          <button type="button" :class="{ active: view === 'dm' }" @click="view = 'dm'">私信</button>
          <button type="button" :class="{ active: view === 'channel' }" @click="view = 'channel'">频道</button>
        </div>
        <div class="theme-switch" role="group" aria-label="预览主题">
          <button type="button" :class="{ active: dark }" @click="dark = true">深色</button>
          <button type="button" :class="{ active: !dark }" @click="dark = false">浅色</button>
        </div>
      </div>
    </div>

    <div class="chat">
      <div class="avatar" aria-hidden="true">
        <img
          v-if="avatarSrc && !avatarError"
          class="avatar-img"
          :src="avatarSrc"
          :alt="displayBotName"
          referrerpolicy="no-referrer"
          @error="avatarError = true"
        >
        <template v-else>{{ avatarLetter }}</template>
      </div>
      <div class="msg">
        <div class="meta">
          <span class="bot-name">{{ displayBotName }}</span>
          <span class="bot-tag">机器人</span>
          <span class="time">{{ nowLabel }}</span>
        </div>

        <div v-if="hasBody" class="card">
          <div v-if="lines.length || showMention" class="section">
            <div v-if="showMention" class="line">
              <template v-for="(p, pi) in greetingParts" :key="pi">
                <span v-if="p.mention" class="k-mention">@新成员</span>
                <template v-else>{{ p.text }}</template>
              </template>
              <button v-if="greetings.length > 1" type="button" class="next-greeting" @click="nextGreeting">换一句</button>
            </div>
            <template v-for="(line, li) in lines" :key="li">
              <div v-if="line.blank" class="spacer" />
              <div v-else class="line">
                <template v-for="(tk, ti) in line.tokens" :key="ti">
                  <template v-if="tk.type === 'emoji'">
                    <span v-if="emojiStage[`${li}-${ti}`] === 'broken'" class="emj-fallback">[表情]</span>
                    <img
                      v-else
                      class="emj"
                      :src="emojiSrc(tk, `${li}-${ti}`)"
                      :alt="tk.name"
                      referrerpolicy="no-referrer"
                      @error="onEmojiError(`${li}-${ti}`)"
                    >
                  </template>
                  <a
                    v-else-if="tk.type === 'link'"
                    class="k-link"
                    :href="tk.href"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ tk.label }}</a>
                  <strong v-else-if="tk.type === 'bold'">{{ tk.text }}</strong>
                  <em v-else-if="tk.type === 'italic'">{{ tk.text }}</em>
                  <strong v-else-if="tk.type === 'bold-italic'"><em>{{ tk.text }}</em></strong>
                  <del v-else-if="tk.type === 'strike'">{{ tk.text }}</del>
                  <code v-else-if="tk.type === 'code'" class="k-code">{{ tk.text }}</code>
                  <span v-else-if="tk.type === 'mention'" class="k-mention">{{ tk.text }}</span>
                  <template v-else>{{ tk.text }}</template>
                </template>
              </div>
            </template>
          </div>

          <div v-if="imageSrc" class="img-wrap">
            <img
              v-if="!imageError"
              class="card-img"
              :src="imageSrc"
              alt="欢迎配图预览"
              referrerpolicy="no-referrer"
              @error="imageError = true"
            >
            <div v-else class="img-error">
              图片加载失败（外链可能被浏览器安全策略拦截或地址无效，KOOK 卡片建议使用 `https://img.kookapp.cn/` 图床地址）
            </div>
          </div>
        </div>

        <div v-else class="empty-card">请输入欢迎文案或配图链接以预览卡片效果</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.kook-preview {
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--line-soft, #e5e6eb);
  font-size: 13px;
  line-height: 1.55;
}
.kook-preview.dark {
  --kp-bg: #313338;
  --kp-bar: #2b2d31;
  --kp-card: #2b2d31;
  --kp-border: #3f4147;
  --kp-text: #e3e5e8;
  --kp-muted: #949ba4;
  --kp-link: #00a8fc;
  --kp-code: #1e1f22;
}
.kook-preview.light {
  --kp-bg: #f6f7f9;
  --kp-bar: #eceef2;
  --kp-card: #ffffff;
  --kp-border: #e2e5ec;
  --kp-text: #1d2129;
  --kp-muted: #86909c;
  --kp-link: #165dff;
  --kp-code: #f2f3f5;
}

.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: var(--kp-bar);
  border-bottom: 1px solid var(--kp-border);
}
.bar-left { display: flex; align-items: center; gap: 8px; }
.bar-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.next-greeting {
  margin-left: 8px;
  padding: 0 6px;
  border: 1px solid var(--kp-border, rgba(127, 127, 127, 0.35));
  border-radius: 4px;
  background: transparent;
  color: var(--kp-muted, inherit);
  font-size: 11px;
  line-height: 18px;
  cursor: pointer;
}
.title { font-size: 12px; font-weight: 600; color: var(--kp-text); }
.badge-dirty {
  font-size: 11px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 4px;
  background: #ff7d0026;
  color: #ff9a2e;
}
.theme-switch {
  display: inline-flex;
  border-radius: 6px;
  overflow: hidden;
  border: 1px solid var(--kp-border);
}
.theme-switch button {
  border: 0;
  background: transparent;
  color: var(--kp-muted);
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
}
.theme-switch button.active {
  background: #5865f2;
  color: #fff;
}

.chat {
  display: flex;
  gap: 10px;
  padding: 14px 12px;
  background: var(--kp-bg);
  color: var(--kp-text);
}
.avatar {
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  overflow: hidden;
  background: linear-gradient(135deg, #6366f1, #8b5cf6);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 14px;
  font-weight: 600;
}
.avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.msg { min-width: 0; flex: 1; }
.meta { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.bot-name { font-size: 13px; font-weight: 600; color: var(--kp-text); }
.bot-tag {
  font-size: 10px;
  line-height: 15px;
  padding: 0 5px;
  border-radius: 3px;
  background: #5865f2;
  color: #fff;
  font-weight: 600;
}
.time { font-size: 11px; color: var(--kp-muted); }

.card {
  background: var(--kp-card);
  border: 1px solid var(--kp-border);
  border-radius: 8px;
  padding: 10px 12px;
}
.section { word-break: break-word; }
.line { white-space: pre-wrap; min-height: 20px; }
.spacer { height: 10px; }
.emj {
  width: 20px;
  height: 20px;
  vertical-align: -4px;
  object-fit: contain;
  display: inline-block;
}
.emj-fallback {
  font-size: 11px;
  color: var(--kp-muted);
  padding: 0 2px;
}
.k-link { color: var(--kp-link); text-decoration: none; }
.k-link:hover { text-decoration: underline; }
.k-code {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--kp-code);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.k-mention {
  padding: 0 4px;
  border-radius: 3px;
  background: #5865f233;
  color: var(--kp-link);
}
.img-wrap { margin-top: 10px; }
.card-img {
  display: block;
  max-width: 100%;
  max-height: 260px;
  border-radius: 6px;
  object-fit: contain;
}
.img-error {
  padding: 10px;
  border-radius: 6px;
  border: 1px dashed #f53f3f66;
  color: #f53f3f;
  font-size: 12px;
}
.empty-card {
  padding: 14px 12px;
  border-radius: 8px;
  border: 1px dashed var(--kp-border);
  color: var(--kp-muted);
  font-size: 12px;
  text-align: center;
}
</style>
