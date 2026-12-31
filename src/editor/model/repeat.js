import { defs, limits, repeatOrder, strikePitch } from '../../knf/patch/catalog.js'
import { Parameter } from '../fabric/parameter.js'
import { clamp, constituents, partEnabled } from './patch.js'
import { upstream } from './movements.js'
import { atStrike, canHold } from './pattern_lane.js'

const fields = {
  pitch: strikePitch,
  offset: defs.event.offset,
  gate: { name: 'Gate', initial: 70, min: 1, max: 100, unit: '%' },
  accent: { name: 'Accent', initial: 100, min: 1, max: 127 }
}

function initial() {
  return {
    action: 'hit',
    pitch: fields.pitch.initial,
    gate: fields.gate.initial,
    accent: fields.accent.initial
  }
}

function cell(session, rule, index, key) {
  const def = fields[key]
  const name = def.name + ' · step ' + (index + 1)
  const control = new Parameter({
    ...def,
    name,
    step: 1,
    initial: rule.grid[index][key] ?? def.initial,
    home: def.initial,
    change: () => session.finish(),
    settle: () => session.finish()
  })
  control.onValue((p, external) => {
    if (external || rule.grid[index][key] === p.value || session.byId.get(rule.id) !== rule) return
    session.touch(name)
    session.reshape(rule, (grid) => {
      write(grid[index], key, key === 'offset' && !p.value ? undefined : p.value)
    })
  })
  return control
}

function assign(part, rule) {
  if (rule) part.rule = rule.id
  else delete part.rule
}

const accents = (rule) => rule.accentLength || rule.length

// '=' follows the note cycle. once accents have their own length,
// moving or extending the notes must leave their downbeat alone.
function lane(rule, track) {
  if (track === 'accents') return { count: accents(rule), fields: ['accent'] }
  if (track === 'shifts') return { count: rule.length, fields: ['offset'] }
  if (track === 'picks') {
    // a rest or a tie can remember a choice, but should never swallow one on rotation.
    const slots = hits(rule).flatMap((hit, i) => (hit ? [i] : []))
    return { count: slots.length, fields: ['pick'], slots }
  }

  const fields = ['action', 'pick', 'pitch', 'offset', 'gate', 'holds']
  if (!rule.accentLength) fields.push('accent')
  return { count: rule.length, fields }
}

// rhythm belongs to the grid. key choices, tuning and per-hit movements
// stay on the receiver, even under a rest that used to be a hit.
function borrowRhythm(source, target, option = 'Rhythm') {
  const timing = option !== 'Accents'
  const levels = option !== 'Rhythm'
  const rhythm = timing ? source : target
  const accentsFrom = levels ? source : target
  const length = rhythm.length
  const count = accents(accentsFrom)
  const accentLength = !accentsFrom.accentLength && count === length ? 0 : count

  const grid = target.grid.map((step, i) => {
    const row = { ...step }
    if (timing && i < length) {
      for (const key of ['action', 'gate', 'offset']) write(row, key, source.grid[i][key])
    }
    if (levels && i < count) row.accent = source.grid[i].accent
    return row
  })
  return { grid, length, accentLength, swing: rhythm.swing }
}

// copying an empty position also clears any overrides at the destination.
function write(row, key, value) {
  if (value === undefined) delete row[key]
  else row[key] = value
}

const parts = (p, rule) => p.parts.filter((part) => part.rule === rule.id)

function player(s, patch, rule) {
  const targets = parts(patch, rule).filter((part) => {
    const scope = part.pad && part.pad + (s.scope || 'A')
    return partEnabled(part, patch.local[scope])
  })
  const last = s.recentPart?.id
  return targets.find((b) => b.id === last) ?? targets.find((b) => b.pad === s.pad) ?? targets[0]
}

function holdTargets(p, rule) {
  const outputs = new Set()
  for (const part of parts(p, rule)) {
    outputs.add(part.id)
    if (part.pad) outputs.add(part.pad)
    for (const m of constituents(part)) outputs.add(m.id)
  }
  const roots = p.links.filter((link) => outputs.has(link.to))
  const used = upstream(
    p,
    roots.flatMap((link) => [link.from, link.via])
  )
  // keep earlier values reachable if the part or the clock changes.
  return p.mods.filter(canHold).flatMap((source) => {
    const active = used.has(source.id) && atStrike(source)
    const saved = rule.grid.some((step) => step.holds?.[source.id] != null)
    return active || saved ? [{ source, active, saved }] : []
  })
}

function hold(step, id, value) {
  if (value !== undefined) {
    step.holds ??= {}
    step.holds[id] = value
  } else if (step.holds) {
    delete step.holds[id]
    if (!Object.keys(step.holds).length) delete step.holds
  }
}

