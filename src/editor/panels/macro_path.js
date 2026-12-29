import { canvas, plotPoint } from '../fabric/plot.js'
import { row, short, icon } from '../fabric/elements.js'
import { strip as S } from '../model/strip.js'
import { editor } from '../workspace/context.js'
import { live } from '../workspace/live.js'
import { saveMacro, refreshStrip } from '../workspace/strip.js'

export function tracePath(tile, field) {
  const plot = canvas('', 'macro-trail')
  const trace = plot.trace()
  const points = plot.trace('stops')
  const { d } = field.c
  tile.querySelector('.kf-knob').append(plot)
  const position = d.logPitch ? Math.log2 : (v) => v
  field.draw = (values) => {
    const levels = values.map(position)
    const lo = Math.min(...levels),
      hi = Math.max(...levels)
    const moving = hi - lo > 1e-10
    tile.classList.toggle('changed', moving)
    plot.hidden = !moving
    if (!moving) return
    const x = (i) => 0.06 + (0.88 * i) / (levels.length - 1)
    const y = (v) => 0.86 - (0.72 * (v - lo)) / (hi - lo)
    trace(levels.map((v, i) => plotPoint(x(i), y(v), !i)).join(''))
    points(levels.map((v, i) => plotPoint(x(i), y(v), true) + 'h0.01').join(''))
  }
}

export function pathButtons(w, fields) {
  const { record } = w
  const mark = short('Keep this position, then move on', '+ Point', () => {
    S.mark(editor.session, record)
    refreshStrip()
  })
  const back =
    record.stops.length > 0 &&
    icon('Forget last point', 'undo', () => {
      record.stops.pop()
      refreshStrip()
    })
  const done = short('Create a macro from the changes', 'Save macro', () => saveMacro(w))
  return [
    row('macro-points', mark, back),
    live(done, (n) => {
      try {
        const path = S.path(editor.session, record)
        mark.disabled = !path.canMark
        path.columns.forEach((values, i) => fields[i].draw?.(values))
        const count = S.changes(editor.session, record, path).length
        n.title = 'Create a macro from the changes'
        n.disabled = !count
        n.textContent = count ? 'Save × ' + count : 'Move controls'
      } catch (e) {
        mark.disabled = true
        n.disabled = false
        n.title = e.message
        n.textContent = 'Check'
      }
    })
  ]
}
