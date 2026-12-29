import { math } from '../../../host/wasm/module.js'
import { div } from '../../fabric/elements.js'
import { fmt, freq } from '../../fabric/parameter.js'
import { param } from '../../workspace/context.js'
import { pair } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { fit, sourceTrace, waveLine } from '../source_trace.js'

function project({ tone, rate, key, inputs }) {
  let hz = math.hz(key)
  for (let i = inputs.length - 1; i >= 0; --i) hz = math.tuned(inputs[i], hz)
  hz = math.tuned(tone, hz)
  const { before, after, depth } = math.warpCycle(tone, hz, rate)
  const scale = fit(fit(0.4, before), after)
  return {
    hz,
    depth,
    base: depth ? waveLine(before, before.length - 1, scale) : '',
    bent: waveLine(after, after.length - 1, scale)
  }
}

// leave a rim around the handle even at a full bend on the cycle boundary.
const left = (focus) => 0.02 + 0.0096 * focus
const top = (amount) => 0.5 - 0.0044 * amount

export function warpEditor(plot, source, ordinary, trace, before, caption) {
  const fields = div(
    ordinary.className + ' warp-fields',
    pair(source, 'warpBends', 'Bends', true),
    pair(source, 'warpFocus')
  )
  ordinary.after(fields)
  const guide = plot.trace('warp-guide')
  const handle = plot.handle('Warp', 'node warp-point')
  const cycle = sourceTrace(project)

  function show(on) {
    fields.hidden = !on
    handle.element.hidden = !on
    if (!on) guide('')
  }

  function paint(frame, edited) {
    const wave = cycle(frame, edited)
    trace(wave.bent)
    before(wave.base)
    const x = left(frame.tone.warpFocus)
    guide('M' + (360 * x).toFixed(2) + ' 0V100')
    handle(x, top(frame.tone.warp))
    const limited = Math.abs(wave.depth - frame.tone.warp) > 0.1
    const requested = limited ? fmt(frame.tone.warp, 0) + ' → ' : ''
    caption(requested + fmt(wave.depth) + '%', ' · ' + freq(wave.hz))
  }

  function begin(point) {
    const focus = param(source, 'warpFocus')
    const depth = param(source, 'warp')
    const x = left(focus.value)
    const y = top(depth.value)
    const grab =
      point.ev.shiftKey || Math.hypot((point.x - x) * point.w, (point.y - y) * point.h) < 9
    return (q) => {
      const { dx, dy } = q.travel()
      const u = (grab ? x : point.x) + dx
      const v = (grab ? y : point.y) + dy
      focus.set((u - 0.02) / 0.0096)
      depth.set((0.5 - v) / 0.0044)
      read('Focus ' + focus.format(), 'Warp ' + depth.format())
    }
  }
  return { show, paint, begin }
}
