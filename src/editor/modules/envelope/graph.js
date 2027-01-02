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
import { envelopeTrail, sameShape } from './trail.js'
import { editShape } from './gestures.js'

function trace(settings, gate) {
  let path = ''
  envelopeTrace(settings, (x, level) => (path += plotPoint(x, y(level))), gate)
  return path
}

function follower(plot, base) {
  const head = plot.handle('Level', 'sounding')
  return envelopeTrail(plot, base, trace, (x, point) => {
    if (!point) return head(-1, 0)
    const { shape, gate, sample } = point
    envelopeLevel(shape, gate, (level) => head(x, y(level(sample ?? x))))
  })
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
    if (saved && sameShape(next, saved)) return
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
    current = controls?.[m.id] ? shape(controls) : saved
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
    () => follower(g, line)
  )
  return { plot: g, fields: stages.map((stage) => stage.field) }
}
