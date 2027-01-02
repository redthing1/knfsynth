import { canvas, plotPoint, fill } from '../../fabric/plot.js'
import {
  envelopeY as y,
  envelopeGrips,
  envelopeShape,
  envelopeLevel,
  envelopeTrace
} from '../../model/envelope_shape.js'
import { envelopePosition, releasePosition as release } from '../../model/playhead.js'
import { partClock } from '../../model/timing.js'
import { param, signal } from '../../workspace/context.js'
import { fader } from '../../workspace/controls.js'
import { live } from '../../workspace/live.js'
import { track } from './track.js'
import { editShape } from './gestures.js'

const matches = (x, y) =>
  x === y ||
  (x.a === y.a &&
    x.d === y.d &&
    x.s === y.s &&
    x.r === y.r &&
    x.attackBend === y.attackBend &&
    x.ease === y.ease &&
    x.curve === y.curve &&
    x.releaseBend === y.releaseBend)

function trace(settings, gate) {
  let path = ''
  envelopeTrace(settings, (x, level) => (path += plotPoint(x, y(level))), gate)
  return path
}

function follower(plot, shape) {
  const path = plot.trace('played-envelope')
  const head = plot.handle('Level', 'sounding')
  let previous, from
  return (point) => {
    if (!point || point === -1) {
      if (previous) {
        path('')
        previous = undefined
      }
      return head(-1, 0)
    }
    const current = shape()
    const gate = point.gate ?? release(current)
    if (previous !== current || gate !== from) {
      path(trace(current, gate))
      previous = current
      from = gate
    }
    // reveal only the time actually played. the rest stays editable.
    path.element.style.clipPath = 'inset(0 ' + 100 * (1 - point.x) + '% 0 0)'
    envelopeLevel(current, gate, (level) => head(point.x, y(level(point.sample ?? point.x))))
  }
}

export function contour(m, select) {
  const g = canvas('Drag a point · Bend a segment ↕ · Time ↔', 'envelope')

  const area = g.trace('shade')
  const line = g.trace()
  const stages = ['a', 'd', 's', 'r'].map((key) => {
    const caption = key.toUpperCase()
    const grip = g.handle(caption, key === 's' ? 'node sustain-grip' : 'node')
    const field = fader(m, key, { caption, length: 48 })
    return { key, grip, field }
  })

  const sustain = stages.find((stage) => stage.key === 's')
  const shape = (controls) => {
    const point = (k) => param(m, k).fraction(signal(m, k, controls))
    return envelopeShape(point, (k) => signal(m, k, controls))
  }

  let saved, current
  const highlight = editShape(g, m, () => saved, select, stages)
  live(g, () => {
    const next = shape()
    if (saved && matches(next, saved)) return
    saved = current = next
    const outline = trace(saved)
    line(outline)
    area(fill(outline))
    const grips = envelopeGrips(saved)
    for (const { key, grip } of stages) grip(...grips[key])
    sustain.grip.element.style.maxWidth =
      'calc(' + 100 * (release(saved) - saved.a - saved.d) + '% - 8px)'
    highlight(grips)
  })
  function play(controls) {
    if (!saved) return
    const next = controls?.[m.id] ? shape(controls) : saved
    if (!matches(next, current)) current = next
  }

  track(
    g,
    m,
    (age, gate, info) => {
      const local = partClock(
        age,
        gate,
        signal(m, 'wait', info.controls),
        m.kind === 'amp' ? signal(m, 'duration', info.controls) : 100
      )
      const times = {
        a: signal(m, 'a', info.controls),
        d: signal(m, 'd', info.controls),
        r: signal(m, 'r', info.controls)
      }
      return envelopePosition(local.age, local.gate, times, current)
    },
    play,
    () => follower(g, () => current)
  )
  return { plot: g, fields: stages.map((stage) => stage.field) }
}
