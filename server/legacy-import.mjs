// 旧系统陪玩导出表匹配与导入：
// 1. 清洗隐藏制表符与特殊空白（如 U+2006），以整数「分」精确解析并校验五项金额恒等关系；
// 2. 分级匹配现有全体员工（legacy_id / 显式映射 / 工号 → 精确姓名与 KOOK 用户名 → 去等级后缀与御用前缀）；
// 3. 未匹配记录自动补建为打手档案（不开通登录、休息状态、专区全选）；
// 4. 原样导入历史累计收入与已提现至期初账本，提现锁定转为待打款提现单（幂等编号 WL-<工号>）。
import { randomBytes } from 'node:crypto'
import { ROLE_TEXT } from '../src/constants/staff.js'
import { WITHDRAWAL_SOURCE, WITHDRAWAL_STATUS as WS } from '../src/constants/withdrawal.js'
import { makeStaff } from '../src/mock/staff.js'
import { nextId, textLen } from '../src/mock/util.js'
import { formatPrice } from '../src/utils/format.js'
import { staffName } from './kook-import.mjs'
import { originalNickname } from './kook-members.mjs'

const SPECIAL_SPACES = /[\s\u2000-\u200f\u2028-\u202f\u3000\ufeff]+/gu

export function cleanNickname(raw) {
  return String(raw ?? '').replace(/[\u2000-\u200f\u2028-\u202f\ufeff]/gu, '').trim()
}

export function normBasic(value) {
  return String(value ?? '').replace(SPECIAL_SPACES, '').toLowerCase()
}

export function normRule(value) {
  let s = normBasic(value)
  s = s.replace(/^.+?の御用[-_—]*/u, '')
  s = s.replace(/[-_—]*(明星|魔王|pro|顶级|技术s|技术a|娱乐)$/iu, '')
  s = s.replace(/[~～!！.。、·_-]+$/u, '')
  return s
}

/** 精确将「1234.56元」或数字转为整数分，禁止浮点乘法误差 */
export function parseMoneyCents(raw, label = '金额') {
  const s = String(raw ?? '').replace(/元|,/gu, '').trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) throw new Error(`${label}格式无效：${raw}`)
  const [yuan, frac = ''] = s.split('.')
  return Number(yuan) * 100 + Number(frac.padEnd(2, '0'))
}

