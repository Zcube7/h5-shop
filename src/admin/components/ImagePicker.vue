<script setup>
// 选图：上传压缩图，或生成色块占位图。v-model 是图片对象：
//   上传的：{ url, w, h }；占位图：{ ph: { hue, title, sub, layout? }, w, h, url（预览用） }
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Delete, MagicStick, Upload } from '@element-plus/icons-vue'
import { placeholder } from '@/mock/placeholder'
import { compressImage } from '../utils/file'

const props = defineProps({
  modelValue: { type: Object, default: null },
  /** 生成占位图时的文字 */
  title: { type: String, default: '' },
  sub: { type: String, default: '' },
  /** 占位图尺寸，比如 [600, 800]；banner 用 [750, 320] */
  size: { type: Array, default: () => [600, 800] },
  layout: { type: String, default: 'card' },
  /** 预览框宽度（px），高度按比例 */
  width: { type: Number, default: 120 },
  removable: { type: Boolean, default: false },
  poster: Boolean,
})
const emit = defineEmits(['update:modelValue', 'remove', 'uploading'])

const fileRef = ref(null)
const busy = ref(false)
const preview = ref(false)

const src = computed(() => {
  const v = props.modelValue
  if (!v) return ''
  if (v.url) return v.url
  return v.ph ? placeholder({ ...v.ph, w: v.w, h: v.h }) : ''
})
const boxStyle = computed(() => {
  const [w, h] = props.modelValue ? [props.modelValue.w, props.modelValue.h] : props.size
  return { width: `${props.width}px`, aspectRatio: `${w} / ${h}` }
})
// 预览框窄（详情图）时按钮只放图标，整行不超过图片宽，几张图之间的间距才整齐
const compact = computed(() => props.width < 150)

async function onFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  busy.value = true
  emit('uploading', 1)
  try {
    emit('update:modelValue', await compressImage(file, { poster: props.poster }))
  } catch (err) {
    ElMessage.error(err.message || '图片处理失败')
  } finally {
    busy.value = false
    emit('uploading', -1)
  }
}

// 每点一次换一个颜色
function generate() {
  const [w, h] = props.size
  const ph = {
    hue: Math.floor(Math.random() * 360),
    title: (props.title || '商品').slice(0, 12),
    sub: props.sub.slice(0, 16),
  }
  if (props.layout === 'banner') ph.layout = 'banner'
  emit('update:modelValue', { ph, w, h, url: placeholder({ ...ph, w, h }) })
}
</script>

<template>
  <div class="picker" :style="{ width: `${width}px` }">
    <div class="box" :class="{ poster }" :style="boxStyle" v-loading="busy">
      <img v-if="src" :src="src" alt="" :title="poster ? '点击查看完整海报' : undefined" @click="preview = poster" />
      <span v-else class="empty">未选择</span>
    </div>
    <div v-if="compact" class="ops compact">
      <el-tooltip content="上传图片" placement="bottom">
        <el-button size="small" :icon="Upload" circle aria-label="上传图片" @click="fileRef.click()" />
      </el-tooltip>
      <el-tooltip content="换一张占位图" placement="bottom">
        <el-button size="small" :icon="MagicStick" circle aria-label="换一张占位图" @click="generate" />
      </el-tooltip>
      <el-tooltip v-if="removable" content="移除" placement="bottom">
        <el-button size="small" :icon="Delete" circle type="danger" plain aria-label="移除" @click="emit('remove')" />
      </el-tooltip>
    </div>
    <div v-else class="ops">
      <el-button size="small" :disabled="busy" :icon="Upload" @click="fileRef.click()">{{ poster && src ? '替换' : '上传' }}</el-button>
      <el-button v-if="poster && src" size="small" @click="preview = true">预览</el-button>
      <el-button v-else size="small" :disabled="busy" :icon="MagicStick" @click="generate">占位图</el-button>
      <el-button v-if="removable" size="small" :disabled="busy" :icon="Delete" type="danger" link @click="emit('remove')">移除</el-button>
    </div>
    <input ref="fileRef" type="file" accept="image/*" hidden @change="onFile" />
    <el-dialog v-if="poster" v-model="preview" title="海报预览" width="min(900px, 95vw)" top="4vh" append-to-body destroy-on-close>
      <div class="full"><img :src="src" :alt="title" /></div>
    </el-dialog>
  </div>
</template>

<style scoped>
.picker {
  display: inline-flex;
  flex-direction: column;
  gap: 8px;
}
.box {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: #f7f8fa;
  border: 1px dashed #dcdfe6;
  border-radius: 6px;
}
.box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.box.poster {
  max-height: 200px;
}
.poster img {
  cursor: zoom-in;
  object-position: center top;
}
.full {
  max-height: 78vh;
  overflow-y: auto;
}
.full img {
  display: block;
  max-width: 100%;
  margin: auto;
}
.empty {
  font-size: 12px;
  color: var(--text-3);
}
.ops {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.ops .el-button + .el-button {
  margin-left: 0;
}
.ops.compact {
  gap: 8px;
  justify-content: center;
}
</style>
