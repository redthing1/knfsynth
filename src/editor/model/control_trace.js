import { fields } from '../../knf/patch/catalog.js'
import { inputRange } from './assignment.js'
import { read } from './patch.js'

// Keep a bounded look at the latest onset even when the rolling view
// has long since moved on to pressure or release.
export const attackMs = 300
const onset = (frame) => frame.time - frame.age * 0.001
const tolerance = 0.001

// Keep the last two attacks on a common time axis. The part identifies
// the newest note, while the peak measurements cover the entire filter.
export function circuitTrace(id, cellModel) {
  let last, current, previous, preview
  return (info, timing) => {
    const time = info.seconds
    if (time < last) {
      current = undefined
      previous = undefined
      preview = undefined
    }
    if (time === last) return
    last = time
    if (info.preview) {
      preview = time
      return
    }
    if (!timing) return

    const { age, velocity, key } = timing
    if (age < 0 || age > attackMs) return
    const start = onset({ time, age })
    // Don't keep the release of a level comparison as a new performance.
    if (preview != null && start <= preview) return
    if (current && start < current.start - tolerance) return
    if (!current || start > current.start + tolerance) {
      previous = current
      current = { start, velocity, key, frames: [], loss: 0, cells: 0 }
    }

    const loss = info.loss?.[id] ?? 0
    const cells = info.cells?.[id] ?? 0
    current.frames.push({ age, loss, cells, model: cellModel(info) })
    current.loss = Math.max(loss, current.loss)
    current.cells = Math.max(cells, current.cells)
    return { previous, current }
  }
}

// A meter packet describes the interval ending at its timestamp.
export function circuitReading(hit, age) {
  if (age == null) return hit
  return hit?.frames.find((frame) => frame.age >= age)
}

function rememberAttack(attack, frame) {
  // Releasing one chord member can expose an older, still sounding note.
  const elapsed = attack.length ? onset(frame) - onset(attack[0]) : 0
  if (elapsed < -tolerance) return
  if (elapsed > tolerance) attack.length = 0
  if (frame.age <= attackMs) attack.push(frame)
}

// Meter packets also carry plots and audio buffers. Keep only the selected
// control and its inputs, including the last attack after the key is up.
export function controlTrace(s, target, key, links, seconds = 1.6, recording = {}) {
  const port = fields[target.kind].indexOf(key)
  const stroke = s.scopeFor(target)
  const owner = s.owners.get(target.id)
  const frames = (recording.frames ??= [])
  const attack = (recording.attack ??= [])

  const p = s.param(target, key)
  let playing = false,
    limits

  function add(info) {
    const time = info.seconds
    const actual = info.controls?.[target.id]?.[port]
    if (actual == null || (stroke && info.scope !== stroke)) {
      const changed = playing
      playing = false
      return changed
    }
    const timing = owner && info.timing?.[owner.id]
    const member = timing?.member
    const age = owner ? timing?.age : info.age
    const previous = frames.at(-1)
    if (previous?.time === time) return false
    if (previous && time < previous.time) {
      frames.length = 0
      attack.length = 0
    }
    while (frames.length && frames[0].time < time - seconds) frames.shift()

    const separated = !playing || !frames.length || previous?.member !== member
    playing = true
    const base = read(s.p, target, key, info.scope)
    const amounts = links.map((l) => info.contributions?.[l.id])
    const frame = { time, actual, base, amounts, separated }
    if (member != null) frame.member = member
    if (age >= 0) {
      frame.age = age
      if (previous?.age >= 0 && Math.abs(onset(frame) - onset(previous)) > tolerance)
        frame.separated = true
      rememberAttack(attack, frame)
    }
    frames.push(frame)
    return true
  }

  // Keep the time axis still while inspecting. Pick a real packet so
  // clamped or stepped controls never report an interpolated value.
  function position(frame, view, attackMode) {
    return attackMode ? frame.age / attackMs : 1 - (view.at(-1).time - frame.time) / seconds
  }

  function at(x, view = frames, attackMode = false) {
    if (!view.length) return
    const distance = (frame) => position(frame, view, attackMode) - x
    const next = view.findIndex((frame) => distance(frame) >= 0)
    if (next < 0) return view.at(-1)
    if (!next) return view[0]
    return -distance(view[next - 1]) < distance(view[next]) ? view[next - 1] : view[next]
  }

  // A two-cent vibrato should read as clearly as a four-octave sweep.
  // Anchor the graph to the assigned travel rather than the latest peak.
  function fit() {
    limits = inputRange(s, target, key, new Map(), true)
  }

  function scale(view = frames) {
    if (!limits) fit()
    let low = Math.min(limits[0], p.value)
    let high = Math.max(limits[1], p.value)
    for (const f of view) {
      low = Math.min(low, f.base, f.actual)
      high = Math.max(high, f.base, f.actual)
    }
    const bottom = p.fraction(low)
    const span = p.fraction(high) - bottom
    return (value) => (span ? (p.fraction(value) - bottom) / span : p.fraction(value))
  }

  return {
    add,
    at,
    fit,
    scale,
    frames,
    attack,
    position,
    seconds,
    get playing() {
      return playing
    }
  }
}

// Navigation keeps a destination's focus object until the player leaves it.
// Its samples can survive a visit to a source, but never a reassigned lane.
const visits = new WeakMap()

export function traceView(session, target, key, links, focus) {
  const identity = [
    session.frameKey(target, key),
    ...links.map((l) => [l.id, l.from, l.via].join('/'))
  ].join(':')
  let state = focus && visits.get(focus)
  if (!state || state.identity !== identity) {
    state = { identity, early: false }
    if (focus) visits.set(focus, state)
  }
  const history = controlTrace(session, target, key, links, undefined, state)
  const samples = () => state.frozen ?? (state.early ? history.attack : history.frames)
  return {
    history,
    add(info) {
      const last = history.attack.at(-1)
      if (!history.add(info) || state.selected) return false
      return !state.early || last !== history.attack.at(-1)
    },
    get early() {
      return state.early
    },
    get selected() {
      return state.selected
    },
    get frames() {
      return samples()
    },
    position: (frame) => history.position(frame, samples(), state.early),
    at: (x) => history.at(x, samples(), state.early),
    pin(frame) {
      state.frozen ??= samples().slice()
      state.selected = frame
    },
    follow(early = state.early) {
      state.frozen = state.selected = null
      state.early = early
    }
  }
}
