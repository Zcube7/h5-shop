// 浏览器预览用的后端：npm run preview:api，再另开一个终端 npm run dev:h5。
// 没装微信开发者工具时，用它在浏览器里看小程序的页面和流程。
//   · 跑的是仓库里真实的后端代码，但数据放在系统临时目录的一个新文件夹里，关掉就删，碰不到正式数据。
//   · 微信登录换成假的（登录码是什么，微信就是谁），所以只在本机 127.0.0.1 监听，不要对外暴露。
//   · 不连接 KOOK。
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer } from '../../server/index.mjs'
import { servicePrice } from '../../src/constants/vip.js'

const PORT = 4297
const root = mkdtempSync(join(tmpdir(), 'h5-shop-mp-preview-'))
const app = await startServer({
  root, port: PORT, autoBackup: false, kook: { env: {} },
  wechat: {
    env: { SHOP_WECHAT_APPID: 'wx' + '0'.repeat(16), SHOP_WECHAT_SECRET: '0'.repeat(32) },
    code2session: async (code) => ({ openid: 'preview-' + code }),
  },
})

let closing = false
async function close() {
  if (closing) return
  closing = true
  try { await app.close() } finally { rmSync(root, { recursive: true, force: true }) }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => close().then(() => process.exit(0)))

// 一个调用方：管理员走网页后台（Cookie），打手和顾客走小程序通道（令牌）。
function client(auth = {}) {
  async function call(method, path, body) {
    const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }
    if (auth.token) headers.Authorization = 'Bearer ' + auth.token
    else Object.assign(headers, { Origin: app.origin }, auth.cookie && { Cookie: auth.cookie })
    const res = await fetch(app.origin + '/api' + path, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined })
    const set = res.headers.getSetCookie()
    if (set.length) auth.cookie = set.map((item) => item.split(';')[0]).join('; ')
    const result = await res.json()
    if (result.code !== 0) throw new Error(method + ' ' + path + '：' + result.message)
    return result.data
  }
  return { get: (path, query) => call('GET', path + '?' + new URLSearchParams(query)), post: (path, body) => call('POST', path, body) }
}
const image = (file, type) => `data:image/${type};base64,` + readFileSync(fileURLToPath(new URL('../../public/' + file, import.meta.url))).toString('base64')

