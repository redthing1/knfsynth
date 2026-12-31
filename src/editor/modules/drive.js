import { chebyshevDrive, driveHarmonics } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { div, row } from '../fabric/elements.js'
import { canvas } from '../fabric/plot.js'
import { val } from '../workspace/context.js'
import { dragAxis } from '../workspace/controls.js'
import { live, motion, plotChanges, refresh } from '../workspace/live.js'
import { driveWeights } from './drive_weights.js'
import { transferCurve } from './transfer.js'

function transfer(m) {
  const g = canvas('Input ↔ · Mix ↕', 'bipolar transfer')
  const plot = transferCurve(g)
  let other,
    range,
    lastFrame,
    span = 1

  const keys = ['drive', 'mix', 'type', 'trim', ...driveHarmonics]
  const draw = plotChanges(m, keys, (model) => {
    const unit = 10 ** (-model.drive / 20)
    const harmonic = model.type === chebyshevDrive || other?.type === chebyshevDrive
    // keep the curved part legible at high gain. both transfer curves
    // and the played band refer to the same input and output axes.
    span = harmonic ? Math.min(1, 1.75 * unit) : 1
    const reference = range ? Math.max(-range.low, range.high) : unit
    const current = math.drive(model, reference, span)
    // the next call borrows the same wasm buffer.
    const shape = other ? current.slice() : current
    const preview = other && math.drive({ ...model, ...other }, reference, span)
    plot.draw(span, shape, preview)
  })
  function update(info) {
    lastFrame = info
    range = info?.excursion?.[m.id]
    const peak = range && val(m, 'type') === chebyshevDrive ? Math.max(-range.low, range.high) : 0
    draw(info, peak)
    plot.show(range, span)
  }
  live(g, () => update())
  motion(g, update)

  dragAxis(g, m, 'Drive and mix', 'drive', 'mix')
  function compare(values) {
    other = values
    draw(lastFrame, other || null)
    plot.show(range, span)
  }
  return { g, compare }
}

export function driveBody(m) {
  const { g, compare } = transfer(m)
  const left = div('display', g)
  const body = row('module-content drive-editor', left)
  let weights
  function show(on) {
    if (!!weights === on) return
    if (on) {
      weights = driveWeights(m, compare)
      left.append(weights.readout)
      body.append(weights.panel)
      refresh()
    } else {
      weights.readout.remove()
      weights.panel.remove()
      weights = null
      compare()
    }
  }
  body.compareType = (type, patch, info) => {
    if (!info) compare(type == null || type === val(m, 'type') ? null : { type })
  }
  body.showField = (key) => {
    if (!driveHarmonics.includes(key) || val(m, 'type') !== chebyshevDrive) return
    show(true)
    weights.select(key)
  }
  return live(body, () => show(val(m, 'type') === chebyshevDrive))
}
