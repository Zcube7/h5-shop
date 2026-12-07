<script setup>
// 金额输入：按「元」输入，v-model 是整数「分」。输入不合法时 v-model 为 null（表单校验据此报错）
import { ref, watch } from 'vue'
import { centsToYuan, yuanToCents } from '@/utils/money'

const props = defineProps({
  modelValue: { type: Number, default: null },
  placeholder: { type: String, default: '0.00' },
})
const emit = defineEmits(['update:modelValue'])

const text = ref('')
watch(
  () => props.modelValue,
  (v) => {
    // 外部改了值（比如加载数据）才回填，避免输入「12.」时被格式化掉小数点
    if (v !== yuanToCents(text.value)) text.value = v === null || v === undefined ? '' : centsToYuan(v)
  },
  { immediate: true },
)

function onInput(v) {
  text.value = v.replace(/[^\d.]/g, '')
  emit('update:modelValue', text.value === '' ? null : yuanToCents(text.value))
}

function onBlur() {
  const c = yuanToCents(text.value)
  if (c !== null) text.value = centsToYuan(c)
}
</script>

<template>
  <el-input :model-value="text" :placeholder="placeholder" inputmode="decimal" @update:model-value="onInput" @blur="onBlur">
    <template #prefix>¥</template>
  </el-input>
</template>
