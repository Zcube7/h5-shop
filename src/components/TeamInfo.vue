<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { showToast } from 'vant'
import { updateTeamCode } from '@/api/order'

const props = defineProps({ order: { type: Object, required: true } })
const emit = defineEmits(['updated', 'refresh'])
const revealed = ref(false)
const editing = ref(false)
const saving = ref(false)
const draft = ref('')
const error = ref('')
let version

const canEdit = computed(() => props.order.canEditTeamCode ??
  ['dispatching', 'assigned', 'awaitingStart', 'serving'].includes(props.order.status))
const codeRemoved = computed(() => ['cancelled', 'completed', 'refunded'].includes(props.order.status))
const contact = computed(() => ({ wechat: '微信号', kook: 'KOOK 昵称' })[props.order.contactType] || 'QQ 号')
const display = (value) => !value ? '未填写' : revealed.value ? value : '••••••'

function conceal() {
  if (document.hidden) revealed.value = false
}
onMounted(() => document.addEventListener('visibilitychange', conceal))
onUnmounted(() => document.removeEventListener('visibilitychange', conceal))

function edit() {
  draft.value = ''
  version = props.order.version
  error.value = ''
  editing.value = true
}
function close() {
  draft.value = ''
  editing.value = false
  error.value = ''
}
watch(canEdit, (allowed) => { if (!allowed) close() })

async function save() {
  if (!canEdit.value || saving.value) return
  const value = draft.value.trim()
  if (!value || [...value].length > 50) {
    error.value = '组队码需填写 1 至 50 个字符'
    return
  }
  if (version !== props.order.version) {
    version = props.order.version
    error.value = '订单已更新，请核对当前组队码后再保存'
    revealed.value = true
    return
  }
  saving.value = true
  try {
    const order = await updateTeamCode(props.order.id, value, version)
    emit('updated', order)
    close()
    showToast('组队码已更新')
  } catch (err) {
    if (err.code === 409) {
      close()
      emit('refresh')
    } else error.value = err.message || '更新失败，请重试'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="card team">
    <div class="heading">
      <h3>预约资料</h3>
      <button type="button" @click="revealed = !revealed">
        <van-icon :name="revealed ? 'closed-eye' : 'eye-o'" /> {{ revealed ? '隐藏资料' : '查看资料' }}
      </button>
    </div>
    <dl>
      <dt>{{ contact }}</dt><dd>{{ display(order.contact) }}</dd>
      <dt>游戏 ID</dt><dd>{{ display(order.gameId) }}</dd>
      <dt>组队码</dt><dd>{{ codeRemoved ? '已清除' : display(order.teamCode) }}</dd>
    </dl>
    <template v-if="canEdit">
      <van-button v-if="!editing" plain round size="small" type="primary" @click="edit">修改组队码</van-button>
      <form v-else @submit.prevent="save">
        <van-field v-model="draft" autofocus required maxlength="50" label="新组队码" autocomplete="off"
          :disabled="saving" placeholder="请输入新组队码" :error-message="error" @update:model-value="error = ''" />
        <div class="buttons">
          <van-button native-type="button" round size="small" :disabled="saving" @click="close">取消</van-button>
          <van-button native-type="submit" type="primary" round size="small" :loading="saving">保存组队码</van-button>
        </div>
      </form>
    </template>
    <p v-if="!codeRemoved">服务进行中，接单打手可查看游戏 ID 和组队码。取消、完成或售后通过后组队码自动清除。</p>
  </section>
</template>

<style scoped>
.team { font-size: 14px; --van-cell-horizontal-padding: 0; --van-field-label-width: 5em; }
.heading, .buttons { display: flex; align-items: center; justify-content: space-between; }
.heading h3 { font-size: 15px; margin: 0; }
.heading button { font-size: 13px; padding: 6px; color: #b53d15; background: transparent; border: 0; }
dl { display: grid; grid-template-columns: 6em 1fr; gap: 12px 8px; }
dt { color: var(--text-2); }
dd { margin: 0; overflow-wrap: anywhere; }
.buttons { justify-content: flex-end; gap: 10px; }
p { font-size: 12px; line-height: 1.6; color: var(--text-2); margin-bottom: 0; }
</style>
