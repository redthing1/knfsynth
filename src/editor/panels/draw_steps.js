import { valueShortcut } from '../fabric/input.js'
import { drag } from '../workspace/controls.js'

export const columnAt = (x, width) => Math.min(width - 1, Math.floor(x * width))

// visit every crossed column, even when two pointer events are far apart.
// the caller owns the edit, so a drawing can change several values atomically.
export function drawSteps(lane, label, width, controls, level, paint, { erase = false } = {}) {
  return drag(
    lane,
    label,
    ({ x, y, ev }) => {
      const count = width()
      const index = columnAt(x, count)
      const field = controls[index]
      const clearing = erase && ev.metaKey && !ev.altKey
      if (field.inert || (!clearing && valueShortcut(ev, field))) return false
      const fine = !clearing && ev.shiftKey
      const initial = field.parameter.value
      return { count, index, value: fine ? initial : level(y), initial, fine, clearing }
    },
    ({ x, y, dy }, a) => {
      const at = a.fine ? a.index : columnAt(x, a.count)
      const value = a.fine ? a.initial - (dy * (level(0) - level(1))) / 10 : level(y)
      const distance = Math.abs(at - a.index)
      const changes = []
      const step = (i, v) =>
        changes.push([i, a.clearing ? undefined : controls[i].parameter.clamp(v)])
      for (let i = 1; i < distance; i++) {
        const index = a.index + i * Math.sign(at - a.index)
        step(index, a.value + ((value - a.value) * i) / distance)
      }
      step(at, value)
      paint(changes, a.fine)
      a.index = at
      a.value = value
    }
  )
}
