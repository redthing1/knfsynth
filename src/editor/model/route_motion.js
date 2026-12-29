import { math } from '../../host/wasm/module.js'
import { envelopes, routeDepth } from '../../knf/patch/catalog.js'
import { interval, sourceRange, transfer } from './assignment.js'
import { contour } from './contour.js'
import { envelopeShape, envelopeTrace } from './envelope_shape.js'
import { motionSource, spec } from './patch.js'

export const hasMotion = (m) => envelopes.includes(m.kind) || m.kind === 'lfo'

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
function motionInput(s, link, m) {
  const { at, atFull, minimum, maximum } = transfer(s, link)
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

  const motion = motionInput(s, link, m)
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
  return {
    samples,
    gate,
    key,
    amount,
    peak,
    edge,
    depth,
    low,
    high,
    value,
    secondary: minimum !== maximum,
    // Give a small movement the same room it gets on the depth dial.
    span: Math.max(high - low, routeDepth(control).centerScale)
  }
}
