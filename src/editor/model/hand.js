import { defs, limits } from '../../knf/patch/catalog.js'
import { simplify } from './analysis.js'
import { available } from './assignment.js'
import { addMod } from './compose.js'
import { connectPath, fitPath } from './gesture_path.js'
import { copy, spec, targetTypes } from './patch.js'
import { choice, destination } from './preview.js'

// Keep only the latest drag, outside the patch and undo history. A plot
// can move several controls at once. Each follows the same wall clock.
export class HandMove {
  constructor(start) {
    this.start = start
    this.traces = new Map()
  }

  sample(s, p, now) {
    const { node: m, key, value } = p
    const at = Math.max(1, now - this.start)
    if (at > defs.contour.time.max) return

    let row = this.traces.get(p)
    if (!row) {
      if (!targetTypes.has(m.kind) || !spec(s.p, m, key)?.span) return
      const points = [{ at: 0, value: s.val(m, key) }]
      row = { points, inherited: !s.has(m, key) }
      this.traces.set(p, row)
    }

    const last = row.points.at(-1)
    // A stopped hand holds its value. Don't interpolate across the pause.
    const gap = at - last.at
    if (gap > 60) row.points.push({ at: at - 12, value: last.value })
    if (last.at && gap < 4) last.value = value
    else row.points.push({ at, value })
  }

  end(now) {
    this.time = now - this.start
    if (this.time >= 64 && this.time <= defs.contour.time.max && this.traces.size) return this
  }
}

function gesture(s, p) {
  const { node: m, key } = p
  const move = s.lastMove
  const row = move?.traces.get(p)
  if (!row || !available(s, m, key)) return
  const { points, inherited } = row
  if (points.length < 3 || points.at(-1).value !== p.value) return
  const d = spec(s.p, m, key)
  const values = points.map((point) => point.value)
  const times = points.map(({ at }) => at / move.time)
  if (move.time - points.at(-1).at > 8) {
    times.push(1)
    values.push(p.value)
  } else times[times.length - 1] = 1

  const fit = fitPath(d, values, d.name, times)
  if (!fit) return
  const held = simplify(fit.line, 'level', { limit: limits.frames, error: 0.012 })
  const release = [{ at: 1, level: held[0].level }]
  const line = { held, release, loop: 0 }
  const curve = { time: move.time, mode: 0, line }
  return { curve, edit: { ...fit, m, key, inherited }, name: d.name }
}

export function handChoice(s, p, plot = false) {
  const first = gesture(s, p)
  if (!first) return
  const moves = [first]
  if (plot) {
    // A plot may move several axes. Dials always keep just their own.
    for (const control of s.lastMove.traces.keys()) {
      if (control === p || control.node !== p.node) continue
      const other = gesture(s, control)
      if (other) moves.push(other)
    }
  }

  const title =
    moves.length > 2 ? moves.length + ' curves' : moves.map(({ name }) => name).join(' + ')
  const { node } = p
  const plan = choice(
    s,
    s.owners.get(node.id),
    'Keep ' + title + ' movement',
    (patch) =>
      moves.map(({ curve, edit, name }) => {
        const mod = addMod(patch, 'contour', name, copy(curve))
        connectPath(s, patch, mod, edit)
        return mod
      }),
    destination(s, node)
  )
  return { ...plan, moves, title }
}
