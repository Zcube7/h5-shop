<script setup>
import { formatTime } from '@/utils/format'
import { auditRoles } from '../utils/audit'

defineProps({ rows: { type: Array, required: true } })
const result = code => code === 429 ? 'limited' : code < 400 ? 'success' : 'failed'
const names = { success: '成功', limited: '受限', failed: '失败' }
function identity(row) {
  const name = row.actor || row.username || auditRoles[row.role]
  return [auditRoles[row.role], row.username].filter(value => value && value !== name).join(' · ')
}
</script>

<template>
  <table class="records">
    <thead>
      <tr>
        <th>时间（北京）</th><th>账号或操作人</th><th>事件</th><th>对象</th><th>结果</th><th>原因</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in rows" :key="r.id">
        <td class="time">{{ formatTime(r.at) }}</td>
        <td class="person">
          <strong>{{ r.actor || r.username || auditRoles[r.role] || '未记录' }}</strong>
          <small>{{ identity(r) }}</small>
        </td>
        <td class="event" :title="r.action">{{ r.label || r.action || '历史操作' }}</td>
        <td class="target">{{ r.target || '—' }}</td>
        <td class="result"><span :class="result(r.outcome)">{{ names[result(r.outcome)] }}</span></td>
        <td class="reason">{{ r.reason || (result(r.outcome) === 'success' ? '—' : '未记录原因') }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.records { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 14px; line-height: 1.5; }
th, td { padding: 12px 10px; text-align: left; overflow-wrap: anywhere; }
th { background: #f5f7fa; color: var(--text-2); font-size: 13px; }
th:first-child { width: 160px; }
th:nth-child(5) { width: 72px; }
th:last-child { width: 23%; }
tr { border-bottom: 1px solid #edf0f4; }
tbody tr:hover { background: #fafcff; }
strong { font-weight: 500; }
small { display: block; color: #667388; font-size: 12px; }
.time, .reason { color: var(--text-2); font-size: 13px; }
.time { font-variant-numeric: tabular-nums; }
.result span { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 500; }
.success { color: #08784c; background: #eaf8f1; }
.limited { color: #945400; background: #fff3d9; }
.failed { color: #b42318; background: #fff0ef; }
@container audit (max-width: 800px) {
  .records, tbody { display: block; }
  thead { display: none; }
  tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'event result' 'time time' 'person person' 'target target' 'reason reason';
    gap: 4px;
    padding: 12px 0;
  }
  td { padding: 0; }
  .event { grid-area: event; font-weight: 600; }
  .time { grid-area: time; color: #667388; margin-bottom: 3px; }
  .person { grid-area: person; }
  .person small { display: inline; margin-left: 6px; }
  .target { grid-area: target; }
  .result { grid-area: result; }
  .reason { grid-area: reason; font-size: 14px; }
  .person::before, .target::before, .reason::before { display: inline-block; width: 58px; color: #667388; font-size: 13px; }
  .person::before { content: '账号'; }
  .target::before { content: '对象'; }
  .reason::before { content: '原因'; }
}
</style>
