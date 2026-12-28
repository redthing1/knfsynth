import { math } from '../../host/wasm/module.js'
import { releasePosition } from './playhead.js'

export const top = 0.075
export const bottom = 1 - top
const span = { a: 0.24, d: 0.28, r: 0.22 }

export function envelopeShape(point, bend) {
  return {
    a: 0.025 + span.a * point('a'),
    d: 0.085 + span.d * point('d'),
    s: bottom - (bottom - top) * point('s'),
    r: 0.055 + span.r * point('r'),
    b: bend
  }
}

export function envelopeLevel(shape, gate, draw) {
  const { a, d, s, r, b } = shape
  const env = { a, d, s: ((bottom - s) / (bottom - top)) * 100, r, curve: b }
  return math.traceEnvelope(env, (sample) => draw((x) => sample(x, gate)))
}

export function envelopeTrace(shape, visit) {
  const { a, d, r } = shape
  const gate = releasePosition(shape)
  envelopeLevel(shape, gate, (sample) => {
    const segment = (start, length, count) => {
      for (let i = 1; i <= count; i++) {
        const x = start + (length * i) / count
        visit(x, sample(x))
      }
    }
    visit(0, 0)
    segment(0, a, 16)
    segment(a, d, 64)
    visit(gate, sample(gate))
    segment(gate, r, 48)
    visit(1, 0)
  })
  return gate
}

export function stageAt(shape, { x, y, w, h }) {
  const { a, d, s, r } = shape
  const pivot = releasePosition(shape)
  const distance = (u, v) => Math.hypot((x - u) * w, (y - v) * h)
  const attack = distance(a, top)
  const decay = distance(a + d, s)
  const release = distance(pivot + r, bottom)
  const nearest = Math.min(attack, decay, release)
  if (nearest <= 14) {
    if (nearest === attack) return 'a'
    return nearest === decay ? 'd' : 'r'
  }
  if (x < a) return 'a'
  if (x >= pivot) return 'r'
  return x >= a + d ? 's' : 'curve'
}

// the display is logarithmic. reserve at least a knob's worth of travel even
// on a small plot. integrate deltas so pressing Shift mid-drag never jumps.
export function envelopeDrag(key, width, height) {
  const horizontal = Math.max(136, width * (span[key] || 0))
  const vertical = Math.max(96, height * (bottom - top))
  let lastX = 0,
    lastY = 0
  let x = 0,
    y = 0

  // forgive a slight wobble at the shared decay and sustain handle.
  const axis = (value) =>
    key === 'd' ? Math.sign(value) * Math.max(0, Math.abs(value) - 2) : value
  return (dx, dy, fine, move) => {
    const speed = fine ? 0.1 : 1
    const stepX = axis(dx) - axis(lastX)
    const stepY = axis(dy) - axis(lastY)
    lastX = dx
    lastY = dy
    if (stepX && span[key]) {
      x += (stepX * speed) / horizontal
      move(key, x)
    }
    if (stepY && key !== 'a' && key !== 'r') {
      y -= (stepY * speed) / vertical
      move(key === 'curve' ? 'curve' : 's', y)
    }
  }
}
