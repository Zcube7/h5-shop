// 线上访问口令：数据目录里只存口令的哈希和通行证签名密钥，口令原文只在生成时显示一次。
// 文件不进数据库和备份，换机器恢复数据后需要重新生成。
import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from './media.mjs'

export const ACCESS_FILE = 'access.json'

/** 读取口令配置。没有生成过就返回 null；文件被改坏时报错，不能当作“未设置口令”放行。 */
export function readAccess(root) {
  const file = join(root, ACCESS_FILE)
  if (!existsSync(file)) return null
  if (!lstatSync(file).isFile()) throw new Error('访问口令文件无效')
  let data
  try { data = JSON.parse(readFileSync(file, 'utf8')) } catch { throw new Error('访问口令文件已损坏，请重新生成') }
  if (!/^[a-f0-9]{64}$/.test(data?.digest || '') || !/^[a-f0-9]{64}$/.test(data?.key || '')) {
    throw new Error('访问口令文件已损坏，请重新生成')
  }
  return { digest: data.digest, key: data.key, createdAt: data.createdAt }
}

/** 生成新口令并换掉签名密钥：旧口令和所有设备已有的通行凭证一起失效。返回口令原文。 */
export function rotateAccess(root, now = Date.now()) {
  const code = randomBytes(15).toString('base64url')
  const file = join(root, ACCESS_FILE)
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify({ digest: digest(code), key: randomBytes(32).toString('hex'), createdAt: now }), { mode: 0o600 })
  renameSync(temp, file)
  return code
}
