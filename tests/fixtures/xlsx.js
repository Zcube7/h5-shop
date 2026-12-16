// 测试用：在内存里拼一个最小的 xlsx（zip），支持不压缩和 deflate 两种存储方式。
import { crc32, deflateRawSync } from 'node:zlib'

export function zip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const e of entries) {
    const data = Buffer.from(e.data)
    const body = e.deflate ? deflateRawSync(data) : data
    const name = Buffer.from(e.name)
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(e.deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(e.deflate ? 8 : 0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, name, body)
    centrals.push(central, name)
    offset += 30 + name.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const col = (i) => String.fromCharCode(65 + i)

/**
 * rows：二维数组；字符串进共享字符串表，数字直接写。prefix = 'x:' 时模拟带命名空间前缀的写法。
 * 第一个工作表文件故意不叫 sheet1，用来检验按关系文件定位。
 */
export function workbook(rows, { prefix = '', deflate = true } = {}) {
  const p = prefix
  const shared = []
  const index = (s) => (shared.includes(s) ? shared.indexOf(s) : shared.push(s) - 1)
  const sheetRows = rows.map((row, r) => {
    const cells = row.map((v, c) => {
      if (v === '' || v == null) return ''
      const ref = col(c) + (r + 1)
      return typeof v === 'number' ? `<${p}c r="${ref}"><${p}v>${v}</${p}v></${p}c>` : `<${p}c r="${ref}" t="s"><${p}v>${index(v)}</${p}v></${p}c>`
    }).join('')
    return `<${p}row r="${r + 1}">${cells}</${p}row>`
  }).join('')
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types/>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0"?><${p}workbook xmlns${p ? ':' + p.slice(0, -1) : ''}="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><${p}sheets><${p}sheet name="名单" sheetId="1" r:id="rId9"/></${p}sheets></${p}workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships><Relationship Id="rId9" Type="worksheet" Target="/xl/worksheets/members.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: `<?xml version="1.0"?><${p}sst>${shared.map((s) => `<${p}si><${p}t xml:space="preserve">${esc(s)}</${p}t></${p}si>`).join('')}</${p}sst>` },
    { name: 'xl/worksheets/members.xml', data: `<?xml version="1.0"?><${p}worksheet><${p}sheetData>${sheetRows}</${p}sheetData></${p}worksheet>` },
  ]
  return zip(files.map((f) => ({ ...f, deflate })))
}