/** 解析二维表格行（来自 xlsx 或 TSV），返回标准化后的旧系统陪玩数组 */
export function parseLegacyRows(sheetRows) {
  const headerAt = sheetRows.findIndex((r) => r.some((c) => String(c ?? '').trim() === '数据唯一编号'))
  if (headerAt < 0) throw new Error('表格中找不到「数据唯一编号」表头列')
  const header = sheetRows[headerAt].map((c) => String(c ?? '').trim())
  const col = (name) => {
    const idx = header.indexOf(name)
    if (idx < 0) throw new Error(`表格缺少「${name}」列`)
    return idx
  }
  const idx = {
    legacyId: col('数据唯一编号'),
    employeeNo: col('陪玩编号'),
    name: col('陪玩昵称'),
    gender: col('性别'),
    status: col('陪玩状态'),
    phone: col('手机号'),
    orderIncome: col('订单收入'),
    totalIncome: col('累计收入'),
    lockedAmount: col('提现锁定'),
    withdrawnAmount: col('成功提现'),
    remainAmount: col('剩余可提现'),
  }
  const seenLegacy = new Set()
  const seenNo = new Set()
  const seenPhone = new Set()
  const rows = []
  sheetRows.slice(headerAt + 1).forEach((r, i) => {
    const lineNo = headerAt + 2 + i
    const legacyId = String(r[idx.legacyId] ?? '').trim()
    const employeeNo = String(r[idx.employeeNo] ?? '').trim().toUpperCase()
    const rawName = String(r[idx.name] ?? '')
    const name = cleanNickname(rawName)
    if (!legacyId && !employeeNo && !name) return
    if (!legacyId || legacyId.length > 32) throw new Error(`第 ${lineNo} 行数据唯一编号无效`)
    if (seenLegacy.has(legacyId)) throw new Error(`第 ${lineNo} 行数据唯一编号重复：${legacyId}`)
    seenLegacy.add(legacyId)

    if (!/^[A-Z0-9-]{1,16}$/.test(employeeNo)) throw new Error(`第 ${lineNo} 行陪玩编号格式无效：${employeeNo}`)
    if (seenNo.has(employeeNo)) throw new Error(`第 ${lineNo} 行陪玩编号重复：${employeeNo}`)
    seenNo.add(employeeNo)

    if (!name || textLen(name) > 20) throw new Error(`第 ${lineNo} 行陪玩昵称无效或超过 20 字：${name}`)

    const gRaw = String(r[idx.gender] ?? '').trim()
    const gender = gRaw === '男' ? 'male' : gRaw === '女' ? 'female' : gRaw === '' ? '' : null
    if (gender === null) throw new Error(`第 ${lineNo} 行性别无效：${gRaw}`)

    const statusRaw = String(r[idx.status] ?? '').trim()
    const status = statusRaw === '离职' || statusRaw === '停用' ? 'disabled' : 'active'

    const phone = String(r[idx.phone] ?? '').trim()
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new Error(`第 ${lineNo} 行手机号无效：${phone}`)
    if (seenPhone.has(phone)) throw new Error(`第 ${lineNo} 行手机号重复：${phone}`)
    seenPhone.add(phone)

    const orderIncome = parseMoneyCents(r[idx.orderIncome], `第 ${lineNo} 行订单收入`)
    const totalIncome = parseMoneyCents(r[idx.totalIncome], `第 ${lineNo} 行累计收入`)
    const lockedAmount = parseMoneyCents(r[idx.lockedAmount], `第 ${lineNo} 行提现锁定`)
    const withdrawnAmount = parseMoneyCents(r[idx.withdrawnAmount], `第 ${lineNo} 行成功提现`)
    const remainAmount = parseMoneyCents(r[idx.remainAmount], `第 ${lineNo} 行剩余可提现`)
    if (totalIncome !== lockedAmount + withdrawnAmount + remainAmount) {
      throw new Error(`第 ${lineNo} 行（${employeeNo} ${name}）账务不平：累计 ${totalIncome} != 锁定 ${lockedAmount} + 已提 ${withdrawnAmount} + 剩余 ${remainAmount}`)
    }
    rows.push({
      legacyId, employeeNo, rawName: rawName.trim(), name, gender, status, phone,
      orderIncome, totalIncome, lockedAmount, withdrawnAmount, remainAmount,
    })
  })
  return rows
}

function staffAliases(st, kp) {
  const orig = originalNickname(st.internalNote)
  const list = [
    st.name,
    orig,
    orig ? staffName(orig) : '',
    kp?.nickname || '',
    kp?.nickname ? staffName(kp.nickname) : '',
    kp?.username || '',
    ...(Array.isArray(kp?.aliases) ? kp.aliases : []),
    ...(Array.isArray(kp?.aliases) ? kp.aliases.map(staffName) : []),
  ]
  return [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))]
}

