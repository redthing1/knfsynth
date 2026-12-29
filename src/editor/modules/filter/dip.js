import { math } from '../../../host/wasm/module.js'
import { freq } from '../../fabric/parameter.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { read } from '../../workspace/readout.js'
import { plotHandles } from '../handles.js'

export function dipHandle(plot, m, cut, point) {
  const primary = { handle: point }
  const dip = { key: 'poles', handle: plot.handle('Dip', 'node ladder-dip') }
  const handles = plotHandles(plot, [primary, dip], (p) => p)
  const title = plot.title
  dip.handle.element.hidden = true
  let axis

  function draw(model, tuning, pitch, rate, height) {
    const hz = tuning.dip
    if (!hz || hz > Math.min(cut.max, rate * 0.5)) {
      if (axis) {
        handles.hide()
        plot.title = title
        axis = null
      }
      point(cut.fraction(), height)
      return
    }
    primary.x = cut.fraction()
    primary.y = height
    dip.x = cut.fraction(hz)
    dip.y = 0.94
    handles.position()
    if (!axis) plot.title = title + ' · Drag the square to tune the dip'
    axis = { model, pitch, rate, hz }
  }

  function hit(p) {
    if (!axis || handles.closest(primary, p) !== dip) return
    const { x, y } = dip.grip
    if (Math.hypot((x - p.x) * p.w, (y - p.y) * p.h) < 12) return dip
  }

  function move() {
    // keep the pitch that began the edit when a new note arrives mid-drag.
    const { model, pitch, rate } = axis
    const start = dip.x
    return (p) => {
      const { dx, stepX } = p.travel('x')
      if (!stepX) return
      const hz = cut.at(clamp(start + dx, 0, cut.fraction(rate * 0.49999)))
      const poles = math.ladderTapAt(model, hz, pitch, rate)
      editor.session.update(m, 'poles', poles)
      const tuning = math.filterPitches({ ...model, poles }, pitch, rate)
      read('Dip', freq(tuning.dip))
    }
  }

  return { draw, hit, move, text: () => (axis ? 'Dip · ' + freq(axis.hz) : '') }
}
