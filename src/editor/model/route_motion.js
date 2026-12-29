import { math } from '../../host/wasm/module.js'
import { envelopes, routeDepth } from '../../knf/patch/catalog.js'
import { available, inputRange, interval, sourceRange, transfer } from './assignment.js'
import { contour } from './contour.js'
import { envelopeShape, envelopeTrace } from './envelope_shape.js'
import { motionSource, soleTarget, spec } from './patch.js'

export const hasMotion = (m) => envelopes.includes(m.kind) || m.kind === 'lfo'

// before a key arrives, keep only positions determined by the controls.
// a velocity or other unknown input can still span a range.
export function idleScan(s, m, controls, input = 'seek') {
  const cache = new Map()
  for (const [key, value] of Object.entries(controls)) cache.set(s.byId.get(key), [value, value])
  const [low, high] = inputRange(s, m, input, cache)
  if (low !== high) return
  return {
    x: low * 0.01,
    read(id) {
      const [a, b] = sourceRange(s, motionSource(s.byId.get(id)), cache)
      if (a === b) return a
    }
  }
}

// Project a contour point through its own assignment. Other sources may
// still move the destination, so the point stays editable without a note.
export function contourTarget(s, m) {
  const link = soleTarget(s.p, m.id)
  if (!link || !s.val(link, 'on') || (link.via && s.val(link, 'viaAmount'))) return
  const target = s.byId.get(link.to)
  const { key } = link
  const amount = s.val(link, 'amount')
  if (!amount || !available(s, target, key)) return

  const base = s.val(target, key)
  const { at } = transfer(s, link)
  const value = (level) => math.modulate(target.kind, key, base, amount * at(level))
  const first = value(0),
    last = value(1)
  if (first === last) return
  const low = Math.min(first, last),
    high = Math.max(first, last)

  // Only exact entry needs the inverse. Use the same bend, clipping
  // and logarithmic tuning as playback, including negative depths.
  function level(n) {
    if (!Number.isFinite(n) || n < low - 1e-8 || n > high + 1e-8) return
    if (Math.abs(first - n) < 1e-8) return 0
    if (Math.abs(last - n) < 1e-8) return 1
    let a = 0,
      b = 1
    for (let i = 0; i < 40; ++i) {
      const mid = (a + b) / 2
      if (value(mid) < n === first < last) a = mid
      else b = mid
    }
    return (a + b) / 2
  }
  return { param: s.param(target, key), value, level, low, high }
}

function trace(s, m, visit) {
  if (m.kind === 'lfo') {
    for (let i = 0; i <= 280; i++) visit(i / 280, math.lfo(m, i / 280))
    return 1
  }
  if (m.kind === 'contour') {
    contour.trace(m, visit)
    return contour.heldWidth(m)
  }
  const shape = envelopeShape(
    (k) => s.param(m, k).fraction(),
    (k) => s.val(m, k)
  )
  return envelopeTrace(shape, visit)
}

// the other input can vary while the gesture plays. draw both bounds
// and let the same drag adjust either Depth or Via, as in the dial view.
function motionInput(s, link, m, { at, atFull, minimum, maximum }) {
  if (m.id === link.from)
    return {
      key: 'amount',
      limits: [minimum, maximum],
      slope: at,
      start: () => 0
    }
  const limits = sourceRange(s, motionSource(s.byId.get(link.from)))
  const amount = s.val(link, 'amount')
  return {
    key: 'viaAmount',
    limits,
    start: (_, input) => amount * at(input, 1),
    slope: (level, input, start) => (amount * atFull(input, level) - start) / 100
  }
}

export function routeMotion(s, link, m) {
  const target = s.byId.get(link.to)
  const control = spec(s.p, target, link.key)
  const base = s.val(target, link.key)
  const value = (n) => math.modulate(target.kind, link.key, base, n)
  const offset = (n) => interval(control, base, value(n))

  const response = transfer(s, link)
  const motion = motionInput(s, link, m, response)
  const {
    key,
    limits: [minimum, maximum]
  } = motion
  const amount = s.val(link, key)
  const samples = []
  const gate = trace(s, m, (x, level) => samples.push({ x, level }))
  let peak = { x: 0, slope: 0, start: 0, offset: 0 }
  let low = 0,
    high = 0
  function position(point, input) {
    const start = motion.start(point.level, input)
    const slope = motion.slope(point.level, input, start)
    const value = offset(start + amount * slope)
    if (Math.abs(slope) > Math.abs(peak.slope)) peak = { x: point.x, start, slope, offset: value }
    return value
  }
  for (const point of samples) {
    point.main = position(point, maximum)
    point.other = maximum === minimum ? point.main : position(point, minimum)
    low = Math.min(low, point.main, point.other)
    high = Math.max(high, point.main, point.other)
  }

  const edge = (depth) => value(peak.start + depth * peak.slope)
  const depth = (n) => (interval(control, base, n) - peak.start) / peak.slope

  // isolate this assignment even when several others reach the same destination.
  function reading(point) {
    if (!point || !s.val(link, 'on') || motionSource(s.byId.get(link.from)).on === 0) return
    if (!available(s, target, link.key) || s.val(target, 'on') === 0) return
    const from = point.read(link.from)
    const via = link.via && s.val(link, 'viaAmount') ? point.read(link.via) : 1
    if (from == null || via == null) return
    const level = value(s.val(link, 'amount') * response.at(from, via))
    return { x: point.x, offset: interval(control, base, level), value: level }
  }

  return {
    samples,
    gate,
    key,
    amount,
    peak,
    edge,
    depth,
    reading,
    low,
    high,
    value,
    secondary: minimum !== maximum,
    // Give a small movement the same room it gets on the depth dial.
    span: Math.max(high - low, routeDepth(control).centerScale)
  }
}
