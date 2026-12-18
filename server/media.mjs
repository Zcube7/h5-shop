import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError } from '../src/api/errors.js'

export const digest = input => createHash('sha256').update(input).digest('hex')
export const fileName = id => {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new ApiError(404, '图片不存在')
  return id
}
export const fileUrl = id => '/api/files/' + fileName(id)
function invalid() { throw new ApiError(400, '请上传有效的 JPG、PNG 或 WebP 图片') }

function decode(url, purpose) {
  const match = /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(url)
  if (!match) invalid()
  const data = Buffer.from(match[2], 'base64')
  const type = match[1]
  const limit = (purpose === 'avatar' ? 1 : purpose === 'report' ? 4 : 2) * 1024 * 1024
  if (data.length < 16 || data.length > limit || data.toString('base64') !== match[2]) invalid()
  if (type === 'png' && data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') invalid()
  if (type === 'jpeg' && data.subarray(0, 3).toString('hex') !== 'ffd8ff') invalid()
  if (type === 'webp' && (data.toString('ascii',0,4) !== 'RIFF' || data.toString('ascii',8,12) !== 'WEBP')) invalid()
  return { data, mime: 'image/' + type }
}

export function mediaRepository(sql, root) {
  const dir = join(root, 'uploads')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const pending = new Set()
  function save(url, purpose, owner, report = null) {
    if (!url) return url
    if (typeof url !== 'string') invalid()
    if (purpose !== 'report' && url.startsWith('/api/files/')) {
      const id = fileName(url.slice('/api/files/'.length))
      if (!sql.prepare('SELECT id FROM files WHERE id=? AND purpose=? AND owner=?').get(id, purpose, owner)) invalid()
      return url
    }
    if (purpose === 'goods' && /^\.\/products\/df-(secret|top|peak|blast|trio)\/\d\d(?:-thumb)?\.(webp|png)$/.test(url)) return url
    const { data, mime } = decode(url, purpose)
    const id = randomUUID()
    const path = join(dir, id)
    writeFileSync(path, data, { flag: 'wx', mode: 0o600 })
    pending.add(path)
    sql.prepare('INSERT INTO files(id,purpose,owner,mime,sha256,bytes,created_at,image_id,ref) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, purpose, owner, mime, digest(data), data.length, Date.now(), report?.id ?? null, report ? JSON.stringify(report) : null)
    return fileUrl(id)
  }
  function images() {
    return sql.prepare("SELECT id,ref FROM files WHERE purpose='report'").all().map(r => {
      const m = JSON.parse(r.ref)
      m.image.url = fileUrl(r.id)
      return m
    })
  }
  function addReports(items) {
    for (const m of items) {
      if (sql.prepare('SELECT 1 FROM files WHERE image_id=?').get(m.id)) continue
      const image = { ...m.image }
      delete image.url
      m.image.url = save(m.image.url, 'report', m.orderId, { ...m, image })
    }
  }
  function get(id, allowReport) {
    const row = sql.prepare('SELECT * FROM files WHERE id=?').get(fileName(id))
    if (!row || (row.purpose === 'report' && !allowReport(row.owner, fileUrl(id)))) throw new ApiError(404, '图片不存在')
    const path = join(dir, id)
    if (!existsSync(path)) throw new ApiError(404, '图片不存在')
    // open：商品图、轮播图、头像等公开图片，可以被小程序等其他来源直接引用。
    return { mime: row.mime, data: readFileSync(path), open: row.purpose !== 'report' }
  }
  function finish(ok) {
    if (!ok) for (const path of pending) {
      try { unlinkSync(path) } catch { console.warn('回滚时有未引用的上传文件') }
    }
    pending.clear()
  }
  return { save, get, images, addReports, finish }
}
