// 提示、确认、复制这些到处都用的小动作。

export const toast = (message) => uni.showToast({ title: message?.message || message || '操作未成功', icon: 'none', duration: 2500 })

/** 弹确认框，返回用户是否点了确认。两个按钮上的字微信最多显示 4 个。 */
export const confirm = ({ title, content, confirmText = '确定', cancelText = '取消' }) => new Promise((resolve) => {
  uni.showModal({ title, content, confirmText, cancelText, confirmColor: '#ee4180', success: (result) => resolve(result.confirm), fail: () => resolve(false) })
})

export const copy = (text) => uni.setClipboardData({ data: String(text), success: () => toast('已复制') })

/** 生成一次提交用的请求编号：网络不好重试时带同一个编号，后端不会重复执行。 */
export const requestKey = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12)
