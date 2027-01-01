import { number } from '../fabric/controls.js'
import { Parameter } from '../fabric/parameter.js'
import { notes } from '../model/notes.js'
import { clamp } from '../model/patch.js'
import { columnAt, columnStroke } from '../model/stroke.js'
import { drag } from '../workspace/controls.js'
import { editor, get } from '../workspace/context.js'
import { live } from '../workspace/live.js'

// follow the selected item without creating a stroke override. a drag
// commits as one edit even when it crosses many intermediate values.
export function drawingNumber(m, spec, read, write, capture) {
  const s = editor.session
  const p = new Parameter({ notes: spec.logPitch ? notes : undefined, ...spec, initial: read() })
  let held = false,
    original
  p.onValue((_, external) => {
    if (external || s !== editor.session || get(m.id) !== m) return
    if (p.editing && !held) {
      held = true
      s.begin(p.name)
    }
    if (capture && !original) original = capture()
    s.reshape(m, (drawing) => write(drawing, p.value, original, held))
    if (!held) original = undefined
  })
  const end = p.end.bind(p)
  p.end = (cancel) => {
    end(cancel)
    if (held && s === editor.session) {
      if (!cancel && original?.deferred)
        s.reshape(m, (drawing) => write(drawing, p.value, original, false))
      s.finish(cancel)
    }
    held = false
    original = undefined
  }
  return live(number(p), () => {
    if (!p.editing) p.set(read(), true)
  })
}

// give a few cents around unison as much space as a much larger detuning.
export function tuningScale(range) {
  return {
    min: -range,
    max: range,
    unit: 'ct',
    home: 0,
    digits: 2,
    position: (v) => 0.5 + Math.sign(v) * Math.sqrt(Math.abs(v) / range) * 0.5,
    value: (h) => range * Math.sign(h - 0.5) * (2 * h - 1) ** 2
  }
}

// leave the same margin when drawing a bar and reading it back.
export const barTop = (height) => 98 - 96 * height
export const barHeight = (y) => clamp((0.98 - y) / 0.96)

// a tap selects. a stroke interpolates across missed columns, or locks
// to one column for fine changes. a mask starts painting on contact.
export function drawBars(m, plot, { label, count, select, inspect, brush, tap }) {
  const index = (x) => columnAt(x, count)
  plot.addEventListener('pointermove', (e) => {
    if (!e.buttons) inspect(index(e.offsetX / plot.clientWidth))
  })
  drag(
    plot,
    label,
    (q) => {
      const i = index(q.x)
      select(i)
      return { start: i, draw: columnStroke(count, q), tool: brush(i), fine: q.ev.shiftKey }
    },
    (q, a) => {
      const tool = a.tool
      if (!tool.mask && !a.write && Math.hypot(q.dx * q.w, q.dy * q.h) < 2) {
        a.tapped = q.ev.type === 'pointerup'
        inspect(a.start)
        return
      }
      const preview = q.ev.type !== 'pointerup'
      if (tool.adjust) {
        a.write = true
        tool.adjust(q, preview)
        return
      }
      const i = a.fine ? a.start : index(q.x)
      if (a.write && q.x === a.x && q.y === a.y && !a.fine && (preview || !tool.deferred)) return
      a.write = true
      select(i)
      editor.session.reshape(m, (drawing) => {
        if (a.fine) {
          const value = tool.mask
            ? tool.value()
            : tool.log
              ? tool.value(clamp(tool.position(tool.initial) - q.dy * 0.1))
              : clamp(tool.initial - q.dy * 0.1 * (tool.max - tool.min), tool.min, tool.max)
          tool.set(drawing, i, value)
        } else {
          a.draw(q.x, q.y, (j, y) => tool.set(drawing, j, tool.value(barHeight(y), j)))
        }
        tool.finish?.(drawing, preview)
      })
      a.x = q.x
      a.y = q.y
      inspect(i)
    },
    (cancel, a) => {
      if (!cancel && a.tapped) tap?.(a.start)
    }
  )
}
