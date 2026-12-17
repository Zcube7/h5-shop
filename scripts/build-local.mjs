// 构建真实版前端：先构建到 dist-local.next，成功后整体换成 dist-local。
// 服务端每次请求都从磁盘读页面，换完立即生效，不用重启；构建期间线上页面始终可用。
// 上一版的分包再保留一代：更新前已经打开的页面还能加载到旧分包，刷新后才换成新版本。
// Windows 上目录被短暂占用时改名会失败，稍等重试。
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const live = join(root, 'dist-local')
const next = join(root, 'dist-local.next')
const old = join(root, 'dist-local.old')

const sleep = ms => new Promise(done => setTimeout(done, ms))

async function retry(action, label) {
  for (let i = 1; ; i++) {
    try { return action() } catch (error) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(error.code)) throw new Error(label + '失败：' + error.message)
      await sleep(250)
    }
  }
}

rmSync(next, { recursive: true, force: true })
await build({ root, mode: 'localapi', logLevel: 'warn', build: { outDir: next, emptyOutDir: true } })
if (!existsSync(join(next, 'admin.html')) || !existsSync(join(next, 'index.html'))) throw new Error('构建结果不完整，未替换线上页面')

// 只带上一版自己生成的分包（不含它从更早版本带过来的），所以旧文件最多多留一代。
const carriedFile = '.carried.json'
const oldAssets = join(live, 'assets')
if (existsSync(oldAssets)) {
  let inherited = []
  try { inherited = JSON.parse(readFileSync(join(live, carriedFile), 'utf8')) } catch { /* 第一次构建或旧格式 */ }
  const fresh = new Set(readdirSync(join(next, 'assets')))
  const carried = readdirSync(oldAssets).filter((name) => !fresh.has(name) && !inherited.includes(name))
  for (const name of carried) copyFileSync(join(oldAssets, name), join(next, 'assets', name))
  writeFileSync(join(next, carriedFile), JSON.stringify(carried))
}

await retry(() => rmSync(old, { recursive: true, force: true }), '清理上一次的旧页面')
if (existsSync(live)) await retry(() => renameSync(live, old), '移开当前页面')
try {
  await retry(() => renameSync(next, live), '换上新页面')
} catch (error) {
  // 新页面换不上，就把旧页面放回去，保证线上不空。
  if (!existsSync(live) && existsSync(old)) renameSync(old, live)
  throw error
}
await retry(() => rmSync(old, { recursive: true, force: true }), '清理旧页面').catch(error => console.warn(error.message))
console.log('前端已更新：dist-local')
