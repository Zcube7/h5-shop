<script setup>
// KOOK 机器人：派单通知频道、频道人员管理和新人欢迎私信。原来在「设置」页里，现在单独成页，放在 KOOK 分组下。
import { onMounted, ref } from 'vue'
import { settingsApi } from '../../api'
import KookPanel from '../../components/KookPanel.vue'

const kook = ref(null)
const shopName = ref('')
const failed = ref(false)

onMounted(async () => {
  try {
    const s = await settingsApi.get()
    shopName.value = s.shopName || ''
    kook.value = s.kook || null
  } catch {
    failed.value = true // 请求层已提示
  }
})
</script>

<template>
  <div v-loading="!kook && !failed" class="kook-bot">
    <KookPanel v-if="kook" :initial="kook" :shop-name="shopName || undefined" @saved="(s) => s?.kook && (kook = s.kook)" />
    <div v-else-if="failed" class="panel muted">读取机器人设置失败，请刷新页面重试。</div>
  </div>
</template>

<style scoped>
.kook-bot {
  max-width: 1100px;
  min-height: 200px;
}
</style>
