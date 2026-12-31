import { math } from '../../../host/wasm/module.js'
import { freq } from '../../fabric/parameter.js'
import { clamp } from '../../model/patch.js'
import { editor } from '../../workspace/context.js'
import { read } from '../../workspace/readout.js'

export function dipHandle(plot, m, cut) {
  const handle = plot.handle('Dip', 'node ladder-dip')
  let axis

  function position({ model, tuning, pitch, rate }) {
    const hz = tuning.dip
    if (!hz || hz > Math.min(cut.max, rate * 0.5)) return
    axis = { model, pitch, rate, hz }
    return { x: cut.fraction(hz), y: 0.94 }
  }

  function move() {
    // keep the pitch that began the edit when a new note arrives mid-drag.
    const { model, pitch, rate, hz } = axis
    const start = cut.fraction(hz)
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
  const text = () => 'Dip · ' + freq(axis.hz)
  return { key: 'poles', handle, position, text, move }
}
