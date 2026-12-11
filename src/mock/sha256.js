// SHA-256（同步、纯 JS）：员工密码加盐哈希用。浏览器和 Node 里都能跑，不依赖 crypto.subtle（那个是异步的）。
// 常量按定义现算：K = 前 64 个质数立方根小数部分的前 32 位，H = 前 8 个质数平方根小数部分的前 32 位。
const primes = []
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
const frac32 = (x) => Math.floor((x - Math.floor(x)) * 2 ** 32) | 0
const K = primes.map((p) => frac32(Math.cbrt(p)))
const H0 = primes.slice(0, 8).map((p) => frac32(Math.sqrt(p)))

const rotr = (x, n) => (x >>> n) | (x << (32 - n))

/** 字符串（按 UTF-8）→ 64 位十六进制摘要 */
export function sha256(text) {
  const bytes = new TextEncoder().encode(String(text))
  const total = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(total)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  const bits = bytes.length * 8
  view.setUint32(total - 8, Math.floor(bits / 2 ** 32))
  view.setUint32(total - 4, bits >>> 0)

  const h = H0.slice()
  const w = new Int32Array(64)
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      hh = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    h[0] = (h[0] + a) | 0
    h[1] = (h[1] + b) | 0
    h[2] = (h[2] + c) | 0
    h[3] = (h[3] + d) | 0
    h[4] = (h[4] + e) | 0
    h[5] = (h[5] + f) | 0
    h[6] = (h[6] + g) | 0
    h[7] = (h[7] + hh) | 0
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('')
}
