<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { USE_MOCK } from '@/config'
import { VIP_NAMES } from '@/constants/vip'
import { settingsApi } from '../api'
import MeterBar from '../components/MeterBar.vue'
import MoneyInput from '../components/MoneyInput.vue'
import { useAdminStore } from '../stores/admin'
import { useAuthStore } from '../stores/auth'
import { pct } from '../utils/fmt'

// 浏览器给每个网站的 localStorage 大约 500 万字符
const STORAGE_LIMIT = 5_000_000

const router = useRouter()
const admin = useAdminStore()
const auth = useAuthStore()

const formRef = ref(null)
const loaded = ref(false)
const saving = ref(false)
const storageChars = ref(0)
const form = reactive({
  shopName: '',
  contact: '',
  notice: '',
  payTimeoutMin: 15,
  refundEnabled: true,
  refundDays: 7,
  lowStock: 5,
  vipThresholds: [null, null, null],
})

function fill(s) {
  Object.assign(form, {
    shopName: s.shopName,
    contact: s.contact,
    notice: s.notice,
    payTimeoutMin: s.payTimeoutMin,
    refundEnabled: s.refundEnabled,
    refundDays: s.refundDays,
    lowStock: s.lowStock,
    vipThresholds: [...s.vipThresholds],
  })
  storageChars.value = s.storageChars
}

onMounted(async () => {
  try {
    fill(await settingsApi.get())
    loaded.value = true
  } catch {
    /* 已提示 */
  }
})

const len = (s) => Array.from(String(s || '').trim()).length
const maxLen = (n, what) => ({
  validator: (_r, v, cb) => (len(v) > n ? cb(new Error(`${what}最多 ${n} 个字`)) : cb()),
  trigger: 'blur',
})

// 第 i 档门槛：必填、为正、比上一档高
const vipRule = (i) => ({
  validator: (_r, _v, cb) => {
    const v = form.vipThresholds
    if (v[i] === null || v[i] === undefined) return cb(new Error('请填写金额，最多两位小数'))
    if (v[i] <= 0) return cb(new Error('要大于 0'))
    if (i > 0 && v[i - 1] !== null && v[i] <= v[i - 1]) return cb(new Error(`要比 ${VIP_NAMES[i]} 的门槛高`))
    return cb()
  },
  trigger: 'blur',
})

const rules = {
  shopName: [{ required: true, message: '请填写店铺名称', trigger: 'blur' }, maxLen(12, '店铺名称')],
  contact: [maxLen(50, '客服联系方式')],
  notice: [maxLen(100, '首页公告')],
}
const vipRules = [0, 1, 2].map(vipRule)

async function save() {
  try {
    await formRef.value.validate()
  } catch {
    ElMessage.warning('有几项没填对，请看标红的地方')
    return
  }
  saving.value = true
  try {
    fill(await settingsApi.save({ ...form, vipThresholds: [...form.vipThresholds] }))
    ElMessage.success('已保存，商城刷新页面后生效')
    admin.refreshShop()
    admin.changed() // VIP 门槛变了，用户页的等级要重算
  } catch {
    /* 已提示 */
  } finally {
    saving.value = false
  }
}

const usage = computed(() => storageChars.value / STORAGE_LIMIT)
const wan = (n) => `${(n / 10000).toFixed(1)} 万`

async function resetDemo() {
  try {
    await ElMessageBox.confirm(
      '商品、卡密、订单、用户、Banner、设置都会恢复成初始演示数据，商城里的订单和个人信息也会清空，之后需要重新登录。确定恢复吗？',
      '恢复初始演示数据',
      { type: 'warning', confirmButtonText: '恢复', cancelButtonText: '再想想', confirmButtonClass: 'el-button--danger' },
    )
  } catch {
    return
  }
  try {
    await settingsApi.reset()
  } catch {
    return
  }
  auth.clear()
  ElMessage.success('已恢复初始演示数据，请重新登录')
  router.replace({ name: 'login' })
}
</script>

