import { onActivated, onDeactivated, onMounted, onUnmounted } from 'vue'
import { REAL_BACKEND } from '@/config'

// 刷新已加载的分页时，每次请求合并到最多 50 条。
export async function refreshPages(fetcher, pages, pageSize = 10) {
  const count = pages * pageSize
  const size = Math.min(count, 50)
  const parts = await Promise.all(Array.from({ length: Math.ceil(count / size) }, (_, i) => fetcher(i + 1, size)))
  const rows = parts.flatMap((res) => res.list)
  return { list: rows.slice(0, count), hasMore: rows.length > count || parts.at(-1).hasMore }
}

// 首屏由页面自己加载。仅当前可见页面轮询，避免切换 tab 或恢复前台时并发堆积。
export function useLiveRefresh(refresh) {
  if (!REAL_BACKEND) return
  let timer
  let running = false
  async function poll() {
    if (running || document.hidden) return
    running = true
    try {
      await refresh()
    } finally {
      running = false
    }
  }
  function start() {
    if (timer) return
    timer = window.setInterval(poll, 10_000)
    document.addEventListener('visibilitychange', poll)
  }
  function stop() {
    window.clearInterval(timer)
    timer = undefined
    document.removeEventListener('visibilitychange', poll)
  }
  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onUnmounted(stop)
}
