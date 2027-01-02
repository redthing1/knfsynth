import {
  defs,
  referenceBpm,
  lfoRates,
  noteLengths,
  limits,
  delayTaps,
  echoLimit
} from '../../knf/patch/catalog.js'
import { fraction, ratioEntry } from './intervals.js'
import { cycleSteps } from './meter.js'
import { envelopeBends } from './envelope_shape.js'
import { pathFor } from './scans.js'
import { math } from '../../host/wasm/module.js'

// hold and the envelope run in part time. onset and an external key-up stay on the ruler.
export function envelopeStages(m, value) {
  const amp = m.kind === 'amp'
  const wait = value('wait')
  const duration = amp ? value('duration') : 100
  const factor = duration / 100
  return {
    wait,
    a: value('a') * factor,
    d: value('d') * factor,
    s: value('s'),
    r: value('r') * factor,
    ...envelopeBends(value),
    factor
  }
}

export function envelopeTimes(m, value, held) {
  const stages = envelopeStages(m, value)
  const gate =
    m.kind === 'amp'
      ? math.gate(value('length'), value('gate'), held, stages.wait, stages.factor * 100)
      : held
  return { ...stages, gate }
}

export function partClock(age, gate, onset, duration) {
  const factor = duration / 100
  return {
    age: (age - onset) / factor,
    gate: gate == null ? null : Math.max(0, gate - onset) / factor
  }
}

export const quarter = 60000 / referenceBpm
export const beatPeriods = Object.values(lfoRates).map((beats) => beats * quarter)
const steps = Object.entries(noteLengths).map(([name, beats]) => ({ name, time: beats * quarter }))
const whole = 4 * quarter
const fastSteps = [128, 64].map((n) => ({ name: '1/' + n, time: whole / n }))
const namedSteps = [...fastSteps, ...steps]

// A cut made with Beat or Bar should keep following the tempo. Leave
// hand-cut lengths in milliseconds, even close to a division.
export function echoClock(ms, bpm) {
  const { min, max } = defs.echo.time
  const unit = whole / (2 * limits.stepsPerWhole)
  const scale = bpm / referenceBpm
  const beats = Math.round((ms * scale) / unit) * unit
  const sync = beats > 0 && Math.abs(ms - beats / scale) < 0.5
  let time = sync ? beats : ms
  while (time > max || (sync && time / scale > max)) time /= 2
  return { time: Math.max(min, time), sync: Number(sync) }
}

// Keep several repeats in sight. The overlap between adjacent zoom
// levels stops a small change near the boundary from flipping the scale.
export function echoSpan(ms, span = echoLimit) {
  while (ms > 0 && ms < span / 8) span /= 2
  while (span < echoLimit && ms > span / 3) span *= 2
  return span
}

// Keep the marks far enough apart for touch. Five beats and half of five
// beats both divide into ten. Seven divides into fourteen.
const regular = { count: 8, stops: defs.echo[delayTaps[0].at].detents }
const grids = new Map([[regular.count, regular]])
export function tapGrid(s, m) {
  if (!s.val(m, 'sync')) return regular
  let count = (s.val(m, 'time') * 2 * limits.stepsPerWhole) / whole
  if (!Number.isInteger(count) || count <= 0) return regular
  while (count > 15 && count % 2 === 0) count /= 2
  while (count < 8) count *= 2
  if (count > 15) return regular
  if (!grids.has(count)) {
    const stops = Array.from({ length: count - 1 }, (_, i) => (100 * (i + 1)) / count)
    grids.set(count, { count, stops })
  }
  return grids.get(count)
}

export function noteName(time) {
  const named = namedSteps.find((step) => Math.abs(step.time - time) < 1e-7)
  return named?.name ?? (time > 0 ? fraction(time / whole, 2 * limits.stepsPerWhole) : undefined)
}

// Offer each bar and half-bar once. Changing the pattern suggests new
// divisions without changing the durations stored in the instrument.
function divisions(seq) {
  if (!seq.meter) return steps
  const choices = [...steps]
  for (const bar of seq.meter) {
    const length = (whole * cycleSteps([bar])) / limits.stepsPerWhole
    for (const time of [length, length / 2])
      if (!choices.some((step) => step.time === time)) choices.push({ name: noteName(time), time })
  }
  return choices.sort((a, b) => a.time - b.time)
}

function parseBeats(text) {
  const raw = text
    .trim()
    .replace('−', '-')
    .replace(',', '.')
    .replace(/\s*(beats?|b)$/i, '')
  const name = raw.replace(/^[-+]/, '').toUpperCase()
  if (Object.hasOwn(noteLengths, name))
    return (raw[0] === '-' ? -1 : 1) * noteLengths[name] * quarter
  const ratio = ratioEntry.parse(name)
  if (ratio !== undefined) return (raw[0] === '-' ? -1 : 1) * ratio * whole
  return raw ? Number(raw) * quarter : NaN
}

