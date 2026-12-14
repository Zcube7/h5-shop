<script setup>
import { computed } from 'vue'
import { ArrowDown, ArrowUp, Delete, Plus } from '@element-plus/icons-vue'
import { ElMessageBox } from 'element-plus'
import { VIP_NAMES } from '@/constants/vip'
import { newOption, VIP_TYPES } from '../../utils/goodsOptions'

const groups = defineModel({ type: Array, required: true })
const count = computed(() => groups.value.reduce((n, g) => n + g.rows.length, 0))

function move(list, index, offset) {
  const [item] = list.splice(index, 1)
  list.splice(index + offset, 0, item)
}

async function removeGroup(index) {
  const group = groups.value[index]
  const ok = await ElMessageBox.confirm(`移除第 ${index + 1} 组和其中的 ${group.rows.length} 个价位？保存后生效。`, '移除分组', { type: 'warning' })
    .then(() => true).catch(() => false)
  if (ok) groups.value.splice(index, 1)
}
</script>

<template>
  <div class="options">
    <div class="intro">
      <span>限购均按每人购买件数计算，填 0 表示不限。商品和价位的限制同时生效。</span>
      <span>{{ count }} / 100 档</span>
    </div>
    <section v-for="(group, i) in groups" :key="i" class="group">
      <div class="heading">
        <b>第 {{ i + 1 }} 组</b>
        <el-input v-model="group.name" placeholder="分组名称，如「双人陪玩」" :aria-label="`第 ${i + 1} 组名称`" maxlength="30" style="width: 245px" />
        <el-button v-if="groups.length > 1" link :icon="ArrowUp" :disabled="!i" title="上移分组" @click="move(groups, i, -1)" />
        <el-button v-if="groups.length > 1" link :icon="ArrowDown" :disabled="i === groups.length - 1" title="下移分组" @click="move(groups, i, 1)" />
        <el-button v-if="groups.length > 1" link type="danger" @click="removeGroup(i)">移除分组</el-button>
      </div>
      <div class="scroll">
        <div class="line labels">
          <span>价位名称</span><span>售价（元）</span><span>累计限购</span><span>每日限购</span><span>每周限购</span><span>最低等级</span><span>优惠类型</span><span>操作</span>
        </div>
        <div v-for="(row, j) in group.rows" :key="row.id" class="line">
          <el-input v-model="row.label" aria-label="价位名称" placeholder="如「基础版」" maxlength="60" />
          <el-input v-model="row.yuan" aria-label="价位售价（元）" placeholder="0.00" inputmode="decimal" />
          <el-input-number v-model="row.limit" aria-label="每人累计限购" :controls="false" :min="0" />
          <el-input-number v-model="row.dailyLimit" aria-label="每人每日限购" :controls="false" :min="0" />
          <el-input-number v-model="row.weeklyLimit" aria-label="每人每周限购" :controls="false" :min="0" />
          <el-select v-model="row.minVip" aria-label="价位最低会员等级">
            <el-option v-for="(name, level) in VIP_NAMES" :key="level" :label="level ? name : '不限'" :value="level" />
          </el-select>
          <el-select v-model="row.vipType" aria-label="价位优惠类型" placeholder="沿用商品" :empty-values="[null, undefined]">
            <el-option label="沿用商品" value="" />
            <el-option v-for="(name, type) in VIP_TYPES" :key="type" :label="name" :value="type" />
          </el-select>
          <div class="actions">
            <el-button link :icon="ArrowUp" :disabled="!j" title="上移价位" @click="move(group.rows, j, -1)" />
            <el-button link :icon="ArrowDown" :disabled="j === group.rows.length - 1" title="下移价位" @click="move(group.rows, j, 1)" />
            <el-button link type="danger" :icon="Delete" :disabled="group.rows.length === 1" title="移除价位" @click="group.rows.splice(j, 1)" />
          </div>
        </div>
      </div>
      <el-button type="primary" link :icon="Plus" :disabled="count >= 100" @click="group.rows.push(newOption())">添加价位</el-button>
    </section>
    <el-button type="primary" plain :icon="Plus" :disabled="count >= 100" @click="groups.push({ name: '', rows: [newOption()] })">添加分组</el-button>
  </div>
</template>

<style scoped>
.options {
  width: 100%;
  min-width: 0;
}
.intro, .heading, .actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
.intro {
  justify-content: space-between;
  color: var(--text-2);
  font-size: 13px;
}
.group {
  margin: 4px 0 12px;
  padding: 14px;
  border: 1px solid var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
  border-radius: 8px;
}
.group .el-button + .el-button {
  margin-left: 0;
}
.scroll {
  overflow-x: auto;
  margin: 8px 0;
}
.line {
  display: grid;
  grid-template-columns: minmax(135px, 1fr) 94px repeat(3, 64px) 98px 112px 78px;
  gap: 8px;
  min-width: 765px;
  margin-bottom: 6px;
}
.line .el-input-number {
  width: 100%;
}
.labels {
  color: var(--text-2);
  font-size: 13px;
  line-height: 20px;
}
</style>
