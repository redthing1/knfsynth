import { chebyshevDrive, driveHarmonics } from '../../knf/patch/catalog.js'
import { math } from '../../host/wasm/module.js'
import { div, row } from '../fabric/elements.js'
import { canvas, plotPoint } from '../fabric/plot.js'
import { clamp } from '../model/patch.js'
import { val } from '../workspace/context.js'
import { dragAxis, plotField } from '../workspace/controls.js'
import { live, motion, plotChanges, refresh } from '../workspace/live.js'
import { driveWeights } from './drive_weights.js'

function excursion(g) {
  const band = g.trace('shade')
  const heard = g.trace('played')
  let left, right
  function show(range, span) {
    const x = (value) => clamp(0.5 + (0.5 * value) / span)
    const a = range ? x(range.low) : 0
    const b = range ? x(range.high) : 0
    if (left === a && right === b) return
    left = a
    right = b
    band(a < b ? 'M' + a * 360 + ' 0H' + b * 360 + 'V100H' + a * 360 + 'Z' : '')
    heard.element.style.clipPath = 'inset(0 ' + (100 - b * 100) + '% 0 ' + a * 100 + '%)'
  }
  show(null, 1)
  return { heard, show }
}

function curve(samples, scale) {
  let path = ''
  for (let i = 0; i < samples.length; ++i)
    path += plotPoint(i / (samples.length - 1), 0.5 - scale * samples[i])
  return path
}

function transfer(m) {
  const g = canvas('Input ↔ · Mix ↕', 'bipolar transfer')
  const dry = g.trace('gate-line')
  const line = g.trace()
  const played = excursion(g)
  const ghost = g.trace('compared-response')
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
    let limit = 1
    for (const value of shape) limit = Math.max(limit, Math.abs(value))
    if (preview) for (const value of preview) limit = Math.max(limit, Math.abs(value))
    const scale = 0.45 / limit
    dry('M0 ' + (50 + 100 * scale * span) + 'L360 ' + (50 - 100 * scale * span))
    const path = curve(shape, scale)
    line(path)
    played.heard(path)
    ghost(preview ? curve(preview, scale) : '')
  })
  function update(info) {
    lastFrame = info
    range = info?.excursion?.[m.id]
    const peak = range && val(m, 'type') === chebyshevDrive ? Math.max(-range.low, range.high) : 0
    draw(info, peak)
    played.show(range, span)
  }
  live(g, () => update())
  motion(g, update)

  plotField(g, m, () => 'drive')
  dragAxis(g, m, 'Drive and mix', 'drive', 'mix')
  function compare(values) {
    other = values
    draw(lastFrame, other || null)
    played.show(range, span)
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
