import { onActivated, onDeactivated } from 'vue'
import { USE_MOCK } from '@/config'
import { useLiveRefresh } from './useLiveRefresh'

// 首页和玩法页使用 keep-alive。首次显示、切回页面、另一个标签页修改玩法时重新读取目录。
export function useCatalogRefresh(refresh) {
  useLiveRefresh(() => refresh(true))
  function onStorage(event) {
    if (['h5shop:categories', 'h5shop:banners', 'h5shop:settings'].includes(event.key)) refresh()
  }
  onActivated(() => {
    if (USE_MOCK) window.addEventListener('storage', onStorage)
    refresh()
  })
  onDeactivated(() => window.removeEventListener('storage', onStorage))
}
