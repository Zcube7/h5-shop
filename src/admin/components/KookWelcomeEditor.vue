<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { DEFAULT_WELCOME_CONTENT } from '@/mock/seed.js'
import { kookApi } from '../api'
import { extractKookEmojis, parseKookMarkdown, serializeKookDom } from '../utils/kookMarkdown'

const props = defineProps({
  modelValue: { type: String, default: '' },
  guildId: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'reset'])

const mode = ref('visual')
const visualRef = ref(null)
const sourceRef = ref(null)
const emojiOpen = ref(false)
const emojisLoading = ref(false)
const emojisError = ref('')
const serverEmojis = ref([])
const loadedGuild = ref('')

const linkDialog = reactive({
  open: false,
  label: '',
  href: 'https://',
  targetNode: null,
})

let lastEmitted = props.modelValue
let composing = false
let savedRange = null

const quickEmojis = computed(() => {
  const merged = new Map()
  for (const e of extractKookEmojis(props.modelValue)) merged.set(e.id, e)
  for (const e of extractKookEmojis(DEFAULT_WELCOME_CONTENT)) {
    if (!merged.has(e.id)) merged.set(e.id, e)
  }
  return [...merged.values()]
})

const mergedServerEmojis = computed(() => {
  const seen = new Set(quickEmojis.value.map((e) => e.id))
  return serverEmojis.value.filter((e) => !seen.has(e.id))
})

function buildEmojiImg(token) {
  const img = document.createElement('img')
  img.className = 'ed-emj'
  img.src = token.src
  img.alt = token.name
  img.title = token.name
  img.contentEditable = 'false'
  img.referrerPolicy = 'no-referrer'
  img.dataset.kookEmj = token.code || `(emj)${token.name}(emj)[${token.id}]`
  img.onerror = () => {
    if (img.dataset.fallbackTried) {
      const span = document.createElement('span')
      span.className = 'ed-emj-broken'
      span.contentEditable = 'false'
      span.dataset.kookEmj = img.dataset.kookEmj
      span.textContent = '[表情]'
      img.replaceWith(span)
      return
    }
    img.dataset.fallbackTried = '1'
    if (token.gifSrc) img.src = token.gifSrc
  }
  return img
}

function buildLinkChip(label, href) {
  const span = document.createElement('span')
  span.className = 'ed-link'
  span.contentEditable = 'false'
  span.dataset.kookLink = href
  span.dataset.kookLabel = label
  span.title = `${href}（点击可修改链接）`
  span.textContent = label
  return span
}

function renderVisual() {
  const root = visualRef.value
  if (!root) return
  root.replaceChildren()
  const lines = parseKookMarkdown(props.modelValue)
  if (!lines.length) return
  for (const line of lines) {
    const row = document.createElement('div')
    if (line.blank) {
      row.append(document.createElement('br'))
      root.append(row)
      continue
    }
    for (const tk of line.tokens) {
      if (tk.type === 'emoji') {
        row.append(buildEmojiImg(tk))
      } else if (tk.type === 'link') {
        row.append(buildLinkChip(tk.label, tk.href))
      } else if (tk.type === 'mention') {
        const span = document.createElement('span')
        span.className = 'ed-mention'
        span.contentEditable = 'false'
        span.dataset.kookMention = tk.code
        span.textContent = tk.text
        row.append(span)
      } else if (tk.type === 'bold') {
        const el = document.createElement('strong')
        el.textContent = tk.text
        row.append(el)
      } else if (tk.type === 'italic') {
        const el = document.createElement('em')
        el.textContent = tk.text
        row.append(el)
      } else if (tk.type === 'bold-italic') {
        const s = document.createElement('strong')
        const i = document.createElement('em')
        i.textContent = tk.text
        s.append(i)
        row.append(s)
      } else if (tk.type === 'strike') {
        const el = document.createElement('del')
        el.textContent = tk.text
        row.append(el)
      } else if (tk.type === 'code') {
        const el = document.createElement('code')
        el.className = 'ed-code'
        el.textContent = tk.text
        row.append(el)
      } else {
        row.append(document.createTextNode(tk.text))
      }
    }
    root.append(row)
  }
}

onMounted(() => {
  if (mode.value === 'visual') renderVisual()
})

watch(() => props.modelValue, (val) => {
  if (val === lastEmitted) return
  lastEmitted = val
  if (mode.value === 'visual') nextTick(renderVisual)
})

