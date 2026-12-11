<script setup>
// 派单 / 改派弹窗：上面是订单信息（含仅客服可见的联系方式），下面选打手、写派单备注
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { FORM_VISIBLE_TEXT } from '@/constants/order'
import { staffApi, workApi } from '../../api'
import { yuan } from '../../utils/fmt'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** 订单（管理员 / 客服视图） */
  order: { type: Object, default: null },
})
const emit = defineEmits(['update:modelValue', 'done'])

const open = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
})

const boosters = ref([])
const loading = ref(false)
const busy = ref(false)
const pick = ref('')
const note = ref('')

const redispatch = computed(() => props.order?.status === 'assigned')
const gameId = computed(() => props.order?.goods.categoryId)

watch(open, async (v) => {
  if (!v || !props.order) return
  const o = props.order
  pick.value = ''
  note.value = (redispatch.value ? o.dispatchNote : o.remark) || ''
  loading.value = true
  try {
    const list = await staffApi.list()
    boosters.value = list
      .filter((s) => s.role === 'booster' && s.status === 'active')
      .map((s) => ({ ...s, done30: s.done30 ?? s.perf30?.done ?? 0, fit: s.games.includes(o.goods.categoryId), current: s.id === o.boosterId }))
      // 擅长这款游戏的、在线的、手上单少的排前面
      .sort((a, b) => Number(b.fit) - Number(a.fit) || Number(b.online) - Number(a.online) || a.active / a.maxActive - b.active / b.maxActive)
  } catch {
    open.value = false
  } finally {
    loading.value = false
  }
})

const chosen = computed(() => boosters.value.find((b) => b.id === pick.value))

async function submit() {
  const b = chosen.value
  if (!b) return ElMessage.warning('请先选一个打手')
  const warn = [!b.online && '这个打手现在是「休息」状态', b.active >= b.maxActive && `他手上已经有 ${b.active} 单（上限 ${b.maxActive}）`, !b.fit && '他的擅长游戏里没有这款'].filter(Boolean)
  if (warn.length) {
    const ok = await ElMessageBox.confirm(`${warn.join('；')}。确定还派给他吗？`, '提醒', { confirmButtonText: '照样派', cancelButtonText: '换一个', type: 'warning' })
      .then(() => true)
      .catch(() => false)
    if (!ok) return
  }
  busy.value = true
  try {
    const o = await workApi.dispatch(props.order.id, b.id, note.value.trim())
    ElMessage.success(redispatch.value ? `已改派给 ${b.name}` : `已派给 ${b.name}`)
    open.value = false
    emit('done', o)
  } catch {
    /* 已提示；状态变了（409）由调用方刷新 */
    emit('done', null)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-dialog v-model="open" :title="redispatch ? '改派' : '派单'" width="760px" append-to-body :close-on-click-modal="false" class="dispatch-dialog">
    <template v-if="order">
      <div class="info">
        <div class="info-head">
          <b>{{ order.goods.title }}</b>
          <span class="muted">× {{ order.quantity }} {{ order.goods.unit || '件' }} · 实付 {{ yuan(order.amount) }} · 买家 {{ order.buyer.nickname }}</span>
        </div>
        <div class="form-grid">
          <div v-for="f in order.form" :key="f.label" class="fv">
            <span class="k">{{ f.label }}</span>
            <span class="v">{{ f.visible === 'serving' ? '••••••（打手接单后可见）' : f.value || '—' }}</span>
            <el-tag v-if="f.visible !== 'booster'" size="small" type="info" effect="plain">{{ FORM_VISIBLE_TEXT[f.visible] }}</el-tag>
          </div>
          <div class="fv">
            <span class="k">买家留言</span>
            <span class="v">{{ order.remark || '—' }}</span>
            <el-tag size="small" type="info" effect="plain">仅客服</el-tag>
          </div>
        </div>
      </div>

      <div class="sub-title">选择打手 <span class="muted">高亮的游戏 = 擅长这单的游戏</span></div>
      <el-table v-loading="loading" :data="boosters" size="small" max-height="300" highlight-current-row row-key="id" class="b-table" @row-click="(r) => (pick = r.id)">
        <el-table-column width="40">
          <template #default="{ row }"><el-radio v-model="pick" :value="row.id" @click.stop><span /></el-radio></template>
        </el-table-column>
        <el-table-column label="打手" width="130">
          <template #default="{ row }">
            <span class="dot" :class="{ on: row.online }" />{{ row.name }}
            <el-tag v-if="row.current" size="small" effect="plain">当前</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="70">
          <template #default="{ row }"><span :class="row.online ? 'on-text' : 'muted'">{{ row.online ? '接单中' : '休息' }}</span></template>
        </el-table-column>
        <el-table-column label="手上 / 上限" width="90" align="center">
          <template #default="{ row }">
            <span :class="{ full: row.active >= row.maxActive }">{{ row.active }} / {{ row.maxActive }}</span>
          </template>
        </el-table-column>
        <el-table-column label="擅长游戏" min-width="220">
          <template #default="{ row }">
            <span v-for="(g, i) in row.games" :key="g" class="game" :class="{ hit: g === gameId }">{{ row.gameNames[i] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="近 30 天完成" width="100" align="right">
          <template #default="{ row }">{{ row.done30 }} 单</template>
        </el-table-column>
      </el-table>

      <div class="sub-title">派单备注 <span class="muted">打手能看到；默认带上买家留言，改好再发</span></div>
      <el-input v-model="note" type="textarea" :rows="2" maxlength="100" show-word-limit placeholder="比如：老板晚上 10 点后才有空" />
    </template>
    <template #footer>
      <el-button @click="open = false">取消</el-button>
      <el-button type="primary" :loading="busy" :disabled="!pick" @click="submit">{{ redispatch ? '确认改派' : '确认派单' }}{{ chosen ? `给 ${chosen.name}` : '' }}</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.info {
  padding: 12px 14px;
  background: #f7f8fa;
  border-radius: 6px;
}
.info-head {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: baseline;
  margin-bottom: 8px;
}
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 20px;
}
.fv {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 13px;
}
.fv .k {
  flex: none;
  width: 70px;
  color: var(--text-3);
}
.fv .v {
  min-width: 0;
  word-break: break-all;
}
.sub-title {
  margin: 16px 0 8px;
  font-weight: 600;
}
.sub-title .muted {
  margin-left: 6px;
  font-size: 12px;
  font-weight: normal;
}
.b-table :deep(.el-table__row) {
  cursor: pointer;
}
.b-table :deep(.el-radio__label) {
  display: none;
}
.dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-right: 6px;
  vertical-align: 1px;
  background: #c9cdd4;
  border-radius: 50%;
}
.dot.on {
  background: #00b42a;
}
.on-text {
  color: #00b42a;
}
.full {
  font-weight: 600;
  color: #f53f3f;
}
.game {
  display: inline-block;
  padding: 0 6px;
  margin: 1px 4px 1px 0;
  font-size: 12px;
  line-height: 20px;
  color: var(--text-2);
  background: #f2f3f5;
  border-radius: 3px;
}
.game.hit {
  color: #fff;
  background: #ff6034;
}
</style>
