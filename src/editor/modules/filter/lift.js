import { math } from '../../../host/wasm/module.js'
import { freq } from '../../fabric/parameter.js'
import { clamp } from '../../model/patch.js'
import { editor, param } from '../../workspace/context.js'
import { showParam } from '../../workspace/readout.js'

export function liftHandle(plot, m, cut) {
  const bar = plot.trace('lift-bar')
  const grip = plot.handle('Lift', 'node lift-end')
  const lift = param(m, 'lift')
  let height, end, limit

  function draw(rate, point) {
    // keep both handles reachable with zero lift and high resonance.
    height = point < 0.32 ? 0.69 : 0.09
    const x = cut.fraction()
    limit = math.riseLimit(cut.value, lift.value, rate)
    end = cut.fraction(limit)
    const start = height * 100 + Math.sign(point - height) * 4
    bar(end > x ? 'M' + x * 360 + ' ' + start + 'V' + height * 100 + 'H' + end * 360 : '')
    grip(end, height)
  }

  function hit({ x, y, w, h }) {
    if (Math.hypot((x - end) * w, (y - height) * h) < 10) return { key: 'lift' }
  }

  function move() {
    // keep the same travel in semitones even as the corner approaches its upper limit.
    const range = 12 * Math.log2(cut.max / cut.min)
    let value = lift.value
    return (point) => {
      value = clamp(value + point.travel('x').stepX * range, lift.min, lift.max)
      editor.session.update(m, 'lift', value)
      showParam(lift)
    }
  }

  const text = () => 'Lift · ' + freq(limit)
  return { draw, hit, move, text }
}
