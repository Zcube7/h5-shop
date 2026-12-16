// 读取 xlsx 第一个工作表的文字内容。只用 Node 自带的 zlib，不引入第三方库。
// 支持不压缩（stored）和 deflate 两种存储方式、共享字符串和内联字符串；不计算公式，只取单元格里存的值。
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

const MAX_BYTES = 20 * 1024 * 1024 // 解压后的总大小上限，防止异常文件占满内存

/** 读出 zip 里的全部文件：Map(路径 → Buffer) */
export function readZip(buf) {
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break }
  }
  if (end < 0) throw new Error('不是有效的 xlsx 文件')
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16)
  const files = new Map()
  let total = 0
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('xlsx 文件目录损坏')
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const fullSize = buf.readUInt32LE(p + 24)
    const nameLength = buf.readUInt16LE(p + 28)
    const extraLength = buf.readUInt16LE(p + 30)
    const commentLength = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLength)
    p += 46 + nameLength + extraLength + commentLength
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('xlsx 文件内容损坏')
    total += fullSize
    if (total > MAX_BYTES) throw new Error('xlsx 文件过大')
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) files.set(name, data)
    else if (method === 8) files.set(name, inflateRawSync(data, { maxOutputLength: MAX_BYTES }))
    else throw new Error('不支持的 xlsx 压缩方式')
  }
  return files
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  return ENTITIES[e] ?? m
})
// 一段富文本里可能有多个 <t>，拼起来才是完整文字
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('')
const attr = (attrs, name) => attrs.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1]

function columnIndex(ref) {
  let n = 0
  for (const ch of ref.match(/^[A-Z]+/)[0]) n = n * 26 + ch.charCodeAt(0) - 64
  return n - 1
}

/** 第一个工作表的所有行：string[][]，空单元格为 ''；行号按表格里的实际行号对齐（空行保留为空数组）。 */
export function sheetRows(files) {
  // 有的程序写出带命名空间前缀的元素（<x:sheet>），先去掉元素名前缀；属性里的 r:id 保留。
  const text = (name) => {
    const f = files.get(name)
    if (!f) throw new Error('xlsx 缺少 ' + name)
    return f.toString('utf8').replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1')
  }
  const workbook = text('xl/workbook.xml')
  const first = workbook.match(/<sheet\b[^>]*>/)?.[0]
  if (!first) throw new Error('xlsx 里没有工作表')
  const rid = attr(first, 'r:id')
  const rels = text('xl/_rels/workbook.xml.rels')
  const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => attr(r, 'Id') === rid)
  const target = attr(rel || '', 'Target')
  if (!target) throw new Error('xlsx 工作表关系缺失')
  const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '')
  const shared = files.has('xl/sharedStrings.xml')
    ? [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]))
    : []
  const rows = []
  for (const row of text(path).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const index = Number(attr(row[1], 'r')) - 1
    const cells = []
    for (const c of (row[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r')
      const type = attr(c[1], 't')
      const body = c[2] || ''
      const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      let value = ''
      if (type === 'inlineStr') value = texts(body)
      else if (raw === undefined) value = ''
      else if (type === 's') value = shared[Number(raw)] ?? ''
      else value = decode(raw)
      cells[ref ? columnIndex(ref) : cells.length] = value
    }
    rows[index >= 0 ? index : rows.length] = Array.from(cells, (v) => v ?? '')
  }
  return Array.from(rows, (r) => r ?? [])
}

export const readSheet = (file) => sheetRows(readZip(readFileSync(file)))
