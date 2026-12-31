import { resetGesture, valueShortcut } from '../fabric/input.js'
import { columnAt, columnStroke } from '../model/stroke.js'
import { editor } from '../workspace/context.js'
import { drag } from '../workspace/controls.js'

// The caller owns the edit, so a drawing can change several values atomically.
export function drawSteps(lane, label, width, controls, level, paint, { erase = false } = {}) {
  // The graph owns the pointer. Keep the double tap on a single column.
  const resets = controls.map((field, i) => ({
    reset(before) {
      paint([[i, erase ? undefined : field.parameter.home]], true)
      editor.session.finish(false, before)
    }
  }))
  resetGesture(
    lane,
    (e) => {
      const box = lane.getBoundingClientRect()
      const i = columnAt((e.clientX - box.left) / box.width, width())
      if (editor.session.pending && !controls[i].inert) return resets[i]
    },
    () => editor.session.pending?.p
  )

  return drag(
    lane,
    label,
    (q) => {
      const count = width()
      const index = columnAt(q.x, count)
      const field = controls[index]
      const clearing = erase && q.ev.metaKey && !q.ev.altKey
      if (field.inert || (!clearing && valueShortcut(q.ev, field))) return false
      const fine = !clearing && q.ev.shiftKey
      const initial = field.parameter.value
      return { index, initial, fine, clearing, draw: columnStroke(count, q) }
    },
    ({ x, y, dy }, a) => {
      const changes = []
      const step = (i, v) =>
        changes.push([i, a.clearing ? undefined : controls[i].parameter.clamp(v)])
      if (a.fine) step(a.index, a.initial - (dy * (level(0) - level(1))) / 10)
      else a.draw(x, y, (i, h) => step(i, level(h)))
      paint(changes, a.fine)
    }
  )
}