/** 生成匹配与补建预览计划，不修改数据库 */
export function planLegacyImport(db, rows, { aliasMap = {} } = {}) {
  const staff = db.load('staff')
  const profiles = db.kookProfiles?.() || new Map()
  const games = db.load('categories').map((c) => c.id)
  const usedStaffIds = new Set()

  const enriched = staff.map((st) => {
    const kp = st.kookId ? profiles.get(st.kookId) : null
    return { st, kp, names: staffAliases(st, kp) }
  })

  const matched = []
  const remaining = []

  // Tier 0：幂等键（legacyId）、人工指定映射（aliasMap）、已有同工号
  const afterT0 = []
  for (const row of rows) {
    let hit = enriched.find((e) => !usedStaffIds.has(e.st.id) && e.st.legacyId === row.legacyId)
    let tier = 'idempotent'
    const mapped = aliasMap[row.employeeNo] || aliasMap[row.legacyId] || aliasMap[row.name]
    if (!hit && mapped) {
      if (mapped === '__CREATE__') {
        remaining.push(row)
        continue
      }
      hit = enriched.find((e) => !usedStaffIds.has(e.st.id) && (e.st.id === mapped || e.st.name === mapped))
      if (!hit) throw new Error(`人工映射目标未找到或已被占用：${row.employeeNo} ${row.name} -> ${mapped}`)
      tier = 'alias_map'
    }
    if (!hit) {
      hit = enriched.find((e) => !usedStaffIds.has(e.st.id) && (e.st.employeeNo || '').toUpperCase() === row.employeeNo)
      tier = 'employee_no'
    }
    if (hit) {
      usedStaffIds.add(hit.st.id)
      matched.push({ row, staff: hit.st, tier })
    } else {
      afterT0.push(row)
    }
  }

  // Tier 1A：精确员工姓名（去特殊空白 + 忽略大小写），重名时若原名带符号精确命中某人的 KOOK 用户名/昵称则唯一消歧
  const afterT1A = []
  for (const row of afterT0) {
    const key = normBasic(row.name)
    const cands = enriched.filter((e) => !usedStaffIds.has(e.st.id) && normBasic(e.st.name) === key)
    let pick = cands.length === 1 ? cands[0] : null
    if (!pick && cands.length > 1) {
      const exactRaw = cands.filter((e) => e.names.some((n) => n.toLowerCase() === row.name.toLowerCase()))
      if (exactRaw.length === 1) pick = exactRaw[0]
    }
    if (pick) {
      usedStaffIds.add(pick.st.id)
      matched.push({ row, staff: pick.st, tier: 'exact_name' })
    } else {
      afterT1A.push(row)
    }
  }

  // Tier 1B：精确匹配 KOOK 用户名 / KOOK 去前缀昵称 / 曾用名（未占用员工中唯一命中）
  const afterT1B = []
  for (const row of afterT1A) {
    const rawLower = row.name.toLowerCase()
    const basic = normBasic(row.name)
    let cands = enriched.filter((e) => !usedStaffIds.has(e.st.id) && e.names.some((n) => n.toLowerCase() === rawLower))
    if (cands.length !== 1) {
      cands = enriched.filter((e) => !usedStaffIds.has(e.st.id) && e.names.some((n) => normBasic(n) === basic))
    }
    if (cands.length === 1) {
      usedStaffIds.add(cands[0].st.id)
      matched.push({ row, staff: cands[0].st, tier: 'kook_alias' })
    } else {
      afterT1B.push(row)
    }
  }

  // Tier 2：规则归一化匹配（去尾部等级后缀、去「xxxの御用-」前缀、去波浪号装饰）
  for (const row of afterT1B) {
    const ruleKey = normRule(row.name)
    const cands = ruleKey
      ? enriched.filter((e) => !usedStaffIds.has(e.st.id) && e.names.some((n) => normRule(n) === ruleKey))
      : []
    if (cands.length === 1) {
      usedStaffIds.add(cands[0].st.id)
      matched.push({ row, staff: cands[0].st, tier: 'rule_norm' })
    } else {
      remaining.push(row)
    }
  }

  // 校验工号与手机号是否与未被匹配到的其他现有员工冲突
  for (const m of matched) {
    const curNo = (m.staff.employeeNo || '').toUpperCase()
    if (curNo && curNo !== m.row.employeeNo) {
      throw new Error(`员工 ${m.staff.id}（${m.staff.name}）已有工号 ${curNo}，与旧表 ${m.row.employeeNo} 冲突`)
    }
    const otherNo = staff.find((s) => s.id !== m.staff.id && (s.employeeNo || '').toUpperCase() === m.row.employeeNo)
    if (otherNo) throw new Error(`工号 ${m.row.employeeNo} 已被员工 ${otherNo.id}（${otherNo.name}）占用`)
    const otherPhone = staff.find((s) => s.id !== m.staff.id && s.phone === m.row.phone)
    if (otherPhone && !matched.some((x) => x.staff.id === otherPhone.id)) {
      throw new Error(`手机号 ${m.row.phone} 已被员工 ${otherPhone.id}（${otherPhone.name}）占用`)
    }
  }

  const unusedStaff = enriched.filter((e) => !usedStaffIds.has(e.st.id))
  const created = remaining.map((row) => {
    const rk = normRule(row.name)
    const candidates = unusedStaff
      .filter((e) => e.names.some((n) => {
        const nk = normRule(n)
        if (!nk || !rk) return false
        if (Math.min(nk.length, rk.length) < 2 && !/[\u4e00-\u9fff]/u.test(nk.length < rk.length ? nk : rk)) return false
        return rk.includes(nk) || nk.includes(rk)
      }))
      .map((e) => ({ id: e.st.id, name: e.st.name, role: e.st.role, kookNick: e.kp?.nickname || '', kookUser: e.kp?.username || '' }))
    return { row, candidates }
  })

  const totals = rows.reduce(
    (acc, r) => ({
      totalIncome: acc.totalIncome + r.totalIncome,
      lockedAmount: acc.lockedAmount + r.lockedAmount,
      withdrawnAmount: acc.withdrawnAmount + r.withdrawnAmount,
      remainAmount: acc.remainAmount + r.remainAmount,
      lockedCount: acc.lockedCount + (r.lockedAmount > 0 ? 1 : 0),
      remainCount: acc.remainCount + (r.remainAmount > 0 ? 1 : 0),
    }),
    { totalIncome: 0, lockedAmount: 0, withdrawnAmount: 0, remainAmount: 0, lockedCount: 0, remainCount: 0 },
  )

  return {
    totalRows: rows.length,
    matched,
    created,
    unusedStaff: unusedStaff.map((e) => ({ id: e.st.id, name: e.st.name, role: e.st.role, rank: e.st.profile?.rank || '' })),
    games,
    totals,
  }
}

