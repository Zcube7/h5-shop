// 线上更新后，已经打开的旧页面再去加载旧版本的分包会失败（文件已换成新版本）。
// 遇到这种错误就整页刷新一次换上新版本；同一会话里只自动刷新一次，避免网络问题时反复刷新。
const KEY = 'h5shop:stale-reload'
const STALE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i

// 无痕模式或测试环境里可能没有 sessionStorage，读写失败时当作没记过。
function store() {
  try { return globalThis.sessionStorage ?? null } catch { return null }
}

export function reloadOnStaleChunk(router) {
  router.onError((error, to) => {
    const s = store()
    if (!s || !STALE.test(error?.message || '') || s.getItem(KEY)) return
    s.setItem(KEY, String(Date.now()))
    window.location.hash = '#' + to.fullPath
    window.location.reload()
  })
  router.afterEach(() => store()?.removeItem(KEY))
}
