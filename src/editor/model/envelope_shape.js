import { math } from '../../host/wasm/module.js'
import { releasePosition } from './playhead.js'

export const top = 0.075
export const bottom = 1 - top
const span = { a: 0.24, d: 0.28, r: 0.22 }

export const bendFields = {
  attackBend: 'A bend',
  curve: 'D bend',
  releaseBend: 'R bend',
  ease: 'A ease'
}

export function envelopeBends(value) {
  return {
    attackBend: value('attackBend'),
    ease: value('ease'),
    curve: value('curve'),
    releaseBend: value('releaseBend')
  }
}

export function envelopeShape(point, value) {
  return {
    a: 0.025 + span.a * point('a'),
    d: 0.085 + span.d * point('d'),
    s: bottom - (bottom - top) * point('s'),
    r: 0.055 + span.r * point('r'),
    ...envelopeBends(value)
  }
}

export function envelopeLevel(shape, gate, draw) {
  const sustain = (bottom - shape.s) / (bottom - top)
  const env = { ...shape, s: sustain * 100 }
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
    segment(0, a, shape.attackBend || shape.ease ? 64 : 1)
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
  if (x < a) return 'attackBend'
  if (x >= pivot) return x < pivot + r ? 'releaseBend' : 'r'
  return x >= a + d ? 's' : 'curve'
}

// the display is logarithmic. reserve at least a knob's worth of travel even
// on a small plot. integrate deltas so pressing Shift mid-drag never jumps.
export function envelopeDrag(key, width, height) {
  const duration = { attackBend: 'a', curve: 'd', releaseBend: 'r' }[key]
  const time = duration || key
  const horizontal = Math.max(136, width * (span[time] || 0))
  const vertical = Math.max(96, height * (bottom - top))
  let direction
  let lastX = 0,
    lastY = 0
  let x = 0,
    y = 0

  // forgive a slight wobble at the shared decay and sustain handle.
  const axis = (value) =>
    key === 'd' ? Math.sign(value) * Math.max(0, Math.abs(value) - 2) : value
  return (dx, dy, fine, move) => {
    // on a segment the first movement picks time or bend. the decay
    // handle still moves freely in both directions.
    if (duration && !direction) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) return
      direction = Math.abs(dx) > Math.abs(dy) ? 'time' : 'bend'
    }
    const speed = fine ? 0.1 : 1
    const stepX = axis(dx) - axis(lastX)
    const stepY = axis(dy) - axis(lastY)
    lastX = dx
    lastY = dy

    if (stepX && span[time] && direction !== 'bend') {
      x += (stepX * speed) / horizontal
      move(time, x)
    }
    if (stepY && key !== 'a' && key !== 'r' && direction !== 'time') {
      y -= (stepY * speed) / vertical
      move(duration ? key : 's', y)
    }
    return direction === 'time' ? time : key
  }
}