watch(mode, (next) => {
  if (next === 'visual') nextTick(renderVisual)
})

function emitFromDom() {
  if (!visualRef.value) return
  const next = serializeKookDom(visualRef.value)
  lastEmitted = next
  emit('update:modelValue', next)
}

function onInput() {
  if (!composing) emitFromDom()
}

function onCompositionStart() {
  composing = true
}

function onCompositionEnd() {
  composing = false
  emitFromDom()
}

function captureSelection() {
  const root = visualRef.value
  const sel = window.getSelection()
  if (!root || !sel || !sel.rangeCount) return
  const range = sel.getRangeAt(0)
  if (root.contains(range.commonAncestorContainer)) {
    savedRange = range.cloneRange()
  }
}

function restoreSelection() {
  const root = visualRef.value
  if (!root) return null
  root.focus()
  const sel = window.getSelection()
  if (!sel) return null
  const range = savedRange && root.contains(savedRange.commonAncestorContainer) ? savedRange : document.createRange()
  if (!savedRange || !root.contains(savedRange.commonAncestorContainer)) {
    range.selectNodeContents(root)
    range.collapse(false)
  }
  sel.removeAllRanges()
  sel.addRange(range)
  return range
}

function insertNodeAtCursor(node, trailingSpace = false) {
  const range = restoreSelection()
  if (!range) return
  range.deleteContents()
  range.insertNode(node)
  const nextRange = document.createRange()
  if (trailingSpace) {
    const space = document.createTextNode(' ')
    node.after(space)
    nextRange.setStartAfter(space)
  } else {
    nextRange.setStartAfter(node)
  }
  nextRange.collapse(true)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(nextRange)
  savedRange = nextRange.cloneRange()
  emitFromDom()
}

function insertSourceSnippet(before, after = '', placeholder = '') {
  const el = sourceRef.value?.textarea
  const text = props.modelValue || ''
  if (!el) {
    const next = text + before + placeholder + after
    lastEmitted = next
    emit('update:modelValue', next)
    return
  }
  const start = el.selectionStart ?? text.length
  const end = el.selectionEnd ?? start
  const selected = text.slice(start, end) || placeholder
  const next = text.slice(0, start) + before + selected + after + text.slice(end)
  lastEmitted = next
  emit('update:modelValue', next)
  const cursorStart = start + before.length
  const cursorEnd = cursorStart + selected.length
  nextTick(() => {
    el.focus()
    el.setSelectionRange(cursorStart, cursorEnd)
  })
}

function toggleBold() {
  if (mode.value === 'source') return insertSourceSnippet('**', '**', '加粗文字')
  const range = restoreSelection()
  if (!range) return
  if (range.collapsed) {
    const strong = document.createElement('strong')
    strong.textContent = '加粗文字'
    insertNodeAtCursor(strong, true)
    return
  }
  document.execCommand('bold')
  captureSelection()
  emitFromDom()
}

function insertBlankLine() {
  if (mode.value === 'source') return insertSourceSnippet('\n \n')
  const root = visualRef.value
  if (!root) return
  const div = document.createElement('div')
  div.append(document.createElement('br'))
  const range = restoreSelection()
  if (!range) return
  let cur = range.startContainer
  while (cur && cur.parentNode !== root) cur = cur.parentNode
  if (cur && cur.parentNode === root) cur.after(div)
  else root.append(div)
  const after = document.createRange()
  after.setStart(div, 0)
  after.collapse(true)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(after)
  savedRange = after.cloneRange()
  emitFromDom()
}

function openLinkDialog(targetNode = null) {
  captureSelection()
  linkDialog.targetNode = targetNode
  if (targetNode) {
    linkDialog.label = targetNode.dataset.kookLabel || targetNode.textContent || ''
    linkDialog.href = targetNode.dataset.kookLink || 'https://'
  } else {
    const selText = mode.value === 'visual' ? window.getSelection()?.toString()?.trim() : ''
    linkDialog.label = selText || ''
    linkDialog.href = 'https://'
  }
  linkDialog.open = true
}

