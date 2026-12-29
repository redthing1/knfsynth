import { fields } from '../../knf/patch/catalog.js'
import { inputRange } from './assignment.js'
import { read } from './patch.js'

// Meter packets also carry plots and audio buffers. Keep only the selected
// control and its inputs, including the last attack after the key is up.
export function controlTrace(s, target, key, links, seconds = 1.6) {
  const port = fields[target.kind].indexOf(key)
  const stroke = s.scopeFor(target)
  const owner = s.owners.get(target.id)
  const frames = []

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
    const member = owner && info.timing?.[owner.id]?.member
    const separated = !playing || member !== frames.at(-1)?.member
    playing = true
    const previous = frames.at(-1)
    if (previous?.time === time) return false
    if (previous && time < previous.time) frames.length = 0
    while (frames.length && frames[0].time < time - seconds) frames.shift()
    const base = read(s.p, target, key, info.scope)
    const amounts = links.map((l) => info.contributions?.[l.id])
    const frame = { time, actual, base, amounts, separated }
    if (member != null) frame.member = member
    frames.push(frame)
    return true
  }

  // Keep the time axis still while inspecting. Pick a real packet so
  // clamped or stepped controls never report an interpolated value.
  function at(x, view = frames) {
    if (!view.length) return
    const time = view.at(-1).time - (1 - x) * seconds
    const next = view.findIndex((p) => p.time >= time)
    if (next < 0) return view.at(-1)
    if (!next) return view[0]
    return time - view[next - 1].time < view[next].time - time ? view[next - 1] : view[next]
  }

  // A two-cent vibrato should read as clearly as a four-octave sweep.
  // Anchor the graph to the assigned travel rather than the latest peak.
  function fit() {
    limits = inputRange(s, target, key, new Map(), true)
  }

  function scale() {
    if (!limits) fit()
    let low = Math.min(limits[0], p.value)
    let high = Math.max(limits[1], p.value)
    for (const f of frames) {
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
    seconds,
    get playing() {
      return playing
    }
  }
}
