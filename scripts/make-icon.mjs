/**
 * Build the app icons from public/jarvis-icon.svg:
 *   public/jarvis-icon.png  (256px, for the page and the app window)
 *   public/jarvis.ico       (16-256px, for Windows shortcuts and the taskbar)
 *
 *   node scripts/make-icon.mjs
 *
 * The .ico holds PNG images directly, which Windows has read since Vista, so
 * no extra dependency is needed beyond sharp.
 */
import sharp from 'sharp'
import { readFileSync, writeFileSync } from 'node:fs'

const svg = readFileSync('public/jarvis-icon.svg')
const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = await Promise.all(
  sizes.map((s) => sharp(svg, { density: 384 }).resize(s, s).png().toBuffer()),
)

writeFileSync('public/jarvis-icon.png', pngs.at(-1))

const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0) // reserved
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(sizes.length, 4)

const entries = []
let offset = 6 + 16 * sizes.length
sizes.forEach((s, i) => {
  const e = Buffer.alloc(16)
  e.writeUInt8(s >= 256 ? 0 : s, 0) // width (0 means 256)
  e.writeUInt8(s >= 256 ? 0 : s, 1) // height
  e.writeUInt8(0, 2) // palette
  e.writeUInt8(0, 3) // reserved
  e.writeUInt16LE(1, 4) // colour planes
  e.writeUInt16LE(32, 6) // bits per pixel
  e.writeUInt32LE(pngs[i].length, 8)
  e.writeUInt32LE(offset, 12)
  offset += pngs[i].length
  entries.push(e)
})

writeFileSync('public/jarvis.ico', Buffer.concat([header, ...entries, ...pngs]))
console.log('wrote public/jarvis-icon.png and public/jarvis.ico')
