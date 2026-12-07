<script setup>
// 选图：上传（先压缩到 750 宽以内）或生成色块占位图。v-model 是图片对象：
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
})
const emit = defineEmits(['update:modelValue', 'remove'])

const fileRef = ref(null)
const busy = ref(false)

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

async function onFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  busy.value = true
  try {
    emit('update:modelValue', await compressImage(file))
  } catch (err) {
    ElMessage.error(err.message || '图片处理失败')
  } finally {
    busy.value = false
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
  <div class="picker">
    <div class="box" :style="boxStyle" v-loading="busy">
      <img v-if="src" :src="src" alt="" />
      <span v-else class="empty">未选择</span>
    </div>
    <div class="ops">
      <el-button size="small" :icon="Upload" @click="fileRef.click()">上传</el-button>
      <el-button size="small" :icon="MagicStick" @click="generate">占位图</el-button>
      <el-button v-if="removable" size="small" :icon="Delete" type="danger" link @click="emit('remove')">移除</el-button>
    </div>
    <input ref="fileRef" type="file" accept="image/*" hidden @change="onFile" />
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
</style>
