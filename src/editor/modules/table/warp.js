import { math } from '../../../host/wasm/module.js'
import { div } from '../../fabric/elements.js'
import { fmt, freq } from '../../fabric/parameter.js'
import { param } from '../../workspace/context.js'
import { pair } from '../../workspace/controls.js'
import { read } from '../../workspace/readout.js'
import { fit, sourceTrace, waveLine } from '../source_trace.js'
import { pullGesture, pullPosition } from './pull.js'

export function tablePitch({ tone, key, inputs }) {
  let hz = math.hz(key)
  for (let i = inputs.length - 1; i >= 0; --i) hz = math.tuned(inputs[i], hz)
  return math.tuned(tone, hz)
}

export function warpProjection(frame, mode) {
  const { tone, rate } = frame
  const hz = tablePitch(frame)
  const wave = math.warpCycle(tone, hz, rate, mode)
  const { before, after, depth } = wave
  const scale = fit(fit(0.4, before), after)
  return {
    hz,
    depth,
    mark: mode === 'pull' ? pullPosition(tone, wave, scale) : null,
    base: depth ? waveLine(before, before.length - 1, scale) : '',
    bent: waveLine(after, after.length - 1, scale)
  }
}

// leave a rim around the handle even at a full bend on the cycle boundary.
const left = (focus) => 0.02 + 0.0096 * focus
const top = (amount) => 0.5 - 0.0044 * amount

function bendGesture(plot, source) {
  const guide = plot.trace('warp-guide')
  const handle = plot.handle('Warp', 'node warp-point')

  function show(on) {
    handle.element.hidden = !on
    if (!on) guide('')
  }

  function paint(tone) {
    const x = left(tone.warpFocus)
    guide('M' + (360 * x).toFixed(2) + ' 0V100')
    handle(x, top(tone.warp))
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
  return {
    fields: [pair(source, 'warpBends', 'Bends', true), pair(source, 'warpFocus')],
    show,
    paint,
    begin,
    field: () => 'warp',
    hint: 'Focus ↔ · Warp ↕ · Shift for fine'
  }
}

export function warpEditor(plot, source, ordinary, trace, before, caption, mode) {
  const gesture = mode === 'pull' ? pullGesture(plot, source) : bendGesture(plot, source)
  const fields = div(ordinary.className + ' warp-fields', gesture.fields)
  ordinary.after(fields)
  const cycle = sourceTrace((frame) => warpProjection(frame, mode))

  function show(on) {
    fields.hidden = !on
    gesture.show(on)
  }

  function paint(frame, edited) {
    const wave = cycle(frame, edited)
    trace(wave.bent)
    before(wave.base)
    gesture.paint(frame.tone, wave)
    const amount = frame.tone[mode]
    const limited = Math.abs(wave.depth - amount) > 0.1
    const requested = limited ? fmt(amount, 0) + ' → ' : ''
    caption(requested + fmt(wave.depth) + '%', ' · ' + freq(wave.hz))
  }
  const { begin, field, hint } = gesture
  return { show, paint, begin, field, hint }
}
