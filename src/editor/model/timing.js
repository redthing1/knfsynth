import { defs, referenceBpm, noteLengths } from '../../knf/patch/catalog.js'
import { envelopeBends } from './envelope_shape.js'
import { mainPath, pathFor } from './scans.js'
import { math } from '../../host/wasm/module.js'

// hold and the envelope run in part time. onset and an external key-up stay on the ruler.
export function envelopeTimes(m, value, held) {
  const amp = m.kind === 'amp'
  const wait = value('wait')
  const duration = amp ? value('duration') : 100
  const factor = duration / 100
  const gate = amp ? math.gate(value('length'), value('gate'), held, wait, duration) : held
  return {
    wait,
    a: value('a') * factor,
    d: value('d') * factor,
    s: value('s'),
    r: value('r') * factor,
    ...envelopeBends(value),
    gate,
    factor
  }
}

export function partClock(age, gate, onset, duration) {
  const factor = duration / 100
  return {
    age: (age - onset) / factor,
    gate: gate == null ? null : Math.max(0, gate - onset) / factor
  }
}

export const quarter = 60000 / referenceBpm
const steps = Object.entries(noteLengths).map(([name, beats]) => ({ name, time: beats * quarter }))

export function noteName(time) {
  return steps.find((step) => Math.abs(step.time - time) < 1e-7)?.name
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

const beatTime = { ...beatUnits, stops: steps.map((step) => step.time) }

export function beatSettings(s, m, key) {
  if (m.kind === 'route' && key === 'amount')
    return beatSettings(s, s.byId.get(m.to), m.key) && beatUnits
  const keys = pathFor(key)
  if (key === keys.time && defs[m.kind][keys.sync] && s.val(m, keys.sync)) return beatTime
}

// switching units keeps the base duration. picking a note sets
// the same continuous control to an exact beat length, in one edit.
export function timeChoices(s, m, bpm, keys = mainPath) {
  const synced = !!s.val(m, keys.sync)
  const time = s.val(m, keys.time)
  const scale = referenceBpm / bpm
  const { min, max } = defs[m.kind][keys.time]
  const clip = (v) => Math.max(min, Math.min(max, v))
  const free = synced ? time * scale : time
  const beats = synced ? time : time / scale
  const choices = [
    { name: 'Milliseconds', time: clip(free), sync: 0 },
    { name: 'Beats', time: clip(beats), sync: 1 },
    ...steps.filter((step) => step.time <= max).map((step) => ({ ...step, sync: 1 }))
  ]
  const current = synced ? (noteName(time) ?? 'Beats') : 'Milliseconds'
  const selected = choices.findIndex((c) => c.name === current)
  const apply = (i) => {
    if (i === selected) return
    const next = choices[i]
    s.edit(m.name + ' · ' + next.name, () => {
      s.update(m, keys.sync, next.sync)
      s.update(m, keys.time, next.time)
    })
  }
  return { choices, selected, apply }
}

export function scaledTime(session, m, key, bpm = session.p.seq.bpm) {
  const scale = beatSettings(session, m, key) ? referenceBpm / bpm : 1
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
