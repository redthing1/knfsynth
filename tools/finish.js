import { crc32, deflateSync } from 'node:zlib'

// Indexed PNGs keep the grain tiles and turned dials small enough to embed.
function word(n) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}

function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data])
  return Buffer.concat([word(data.length), body, word(crc32(body))])
}

function png(width, height, palette, index) {
  const rows = Buffer.alloc((width + 1) * height)
  for (let y = 0; y < height; y++) {
    const start = y * (width + 1) + 1
    for (let x = 0; x < width; x++) rows[start + x] = index(x, y)
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([word(width), word(height), Buffer.from([8, 3, 0, 0, 0])])),
    chunk('PLTE', Buffer.from(palette.flatMap(([r, g, b]) => [r, g, b]))),
    chunk('tRNS', Buffer.from(palette.map(([, , , a = 255]) => a))),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function grain(brushed) {
  const width = 288
  const height = 160
  let seed = 0xcb6edd54
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32 - 0.5
  }
  // Interpolate between fibre ends, wrapping both axes at the tile edge.
  function layer(nx, ny) {
    const dots = Array.from({ length: nx * ny }, noise)
    return (x, y) => {
      const u = (x * nx) / width
      const v = (y * ny) / height
      const i = Math.floor(u)
      const j = Math.floor(v)
      const line = (k) =>
        (1 - u + i) * dots[k * nx + i] + (u - i) * dots[k * nx + ((i + 1) % nx)]
      return (1 - v + j) * line(j) + (v - j) * line((j + 1) % ny)
    }
  }
  const fine = layer(brushed ? 23 : 87, brushed ? height : 81)
  const broad = layer(brushed ? 5 : 16, brushed ? height : 11)
  const ink = Array.from({ length: 33 }, (_, i) => {
    const v = i < 16 ? 0 : 255
    return [v, v, v, (brushed ? 2 : 1) * Math.abs(i - 16)]
  })
  return png(width, height, ink, (x, y) =>
    Math.round(16 + 5 * noise() + 8 * fine(x, y) + 6 * broad(x, y))
  )
}

const finishes = {
  copper: ['37171e', 'a15136', 'da9775', 'f2bea0', 'fff1d8'],
  champagne: ['423129', '967567', 'ddc3ac', 'f1dcc7', 'fffdf5'],
  camellia: ['13142b', '444568', 'bc829d', 'fad2db', 'fff8ee']
}

function dial(name) {
  const size = 144
  const stops = finishes[name].map((hex) => [...Buffer.from(hex, 'hex')])
  const colors = Array.from({ length: 128 }, (_, i) => {
    const k = i >> 5
    const f = (i % 32) / 32
    return stops[k].map((c, j) => Math.round(c + (stops[k + 1][j] - c) * f))
  })
  colors.push([0, 0, 0, 0])
  const { sin, cos, hypot, atan2 } = Math
  return png(size, size, colors, (col, row) => {
    const x = (2 * col + 1) / size - 1
    const y = (2 * row + 1) / size - 1
    const r = hypot(x, y)
    const a = atan2(y, x)
    if (r >= 1) return 128
    const light = cos(a + 2.1)
    if (name === 'camellia') {
      const rim = r - 0.012 * cos(11 * a)
      if (rim > 0.79) return 11 + 6 * light + 4 * sin(11 * a) + (rim > 0.93 ? 7 : 0)
      if (rim > 0.74) return 94 + 22 * light
      const band = x * 0.45 + y * 0.89
      return 99 + 13 * light * r + (Math.abs(band) < 0.042 ? 12 : 0)
    }
    // The face reflects across its axis. The bevel and flutes catch side light.
    const axis = cos(2 * a - 0.24)
    if (r > 0.97) return 20 + 13 * light
    if (r > 0.89) return 63 + 24 * light + 24 * cos(60 * a) + 12 * axis
    if (r > 0.82) return 87 + 24 * light + 16 * axis
    const glint = (at) => Math.max(0, cos(a - at)) ** 16
    const sheen = 23 * axis + 37 * glint(-2.1) - 32 * glint(-1.25) + 52 * glint(1.48)
    const value = 76 + 14 * light * r + sheen + 2 * sin(174 * r) + 1.5 * sin(292 * r)
    return Math.min(127, Math.max(0, value))
  })
}

export function finish(name) {
  const data = name === 'brush' || name === 'enamel' ? grain(name === 'brush') : dial(name)
  return 'url(data:image/png;base64,' + data.toString('base64') + ')'
}
