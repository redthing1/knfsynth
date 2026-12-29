import { math } from '../../host/wasm/module.js'
import { defs, limits } from '../../knf/patch/catalog.js'
import { nearestFrame } from '../../knf/patch/frames.js'
import { clamp } from './patch.js'
import { blend } from './wavetable.js'

const bend = (x, curve) => (curve ? math.response({ curve }, x) : x)

// keep each knot at its arrival time, including short changes on the
// fast side of a bend. sample curved sections before reducing the path.
function travel(frames, mode, start, end, curve, edge) {
  const times = new Set([0, 1])
  const arrival = (x) => bend(clamp((x - start) / (end - start)), -curve)
  for (let i = 0; i < frames.length; i++) {
    const at = frames[i].at
    times.add(arrival(at))
    if (mode !== 'step' || !i) continue
    const middle = arrival((at + frames[i - 1].at) / 2)
    // a manual cursor still plays the lower wave at the exact midpoint.
    // include switches right at the beginning or end of a trimmed scan.
    times.add(Math.max(0, middle - edge / 2))
    times.add(Math.min(1, middle + (edge ? edge / 2 : 0.001)))
  }
  if (mode === 'spectral' || (curve && mode !== 'step')) {
    const anchors = [...times].sort((a, b) => a - b)
    const count = Math.ceil((4 * limits.frames) / (anchors.length - 1))
    for (let i = 1; i < anchors.length; i++) {
      const a = bend(anchors[i - 1], curve)
      const b = bend(anchors[i], curve)
      for (let j = 1; j < count; j++) times.add(bend(a + ((b - a) * j) / count, -curve))
    }
  }
  return [...times]
    .sort((a, b) => a - b)
    .map((at) => {
      const x = start + (end - start) * bend(at, curve)
      const samples =
        mode === 'step' ? frames[nearestFrame(frames, x)].samples : blend(frames, x, mode)
      return { at, samples }
    })
}

// the return blends the endpoints directly. passing backwards through
// the row would invent a second gesture. give a hard reset a 1 ms join.
function loop(path, mode, fade, edge) {
  const last = path.pop()
  if (fade) {
    for (const frame of path) frame.at *= 1 - fade
  }
  last.at = 1 - Math.max(fade, edge)
  while (path.at(-1).at >= last.at) path.pop()
  path.push(last)

  const count = fade ? 16 : 1
  const blendMode = mode === 'aligned' ? mode : 'linear'
  for (let i = 1; i < count; i++) {
    const u = i / count
    const amount = u * u * (3 - 2 * u)
    const samples = math.blendCycle(last, path[0], amount, blendMode)
    path.push({ at: last.at + u * (1 - last.at), samples })
  }
  path.push({ at: 1, samples: path[0].samples })
}

export function rowPath(m, frames, mode) {
  const clock = m.seek === m.end ? 3 : m.clock
  const time = clamp(m.time, defs.bank.time.min, defs.bank.time.max)
  const manual = clock === 3
  const edge = 1 / time
  const start = (m.reverse ? m.end : m.seek) * 0.01
  const end = (m.reverse ? m.seek : m.end) * 0.01
  const path = manual
    ? travel(frames, mode, 0, 1, 0, 0)
    : travel(frames, mode, start, end, m.curve, edge)
  if (clock === 1) loop(path, mode, m.fade * 0.01, edge)
  return { path, motion: { clock, time, sync: m.sync, seek: manual ? m.seek : 0 } }
}
