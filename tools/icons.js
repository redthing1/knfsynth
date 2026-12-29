// Release assets are checked in. Only regenerating them needs rsvg-convert.
import { execFileSync } from 'child_process'
import { writeFileSync } from 'fs'
import { join } from 'path'

const host = join(import.meta.dir, '../src/host')
const mark = join(host, 'web/site/icon.svg')
const save = (name, data) => writeFileSync(join(host, 'standalone', name), data)

function png(size, inset = 0) {
  const edge = String(size - 2 * inset)
  return execFileSync('rsvg-convert', [
    '--page-width', String(size), '--page-height', String(size),
    '--left', String(inset), '--top', String(inset), '-w', edge, '-h', edge, mark
  ])
}

// ICO stores a directory of PNGs. A zero dimension denotes 256 pixels.
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const directory = Buffer.alloc(6 + sizes.length * 16)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(sizes.length, 4)
let offset = directory.length
const images = sizes.map((size, index) => {
  const image = png(size)
  const entry = directory.subarray(6 + index * 16)
  entry[0] = entry[1] = size % 256
  entry.writeUInt16LE(1, 4)
  entry.writeUInt16LE(32, 6)
  entry.writeUInt32LE(image.length, 8)
  entry.writeUInt32LE(offset, 12)
  offset += image.length
  return image
})
save('KNF.ico', Buffer.concat([directory, ...images]))
save('KNF.png', images.at(-1))

// ICNS uses a tagged block for each standard and Retina representation.
function block(tag, data) {
  const header = Buffer.alloc(8)
  header.write(tag)
  header.writeUInt32BE(8 + data.length, 4)
  return Buffer.concat([header, data])
}

const types = {
  icp4: 16, icp5: 32, ic07: 128, ic08: 256, ic09: 512,
  ic11: 32, ic12: 64, ic13: 256, ic14: 512, ic10: 1024
}
const icons = Object.entries(types).map(([tag, size]) =>
  block(tag, png(size, Math.round(size * 100 / 1024))))
save('KNF.icns', block('icns', Buffer.concat(icons)))