<template>
  <div v-loading="!loaded" class="settings">
    <el-form v-if="loaded" ref="formRef" :model="form" :rules="rules" label-width="130px" class="form">
      <div class="panel">
        <h3 class="panel-title">店铺信息</h3>
        <el-form-item label="店铺名称" prop="shopName">
          <el-input v-model="form.shopName" maxlength="12" show-word-limit style="width: 320px" />
        </el-form-item>
        <el-form-item label="客服联系方式" prop="contact">
          <el-input v-model="form.contact" maxlength="50" show-word-limit placeholder="比如：微信 xxx，工作日 9:00-18:00" style="width: 480px" />
          <div class="hint">商城里点「联系客服」时显示</div>
        </el-form-item>
        <el-form-item label="首页公告" prop="notice">
          <el-input v-model="form.notice" type="textarea" :rows="2" maxlength="100" show-word-limit placeholder="留空则首页不显示公告栏" style="width: 480px" />
        </el-form-item>
      </div>

      <div class="panel">
        <h3 class="panel-title">交易规则</h3>
        <el-form-item label="付款时限">
          <el-input-number v-model="form.payTimeoutMin" :min="5" :max="120" :step="5" step-strictly controls-position="right" />
          <span class="unit">分钟</span>
          <div class="hint">下单后这么久没付款，订单自动取消，锁定的卡密放回库存。只影响之后的新订单</div>
        </el-form-item>
        <el-form-item label="允许申请退款">
          <el-switch v-model="form.refundEnabled" />
          <div class="hint">关闭后商城不显示「申请退款」，后台仍可以直接退款</div>
        </el-form-item>
        <el-form-item label="退款期限">
          <span class="unit first">付款后</span>
          <el-input-number v-model="form.refundDays" :min="1" :max="90" :disabled="!form.refundEnabled" controls-position="right" />
          <span class="unit">天内可申请</span>
          <div class="hint">待发货的订单随时可以申请；已完成的订单要在期限内</div>
        </el-form-item>
        <el-form-item label="库存告急阈值">
          <el-input-number v-model="form.lowStock" :min="0" :max="999" controls-position="right" />
          <span class="unit">条</span>
          <div class="hint">在售卡密商品的可售数不超过这个数，就会出现在概览的「库存告急」里</div>
        </el-form-item>
      </div>

      <div class="panel">
        <h3 class="panel-title">VIP 门槛 <span class="extra muted">按累计消费（实付 − 已退款）自动定级；本期只用于统计和展示，没有折扣等权益</span></h3>
        <el-form-item v-for="i in [0, 1, 2]" :key="i" :label="`${VIP_NAMES[i + 1]} 累计满`" :prop="`vipThresholds.${i}`" :rules="vipRules[i]">
          <MoneyInput v-model="form.vipThresholds[i]" style="width: 200px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="saving" @click="save">保存设置</el-button>
        </el-form-item>
      </div>
    </el-form>

    <div v-if="USE_MOCK && loaded" class="panel">
      <h3 class="panel-title">演示数据</h3>
      <div class="storage">
        <div class="storage-head">
          <span>本地存储已用 <b>{{ pct(usage) }}</b></span>
          <span class="muted">约 {{ wan(storageChars) }} / {{ wan(STORAGE_LIMIT) }} 字符</span>
        </div>
        <MeterBar :ratio="usage" />
        <div class="hint">假数据模式下，商品图片、订单等都存在这个浏览器里。上传的图片会先压缩到 750 宽以内；快满时可以删掉不用的商品图片，或恢复初始数据。</div>
      </div>
      <div class="reset">
        <div>
          <div>恢复初始演示数据</div>
          <div class="hint">清空这个浏览器里的全部商城和后台数据，恢复成第一次打开时的样子</div>
        </div>
        <el-button type="danger" plain @click="resetDemo">恢复初始数据</el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings {
  min-height: 300px;
}
.form .panel + .panel {
  margin-top: 16px;
}
.form + .panel {
  margin-top: 16px;
}
.hint {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
}
.unit {
  margin-left: 8px;
  color: var(--text-2);
}
.unit.first {
  margin: 0 8px 0 0;
}
.storage {
  max-width: 560px;
}
.storage-head {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  font-size: 13px;
}
.reset {
  display: flex;
  gap: 16px;
  align-items: center;
  justify-content: space-between;
  max-width: 560px;
  padding-top: 16px;
  margin-top: 18px;
  font-size: 14px;
  border-top: 1px solid #f2f3f5;
}
</style>