export function formatLegacyPlan(plan) {
  const byTier = {}
  for (const m of plan.matched) byTier[m.tier] = (byTier[m.tier] || 0) + 1
  const nonBoosters = plan.matched.filter((m) => m.staff.role !== 'booster')
  const withCands = plan.created.filter((c) => c.candidates.length > 0)
  const lines = [
    `旧系统陪玩数据：共 ${plan.totalRows} 条`,
    `匹配现有员工：${plan.matched.length} 人（${Object.entries(byTier).map(([k, v]) => `${k}:${v}`).join('，') || '无'}）`,
    `  其中非打手角色：${nonBoosters.length} 人（${nonBoosters.map((m) => `${m.row.employeeNo} ${m.staff.name}[${ROLE_TEXT[m.staff.role]}]`).join('、') || '无'}）`,
    `将自动补建打手：${plan.created.length} 人`,
    ...(withCands.length
      ? [`  ⚠️ 补建名单中有 ${withCands.length} 人与现库未匹配员工名字相近（如需合并请配置 --map）：`,
          ...withCands.map((c) => `    - ${c.row.employeeNo} ${c.row.name} -> 候选：${c.candidates.map((x) => `${x.id} ${x.name}(${x.kookUser || x.kookNick || x.role})`).join(' / ')}`)]
      : []),
    `账务汇总：累计收入 ${formatPrice(plan.totals.totalIncome)} 元 = 提现锁定 ${formatPrice(plan.totals.lockedAmount)} 元（${plan.totals.lockedCount} 人） + 已提现 ${formatPrice(plan.totals.withdrawnAmount)} 元 + 剩余可提现 ${formatPrice(plan.totals.remainAmount)} 元（${plan.totals.remainCount} 人）`,
  ]
  return lines.join('\n')
}

