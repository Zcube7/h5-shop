import { reactive } from 'vue'

const EMPTY = { open: { buyer: false, booster: false }, bound: { buyer: false, staff: false }, buyer: null, staff: null }

// 当前微信的身份状态，由接口层在登录、绑定、解绑、退出后更新。
//   open：顾客端、打手端有没有开放；bound：这个微信绑了什么；buyer / staff：现在真正能用的身份。
export const session = reactive({
  ready: false,
  ...EMPTY,
  apply(state) {
    Object.assign(this, EMPTY, state || {}, { ready: !!state })
  },
})
