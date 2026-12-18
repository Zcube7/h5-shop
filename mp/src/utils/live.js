import { onHide, onShow, onUnload } from '@dcloudio/uni-app'

/** 页面显示时立即加载一次并定时刷新，切到后台或离开页面时停下。 */
export function useLive(load, ms = 15000) {
  let timer = null
  const stop = () => {
    clearInterval(timer)
    timer = null
  }
  onShow(() => {
    stop()
    load(false)
    timer = setInterval(() => load(true), ms)
  })
  onHide(stop)
  onUnload(stop)
}