/** 在单个数据库事务内写入匹配更新、补建打手、期初账本与提现锁定记录 */
export function applyLegacyImport(db, plan, now = Date.now()) {
  return db.transaction(() => {
    const staff = db.load('staff')
    const byId = new Map(staff.map((s) => [s.id, s]))
    const ledgerInit = db.load('ledgerInit')
    const ledgerMap = new Map(ledgerInit.map((x) => [x.staffId, x]))
    const withdrawals = db.load('withdrawals')

    const touchedIds = []

    for (const m of plan.matched) {
      const st = byId.get(m.staff.id)
      if (!st) throw new Error(`员工 ${m.staff.id} 不存在，请重新预览`)
      st.legacyId = m.row.legacyId
      st.employeeNo = m.row.employeeNo
      st.phone = m.row.phone
      if (st.role === 'booster') {
        const cur = st.profile || { gender: '', rank: '', bio: '', avatar: '' }
        st.profile = { ...cur, gender: cur.gender || m.row.gender }
      }
      touchedIds.push({ staffId: st.id, name: st.name, row: m.row })
    }

    let createdCount = 0
    for (const c of plan.created) {
      const r = c.row
      const id = nextId(staff, 's')
      let username = `booster_${id}`
      while (staff.some((s) => s.username === username)) username += '_'
      const st = makeStaff(
        {
          id,
          username,
          name: r.name,
          role: 'booster',
          status: r.status,
          employeeNo: r.employeeNo,
          phone: r.phone,
          legacyId: r.legacyId,
          internalNote: `旧系统导入补建（原编号 ${r.employeeNo}）`,
          games: [...plan.games],
          maxActive: 3,
          online: false,
          mustChangePassword: false,
          createdAt: now,
          profile: { gender: r.gender, rank: '', bio: '', avatar: '' },
        },
        null,
        (n) => randomBytes(n).toString('hex').slice(0, n),
      )
      staff.push(st)
      byId.set(st.id, st)
      createdCount += 1
      touchedIds.push({ staffId: st.id, name: st.name, row: r })
    }

    db.save('staff', staff)

    let lockedCreated = 0
    for (const { staffId, name, row } of touchedIds) {
      ledgerMap.set(staffId, {
        staffId,
        legacyIncome: row.totalIncome,
        legacyWithdrawn: row.withdrawnAmount,
        importedAt: now,
      })
      if (row.lockedAmount > 0) {
        const wid = `WL-${row.employeeNo}`
        if (!withdrawals.some((w) => w.id === wid)) {
          withdrawals.push({
            id: wid,
            staffId,
            amount: row.lockedAmount,
            status: WS.PENDING,
            source: WITHDRAWAL_SOURCE.LEGACY,
            payeeInfo: `旧系统导入提现锁定（${row.employeeNo} ${name}）`,
            createdAt: now,
            createdBy: 'system',
            createdByName: '旧系统导入',
            handledAt: null,
            handledBy: '',
            handledByName: '',
            handleNote: '',
            voidedAt: null,
            voidedBy: '',
            voidedByName: '',
            voidReason: '',
          })
          lockedCreated += 1
        }
      }
    }

    db.save('ledgerInit', [...ledgerMap.values()])
    if (lockedCreated > 0) db.save('withdrawals', withdrawals)

    db.identify('local')
    db.audit(
      'legacy.import',
      `匹配 ${plan.matched.length} · 补建 ${createdCount} · 锁定单 ${lockedCreated}`,
    )
    return {
      matched: plan.matched.length,
      created: createdCount,
      lockedCreated,
      totals: plan.totals,
    }
  })
}
