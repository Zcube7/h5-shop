// 员工（打手 / 历史兼任员工）余额计算与线下提现、打款、退回、冲正接口。
// 金额一律以整数「分」存储与运算：
//   累计收入 = 旧系统期初累计收入 + 新系统已完成有效订单分成（含售后审核中）
//   剩余余额 = 累计收入 - 提现锁定（待打款） - 已提现（旧系统期初已提 + 新系统已打款）
//   当前可提 = 剩余余额 - 售后审核中暂冻结分成
import { ERR } from '../api/errors.js'
import { ORDER_STATUS as S } from '../constants/order.js'
import { boosterRankOrder, ROLE, ROLE_TEXT } from '../constants/staff.js'
import { WITHDRAWAL_SOURCE, WITHDRAWAL_SOURCE_TEXT, WITHDRAWAL_STATUS as WS, WITHDRAWAL_STATUS_TEXT } from '../constants/withdrawal.js'
import { formatPrice, formatTime } from '../utils/format.js'
import { boosterProfile, staffAvatars } from './boosterProfiles.js'
import { assignedBoosterIds } from './dispatch.js'
import { boosterSplit, isIncomeOrder } from './stats.js'
import { ALNUM, fail, inRange, paginate, textLen, toCsv, toInt, trimStr } from './util.js'

const ADMIN = ['admin']
const STAFF = ['admin', 'cs']
const BOOSTER = ['booster']

export const WITHDRAWAL_ROUTE_ROLES = {
  'GET /admin/booster/withdrawals': BOOSTER,
  'POST /admin/booster/withdrawals/apply': BOOSTER,
  'GET /admin/withdrawals/pending-count': STAFF,
  'GET /admin/withdrawals/overview': STAFF,
  'GET /admin/withdrawals/list': STAFF,
  'GET /admin/withdrawals/balances': STAFF,
  'GET /admin/withdrawals/export': STAFF,
  'POST /admin/withdrawals/pay': STAFF,
  'POST /admin/withdrawals/reject': STAFF,
  'POST /admin/withdrawals/record': STAFF,
  'POST /admin/withdrawals/void': ADMIN,
}

export const EMPTY_LEDGER = Object.freeze({
  legacyIncome: 0,
  legacyWithdrawn: 0,
  orderIncome: 0,
  refundingIncome: 0,
  totalIncome: 0,
  lockedAmount: 0,
  paidWithdrawals: 0,
  withdrawnAmount: 0,
  balance: 0,
  availableAmount: 0,
  importedAt: null,
})

/** 按当前员工、订单、期初账本与提现流水实时汇总每人账面（Map<staffId, Ledger>） */
export function computeStaffLedgers({ staff = [], orders = [], ledgerInit = [], withdrawals = [] }) {
  const map = new Map()
  const ensure = (id) => {
    let row = map.get(id)
    if (!row) {
      row = { ...EMPTY_LEDGER }
      map.set(id, row)
    }
    return row
  }
  for (const st of staff) ensure(st.id)
  for (const init of ledgerInit) {
    const row = ensure(init.staffId)
    row.legacyIncome = init.legacyIncome || 0
    row.legacyWithdrawn = init.legacyWithdrawn || 0
    row.importedAt = init.importedAt ?? null
  }
  for (const o of orders) {
    if (!isIncomeOrder(o)) continue
    const freezing = o.status === S.REFUNDING && o.refundFrom === S.COMPLETED
    for (const id of assignedBoosterIds(o)) {
      const split = boosterSplit(o, id)
      if (!split) continue
      const row = ensure(id)
      row.orderIncome += split
      if (freezing) row.refundingIncome += split
    }
  }
  for (const w of withdrawals) {
    const row = ensure(w.staffId)
    if (w.status === WS.PENDING) row.lockedAmount += w.amount
    else if (w.status === WS.PAID) row.paidWithdrawals += w.amount
  }
  for (const row of map.values()) {
    row.totalIncome = row.legacyIncome + row.orderIncome
    row.withdrawnAmount = row.legacyWithdrawn + row.paidWithdrawals
    row.balance = row.totalIncome - row.lockedAmount - row.withdrawnAmount
    row.availableAmount = row.balance - row.refundingIncome
  }
  return map
}