function saveLink() {
  const label = linkDialog.label.trim()
  const href = linkDialog.href.trim()
  if (!label) return ElMessage.warning('请填写显示文字')
  if (!/^https?:\/\/\S+$/.test(href)) return ElMessage.warning('请填写 http:// 或 https:// 开头的链接')
  if (mode.value === 'source') {
    linkDialog.open = false
    return insertSourceSnippet(`[${label}](${href})`)
  }
  if (linkDialog.targetNode) {
    linkDialog.targetNode.dataset.kookLabel = label
    linkDialog.targetNode.dataset.kookLink = href
    linkDialog.targetNode.title = `${href}（点击可修改链接）`
    linkDialog.targetNode.textContent = label
    emitFromDom()
  } else {
    insertNodeAtCursor(buildLinkChip(label, href))
  }
  linkDialog.open = false
}

function removeLink() {
  if (linkDialog.targetNode) {
    linkDialog.targetNode.remove()
    emitFromDom()
  }
  linkDialog.open = false
}

function onVisualClick(event) {
  captureSelection()
  const chip = event.target?.closest?.('[data-kook-link]')
  if (chip) {
    event.preventDefault()
    openLinkDialog(chip)
  }
}

function insertEmoji(emoji) {
  emojiOpen.value = false
  if (mode.value === 'source') return insertSourceSnippet(emoji.code)
  insertNodeAtCursor(buildEmojiImg(emoji))
}

async function loadServerEmojis(force = false) {
  const gid = String(props.guildId || '').trim()
  if (!gid) {
    serverEmojis.value = []
    emojisError.value = '填写「欢迎服务器 ID」后可拉取该服务器的全部表情'
    return
  }
  if (!force && loadedGuild.value === gid && serverEmojis.value.length) return
  emojisLoading.value = true
  emojisError.value = ''
  try {
    const res = await kookApi.emojis(gid)
    serverEmojis.value = res?.items || []
    loadedGuild.value = res?.guildId || gid
  } catch (error) {
    emojisError.value = error?.message || '拉取服务器表情失败'
  } finally {
    emojisLoading.value = false
  }
}

function onOpenEmojiPicker() {
  captureSelection()
  loadServerEmojis()
}
</script>