export const beatUnits = {
  unit: 'beats',
  format(value) {
    const name = noteName(Math.abs(value))
    if (name) return (value < 0 ? '−' : '') + name
    return Number((value / quarter).toPrecision(4)) + ' b'
  },
  parse: parseBeats
}

const ratePath = { time: 'rate', sync: 'sync' }
export function timingPath(m, key) {
  return defs[m.kind]?.sync?.timing === 'rate' ? ratePath : pathFor(key)
}

// At the reference tempo, Hz and ms per cycle convert by the same reciprocal.
const reciprocal = (value) => (value > 0 ? 1000 / value : NaN)
export const periodMs = (keys, value) => (keys === ratePath ? reciprocal(value) : value)

const rateUnits = {
  ...beatUnits,
  rate: true,
  format: (hz) => beatUnits.format(reciprocal(hz)),
  parse: (text) => reciprocal(parseBeats(text))
}

// Modulation adds to Rate, so a fixed amount must keep the same meaning
// even as the base period changes.
const rateDepth = {
  rate: true,
  unit: '/beat',
  format: (hz) =>
    String(Number(((60 * hz) / referenceBpm).toPrecision(4))).replace('-', '−') + ' /beat',
  parse: (text) => {
    const raw = text
      .replace(/\s*\/beat$/i, '')
      .trim()
      .replace('−', '-')
      .replace(',', '.')
    return raw ? (Number(raw) * referenceBpm) / 60 : NaN
  }
}

function clockSteps(seq, keys) {
  const base = divisions(seq)
  if (keys !== ratePath) return base
  return [...fastSteps, ...base]
}

export function beatSettings(s, m, key, scope) {
  if (m.kind === 'route' && key === 'amount') {
    const target = beatSettings(s, s.byId.get(m.to), m.key, scope)
    if (target) return target.rate ? rateDepth : beatUnits
  }
  const keys = timingPath(m, key)
  if (key !== keys.time || !defs[m.kind][keys.sync] || !s.val(m, keys.sync, scope)) return
  return {
    ...(keys === ratePath ? rateUnits : beatUnits),
    stops: () =>
      clockSteps(s.p.seq, keys)
        .map((step) => (keys === ratePath ? reciprocal(step.time) : step.time))
        .sort((a, b) => a - b)
  }
}

// Switching units keeps the base duration. Picking a note sets the
// same continuous control to an exact beat length, in one edit.
export function timeChoices(s, m, bpm, keys = timingPath(m)) {
  const synced = !!s.val(m, keys.sync)
  const time = periodMs(keys, s.val(m, keys.time))
  const scale = referenceBpm / bpm
  const d = defs[m.kind][keys.time]
  const rate = keys === ratePath
  const min = rate ? reciprocal(d.max) : d.min
  const max = rate ? reciprocal(d.min) : d.max
  const clip = (v) => Math.max(min, Math.min(max, v))
  const free = synced ? time * scale : time
  const beats = synced ? time : time / scale
  const choices = [
    { name: rate ? 'Hertz' : 'Milliseconds', time: clip(free), sync: 0 },
    { name: 'Beats', time: clip(beats), sync: 1 },
    ...clockSteps(s.p.seq, keys)
      .filter((step) => step.time >= min && step.time <= max)
      .map((step) => ({ ...step, sync: 1 }))
  ]
  const current = synced && noteName(time)
  const match = choices.findIndex((c) => c.name === current)
  const selected = synced ? Math.max(1, match) : 0
  const settings = (i) => {
    const { time, sync } = choices[i]
    const value = s.param(m, keys.time).clamp(rate ? reciprocal(time) : time)
    return { [keys.sync]: sync, [keys.time]: value }
  }
  const apply = (i) => {
    if (i === selected) return
    s.edit(m.name + ' · ' + choices[i].name, () => {
      for (const [key, value] of Object.entries(settings(i))) s.update(m, key, value)
    })
  }
  return { choices, selected, settings, apply }
}

export function scaledTime(session, m, key, bpm = session.p.seq.bpm) {
  const units = beatSettings(session, m, key)
  if (units?.rate) return bpm / referenceBpm
  const scale = units ? referenceBpm / bpm : 1
  if (m.kind === 'amp' && ['a', 'd', 'r', 'length'].includes(key)) {
    return session.val(m, 'duration') / 100
  }
  const keys = pathFor(key)
  const sweep =
    ['bank', 'field', 'table'].includes(m.kind) && key === keys.time && !session.val(m, keys.clock)
  if (sweep || (m.kind === 'pulse' && key === 'motion')) {
    return (scale * session.val(session.owners.get(m.id).amp, 'duration')) / 100
  }
  return scale
}
