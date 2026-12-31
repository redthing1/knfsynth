import { math } from '../../../host/wasm/module.js'
import { freq } from '../../fabric/parameter.js'
import { clamp } from '../../model/patch.js'
import { editor, param } from '../../workspace/context.js'
import { showParam } from '../../workspace/readout.js'

const pitchRange = (cut) => 12 * Math.log2(cut.max / cut.min)

// a drag covers the same interval as the frequency axis, including at
// either edge where the upper or lower end is outside the drawing.
function pitchDrag(m, cut, field) {
  const range = pitchRange(cut)
  let value = field.value
  return (p) => {
    const { stepX } = p.travel('x')
    if (!stepX) return
    value = clamp(value + stepX * range, field.min, field.max)
    editor.session.update(m, field.key, value)
    showParam(field)
  }
}

export function liftHandle(plot, m, cut) {
  const bar = plot.trace('lift-bar')
  const handle = plot.handle('Lift', 'node lift-end')
  const lift = param(m, 'lift')
  let limit
  function position({ rate, height }) {
    const y = height < 0.32 ? 0.69 : 0.09
    const x = cut.fraction()
    limit = math.riseLimit(cut.value, lift.value, rate)
    const end = cut.fraction(limit)
    const start = y * 100 + Math.sign(height - y) * 4
    bar(end > x ? 'M' + x * 360 + ' ' + start + 'V' + y * 100 + 'H' + end * 360 : '')
    return { x: end, y }
  }
  const text = () => 'Lift · ' + freq(limit)
  return { key: 'lift', handle, position, text, move: () => pitchDrag(m, cut, lift) }
}

export function fmHandle(plot, m, cut) {
  const bar = plot.trace('fm-depth')
  const handle = plot.handle('Filter FM', 'node fm-end')
  const fm = param(m, 'fm')

  function position() {
    // the diamond is the positive swing. the shaded band shows the
    // excursion of the actual signal, which can be much quieter.
    const width = fm.value / pitchRange(cut)
    const x = cut.fraction()
    const end = clamp(x + width)
    const other = clamp(x - width)
    const unit = (value) => (360 * value).toFixed(2)
    bar(width ? 'M' + unit(other) + ' 8v6m0 -3H' + unit(end) + 'M' + unit(x) + ' 7v8' : '')
    return { x: end, y: 0.11 }
  }
  const text = () => 'FM · ' + fm.format()
  return { key: 'fm', handle, position, text, move: () => pitchDrag(m, cut, fm) }
}
