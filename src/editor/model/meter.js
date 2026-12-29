import { defs, limits } from '../../knf/patch/catalog.js'
import { quantity } from '../fabric/parameter.js'

export const stepLabel = (value) => quantity(value, defs.event.hold)

const whole = limits.stepsPerWhole
const sum = (values) => values.reduce((a, b) => a + b, 0)
const beats = (bar) => sum(bar.groups)
const signature = (bar) => beats(bar) + '/' + bar.unit
const cycleSteps = (bars) => sum(bars.map((bar) => beats(bar) * (whole / bar.unit)))

function meterName(seq) {
  const bars = meterOf(seq)
  return bars.length <= 3 ? bars.map(signature).join(' + ') : signature(bars[0]) + ' + …'
}

function bar(count, unit) {
  const groups = []
  const pulse = unit < 8 || count < 4 ? 1 : count % 3 ? 2 : 3
  while (count > 0) {
    const next = pulse === 2 && count === 3 ? 3 : pulse
    groups.push(next)
    count -= next
  }
  return { unit, groups }
}

// Older patterns only have a step count. Keep their quarter-note grid.
function meterOf({ meter, steps }) {
  if (meter) return meter
  for (const n of [4, 3, 2]) if (steps % ((n * whole) / 4) === 0) return [bar(n, 4)]
  const unit = steps % 2 ? whole : steps % 4 ? 8 : 4
  return [bar((steps * unit) / whole, unit)]
}

function accents(seq) {
  const bars = meterOf(seq)
  const result = Array(seq.steps).fill('')
  let step = 0
  for (let i = 0; step < seq.steps; i++) {
    const { unit, groups } = bars[i % bars.length]
    for (const [index, count] of groups.entries()) {
      result[step] = index ? 'beat' : 'bar'
      step += count * (whole / unit)
    }
  }
  return result
}

function toggleGroup({ groups }, at) {
  for (let i = 0; i < groups.length; i++) {
    if (at < groups[i]) {
      if (at) groups.splice(i, 1, at, groups[i] - at)
      else if (i) groups.splice(i - 1, 2, groups[i - 1] + groups[i])
      return
    }
    at -= groups[i]
  }
}

function setMeter(seq, meter, repeats) {
  seq.meter = meter
  seq.steps = cycleSteps(meter) * repeats
  seq.events = seq.events.filter((e) => e.step < seq.steps)
}

export { bar, beats, signature, meterName, meterOf, cycleSteps, accents, toggleGroup, setMeter }