function pick(grid, count, first, last, value) {
  for (let i = Math.min(first, last); i <= Math.max(first, last); i++) {
    const step = grid[i % count]
    if (step.action === 'hit') write(step, 'pick', value)
  }
}

function rotate(grid, { count, fields, slots }, steps) {
  if (count < 2) return
  const offset = ((steps % count) + count) % count
  const source = slots ? slots.map((i) => grid[i]) : grid.slice(0, count)
  for (const key of fields) {
    const values = source.map((row) => row[key])
    for (let i = 0; i < count; i++) write(source[(i + offset) % count], key, values[i])
  }
}

function doubleLane(rule, track) {
  const { count, fields } = lane(rule, track)
  if (count * 2 > limits.repeatSteps) return
  for (let i = 0; i < count; i++) {
    for (const key of fields) {
      const value = rule.grid[i][key]
      write(rule.grid[i + count], key, key === 'holds' && value ? { ...value } : value)
    }
  }
  if (track === 'accents') rule.accentLength = count * 2
  else rule.length = count * 2
}

// a tie uses the previous note, even across the wrap. only the
// final step of a held note contributes its gate.
function gate(rule, index) {
  const { grid, length } = rule
  for (let n = 0; n < length; n++) {
    const step = grid[(index - n + length) % length]
    if (step.action === 'rest') break
    if (step.action === 'hit') return grid[(index + 1) % length].action === 'tie' ? 'hold' : 'edit'
  }
  return 'silent'
}

function hits(rule) {
  return rule.grid.slice(0, rule.length).map((row) => row.action === 'hit')
}

// keep the last complete pass separate from the one still arriving. the
// audio engine supplies actual attacks including manual and pattern input.
function hear(passes, rule, hit) {
  if (rule?.kind !== 'repeat') return
  let pass = passes.get(rule.id)
  if (hit.type === 'cycle') {
    if (pass) pass.closed = true
    return
  }
  if (hit.type === 'strike') {
    if (!rule.playback || !rule.on || !rule.channel || hit.channel !== rule.channel) return
    if (!pass) {
      pass = {}
      passes.set(rule.id, pass)
    }
    if (pass.incoming?.[0].channel !== hit.channel) pass.incoming = []
    pass.incoming.unshift(hit)
    if (pass.incoming.length > 8) pass.incoming.pop()
    return
  }

  if (hit.step >= rule.length || rule.grid[hit.step]?.action !== 'hit') return
  const mask = hits(rule)
  const shape = mask.join()
  if (!pass || pass.shape !== shape) {
    pass = { shape }
    passes.set(rule.id, pass)
  }
  pass.incoming = null
  const previous = pass.closed ? null : pass.latest
  pass.closed = false
  pass.latest = hit
  if (previous && hit.frame === previous.frame && hit.step === previous.step) {
    pass.live[hit.step].push(hit)
    return
  }
  if (!previous || hit.step <= previous.step) pass.live = []
  pass.live[hit.step] = [hit]
  if (mask.every((enabled, i) => !enabled || pass.live[i])) pass.complete = pass.live
}

function capture(rule, pass) {
  const cycle = pass?.shape === hits(rule).join() && pass.complete
  const steps = rule.grid.slice(0, rule.length)
  const notes = steps.map((row, i) => (row.action === 'hit' ? cycle?.[i] : null))
  if (!cycle || notes.includes(undefined) || !notes.some(Boolean))
    return { reason: 'Play a complete cycle first' }
  if (notes.some((chord) => chord?.length > 1))
    return { reason: 'Keep pitches needs one note per hit' }
  const played = notes.flat().filter(Boolean)
  const first = played[0]
  if (played.some((hit) => hit.pad !== first.pad))
    return { reason: 'Use a single pad for pitch capture' }

  const keys = played.map((hit) => hit.key)
  const low = Math.max(...keys) - fields.pitch.max
  const high = Math.min(...keys) - fields.pitch.min
  if (low > high) return { reason: 'The figure exceeds the pitch range' }
  const root = clamp(first.root, low, high)
  const offsets = notes.map((chord) => (chord ? chord[0].key - root : null))
  return first.pad ? { root, offsets, pad: first.pad } : { root, offsets }
}

function imprint(rule, take) {
  if (take.reason) throw Error(take.reason)
  rule.order = repeatOrder.last
  take.offsets.forEach((pitch, i) => {
    delete rule.grid[i].pick
    if (pitch !== null) rule.grid[i].pitch = pitch
  })
}

export const repeat = {
  initial,
  parts,
  player,
  holdTargets,
  borrowRhythm,
  hold,
  pick,
  cell,
  assign,
  accents,
  lane,
  rotate,
  doubleLane,
  gate,
  hear,
  capture,
  imprint
}