export function loadStaffLedgers(ctx, preloaded = {}) {
  return computeStaffLedgers({
    staff: preloaded.staff ?? ctx.load('staff'),
    orders: preloaded.orders ?? ctx.load('orders'),
    ledgerInit: preloaded.ledgerInit ?? ctx.load('ledgerInit'),
    withdrawals: preloaded.withdrawals ?? ctx.load('withdrawals'),
  })
}

function readAmount(value) {
  const amount = toInt(value)
  if (!Number.isSafeInteger(amount) || !inRange(amount, 1, 100_000_000)) {
    fail(ERR.BAD_REQUEST, '提现金额需在 0.01 到 1,000,000.00 元之间')
  }
  return amount
}

function readOptionalNote(value, label, max = 100) {
  const s = trimStr(value)
  if (textLen(s) > max) fail(ERR.BAD_REQUEST, `${label}最多 ${max} 个字`)
  return s
}

function readRequiredReason(value, label, max = 100) {
  const s = trimStr(value)
  if (!s) fail(ERR.BAD_REQUEST, `请填写${label}`)
  if (textLen(s) > max) fail(ERR.BAD_REQUEST, `${label}最多 ${max} 个字`)
  return s
}

function nextWithdrawalId(list, now, randStr) {
  const d = new Date(now + 8 * 3600_000)
  const day = d.toISOString().slice(0, 10).replaceAll('-', '')
  let id
  do {
    id = `W${day}${randStr(6, ALNUM).toUpperCase()}`
  } while (list.some((x) => x.id === id))
  return id
}

function checkAvailable(ledger, amount) {
  if (amount <= ledger.availableAmount) return
  if (ledger.refundingIncome > 0 && amount <= ledger.balance) {
    fail(ERR.STATE, '部分完单收入正处于售后处理中，暂不可提现')
  }
  fail(ERR.STATE, '提现金额超过当前可提现余额')
}

