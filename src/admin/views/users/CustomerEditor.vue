<script setup>
import { computed, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { REAL_BACKEND } from '@/config'
import { VIP_NAMES } from '@/constants/vip'
import { customersApi, usersApi } from '../../api'
import { useAdminStore } from '../../stores/admin'
import { dateTime } from '../../utils/fmt'

const admin = useAdminStore()
const open = ref(false)
const busy = ref(false)
const customer = ref(null)
const form = reactive({})
const activation = ref(null)
const merge = ref(false)
const target = ref('')
const options = ref([])
const roster = computed(() => customer.value?.roster)
const emptyCandidate = computed(() => customer.value?.managed && roster.value && !customer.value.spendCount && customer.value.status === 'active')
const canActivate = computed(() => REAL_BACKEND && customer.value?.managed && customer.value.status === 'active' &&
  roster.value?.kookId && roster.value.kookId === form.kookId)

function edit(row = null) {
  customer.value = row
  const c = row?.roster
  Object.assign(form, {
    id: c?.id, userId: row?.id, updatedAt: c?.updatedAt, kookName: c?.kookName || row?.nickname || '',
    kookId: c?.kookId || '', kookTag: c?.kookTag || '', vipFloor: c?.vipFloor || 0, note: c?.note || '',
  })
  activation.value = null
  merge.value = false
  target.value = ''
  options.value = []
  open.value = true
}
defineExpose({ edit })

const confirm = message => ElMessageBox.confirm(message, '核对顾客身份', {
  type: 'warning', confirmButtonText: '已核对，继续', cancelButtonText: '取消',
}).then(() => true, () => false)

async function submit(action, success) {
  if (busy.value) return
  busy.value = true
  try {
    await action()
    ElMessage.success(success)
    open.value = false
    admin.changed()
  } catch {
    // 请求层已提示，保留草稿。
  } finally { busy.value = false }
}

async function save() {
  if (merge.value) {
    if (!target.value || !await confirm(`将顾客 ${customer.value.id} 的 KOOK 资料及 VIP 保底并入已注册顾客 ${target.value}？仅可合并没有订单和个人资料的空档案，原空编号将停用。`)) return
    return submit(() => customersApi.link(roster.value, target.value), '已并入注册顾客')
  }
  if (form.kookId !== (roster.value?.kookId || '') &&
    !await confirm(`请确认「${form.kookName}」的 KOOK ID 从 ${roster.value?.kookId || '未绑定'} 改为 ${form.kookId || '未绑定'}。此账号将用于 VIP 身份组和私信，原开通码会失效。`)) return
  await submit(() => customersApi.save({ ...form }), '顾客档案已保存')
}

async function remove() {
  if (!await confirm(`确认删除顾客 ${customer.value.id}「${roster.value.kookName}」？仅可删除误建且没有订单、个人资料的未注册档案。`)) return
  await submit(() => customersApi.remove(roster.value), '空档案已删除')
}

async function issue() {
  const { id } = customer.value
  const { kookId, kookName } = roster.value
  if (!await confirm(`确认已核验顾客 ${id}「${kookName}」本人持有 KOOK 账号 ${kookId}？凭此码可查看全部历史订单。重新签发会使旧码失效。`)) return
  busy.value = true
  try {
    activation.value = await customersApi.activation(id, kookId)
  } catch {
    // 请求层已提示。
  } finally { busy.value = false }
}

let revision = 0
async function findBuyer(keyword) {
  const request = ++revision
  try {
    const res = await usersApi.list({ keyword, kind: 'unlinked', size: 20 })
    if (request === revision) options.value = res.list
  } catch {
    // 请求层已提示。
  }
}
</script>

<template>
  <el-dialog v-model="open" :title="customer ? '管理顾客 · ' + customer.id : '新增顾客'" width="min(510px, 94vw)"
    append-to-body :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy" @closed="activation = null">
    <template v-if="activation">
      <strong>顾客 {{ activation.id }} · KOOK {{ roster.kookId }}</strong>
      <p>仅交给已核对的本人，提醒对方注册时勾选「我是老顾客」。开通码只显示一次。</p>
      <code class="code">{{ activation.code }}</code>
      <p class="muted">有效至 {{ dateTime(activation.expiresAt) }}，使用一次后失效。</p>
    </template>
    <template v-else-if="merge">
      <p>仅在本人已另行注册，且原档案没有订单和个人资料时使用。请先核实两个编号属于同一人。</p>
      <el-select v-model="target" filterable remote :remote-method="findBuyer" placeholder="输入已注册顾客的昵称或编号">
        <el-option v-for="u in options" :key="u.id" :label="u.nickname + ' · ' + u.id" :value="u.id"/>
      </el-select>
    </template>
    <template v-else>
      <p v-if="customer" class="muted">{{ customer.nickname }} · {{ customer.managed ? '未注册商城' : '已注册商城' }} · {{ roster?.source || (customer.managed ? '待核对' : '商城注册') }}</p>
      <el-form label-width="90px" @submit.prevent="save">
        <el-form-item label="KOOK 昵称" required>
          <el-input v-model.trim="form.kookName" maxlength="32" placeholder="可同名，请核对 KOOK ID" />
          <span v-if="customer?.kookProfile" class="muted hint">这里修改本地记录。最新昵称和曾用名请在顾客详情中查看。</span>
        </el-form-item>
        <el-form-item label="KOOK ID">
          <el-input v-model.trim="form.kookId" maxlength="20" placeholder="完整的数字用户 ID，不是 # 后的四位编号" />
          <span class="muted hint">未绑定时可以下单，不能自动授予 VIP 或签发开通码。</span>
        </el-form-item>
        <el-form-item label="KOOK 标签">
          <el-input v-model="form.kookTag" maxlength="40" placeholder="选填，保留历史标签" />
        </el-form-item>
        <el-form-item label="VIP 保底">
          <el-select v-model="form.vipFloor">
            <el-option v-for="(name, level) in VIP_NAMES" :key="level" :label="level ? name : '普通顾客'" :value="level" />
          </el-select>
          <span class="muted hint">实际等级取保底和消费等级中较高的一项。</span>
        </el-form-item>
        <el-form-item label="档案备注">
          <el-input v-model="form.note" type="textarea" :rows="2" maxlength="200" show-word-limit placeholder="仅管理员可见" />
        </el-form-item>
      </el-form>
      <div v-if="canActivate || emptyCandidate" class="tools">
        <el-button v-if="canActivate" link type="primary" :disabled="busy" @click="issue">签发商城开通码</el-button>
        <el-button v-if="emptyCandidate" link :disabled="busy" @click="merge = true">合并空档案</el-button>
        <el-button v-if="emptyCandidate" link type="danger" :disabled="busy" @click="remove">删除空档案</el-button>
      </div>
    </template>
    <template #footer>
      <el-button v-if="activation" @click="open = false">已保存开通码，关闭</el-button>
      <template v-else>
        <el-button :disabled="busy" @click="merge ? merge = false : open = false">{{ merge ? '返回' : '取消' }}</el-button>
        <el-button type="primary" :disabled="merge && !target" :loading="busy" @click="save">{{ merge ? '确认合并' : '保存' }}</el-button>
      </template>
    </template>
  </el-dialog>
</template>

<style scoped>
.hint { font-size: 12px; line-height: 1.5; margin-top: 5px; }
.tools { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 12px; border-top: 1px solid var(--el-border-color); }
.code { display: block; padding: 14px; font-size: 16px; overflow-wrap: anywhere; background: var(--fill); user-select: all; }
</style>