try {
  const admin = client()
  const ownerPassword = randomUUID()
  await admin.post('/admin/setup', { username: 'owner', name: '店主', password: ownerPassword, confirmPassword: ownerPassword })
  await admin.post('/admin/mp/settings', { buyer: true, booster: true })
  await admin.post('/admin/settings', { contact: '在 KOOK「玩神电竞」服务器的接待大厅找在线客服' })

  // 四名打手，各自在小程序里绑定、改密码、开始接单。小林是给你登录用的，其余三人是队友和固排人选。
  async function booster(username, name, profile) {
    const temp = randomUUID()
    const { id } = await admin.post('/admin/staff/save', { username, name, role: 'booster', password: temp, games: ['df-top'], maxActive: 9 })
    const { token } = await client().post('/mp/login', { code: 'seed-' + username })
    const me = client({ token })
    await me.post('/mp/bind/staff', { username, password: temp })
    await me.post('/admin/me/password', { oldPassword: temp, newPassword: randomUUID() })
    await me.post('/admin/me/profile', { name, games: ['df-top'], ...profile })
    await me.post('/admin/me/status', { shift: 'on' })
    return Object.assign(me, { id })
  }
  const lin = await booster('preview_lin', '小林', { rank: '技术A', bio: '晚上八点后在线，擅长带新手' })
  const chen = await booster('preview_chen', '阿辰', { rank: 'PRO', avatar: image('brand/avatar.jpg', 'jpeg') })
  const bai = await booster('preview_bai', '大白', { rank: '顶级' })
  const qi = await booster('preview_qi', '七七', { rank: '娱乐', gender: 'female' })

  // 订单都由管理员代客下单，再一步步推进到要演示的状态。
  // 「预览顾客」是 VIP1，可以选小家庭；「阿蓝」留给你自己走一遍顾客绑定。
  const roster = async (kookName, kookId, vipFloor) => ({ kookId, ...(await admin.post('/admin/customers/save', { kookName, kookId, vipFloor })) })
  const customer = await roster('预览顾客', '512345678901234567', 1)
  const lan = await roster('阿蓝', '512345678901234568', 0)
  const activation = async (who) => (await admin.post('/admin/customers/activation', { id: who.userId, kookId: who.kookId })).code
  let made = 0
  async function order(who = customer) {
    // 每次下单前重新报价：顾客消费累计后 VIP 等级会变，价格也跟着变。
    const { options } = await admin.get('/admin/assisted/quote', { goodsId: 'top-02', userId: who.userId })
    const option = options[made++ % options.length]
    return (await admin.post('/admin/orders/create', {
      goodsId: 'top-02', optionId: option.id, expectedAmount: servicePrice(option).price, quantity: 1,
      form: ['PC 国服'], gameId: 'game-8475', teamCode: 'team-6832', userId: who.userId,
    })).id
  }
  const detail = (id) => admin.get('/admin/orders/detail', { id })
  const dispatch = async (id, team, note) => admin.post('/admin/orders/dispatch', { orderId: id, version: (await detail(id)).version, boosterIds: team.map((b) => b.id), note })
  const accept = async (id, who) => who.post('/admin/booster/accept', { orderId: id, version: (await who.get('/admin/booster/order', { id })).version })
  async function start(id, team) {
    const ready = await detail(id)
    await admin.post('/admin/orders/start', { orderId: id, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: team.map((b) => b.id) } })
  }
  const report = async (id, who, text, images = []) => who.post('/admin/booster/report', { orderId: id, text, images, version: (await who.get('/admin/booster/order', { id })).version })
  // 派单 → 全员接单 → 开始服务
  async function serving(team, note, who) {
    const id = await order(who)
    await dispatch(id, team, note)
    for (const who of team) await accept(id, who)
    await start(id, team)
    return id
  }
  const shot = image('products/df-top/01-thumb.webp', 'webp')

  // 已完成（计入收入）、待确认、报单被驳回、和阿辰两人进行中
  const done = await serving([lin])
  await report(done, lin, '完成 3 局，保底已达成', [shot])
  await admin.post('/admin/orders/confirm', { orderId: done })
  await report(await serving([lin]), lin, '共 4 局，带出 2 次', [shot, shot])
  const rejected = await serving([lin])
  await report(rejected, lin, '打完了')
  await admin.post('/admin/orders/reject-report', { orderId: rejected, reason: '请补充局数和结算截图' })
  await serving([lin, chen], '顾客开麦，注意配合')
  // 待开始；待接单两笔：一笔和大白的两人单（大白已接），一笔单人单带派单备注
  const waiting = await order()
  await dispatch(waiting, [lin])
  await accept(waiting, lin)
  const pair = await order()
  await dispatch(pair, [lin, bai])
  await accept(pair, bai)
  await dispatch(await order(), [lin], '顾客晚上八点后在线')

  // 抢单大厅：一笔单人单（七七已报名）、一笔两人单、一笔单人单
  for (const [size, applicant] of [[1, qi], [2], [1]]) {
    const id = await order()
    await admin.post('/admin/orders/release', { orderId: id, size, expectedAmount: (await detail(id)).amount })
    if (applicant) await applicant.post('/admin/booster/hall/apply', { orderId: id, mode: 'solo' })
  }
  // 固排：阿辰向小林发了邀请，大白和七七可以被邀请
  await chen.post('/admin/booster/partner/invite', { boosterId: lin.id })

  // 顾客端。「预览顾客」已经绑好一个微信：浏览器地址加 ?wx=customer 就是它。上面那些订单都是这位顾客的，
  // 这里再补几种只有顾客关心的状态：还没派单（可以取消）、已取消、售后被驳回、售后审核中、售后已处理。
  const guest = client({ token: (await client().post('/mp/login', { code: 'h5-preview-customer' })).token })
  await guest.post('/mp/bind/buyer', { code: await activation(customer) })
  await guest.post('/orders/cancel', { orderId: await order() })
  const refused = await serving([bai])
  await guest.post('/orders/refund', { orderId: refused, reason: '服务不满意' })
  await admin.post('/admin/orders/review', { orderId: refused, approve: false, reason: '已和你沟通，更换打法后继续服务' })
  await guest.post('/orders/refund', { orderId: await serving([qi]), reason: '等待时间过长：约好八点开始，一直没开' })
  const settled = await serving([bai])
  await report(settled, bai, '完成 1 局后顾客临时有事，提前结束', [shot])
  await admin.post('/admin/orders/confirm', { orderId: settled })
  await guest.post('/orders/refund', { orderId: settled, reason: '服务未按约定完成' })
  await admin.post('/admin/orders/review', { orderId: settled, approve: true })
  await order()
  // 阿蓝：一笔已完成、一笔进行中。开通码正常 30 分钟过期，预览里放宽到一天。
  const earlier = await serving([chen], undefined, lan)
  await report(earlier, chen, '完成 2 局', [shot])
  await admin.post('/admin/orders/confirm', { orderId: earlier })
  await serving([chen], undefined, lan)
  const code = await activation(lan)
  app.db.sql.prepare('UPDATE customer_activations SET expires=? WHERE user_id=?').run(Date.now() + 24 * 3600 * 1000, lan.userId)

  // 最后由管理员给小林重设一个临时密码：种数据时用的微信绑定随之失效，你登录时会像新打手一样先绑定、再改密码。
  const password = randomUUID().slice(0, 13)
  await admin.post('/admin/staff/reset-password', { id: lin.id, password })
  console.log([
    '',
    '小程序预览后端已启动：' + app.origin + '（临时数据，按 Ctrl+C 关闭并清空）',
    '现在另开一个终端，在 mp/ 目录运行 npm run dev:h5，用浏览器打开它显示的地址。地址后面加 ?wx=名字 可以换一个「微信」。',
    '',
    '打手端：选「我是打手」，账号 preview_lin，临时密码 ' + password + '（第一次登录会要求改密码）。',
    '        已备好各种状态的订单、抢单大厅里的 3 笔订单和一条固排邀请。',
    '顾客端：地址加 ?wx=customer 是已经绑定好的「预览顾客」，有各种状态的订单，可以选小家庭。',
    '        想自己绑一次：选「我是顾客」，开通码 ' + code + '（顾客「阿蓝」，一天内有效，只能用一次）。',
    '',
  ].join('\n'))
} catch (error) {
  console.error('预览数据没建成：' + error.message)
  await close()
  process.exit(1)
}