<template>
  <div class="kook-editor">
    <div class="toolbar">
      <div class="tools-left">
        <el-button size="small" @mousedown.prevent @click="toggleBold">加粗</el-button>
        <el-button size="small" @mousedown.prevent @click="openLinkDialog(null)">插入链接</el-button>
        <el-popover v-model:visible="emojiOpen" placement="bottom-start" :width="320" trigger="click" @show="onOpenEmojiPicker">
          <template #reference>
            <el-button size="small" @mousedown.prevent="captureSelection">插入表情</el-button>
          </template>
          <div class="emj-panel">
            <div class="emj-head">
              <span>常用 / 模板表情</span>
              <el-button v-if="guildId" size="small" text type="primary" :loading="emojisLoading" @click="loadServerEmojis(true)">刷新服务器表情</el-button>
            </div>
            <div class="emj-grid">
              <button
                v-for="e in quickEmojis"
                :key="e.id"
                type="button"
                class="emj-btn"
                :title="e.name"
                @click="insertEmoji(e)"
              >
                <img :src="e.src" :alt="e.name" referrerpolicy="no-referrer">
              </button>
            </div>
            <template v-if="mergedServerEmojis.length || emojisLoading || emojisError">
              <div class="emj-head sub">
                <span>服务器自定义表情</span>
              </div>
              <div v-if="emojisLoading" class="emj-tip">正在读取服务器表情…</div>
              <div v-else-if="emojisError" class="emj-tip">{{ emojisError }}</div>
              <div v-else class="emj-grid">
                <button
                  v-for="e in mergedServerEmojis"
                  :key="e.id"
                  type="button"
                  class="emj-btn"
                  :title="e.name"
                  @click="insertEmoji(e)"
                >
                  <img :src="e.src" :alt="e.name" referrerpolicy="no-referrer">
                </button>
              </div>
            </template>
          </div>
        </el-popover>
        <el-button size="small" @mousedown.prevent @click="insertBlankLine">插入空行</el-button>
        <el-button size="small" text type="primary" @click="emit('reset')">恢复默认</el-button>
      </div>

      <div class="mode-toggle" role="group" aria-label="编辑模式">
        <button type="button" :class="{ active: mode === 'visual' }" @click="mode = 'visual'">可视化</button>
        <button type="button" :class="{ active: mode === 'source' }" @click="mode = 'source'">源码</button>
      </div>
    </div>

    <div
      v-if="mode === 'visual'"
      ref="visualRef"
      class="visual-box"
      contenteditable="true"
      data-placeholder="直接输入欢迎内容，点击上方按钮加粗、插链接或表情…"
      @input="onInput"
      @keyup="captureSelection"
      @mouseup="captureSelection"
      @blur="captureSelection"
      @click="onVisualClick"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
    />

    <el-input
      v-else
      ref="sourceRef"
      :model-value="modelValue"
      type="textarea"
      :rows="11"
      maxlength="4000"
      show-word-limit
      placeholder="支持 KOOK KMarkdown 与服务器自定义表情"
      @update:model-value="(v) => { lastEmitted = v; emit('update:modelValue', v) }"
    />

    <div class="editor-foot">
      <span class="hint">
        {{ mode === 'visual' ? '所见即所得编辑：点击蓝色链接文字可直接修改地址；表情支持直接插入或退格删除。' : '源码模式支持 **加粗**、[文字](https://链接) 与 (emj)名(emj)[服务器ID/表情ID]。' }}
      </span>
      <span class="count" :class="{ over: (modelValue || '').length > 4000 }">{{ (modelValue || '').length }} / 4000</span>
    </div>

    <el-dialog v-model="linkDialog.open" :title="linkDialog.targetNode ? '编辑链接' : '插入链接'" width="400px" append-to-body>
      <el-form label-width="76px">
        <el-form-item label="显示文字">
          <el-input v-model="linkDialog.label" placeholder="如：24h客服接待" maxlength="40" />
        </el-form-item>
        <el-form-item label="跳转链接">
          <el-input v-model="linkDialog.href" placeholder="https://kook.vip/..." maxlength="300" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button v-if="linkDialog.targetNode" type="danger" plain @click="removeLink">删除链接</el-button>
        <el-button @click="linkDialog.open = false">取消</el-button>
        <el-button type="primary" @click="saveLink">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.kook-editor { width: 100%; }
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}
.tools-left { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tools-left .el-button { margin-left: 0; }
.mode-toggle {
  display: inline-flex;
  border: 1px solid var(--line-soft, #dcdfe6);
  border-radius: 6px;
  overflow: hidden;
}
.mode-toggle button {
  border: 0;
  background: transparent;
  color: var(--text-2, #606266);
  font-size: 12px;
  padding: 3px 10px;
  cursor: pointer;
}
.mode-toggle button.active {
  background: var(--el-color-primary, #409eff);
  color: #fff;
}

.visual-box {
  min-height: 230px;
  max-height: 360px;
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: 6px;
  background: #fff;
  color: var(--text-1, #1d2129);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
  outline: none;
}
.visual-box:focus { border-color: var(--el-color-primary, #409eff); }
.visual-box:empty::before {
  content: attr(data-placeholder);
  color: var(--text-3, #a8abb2);
}
.visual-box :deep(.ed-emj) {
  width: 20px;
  height: 20px;
  vertical-align: -4px;
  object-fit: contain;
  display: inline-block;
  margin: 0 1px;
}
.visual-box :deep(.ed-emj-broken) {
  font-size: 11px;
  color: #86909c;
  padding: 0 2px;
}
.visual-box :deep(.ed-link) {
  color: #165dff;
  background: #165dff14;
  border-radius: 4px;
  padding: 0 4px;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.visual-box :deep(.ed-mention) {
  color: #5865f2;
  background: #5865f21a;
  border-radius: 4px;
  padding: 0 4px;
}
.visual-box :deep(.ed-code) {
  background: #f2f3f5;
  border-radius: 4px;
  padding: 1px 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}

.editor-foot {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-3, #86909c);
}
.count { flex: none; }
.count.over { color: #f53f3f; font-weight: 600; }

.emj-panel { max-height: 280px; overflow-y: auto; }
.emj-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-2, #4e5969);
  margin-bottom: 6px;
}
.emj-head.sub { margin-top: 10px; }
.emj-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 6px;
}
.emj-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--fill, #f5f6f8);
  cursor: pointer;
}
.emj-btn:hover { border-color: var(--el-color-primary, #409eff); background: #eef4ff; }
.emj-btn img { width: 24px; height: 24px; object-fit: contain; }
.emj-tip { font-size: 12px; color: var(--text-3, #86909c); padding: 4px 0; }
</style>
