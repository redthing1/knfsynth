import { math } from '../../host/wasm/module.js'
import { relativeMotion } from '../fabric/adjustment.js'
import { releasePosition } from './playhead.js'

export const top = 0.075
export const bottom = 1 - top
export const stageBend = { a: 'attackBend', d: 'curve', r: 'releaseBend' }
export const bendStage = Object.fromEntries(
  Object.entries(stageBend).map(([stage, bend]) => [bend, stage])
)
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
    s: envelopeY(point('s')),
    r: 0.055 + span.r * point('r'),
    ...envelopeBends(value)
  }
}

export const envelopeY = (level) => bottom - (bottom - top) * level

export function envelopeGrips(shape) {
  const { a, d, r, s } = shape
  const gate = releasePosition(shape)
  return {
    a: [a, top],
    d: [a + d, s],
    s: [(a + d + gate) / 2, s],
    r: [gate + r, bottom]
  }
}

export function envelopeLevel(shape, gate, draw) {
  const sustain = (bottom - shape.s) / (bottom - top)
  const env = { ...shape, s: sustain * 100 }
  return math.traceEnvelope(env, (sample) => draw((x) => sample(x, gate)))
}

export function envelopeTrace(shape, visit, gate = releasePosition(shape)) {
  const { a, d, r } = shape
  const end = releasePosition(shape) + r
  envelopeLevel(shape, gate, (sample) => {
    const segment = (start, length, count) => {
      for (let i = 1; i <= count; i++) {
        const x = start + (length * i) / count
        visit(x, sample(x))
      }
    }
    visit(0, 0)
    segment(0, Math.min(gate, a), shape.attackBend || shape.ease ? 64 : 1)
    if (gate > a) segment(a, Math.min(gate - a, d), 64)
    if (gate > a + d) visit(gate, sample(gate))

    // an early key-up changes the starting level. keep the release endpoint
    // fixed and map the elapsed part of the tail back to the engine clock.
    for (let i = 1; i <= 48; i++) {
      const phase = i / 48
      visit(gate + (end - gate) * phase, sample(gate + r * phase))
    }
    visit(1, 0)
  })
  return gate
}

export function stageAt(shape, { x, y, w, h }) {
  const { a, d, r } = shape
  const pivot = releasePosition(shape)
  const distance = (u, v) => Math.hypot((x - u) * w, (y - v) * h)
  const grips = envelopeGrips(shape)
  const attack = distance(...grips.a)
  const decay = distance(...grips.d)
  const release = distance(...grips.r)
  const nearest = Math.min(attack, decay, release)
  const sustain = distance(...grips.s)
  if (sustain < nearest && sustain < 8 && x > a + d && x < pivot) return 's'
  // leave the middle of short, nearly flat stages available to bend.
  const length = x < a ? a : x < a + d ? d : pivot - a - d
  const pixels = w * (nearest === release ? r : length)
  const reach = Math.min(14, Math.max(3.5, pixels * 0.4))
  if (nearest <= reach) {
    if (nearest === attack) return 'a'
    return nearest === decay ? 'd' : 'r'
  }
  if (x < a) return 'attackBend'
  if (x >= pivot) return x < pivot + r ? 'releaseBend' : 'r'
  return x >= a + d ? 's' : 'curve'
}

// grips follow the pointer where there is room. pulling the curve itself
// gives short stages a longer throw for precise timing.
export function envelopeDrag(key, width, height, touch = false) {
  const duration = bendStage[key]
  const time = duration || key
  const horizontal = Math.max(duration ? 136 : 76, width * (span[time] || 0))
  const vertical = Math.max(duration ? 96 : 64, height * (bottom - top))
  const motion = relativeMotion()
  let direction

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
    const cross = key === 's' || direction === 'bend' ? dx : dy
    const delta = motion(
      axis(dx) / horizontal,
      -axis(dy) / vertical,
      fine,
      touch && key !== 'd' ? cross : 0
    )
    if (delta.stepX && span[time] && direction !== 'bend') move(time, delta.dx)
    if (delta.stepY && key !== 'a' && key !== 'r' && direction !== 'time')
      move(duration ? key : 's', delta.dy)
    return direction === 'time' ? time : key
  }
}
