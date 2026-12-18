<script setup>
import { computed, onMounted, ref } from 'vue'
import { settingsApi } from '../api'

const props = defineProps({ loading: Boolean, base: Object, draft: Object })
defineEmits(['reload'])
const latest = ref(null)
onMounted(async () => {
  if (!props.base) return
  try { latest.value = (await settingsApi.get()).kook } catch { /* 仍可手动重载 */ }
})

const changes = computed(() => {
  const { base, draft } = props
  if (!latest.value || !base || !draft) return []
  const rows = []
  function add(name, before, now, local) {
    if (before !== now) rows.push({ name, before, now, local })
  }
  add('目标服务器', base.roleGuildId, latest.value.roleGuildId, draft.roleGuildId ?? base.roleGuildId)
  for (const [level, id] of Object.entries(draft.vipRoleIds)) {
    add(level === '0' ? '普通顾客' : 'VIP' + level, base.vipRoleIds[level], latest.value.vipRoleIds[level], id)
  }
  return rows
})
</script>

<template>
  <div class="conflict" role="alert">
    相关设置已变更，暂未保存。重新载入将采用服务器上的冲突项，保留其余修改。
    <el-button type="primary" link :loading="loading" @click="$emit('reload')">重新载入</el-button>
    <table v-if="changes.length">
      <thead><tr><th>变更项</th><th>打开页面时</th><th>服务器当前值</th><th>本页草稿</th></tr></thead>
      <tbody>
        <tr v-for="row in changes" :key="row.name">
          <th>{{ row.name }}</th><td>{{ row.before || '未设置' }}</td>
          <td>{{ row.now || '未设置' }}</td><td>{{ row.local || '未设置' }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.conflict { width: 100%; margin: 6px 0; padding: 8px 12px; font-size: 13px; line-height: 1.6; color: var(--warn); background: var(--warn-tint); border-radius: 6px; }
table { width: 100%; margin-top: 6px; text-align: left; color: var(--text-1); table-layout: fixed; overflow-wrap: anywhere; }
th, td { padding: 4px; }
</style>