export function withdrawalRoutes(ctx) {
  const { now } = ctx

  // 客服只允许查看与操作打手账目（保护管理员/店主个人账目与手机号隐私）；管理员可看全部角色。
  function canAccessStaff(me, st) {
    if (!st) return false
    if (me.role === ROLE.ADMIN) return true
    return st.role === ROLE.BOOSTER
  }

  function visibleStaff(staff, me, roleFilter = '') {
    return staff.filter((st) => {
      if (!canAccessStaff(me, st)) return false
      if (me.role === ROLE.ADMIN && roleFilter && st.role !== roleFilter) return false
      return true
    })
  }

  function staffSummary(st, me, profiles) {
    const isAdmin = me.role === ROLE.ADMIN
    const avatars = st.role === ROLE.BOOSTER ? boosterProfile(st, profiles) : staffAvatars(st, profiles)
    return {
      id: st.id,
      name: st.name,
      role: st.role,
      roleText: ROLE_TEXT[st.role],
      status: st.status,
      phone: st.phone || '',
      ...(isAdmin && { employeeNo: st.employeeNo || '' }),
      rank: st.role === ROLE.BOOSTER ? avatars.rank || '' : '',
      ...(avatars.avatar && { avatar: avatars.avatar }),
      ...(avatars.kookAvatar && { kookAvatar: avatars.kookAvatar }),
    }
  }

  function matchKeyword(st, kw, isAdmin) {
    if (!kw) return true
    const fields = isAdmin
      ? [st.id, st.name, st.username, st.employeeNo, st.phone]
      : [st.name, st.phone]
    return fields.some((v) => String(v || '').toLowerCase().includes(kw))
  }

  function withdrawalView(w, st, me, profiles) {
    return {
      ...w,
      statusText: WITHDRAWAL_STATUS_TEXT[w.status] || w.status,
      sourceText: WITHDRAWAL_SOURCE_TEXT[w.source] || w.source,
      ...(st && { staff: staffSummary(st, me, profiles) }),
    }
  }

  function filteredRecords(d, me, staffMap, list) {
    const isAdmin = me.role === ROLE.ADMIN
    const kw = trimStr(d.keyword).toLowerCase()
    const status = trimStr(d.status)
    const source = trimStr(d.source)
    const staffId = trimStr(d.staffId)
    const role = isAdmin ? trimStr(d.role) : ROLE.BOOSTER
    return list.filter((w) => {
      const st = staffMap.get(w.staffId)
      if (!canAccessStaff(me, st)) return false
      if (role && st.role !== role) return false
      if (staffId && w.staffId !== staffId) return false
      if (status && w.status !== status) return false
      if (source && w.source !== source) return false
      if (kw && !String(w.id).toLowerCase().includes(kw) && !matchKeyword(st, kw, isAdmin)) return false
      return true
    })
  }

  function filteredBalances(d, me, staff, ledgers) {
    const isAdmin = me.role === ROLE.ADMIN
    const kw = trimStr(d.keyword).toLowerCase()
    const role = isAdmin ? trimStr(d.role) : ROLE.BOOSTER
    const scope = trimStr(d.scope) // '' | 'positive' | 'locked' | 'negative' | 'active_ledger'
    return visibleStaff(staff, me, role)
      .filter((st) => {
        if (d.status && st.status !== d.status) return false
        if (!matchKeyword(st, kw, isAdmin)) return false
        const l = ledgers.get(st.id) || EMPTY_LEDGER
        if (scope === 'positive' && l.balance <= 0) return false
        if (scope === 'locked' && l.lockedAmount <= 0) return false
        if (scope === 'negative' && l.balance >= 0) return false
        if (scope === 'has_data' && l.totalIncome === 0 && l.lockedAmount === 0 && l.withdrawnAmount === 0) return false
        return true
      })
      .sort((a, b) => {
        const la = ledgers.get(a.id) || EMPTY_LEDGER
        const lb = ledgers.get(b.id) || EMPTY_LEDGER
        return lb.lockedAmount - la.lockedAmount
          || lb.balance - la.balance
          || lb.totalIncome - la.totalIncome
          || boosterRankOrder(a.profile?.rank || '') - boosterRankOrder(b.profile?.rank || '')
          || a.id.localeCompare(b.id, 'en', { numeric: true })
      })
  }

  return {
    // ===== 打手本人工作台：查看余额与提现记录、发起提现申请 =====
    'GET /admin/booster/withdrawals': (d, { me }) => {
      const staff = ctx.load('staff')
      const withdrawals = ctx.load('withdrawals')
      const ledger = loadStaffLedgers(ctx, { staff, withdrawals }).get(me.id) || EMPTY_LEDGER
      const list = withdrawals
        .filter((w) => w.staffId === me.id)
        .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
        .map((w) => withdrawalView(w, null, me))
      return { ledger, list, serverNow: now() }
    },

    'POST /admin/booster/withdrawals/apply': (d, { me }) => {
      const amount = readAmount(d?.amount)
      const payeeInfo = readOptionalNote(d?.payeeInfo, '收款说明', 100)
      const staff = ctx.load('staff')
      const withdrawals = ctx.load('withdrawals')
      const ledger = loadStaffLedgers(ctx, { staff, withdrawals }).get(me.id) || EMPTY_LEDGER
      checkAvailable(ledger, amount)
      const t = now()
      const record = {
        id: nextWithdrawalId(withdrawals, t, ctx.randStr),
        staffId: me.id,
        amount,
        status: WS.PENDING,
        source: WITHDRAWAL_SOURCE.BOOSTER,
        payeeInfo,
        createdAt: t,
        createdBy: me.id,
        createdByName: me.name,
        handledAt: null,
        handledBy: '',
        handledByName: '',
        handleNote: '',
        voidedAt: null,
        voidedBy: '',
        voidedByName: '',
        voidReason: '',
      }
      withdrawals.unshift(record)
      ctx.save('withdrawals', withdrawals)
      const nextLedger = loadStaffLedgers(ctx, { staff, withdrawals }).get(me.id) || EMPTY_LEDGER
      return { id: record.id, record: withdrawalView(record, null, me), ledger: nextLedger }
    },

    // ===== 客服 & 管理员：左侧菜单待打款红点、汇总卡片、提现列表、余额总表 =====
    'GET /admin/withdrawals/pending-count': (d, { me }) => {
      const staffMap = new Map(ctx.load('staff').map((s) => [s.id, s]))
      let pending = 0
      for (const w of ctx.load('withdrawals')) {
        if (w.status === WS.PENDING && canAccessStaff(me, staffMap.get(w.staffId))) pending += 1
      }
      return { pending }
    },

    'GET /admin/withdrawals/overview': (d, { me }) => {
      const staff = ctx.load('staff')
      const withdrawals = ctx.load('withdrawals')
      const ledgers = loadStaffLedgers(ctx, { staff, withdrawals })
      const role = me.role === ROLE.ADMIN ? trimStr(d?.role) : ROLE.BOOSTER
      const targets = visibleStaff(staff, me, role)
      const targetIds = new Set(targets.map((s) => s.id))
      let totalIncome = 0
      let totalWithdrawn = 0
      let totalLocked = 0
      let totalBalance = 0
      let positiveCount = 0
      let negativeCount = 0
      for (const st of targets) {
        const l = ledgers.get(st.id) || EMPTY_LEDGER
        totalIncome += l.totalIncome
        totalWithdrawn += l.withdrawnAmount
        totalLocked += l.lockedAmount
        totalBalance += l.balance
        if (l.balance > 0) positiveCount += 1
        else if (l.balance < 0) negativeCount += 1
      }
      const counts = { all: 0, pending: 0, paid: 0, rejected: 0, voided: 0 }
      for (const w of withdrawals) {
        if (!targetIds.has(w.staffId)) continue
        counts.all += 1
        if (w.status in counts) counts[w.status] += 1
      }
      return {
        totalIncome,
        totalWithdrawn,
        totalLocked,
        totalBalance,
        positiveCount,
        negativeCount,
        staffCount: targets.length,
        counts,
        serverNow: now(),
      }
    },

    'GET /admin/withdrawals/list': (d = {}, { me }) => {
      const staff = ctx.load('staff')
      const staffMap = new Map(staff.map((s) => [s.id, s]))
      const profiles = ctx.kookProfiles?.()
      const all = ctx.load('withdrawals').slice().sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      const matched = filteredRecords(d, me, staffMap, all)
      const paged = paginate(matched, d.page, d.size)
      return {
        ...paged,
        list: paged.list.map((w) => withdrawalView(w, staffMap.get(w.staffId), me, profiles)),
      }
    },

    'GET /admin/withdrawals/balances': (d = {}, { me }) => {
      const staff = ctx.load('staff')
      const withdrawals = ctx.load('withdrawals')
      const ledgers = loadStaffLedgers(ctx, { staff, withdrawals })
      const profiles = ctx.kookProfiles?.()
      const matched = filteredBalances(d, me, staff, ledgers)
      const paged = paginate(matched, d.page, d.size)
      return {
        ...paged,
        list: paged.list.map((st) => ({
          ...staffSummary(st, me, profiles),
          ledger: ledgers.get(st.id) || EMPTY_LEDGER,
        })),
      }
    },

    'GET /admin/withdrawals/export': (d = {}, { me }) => {
      const isAdmin = me.role === ROLE.ADMIN
      const staff = ctx.load('staff')
      const staffMap = new Map(staff.map((s) => [s.id, s]))
      const withdrawals = ctx.load('withdrawals').slice().sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      if (d.kind === 'balances') {
        const ledgers = loadStaffLedgers(ctx, { staff, withdrawals })
        const rows = filteredBalances(d, me, staff, ledgers)
        const header = [
          ...(isAdmin ? ['工号'] : []),
          '姓名', '角色', '状态', '手机号', '累计收入', '其中旧系统收入', '其中新系统收入',
          '提现锁定', '累计已提现', '剩余可提现',
        ]
        const body = rows.map((st) => {
          const l = ledgers.get(st.id) || EMPTY_LEDGER
          return [
            ...(isAdmin ? [st.employeeNo || ''] : []),
            st.name, ROLE_TEXT[st.role], st.status === 'active' ? '在职' : '已停用', st.phone || '',
            formatPrice(l.totalIncome), formatPrice(l.legacyIncome), formatPrice(l.orderIncome),
            formatPrice(l.lockedAmount), formatPrice(l.withdrawnAmount), formatPrice(l.balance),
          ]
        })
        return { filename: '余额总表.csv', text: toCsv(header, body), count: body.length }
      }
      const rows = filteredRecords(d, me, staffMap, withdrawals)
      const header = [
        '提现单号', ...(isAdmin ? ['工号'] : []), '姓名', '角色', '手机号', '金额', '状态', '来源',
        '收款说明', '申请时间', '处理人', '处理时间', '处理备注', '冲正人', '冲正原因',
      ]
      const body = rows.map((w) => {
        const st = staffMap.get(w.staffId)
        return [
          w.id, ...(isAdmin ? [st?.employeeNo || ''] : []),
          st?.name || w.staffId, st ? ROLE_TEXT[st.role] : '', st?.phone || '',
          formatPrice(w.amount), WITHDRAWAL_STATUS_TEXT[w.status] || w.status,
          WITHDRAWAL_SOURCE_TEXT[w.source] || w.source, w.payeeInfo || '',
          formatTime(w.createdAt), w.handledByName || '', w.handledAt ? formatTime(w.handledAt) : '',
          w.handleNote || '', w.voidedByName || '', w.voidReason || '',
        ]
      })
      return { filename: '提现记录.csv', text: toCsv(header, body), count: body.length }
    },

    // ===== 客服 & 管理员线下打款确认 / 退回 / 直接登记打款；仅管理员可冲正 =====
    'POST /admin/withdrawals/pay': (d, { me }) => {
      const id = trimStr(d?.id)
      if (!id) fail(ERR.BAD_REQUEST, '请提供提现单号')
      const note = readOptionalNote(d?.note, '打款备注', 100)
      const staff = ctx.load('staff')
      const staffMap = new Map(staff.map((s) => [s.id, s]))
      const withdrawals = ctx.load('withdrawals')
      const w = withdrawals.find((x) => x.id === id)
      if (!w) fail(ERR.NOT_FOUND, '提现记录不存在')
      const st = staffMap.get(w.staffId)
      if (!canAccessStaff(me, st)) fail(ERR.FORBIDDEN, '无权处理该员工的提现记录')
      if (w.status !== WS.PENDING) fail(ERR.STATE, '该提现单已处理，请刷新后核对')
      const t = now()
      Object.assign(w, {
        status: WS.PAID,
        handledAt: t,
        handledBy: me.id,
        handledByName: me.name,
        handleNote: note,
      })
      ctx.save('withdrawals', withdrawals)
      return { id: w.id, record: withdrawalView(w, st, me, ctx.kookProfiles?.()) }
    },

    'POST /admin/withdrawals/reject': (d, { me }) => {
      const id = trimStr(d?.id)
      if (!id) fail(ERR.BAD_REQUEST, '请提供提现单号')
      const reason = readRequiredReason(d?.reason, '退回原因', 100)
      const staff = ctx.load('staff')
      const staffMap = new Map(staff.map((s) => [s.id, s]))
      const withdrawals = ctx.load('withdrawals')
      const w = withdrawals.find((x) => x.id === id)
      if (!w) fail(ERR.NOT_FOUND, '提现记录不存在')
      const st = staffMap.get(w.staffId)
      if (!canAccessStaff(me, st)) fail(ERR.FORBIDDEN, '无权处理该员工的提现记录')
      if (w.status !== WS.PENDING) fail(ERR.STATE, '该提现单已处理，请刷新后核对')
      const t = now()
      Object.assign(w, {
        status: WS.REJECTED,
        handledAt: t,
        handledBy: me.id,
        handledByName: me.name,
        handleNote: reason,
      })
      ctx.save('withdrawals', withdrawals)
      return { id: w.id, record: withdrawalView(w, st, me, ctx.kookProfiles?.()) }
    },

    'POST /admin/withdrawals/record': (d, { me }) => {
      const staffId = trimStr(d?.staffId)
      if (!staffId) fail(ERR.BAD_REQUEST, '请选择收款员工')
      const amount = readAmount(d?.amount)
      const payeeInfo = readOptionalNote(d?.payeeInfo, '收款渠道说明', 100)
      const note = readOptionalNote(d?.note, '打款备注', 100)
      const staff = ctx.load('staff')
      const st = staff.find((s) => s.id === staffId)
      if (!st) fail(ERR.NOT_FOUND, '员工不存在')
      if (!canAccessStaff(me, st)) fail(ERR.FORBIDDEN, '无权为该员工登记打款')
      const withdrawals = ctx.load('withdrawals')
      const ledger = loadStaffLedgers(ctx, { staff, withdrawals }).get(st.id) || EMPTY_LEDGER
      checkAvailable(ledger, amount)
      const t = now()
      const record = {
        id: nextWithdrawalId(withdrawals, t, ctx.randStr),
        staffId: st.id,
        amount,
        status: WS.PAID,
        source: WITHDRAWAL_SOURCE.STAFF,
        payeeInfo,
        createdAt: t,
        createdBy: me.id,
        createdByName: me.name,
        handledAt: t,
        handledBy: me.id,
        handledByName: me.name,
        handleNote: note,
        voidedAt: null,
        voidedBy: '',
        voidedByName: '',
        voidReason: '',
      }
      withdrawals.unshift(record)
      ctx.save('withdrawals', withdrawals)
      return {
        id: record.id,
        record: withdrawalView(record, st, me, ctx.kookProfiles?.()),
        ledger: loadStaffLedgers(ctx, { staff, withdrawals }).get(st.id) || EMPTY_LEDGER,
      }
    },

    'POST /admin/withdrawals/void': (d, { me }) => {
      const id = trimStr(d?.id)
      if (!id) fail(ERR.BAD_REQUEST, '请提供提现单号')
      const reason = readRequiredReason(d?.reason, '冲正原因', 100)
      const staff = ctx.load('staff')
      const staffMap = new Map(staff.map((s) => [s.id, s]))
      const withdrawals = ctx.load('withdrawals')
      const w = withdrawals.find((x) => x.id === id)
      if (!w) fail(ERR.NOT_FOUND, '提现记录不存在')
      if (w.status !== WS.PAID) fail(ERR.STATE, '只能冲正已打款的记录')
      const t = now()
      Object.assign(w, {
        status: WS.VOIDED,
        voidedAt: t,
        voidedBy: me.id,
        voidedByName: me.name,
        voidReason: reason,
      })
      ctx.save('withdrawals', withdrawals)
      const st = staffMap.get(w.staffId)
      return { id: w.id, record: withdrawalView(w, st, me, ctx.kookProfiles?.()) }
    },
  }
}
